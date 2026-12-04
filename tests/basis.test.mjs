// 📐 The desk, pinned on fixtures: the board, one market in full, the ticket on a fresh book, the two venues side by side, and what the
// desk says when a venue cannot be read. The upstream is tests/helpers/basis-fixtures.mjs (Phoenix's shapes, invented numbers); every
// expected figure is worked here from those numbers. No network, no RPC, no wallet.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as B from '../solana/basis.mjs';
import * as P from '../solana/phoenix-data.mjs';
import { handleBasis, announceBasis } from '../solana/basis-http.mjs';
import { UNIVERSE, JUPITER, NOW_S, upstream, fetchOf } from './helpers/basis-fixtures.mjs';

const near = (a, b, tol = 1e-9, msg = '') => assert.ok(typeof a === 'number' && Math.abs(a - b) <= tol, `${msg} expected ${b}, got ${a}`);
function world(opts = {}) {
  const calls = []; let clock = NOW_S * 1000; const env = { EMBER_PERP_API: 'https://fixture.invalid', EMBER_BASIS_SWEEP_GAP_MS: '0', ...(opts.env || {}) }; B._reset();
  P._deps.fetch = fetchOf(upstream({ ...opts, calls })); P._deps.now = () => clock; P._deps.sleep = async ms => { clock += ms; }; P._deps.env = () => env;
  B._deps.now = () => clock; B._deps.env = () => env; B._deps.sleep = async () => {}; B._deps.jupiter = opts.jupiter || (async () => JUPITER.map(m => ({ ...m })));
  return { calls, tick: ms => { clock += ms; } };
}
const row = (b, s) => b.rows.find(r => r.symbol === s);

