/**
 * Read-only DBC discovery, v2 (registry-verified).
 *
 * v1 asked the RPC for EVERY pool of the Meteora DBC program (all launchpads on Solana) and filtered
 * client-side. In production that response exceeded the 128 MiB body limit and the provider's gateway
 * timed it out (HTTP 504), which blocked all claims. v2 never scans the whole program:
 *
 *   1. Known pools (launch registry, prior inventory, earlier scan results) are read BY ADDRESS with
 *      getMultipleAccounts, 100 per request. This is the hot path and the only hard dependency.
 *   2. Narrow, server-side filtered scans look for pools the registry does not know: configs owned by the
 *      source, pools created by the source, and configs that have no known pool. Results are cached on
 *      disk with a TTL, run under a time budget, back off after a failure and NEVER block claims.
 *   3. An optional deep sweep checks every config for unknown pools in at most 256 filtered requests
 *      (one per leading config byte), resumable, with an exact per-config fallback for a failed bucket.
 *
 * Everything here is an INDEX. The runner still fetches full pool/config state, verifies authorities and
 * simulates before every claim. No SDK imports: unit tests run without node_modules.
 */
import path from 'node:path';
import { createHash } from 'node:crypto';
import { decodeBase58, encodeBase58, MAINNET_GENESIS } from './emergency-policy.mjs';
import { durableJson, readJson } from './emergency-journal.mjs';

export const POOL_HEADER_LENGTH = 168;
export const POOL_HEADER_OFFSETS = Object.freeze({ config: 72, creator: 104, baseMint: 136 });
export const CONFIG_HEADER_LENGTH = 104;
export const CONFIG_HEADER_OFFSETS = Object.freeze({ quoteMint: 8, feeClaimer: 40, leftoverReceiver: 72 });
export const BATCH_LIMIT = 100; // getMultipleAccounts maximum
const POOL_TYPES = ['virtualPool', 'transferHookPool'];
const CONFIG_TYPES = ['poolConfig', 'configWithTransferHook'];

const abortError = () => Object.assign(new Error('Emergency discovery stopped'), { name: 'AbortError' });
const checkStop = signal => { if (signal?.aborted) throw abortError(); };
const bytesOfKey = value => {
  const b = Buffer.from(value?.toBytes?.() || value?.toBuffer?.() || decodeBase58(String(value)));
  if (b.length !== 32) throw new Error('Invalid public key in discovery input');
  return b;
};
const stringKey = value => encodeBase58(bytesOfKey(value));
export const isPublicKeyText = value => { try { return typeof value === 'string' && decodeBase58(value).length === 32; } catch { return false; } };
const defaultKey = address => ({ toBase58: () => address, toString: () => address });
const message = error => String(error?.message || error);

// ---------------------------------------------------------------- installed-SDK layout guards
function checkedLayout(program, name, offsets, minimum, unwrap) {
  const coder = program?.coder?.accounts;
  const size = program?.account?.[name]?.size;
  if (!coder?.memcmp || !coder?.decode || !Number.isSafeInteger(size) || size < minimum || size > 4096) {
    throw new Error(`Installed DBC SDK lacks the supported ${name} account layout`);
  }
  const memcmp = coder.memcmp(name);
  const discriminator = Buffer.from(decodeBase58(memcmp?.bytes || ''));
  if (memcmp.offset !== 0 || discriminator.length !== 8) throw new Error(`Unsupported ${name} discriminator`);
  const test = Buffer.alloc(size); discriminator.copy(test);
  const sentinels = Object.fromEntries(Object.keys(offsets).map((field, i) => [field, Buffer.alloc(32, 17 * (i + 1))]));
  for (const [field, value] of Object.entries(sentinels)) value.copy(test, offsets[field]);
  const state = unwrap(coder.decode(name, test));
  for (const [field, value] of Object.entries(sentinels)) {
    if (!state?.[field] || !bytesOfKey(state[field]).equals(value)) throw new Error(`Installed SDK ${name}.${field} offset does not match; discovery blocked`);
  }
  return { name, size, memcmp, discriminator };
}
/** Prove the pool header offsets against the INSTALLED SDK decoder, before reading real accounts. */
export const checkedPoolLayout = (program, name) => checkedLayout(program, name, POOL_HEADER_OFFSETS, POOL_HEADER_LENGTH, decoded => decoded?.poolState);
/** Same proof for the config header (quote mint, fee claimer, leftover receiver). */
export const checkedConfigLayout = (program, name) => checkedLayout(program, name, CONFIG_HEADER_OFFSETS, CONFIG_HEADER_LENGTH, decoded => decoded?.config || decoded);
export const poolLayouts = program => POOL_TYPES.map(name => checkedPoolLayout(program, name));
export const configLayouts = program => CONFIG_TYPES.map(name => checkedConfigLayout(program, name));

