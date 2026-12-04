import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createHash } from 'node:crypto';
import { EMERGENCY_SOURCE as SOURCE } from '../solana/emergency-policy.mjs';
import { planDbcClaims, dbcAuthorityReport, estimateWaitingUsd, quoteMetaFromLaunches, orderDbcWork, ONE_TIME_ACTIONS } from '../solana/emergency-plan.mjs';

const OTHER = 'CreatorWa11etXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXX';
const config = (o = {}) => ({ feeClaimer: SOURCE, leftoverReceiver: SOURCE, creatorTradingFeePercentage: 0, migrationQuoteThreshold: '1000', migrationFeePercentage: 10, creatorMigrationFeePercentage: 0, poolCreationFee: '0', creatorPermanentLockedLiquidityPercentage: 0, creatorLiquidityPercentage: 0, migrationOption: 1, ...o });
const state = (o = {}) => ({ config: 'cfg', creator: OTHER, partnerBaseFee: '0', partnerQuoteFee: '0', creatorBaseFee: '0', creatorQuoteFee: '0', finishCurveTimestamp: '0', isMigrated: 0, quoteReserve: '500', isPartnerWithdrawSurplus: 0, isCreatorWithdrawSurplus: 0, migrationProgress: 0, migrationFeeWithdrawStatus: 0, isWithdrawLeftover: 0, creationFeeBits: 0, ...o });
const plan = (s, c) => planDbcClaims(state(s), config(c), SOURCE);

test('a curve pool with no waiting fees is idle: nothing to visit, nothing to sign', () => {
  assert.deepEqual(plan(), []);
});
test('any partner fee, base OR quote, makes the pool worth a visit (no USD, price or visibility filter)', () => {
  assert.deepEqual(plan({ partnerQuoteFee: '1' }), ['dbc-partner-trading']);
  assert.deepEqual(plan({ partnerBaseFee: '1' }), ['dbc-partner-trading']);
  assert.deepEqual(plan({ partnerQuoteFee: '18446744073709551615' }), ['dbc-partner-trading']);
});
test('fees the source has no authority over are never planned', () => {
  assert.deepEqual(plan({ partnerQuoteFee: '900' }, { feeClaimer: OTHER }), []);
  assert.deepEqual(plan({ creatorQuoteFee: '900' }), [], 'creator fees belong to the external creator');
  assert.deepEqual(plan({ creatorQuoteFee: '900', creator: SOURCE }), ['dbc-creator-trading']);
});
test('surplus, migration fee and leftover follow the same flags dbcPool() checks', () => {
  const graduated = { finishCurveTimestamp: '1790000000', isMigrated: 1, migrationProgress: 3, quoteReserve: '1500' };
  assert.deepEqual(plan(graduated), ['dbc-partner-surplus', 'dbc-partner-migration', 'dbc-leftover']);
  assert.deepEqual(plan({ ...graduated, quoteReserve: '1000' }), ['dbc-partner-migration', 'dbc-leftover'], 'reserve equal to the threshold is not a surplus');
  assert.deepEqual(plan({ ...graduated, isPartnerWithdrawSurplus: 1, migrationFeeWithdrawStatus: 0b100, isWithdrawLeftover: 1 }), [], 'everything already withdrawn: idle again');
  assert.deepEqual(plan({ ...graduated, migrationProgress: 2 }), ['dbc-partner-surplus'], 'curve finished but not migrated yet');
  assert.deepEqual(plan(graduated, { leftoverReceiver: OTHER }), ['dbc-partner-surplus', 'dbc-partner-migration']);
  assert.deepEqual(plan(graduated, { migrationFeePercentage: 0 }), ['dbc-partner-surplus', 'dbc-leftover']);
  assert.deepEqual(plan({ ...graduated, creator: SOURCE }, { creatorTradingFeePercentage: 50, creatorMigrationFeePercentage: 40 }), ['dbc-partner-surplus', 'dbc-creator-surplus', 'dbc-partner-migration', 'dbc-creator-migration', 'dbc-leftover']);
});
test('pool creation fee is planned only while unclaimed', () => {
  assert.deepEqual(plan({}, { poolCreationFee: '5000000' }), ['dbc-pool-creation']);
  assert.deepEqual(plan({ creationFeeBits: 0b10 }, { poolCreationFee: '5000000' }), []);
});
test('an unknown layout throws here exactly as it would in dbcPool(); the caller then visits the pool', () => {
  assert.throws(() => plan({ partnerQuoteFee: undefined }), /Missing or invalid on-chain integer/);
  assert.throws(() => plan({}, { migrationFeePercentage: undefined }), /migration-fee percentage layout/);
  const work = orderDbcWork([{ pool: 'p1' }], { preview: () => ({ st: state({ partnerQuoteFee: undefined }), config: config() }), source: SOURCE });
  assert.equal(work.visit.length, 1); assert.equal(work.idle.length, 0); assert.equal(work.visit[0].known, false);
});
test('SDK objects (BN-like numbers, PublicKey-like keys) are read the same way as plain values', () => {
  const pk = text => ({ toBase58: () => text }); const bn = n => ({ toString: () => String(n) });
  const st = state({ creator: pk(OTHER), partnerQuoteFee: bn(25), partnerBaseFee: bn(0), creatorBaseFee: bn(0), creatorQuoteFee: bn(0), finishCurveTimestamp: bn(0), quoteReserve: bn(1) });
  assert.deepEqual(planDbcClaims(st, config({ feeClaimer: pk(SOURCE), leftoverReceiver: pk(SOURCE), migrationQuoteThreshold: bn(1000), poolCreationFee: bn(0) }), SOURCE), ['dbc-partner-trading']);
});