test('the board: nine markets, busiest first, every figure as the fixtures wrote it', async () => {
  const w = world(); const b = await B.board({ wait: true }); assert.equal(b.live, true); assert.equal(b.count, 9);
  assert.deepEqual(b.rows.map(r => r.symbol), ['BTC', 'SOL', 'ETH', 'EURUSD', 'NVDA', 'XAU', 'BONK', 'JUP', 'WIF']); assert.deepEqual(b.source, { text: 'Test fixtures, not market data', url: '', fixture: true }); assert.deepEqual(b.venues.phoenix.units, { fee: 'decimal', fundingNow: 'decimal' });
  const sol = row(b, 'SOL'); assert.equal(sol.mark, 187.42); assert.equal(sol.index, 187.36); near(sol.basisBps, 3.2, 1e-9, '187.42 over 187.36'); near(sol.change24hPct, 3.03, 1e-9); assert.equal(sol.kind, 'crypto'); assert.equal(sol.maxLeverage, 25); assert.equal(sol.takerBps, 3.5);
  // Funding: 0.002% an hour for the last 20 hours, 0.00125% before. A day averages (20 × 0.2 + 4 × 0.125) / 24 = 0.1875 bps an hour.
  assert.deepEqual(sol.funding, { nowBpsH: 0.2, lastBpsH: 0.2, avg24hBpsH: 0.1875, avg7dBpsH: 0.1339, sign: 1, streakH: 168, annualPct: 16.42 }); assert.deepEqual(sol.carryBpsDay, { long: -4.5, short: 4.5 });
  assert.equal(sol.strip.length, 28); assert.deepEqual(sol.strip.slice(-5), [0.125, 0.15, 0.2, 0.2, 0.2], 'six-hour steps: the 20 hours at 0.2 bps fill the last three and a third of the one before'); assert.deepEqual(row(b, 'JUP').strip.slice(-6), [0.05, -0.1, -0.1, -0.1, -0.1, -0.1]);
  assert.equal(sol.oiUsd, Math.round(612_345 * 187.42)); assert.equal(sol.volumeUsd, 48_200_000); near(sol.sigmaDayPct, 3.92, 1e-9, '0.8% an hour is 3.92% a day');
  // $10,000 is 53.35 units (lots of 0.01): all at the best ask of 187.43, 0.53 bps past the mid, plus the 3.5 bps fee.
  const slip = (187.43 / 187.42 - 1) * 1e4; near(sol.cost.buyBps, Math.round((slip + 3.5 * 187.43 / 187.42) * 100) / 100, 1e-9); assert.equal(sol.cost.buyBps, 4.03); assert.equal(sol.cost.sellBps, 4.03); near(sol.cost.spreadBps, 1.07, 1e-9); assert.equal(sol.cost.askUsd25, Math.round(8220 * 187.42), 'all five ask levels stand within 25 bps'); assert.equal(sol.cost.ageS, 0);
  assert.deepEqual(sol.jupiter, { mark: 187.39, borrowLongBpsDay: 1.968, borrowShortBpsDay: 1.464, costBps: 7, gapBps: 1.6 }); assert.deepEqual(sol.flags, []);
  assert.equal(row(b, 'NVDA').jupiter, null, 'Jupiter Perps lists three markets'); assert.equal(row(b, 'NVDA').kind, 'rwa'); assert.deepEqual(row(b, 'XAU').flags.map(f => [f.code, f.level]), [['hours', 'warn']]); assert.equal(row(b, 'XAU').afterHours, true);
  assert.deepEqual(row(b, 'WIF').flags.map(f => f.code), ['status', 'thin'], 'a paused market with $956 on its ask'); assert.equal(row(b, 'WIF').cost.buyBps, null);
  const jup = row(b, 'JUP'); assert.equal(jup.funding.sign, -1); assert.equal(jup.funding.streakH, 30); assert.equal(jup.funding.nowBpsH, -0.1); assert.deepEqual(jup.carryBpsDay, { long: 2.4, short: -2.4 }, 'shorts pay: a long is paid to hold'); near(jup.basisBps, (0.8421 / 0.8437 - 1) * 1e4, 0.005);
  assert.deepEqual(row(b, 'EURUSD').funding, { nowBpsH: 0, lastBpsH: 0, avg24hBpsH: 0, avg7dBpsH: 0, sign: 0, streakH: 0, annualPct: 0 }, 'a market that pays nothing says zero, not nothing'); assert.equal(row(b, 'EURUSD').takerBps, 0.35);
  assert.equal(row(b, 'BONK').oiUsd, Math.round(9.1e10 * 0.00002137)); assert.equal(row(b, 'BONK').cost.askUsd25, Math.round(8e8 * 0.00002137));
  assert.deepEqual(b.totals, { oiUsd: b.rows.reduce((s, r) => s + r.oiUsd, 0), volumeUsd: 164_000_000, paying: 7, receiving: 1 }); assert.equal(b.venues.jupiter.markets, 3); assert.equal(b.venues.phoenix.ageS.stats, 0);
  // Three calls for the whole board; then one book and one week of candles a market.
  const paths = w.calls.map(c => c.path); assert.deepEqual(paths.slice(0, 3).sort(), ['/v1/funding/overview', '/v1/markets/stats/latest', '/v1/view/exchange/markets']); assert.equal(paths.filter(x => x.startsWith('/v1/view/orderbook/')).length, 9); assert.equal(paths.filter(x => x.startsWith('/v1/candles/')).length, 9); assert.equal(paths.length, 21);
  await B.board({ wait: true }); assert.equal(w.calls.length, 21, 'a second look inside the ttl asks the venue nothing'); assert.deepEqual(B.logoUrls().length, 9);
});

test('the same board whichever way Phoenix writes its figures', async () => {
  world(); const plain = await B.board({ wait: true }); const strip = b => b.rows.map(r => ({ ...r, id: '' }));
  world({ feeUnit: 'percent', rateUnit: 'percent', timeAs: 'seconds', bpsTwin: false, capital: true, unsigned: true }); const other = await B.board({ wait: true }); assert.deepEqual(other.venues.phoenix.units, { fee: 'percent', fundingNow: 'percent' }); assert.deepEqual(strip(other), strip(plain));
  world({ symbolForm: 'perp', timeAs: 'ms' }); const perp = await B.board({ wait: true }); assert.equal(row(perp, 'SOL').id, 'SOL-PERP'); assert.deepEqual(strip(perp), strip(plain)); assert.equal((await B.quoteFor({ market: 'sol-perp', usd: 1000 })).market.id, 'SOL-PERP'); assert.equal((await B.quoteFor({ market: 'Sol', usd: 1000 })).market.symbol, 'SOL');
});