// ---------------------------------------------------------------- account classification
function classify(layouts, programKey, account, { sliced } = {}) {
  if (!account) return { kind: 'absent' };
  const data = account.data;
  if (!Buffer.isBuffer(data)) return { kind: 'invalid', reason: 'account data is not binary' };
  if (stringKey(account.owner) !== programKey) return { kind: 'invalid', reason: 'account is not owned by the DBC program' };
  if (account.executable !== false) return { kind: 'invalid', reason: 'account is executable' };
  if (data.length < 8) return { kind: 'invalid', reason: 'account data is too short' };
  const layout = layouts.find(l => data.subarray(0, 8).equals(l.discriminator));
  if (!layout) return { kind: 'other', reason: 'account is not one of the expected DBC account types' };
  if (data.length !== (sliced ?? layout.size)) return { kind: 'invalid', reason: `unexpected ${layout.name} data length ${data.length}` };
  return { kind: 'match', layout, data };
}
const poolHeader = data => ({
  config: encodeBase58(data.subarray(72, 104)), creator: encodeBase58(data.subarray(104, 136)), baseMint: encodeBase58(data.subarray(136, 168)),
});

// ---------------------------------------------------------------- small async helpers
async function runPool(items, limit, worker) {
  let next = 0;
  const runners = Array.from({ length: Math.max(1, Math.min(limit, items.length)) }, async () => {
    for (;;) { const i = next++; if (i >= items.length) return; await worker(items[i], i); }
  });
  await Promise.all(runners);
}
const defaultSleep = (ms, signal) => new Promise((resolve, reject) => {
  if (signal?.aborted) return reject(abortError());
  const onAbort = () => { clearTimeout(timer); reject(abortError()); };
  const timer = setTimeout(() => { signal?.removeEventListener?.('abort', onAbort); resolve(); }, ms);
  signal?.addEventListener?.('abort', onAbort, { once: true });
});

/**
 * Read many accounts BY ADDRESS. One request per 100 addresses, bounded concurrency, bounded retries.
 * A failed batch is reported, never silently treated as "accounts absent".
 */
export async function readAccountsBatched({ connection, addresses, signal, concurrency = 4, retries = 2, makeKey = defaultKey, sleep = defaultSleep, onProgress = () => {} }) {
  const unique = [...new Set(addresses)];
  const batches = []; for (let i = 0; i < unique.length; i += BATCH_LIMIT) batches.push(unique.slice(i, i + BATCH_LIMIT));
  const accounts = new Map(); const failed = []; let requests = 0, done = 0, slotMin = null, slotMax = null;
  await runPool(batches, concurrency, async batch => {
    let last;
    for (let attempt = 0; attempt <= retries; attempt++) {
      checkStop(signal);
      try {
        requests++;
        const response = await connection.getMultipleAccountsInfoAndContext(batch.map(makeKey), { commitment: 'finalized' });
        checkStop(signal);
        const slot = response?.context?.slot;
        if (!Array.isArray(response?.value) || response.value.length !== batch.length || !Number.isSafeInteger(slot)) throw new Error('Invalid contextual getMultipleAccounts response');
        batch.forEach((address, i) => accounts.set(address, response.value[i] || null));
        slotMin = slotMin === null ? slot : Math.min(slotMin, slot); slotMax = slotMax === null ? slot : Math.max(slotMax, slot);
        last = null; break;
      } catch (error) {
        if (signal?.aborted || error?.name === 'AbortError') throw abortError();
        last = error;
        if (attempt < retries) await sleep(1000 * (attempt + 1) ** 2, signal);
      }
    }
    if (last) failed.push({ addresses: batch, error: message(last) });
    done += batch.length; onProgress(done, unique.length);
  });
  return { accounts, failed, requests, slotMin, slotMax };
}

/** Hot path: verify known pool addresses and return their FULL account data (the runner uses it to skip idle pools). */
export async function verifyKnownPools({ program, connection, pools, layouts = poolLayouts(program), ...read }) {
  const programKey = stringKey(program.programId);
  const result = await readAccountsBatched({ connection, addresses: pools, ...read });
  const rows = [], absent = [], invalid = []; const data = new Map();
  for (const [address, account] of result.accounts) {
    const c = classify(layouts, programKey, account);
    if (c.kind === 'absent') { absent.push(address); continue; }
    if (c.kind !== 'match') { invalid.push({ pool: address, reason: c.reason }); continue; }
    rows.push({ publicKey: address, type: c.layout.name, account: { poolState: poolHeader(c.data) } });
    data.set(address, { type: c.layout.name, data: c.data });
  }
  const unverified = result.failed.flatMap(f => f.addresses);
  return { rows, data, absent, invalid, unverified, failed: result.failed, requests: result.requests, slotMin: result.slotMin, slotMax: result.slotMax };
}

/** Read config accounts by address. No DBC instruction writes a config after creation, so the caller may memoize. */
export async function readConfigAccounts({ program, connection, configs, layouts = configLayouts(program), ...read }) {
  const programKey = stringKey(program.programId);
  const result = await readAccountsBatched({ connection, addresses: configs, ...read });
  const data = new Map(), absent = [], invalid = [];
  for (const [address, account] of result.accounts) {
    const c = classify(layouts, programKey, account);
    if (c.kind === 'absent') absent.push(address);
    else if (c.kind !== 'match') invalid.push({ config: address, reason: c.reason });
    else data.set(address, { type: c.layout.name, data: c.data });
  }
  return { data, absent, invalid, failed: result.failed, requests: result.requests };
}