test('work order: one-time claims, then largest waiting fees; idle pools are skipped; unreadable pools go last, never dropped', () => {
  const snapshots = {
    dust: state({ partnerQuoteFee: '1000' }), big: state({ partnerQuoteFee: '900000000' }), idle: state(),
    graduated: state({ finishCurveTimestamp: '1', isMigrated: 1, migrationProgress: 3, quoteReserve: '1500' }), mid: state({ partnerQuoteFee: '50000000' }),
  };
  const rows = ['dust', 'idle', 'unread', 'big', 'graduated', 'mid'].map(pool => ({ pool, mint: `${pool}-mint`, quoteDecimals: 9, quoteUsd: 200 }));
  const preview = row => snapshots[row.pool] ? { st: snapshots[row.pool], config: config() } : null;
  const work = orderDbcWork(rows, { preview, source: SOURCE });
  assert.deepEqual(work.visit.map(v => v.row.pool), ['graduated', 'big', 'mid', 'dust', 'unread']);
  assert.deepEqual(work.idle.map(v => v.row.pool), ['idle']); assert.equal(work.idle[0].authority.idle, true); assert.deepEqual(work.idle[0].exclusions, []); assert.equal('snapshot' in work.idle[0], false);
  assert.equal(work.visit[1].usd, 180); assert.equal(work.visit.at(-1).known, false);
  assert.deepEqual(orderDbcWork(rows, { preview, source: SOURCE, visitAll: true }).idle, []);
  assert.equal(orderDbcWork(rows, { preview, source: SOURCE, visitAll: true }).visit.length, 6);
});
test('--only visits exactly the named pool or mint, even when the snapshot says idle', () => {
  const rows = [{ pool: 'a', mint: 'a-mint' }, { pool: 'b', mint: 'b-mint' }]; const preview = () => ({ st: state(), config: config() });
  assert.deepEqual(orderDbcWork(rows, { preview, source: SOURCE, only: 'b-mint' }), { visit: [{ row: rows[1], index: 1, actions: [], known: true, oneTime: false, usd: 0 }], idle: [] });
  assert.deepEqual(orderDbcWork(rows, { preview, source: SOURCE, only: 'zzz' }), { visit: [], idle: [] });
});
test('the size estimate only orders work; bad or missing price data means zero, never an error', () => {
  assert.equal(estimateWaitingUsd(state({ partnerQuoteFee: '2500000' }), { quoteDecimals: 6, quoteUsd: 1 }, SOURCE), 2.5);
  assert.equal(estimateWaitingUsd(state({ partnerQuoteFee: '5', creatorQuoteFee: '5', creator: SOURCE }), { quoteDecimals: 0, quoteUsd: 1 }, SOURCE), 10);
  for (const launch of [undefined, {}, { quoteDecimals: 6 }, { quoteDecimals: 'x', quoteUsd: 1 }, { quoteDecimals: 6, quoteUsd: -1 }]) assert.equal(estimateWaitingUsd(state({ partnerQuoteFee: '9' }), launch, SOURCE), 0);
  assert.equal(estimateWaitingUsd({}, { quoteDecimals: 6, quoteUsd: 1 }, SOURCE), 0);
});
test('a pool without a launch record is sized with the newest figures recorded for the same quote mint', () => {
  const rows = [{ pool: 'old', quoteMint: 'Q', quoteDecimals: 6, quoteUsd: 1, createdAt: 10 }, { pool: 'new', quoteMint: 'Q', quoteDecimals: 6, quoteUsd: 2, createdAt: 20 }, { pool: 'bad', quoteMint: 'Z', quoteDecimals: '', quoteUsd: 5 }, { pool: 'scanned' }];
  assert.deepEqual([...quoteMetaFromLaunches(rows)], [['Q', { quoteDecimals: 6, quoteUsd: 2, createdAt: 20 }]]);
  const preview = row => ({ st: state({ partnerQuoteFee: row.pool === 'scanned' ? '9000000' : '1000000' }), config: config({ quoteMint: 'Q' }) });
  const work = orderDbcWork(rows.filter(r => r.pool !== 'bad'), { preview, source: SOURCE });
  assert.deepEqual(work.visit.map(v => [v.row.pool, v.usd]), [['scanned', 18], ['new', 2], ['old', 1]]);
  assert.equal(estimateWaitingUsd(state({ partnerQuoteFee: '5' }), { quoteDecimals: null, quoteUsd: 1 }, SOURCE, undefined), 0);
});
test('idle pools still get the authority row and the exclusions dbcPool() would report', () => {
  const r = dbcAuthorityReport('pool-1', state({ migrationProgress: 3 }), config({ feeClaimer: OTHER, leftoverReceiver: OTHER, creatorTradingFeePercentage: 20, migrationOption: 0 }), SOURCE);
  assert.deepEqual(r.authority, { pool: 'pool-1', config: 'cfg', feeClaimer: OTHER, leftoverReceiver: OTHER, creator: OTHER, partnerControlled: false, creatorControlled: false, leftoverControlled: false, creatorTradingFeePercentage: 20, creatorLockedLiquidityPercentage: 0, migrationOption: 0, idle: true });
  assert.deepEqual(r.exclusions.map(e => e.reason), ['Different DBC fee claimer', 'Creator/creator LP allocation may be externally controlled; source feeClaimer cannot override it', 'Leftover receiver is not source', 'Migrated pool is not DAMM v2; DAMM v1 fee adapter is not included']);
  assert.deepEqual(dbcAuthorityReport('pool-2', state(), config(), SOURCE).exclusions, []);
});