test('a fee that cannot be read is not shown, and a board without Jupiter or without funding is still a board', async () => {
  world({ universe: UNIVERSE.map(u => ({ ...u, taker: 30, maker: 30 })) }); let b = await B.board({ wait: true }); assert.equal(b.venues.phoenix.units.fee, null); assert.equal(row(b, 'SOL').takerBps, null); assert.equal(row(b, 'SOL').cost.buyBps, null, 'no cost without a fee'); assert.equal(row(b, 'SOL').cost.spreadBps, 1.07); assert.ok(row(b, 'SOL').flags.some(f => f.code === 'fee' && f.level === 'block'));
  assert.deepEqual((await B.quoteFor({ market: 'SOL', usd: 10_000, leverage: 4, days: 1 })).phoenix.reasons.map(x => x.code), ['fee']);
  world({ universe: UNIVERSE.map(u => ({ ...u, taker: 30, maker: 30 })), env: { EMBER_PHOENIX_FEE_UNIT: 'decimal' } }); b = await B.board({ wait: true }); assert.equal(row(b, 'SOL').takerBps, 30, 'the operator settled it');
  world({ jupiter: async () => { throw new Error('429 from https://rpc.example/?api-key=SECRET'); } }); b = await B.board({ wait: true }); assert.equal(b.live, true); assert.equal(row(b, 'SOL').jupiter, null); assert.equal(b.venues.jupiter.error, '429 from (an address)', 'the reason, without the address'); assert.equal((await B.quoteFor({ market: 'SOL', usd: 10_000, leverage: 4 })).jupiter, null);
  world({ env: { EMBER_BASIS_JUPITER: '0' } }); b = await B.board({ wait: true }); assert.equal(b.venues.jupiter.off, true); assert.equal(b.venues.jupiter.error, undefined);
  world({ fail: { '/v1/funding/overview': { status: 500, body: { error: 'boom' } } } }); b = await B.board({ wait: true }); assert.equal(b.live, true); assert.match(b.venues.phoenix.fundingError, /500/); assert.equal(row(b, 'SOL').funding.lastBpsH, null); assert.equal(row(b, 'SOL').funding.nowBpsH, null, 'no settled hour to read the live rate against'); assert.equal(row(b, 'SOL').carryBpsDay, null); assert.equal(b.venues.phoenix.units.fundingNow, null);
  world({ fail: { '/v1/markets/stats/latest': { status: 503, body: {} } } }); await assert.rejects(B.board(), e => e instanceof P.PhxError && e.status === 503, 'without prices there is no board');
  world({ universe: UNIVERSE.map(u => (u.symbol === 'SOL' ? { ...u, listedH: 10 } : u)) }); b = await B.board({ wait: true }); assert.equal(row(b, 'SOL').funding.avg24hBpsH, null, 'ten hours are not a day'); assert.equal(row(b, 'SOL').funding.lastBpsH, 0.2); assert.equal(row(b, 'SOL').sigmaDayPct, null, 'and ten candles are not a week'); assert.equal(row(b, 'SOL').carryBpsDay.short, 4.8, 'the last hour stands in');
});

