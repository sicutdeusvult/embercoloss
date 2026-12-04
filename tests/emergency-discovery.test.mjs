import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { encodeBase58, MAINNET_GENESIS, EMERGENCY_SOURCE } from '../solana/emergency-policy.mjs';
import {
  checkedPoolLayout, checkedConfigLayout, discoverPools, verifyKnownPools, scanPools, scanSourceConfigs, configBuckets, DiscoveryCache,
  createDiscoveryFetch, discoveryReadSettings, discoveryScanSettings, BATCH_LIMIT,
} from '../solana/emergency-discovery.mjs';
import { MockChain, mockProgram, poolAccount, configAccount, keyOf } from './helpers/mock-rpc.mjs';

const SOURCE = EMERGENCY_SOURCE;
const temp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'ember-discovery-test-'));
const noSleep = async () => {};

/** An Ember-shaped chain: one source-controlled config + pool per launch, some configs without a pool, a foreign population. */
function ember({ launches = 40, orphans = 3, foreign = 300 } = {}) {
  const program = mockProgram(); const chain = new MockChain(); const pools = new Map(); const configs = new Set(); const orphanConfigs = [];
  for (let i = 0; i < launches; i++) {
    const config = keyOf(`config:${i}`), pool = keyOf(`pool:${i}`);
    chain.put(config, configAccount(program, { feeClaimer: SOURCE })); chain.put(pool, poolAccount(program, { config, mint: keyOf(`mint:${i}`) }));
    pools.set(pool, 'live-launch-file'); configs.add(config);
  }
  for (let i = 0; i < orphans; i++) { const config = keyOf(`orphan-config:${i}`); chain.put(config, configAccount(program, { feeClaimer: SOURCE })); orphanConfigs.push(config); }
  for (let i = 0; i < foreign; i++) {
    const config = keyOf(`foreign-config:${i % 50}`);
    if (i < 50) chain.put(config, configAccount(program, { feeClaimer: keyOf('other-launchpad') }));
    chain.put(keyOf(`foreign-pool:${i}`), poolAccount(program, { config, mint: keyOf(`foreign-mint:${i}`) }));
  }
  return { program, chain, pools, configs, orphanConfigs };
}
const run = (f, overrides = {}) => {
  const connection = overrides.connection || f.chain.connection();
  return discoverPools({ program: f.program, connection, source: SOURCE, knownPools: f.pools, knownConfigs: f.configs, sleep: noSleep, ...overrides }).then(result => ({ result, connection }));
};
const scanFilters = connection => connection.calls.getProgramAccounts.map(c => c.filters);