// ---------------------------------------------------------------- narrow, server-side filtered scans
async function filteredScan({ program, connection, layouts, sliceLength, memcmp, bySize = true, signal, label, log }) {
  const programKey = stringKey(program.programId);
  const want = Buffer.from(decodeBase58(memcmp.bytes));
  const started = Date.now(); const rows = new Map(); let accounts = 0, ignored = 0, slot = null;
  // Every program scan costs the provider a pass over ALL accounts of the program, so requests are kept to a minimum:
  // both pool variants are 424 bytes (ONE request with a size filter); a full 32-byte wallet key is selective enough alone.
  for (const size of bySize ? [...new Set(layouts.map(l => l.size))] : [null]) {
    checkStop(signal);
    const response = await connection.getProgramAccounts(program.programId, {
      commitment: 'finalized', withContext: true,
      filters: size === null ? [{ memcmp }] : [{ dataSize: size }, { memcmp }],
      dataSlice: { offset: 0, length: sliceLength },
    });
    checkStop(signal);
    if (!Array.isArray(response?.value) || !Number.isSafeInteger(response?.context?.slot)) throw new Error(`Invalid contextual ${label} scan; result not trusted`);
    slot = slot === null ? response.context.slot : Math.min(slot, response.context.slot);
    for (const row of response.value) {
      const address = stringKey(row.pubkey); accounts++;
      if (rows.has(address)) throw new Error(`Duplicate account in ${label} scan`);
      const c = classify(layouts, programKey, row.account, { sliced: sliceLength });
      if (c.kind === 'other') { ignored++; continue; } // same size, different account type: not ours
      if (c.kind !== 'match') throw new Error(`Invalid account ${address} in ${label} scan (${c.reason}); partial results are not trusted`);
      // The provider must have applied OUR filter. A row outside it means the response is not what was asked for.
      if (!c.data.subarray(memcmp.offset, memcmp.offset + want.length).equals(want)) throw new Error(`RPC returned an account outside the requested ${label} filter`);
      rows.set(address, { publicKey: address, type: c.layout.name, data: c.data });
    }
  }
  log(`${label}: ${accounts} accounts returned, ${rows.size} relevant, slot ${slot}, ${Date.now() - started}ms`);
  return { rows: [...rows.values()], accounts, ignored, slot, elapsedMs: Date.now() - started };
}
/** Pools matching one memcmp filter (a full config key, the creator key, or a leading config byte). */
export async function scanPools({ program, connection, memcmp, layouts = poolLayouts(program), signal, label = 'pool', log = () => {} }) {
  const r = await filteredScan({ program, connection, layouts, sliceLength: POOL_HEADER_LENGTH, memcmp, signal, label, log });
  return { ...r, rows: r.rows.map(row => ({ publicKey: row.publicKey, type: row.type, account: { poolState: poolHeader(row.data) } })) };
}
/**
 * Configs the source can claim from. The SDK helper getPoolConfigsByOwner filters offset 72, which is the
 * LEFTOVER RECEIVER: a config whose fee claimer is the source but whose leftover receiver is not was invisible to it.
 * Both fields are scanned here, with 104-byte header slices instead of 1,048-byte accounts.
 */
export async function scanSourceConfigs({ program, connection, source, layouts = configLayouts(program), signal, log = () => {} }) {
  const sourceKey = stringKey(source); const found = new Map(); const scans = [];
  for (const [field, offset] of [['feeClaimer', CONFIG_HEADER_OFFSETS.feeClaimer], ['leftoverReceiver', CONFIG_HEADER_OFFSETS.leftoverReceiver]]) {
    // No size filter: the two config variants differ in size, and other account types are dropped by the type check below.
    const r = await filteredScan({ program, connection, layouts, sliceLength: CONFIG_HEADER_LENGTH, memcmp: { offset, bytes: sourceKey }, bySize: false, signal, label: `source configs by ${field}`, log });
    scans.push({ type: `configs:${field}`, slot: r.slot, accounts: r.accounts, matches: r.rows.length, elapsedMs: r.elapsedMs });
    for (const row of r.rows) {
      found.set(row.publicKey, {
        config: row.publicKey, type: row.type, quoteMint: encodeBase58(row.data.subarray(8, 40)),
        feeClaimer: encodeBase58(row.data.subarray(40, 72)) === sourceKey, leftoverReceiver: encodeBase58(row.data.subarray(72, 104)) === sourceKey,
      });
    }
  }
  return { configs: [...found.values()], scans, slot: Math.min(...scans.map(s => s.slot)) };
}