test('one market in full', async () => {
  world(); const d = await B.marketDetail('sol'); assert.equal(d.live, true); assert.equal(d.row.symbol, 'SOL'); assert.equal(d.source.fixture, true);
  assert.deepEqual(d.market.tiers, [{ maxLeverage: 25, maxBase: 20_000, maxUsd: 3_748_400 }, { maxLeverage: 10, maxBase: 100_000, maxUsd: 18_742_000 }, { maxLeverage: 5, maxBase: 400_000, maxUsd: 74_968_000 }]); assert.equal(d.market.tickUsd, 0.01); assert.equal(d.market.lot, 0.01); assert.equal(d.market.maintPct, 50); assert.equal(d.market.takerBps, 3.5); assert.equal(d.market.makerBps, 0.5); assert.equal(d.market.fundingCapBpsH, 5);
  assert.equal(d.book.mid, 187.42); assert.equal(d.book.asks.length, 5); assert.deepEqual(d.book.asks[1], { price: 187.45, size: 300, cumUsd: Math.round(120 * 187.43 + 300 * 187.45) }); assert.equal(d.book.bids[0].price, 187.41); assert.equal(d.book.askUsd, Math.round(120 * 187.43 + 300 * 187.45 + 800 * 187.5 + 2000 * 187.6 + 5000 * 187.8));
  // $100,000 is 533.56 units: 120 at 187.43, 300 at 187.45, 113.56 at 187.50.
  const avg = (120 * 187.43 + 300 * 187.45 + 113.56 * 187.5) / 533.56; const bps = (avg / 187.42 - 1) * 1e4 + 3.5 * avg / 187.42; const big = d.sizes.find(s => s.usd === 100_000); near(big.buyBps, Math.round(bps * 100) / 100, 1e-9); assert.equal(big.jupiterBps, 7, '6 of fee and 0.8 of impact, rounded up');
  assert.equal(d.sizes.find(s => s.usd === 500_000).jupiterBps, 10); assert.equal(d.sizes.length, 6); assert.ok(d.sizes.every((s, i) => i === 0 || s.buyBps >= d.sizes[i - 1].buyBps), 'a bigger size never costs less');
  assert.equal(d.funding.points.length, 168); assert.deepEqual(d.funding.points.at(-1), { t: NOW_S, bpsH: 0.2 }); assert.equal(d.funding.positiveShare, 1); assert.equal(d.candles.length, 169); assert.deepEqual(d.sigma, { dayPct: 3.92, hours: 169, error: undefined });
  assert.deepEqual(d.jupiter, { mark: 187.39, openBps: 6, closeBps: 6, borrowLongBpsDay: 1.968, borrowShortBpsDay: 1.464, maxLeverage: 250, availableUsd: { long: 41_000_000, short: 29_000_000 } });
  const thin = await B.marketDetail('WIF'); assert.equal(thin.sizes.find(s => s.usd === 1000).buyBps, null, 'the book holds $957 of asks'); assert.equal(thin.jupiter, null); const xau = await B.marketDetail('xau'); assert.equal(xau.market.hours.afterHours, true); assert.equal((await B.marketDetail('NVDA')).market.nextTransition, NOW_S + 9000);
  const btc = await B.marketDetail('BTC'); assert.equal(btc.market.lot, 0.0001, 'a lot is printed as it is traded, not as 0.00009999999999999999'); assert.equal((await B.marketDetail('BONK')).market.lot, 1000); assert.deepEqual(btc.market.tiers.map(t => t.maxLeverage), [40, 20, 10], 'real tiers are all shown');
  await assert.rejects(B.marketDetail('DOGE'), e => e.statusCode === 404 && e.code === 'UNKNOWN_MARKET' && /Phoenix lists no market for DOGE/.test(e.message)); await assert.rejects(B.marketDetail(''), e => e.statusCode === 400); await assert.rejects(B.marketDetail('OLD'), e => e.statusCode === 404, 'a tombstoned market is not on the desk');
});

