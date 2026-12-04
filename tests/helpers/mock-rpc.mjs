// In-memory Solana JSON-RPC used by the emergency tests. No sockets, no network.
// It implements the real getProgramAccounts filter semantics (dataSize, base58 memcmp, dataSlice, withContext) and can
// behave like the production provider did: a program scan that would return too many rows ends in HTTP 504.
import { createHash } from 'node:crypto';
import { encodeBase58, decodeBase58, MAINNET_GENESIS } from '../../solana/emergency-policy.mjs';

export const keyOf = label => encodeBase58(createHash('sha256').update(String(label)).digest());
export const SYSTEM_PROGRAM = '11111111111111111111111111111111';

export class MockChain {
  constructor({ slot = 250_000_000, genesis = MAINNET_GENESIS } = {}) {
    this.slot = slot; this.genesis = genesis;
    this.accounts = new Map();          // address -> { owner, data, lamports, executable }
    this.byOwner = new Map();           // owner -> address[]
    this.balances = new Map();
    this.requests = [];                 // every JSON-RPC request seen by fetch()
    this.provider = { gpaRowLimit: Infinity, gpaRowLimitStatus: 504, inject: [] };
  }
  put(address, { owner, data, lamports = 2_000_000, executable = false }) {
    if (!this.accounts.has(address)) { if (!this.byOwner.has(owner)) this.byOwner.set(owner, []); this.byOwner.get(owner).push(address); }
    this.accounts.set(address, { owner, data, lamports, executable });
  }
  remove(address) { const a = this.accounts.get(address); if (!a) return; this.accounts.delete(address); this.byOwner.set(a.owner, this.byOwner.get(a.owner).filter(x => x !== address)); }
  count(method) { return this.requests.filter(r => r.method === method).length; }
  scans() { return this.requests.filter(r => r.method === 'getProgramAccounts').map(r => r.params[1]?.filters || []); }

  // ---- program scan with real filter semantics
  scan(programId, config = {}) {
    const filters = (config.filters || []).map(f => f.memcmp ? { memcmp: { offset: f.memcmp.offset, bytes: f.memcmp.encoding === 'base64' ? Buffer.from(f.memcmp.bytes, 'base64') : decodeBase58(f.memcmp.bytes) } } : f);
    const rows = [];
    for (const address of this.byOwner.get(programId) || []) {
      const account = this.accounts.get(address); const data = account.data; let ok = true;
      for (const f of filters) {
        if (f.dataSize !== undefined) { if (data.length !== f.dataSize) { ok = false; break; } }
        else if (f.memcmp) { const { offset, bytes } = f.memcmp; if (offset + bytes.length > data.length || data.compare(bytes, 0, bytes.length, offset, offset + bytes.length) !== 0) { ok = false; break; } }
      }
      if (ok) rows.push(address);
    }
    return rows;
  }
  encode(address, slice) {
    const a = this.accounts.get(address); if (!a) return null;
    const data = slice ? a.data.subarray(slice.offset, slice.offset + slice.length) : a.data;
    return { data: [data.toString('base64'), 'base64'], executable: a.executable, lamports: a.lamports, owner: a.owner, rentEpoch: 0, space: a.data.length };
  }