// ------------------------------------------------------------------ the reported failure, and the hot path that replaces it
test('REGRESSION: the v1 program-wide scan is impossible on a provider that times out giant scans; v2 completes on the same provider', async () => {
  const f = ember({ launches: 2821, orphans: 21, foreign: 60_000 });
  f.chain.provider.gpaRowLimit = 20_000; // like production: a response this large never arrives (HTTP 504)
  const connection = f.chain.connection();
  // What v1 sent: only a discriminator filter, i.e. every DBC pool of every launchpad.
  await assert.rejects(connection.getProgramAccounts(f.program.programId, { commitment: 'finalized', withContext: true, filters: [{ memcmp: f.program.coder.accounts.memcmp('virtualPool') }], dataSlice: { offset: 0, length: 168 } }), /HTTP 504/);
  connection.calls.getProgramAccounts.length = 0;
  const { result } = await run(f, { connection });
  assert.equal(result.rows.length, 2821); assert.equal(result.unverified.length, 0); assert.deepEqual(result.errors, []);
  assert.equal(result.coverage.level, 'targeted'); assert.equal(result.coverage.registryVerified, true);
  // 29 pool batches + 29 config batches (2,842 configs) and NOT ONE scan without a narrow data filter.
  assert.equal(connection.calls.getMultipleAccounts, Math.ceil(2821 / BATCH_LIMIT) + Math.ceil(2842 / BATCH_LIMIT));
  for (const filters of scanFilters(connection)) {
    const memcmp = filters.at(-1).memcmp;
    assert.ok([40, 72, 104].includes(memcmp.offset)); assert.ok(memcmp.bytes.length >= 32, 'every targeted scan filters on a full 32-byte key');
  }
  // 2 source-config scans + 1 creator scan + one exact scan per config without a known pool. Nothing proportional to 2,842.
  assert.equal(connection.calls.getProgramAccounts.length, 2 + 1 + 21);
});
test('known pools are read by address in batches of at most 100', async () => {
  const f = ember({ launches: 250, orphans: 0, foreign: 0 }); const connection = f.chain.connection();
  const r = await verifyKnownPools({ program: f.program, connection, pools: [...f.pools.keys()], sleep: noSleep });
  assert.equal(r.rows.length, 250); assert.equal(r.requests, 3); assert.equal(connection.calls.getMultipleAccounts, 3); assert.equal(connection.calls.getProgramAccounts.length, 0);
  assert.equal(r.data.get(r.rows[0].publicKey).data.length, 424, 'full account data is kept for the idle-pool preview');
});
test('on-chain header wins over a stale registry record', async () => {
  const f = ember({ launches: 2, orphans: 0, foreign: 0 }); const [pool] = f.pools.keys();
  const { result } = await run(f);
  assert.equal(result.rows.find(r => r.publicKey === pool).account.poolState.config, keyOf('config:0'));
  assert.deepEqual(result.rows.find(r => r.publicKey === pool).origins, ['live-launch-file']);
});
test('a stale launch record (no account on-chain) is reported and skipped; it does not block the other pools', async () => {
  const f = ember({ launches: 30, orphans: 0, foreign: 0 }); const ghost = keyOf('never-landed'); f.pools.set(ghost, 'live-launch-file');
  const { result } = await run(f);
  assert.equal(result.rows.length, 30); assert.deepEqual(result.errors, []);
  assert.ok(result.exclusions.some(e => e.pool === ghost && /no account on-chain/.test(e.reason)));
});
test('a registry address that is not a DBC pool is excluded: wrong owner, type, size or executable', async () => {
  const f = ember({ launches: 3, orphans: 0, foreign: 0 });
  const bad = { owner: keyOf('bad-owner'), type: keyOf('bad-type'), size: keyOf('bad-size'), exec: keyOf('bad-exec') };
  const good = () => poolAccount(f.program, { config: keyOf('config:0'), mint: keyOf('m') });
  f.chain.put(bad.owner, { ...good(), owner: keyOf('another-program') });
  f.chain.put(bad.type, configAccount(f.program, { feeClaimer: SOURCE }));
  f.chain.put(bad.size, { ...good(), data: good().data.subarray(0, 400) });
  f.chain.put(bad.exec, { ...good(), executable: true });
  for (const p of Object.values(bad)) f.pools.set(p, 'live-launch-file');
  f.pools.set('not-base58-0OIl', 'live-launch-file');
  const { result } = await run(f);
  assert.equal(result.rows.length, 3);
  for (const p of Object.values(bad)) assert.ok(result.exclusions.some(e => e.pool === p && /not a DBC pool/.test(e.reason)), p);
  assert.ok(result.exclusions.some(e => e.pool === 'not-base58-0OIl' && /Invalid pool address/.test(e.reason)));
});
test('a transient batch failure is retried; a persistent one leaves those pools for the per-pool path and does not stop the rest', async () => {
  const f = ember({ launches: 250, orphans: 0, foreign: 0 }); const connection = f.chain.connection(); const original = connection.getMultipleAccountsInfoAndContext; let calls = 0;
  connection.getMultipleAccountsInfoAndContext = async (...a) => { calls++; if (calls === 2) throw new Error('HTTP 429'); return original(...a); };
  const ok = await run(f, { connection, settings: { concurrency: 1 } });
  assert.equal(ok.result.rows.length, 250); assert.deepEqual(ok.result.errors, []);
  const c2 = f.chain.connection(); const o2 = c2.getMultipleAccountsInfoAndContext; const firstBatch = new Set([...f.pools.keys()].slice(0, 100));
  c2.getMultipleAccountsInfoAndContext = async (keys, cfg) => { if (firstBatch.has(keys[0].toBase58())) throw new Error('HTTP 502'); return o2(keys, cfg); };
  const partial = await run(f, { connection: c2, settings: { concurrency: 1 } });
  assert.equal(partial.result.rows.length, 150); assert.equal(partial.result.unverified.length, 100);
  assert.equal(partial.result.coverage.level, 'partial'); assert.equal(partial.result.complete, false);
  assert.ok(partial.result.errors.some(e => /known-pools batch read \(100 pools\)/.test(e.scope) && /HTTP 502/.test(e.error)));
});
test('when no known pool can be read at all, discovery stops instead of reporting an empty platform', async () => {
  const f = ember({ launches: 5, orphans: 0, foreign: 0 }); const connection = f.chain.connection();
  connection.getMultipleAccountsInfoAndContext = async () => { throw new Error('HTTP 503'); };
  await assert.rejects(run(f, { connection }), /No known pool could be read/);
});
test('an implausible number of absent pools is flagged (wrong or broken endpoint), without blocking', async () => {
  const f = ember({ launches: 20, orphans: 0, foreign: 0 }); for (let i = 0; i < 15; i++) f.pools.set(keyOf(`ghost:${i}`), 'live-launch-file');
  const { result } = await run(f);
  assert.equal(result.rows.length, 20); assert.ok(result.errors.some(e => /15 of 35 known pools have no on-chain account/.test(e.error)));
});
test('cancelled discovery starts no RPC request', async () => {
  const f = ember({ launches: 5 }); const controller = new AbortController(); controller.abort(); const connection = f.chain.connection();
  await assert.rejects(run(f, { connection, signal: controller.signal }), /stopped/);
  assert.equal(connection.calls.getMultipleAccounts, 0); assert.equal(connection.calls.getProgramAccounts.length, 0);
});