// ---------------------------------------------------------------- disk cache for the slow scans
const fresh = (entry, ttlMs, now) => { const age = now - Date.parse(entry?.at); return age >= 0 && age < ttlMs; };
const bucketOf = config => bytesOfKey(config)[0];
const bucketId = byte => byte.toString(16).padStart(2, '0');
const hashConfigs = list => createHash('sha256').update([...list].sort().join(',')).digest('hex').slice(0, 24);
/** Group configs by their first byte: one filtered scan per bucket covers every config in it. */
export function configBuckets(configs) {
  const buckets = new Map();
  for (const config of configs) { const b = bucketOf(config); if (!buckets.has(b)) buckets.set(b, []); buckets.get(b).push(config); }
  return new Map([...buckets.entries()].sort((a, b) => a[0] - b[0]).map(([b, list]) => [b, list.sort()]));
}
/**
 * Two small JSON files in the emergency directory. They hold scan RESULTS (addresses), never authority:
 * every address is re-read from chain before use, so a stale or damaged cache can only cost a rescan.
 * The deep file is written only by an explicit deep sweep, so a keeper tick cannot overwrite sweep progress.
 */
export class DiscoveryCache {
  constructor(directory, { program, source }) {
    this.identity = { version: 2, program: String(program), source: String(source) };
    this.files = directory ? { targeted: path.join(directory, 'discovery-cache.json'), deep: path.join(directory, 'discovery-deep.json') } : null;
    this.notes = [];
    this.targeted = this.load('targeted', { sourceConfigs: null, creatorPools: null, configPools: {}, failures: {} });
    this.deep = this.load('deep', { buckets: {} });
  }
  load(name, empty) {
    if (!this.files) return structuredClone(empty);
    try {
      const value = readJson(this.files[name], null);
      if (!value) return structuredClone(empty);
      if (value.version !== 2 || value.program !== this.identity.program || value.source !== this.identity.source) { this.notes.push(`${name} discovery cache belongs to another program/source/version; ignored`); return structuredClone(empty); }
      const out = structuredClone(empty);
      for (const [field, fallback] of Object.entries(empty)) {
        const v = value[field]; const isObject = typeof v === 'object' && v !== null && !Array.isArray(v);
        if (isObject) out[field] = v; else if (fallback !== null) out[field] = structuredClone(fallback);
      }
      return out;
    } catch (error) { this.notes.push(`${name} discovery cache unreadable (${message(error).slice(0, 80)}); rescanning`); return structuredClone(empty); }
  }
  save(name) {
    if (!this.files) return;
    try { durableJson(this.files[name], { ...this.identity, savedAt: new Date().toISOString(), ...this[name] }); }
    catch (error) { this.notes.push(`${name} discovery cache not saved: ${message(error).slice(0, 80)}`); }
  }
  /** Every pool address any earlier scan found. */
  pools() {
    const out = new Set();
    const add = list => { if (Array.isArray(list)) for (const p of list) if (isPublicKeyText(p)) out.add(p); };
    add(this.targeted.creatorPools?.pools);
    for (const entry of Object.values(this.targeted.configPools)) add(entry?.pools);
    for (const entry of Object.values(this.deep.buckets)) add(entry?.pools);
    return [...out];
  }
}

// ---------------------------------------------------------------- orchestration
/**
 * @returns rows (verified pool headers), data (full pool account bytes), configData (full config bytes), exclusions,
 *          errors (NON-fatal: claims still run for every verified pool), coverage and scan statistics.
 * Throws only when nothing can be trusted: SDK layout mismatch, cancellation, or no known pool batch could be read at all.
 */
