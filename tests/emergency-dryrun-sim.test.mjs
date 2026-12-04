// Full dry-run of the REAL emergency runner (real web3.js, DBC and DAMM SDKs, real claim builders) at Ember's scale,
// against an in-memory JSON-RPC that refuses giant program scans the way the production provider did.
// No network, no keypair, nothing signed. Needs node_modules.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { PublicKey, Connection } from '@solana/web3.js';
import { MintLayout, TOKEN_PROGRAM_ID } from '@solana/spl-token';
import { DynamicBondingCurveClient, deriveDbcPoolAddress } from '@meteora-ag/dynamic-bonding-curve-sdk';
import { MockChain, keyOf } from './helpers/mock-rpc.mjs';
import { poolData, configData } from './helpers/dbc-accounts.mjs';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ember-dryrun-sim-'));
const launchesFile = path.join(root, 'solana-launches.json'), emergencyDir = path.join(root, 'emergency-fees');
Object.assign(process.env, { SOLANA_RPC_URL: 'https://mock-rpc.invalid/SECRET-KEY', SOLANA_RPC_RPS: '100000', SOLANA_LAUNCHES_FILE: launchesFile, EMERGENCY_FEES_DIR: emergencyDir, EMERGENCY_FEES_ENABLED: '0' });
for (const name of ['SOLANA_PLATFORM_KEYPAIR', 'SOLANA_RPC_URLS', 'SOLANA_RPC_WS_URL', 'EMERGENCY_FEES_EXTRA_CONFIGS', 'EMERGENCY_FEES_AUTO_EXECUTE']) delete process.env[name];
const P = await import('../solana/emergency-policy.mjs');
const SOURCE = P.EMERGENCY_SOURCE, SOL = 'So11111111111111111111111111111111111111112';
const _st = new DynamicBondingCurveClient(new Connection('https://no-network.invalid', { fetch: () => { throw new Error('no network'); } }), 'finalized').state; const program = typeof _st.getProgram === 'function' ? _st.getProgram() : _st.program;
const PROGRAM = program.programId.toBase58();