test('the ticket: a position on the book of this moment, and the same position on Jupiter Perps', async () => {
  const w = world(); await B.board({ wait: true }); const before = w.calls.length; w.tick(2000);
  const t = await B.quoteFor({ market: 'SOL', side: 'long', usd: 10_000, leverage: 4, days: 7 }); assert.equal(w.calls.at(-1).path, '/v1/view/orderbook/SOL', 'the ticket reads the book again, never the board\'s copy'); assert.equal(w.calls.length, before + 1); assert.equal(t.bookAgeS, 0);
  const p = t.phoenix; assert.equal(p.ok, true); assert.deepEqual(p.reasons, []); assert.equal(p.base, 53.35); assert.equal(p.entry.avg, 187.43); near(p.entry.totalBps, 4.034, 1e-9); assert.equal(p.entry.limit.fitsAll, true); assert.equal(p.collateralUsd, 2500);
  // The limit: 15 bps allowed, 3.5 of fee, 11.5 of price past a mid of 187.42: 187.635533, cut down to the cent.
  assert.deepEqual(p.order, { taker: 'buy', base: 53.35, lots: 5335, limitPrice: 187.635533, limitTicks: 18_763, limitAt: 187.63, minLots: 5335, collateralUsd: 2500 }, 'limitAt is the limit as the program will hold it, on the tick grid');
  assert.deepEqual(t.funding, { usedBpsH: 0.1875, nowBpsH: 0.2, avg24hBpsH: 0.1875, basis: 'avg24h' }); assert.equal(p.carry.perDayBps, -4.5); near(p.carry.overDaysUsd, -31.5, 1e-9); assert.equal(p.margin.maxLeverage, 25); assert.equal(p.margin.maintPct, 2); assert.equal(p.sigmaDayPct, 3.92);
  const fee = 53.35 * 187.42 * 3.5 * (187.43 / 187.42) / 1e4; const liq = (187.43 - (2500 - fee) / 53.35) / 0.98; near(p.liq.price, liq, 1e-5); assert.ok(p.liqAfter.price > p.liq.price); assert.ok(p.liqAfter.touchPct < 5);
  const j = t.jupiter; assert.equal(j.ok, true); assert.equal(j.entry.totalBps, 7); assert.equal(j.carry.perDayBps, -1.968); assert.equal(j.order, undefined);
  // Side by side over the week: Phoenix 4.03 in + 4.03 out + 31.50 of funding; Jupiter 7 + 7 + 13.78 of borrow.
  assert.deepEqual(t.compare, { best: 'jupiter', saveUsd: 11.79, rows: [{ venue: 'jupiter', ok: true, inUsd: 7, outUsd: 7, carryUsd: -13.78, costUsd: 27.78, costBps: 27.78 }, { venue: 'phoenix', ok: true, inUsd: 4.03, outUsd: 4.03, carryUsd: -31.5, costUsd: 39.57, costBps: 39.57 }] });
  const s = await B.quoteFor({ market: 'SOL', side: 'short', usd: 10_000, leverage: 3, days: 7 }); assert.equal(s.compare.best, 'phoenix', 'for a short the funding flows the other way'); assert.equal(s.phoenix.carry.perDayBps, 4.5); assert.equal(s.phoenix.order.taker, 'sell'); assert.equal(s.phoenix.order.limitTicks, 18_721, '187.204467 cut UP to 187.21');
  const no = await B.quoteFor({ market: 'SOL', usd: 10_000, leverage: 20, days: 7, cap: 3 }); assert.equal(no.phoenix.ok, false); assert.deepEqual(no.phoenix.reasons.map(x => x.code), ['entry', 'liq']); assert.equal(no.phoenix.order, undefined); assert.deepEqual(no.phoenix.limits, { maxEntryBps: 3, maxTouchPct: 5, afterHours: false, minFill: 1, minSigmas: 5.186 });
  assert.deepEqual((await B.quoteFor({ market: 'XAU', usd: 5000, leverage: 2, days: 1 })).phoenix.reasons.map(x => x.code), ['hours']); assert.equal((await B.quoteFor({ market: 'XAU', usd: 5000, leverage: 2, days: 1, hours: 'any' })).phoenix.ok, true); assert.deepEqual((await B.quoteFor({ market: 'WIF', usd: 500, leverage: 2, days: 1 })).phoenix.reasons.map(x => x.code), ['status']);
  assert.equal((await B.quoteFor({ market: 'BONK', usd: 5000, leverage: 2, days: 1, cap: 40 })).phoenix.order.lots, Math.floor(5000 / 0.00002137 / 1000), 'a market whose lot is a thousand units');
  assert.equal((await B.quoteFor({ market: 'SOL', usd: 10_000, leverage: 4, days: 7, min_fill: 90, minFill: 90 })).phoenix.order.minLots, 4802); assert.equal((await B.quoteFor({ market: 'SOL', usd: 10_000, leverage: 5, days: 7, risk: 10 })).phoenix.ok, true);
  for (const bad of [{ usd: 0 }, { usd: 'lots' }, { usd: 100, side: 'up' }, { usd: 100, leverage: 0 }, { usd: 100, days: 400 }, { usd: 100, cap: -1 }, { usd: 100, risk: 101 }, {}]) await assert.rejects(B.quoteFor({ market: 'SOL', ...bad }), e => e.statusCode === 400 && e.code === 'BAD_INPUT', JSON.stringify(bad));
  world({ fail: { '/v1/view/orderbook/': { status: 500, body: { error: 'book service down' } } } }); const blind = await B.quoteFor({ market: 'SOL', usd: 10_000, leverage: 4 }); assert.equal(blind.phoenix.ok, false); assert.equal(blind.phoenix.reasons[0].code, 'book'); assert.match(blind.phoenix.reasons[0].text, /could not be read: Phoenix answered 500: book service down/); assert.equal(blind.jupiter.ok, true, 'the other venue still answers');
});

