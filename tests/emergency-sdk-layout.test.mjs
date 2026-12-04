// Needs the project's installed SDKs. Never makes a network call: every request is answered by an in-memory JSON-RPC.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Connection, PublicKey, Keypair } from '@solana/web3.js';
import { DynamicBondingCurveClient, deriveDbcPoolAddress } from '@meteora-ag/dynamic-bonding-curve-sdk';
import { checkedPoolLayout, checkedConfigLayout, discoverPools, createDiscoveryFetch, POOL_HEADER_OFFSETS, CONFIG_HEADER_OFFSETS } from '../solana/emergency-discovery.mjs';
import { planDbcClaims } from '../solana/emergency-plan.mjs';
import { EMERGENCY_SOURCE } from '../solana/emergency-policy.mjs';
import { MockChain } from './helpers/mock-rpc.mjs';
import { structLayout, poolData, configData, buildAccount } from './helpers/dbc-accounts.mjs';

const offline = new Connection('https://no-network.invalid', { fetch: () => { throw new Error('Network access is forbidden in this test'); } });
const _st = new DynamicBondingCurveClient(offline, 'finalized').state; const program = typeof _st.getProgram === 'function' ? _st.getProgram() : _st.program;
const PROGRAM = program.programId.toBase58(); const SOL = 'So11111111111111111111111111111111111111112';
const fresh = () => Keypair.generate().publicKey.toBase58();

test('installed DBC SDK decoder proves the pool and config header layouts', () => {
  for (const name of ['virtualPool', 'transferHookPool']) assert.equal(checkedPoolLayout(program, name).size, 424);
  assert.equal(checkedConfigLayout(program, 'poolConfig').size, 1048);
  assert.equal(checkedConfigLayout(program, 'configWithTransferHook').size, 1128);
});
test('the header offsets equal the offsets an independent walk of the installed IDL gives', () => {
  const pool = structLayout(program.idl, 'virtualPool').fields, config = structLayout(program.idl, 'poolConfig').fields;
  assert.deepEqual({ config: 8 + pool['poolState.config'].offset, creator: 8 + pool['poolState.creator'].offset, baseMint: 8 + pool['poolState.baseMint'].offset }, { ...POOL_HEADER_OFFSETS });
  assert.deepEqual({ quoteMint: 8 + config.quoteMint.offset, feeClaimer: 8 + config.feeClaimer.offset, leftoverReceiver: 8 + config.leftoverReceiver.offset }, { ...CONFIG_HEADER_OFFSETS });
  const hook = structLayout(program.idl, 'configWithTransferHook').fields;
  assert.equal(8 + hook['config.feeClaimer'].offset, CONFIG_HEADER_OFFSETS.feeClaimer, 'the transfer-hook config embeds the same header first');
});
test('both pool variants are the only 424-byte DBC accounts, so one size-filtered scan covers them', () => {
  const sized = program.idl.accounts.filter(a => program.account[a.name].size === 424).map(a => a.name).sort();
  assert.deepEqual(sized, ['transferHookPool', 'virtualPool']);
});
test('no DBC instruction can modify a config after it is created (config reads may be reused within a run)', () => {
  const writers = program.idl.instructions.filter(ix => ix.accounts.some(a => a.name === 'config' && a.writable)).map(ix => ix.name).sort();
  assert.deepEqual(writers, ['createConfig', 'createConfigWithTransferHook']);
});
test('the pool address really is the PDA of (config, base mint, quote mint): a record without a pool field can be located', () => {
  const config = new PublicKey(fresh()), mint = new PublicKey(fresh()); const pool = deriveDbcPoolAddress(new PublicKey(SOL), mint, config);
  assert.equal(PublicKey.isOnCurve(pool.toBytes()), false); assert.ok(pool.equals(deriveDbcPoolAddress(new PublicKey(SOL), mint, config)));
});