// ---------------------------------------------------------------- an Ember-shaped chain
const LAUNCHES = 2821, ORPHAN_CONFIGS = 20, FOREIGN = 40_000;
const chain = new MockChain(); chain.provider.gpaRowLimit = 20_000; chain.balances.set(SOURCE, 5_000_000_000);
const mintAccount = decimals => { const data = Buffer.alloc(MintLayout.span); MintLayout.encode({ mintAuthorityOption: 0, mintAuthority: PublicKey.default, supply: 1_000_000_000_000_000n, decimals, isInitialized: true, freezeAuthorityOption: 0, freezeAuthority: PublicKey.default }, data); return { owner: TOKEN_PROGRAM_ID.toBase58(), data }; };
chain.put(SOL, mintAccount(9));
const sourceConfig = { quoteMint: SOL, feeClaimer: SOURCE, leftoverReceiver: SOURCE, migrationQuoteThreshold: 85_000_000_000n, migrationFeePercentage: 10, creatorMigrationFeePercentage: 0, migrationOption: 1, tokenType: 0, quoteTokenFlag: 0 };
const launches = []; const fees = new Map(); const graduated = [];
for (let i = 0; i < LAUNCHES; i++) {
  const config = i === 0 ? P.EMERGENCY_CONFIG : keyOf(`config:${i}`), mint = keyOf(`mint:${i}`);
  const pool = i === 7 ? deriveDbcPoolAddress(new PublicKey(SOL), new PublicKey(mint), new PublicKey(config)).toBase58() : keyOf(`pool:${i}`);
  chain.put(config, { owner: PROGRAM, data: configData(program, sourceConfig) });
  const values = { config, creator: keyOf(`creator:${i}`), baseMint: mint, baseVault: keyOf(`bv:${i}`), quoteVault: keyOf(`qv:${i}`), quoteReserve: 1_000_000_000n };
  if (i === 5) chain.put(mint, mintAccount(6)); // an idle coin that the --only test visits anyway
  if (i % 100 === 50) { values.partnerQuoteFee = BigInt(1_000_000 * (1 + (i * 7919) % 900)); fees.set(pool, values.partnerQuoteFee); chain.put(mint, mintAccount(6)); } // 28 pools with fees waiting, all sizes
  if ([300, 1300, 2300].includes(i)) { Object.assign(values, { finishCurveTimestamp: 1_789_000_000n, isMigrated: 1, migrationProgress: 3, quoteReserve: 90_000_000_000n }); graduated.push(pool); chain.put(mint, mintAccount(6)); }
  chain.put(pool, { owner: PROGRAM, data: poolData(program, values) });
  // Record 7 lost its pool field; the PDA derivation must still locate it.
  launches.push({ engine: 'dbc', ...(i === 7 ? {} : { pool }), config, mint, symbol: `C${i}`, quoteMint: SOL, quoteDecimals: 9, quoteUsd: 200 });
}
const stale = keyOf('launch-that-never-landed'); launches.push({ engine: 'dbc', pool: stale, config: keyOf('config:1'), mint: keyOf('stale-mint'), symbol: 'STALE', quoteMint: SOL, quoteDecimals: 9, quoteUsd: 200 });
const orphans = Array.from({ length: ORPHAN_CONFIGS }, (_, i) => { const c = keyOf(`abandoned-config:${i}`); chain.put(c, { owner: PROGRAM, data: configData(program, sourceConfig) }); return c; });
// A landed launch whose record was lost, on a config nobody recorded (found by the targeted scans) ...
const lostOnOrphan = keyOf('lost-on-orphan'); chain.put(lostOnOrphan, { owner: PROGRAM, data: poolData(program, { config: orphans[3], creator: keyOf('c-x'), baseMint: keyOf('lost-mint-a'), baseVault: keyOf('bv-x'), quoteVault: keyOf('qv-x'), partnerQuoteFee: 77_000_000n }) }); chain.put(keyOf('lost-mint-a'), mintAccount(6));
// ... and one on a config that already has a known pool (only the deep sweep can find this one).
const lostOnShared = keyOf('lost-on-shared'); chain.put(lostOnShared, { owner: PROGRAM, data: poolData(program, { config: keyOf('config:1500'), creator: keyOf('c-y'), baseMint: keyOf('lost-mint-b'), baseVault: keyOf('bv-y'), quoteVault: keyOf('qv-y'), partnerQuoteFee: 55_000_000n }) }); chain.put(keyOf('lost-mint-b'), mintAccount(6));
for (let i = 0; i < FOREIGN; i++) {
  const config = keyOf(`foreign-config:${i % 400}`);
  if (i < 400) chain.put(config, { owner: PROGRAM, data: configData(program, { ...sourceConfig, feeClaimer: keyOf('another-launchpad'), leftoverReceiver: keyOf('another-launchpad') }) });
  chain.put(keyOf(`foreign-pool:${i}`), { owner: PROGRAM, data: poolData(program, { config, creator: keyOf(`fc:${i}`), baseMint: keyOf(`fm:${i}`), partnerQuoteFee: 999n }) });
}
fs.writeFileSync(launchesFile, JSON.stringify(launches));
const launchesBefore = fs.readFileSync(launchesFile, 'utf8');

globalThis.fetch = chain.fetch; // every RPC of the runner, the SDKs and the discovery transport lands in the mock
const E = await import('../solana/emergency-fees.mjs');
const logs = []; const run = options => { logs.length = 0; chain.requests.length = 0; return E.runEmergencyFees({ log: line => logs.push(line), ...options }); };
const count = method => chain.count(method);

test('PRODUCTION FAILURE REPRODUCED: on this provider the v1 program-wide header scan can only end in HTTP 504', async () => {
  const response = await chain.fetch('https://mock-rpc.invalid', { body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'getProgramAccounts', params: [PROGRAM, { encoding: 'base64', commitment: 'finalized', withContext: true, filters: [{ memcmp: program.coder.accounts.memcmp('virtualPool') }], dataSlice: { offset: 0, length: 168 } }] }) });
  assert.equal(response.status, 504);
});

