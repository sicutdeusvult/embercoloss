// 🔥 The Phoenix reader, pinned: every answer of the venue's API turned into plain numbers with stated units, the two figures whose
// unit the figures decide, and a client that is polite (few requests at once, a pause on 429, an old answer while a new one fails).
// The upstream is tests/helpers/basis-fixtures.mjs: Phoenix's shapes with invented numbers. No network.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as P from '../solana/phoenix-data.mjs';
import { UNIVERSE, NOW_S, upstream, fetchOf, marketConfig, statsOf, fundingSeries, bookView, candleList } from './helpers/basis-fixtures.mjs';

const near = (a, b, tol = 1e-9, msg = '') => assert.ok(typeof a === 'number' && Math.abs(a - b) <= tol, `${msg} expected ${b}, got ${a}`);
const U = s => UNIVERSE.find(u => u.symbol === s);
function wire(opts = {}) { const calls = []; let clock = NOW_S * 1000; P.phxReset(); P._deps.fetch = fetchOf(upstream({ ...opts, calls })); P._deps.now = () => clock; P._deps.sleep = async ms => { clock += ms; }; P._deps.env = () => ({ EMBER_PERP_API: 'https://fixture.invalid/', ...(opts.env || {}) }); return { calls, tick: ms => { clock += ms; }, now: () => clock }; }

test('marketRow: a market\'s terms in units a person can read', () => {
  const sol = P.marketRow(marketConfig(U('SOL'))); assert.equal(sol.base, 'SOL'); assert.equal(sol.status, 'active'); assert.equal(sol.lotDecimals, 2); assert.equal(sol.tickSize, 100); near(sol.takerRaw, 0.00035, 1e-15); assert.equal(sol.maintBps, 5000);
  assert.deepEqual(sol.tiers, [{ maxLeverage: 25, maxBase: 20_000 }, { maxLeverage: 10, maxBase: 100_000 }, { maxLeverage: 5, maxBase: 400_000 }], 'tier bounds arrive in lots of 0.01 and are read in units'); assert.equal(sol.maxLeverage, 25);
  near(sol.oiBase, 612_345, 1e-6); near(sol.oiCapBase, 3_000_000, 1e-6); assert.equal(sol.fundingIntervalS, 3600); near(sol.fundingCapPerHour, 0.0005, 1e-15, '0.05% of the notional an hour'); assert.equal(sol.rwa, false); assert.equal(sol.hours, null); assert.equal(sol.logo, 'https://fixture.invalid/logos/sol.svg');
  const bonk = P.marketRow(marketConfig(U('BONK'))); assert.equal(bonk.lotDecimals, -3); near(bonk.tiers[0].maxBase, 5e10, 1, 'a lot of BONK is a thousand of them'); near(bonk.oiBase, 9.1e10, 1);
  const xau = P.marketRow(marketConfig(U('XAU'))); assert.equal(xau.rwa, true); assert.deepEqual(xau.hours, { status: 'afterHours', afterHours: true, reopen: false, lastIndex: 2650.4, band: { min: 2623.9, max: 2676.9 } });
  const nvda = P.marketRow(marketConfig(U('NVDA'))); assert.equal(nvda.rwa, true); assert.equal(nvda.hours, null); assert.equal(nvda.nextTransition, NOW_S + 9000);
  assert.equal(P.marketRow(marketConfig(U('WIF'), { capital: true })).status, 'paused', 'Paused or paused'); assert.equal(P.marketRow({ ...marketConfig(U('SOL')), marketStatus: 'PostOnly' }).status, 'postOnly');
  assert.equal(P.marketRow(marketConfig(U('SOL'), { bpsTwin: false })).maintBps, 5000, 'the percent alone is enough'); assert.equal(P.marketRow({ ...marketConfig(U('SOL')), riskFactors: { maintenance: 3 } }).maintBps, null, 'a figure that cannot be a maintenance factor is not used');
  assert.equal(P.marketRow({ ...marketConfig(U('SOL')), metadata: { logoUri: 'javascript:alert(1)', displayColor: 'red;}' } }).logo, ''); assert.equal(P.marketRow({ symbol: 'X' }), null); assert.equal(P.marketRow(null), null);
  assert.equal(P.baseOf('sol-perp'), 'SOL'); assert.equal(P.baseOf('SOLPERP'), 'SOL'); assert.equal(P.baseOf('EURUSD'), 'EURUSD'); assert.equal(P.baseOf(''), '');
});