test('END TO END over JSON-RPC: real web3.js + real coder + read-only transport find, verify and preview pools', async () => {
  const chain = new MockChain(); const logs = [];
  const configs = [fresh(), fresh(), fresh()], orphan = fresh(), foreignConfig = fresh();
  for (const c of [...configs, orphan]) chain.put(c, { owner: PROGRAM, data: configData(program, { quoteMint: SOL, feeClaimer: EMERGENCY_SOURCE, leftoverReceiver: EMERGENCY_SOURCE, migrationQuoteThreshold: 85_000_000_000n, migrationFeePercentage: 10, migrationOption: 1 }) });
  chain.put(foreignConfig, { owner: PROGRAM, data: configData(program, { quoteMint: SOL, feeClaimer: fresh(), leftoverReceiver: fresh() }) });
  const pools = configs.map((config, i) => { const pool = fresh(); chain.put(pool, { owner: PROGRAM, data: poolData(program, { config, creator: fresh(), baseMint: fresh(), baseVault: fresh(), quoteVault: fresh(), partnerQuoteFee: i === 1 ? 7_500_000n : 0n }) }); return pool; });
  const lost = fresh(); chain.put(lost, { owner: PROGRAM, data: poolData(program, { config: orphan, creator: fresh(), baseMint: fresh(), partnerQuoteFee: 42n }, 'transferHookPool') });
  for (let i = 0; i < 40; i++) chain.put(fresh(), { owner: PROGRAM, data: poolData(program, { config: foreignConfig, creator: fresh(), baseMint: fresh() }) });
  chain.put(fresh(), { owner: PROGRAM, data: buildAccount(program, 'tokenBadge', {}) }); // another account type of the program
  chain.provider.gpaRowLimit = 30; // a scan of the whole program (45 accounts here) is refused, like the 504 in production

  const connection = new Connection('https://primary.invalid/KEY', { commitment: 'finalized', disableRetryOnRateLimit: true, fetch: createDiscoveryFetch({ endpoints: ['https://primary.invalid/KEY'], fetchImpl: chain.fetch, log: s => logs.push(s) }) });
  await assert.rejects(connection.getProgramAccounts(program.programId, { filters: [{ memcmp: program.coder.accounts.memcmp('virtualPool') }], dataSlice: { offset: 0, length: 168 } }), /Discovery read failed on every configured endpoint: HTTP 504/);

  const result = await discoverPools({ program, connection, source: new PublicKey(EMERGENCY_SOURCE), knownPools: pools.map(p => [p, 'live-launch-file']), knownConfigs: new Set(configs), makeKey: a => new PublicKey(a) });
  assert.deepEqual(result.errors, []); assert.equal(result.coverage.level, 'targeted');
  assert.deepEqual(result.rows.map(r => r.publicKey).sort(), [...pools, lost].sort());
  assert.equal(result.rows.find(r => r.publicKey === lost).type, 'transferHookPool');
  assert.ok(result.configs.has(orphan), 'the config scan found a source config the registry did not list');
  // The preview path: full bytes -> real coder -> the same planner dbcPool() conditions mirror.
  const planned = Object.fromEntries(result.rows.map(row => {
    const entry = result.data.get(row.publicKey); const st = program.coder.accounts.decode(entry.type, entry.data).poolState;
    const cfg = result.configData.get(st.config.toBase58()); const config = program.coder.accounts.decode(cfg.type, cfg.data);
    return [row.publicKey, planDbcClaims(st, config.config || config, EMERGENCY_SOURCE)];
  }));
  assert.deepEqual(planned[pools[0]], []); assert.deepEqual(planned[pools[1]], ['dbc-partner-trading']); assert.deepEqual(planned[lost], ['dbc-partner-trading']);
  // What actually went over the wire.
  assert.equal(chain.count('sendTransaction') + chain.count('simulateTransaction'), 0);
  for (const filters of chain.scans().slice(1)) { const m = filters.at(-1).memcmp; assert.equal(m.encoding, 'base58'); assert.equal(new PublicKey(m.bytes).toBase58(), m.bytes); }
  assert.equal(logs.some(l => l.includes('KEY')), false, 'the endpoint credential never reaches the log');
});