// ------------------------------------------------------------------ installed-SDK layout guards
test('SDK layout changes are rejected before any network call', async () => {
  const f = ember({ launches: 2 }); const connection = f.chain.connection();
  await assert.rejects(run({ ...f, program: mockProgram(f.program.programId, { poolOffset: 80 }) }, { connection }), /virtualPool\.config offset does not match/);
  await assert.rejects(run({ ...f, program: mockProgram(f.program.programId, { configOffset: 16 }) }, { connection }), /poolConfig\.quoteMint offset does not match/);
  assert.equal(connection.calls.getMultipleAccounts, 0); assert.equal(connection.calls.getProgramAccounts.length, 0);
});
test('a missing transfer-hook SDK variant is rejected instead of silently skipped', () => {
  const program = mockProgram(); delete program.account.transferHookPool;
  assert.throws(() => checkedPoolLayout(program, 'transferHookPool'), /lacks the supported/);
  const p2 = mockProgram(); delete p2.account.configWithTransferHook;
  assert.throws(() => checkedConfigLayout(p2, 'configWithTransferHook'), /lacks the supported/);
});

// ------------------------------------------------------------------ narrow scans for what the registry does not know
test('source configs are found by fee claimer AND by leftover receiver (the SDK helper only filters the leftover receiver)', async () => {
  const program = mockProgram(); const chain = new MockChain();
  const claimerOnly = keyOf('claimer-only'), receiverOnly = keyOf('receiver-only'), both = keyOf('both'), hook = keyOf('hook'), foreign = keyOf('foreign');
  chain.put(claimerOnly, configAccount(program, { feeClaimer: SOURCE, leftoverReceiver: keyOf('someone') }));
  chain.put(receiverOnly, configAccount(program, { feeClaimer: keyOf('someone'), leftoverReceiver: SOURCE }));
  chain.put(both, configAccount(program, { feeClaimer: SOURCE }));
  chain.put(hook, configAccount(program, { type: 'configWithTransferHook', feeClaimer: SOURCE }));
  chain.put(foreign, configAccount(program, { feeClaimer: keyOf('someone') }));
  const r = await scanSourceConfigs({ program, connection: chain.connection(), source: SOURCE });
  assert.deepEqual(r.configs.map(c => c.config).sort(), [claimerOnly, receiverOnly, both, hook].sort());
  assert.deepEqual(r.configs.find(c => c.config === claimerOnly), { config: claimerOnly, type: 'poolConfig', quoteMint: keyOf('quote'), feeClaimer: true, leftoverReceiver: false });
  assert.equal(r.configs.find(c => c.config === hook).type, 'configWithTransferHook');
});
test('an unrecorded pool on a config that has no known pool is found, verified by address and returned', async () => {
  const f = ember({ launches: 10, orphans: 2, foreign: 100 }); const lost = keyOf('lost-launch');
  f.chain.put(lost, poolAccount(f.program, { config: f.orphanConfigs[1], mint: keyOf('lost-mint') }));
  const { result } = await run(f);
  const row = result.rows.find(r => r.publicKey === lost);
  assert.ok(row); assert.deepEqual(row.origins, ['on-chain-scan']); assert.equal(row.account.poolState.config, f.orphanConfigs[1]);
  assert.ok(result.data.has(lost)); assert.ok(result.configData.has(f.orphanConfigs[1]));
  assert.deepEqual(result.coverage.unmappedConfigs, { total: 2, covered: 2, pending: 0 });
});
test('transfer-hook pools are found by the same single scan (both variants share one account size)', async () => {
  const f = ember({ launches: 2, orphans: 1, foreign: 0 }); const hooked = keyOf('hooked');
  f.chain.put(hooked, poolAccount(f.program, { type: 'transferHookPool', config: f.orphanConfigs[0], mint: keyOf('hm') }));
  const { result, connection } = await run(f);
  assert.equal(result.rows.find(r => r.publicKey === hooked).type, 'transferHookPool');
  assert.equal(connection.calls.getProgramAccounts.filter(c => c.filters.at(-1).memcmp.offset === 72 && c.dataSlice.length === 168).length, 1);
});
test('a pool the source created on somebody else\'s config is found by the creator scan', async () => {
  const f = ember({ launches: 3, orphans: 0, foreign: 50 }); const mine = keyOf('source-created');
  f.chain.put(mine, poolAccount(f.program, { config: keyOf('foreign-config:7'), creator: SOURCE, mint: keyOf('sm') }));
  const { result } = await run(f);
  const row = result.rows.find(r => r.publicKey === mine);
  assert.deepEqual(row.origins.sort(), ['on-chain-creator-scan', 'on-chain-scan']); assert.equal(row.account.poolState.creator, SOURCE);
  assert.ok(result.configData.has(keyOf('foreign-config:7')), 'its config is read so the pool can be previewed');
});
test('a registry config that the source does not control is NOT swept: unrelated pools stay out of the inventory', async () => {
  const f = ember({ launches: 3, orphans: 0, foreign: 200 }); const recovered = keyOf('foreign-pool:5');
  f.pools.set(recovered, 'live-launch-file'); f.configs.add(keyOf('foreign-config:5')); // e.g. a row written by solana-recover-launch
  const { result, connection } = await run(f, { deep: true });
  assert.equal(result.rows.length, 4); assert.ok(result.rows.some(r => r.publicKey === recovered));
  assert.ok(result.exclusions.some(e => e.config === keyOf('foreign-config:5') && /not controlled by the source/.test(e.reason)));
  assert.equal(result.configs.has(keyOf('foreign-config:5')), false);
  assert.equal(connection.calls.getProgramAccounts.some(c => c.filters.at(-1).memcmp.bytes === keyOf('foreign-config:5')), false);
});
test('a failing scan never blocks claims: pools are still returned, the failure is reported, backed off, then retried', async () => {
  const f = ember({ launches: 12, orphans: 1, foreign: 0 }); const directory = temp(); let clock = Date.parse('2026-09-18T19:00:00Z');
  const cacheOf = () => new DiscoveryCache(directory, { program: f.program.programId, source: SOURCE });
  const broken = f.chain.connection(); broken.getProgramAccounts = async config => { broken.calls.getProgramAccounts.push(config); throw new Error('HTTP 504'); };
  const a = await run(f, { scanConnection: broken, cache: cacheOf(), now: () => clock });
  assert.equal(a.result.rows.length, 12); assert.equal(a.result.coverage.level, 'registry'); assert.equal(a.result.coverage.sourceConfigs, 'failed'); assert.equal(a.result.complete, false);
  assert.equal(a.result.errors.filter(e => /HTTP 504/.test(e.error)).length, 2, 'config scan and creator scan (the config without a pool is only known once the config scan works)');
  const attempts = broken.calls.getProgramAccounts.length;
  clock += 5 * 60_000; // next keeper tick: the failing provider is NOT hammered again
  const b = await run(f, { scanConnection: broken, cache: cacheOf(), now: () => clock });
  assert.equal(b.result.rows.length, 12); assert.equal(broken.calls.getProgramAccounts.length, attempts); assert.equal(b.result.coverage.sourceConfigs, 'backoff'); assert.deepEqual(b.result.errors, []);
  clock += 16 * 60_000; // after the back-off the scans are tried again, and now succeed
  const healthy = f.chain.connection();
  const c = await run(f, { scanConnection: healthy, cache: cacheOf(), now: () => clock });
  assert.equal(c.result.coverage.level, 'targeted'); assert.equal(c.result.coverage.sourceConfigs, 'live'); assert.deepEqual(c.result.errors, []);
});
test('scan results are cached on disk: the next run inside the TTL sends no program scan at all', async () => {
  const f = ember({ launches: 12, orphans: 2, foreign: 40 }); const directory = temp(); let clock = Date.parse('2026-09-18T19:00:00Z');
  const cacheOf = () => new DiscoveryCache(directory, { program: f.program.programId, source: SOURCE });
  const first = await run(f, { cache: cacheOf(), now: () => clock });
  assert.equal(first.connection.calls.getProgramAccounts.length, 2 + 1 + 2);
  clock += 11 * 3600_000;
  const second = await run(f, { cache: cacheOf(), now: () => clock });
  assert.equal(second.connection.calls.getProgramAccounts.length, 0); assert.equal(second.result.coverage.sourceConfigs, 'cached'); assert.equal(second.result.coverage.level, 'targeted');
  clock += 2 * 3600_000; // past the 12 h TTL
  const third = await run(f, { cache: cacheOf(), now: () => clock });
  assert.equal(third.connection.calls.getProgramAccounts.length, 5);
  const forced = await run(f, { cache: cacheOf(), now: () => clock, rescan: true });
  assert.equal(forced.connection.calls.getProgramAccounts.length, 5, '--rescan ignores fresh cache entries');
  assert.equal(fs.existsSync(path.join(directory, 'discovery-deep.json')), false, 'only an explicit deep sweep writes the deep file');
});
test('cached addresses are re-verified on-chain; a foreign or damaged cache is ignored', async () => {
  const f = ember({ launches: 4, orphans: 1, foreign: 0 }); const directory = temp();
  const gone = keyOf('cached-but-gone');
  fs.writeFileSync(path.join(directory, 'discovery-cache.json'), JSON.stringify({ version: 2, program: f.program.programId, source: SOURCE, sourceConfigs: null, creatorPools: { at: new Date().toISOString(), slot: 1, pools: [gone, 'garbage'] }, configPools: [], failures: 'x' }));
  const { result } = await run(f, { cache: new DiscoveryCache(directory, { program: f.program.programId, source: SOURCE }) });
  assert.equal(result.rows.length, 4); assert.ok(result.exclusions.some(e => e.pool === gone && /no account on-chain/.test(e.reason)));
  fs.writeFileSync(path.join(directory, 'discovery-cache.json'), '{ not json');
  const damaged = new DiscoveryCache(directory, { program: f.program.programId, source: SOURCE });
  assert.match(damaged.notes[0], /unreadable/); assert.deepEqual(damaged.pools(), []);
  fs.writeFileSync(path.join(directory, 'discovery-cache.json'), JSON.stringify({ version: 2, program: 'other', source: SOURCE, creatorPools: { pools: [gone] } }));
  assert.deepEqual(new DiscoveryCache(directory, { program: f.program.programId, source: SOURCE }).pools(), []);
});
test('the scan budget ends the optional scans, never the run; an operator stop still ends the run', async () => {
  const f = ember({ launches: 6, orphans: 3, foreign: 0 }); const budget = new AbortController(); const connection = f.chain.connection(); const original = connection.getProgramAccounts; let scans = 0;
  connection.getProgramAccounts = async (...a) => { if (++scans === 3) { budget.abort(); throw Object.assign(new Error('Emergency discovery stopped'), { name: 'AbortError' }); } return original(...a); };
  const { result } = await run(f, { connection, scanSignal: budget.signal, settings: { scanConcurrency: 1 } });
  assert.equal(result.rows.length, 6); assert.deepEqual(result.errors, []); assert.equal(result.coverage.scanBudgetExhausted, true); assert.equal(result.coverage.level, 'registry');
  assert.equal(scans, 3, 'nothing is scanned after the budget is spent');
  const stop = new AbortController(); const c2 = f.chain.connection(); const o2 = c2.getProgramAccounts;
  c2.getProgramAccounts = async (...a) => { stop.abort(); return o2(...a); };
  await assert.rejects(run(f, { connection: c2, signal: stop.signal, scanSignal: stop.signal }), /stopped/);
});
test('the scan budget clock starts after the known pools were read, not before', async () => {
  const f = ember({ launches: 5, orphans: 0, foreign: 0 }); const connection = f.chain.connection(); const order = [];
  const reads = connection.getMultipleAccountsInfoAndContext, scans = connection.getProgramAccounts;
  connection.getMultipleAccountsInfoAndContext = async (...a) => { order.push('read'); return reads(...a); };
  connection.getProgramAccounts = async (...a) => { order.push('scan'); return scans(...a); };
  await run(f, { connection, beforeScans: () => order.push('BUDGET-STARTS') });
  assert.equal(order.indexOf('BUDGET-STARTS'), order.indexOf('read') + 1); assert.ok(order.indexOf('BUDGET-STARTS') < order.indexOf('scan'));
  assert.equal(order.filter(x => x === 'BUDGET-STARTS').length, 1);
});
test('scan responses are not trusted blindly: rows outside the filter, duplicates and malformed accounts are refused', async () => {
  const f = ember({ launches: 3, orphans: 0, foreign: 5 }); const config = keyOf('config:1'); const memcmp = { offset: 72, bytes: config };
  const good = f.chain.connection();
  assert.equal((await scanPools({ program: f.program, connection: good, memcmp })).rows.length, 1);
  const respond = value => ({ getProgramAccounts: async () => ({ context: { slot: 9 }, value }) });
  const account = address => ({ pubkey: address, account: { data: Buffer.from(f.chain.accounts.get(address).data.subarray(0, 168)), owner: f.program.programId, executable: false } });
  await assert.rejects(scanPools({ program: f.program, connection: respond([account(keyOf('foreign-pool:0'))]), memcmp }), /outside the requested/);
  await assert.rejects(scanPools({ program: f.program, connection: respond([account(keyOf('pool:1')), account(keyOf('pool:1'))]), memcmp }), /Duplicate account/);
  const truncated = account(keyOf('pool:1')); truncated.account.data = truncated.account.data.subarray(0, 100);
  await assert.rejects(scanPools({ program: f.program, connection: respond([truncated]), memcmp }), /Invalid account/);
  const wrongOwner = account(keyOf('pool:1')); wrongOwner.account.owner = keyOf('x');
  await assert.rejects(scanPools({ program: f.program, connection: respond([wrongOwner]), memcmp }), /Invalid account/);
  await assert.rejects(scanPools({ program: f.program, connection: { getProgramAccounts: async () => [] }, memcmp }), /Invalid contextual/);
  // A different account type that merely shares the size is ignored, not fatal.
  const other = account(keyOf('pool:1')); other.account.data = Buffer.from(other.account.data); other.account.data.fill(7, 0, 8);
  const mixed = await scanPools({ program: f.program, connection: respond([other, account(keyOf('pool:1'))]), memcmp });
  assert.equal(mixed.rows.length, 1); assert.equal(mixed.ignored, 1);
});