export async function discoverPools({
  program, connection, scanConnection = connection, source, knownPools, knownConfigs,
  cache = new DiscoveryCache(null, { program: stringKey(program.programId), source: stringKey(source) }),
  settings = {}, deep = false, rescan = false, signal, scanSignal = signal, beforeScans = () => {}, log = () => {}, now = Date.now, makeKey = defaultKey, sleep = defaultSleep,
}) {
  const { concurrency = 4, scanConcurrency = 2, scanTtlMs = 12 * 3600_000, deepTtlMs = 168 * 3600_000, retryMs = 15 * 60_000 } = settings;
  const pLayouts = poolLayouts(program), cLayouts = configLayouts(program); // throws on an SDK layout change, before any request
  const sourceKey = stringKey(source), sourceBytes = bytesOfKey(source);
  const errors = [], exclusions = [], scans = []; const origins = new Map();
  const note = (scope, error) => { errors.push({ scope, error: message(error) }); log(`${scope}: ${message(error)}`); };
  const iso = () => new Date(now()).toISOString();
  for (const text of cache.notes) log(text);
  const addOrigin = (pool, origin) => { if (!origins.has(pool)) origins.set(pool, new Set()); origins.get(pool).add(origin); };

  const candidates = new Set();
  for (const [pool, origin] of knownPools) {
    if (!isPublicKeyText(pool)) { exclusions.push({ pool: String(pool), reason: 'Invalid pool address in the registry; not processed' }); continue; }
    candidates.add(pool); addOrigin(pool, origin);
  }
  for (const pool of cache.pools()) { if (!candidates.has(pool)) addOrigin(pool, 'discovery-cache'); candidates.add(pool); }
  const listed = new Set();
  for (const config of knownConfigs) { if (isPublicKeyText(config)) listed.add(config); else exclusions.push({ config: String(config), reason: 'Invalid config address in the registry; ignored' }); }

  // 1. HOT PATH: known pools by address.
  log(`verify ${candidates.size} known pools by address (${Math.ceil(candidates.size / BATCH_LIMIT)} batched reads, no program scan)`);
  const started = now();
  const rows = new Map(), data = new Map(); let unverified = [];
  const verify = async (addresses, label) => {
    const r = await verifyKnownPools({ program, connection, pools: addresses, layouts: pLayouts, signal, concurrency, makeKey, sleep });
    for (const row of r.rows) { rows.set(row.publicKey, row); data.set(row.publicKey, r.data.get(row.publicKey)); }
    for (const pool of r.absent) exclusions.push({ pool, reason: 'Known pool address has no account on-chain at finalized commitment (stale launch record?); skipped' });
    for (const item of r.invalid) exclusions.push({ pool: item.pool, reason: `Known pool address is not a DBC pool (${item.reason}); skipped` });
    for (const f of r.failed) note(`${label} batch read (${f.addresses.length} pools)`, f.error);
    unverified = unverified.concat(r.unverified);
    scans.push({ type: label, requests: r.requests, pools: addresses.length, verified: r.rows.length, absent: r.absent.length, invalid: r.invalid.length, unverified: r.unverified.length, slotMin: r.slotMin, slotMax: r.slotMax });
    return r;
  };
  const first = await verify([...candidates], 'known-pools');
  if (candidates.size && first.failed.length && !first.rows.length && !first.absent.length) throw new Error(`No known pool could be read from any RPC endpoint (${first.failed[0].error}); nothing can be claimed until reads work`);
  if (first.absent.length > Math.max(10, candidates.size * 0.05)) note('known-pools', `${first.absent.length} of ${candidates.size} known pools have no on-chain account; check the RPC endpoint and the launch registry`);
  log(`known pools: ${first.rows.length} verified, ${first.absent.length} absent, ${first.invalid.length} not pools, ${first.unverified.length} unread; ${now() - started}ms`);

  // 2. Narrow scans for what the registry does not know. Cached, budgeted, non-blocking.
  beforeScans(); // the caller starts its scan budget here, so time spent on the hot path above never counts against it
  let budgetSpent = false;
  const attempt = async (key, entry, ttl, run) => {
    if (!rescan && fresh(entry, ttl, now())) return 'cached';
    const failure = cache.targeted.failures[key];
    if (!rescan && failure && fresh(failure, retryMs, now())) return entry ? 'stale' : 'backoff';
    if (budgetSpent || scanSignal?.aborted) { if (signal?.aborted) throw abortError(); budgetSpent = true; return entry ? 'stale' : 'skipped'; }
    try { await run(); delete cache.targeted.failures[key]; cache.save('targeted'); return 'live'; }
    catch (error) {
      if (signal?.aborted) throw abortError();
      if (scanSignal?.aborted || error?.name === 'AbortError') { budgetSpent = true; return entry ? 'stale' : 'skipped'; }
      cache.targeted.failures[key] = { at: iso(), error: message(error).slice(0, 200) }; cache.save('targeted');
      note(`discovery scan ${key}`, error); return entry ? 'stale' : 'failed';
    }
  };

  const configState = await attempt('sourceConfigs', cache.targeted.sourceConfigs, scanTtlMs, async () => {
    const r = await scanSourceConfigs({ program, connection: scanConnection, source: sourceKey, layouts: cLayouts, signal: scanSignal, log });
    scans.push(...r.scans); cache.targeted.sourceConfigs = { at: iso(), slot: r.slot, configs: r.configs };
  });
  for (const c of cache.targeted.sourceConfigs?.configs || []) if (isPublicKeyText(c?.config)) listed.add(c.config);

  // 3. Read every listed config BY ADDRESS and keep only configs the source provably controls. A registry row can point at
  //    somebody else's config (a recovered or adopted pool); sweeping that would drag unrelated pools into the inventory.
  const configData = new Map(); const configsUnread = new Set();
  const readConfigs = async list => {
    const todo = list.filter(c => !configData.has(c)); if (!todo.length) return;
    const r = await readConfigAccounts({ program, connection, configs: todo, layouts: cLayouts, signal, concurrency, makeKey, sleep });
    for (const [config, entry] of r.data) { configData.set(config, entry); configsUnread.delete(config); }
    for (const f of r.failed) { note(`config batch read (${f.addresses.length} configs)`, f.error); for (const c of f.addresses) configsUnread.add(c); }
    for (const config of r.absent) if (listed.has(config)) exclusions.push({ config, reason: 'Listed config has no account on-chain; ignored' });
    for (const item of r.invalid) exclusions.push({ config: item.config, reason: `Listed config is not a DBC config (${item.reason}); ignored` });
    scans.push({ type: 'configs', requests: r.requests, configs: todo.length, read: r.data.size, absent: r.absent.length, invalid: r.invalid.length });
  };
  await readConfigs([...new Set([...listed, ...[...rows.values()].map(r => r.account.poolState.config)])]);
  const configs = new Set();
  for (const config of listed) {
    const entry = configData.get(config); if (!entry) continue;
    const claimer = entry.data.subarray(CONFIG_HEADER_OFFSETS.feeClaimer, CONFIG_HEADER_OFFSETS.feeClaimer + 32), receiver = entry.data.subarray(CONFIG_HEADER_OFFSETS.leftoverReceiver, CONFIG_HEADER_OFFSETS.leftoverReceiver + 32);
    if (claimer.equals(sourceBytes) || receiver.equals(sourceBytes)) configs.add(config);
    else exclusions.push({ config, reason: 'Listed config is not controlled by the source (different fee claimer and leftover receiver); not swept for unknown pools' });
  }
  const listedUnread = [...listed].filter(c => configsUnread.has(c)).length;

  const creatorState = await attempt('creatorPools', cache.targeted.creatorPools, scanTtlMs, async () => {
    const r = await scanPools({ program, connection: scanConnection, layouts: pLayouts, memcmp: { offset: POOL_HEADER_OFFSETS.creator, bytes: sourceKey }, signal: scanSignal, label: 'pools created by source', log });
    scans.push({ type: 'pools:creator', slot: r.slot, accounts: r.accounts, matches: r.rows.length, elapsedMs: r.elapsedMs });
    cache.targeted.creatorPools = { at: iso(), slot: r.slot, pools: r.rows.map(x => x.publicKey) };
  });

  const buckets = configBuckets(configs); // the controlled config set is final from here on
  const bucketFresh = byte => { const e = cache.deep.buckets[bucketId(byte)]; return fresh(e, deepTtlMs, now()) && e.configsHash === hashConfigs(buckets.get(byte) || []); };
  const exactScan = async config => {
    const r = await scanPools({ program, connection: scanConnection, layouts: pLayouts, memcmp: { offset: POOL_HEADER_OFFSETS.config, bytes: config }, signal: scanSignal, label: `pools on config ${config.slice(0, 8)}`, log });
    scans.push({ type: 'pools:config', config, slot: r.slot, accounts: r.accounts, matches: r.rows.length, elapsedMs: r.elapsedMs });
    cache.targeted.configPools[config] = { at: iso(), slot: r.slot, pools: r.rows.map(x => x.publicKey) };
  };

  // 4. Optional deep sweep: every controlled config, at most 256 filtered requests. Progress is saved per bucket, so it resumes.
  const deepStats = { requested: deep, buckets: buckets.size, fresh: 0, scanned: 0, exactFallbacks: 0, failed: 0 };
  if (deep) {
    const todo = [...buckets.entries()].filter(([byte]) => rescan || !bucketFresh(byte));
    log(`deep sweep: ${todo.length} of ${buckets.size} config buckets to scan (${configs.size} configs, ${scanConcurrency} at a time)`);
    let finished = 0;
    await runPool(todo, scanConcurrency, async ([byte, list]) => {
      checkStop(signal); const wanted = new Set(list);
      let pools = null, slot = null, accounts = 0, mode = 'prefix';
      try {
        const r = await scanPools({ program, connection: scanConnection, layouts: pLayouts, memcmp: { offset: POOL_HEADER_OFFSETS.config, bytes: encodeBase58(Buffer.from([byte])) }, signal: scanSignal, label: `deep bucket ${bucketId(byte)} (${list.length} configs)`, log });
        pools = r.rows.filter(x => wanted.has(x.account.poolState.config)).map(x => x.publicKey); slot = r.slot; accounts = r.accounts;
        scans.push({ type: 'pools:bucket', bucket: bucketId(byte), slot, accounts, matches: pools.length, elapsedMs: r.elapsedMs });
      } catch (error) {
        if (signal?.aborted || error?.name === 'AbortError') throw abortError();
        // A bucket that is too large or too slow for the provider falls back to one exact request per config in it.
        log(`deep bucket ${bucketId(byte)} failed (${message(error)}); falling back to ${list.length} exact config scans`);
        mode = 'exact'; deepStats.exactFallbacks++; pools = [];
        try { for (const config of list) { checkStop(signal); await exactScan(config); pools.push(...cache.targeted.configPools[config].pools); } }
        catch (inner) { if (signal?.aborted || inner?.name === 'AbortError') throw abortError(); pools = null; deepStats.failed++; note(`deep bucket ${bucketId(byte)}`, inner); }
        cache.save('targeted');
      }
      if (pools) { cache.deep.buckets[bucketId(byte)] = { at: iso(), slot, accounts, mode, configs: list.length, configsHash: hashConfigs(list), pools }; cache.save('deep'); deepStats.scanned++; }
      finished++; if (finished % 8 === 0 || finished === todo.length) log(`deep sweep progress: ${finished}/${todo.length} buckets`);
    });
  }

  // 5. Controlled configs with no known pool are the likeliest home of an unrecorded launch: scan each one exactly (cached).
  const mapped = new Set([...rows.values()].map(r => r.account.poolState.config));
  const unmapped = [...configs].filter(c => !mapped.has(c));
  const pendingExact = unmapped.filter(c => !bucketFresh(bucketOf(c)));
  const unmappedStats = { total: unmapped.length, covered: unmapped.length - pendingExact.length, pending: 0 };
  if (pendingExact.length) log(`${pendingExact.length} controlled configs have no known pool; checking each for unrecorded pools (results cached ${Math.round(scanTtlMs / 3600_000)}h)`);
  await runPool(pendingExact, scanConcurrency, async config => {
    const state = await attempt(`config:${config}`, cache.targeted.configPools[config], scanTtlMs, () => exactScan(config));
    if (state === 'live' || state === 'cached') unmappedStats.covered++; else unmappedStats.pending++;
  });

  // 6. Anything the scans found that is not verified yet gets the same by-address verification, and its config is read too.
  const discovered = cache.pools().filter(p => !candidates.has(p));
  for (const p of discovered) addOrigin(p, 'on-chain-scan');
  if (discovered.length) { log(`verify ${discovered.length} pools found by scans`); await verify(discovered, 'scanned-pools'); }
  for (const p of cache.targeted.creatorPools?.pools || []) if (rows.has(p)) addOrigin(p, 'on-chain-creator-scan');
  await readConfigs([...new Set([...rows.values()].map(r => r.account.poolState.config))]);

  deepStats.fresh = [...buckets.keys()].filter(bucketFresh).length;
  const deepComplete = buckets.size > 0 && deepStats.fresh === buckets.size;
  const registryVerified = unverified.length === 0;
  const targeted = ['live', 'cached'].includes(configState) && ['live', 'cached'].includes(creatorState) && unmappedStats.pending === 0 && listedUnread === 0;
  const level = !registryVerified ? 'partial' : targeted && deepComplete ? 'full' : targeted ? 'targeted' : 'registry';
  const coverage = {
    level, registryVerified, sourceConfigs: configState, creatorScan: creatorState, controlledConfigs: configs.size, listedConfigs: listed.size, listedConfigsUnread: listedUnread,
    unmappedConfigs: unmappedStats, deepSweep: { ...deepStats, complete: deepComplete, maxAgeHours: Math.round(deepTtlMs / 3600_000) }, scanBudgetExhausted: budgetSpent,
    note: level === 'full' ? 'Every controlled config was swept for unknown pools within the deep-sweep age limit.'
      : 'Claims run for every verified pool. A pool missing from the registry on a config that already has a known pool is only found by the deep sweep (npm run emergency:discover).',
  };
  return {
    rows: [...rows.values()].map(r => ({ ...r, origins: [...(origins.get(r.publicKey) || [])] })), data, configData,
    unverified: [...new Set(unverified)].map(pool => ({ pool, origins: [...(origins.get(pool) || [])] })),
    configs, exclusions, errors, scans, coverage, complete: level === 'full' && errors.length === 0,
  };
}