test('the routes: what the page and an agent are answered', async () => {
  world(); const hit = async (method, path, body) => { const url = new URL(`http://x/api/solana${path}`); let out = null; const ctx = { json: (res, status, payload, headers = {}) => { out = { status, body: payload, headers }; }, readJson: async () => body || {}, rate: () => {}, demo: true, configured: false, readOnly: true, launches: () => [] }; const handled = await handleBasis({ method }, {}, url.pathname.replace('/api/solana', ''), url, ctx); return { handled, ...out }; };
  let r = await hit('GET', '/basis'); assert.equal(r.status, 200); assert.equal(r.body.live, true); assert.equal(r.headers['cache-control'], 'public, max-age=3');
  r = await hit('GET', '/basis/market/SOL'); assert.equal(r.body.row.symbol, 'SOL'); r = await hit('GET', '/basis/market/DOGE'); assert.equal(r.status, 404); assert.equal(r.body.code, 'UNKNOWN_MARKET');
  r = await hit('GET', '/basis/quote?market=SOL&side=long&usd=10000&leverage=4&days=7'); assert.equal(r.status, 200); assert.equal(r.body.phoenix.ok, true); assert.equal(r.headers['cache-control'], 'no-store'); r = await hit('GET', '/basis/quote?market=SOL&usd=abc'); assert.equal(r.status, 400); assert.equal(r.body.code, 'BAD_INPUT');
  r = await hit('GET', '/basis/quote?market=SOL&usd=10000&leverage=20&cap=3'); assert.equal(r.status, 200, 'a quote the guard refuses is still an answer'); assert.equal(r.body.phoenix.ok, false);
  r = await hit('GET', '/basis/status'); assert.equal(r.body.demo, true); assert.equal(r.body.building, false); assert.equal(r.body.live, true); assert.equal(r.body.lastBoard.markets, 9); assert.equal(r.body.lastBoard.units.fee.unit, 'decimal'); assert.equal(r.body.phoenix.api, 'https://fixture.invalid'); assert.equal(r.body.phoenix.families.stats.error, '');
  r = await hit('GET', '/basis/nothing'); assert.equal(r.status, 404); assert.equal((await hit('GET', '/parity')).handled, false);
  world({ fail: { '/v1/markets/stats/latest': { status: 429, body: {} } } }); r = await hit('GET', '/basis'); assert.equal(r.status, 200); assert.deepEqual([r.body.live, r.body.code], [false, 'RATE']); assert.match(r.body.reason, /slow down/); assert.equal(r.body.source.fixture, true);
  r = await hit('GET', '/basis/quote?market=SOL&usd=100'); assert.equal(r.status, 429); r = await hit('GET', '/basis/market/SOL'); assert.equal(r.body.live, false);
  const lines = []; announceBasis({ demo: true, log: s => lines.push(s) }); assert.equal(lines.length, 1); assert.match(lines[0], /^\[basis\] the perps desk reads Phoenix at /);
});