// ------------------------------------------------------------------ deep sweep
test('deep sweep: 2,842 configs are covered by at most 256 bucket scans, and it finds what the targeted scans cannot', async () => {
  const f = ember({ launches: 2821, orphans: 21, foreign: 60_000 }); f.chain.provider.gpaRowLimit = 20_000;
  // A launch whose record was overwritten, on a config that ALREADY has a known pool: invisible to the targeted scans.
  const lost = keyOf('overwritten-record'); f.chain.put(lost, poolAccount(f.program, { config: keyOf('config:1234'), mint: keyOf('lost-mint-2') }));
  const directory = temp(); const cacheOf = () => new DiscoveryCache(directory, { program: f.program.programId, source: SOURCE });
  const plain = await run(f, { cache: cacheOf() });
  assert.equal(plain.result.rows.some(r => r.publicKey === lost), false); assert.equal(plain.result.coverage.level, 'targeted'); assert.equal(plain.result.complete, false);
  const deep = await run(f, { cache: cacheOf(), deep: true });
  const bucketScans = deep.connection.calls.getProgramAccounts.filter(c => c.filters.at(-1).memcmp.bytes.length <= 2);
  assert.ok(bucketScans.length <= 256 && bucketScans.length >= 250, `bucket scans: ${bucketScans.length}`);
  assert.equal(deep.connection.calls.getProgramAccounts.length, bucketScans.length, 'fresh targeted results are reused; no exact scan was needed');
  assert.ok(deep.result.rows.some(r => r.publicKey === lost)); assert.equal(deep.result.rows.length, 2822);
  assert.equal(deep.result.coverage.level, 'full'); assert.equal(deep.result.coverage.deepSweep.complete, true); assert.equal(deep.result.complete, true);
  // The keeper's next ordinary run inherits the result from disk: full coverage, the found pool, and no scans.
  const next = await run(f, { cache: cacheOf() });
  assert.equal(next.connection.calls.getProgramAccounts.length, 0); assert.equal(next.result.coverage.level, 'full'); assert.ok(next.result.rows.some(r => r.publicKey === lost));
});
test('deep sweep resumes after an interruption and only scans the buckets that are missing', async () => {
  const f = ember({ launches: 400, orphans: 0, foreign: 500 }); const directory = temp(); const cacheOf = () => new DiscoveryCache(directory, { program: f.program.programId, source: SOURCE });
  const total = configBuckets(f.configs).size; const stop = new AbortController(); const connection = f.chain.connection(); const original = connection.getProgramAccounts; let buckets = 0;
  connection.getProgramAccounts = async (id, config) => { if (config.filters.at(-1).memcmp.bytes.length <= 2 && ++buckets > 40) { stop.abort(); throw Object.assign(new Error('Emergency discovery stopped'), { name: 'AbortError' }); } return original(id, config); };
  await assert.rejects(run(f, { connection, cache: cacheOf(), deep: true, signal: stop.signal, scanSignal: stop.signal, settings: { scanConcurrency: 1 } }), /stopped/);
  assert.equal(Object.keys(cacheOf().deep.buckets).length, 40);
  const resumed = await run(f, { cache: cacheOf(), deep: true });
  assert.equal(resumed.connection.calls.getProgramAccounts.filter(c => c.filters.at(-1).memcmp.bytes.length <= 2).length, total - 40);
  assert.equal(resumed.result.coverage.level, 'full');
});
test('a bucket the provider cannot serve falls back to exact per-config scans for that bucket only', async () => {
  const f = ember({ launches: 300, orphans: 0, foreign: 0 }); const buckets = configBuckets(f.configs); const [byte, list] = [...buckets.entries()].find(([, l]) => l.length >= 2);
  const connection = f.chain.connection(); const original = connection.getProgramAccounts; const prefix = encodeBase58(Buffer.from([byte]));
  connection.getProgramAccounts = async (id, config) => { if (config.filters.at(-1).memcmp.bytes === prefix) { connection.calls.getProgramAccounts.push(config); throw new Error('response exceeds byte limit'); } return original(id, config); };
  const { result } = await run(f, { connection, deep: true });
  assert.equal(result.coverage.deepSweep.exactFallbacks, 1); assert.equal(result.coverage.deepSweep.failed, 0); assert.equal(result.coverage.level, 'full'); assert.deepEqual(result.errors, []);
  const exact = connection.calls.getProgramAccounts.filter(c => list.includes(c.filters.at(-1).memcmp.bytes));
  assert.equal(exact.length, list.length);
});
test('a new config in a bucket makes that bucket stale; untouched buckets stay fresh', async () => {
  const f = ember({ launches: 120, orphans: 0, foreign: 0 }); const directory = temp(); const cacheOf = () => new DiscoveryCache(directory, { program: f.program.programId, source: SOURCE });
  await run(f, { cache: cacheOf(), deep: true });
  const added = keyOf('config-created-later'); f.chain.put(added, configAccount(f.program, { feeClaimer: SOURCE })); f.configs.add(added);
  const after = await run(f, { cache: cacheOf() });
  assert.equal(after.result.coverage.level, 'targeted'); assert.equal(after.result.coverage.deepSweep.fresh, after.result.coverage.deepSweep.buckets - 1);
  const again = await run(f, { cache: cacheOf(), deep: true });
  assert.equal(again.connection.calls.getProgramAccounts.filter(c => c.filters.at(-1).memcmp.bytes.length <= 2).length, 1); assert.equal(again.result.coverage.level, 'full');
});