// ---------------------------------------------------------------- settings
function boundedInteger(value, fallback, min, max, name) {
  const n = value === undefined || value === '' ? fallback : Number(value);
  if (!Number.isSafeInteger(n) || n < min || n > max) throw new Error(`${name} must be an integer in ${min}..${max}`);
  return n;
}
export function discoveryReadSettings(env = process.env) {
  return {
    timeoutMs: boundedInteger(env.EMERGENCY_DISCOVERY_TIMEOUT_MS, 120000, 1000, 300000, 'EMERGENCY_DISCOVERY_TIMEOUT_MS'),
    maxBytes: boundedInteger(env.EMERGENCY_DISCOVERY_MAX_MB, 128, 1, 256, 'EMERGENCY_DISCOVERY_MAX_MB') * 1024 * 1024,
  };
}
export function discoveryScanSettings(env = process.env) {
  return {
    concurrency: boundedInteger(env.EMERGENCY_DISCOVERY_CONCURRENCY, 4, 1, 16, 'EMERGENCY_DISCOVERY_CONCURRENCY'),
    scanConcurrency: boundedInteger(env.EMERGENCY_DISCOVERY_SCAN_CONCURRENCY, 2, 1, 8, 'EMERGENCY_DISCOVERY_SCAN_CONCURRENCY'),
    scanTtlMs: boundedInteger(env.EMERGENCY_DISCOVERY_SCAN_TTL_MIN, 720, 5, 10080, 'EMERGENCY_DISCOVERY_SCAN_TTL_MIN') * 60_000,
    deepTtlMs: boundedInteger(env.EMERGENCY_DISCOVERY_DEEP_TTL_HOURS, 168, 1, 2160, 'EMERGENCY_DISCOVERY_DEEP_TTL_HOURS') * 3600_000,
    retryMs: boundedInteger(env.EMERGENCY_DISCOVERY_RETRY_MIN, 15, 1, 1440, 'EMERGENCY_DISCOVERY_RETRY_MIN') * 60_000,
    scanBudgetMs: boundedInteger(env.EMERGENCY_DISCOVERY_SCAN_BUDGET_S, 90, 10, 3600, 'EMERGENCY_DISCOVERY_SCAN_BUDGET_S') * 1000,
  };
}