test('Carry: the policy on a market\'s settled week, and where carry pays now', async () => {
  const K = await import('../solana/carry.mjs'); world(); await B.board({ wait: true });
  const s = await K.simulate({ market: 'SOL', pot: 3000, leverage: 2 }); assert.equal(s.live, true); assert.equal(s.source.fixture, true); assert.deepEqual(s.plan, { spotUsd: 2000, shortUsd: 2000, collateralUsd: 1000, yieldSharePct: 66.67, units: 10.6712 }); assert.deepEqual(s.bars, { openBpsDay: 1, closeBpsDay: 0, lookbackH: 24, rebalancePct: 10 });
  // The perp leg: $2,000 is 10.67 SOL, all at the best level: 0.53 bps of price and 3.5 of fee. The spot leg's 10 bps is an assumption, and says so.
  assert.deepEqual(s.costs, { perpBps: 4.03, spotBps: 10, spotAssumed: true, roundTripUsd: 5.61 }); assert.deepEqual(s.funding, { nowBpsDay: 4.8, avg24hBpsDay: 4.5, avg7dBpsDay: 3.214, streakH: 168, sign: 1 });
  // The week: 12 hours to have an average, then the legs are on for the other 156. One way in at 14.03 bps of $2,000.
  assert.deepEqual([s.week.hours, s.week.hoursIn, s.week.opens, s.week.unwinds, s.week.rebalances, s.week.liquidated], [168, 156, 1, 0, 0, false]); near(s.week.costsUsd, 2000 * (10 + 4.0337) / 1e4, 0.001); assert.ok(s.week.fundingUsd > 4.1 && s.week.fundingUsd < 4.3, '136 hours at 0.125 bps and 20 at 0.2 on about $2,000'); near(s.week.netUsd, s.week.fundingUsd - s.week.costsUsd, 0.0002); assert.equal(s.week.worstRoomPct, 48);
  assert.deepEqual([s.now.action, s.now.code, s.now.holding, s.now.fundingBpsDay], ['hold', 'paying', true, 4.5]); near(s.liq.price, (187.42 + 1000 / (2000 / 187.42)) / 1.02, 0.001, 'the short leg: (E + C/q) / (1 + mr)'); assert.ok(s.liq.sigmas > 9); assert.deepEqual(s.flags, []);
  const j = await K.simulate({ market: 'JUP', pot: 3000 }); assert.deepEqual([j.now.action, j.now.code, j.now.holding], ['wait', 'against', false]); assert.deepEqual(j.week.events.map(e => e.type), ['open', 'unwind']); assert.ok(j.week.netUsd < 0, 'a week in which funding turned costs more than it paid, and the replay says so'); assert.deepEqual(j.flags.map(f => f.code), ['spot']);
  assert.deepEqual((await K.simulate({ market: 'XAU', pot: 1000 })).flags.map(f => f.code), ['spot', 'hours']); assert.equal((await K.simulate({ market: 'SOL', pot: 3000, leverage: 1 })).plan.spotUsd, 1500); assert.equal((await K.simulate({ market: 'EURUSD', pot: 1000 })).now.code, 'against', 'a market that pays nothing is no carry');
  const rk = await K.simulate({}); assert.equal(rk.leverage, 2); assert.deepEqual(rk.rows.map(x => x.symbol), ['BONK', 'SOL', 'BTC', 'ETH', 'NVDA', 'XAU', 'EURUSD', 'JUP'], 'best first; a paused market is left out'); assert.deepEqual(rk.rows[1], { symbol: 'SOL', name: 'Solana', logo: 'https://fixture.invalid/logos/sol.svg', kind: 'crypto', afterHours: false, shortBpsDay: 4.5, onPotPctYear: 10.95, streakH: 168, sign: 1, spot: true, action: 'open', code: 'paying', costBps: 4.03 });
  assert.equal(rk.paying, 6); assert.deepEqual(rk.rows.filter(x => x.spot).map(x => x.symbol), ['SOL', 'BTC', 'ETH']); assert.equal(rk.rows.at(-1).action, 'wait');
  await assert.rejects(K.simulate({ market: 'SOL', pot: 5 }), e => e.statusCode === 400); await assert.rejects(K.simulate({ market: 'SOL', leverage: 9 }), e => e.statusCode === 400); await assert.rejects(K.simulate({ market: 'DOGE' }), e => e.statusCode === 404);
});