  // ---- JSON-RPC
  rpc(request) {
    const { method, params = [] } = request; const context = { apiVersion: '2.2.0', slot: this.slot };
    switch (method) {
      case 'getGenesisHash': return this.genesis;
      case 'getSlot': return this.slot;
      case 'getBlockHeight': return this.slot - 1000;
      case 'getBlockTime': return 1_790_000_000;
      case 'getBalance': return { context, value: this.balances.get(params[0]) ?? this.accounts.get(params[0])?.lamports ?? 0 };
      case 'getAccountInfo': return { context, value: this.encode(params[0], params[1]?.dataSlice) };
      case 'getMultipleAccounts': {
        if (params[0].length > 100) throw { code: -32602, message: 'Too many inputs provided; max 100' };
        return { context, value: params[0].map(a => this.encode(a, params[1]?.dataSlice)) };
      }
      case 'getProgramAccounts': {
        const config = params[1] || {}; const rows = this.scan(params[0], config);
        if (rows.length > this.provider.gpaRowLimit) throw { http: this.provider.gpaRowLimitStatus };
        const value = rows.map(address => ({ pubkey: address, account: this.encode(address, config.dataSlice) }));
        return config.withContext ? { context, value } : value;
      }
      case 'getTokenAccountsByOwner': return { context, value: [] };
      case 'getLatestBlockhash': return { context, value: { blockhash: keyOf(`blockhash:${this.slot}`), lastValidBlockHeight: this.slot + 150 } };
      case 'getFeeForMessage': return { context, value: 5000 };
      case 'simulateTransaction': {
        const addresses = params[1]?.accounts?.addresses || [];
        return { context, value: { err: null, logs: ['Program log: mock simulation'], unitsConsumed: 42_000, returnData: null, accounts: addresses.map(a => ({ data: ['', 'base64'], executable: false, lamports: this.balances.get(a) ?? 0, owner: SYSTEM_PROGRAM, rentEpoch: 0, space: 0 })) } };
      }
      default: throw { code: -32601, message: `Method not found in mock: ${method}` };
    }
  }
  /** fetch(url, init) replacement. Records the request, applies injected provider behaviour, answers JSON-RPC. */
  fetch = async (url, init) => {
    const request = JSON.parse(String(init.body)); this.requests.push({ url, method: request.method, params: request.params });
    if (init.signal?.aborted) throw Object.assign(new Error('aborted'), { name: 'AbortError' });
    for (const rule of this.provider.inject) { const status = rule(request, url); if (status) return new Response('provider error', { status }); }
    try { return new Response(JSON.stringify({ jsonrpc: '2.0', id: request.id, result: this.rpc(request) }), { status: 200, headers: { 'content-type': 'application/json' } }); }
    catch (error) {
      if (error?.http) return new Response('Gateway Time-out', { status: error.http });
      if (error?.code) return new Response(JSON.stringify({ jsonrpc: '2.0', id: request.id, error }), { status: 200, headers: { 'content-type': 'application/json' } });
      throw error;
    }
  };
  /** web3-shaped connection without web3.js or JSON, for the isolated unit tests. */
  connection() {
    const chain = this; const calls = { getMultipleAccounts: 0, getProgramAccounts: [] };
    const decode = (address, slice) => { const a = chain.accounts.get(address); if (!a) return null; return { data: Buffer.from(slice ? a.data.subarray(slice.offset, slice.offset + slice.length) : a.data), owner: a.owner, executable: a.executable, lamports: a.lamports }; };
    return {
      calls,
      async getMultipleAccountsInfoAndContext(keys, config) {
        calls.getMultipleAccounts++;
        if (keys.length > 100) throw new Error('Too many inputs provided; max 100');
        if (config?.commitment !== 'finalized') throw new Error('mock: discovery must read at finalized commitment');
        return { context: { slot: chain.slot }, value: keys.map(k => decode(k.toBase58())) };
      },
      async getProgramAccounts(programId, config) {
        calls.getProgramAccounts.push(config);
        if (config?.commitment !== 'finalized' || config?.withContext !== true) throw new Error('mock: scans must be contextual and finalized');
        const rows = chain.scan(String(programId), config);
        if (rows.length > chain.provider.gpaRowLimit) throw new Error(`HTTP ${chain.provider.gpaRowLimitStatus}`);
        return { context: { slot: chain.slot }, value: rows.map(address => ({ pubkey: address, account: decode(address, config.dataSlice) })) };
      },
    };
  }
}

/** Minimal stand-in for the Anchor program object: discriminators, sizes and a decoder for the header fields. */
export function mockProgram(programId = keyOf('dbc-program'), { poolOffset = 72, configOffset = 8 } = {}) {
  const sizes = { virtualPool: 424, transferHookPool: 424, poolConfig: 1048, configWithTransferHook: 1128 };
  const discriminator = name => createHash('sha256').update(`account:${name}`).digest().subarray(0, 8);
  const asKey = value => ({ toBytes: () => Buffer.from(value), toBase58: () => encodeBase58(value) });
  return {
    programId, sizes, discriminator,
    account: Object.fromEntries(Object.entries(sizes).map(([name, size]) => [name, { size }])),
    coder: { accounts: {
      memcmp: name => ({ offset: 0, bytes: encodeBase58(discriminator(name)) }),
      decode: (name, data) => {
        if (name === 'virtualPool' || name === 'transferHookPool') return { poolState: { config: asKey(data.subarray(poolOffset, poolOffset + 32)), creator: asKey(data.subarray(poolOffset + 32, poolOffset + 64)), baseMint: asKey(data.subarray(poolOffset + 64, poolOffset + 96)) } };
        const config = { quoteMint: asKey(data.subarray(configOffset, configOffset + 32)), feeClaimer: asKey(data.subarray(configOffset + 32, configOffset + 64)), leftoverReceiver: asKey(data.subarray(configOffset + 64, configOffset + 96)) };
        return name === 'configWithTransferHook' ? { config } : config;
      },
    } },
  };
}
/** Account builders that only fill the header fields discovery reads. */
export function poolAccount(program, { type = 'virtualPool', config, creator = keyOf('external-creator'), mint }) {
  const data = Buffer.alloc(program.sizes?.[type] ?? 424); program.discriminator(type).copy(data);
  decodeBase58(config).copy(data, 72); decodeBase58(creator).copy(data, 104); decodeBase58(mint).copy(data, 136);
  return { owner: String(program.programId), data };
}
export function configAccount(program, { type = 'poolConfig', quoteMint = keyOf('quote'), feeClaimer, leftoverReceiver = feeClaimer }) {
  const data = Buffer.alloc(program.sizes?.[type] ?? 1048); program.discriminator(type).copy(data);
  decodeBase58(quoteMint).copy(data, 8); decodeBase58(feeClaimer).copy(data, 40); decodeBase58(leftoverReceiver).copy(data, 72);
  return { owner: String(program.programId), data };
}