// ---------------------------------------------------------------- transport
/**
 * Independent, read-only fetch for discovery. No signer, journal or send method.
 * Deadlines cover body download, limits reject oversized responses, errors omit credentials.
 * Each request tries every configured endpoint at most once, starting with the one that answered last.
 * A genesis read verifies each endpoint before its first account read.
 */
export function createDiscoveryFetch({ endpoints, signal, log = () => {}, timeoutMs = 120000, batchTimeoutMs = Math.min(timeoutMs, 30000), maxBytes = 128 * 1024 * 1024, fetchImpl = globalThis.fetch }) {
  const urls = [...new Set(endpoints)];
  if (!urls.length) throw new Error('No RPC endpoints for emergency discovery');
  for (const url of urls) { if (!/^https?:$/.test(new URL(url).protocol)) throw new Error('Discovery RPC must use HTTP(S)'); }
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || !Number.isSafeInteger(maxBytes) || maxBytes < 1) throw new Error('Invalid discovery transport limit');
  const verified = new Map(); let preferred = 0;
  async function read(url, request, maxSize = maxBytes, deadline = timeoutMs) {
    checkStop(signal);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), deadline);
    const merged = signal ? AbortSignal.any([signal, controller.signal]) : controller.signal;
    let reader;
    try {
      const response = await fetchImpl(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(request), redirect: 'error', signal: merged });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const contentLength = Number(response.headers.get('content-length'));
      if (Number.isFinite(contentLength) && contentLength > maxSize) throw new Error('response exceeds byte limit');
      if (!response.body) throw new Error('empty HTTP body');
      reader = response.body.getReader();
      let bytes = 0; const chunks = [];
      while (true) {
        const next = await reader.read();
        if (next.done) break;
        bytes += next.value.byteLength;
        if (bytes > maxSize) throw new Error('response exceeds byte limit');
        chunks.push(Buffer.from(next.value));
      }
      checkStop(signal);
      let result;
      try { result = JSON.parse(Buffer.concat(chunks, bytes).toString('utf8')); }
      catch { throw new Error('invalid RPC JSON'); }
      if (!result || result.jsonrpc !== '2.0' || result.id !== request.id) throw new Error('RPC response identity mismatch');
      if (result.error) throw new Error(`RPC error ${Number.isInteger(result.error.code) ? result.error.code : 'unknown'} (provider message omitted)`);
      if (!Object.hasOwn(result, 'result')) throw new Error('missing RPC result');
      return result;
    } catch (error) {
      if (signal?.aborted) throw abortError();
      if (controller.signal.aborted) throw new Error(`read exceeded ${deadline}ms deadline`);
      // Only our own errors are emitted; native fetch errors can include credential URLs.
      if (/^(HTTP \d+|response exceeds byte limit|empty HTTP body|invalid RPC JSON|RPC response identity mismatch|RPC error -?\d+ \(provider message omitted\)|RPC error unknown \(provider message omitted\)|missing RPC result)$/.test(error.message)) throw error;
      throw new Error('network/read failure (details omitted)');
    } finally {
      clearTimeout(timer); controller.abort();
      if (reader) { try { await reader.cancel(); } catch {} }
    }
  }
  return async (_url, init) => {
    let request;
    try { request = JSON.parse(String(init?.body)); } catch { throw new Error('Discovery transport requires JSON RPC'); }
    if (!['getProgramAccounts', 'getGenesisHash', 'getMultipleAccounts'].includes(request?.method)) throw new Error('Discovery transport blocks non-allowlisted RPC methods');
    // Program scans are slow and get a log line each; the many small batched reads only log when they fail.
    const verbose = request.method === 'getProgramAccounts';
    let last = '';
    for (let step = 0; step < urls.length; step++) {
      const index = (preferred + step) % urls.length; const url = urls[index];
      checkStop(signal);
      const label = `discovery RPC ${index + 1} ${new URL(url).hostname}`;
      const started = Date.now(); if (verbose) log(`${label} ${request.method} START`);
      try {
        if (!verified.has(url)) {
          const p = read(url, { jsonrpc: '2.0', id: 'emergency-discovery-genesis', method: 'getGenesisHash', params: [] }, 4096, batchTimeoutMs)
            .then(r => { if (r.result !== MAINNET_GENESIS) throw new Error('endpoint is not mainnet-beta'); });
          verified.set(url, p);
        }
        await verified.get(url);
        const result = await read(url, request, maxBytes, verbose ? timeoutMs : batchTimeoutMs);
        if (verbose) log(`${label} ${request.method} DONE ${Date.now() - started}ms`);
        preferred = index;
        return new Response(JSON.stringify(result), { status: 200, headers: { 'content-type': 'application/json' } });
      } catch (error) {
        if (signal?.aborted) throw abortError();
        verified.delete(url); last = error.message;
        log(`${label} ${request.method} FAILED: ${last}`);
      }
    }
    throw new Error(`Discovery read failed on every configured endpoint: ${last}`);
  };
}