// ---- drift guards: the preview mirrors dbcPool(); dbcPool() itself must not change without this file being revisited
const read = f => fs.readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');
test('PIN: dbcPool() is byte-identical to the reviewed version the preview mirrors', () => {
  const source = read('solana/emergency-fees.mjs');
  const body = source.slice(source.indexOf('  async dbcPool(row) {'), source.indexOf('  async dammPosition('));
  assert.equal(createHash('sha256').update(body).digest('hex'), '626ee783ae8af15d1cf2214a043058067d0cc28c2007089e95b783f86c3e5236',
    'dbcPool() changed. Re-check every condition in solana/emergency-plan.mjs against it, then update this hash.');
  const claimed = [...body.matchAll(/this\.claim\('(dbc-[a-z-]+)'/g)].map(m => m[1]);
  const planned = [...read('solana/emergency-plan.mjs').matchAll(/actions\.push\('(dbc-[a-z-]+)'\)/g)].map(m => m[1]);
  assert.deepEqual(planned, claimed, 'same actions, same order');
  assert.deepEqual(ONE_TIME_ACTIONS.filter(a => !claimed.includes(a)), []);
  for (const action of claimed) assert.equal(new RegExp(`this\\.claim\\('${action}'[^\\n]*once: true`).test(body), ONE_TIME_ACTIONS.includes(action), `${action} once-ness`);
});
test('static seams: claims are not gated on a complete scan, the sweep still is, and deep discovery can never sign', () => {
  const fees = read('solana/emergency-fees.mjs'); const runner = fees.slice(fees.indexOf('export async function runEmergencyFees'));
  assert.equal(fees.includes('discoverPoolHeaders'), false, 'the program-wide header scan is gone');
  assert.equal(/if \(!report\.discoveryComplete\) throw/.test(fees), false);
  assert.match(runner, /if \(sweepExisting && report\.errors\.length\) throw/);
  assert.ok(runner.indexOf('if (deepDiscovery && (execute || sweepExisting || only)) throw') < runner.indexOf('acquireEmergencyLock('));
  assert.ok(runner.indexOf("report.status = stopRequested ? 'stopping' : 'discovery-only'") < runner.indexOf('runner.dbcPool(row)'));
  assert.match(runner, /await runner\.resume\(\);\s+\}\s+const pools = await runner\.discover\(\);/, 'pending journal operations are still reconciled before discovery');
  // The preview decodes snapshot bytes only; it must never be handed to a transaction builder.
  const preview = fees.slice(fees.indexOf('  preview(row) {'), fees.indexOf('  async simulate(tx) {'));
  assert.equal(/this\.(claim|sendOperation|simulate|forward)\(/.test(preview), false);
  const discovery = read('solana/emergency-discovery.mjs');
  assert.equal(/sendTransaction|sendRawTransaction|Keypair|secretKey/.test(discovery.replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '')), false);
  assert.equal([...discovery.matchAll(/filters: ([^\n]+)/g)].every(m => m[1].includes('memcmp')), true, 'every program scan carries a data filter');
});