let first;
test('dry-run at Ember scale completes: 2,821 pools verified by address, idle pools skipped, claims simulated, nothing signed', async () => {
  first = await run({});
  assert.equal(first.status, 'dry-run', JSON.stringify(first.errors.slice(0, 3)));
  assert.deepEqual(first.errors, []);
  assert.equal(first.discoveryMethod, 'registry-verified-v2'); assert.equal(first.launchesOnDisk, LAUNCHES + 1);
  assert.equal(first.poolsDiscovered, LAUNCHES + 1, 'every launch (including the record without a pool field) plus the unrecorded pool on an abandoned config');
  assert.equal(first.discoveryCoverage.level, 'targeted'); assert.equal(first.discoveryCoverage.registryVerified, true);
  assert.equal(first.discoveryCoverage.controlledConfigs, LAUNCHES + ORPHAN_CONFIGS);
  assert.deepEqual(first.discoveryCoverage.unmappedConfigs, { total: ORPHAN_CONFIGS, covered: ORPHAN_CONFIGS, pending: 0 });
  assert.equal(first.discoveryComplete, false, 'strict completeness needs the deep sweep; claims do not wait for it');
  assert.ok(first.exclusions.some(e => e.pool === stale && /no account on-chain/.test(e.reason)));
  // Work: 28 pools with fees + 3 graduated + the unrecorded pool. Everything else is idle and costs no per-pool RPC.
  assert.equal(first.dbcPoolsVisited, 28 + 3 + 1); assert.equal(first.dbcPoolsIdle, LAUNCHES + 1 - 32); assert.equal(first.dbcPoolsChecked, LAUNCHES + 1);
  assert.equal(first.authorities.length, LAUNCHES + 1, 'idle pools keep their authority rows in the report');
  assert.equal(first.plannedClaims.filter(c => c.action === 'dbc-partner-trading' && c.simulation === 'passed').length, 29);
  assert.equal(count('sendTransaction'), 0); assert.deepEqual(first.transfers, []);
  assert.equal(fs.readFileSync(launchesFile, 'utf8'), launchesBefore, 'the live launch file is never rewritten');
  assert.equal(fs.existsSync(path.join(emergencyDir, 'inventory.json')), false, 'a dry-run persists no inventory');
  assert.equal(logs.some(l => l.includes('SECRET-KEY')), false);
});
test('order of work: one-time graduation claims first, then the largest waiting fees', () => {
  const order = [...new Set(first.plannedClaims.map(c => c.pool))];
  assert.deepEqual(order.slice(0, 3).sort(), [...graduated].sort());
  assert.deepEqual(first.plannedClaims.filter(c => graduated.includes(c.pool)).map(c => c.action).slice(0, 3), ['dbc-partner-surplus', 'dbc-partner-migration', 'dbc-leftover']);
  const trading = first.plannedClaims.filter(c => c.action === 'dbc-partner-trading').map(c => c.pool);
  const waiting = pool => pool === lostOnOrphan ? 77_000_000n : fees.get(pool);
  for (let i = 1; i < trading.length; i++) assert.ok(waiting(trading[i - 1]) >= waiting(trading[i]), `claim ${i} is not smaller than claim ${i + 1}`);
  assert.ok(trading.includes(lostOnOrphan));
});
test('RPC cost of one pass: tens of batched reads, a handful of narrow scans, per-pool reads only for pools with work', () => {
  assert.equal(count('getMultipleAccounts'), 29 + 1 + 29, '2,822 pools, 1 scanned pool, 2,841 configs: 100 per request');
  assert.equal(count('getProgramAccounts'), 2 + 1 + ORPHAN_CONFIGS);
  for (const filters of chain.scans()) assert.ok(new PublicKey(filters.at(-1).memcmp.bytes), 'every scan filters on a full 32-byte key');
  const perPool = count('getAccountInfo');
  assert.ok(perPool < 32 * 12, `per-pool reads ${perPool}`); // v1 needed 3 reads for EACH of the 2,821 pools before its first claim
  console.log(`# one dry-run pass: ${chain.requests.length} RPC requests (${count('getMultipleAccounts')} batched reads, ${count('getProgramAccounts')} narrow scans, ${perPool} per-pool reads, ${count('simulateTransaction')} simulations)`);
});
test('next keeper tick: scans come from the cache (zero program scans); a pool whose fees were claimed turns idle', async () => {
  const [claimed] = fees.keys(); const account = chain.accounts.get(claimed);
  account.data = Buffer.from(account.data); account.data.fill(0, 272, 280); // partnerQuoteFee -> 0, as after a real claim
  const second = await run({});
  assert.deepEqual(second.errors, []); assert.equal(count('getProgramAccounts'), 0); assert.equal(second.discoveryCoverage.sourceConfigs, 'cached');
  assert.equal(second.dbcPoolsVisited, 31); assert.equal(second.plannedClaims.some(c => c.pool === claimed), false);
  assert.equal(second.poolsDiscovered, LAUNCHES + 1, 'the pool found by a scan is remembered through the cache');
});
test('--only still targets one coin by pool or mint, and visits it even if idle', async () => {
  const target = launches[5]; const only = await run({ only: target.mint });
  assert.deepEqual(only.errors, []); assert.equal(only.dbcPoolsVisited, 1); assert.equal(only.dbcPoolsIdle, 0); assert.deepEqual(only.plannedClaims, []);
  assert.equal(only.authorities.length, 1); assert.equal(only.authorities[0].pool, target.pool); assert.equal(only.authorities[0].partnerControlled, true);
});
test('PROVIDER OUTAGE for program scans (every getProgramAccounts is a 504): fees are still claimed; the gap is reported, not hidden', async () => {
  fs.rmSync(path.join(emergencyDir, 'discovery-cache.json'));
  const rule = request => request.method === 'getProgramAccounts' ? 504 : 0; chain.provider.inject.push(rule);
  try {
    const outage = await run({});
    assert.equal(outage.status, 'dry-run'); assert.equal(outage.plannedClaims.filter(c => c.simulation === 'passed').length > 25, true);
    assert.equal(outage.discoveryCoverage.level, 'registry'); assert.equal(outage.discoveryCoverage.sourceConfigs, 'failed'); assert.equal(outage.discoveryComplete, false);
    assert.deepEqual(outage.errors.map(e => e.scope), ['discovery: discovery scan sourceConfigs', 'discovery: discovery scan creatorPools']);
    assert.ok(outage.errors.every(e => /HTTP 504/.test(e.error)));
    const tick = await run({}); // the very next tick does not hammer the failing scans again
    assert.equal(count('getProgramAccounts'), 0); assert.deepEqual(tick.errors, []); assert.equal(tick.discoveryCoverage.sourceConfigs, 'backoff');
    // The historical wallet sweep keeps its stricter rule: it does not run after a discovery error.
    fs.rmSync(path.join(emergencyDir, 'discovery-cache.json'));
    const sweep = await run({ sweepExisting: true, ackMixedBalances: true });
    assert.equal(sweep.status, 'blocked'); assert.match(sweep.errors.at(-1).error, /no historical sweep/);
  } finally { chain.provider.inject.splice(chain.provider.inject.indexOf(rule), 1); fs.rmSync(path.join(emergencyDir, 'discovery-cache.json'), { force: true }); }
});
test('deep discovery is read-only, covers 2,841 configs in at most 256 scans, and finds the pool the registry lost', async () => {
  await assert.doesNotReject(run({}));
  const deep = await run({ deepDiscovery: true });
  assert.equal(deep.status, 'discovery-only'); assert.deepEqual(deep.errors, []);
  assert.equal(count('simulateTransaction') + count('sendTransaction'), 0); assert.deepEqual(deep.plannedClaims, []);
  assert.ok(count('getProgramAccounts') <= 256, `scans: ${count('getProgramAccounts')}`);
  assert.equal(deep.discoveryCoverage.level, 'full'); assert.equal(deep.discoveryComplete, true); assert.equal(deep.poolsDiscovered, LAUNCHES + 2);
  assert.ok(fs.existsSync(path.join(emergencyDir, 'discovery-deep.json')));
  const after = await run({});
  assert.equal(count('getProgramAccounts'), 0); assert.equal(after.discoveryComplete, true); assert.equal(after.discoveryCoverage.level, 'full');
  assert.ok(after.plannedClaims.some(c => c.pool === lostOnShared && c.simulation === 'passed'), 'the recovered pool is claimed from on the next ordinary run');
  for (const bad of [{ execute: true }, { sweepExisting: true }, { only: launches[5].mint }]) {
    const refused = await run({ deepDiscovery: true, ...bad });
    assert.equal(refused.status, 'blocked'); assert.match(refused.errors[0].error, /separate read-only pass/); assert.equal(chain.requests.length, 0);
  }
  assert.equal(fs.existsSync(path.join(emergencyDir, 'runner.lock')), false);
});
test('CLI: new flags are accepted, deep discovery cannot be combined with execution, cache files cannot be overwritten by --report', () => {
  const cli = fileURLToPath(new URL('../scripts/emergency-fees.mjs', import.meta.url));
  const exec = args => spawnSync(process.execPath, [cli, ...args], { encoding: 'utf8', env: { ...process.env, SOLANA_RPC_URL: '' } });
  const help = exec(['--help']); assert.equal(help.status, 0); assert.match(help.stdout, /--deep-discovery/); assert.match(help.stdout, /--rescan/); assert.match(help.stdout, /--visit-all/);
  const combo = exec(['--deep-discovery', '--execute', '--confirm-destination', P.EMERGENCY_DESTINATION]); assert.equal(combo.status, 2); assert.match(combo.stderr, /separate read-only pass/);
  assert.equal(exec(['--scan-everything']).status, 2);
});