test('statsRow, fundingPoints, bookOf, candleRows: the other four answers', () => {
  const s = P.statsRow(statsOf(U('SOL'))); assert.deepEqual([s.symbol, s.mark, s.index, s.prevDayMark, s.volumeUsd, s.at], ['SOL', 187.42, 187.36, 181.9, 48_200_000, NOW_S - 2]); near(s.fundingRaw.eightHour, 0.00016, 1e-15); near(s.fundingRaw.current, 0.00002, 1e-15); assert.equal(P.statsRow({}), null);
  assert.equal(P.statsRow({ symbol: 'SOL', markPrice: 5, oraclePrice: 4, timestampMs: 1_796_212_800_000 }).index, 4, 'camelCase too');
  for (const timeAs of ['iso', 'seconds', 'ms']) { const pts = P.fundingPoints(fundingSeries(U('SOL'), { timeAs }).points); assert.equal(pts.length, 168, timeAs); assert.equal(pts.at(-1).t, NOW_S, 'the newest hour last'); assert.equal(pts[0].t, NOW_S - 167 * 3600); near(pts.at(-1).perHour, 0.00002, 1e-15); near(pts[0].perHour, 0.0000125, 1e-15); }
  // Cash over price is the rate: $0.0037484 a unit at a mark of 187.42 is 0.002% of the position.
  near(P.fundingPoints([{ timestamp: NOW_S, fundingAmountPerUnit: '0.0037484', markPrice: '187.42', fundingRate: '0.5' }])[0].perHour, 0.00002, 1e-12, 'the rate field is not trusted for the size');
  const jup = P.fundingPoints(fundingSeries(U('JUP'), { unsigned: true }).points); near(jup.at(-1).perHour, -0.00001, 1e-15, 'cash written without a sign takes the sign of the rate'); near(jup[0].perHour, 0.000005, 1e-15);
  near(P.fundingPoints([{ timestamp: NOW_S, fundingRate: '0.0001' }], 28_800)[0].perHour, 0.0000125, 1e-15, 'an eight hour interval is scaled to an hour; without cash the rate is used'); assert.deepEqual(P.fundingPoints([{ timestamp: 'never' }, {}, null]), []);
  const b = P.bookOf(bookView(U('SOL'))); assert.deepEqual(b.asks[0], [187.43, 120]); near(b.mid, 187.42, 1e-9); assert.deepEqual(P.bookOf({ orderbook: { bids: [{ price: '99', size: '2' }], asks: [[101, 0], [102, 3]] }, symbol: 'X' }), { symbol: 'X', slot: null, bids: [[99, 2]], asks: [[102, 3]], mid: null }); assert.deepEqual(P.bookOf(null).bids, []);
  const c = P.candleRows(candleList(U('SOL'))); assert.equal(c.length, 169); assert.equal(c.at(-1).t, NOW_S); near(c.at(-1).close, 187.42, 1e-9); near(Math.log(c.at(-2).close / c.at(-1).close), 0.008, 1e-12); assert.equal(P.candleRows([{ time: 1_796_212_800_000, close: 5, markClose: 6 }])[0].close, 6, 'the mark\'s close when there is one'); assert.deepEqual(P.candleRows('no'), []);
  assert.equal(P.timeS('2026-12-02T12:00:00Z'), NOW_S); assert.equal(P.timeS(1_796_212_800_000), NOW_S); assert.equal(P.timeS('1796212800'), NOW_S); assert.equal(P.timeS(0), null); assert.equal(P.timeS('soon'), null);
  near(P.amount({ value: '2650400000', decimals: 6 }), 2650.4, 1e-9); assert.equal(P.amount('2650.40'), 2650.4); assert.equal(P.amount(null), null);
});