// ------------------------------------------------------------------ settings
test('discovery settings validate bounded values', () => {
  assert.deepEqual(discoveryReadSettings({}), { timeoutMs: 120000, maxBytes: 128 * 1024 * 1024 });
  assert.throws(() => discoveryReadSettings({ EMERGENCY_DISCOVERY_TIMEOUT_MS: 'NaN' }), /integer/);
  assert.throws(() => discoveryReadSettings({ EMERGENCY_DISCOVERY_MAX_MB: '1024' }), /integer/);
  assert.deepEqual(discoveryScanSettings({}), { concurrency: 4, scanConcurrency: 2, scanTtlMs: 720 * 60_000, deepTtlMs: 168 * 3600_000, retryMs: 15 * 60_000, scanBudgetMs: 90_000 });
  assert.equal(discoveryScanSettings({ EMERGENCY_DISCOVERY_SCAN_BUDGET_S: '300' }).scanBudgetMs, 300_000);
  for (const bad of [{ EMERGENCY_DISCOVERY_CONCURRENCY: '0' }, { EMERGENCY_DISCOVERY_SCAN_CONCURRENCY: '99' }, { EMERGENCY_DISCOVERY_SCAN_TTL_MIN: '1' }, { EMERGENCY_DISCOVERY_DEEP_TTL_HOURS: 'week' }, { EMERGENCY_DISCOVERY_RETRY_MIN: '-1' }, { EMERGENCY_DISCOVERY_SCAN_BUDGET_S: '5' }]) assert.throws(() => discoveryScanSettings(bad), /integer/);
});