test('readUnits: the fee and the live funding rate are read in the unit their own figures show', () => {
  const read = (opts, env = {}) => { const markets = UNIVERSE.map(u => P.marketRow(marketConfig(u, opts))), stats = UNIVERSE.map(u => P.statsRow(statsOf(u, opts))), funding = new Map(UNIVERSE.map(u => [u.symbol, P.fundingPoints(fundingSeries(u).points)])); return P.readUnits({ markets, stats, funding }, env); };
  const dec = read({ feeUnit: 'decimal', rateUnit: 'decimal' }); assert.equal(dec.fee.unit, 'decimal'); assert.equal(dec.fee.k, 1e4); near(dec.fee.median * dec.fee.k, 3.5, 1e-9); assert.equal(dec.fundingNow.unit, 'decimal'); assert.equal(dec.fundingNow.k, 1); near(dec.eightOverCurrent, 8, 1e-9);
  const pct = read({ feeUnit: 'percent', rateUnit: 'percent' }); assert.equal(pct.fee.unit, 'percent'); assert.equal(pct.fee.k, 100); assert.equal(pct.fundingNow.unit, 'percent'); assert.equal(pct.fundingNow.k, 0.01);
  assert.equal(read({ feeUnit: 'percent' }, { EMBER_PHOENIX_FEE_UNIT: 'decimal' }).fee.unit, 'decimal', 'the operator can settle it'); assert.equal(read({ feeUnit: 'percent' }, { EMBER_PHOENIX_FEE_UNIT: 'decimal' }).fee.forced, true); assert.equal(read({}, { EMBER_PHOENIX_FEE_UNIT: 'bps' }).fee.unit, 'decimal', 'an unknown override is ignored');
  const few = P.readUnits({ markets: [{ takerRaw: 0.00035 }, { takerRaw: 0.00035 }], stats: [], funding: new Map() }, {}); assert.equal(few.fee.unit, '', 'two markets do not settle a unit'); assert.equal(few.fundingNow.unit, ''); assert.equal(few.eightOverCurrent, null);
  assert.equal(P.readUnits({ markets: Array(9).fill({ takerRaw: 0.003 }) }, {}).fee.unit, '', '30 bps or 0.3: neither is the fee Phoenix publishes');
});

test('the client: one call inside the ttl, one request for two callers, the old answer while a new one fails', async () => {
  const w = wire(); const a = await P.phxGet('/v1/markets/stats/latest', {}, { ttlMs: 4000, staleMs: 60_000, family: 'stats' }); assert.equal(a.cached, false); assert.equal(w.calls.length, 1);
  const b = await P.phxGet('/v1/markets/stats/latest', {}, { ttlMs: 4000 }); assert.equal(b.cached, true); assert.equal(w.calls.length, 1); w.tick(4001);
  const [c, d] = await Promise.all([P.phxGet('/v1/markets/stats/latest', {}, { ttlMs: 4000 }), P.phxGet('/v1/markets/stats/latest', {}, { ttlMs: 4000 })]); assert.equal(w.calls.length, 2, 'two callers, one request'); assert.equal(c.body, d.body);
  P._deps.fetch = fetchOf(() => ({ status: 503, body: { error: 'down for a moment' } })); w.tick(5000);
  const old = await P.phxGet('/v1/markets/stats/latest', {}, { ttlMs: 4000, staleMs: 60_000, family: 'stats' }); assert.equal(old.stale, true); assert.match(old.error, /Phoenix answered 503: down for a moment/); assert.equal(old.body.markets.length, 9);
  w.tick(70_000); await assert.rejects(P.phxGet('/v1/markets/stats/latest', {}, { ttlMs: 4000, staleMs: 60_000, family: 'stats' }), e => e instanceof P.PhxError && e.status === 503 && e.code === 'UPSTREAM', 'past ttl + stale there is nothing to show');
  const u = P.phxUsage(); assert.equal(u.base, 'https://fixture.invalid', 'a trailing slash on the address is dropped'); assert.ok(u.retried >= 2, '5xx is tried again'); assert.equal(u.staleServed, 1); assert.match(u.families.stats.error, /503/); assert.equal(u.families.stats.okAgoS, 80, 'the first read, 79.8 seconds of this test ago, was the last good one filed under stats');
});