// ------------------------------------------------------------------ read-only transport
const request = { jsonrpc: '2.0', id: 'test', method: 'getProgramAccounts', params: [] };
const args = req => ['', { body: JSON.stringify(req) }];
const response = (req, result) => new Response(JSON.stringify({ jsonrpc: '2.0', id: req.id, result }), { status: 200 });
test('read-only transport checks endpoint genesis and returns a contextual account response', async () => {
  const calls = []; const logs = [];
  const f = createDiscoveryFetch({ endpoints: ['https://rpc.invalid/SECRET'], log: s => logs.push(s), fetchImpl: async (url, init) => {
    const req = JSON.parse(init.body); calls.push(req.method); assert.equal(init.redirect, 'error');
    return response(req, req.method === 'getGenesisHash' ? MAINNET_GENESIS : { context: { slot: 1 }, value: [] });
  } });
  const r = await f(...args(request)); assert.deepEqual((await r.json()).result, { context: { slot: 1 }, value: [] });
  assert.deepEqual(calls, ['getGenesisHash', 'getProgramAccounts']); assert.equal(logs.some(s => s.includes('SECRET')), false);
});
test('all transaction submission methods are refused before fetching', async () => {
  let calls = 0; const f = createDiscoveryFetch({ endpoints: ['https://rpc.invalid'], fetchImpl: async () => { calls++; } });
  for (const method of ['sendTransaction', 'sendRawTransaction', 'requestAirdrop', 'simulateTransaction']) await assert.rejects(f(...args({ ...request, method })), /blocks/);
  assert.equal(calls, 0);
});
test('wrong-network endpoint is not used for account reads; next mainnet endpoint is tried', async () => {
  const calls = [];
  const f = createDiscoveryFetch({ endpoints: ['https://wrong.invalid', 'https://mainnet.invalid'], fetchImpl: async (url, init) => {
    const req = JSON.parse(init.body); calls.push([url, req.method]);
    return response(req, req.method === 'getGenesisHash' ? (url.includes('wrong') ? 'devnet' : MAINNET_GENESIS) : []);
  } });
  await f(...args(request));
  assert.deepEqual(calls, [['https://wrong.invalid', 'getGenesisHash'], ['https://mainnet.invalid', 'getGenesisHash'], ['https://mainnet.invalid', 'getProgramAccounts']]);
});
test('after a failover the endpoint that answered is tried first next time', async () => {
  const calls = [];
  const f = createDiscoveryFetch({ endpoints: ['https://a.invalid', 'https://b.invalid'], fetchImpl: async (url, init) => {
    const req = JSON.parse(init.body); calls.push([new URL(url).hostname, req.method]);
    if (url.includes('a.invalid') && req.method !== 'getGenesisHash') return new Response('', { status: 504 });
    return response(req, req.method === 'getGenesisHash' ? MAINNET_GENESIS : { context: { slot: 1 }, value: [] });
  } });
  await f(...args(request)); calls.length = 0; await f(...args(request));
  assert.deepEqual(calls, [['b.invalid', 'getProgramAccounts']]);
});
test('batched account reads are quiet unless they fail, and use the short deadline; scans log START and DONE', async () => {
  const logs = []; const hang = { on: false };
  const f = createDiscoveryFetch({ endpoints: ['https://rpc.invalid'], timeoutMs: 5000, batchTimeoutMs: 20, log: s => logs.push(s), fetchImpl: async (_u, init) => {
    const req = JSON.parse(init.body);
    if (hang.on) return new Promise((_resolve, reject) => init.signal.addEventListener('abort', () => reject(new Error('aborted')), { once: true }));
    return response(req, req.method === 'getGenesisHash' ? MAINNET_GENESIS : { context: { slot: 1 }, value: [] });
  } });
  await f(...args({ ...request, method: 'getMultipleAccounts' })); assert.deepEqual(logs, []);
  await f(...args(request)); assert.equal(logs.length, 2); assert.match(logs[0], /getProgramAccounts START/); assert.match(logs[1], /getProgramAccounts DONE/);
  hang.on = true; const started = Date.now();
  await assert.rejects(f(...args({ ...request, method: 'getMultipleAccounts' })), /read exceeded 20ms deadline/); assert.ok(Date.now() - started < 2000);
  assert.match(logs.at(-1), /getMultipleAccounts FAILED/);
});
test('provider errors and native fetch errors do not expose credential URLs', async () => {
  const logs = []; const f = createDiscoveryFetch({ endpoints: ['https://rpc.invalid/SECRET'], log: s => logs.push(s), fetchImpl: async () => { throw new Error('failed https://rpc.invalid/SECRET'); } });
  await assert.rejects(f(...args(request)), /network\/read failure/); assert.equal(logs.some(s => s.includes('SECRET')), false);
});
test('response body limits are enforced even without Content-Length', async () => {
  const f = createDiscoveryFetch({ endpoints: ['https://rpc.invalid'], maxBytes: 100, fetchImpl: async (_u, init) => {
    const req = JSON.parse(init.body); return response(req, req.method === 'getGenesisHash' ? MAINNET_GENESIS : 'x'.repeat(200));
  } });
  await assert.rejects(f(...args(request)), /byte limit/);
});
test('mismatched JSON-RPC response ID is rejected', async () => {
  const f = createDiscoveryFetch({ endpoints: ['https://rpc.invalid'], fetchImpl: async () => response({ id: 'wrong' }, MAINNET_GENESIS) });
  await assert.rejects(f(...args(request)), /identity mismatch/);
});
test('discovery deadline cancels a stuck fetch', async () => {
  const f = createDiscoveryFetch({ endpoints: ['https://rpc.invalid'], timeoutMs: 15, fetchImpl: async (_u, init) => new Promise((_resolve, reject) => {
    init.signal.addEventListener('abort', () => reject(new Error('aborted')), { once: true });
  }) });
  await assert.rejects(f(...args(request)), /deadline/);
});
test('discovery deadline includes a stalled body, not only response headers', async () => {
  const f = createDiscoveryFetch({ endpoints: ['https://rpc.invalid'], timeoutMs: 15, fetchImpl: async (_u, init) => new Response(new ReadableStream({
    start(controller) { init.signal.addEventListener('abort', () => controller.error(new Error('aborted')), { once: true }); },
  })) });
  await assert.rejects(f(...args(request)), /deadline/);
});
test('external cancellation does not trigger failover', async () => {
  const controller = new AbortController(); let calls = 0;
  const f = createDiscoveryFetch({ endpoints: ['https://a.invalid', 'https://b.invalid'], signal: controller.signal, fetchImpl: async (_u, init) => {
    calls++; return new Promise((_resolve, reject) => {
      init.signal.addEventListener('abort', () => reject(new Error('aborted')), { once: true });
      controller.abort();
    });
  } });
  await assert.rejects(f(...args(request)), /stopped/); assert.equal(calls, 1);
});