test('the client: 429 pauses every call, bad answers have a name, and no more than three run at once', async () => {
  let w = wire(); let n = 0; P._deps.fetch = async () => { n += 1; return n === 1 ? new Response('{"error":"slow down"}', { status: 429, headers: { 'retry-after': '2' } }) : new Response('{"ok":true}', { status: 200 }); };
  const t0 = w.now(); const got = await P.phxGet('/x', {}, { retries: 1 }); assert.deepEqual(got.body, { ok: true }); assert.ok(w.now() - t0 >= 2000, 'it waited the two seconds the venue asked for'); assert.equal(P.phxUsage().throttled, 1);
  w = wire(); P._deps.fetch = async () => new Response('{}', { status: 429 }); await assert.rejects(P.phxGet('/y', {}, { retries: 0 }), e => e.code === 'RATE' && e.status === 429); assert.equal(P.phxUsage().pausedS, 5, 'five seconds when the venue names no delay');
  await assert.rejects(P.phxGet('/z', {}, { retries: 0, maxWaitMs: 1000 }), e => e.code === 'RATE', 'a call that would wait longer than it may is refused at once, so an old answer can be served'); w.tick(5001);
  P._deps.fetch = async () => new Response('<html>', { status: 200 }); await assert.rejects(P.phxGet('/a'), e => e.code === 'SHAPE'); P._deps.fetch = async () => new Response('{"error":"market not found"}', { status: 404 }); await assert.rejects(P.phxGet('/b'), e => e.code === 'NOT_FOUND' && /market not found/.test(e.message));
  P._deps.fetch = async () => new Response('{}', { status: 401 }); await assert.rejects(P.phxGet('/c'), e => e.code === 'AUTH'); P._deps.fetch = async () => { throw Object.assign(new Error('fetch failed'), { cause: { code: 'ENOTFOUND' } }); }; await assert.rejects(P.phxGet('/d', {}, { retries: 1 }), e => e.code === 'NETWORK' && /ENOTFOUND/.test(e.message));
  P._deps.fetch = async (url, init) => new Promise((_, rej) => init.signal.addEventListener('abort', () => rej(Object.assign(new Error('aborted'), { name: 'AbortError' })))); await assert.rejects(P.phxGet('/e', {}, { retries: 0, timeoutMs: 20 }), /did not answer within 0\.02 seconds/);
  w = wire(); let active = 0, peak = 0; P._deps.fetch = async () => { active += 1; peak = Math.max(peak, active); await new Promise(r => setTimeout(r, 5)); active -= 1; return new Response('{}', { status: 200 }); };
  await Promise.all(Array.from({ length: 12 }, (_, i) => P.phxGet(`/many/${i}`))); assert.equal(peak, 3); assert.equal(P.phxUsage().calls, 12);
  const sent = []; P._deps.fetch = async (url, init) => { sent.push([url, init.method, init.body, init.headers['content-type']]); return new Response('{"instructions":[]}', { status: 200 }); }; assert.deepEqual(await P.phxPost('/v1/ix/x', { a: 1 }), { instructions: [] }); assert.deepEqual(sent[0], ['https://fixture.invalid/v1/ix/x', 'POST', '{"a":1}', 'application/json']);
});

test('the reads: what is asked of the venue, and what comes back', async () => {
  const w = wire(); const mk = await P.markets(); assert.equal(mk.markets.length, 9, 'a tombstoned market is left out'); assert.ok(!mk.markets.some(m => m.base === 'OLD')); assert.ok(mk.markets.some(m => m.status === 'paused'));
  const st = await P.stats(); assert.equal(st.stats.length, 9); const fu = await P.funding({ intervals: new Map(mk.markets.map(m => [m.symbol, m.fundingIntervalS])) }); assert.equal(fu.funding.size, 9); assert.equal(fu.funding.get('SOL').length, 168);
  const f = w.calls.find(c => c.path === '/v1/funding/overview').query; assert.equal(Number(f.endTime) - Number(f.startTime), 168 * 3_600_000 + 300_000); assert.equal(f.perMarketLimit, '176'); assert.equal(Number(f.endTime) % 300_000, 0, 'the window is cut to five minutes so one address serves them');
  const bk = await P.book('SOL'); assert.equal(bk.book.asks.length, 5); assert.deepEqual(w.calls.at(-1).query, { include_splines: 'true', includeSplines: 'true' }, 'both spellings of the switch that folds the makers\' quotes in');
  const cs = await P.candles('SOL'); assert.equal(cs.candles.length, 169); assert.deepEqual(w.calls.at(-1).query, { timeframe: '1h', limit: '168' }); await assert.rejects(P.book('NOPE'), e => e.code === 'NOT_FOUND');
  wire({ universe: UNIVERSE.filter(u => u.status === 'tombstoned') }); await assert.rejects(P.markets(), /listed no market/); await assert.rejects(P.stats(), /no market statistics/);
  const perp = wire({ symbolForm: 'perp' }); assert.equal((await P.markets()).markets[0].symbol, 'SOL-PERP'); assert.equal((await P.markets()).markets[0].base, 'SOL'); assert.equal((await P.book('SOL-PERP')).book.symbol, 'SOL-PERP'); assert.equal(perp.calls.at(-1).path, '/v1/view/orderbook/SOL-PERP');
});
