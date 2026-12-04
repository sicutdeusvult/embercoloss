// 📐 Basis's arithmetic, pinned. Every expected number here comes from somewhere other than the function under test: worked by hand
// in the test, taken from Phoenix's own documents (its margin and funding examples), computed by Phoenix's own SDK
// (calculateLiquidationPriceUsd), by the Jupiter Perps code Ember already runs live (tradeFee, estimateLiquidation), by a numerical
// integral, or by walking twenty thousand simulated price paths.
import test from 'node:test';
import assert from 'node:assert/strict';
import BN from 'bn.js';
import * as C from '../solana/basis-core.mjs';

const near = (a, b, tol = 1e-9, msg = '') => assert.ok(typeof a === 'number' && Math.abs(a - b) <= tol, `${msg} expected ${b}, got ${a}`);
const BOOK = { asks: [[100.10, 5], [100.20, 10], [100.50, 20]], bids: [[99.90, 5], [99.80, 10], [99.50, 20]] };

test('readUnit: the figures say which unit they are in, and say nothing when they cannot', () => {
  const units = [{ unit: 'decimal', k: 1e4 }, { unit: 'percent', k: 100 }]; const band = [1, 10]; // a taker fee is known to sit between 1 and 10 bps
  const dec = C.readUnit([...Array(60).fill(0.00035), 0.000035, 0.000035, 0.000035], units, band); assert.equal(dec.unit, 'decimal'); assert.equal(dec.k, 1e4); near(dec.median * dec.k, 3.5, 1e-9);
  const pct = C.readUnit([...Array(60).fill(0.035), 0.0035], units, band); assert.equal(pct.unit, 'percent'); near(pct.median * pct.k, 3.5, 1e-9);
  assert.equal(C.readUnit([0.003, 0.003, 0.003], units, band).unit, '', '30 bps as a decimal, 0.3 as a percent: neither is a taker fee');
  assert.deepEqual(C.readUnit([0.0005], [{ unit: 'a', k: 1e4 }, { unit: 'b', k: 1e4 }], band).fits, ['a', 'b'], 'two units that fit is no answer either'); assert.equal(C.readUnit([0.0005], [{ unit: 'a', k: 1e4 }, { unit: 'b', k: 1e4 }], band).unit, '');
  assert.equal(C.readUnit([], units, band).unit, ''); assert.equal(C.readUnit([0, NaN, null], units, band).n, 0);
  assert.equal(C.readUnit([-0.0002, 0.0004, -0.0003], units, band).unit, 'decimal', 'signs do not matter (a maker rebate is negative)');
});

test('factorBps: a maintenance factor, however the venue writes it', () => {
  assert.equal(C.factorBps(50, 5000), 5000); assert.equal(C.factorBps(50, undefined), 5000, 'the percent Phoenix documents'); assert.equal(C.factorBps(0.5), 5000); assert.equal(C.factorBps(5000), 5000);
  assert.equal(C.factorBps(50, 0), 5000, 'a bps twin of 0 is not a reading'); assert.equal(C.factorBps(62.5), 6250); assert.equal(C.factorBps(5), null, '5% of the initial margin is not a maintenance factor'); assert.equal(C.factorBps(0), null); assert.equal(C.factorBps(NaN, NaN), null); assert.equal(C.factorBps(20000), null);
});

test('walkBook: a fill, level by level', () => {
  const asks = C.bookSide(BOOK, 'buy'), bids = C.bookSide(BOOK, 'sell'); assert.deepEqual(asks[0], [100.10, 5]); assert.deepEqual(bids[0], [99.90, 5]);
  let w = C.walkBook(asks, { base: 5 }); near(w.avg, 100.10); assert.equal(w.levels, 1); assert.equal(w.full, true);
  w = C.walkBook(asks, { base: 10 }); near(w.usd, 5 * 100.10 + 5 * 100.20, 1e-9); near(w.avg, 100.15, 1e-12); near(w.worst, 100.20); assert.equal(w.levels, 2);
  w = C.walkBook(asks, { usd: 1001.5 }); near(w.base, 10, 1e-9, 'the same fill asked in dollars'); assert.equal(w.full, true);
  w = C.walkBook(asks, { base: 40 }); near(w.base, 35); assert.equal(w.full, false, 'the book holds 35');
  w = C.walkBook(asks, { base: 20, limit: 100.20, side: 'buy' }); near(w.base, 15); assert.equal(w.full, false, 'nothing above the limit'); near(w.worst, 100.20);
  w = C.walkBook(bids, { base: 10, side: 'sell' }); near(w.avg, 99.85, 1e-12); w = C.walkBook(bids, { base: 20, limit: 99.80, side: 'sell' }); near(w.base, 15, 1e-12, 'nothing below a sell limit');
  assert.equal(C.walkBook(asks, {}).full, false); assert.equal(C.walkBook([], { base: 1 }).avg, null);
  const messy = { asks: [{ price: '100.5', size: '20' }, { price: 100.1, size: 5 }, [100.2, 10], [0, 4], [101, -1], ['x', 1]], bids: [[99.5, 20], [99.9, 5]] };
  assert.deepEqual(C.bookSide(messy, 'buy'), [[100.1, 5], [100.2, 10], [100.5, 20]], 'objects, strings, any order; bad levels dropped'); assert.deepEqual(C.bookSide(messy, 'sell'), [[99.9, 5], [99.5, 20]]);
  const top = C.bookTop(BOOK); near(top.mid, 100, 1e-12); near(top.spreadBps, 20, 1e-9); assert.equal(top.crossed, false); assert.equal(C.bookTop({ asks: [[99, 1]], bids: [[100, 1]] }).crossed, true); assert.equal(C.bookTop({ asks: [], bids: [[100, 1]] }).mid, null);
  assert.equal(C.baseToLots(1.239, 2), 123, 'an order is never rounded up'); assert.equal(C.baseToLots(0.3, 1), 3, '0.3 × 10 is 3, not 2.9999'); assert.equal(C.baseToLots(1234, -2), 12);
});

test('bookCost: half spread, impact and fee of a size, and what a limit would let through', () => {
  // $1,000 at a mid of 100 is 10 units: 5 at 100.10 and 5 at 100.20, 100.15 on average. 15 bps past the mid: 10 of spread, 5 of size.
  const c = C.bookCost(BOOK, 'buy', 1000, { takerBps: 3.5, slipCapBps: 11.5 });
  near(c.base, 10); near(c.avg, 100.15, 1e-12); near(c.halfSpreadBps, 10, 1e-9); near(c.impactBps, 5, 1e-9); near(c.slipBps, 15, 1e-9); near(c.feeBps, 3.5 * 1.0015, 1e-9, 'the fee is on what matched'); near(c.totalBps, 15 + 3.5 * 1.0015, 1e-9); near(c.totalUsd, 1000 * (15 + 3.5 * 1.0015) / 1e4, 1e-9);
  // A limit 11.5 bps past the mid is 100.115: only the 5 units at 100.10 are inside it.
  near(c.limit.price, 100.115, 1e-9); near(c.limit.fitsUsd, 500, 1e-9); assert.equal(c.limit.fitsAll, false); near(c.limit.roomUsd, 500, 1e-9);
  const wide = C.bookCost(BOOK, 'buy', 1000, { takerBps: 3.5, slipCapBps: 20 }); assert.equal(wide.limit.fitsAll, true); near(wide.limit.roomUsd, 1500, 1e-9, '15 units stand at or under 100.20');
  const s = C.bookCost(BOOK, 'sell', 1000, { takerBps: 3.5, slipCapBps: 20 }); near(s.avg, 99.85, 1e-12); near(s.slipBps, 15, 1e-9, 'a sell pays the same way down'); near(s.limit.price, 99.80, 1e-9); assert.equal(s.limit.fitsAll, true);
  const lots = C.bookCost(BOOK, 'buy', 1050, { lotDecimals: 0 }); near(lots.base, 10); near(lots.usd, 1000, 1e-9, 'cut to whole lots, never up');
  const thin = C.bookCost(BOOK, 'buy', 5000); assert.equal(thin.full, false); near(thin.filledUsd, 3500, 1e-9); near(thin.sideUsd, 5 * 100.10 + 10 * 100.20 + 20 * 100.50, 1e-9);
  assert.equal(C.bookCost(BOOK, 'buy', 0), null); assert.equal(C.bookCost({ asks: [], bids: [[99, 1]] }, 'buy', 100), null); assert.equal(C.bookCost(BOOK, 'buy', 0.5, { lotDecimals: 0 }), null, 'under one lot');
});

test('poolCost: Jupiter Perps charges exactly what the code Ember runs live computes', async () => {
  const { tradeFee } = await import('../solana/agent-perps.mjs'); const custody = { increasePositionBps: new BN(6), decreasePositionBps: new BN(6), pricing: { tradeImpactFeeScalar: new BN('1250000000000000') } }; // the scalar in millionths of a dollar: $1.25bn
  for (const usd of [100, 10_000, 250_000, 3_000_000]) { const live = tradeFee(usd, custody, 'open'); const c = C.poolCost(usd, { feeBps: 6, impactScalarUsd: 1.25e9, wholeBps: true }); assert.equal(c.totalBps, live.bps, `$${usd}`); assert.equal(c.impactBps, live.impactBps); near(c.totalUsd, live.usd, 1e-6); }
  const c = C.poolCost(10_000, { feeBps: 6, impactScalarUsd: 1.25e9 }); near(c.impactBps, 0.08, 1e-12, '10,000 / 1.25bn, before the program rounds it up to a whole bp'); near(c.totalUsd, 6.08, 1e-9); assert.equal(c.halfSpreadBps, 0); assert.equal(C.poolCost(0), null);
});

test('basis, funding and carry', () => {
  near(C.basisBps(100.5, 100), 50, 1e-9); near(C.basisBps(99.9, 100), -10, 1e-9); assert.equal(C.basisBps(0, 100), null); assert.equal(C.basisBps(100, null), null);
  // Phoenix's funding page: F = 0.01% per 8 hours on crypto with no premium; a 10 unit long at a $100,000 index pays 10 × 100,000 × 0.01% / 8 = $12.50 an hour.
  const perHour = 0.0001 / 8; const long = C.carry({ side: 'long', usd: 1_000_000, fundingPerHour: perHour }); near(long.perDayUsd, -12.5 * 24, 1e-9); near(long.perDayBps, -3, 1e-12); near(long.annualPct, -10.95, 1e-9);
  const short = C.carry({ side: 'short', usd: 1_000_000, fundingPerHour: perHour }); near(short.perDayUsd, 300, 1e-9, 'the short receives what the long pays');
  const pool = C.carry({ side: 'short', usd: 10_000, borrowPerHour: 0.00001 }); near(pool.perDayBps, -2.4, 1e-12, 'borrow is paid on both sides'); near(pool.perDayUsd, -2.4, 1e-12); near(C.carry({ side: 'long', usd: 10_000, fundingPerHour: -0.00002, borrowPerHour: 0.00001 }).perDayBps, (0.00002 - 0.00001) * 24 * 1e4, 1e-12);
  assert.equal(C.carry({ side: 'long', usd: 0 }), null);
  // A week of hourly funding: positive for 100 hours, then negative for 68.
  const now = 1_800_000_000; const pts = []; for (let h = 167; h >= 0; h -= 1) pts.push({ t: now - h * 3600 - 60, perHour: h >= 68 ? 0.00001 : -0.00002 });
  const f = C.fundingStats(pts, { nowS: now }); assert.equal(f.n, 168); near(f.avg24h, -0.00002, 1e-15); near(f.avg7d, (100 * 0.00001 - 68 * 0.00002) / 168, 1e-15); assert.equal(f.sign, -1); assert.equal(f.streakH, 68); near(f.positiveShare, 100 / 168, 1e-12); assert.equal(f.ageS, 60); near(f.last.perHour, -0.00002);
  const young = C.fundingStats(pts.slice(-10), { nowS: now }); assert.equal(young.avg24h, null, 'ten hours are not a day'); assert.equal(young.avg7d, null); assert.equal(young.streakH, 10);
  assert.equal(C.fundingStats([], { nowS: now }).last, null); assert.equal(C.fundingStats([{ t: now, perHour: 0 }], { nowS: now }).streakH, 0);
  const eight = C.fundingStats([0, 1, 2].map(i => ({ t: now - i * 28800 - 1, perHour: 0.00001 })), { nowS: now, intervalS: 28800 }); near(eight.avg24h, 0.00001, 1e-15, 'three eight-hour points cover a day'); assert.equal(eight.streakH, 24);
});

test('tierRows: the padding Phoenix adds to its tier list is not shown as terms', () => {
  // SOL as the venue served it on 2 December 2026: one real tier, then three of 1x a lot apart
  const live = [{ maxLeverage: 25, maxBase: 321646.84 }, { maxLeverage: 1, maxBase: 321646.85 }, { maxLeverage: 1, maxBase: 321646.86 }, { maxLeverage: 1, maxBase: 321646.87 }];
  assert.deepEqual(C.tierRows(live), [{ maxLeverage: 25, maxBase: 321646.84 }]); assert.equal(C.tierLeverage(live, 400000), 1, 'the rule itself still reads every tier');
  const real = [{ maxLeverage: 25, maxBase: 1000 }, { maxLeverage: 10, maxBase: 5000 }, { maxLeverage: 5, maxBase: 20000 }]; assert.deepEqual(C.tierRows([...real].reverse()), real, 'real tiers stay, in order');
  assert.deepEqual(C.tierRows([{ maxLeverage: 10, maxBase: 5 }, { maxLeverage: 10, maxBase: 50 }, { maxLeverage: 3, maxBase: 500 }]), [{ maxLeverage: 10, maxBase: 50 }, { maxLeverage: 3, maxBase: 500 }], 'a run at one leverage is one row, the widest');
  assert.deepEqual(C.tierRows([{ maxLeverage: 1, maxBase: 9 }]), [{ maxLeverage: 1, maxBase: 9 }], 'a market that only allows 1x still has a row'); assert.deepEqual(C.tierRows(null), []);
});
test('tierLeverage and marginOf: Phoenix sizes its leverage as its own documents and SDK do', () => {
  const tiers = [{ maxLeverage: 25, maxBase: 1000 }, { maxLeverage: 10, maxBase: 5000 }, { maxLeverage: 5, maxBase: 20000 }];
  assert.equal(C.tierLeverage(tiers, 500), 25); assert.equal(C.tierLeverage(tiers, 1000), 25); assert.equal(C.tierLeverage(tiers, 3000), 17, 'half way from 25 to 10 is 17.5, cut to a whole number as the program does');
  assert.equal(C.tierLeverage(tiers, 5000), 10); assert.equal(C.tierLeverage(tiers, 12500), 7); assert.equal(C.tierLeverage(tiers, 20001), 1, 'past the last tier'); assert.equal(C.tierLeverage(tiers, 0), null); assert.equal(C.tierLeverage([], 5), null);
  assert.equal(C.tierLeverage([...tiers].reverse(), 3000), 17, 'any order');
  // Margin Math in Phoenix's documents: 100 SOL at $140 is $14,000 at 25x: $560 of initial margin; BTC 0.10 at $62,000 at 40x: $155. Maintenance is 50% of it.
  const sol = C.marginOf({ usd: 14_000, base: 100, tiers: [{ maxLeverage: 25, maxBase: 1000 }], maintBps: 5000 }); near(sol.initialUsd, 560, 1e-9); near(sol.maintenanceUsd, 280, 1e-9); near(sol.maintRatio, 0.02, 1e-12);
  near(C.marginOf({ usd: 6200, base: 0.1, tiers: [{ maxLeverage: 40, maxBase: 5 }], maintBps: 5000 }).initialUsd, 155, 1e-9); assert.equal(C.marginOf({ usd: 100, base: 1, tiers: [{ maxLeverage: 40, maxBase: 5 }] }).maintRatio, null); assert.equal(C.marginOf({ usd: 100, base: 1, tiers: [] }), null);
});

test('liqPrice: the same price as Phoenix\'s own SDK, case for case', async () => {
  const R = await import('@ellipsis-labs/rise'); let checked = 0;
  for (const side of ['long', 'short']) for (const lev of [1.5, 2, 5, 10, 20]) for (const [tier, maint] of [[25, 5000], [40, 5000], [10, 4000], [20, 6250]]) for (const [entry, base] of [[140.37, 12.5], [62_000, 0.1], [0.000021, 4.2e9]]) {
    if (lev > tier) continue; const collateral = entry * base / lev; const mine = C.liqPrice({ side, entry, base, collateralUsd: collateral, maintRatio: maint / 1e4 / tier });
    const theirs = R.calculateLiquidationPriceUsd({ positionSize: side === 'long' ? base : -base, entryPriceUsd: entry, leverage: tier, maintenanceMarginBps: maint, collateralUsd: collateral });
    assert.ok(theirs > 0, 'the SDK has a price'); near(mine / theirs, 1, 1e-12, `${side} ${lev}x tier ${tier} maint ${maint} at ${entry}`); checked += 1;
  }
  assert.ok(checked >= 100);
  near(C.liqPrice({ side: 'long', entry: 140, base: 10, collateralUsd: 140, maintRatio: 0.02 }), (140 - 14) / 0.98, 1e-12, 'by hand: (E − C/q) / (1 − mr)'); near(C.liqPrice({ side: 'short', entry: 140, base: 10, collateralUsd: 140, maintRatio: 0.02 }), 154 / 1.02, 1e-12);
  assert.equal(C.liqPrice({ side: 'long', entry: 100, base: 1, collateralUsd: 100, maintRatio: 0.02 }), 0, 'a long paid for in full has no liquidation price'); assert.equal(R.calculateLiquidationPriceUsd({ positionSize: 1, entryPriceUsd: 100, leverage: 25, maintenanceMarginBps: 5000, collateralUsd: 100 }), null, 'and the SDK agrees');
  assert.equal(C.liqPrice({ side: 'long', entry: 100, base: 1, collateralUsd: 10 }), null); assert.equal(C.liqPrice({ side: 'long', entry: 100, base: 0, collateralUsd: 10, maintRatio: 0.02 }), null);
});

test('liqPricePool: the same price as the Jupiter Perps estimate Ember already gives its agents', async () => {
  const { estimateLiquidation } = await import('../solana/agent-perps.mjs'); const custody = { decreasePositionBps: new BN(6), increasePositionBps: new BN(6), pricing: { tradeImpactFeeScalar: new BN('1250000000000000'), maxLeverage: new BN(5_000_000) } }; // 500x in the program's bps: 0.2% of maintenance
  for (const side of ['long', 'short']) for (const lev of [2, 5, 20, 100]) for (const sizeUsd of [1000, 250_000]) {
    const live = estimateLiquidation({ mark: 187.42, lev, side, sizeUsd, custody }); const closeBps = C.poolCost(sizeUsd, { feeBps: 6, impactScalarUsd: 1.25e9, wholeBps: true }).totalBps;
    near(C.liqPricePool({ side, entry: 187.42, leverage: lev, maintRatio: 0.002, closeFeeRatio: closeBps / 1e4 }), live, 1e-9, `${side} ${lev}x $${sizeUsd}`);
  }
  near(C.liqPricePool({ side: 'long', entry: 100, leverage: 5, maintRatio: 0.002, closeFeeRatio: 0.0007 }), 100 * (1 - (0.2 - 0.002 - 0.0007)), 1e-12); assert.equal(C.liqPricePool({ side: 'long', entry: 100, leverage: 0 }), null);
});

test('sigmaDaily: a day of movement from hourly closes, gaps and all', () => {
  const t0 = 1_800_000_000; const pts = []; let px = 100; for (let i = 0; i <= 48; i += 1) { pts.push({ t: t0 + i * 3600, close: px }); px *= Math.exp(i % 2 ? -0.01 : 0.01); }
  near(C.sigmaDaily(pts), Math.sqrt(1e-4 * 24), 1e-12, 'every hour moves 1%: σ of a day is 1% × √24');
  const gap = pts.filter((_, i) => i !== 10); near(C.sigmaDaily(gap), Math.sqrt((48 * 1e-4 - 2e-4) / (48 * 3600) * 86_400), 1e-12, 'a missing candle merges two returns over two hours; the time still counts');
  assert.equal(C.sigmaDaily(pts.slice(0, 20)), null, 'under 24 returns there is no estimate'); assert.equal(C.sigmaDaily([]), null); near(C.sigmaDaily([...pts].reverse()), Math.sqrt(1e-4 * 24), 1e-12, 'any order');
  near(C.sigmaDaily(pts.map(p => ({ t: p.t, close: p.close })).concat([{ t: t0 + 5 * 3600, close: -1 }, { t: NaN, close: 5 }])), Math.sqrt(1e-4 * 24), 1e-12, 'bad points dropped');
});

test('normCdf and touchProb: against a numerical integral, and against twenty thousand simulated walks', () => {
  const phi = x => Math.exp(-x * x / 2) / Math.sqrt(2 * Math.PI); const integral = x => { const n = 200_000, a = -12, h = (x - a) / n; let s = phi(a) + phi(x); for (let i = 1; i < n; i += 1) s += phi(a + i * h) * (i % 2 ? 4 : 2); return s * h / 3; }; // Simpson's rule
  for (const x of [-3.5, -2.5, -1.8846, -1, -0.3, 0, 0.7, 1.96, 3]) near(C.normCdf(x), integral(x), 1e-7, `Φ(${x})`);
  near(C.normCdf(1.96), 0.9750021, 1e-6); assert.equal(C.normCdf(Infinity), 1); assert.equal(C.normCdf(-Infinity), 0);
  for (const q of [0.0001, 0.01, 0.02425, 0.2, 0.5, 0.8, 0.975, 0.9999]) near(C.normCdf(C.normInv(q)), q, 2e-7, `Φ(Φ⁻¹(${q}))`); near(C.normInv(0.975), 1.959964, 1e-6); assert.equal(C.normInv(0), -Infinity); assert.ok(Number.isNaN(C.normInv(2)));
  // The risk limit as a distance: 5% within 7 days asks for 1.96 × √7 = 5.19 days of normal movement, and a price exactly that far is touched 5% of the time.
  near(C.minSigmas(0.05, 7), 1.959964 * Math.sqrt(7), 1e-5); near(C.touchProb(C.minSigmas(0.05, 7) * 0.04, 0.04, 7), 0.05, 2e-7); assert.equal(C.minSigmas(1, 7), 0); assert.equal(C.minSigmas(0, 7), null); near(C.minSigmas(0.05, 1), 1.959964, 1e-5);
  near(C.touchProb(0.1, 0.04, 7), 2 * integral(-0.1 / (0.04 * Math.sqrt(7))), 2e-7); assert.equal(C.touchProb(0, 0.04, 7), 1); assert.equal(C.touchProb(0.1, 0, 7), null); assert.equal(C.touchProb(0.1, 0.04, 0), null);
  // The walk: σ 4% a day, hourly steps for 7 days, a barrier 10% below (in log). Watching only once an hour misses some touches; Broadie, Glasserman
  // and Kou's correction moves the barrier out by 0.5826 σ √Δt to compare a watched-hourly walk with the continuous formula.
  let seed = 20261202; const rnd = () => { seed |= 0; seed = seed + 0x6D2B79F5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
  const gauss = () => Math.sqrt(-2 * Math.log(1 - rnd())) * Math.cos(2 * Math.PI * rnd()); const sigma = 0.04, days = 7, steps = 168, dist = 0.1, step = sigma / Math.sqrt(24), paths = 20_000; let hit = 0;
  for (let p = 0; p < paths; p += 1) { let x = 0; for (let i = 0; i < steps; i += 1) { x += step * gauss(); if (x <= -dist) { hit += 1; break; } } }
  near(hit / paths, C.touchProb(dist + 0.5826 * step, sigma, days), 0.012, 'simulated share of walks that touched');
});

test('liqRisk: distance in percent, in days of normal movement, and as a chance', () => {
  const r = C.liqRisk({ side: 'long', mark: 100, liq: 90, sigmaDay: 0.04, days: 7 }); near(r.distPct, 10, 1e-9); near(r.dist, Math.log(100 / 90), 1e-12); near(r.sigmas, Math.log(100 / 90) / 0.04, 1e-12); near(r.touchProb, C.touchProb(Math.log(100 / 90), 0.04, 7), 1e-15); assert.equal(r.safe, false);
  const s = C.liqRisk({ side: 'short', mark: 100, liq: 112, sigmaDay: 0.04, days: 1 }); near(s.distPct, 12, 1e-9); near(s.dist, Math.log(1.12), 1e-12);
  assert.equal(C.liqRisk({ side: 'long', mark: 100, liq: 101, sigmaDay: 0.04, days: 7 }).touchProb, 1, 'already behind the mark'); assert.equal(C.liqRisk({ side: 'short', mark: 100, liq: 99, sigmaDay: 0.04, days: 7 }).dist, 0);
  const safe = C.liqRisk({ side: 'long', mark: 100, liq: 0, sigmaDay: 0.04, days: 7 }); assert.equal(safe.safe, true); assert.equal(safe.touchProb, 0);
  const blind = C.liqRisk({ side: 'long', mark: 100, liq: 90, sigmaDay: null, days: 7 }); assert.equal(blind.touchProb, null); assert.equal(blind.sigmas, null); assert.equal(C.liqRisk({ side: 'long', mark: 0, liq: 90 }), null);
});

test('ticks: a limit is rounded the way that keeps the promise', () => {
  const m = { tickSize: 100, lotDecimals: 2 }; near(C.tickUsd(m), 0.01, 1e-15, '100 millionths of a dollar per lot of 0.01: one cent a unit');
  assert.equal(C.priceToTicks(170.4567, m, 'down'), 17045, 'a buy never above its cap'); assert.equal(C.priceToTicks(170.4567, m, 'up'), 17046, 'a sell never below its floor'); assert.equal(C.priceToTicks(170.45, m, 'down'), 17045); assert.equal(C.priceToTicks(170.45, m, 'up'), 17045, 'a price on the grid stays where it is');
  near(C.ticksToPrice(17045, m), 170.45, 1e-9); assert.equal(C.priceToTicks(170, { tickSize: 0, lotDecimals: 2 }), null); assert.equal(C.priceToTicks(0, m), null);
  // The live Conviction adapter's own formula (solana/perp-phoenix.mjs): floor(px × 1e6 / (tickSize × 10^decimals)).
  for (const [px, tickSize, d] of [[187.4231, 100, 2], [97_412.6, 10, 4], [0.00002137, 1, -3], [3.2051, 1000, 0]]) assert.equal(C.priceToTicks(px, { tickSize, lotDecimals: d }, 'down'), Math.max(1, Math.floor(px * 1_000_000 / (tickSize * 10 ** d))), `${px}`);
});

const SOL = () => ({ venue: 'phoenix', symbol: 'SOL', kind: 'book', status: 'active', mark: 100, index: 99.95, sigmaDay: 0.04, fundingPerHour: 0.0000125, takerBps: 3.5, tiers: [{ maxLeverage: 25, maxBase: 1000 }, { maxLeverage: 10, maxBase: 5000 }], maintBps: 5000, tickSize: 100, lotDecimals: 2, age: { book: 1, stats: 2 },
  book: { asks: [[100.02, 50], [100.05, 100], [100.10, 400]], bids: [[99.98, 50], [99.95, 100], [99.90, 400]] } });

test('quote on an order book: one position worked by hand, end to end', () => {
  // Long $10,000 of SOL at 4x for a week. Mid 100, so 100 units: 50 at 100.02 and 50 at 100.05.
  const q = C.quote(SOL(), { side: 'long', usd: 10_000, leverage: 4, days: 7 }); assert.deepEqual(q.reasons, []); assert.equal(q.ok, true);
  near(q.base, 100); near(q.entry.avg, 100.035, 1e-12); near(q.entry.halfSpreadBps, 2, 1e-9); near(q.entry.impactBps, 1.5, 1e-9); near(q.entry.feeBps, 3.5 * 1.00035, 1e-9); near(q.entry.totalBps, 3.5 + 3.5 * 1.00035, 1e-9); near(q.entry.totalUsd, 7.001225, 1e-9);
  near(q.exit.avg, 99.965, 1e-12); near(q.exit.totalBps, 3.5 + 3.5 * 0.99965, 1e-9); near(q.basisBps, (100 / 99.95 - 1) * 1e4, 1e-9);
  // The limit: 15 bps allowed, 3.5 are the fee, 11.5 are price: 100.115. All three levels stand inside it.
  near(q.slipCapBps, 11.5); near(q.entry.limit.price, 100.115, 1e-9); assert.equal(q.entry.limit.fitsAll, true); near(q.entry.limit.roomUsd, 55_000, 1e-6);
  // Margin: 100 units are inside the first tier, 25x: $400 initial, $200 maintenance, 2% of the notional.
  assert.equal(q.margin.maxLeverage, 25); near(q.margin.initialUsd, 400, 1e-9); near(q.margin.maintRatio, 0.02, 1e-12); near(q.collateralUsd, 2500);
  // Liquidation: collateral 2,500 less the 3.501225 fee, behind 100 units entered at 100.035.
  const liq = (100.035 - (2500 - 3.501225) / 100) / 0.98; near(q.liq.price, liq, 1e-9); near(q.liq.distPct, (1 - liq / 100) * 100, 1e-9); near(q.liq.sigmas, Math.log(100 / liq) / 0.04, 1e-9);
  // Carry: funding of 0.00125% an hour is 3 bps a day against the long: $3 a day, $21 over the week, out of the collateral.
  near(q.carry.perDayBps, -3, 1e-12); near(q.carry.perDayUsd, -3, 1e-9); near(q.carry.overDaysUsd, -21, 1e-9); assert.equal(q.carry.known, true);
  const after = (100.035 - (2500 - 3.501225 - 21) / 100) / 0.98; near(q.liqAfter.price, after, 1e-9); assert.ok(q.liqAfter.price > q.liq.price, 'the carry it pays walks the liquidation price up');
  near(q.liqAfter.touchProb, C.touchProb(Math.log(100 / after), 0.04, 7), 1e-15); assert.ok(q.liqAfter.touchProb < 0.05);
  // Break even: 7.001225 in, 6.998775 out, 21 of carry: 35 bps, a mark of 100.35.
  near(q.breakEven.bps, 35, 1e-9); near(q.breakEven.price, 100.35, 1e-9); near(q.breakEven.usd, 35, 1e-9);
  // What goes on chain: 10,000 lots, a limit of 100.115 cut DOWN to the cent grid, all of it or nothing.
  assert.deepEqual({ ...q.order, limitAt: Math.round(q.order.limitAt * 1e6) / 1e6 }, { taker: 'buy', base: 100, lots: 10_000, limitPrice: q.entry.limit.price, limitTicks: 10_011, limitAt: 100.11, minLots: 10_000, collateralUsd: 2500 });
  const part = C.quote(SOL(), { side: 'long', usd: 10_000, leverage: 4, days: 7 }, { minFill: 0.9 }); assert.equal(part.order.minLots, 9000);
});

test('quote: a short mirrors a long, and earns the funding the long pays', () => {
  // At 4x a short's liquidation price is 22.5% up, a long's 23.2% down, and in the log terms a price walks in the short is the closer one: 5.5% against 1.3%.
  const four = C.quote(SOL(), { side: 'short', usd: 10_000, leverage: 4, days: 7 }); assert.deepEqual(four.reasons.map(r => r.code), ['liq']); near(four.liq.price, (99.965 + (2500 - 10_000 * 3.5 * 0.99965 / 1e4) / 100) / 1.02, 1e-9); assert.ok(four.liq.touchProb > 0.05 && four.liq.touchProb < 0.06);
  const q = C.quote(SOL(), { side: 'short', usd: 10_000, leverage: 3, days: 7 }); assert.deepEqual(q.reasons, []); assert.equal(q.ok, true); near(q.entry.avg, 99.965, 1e-12); near(q.carry.perDayUsd, 3, 1e-9);
  const fee = 10_000 * 3.5 * 0.99965 / 1e4; const liq = (99.965 + (10_000 / 3 - fee) / 100) / 1.02; near(q.liq.price, liq, 1e-9); near(q.liqAfter.price, liq, 1e-12, 'what a position earns is not counted as safety');
  near(q.breakEven.bps, 14 - 21, 1e-9, 'a week of funding more than pays for the way in and out'); near(q.breakEven.price, 100 * (1 + 7 / 1e4), 1e-9, 'it can lose 7 bps of price and still come out even');
  assert.equal(q.order.taker, 'sell'); near(q.order.limitPrice, 100 * (1 - 11.5 / 1e4), 1e-9); assert.equal(q.order.limitTicks, 9989, 'a sell limit of 99.885 is cut UP to 99.89');
});

test('the guard says no, and says why', () => {
  const codes = (m, ask, lim) => C.quote(m, { side: 'long', usd: 10_000, leverage: 4, days: 7, ...ask }, lim).reasons.map(r => r.code);
  // 5x for a week: the liquidation price is about 4.9 days of normal movement away, a 6% chance. The default limit is 5%.
  const five = C.quote(SOL(), { side: 'long', usd: 10_000, leverage: 5, days: 7 }); assert.deepEqual(five.reasons.map(r => r.code), ['liq']); assert.equal(five.ok, false); assert.equal(five.order, undefined);
  const after = (100.035 - (2000 - 3.501225 - 21) / 100) / 0.98; near(five.reasons[0].prob, C.touchProb(Math.log(100 / after), 0.04, 7), 1e-15); assert.ok(five.reasons[0].prob > 0.05 && five.reasons[0].prob < 0.07); assert.match(five.reasons[0].text, /days of normal movement away, about a 5\.\d% chance of being touched within 7 days\. Your limit is 5\.0%\./);
  assert.deepEqual(codes(SOL(), { leverage: 5, days: 1 }), [], 'the same position for a day is inside the limit'); assert.deepEqual(codes(SOL(), { leverage: 5 }, { maxTouchProb: 0.1 }), [], 'and so is a week for someone who accepts 10%');
  // A limit of 6 bps leaves 2.5 of price: 100.025. Only the 50 units at 100.02 are inside it.
  const tight = C.quote(SOL(), { side: 'long', usd: 10_000, leverage: 4, days: 7 }, { maxEntryBps: 6 }); assert.deepEqual(tight.reasons.map(r => r.code), ['entry']); near(tight.reasons[0].fitsUsd, 5000, 1e-9); near(tight.reasons[0].costBps, 3.5 + 3.5 * 1.00035, 1e-9); assert.match(tight.reasons[0].text, /^\$5,000 of this \$10,000 fills inside your limit of 6\.00 bps \(3\.50 fee, 2\.50 of price\)\. All of it would cost 7\.00 bps\.$/);
  assert.match(C.quote(SOL(), { side: 'long', usd: 10_000, leverage: 4 }, { maxEntryBps: 3 }).reasons[0].text, /fee alone is 3\.50 bps/);
  const deep = C.quote(SOL(), { side: 'long', usd: 80_000, leverage: 4, days: 1 }, { maxEntryBps: 100 }); assert.deepEqual(deep.reasons.map(r => r.code), ['entry']); assert.match(deep.reasons[0].text, /The book does not hold the whole size at any price\./); assert.equal(deep.reasons[0].costBps, null);
  assert.deepEqual(codes(SOL(), { leverage: 30, days: 1 }, { maxTouchProb: 1 }), ['leverage']); assert.equal(C.quote(SOL(), { side: 'long', usd: 10_000, leverage: 30, days: 1 }, { maxTouchProb: 1 }).reasons[0].max, 25);
  assert.deepEqual(codes({ ...SOL(), status: 'paused' }), ['status']); assert.deepEqual(codes({ ...SOL(), afterHours: true }), ['hours']); assert.deepEqual(codes({ ...SOL(), afterHours: true }, {}, { afterHours: true }), []);
  assert.deepEqual(codes({ ...SOL(), age: { book: 60, stats: 2 } }), ['stale']); assert.deepEqual(codes({ ...SOL(), age: { book: 1, stats: 600 } }), ['stale']);
  assert.deepEqual(codes({ ...SOL(), takerBps: null }), ['fee'], 'a fee that could not be read is not assumed to be zero'); assert.deepEqual(codes({ ...SOL(), maintBps: null }), ['margin']); assert.deepEqual(codes({ ...SOL(), tiers: [] }), ['margin']);
  assert.deepEqual(codes({ ...SOL(), sigmaDay: null }), ['sigma'], 'no measured movement, no chance to quote'); assert.deepEqual(codes({ ...SOL(), sigmaDay: null }, {}, { maxTouchProb: 1 }), [], 'unless the trader waived the check');
  assert.deepEqual(codes(SOL(), { usd: 5 }), ['size']); assert.deepEqual(codes(SOL(), { leverage: 0 }), ['leverage']); assert.deepEqual(codes({ ...SOL(), book: { asks: [], bids: [[99.98, 50]] } }), ['book']); assert.deepEqual(codes({ ...SOL(), lotDecimals: 0, mark: 100_000, book: { asks: [[100_010, 5]], bids: [[99_990, 5]] } }), ['book'], '$10,000 is under one whole lot of a $100,000 unit');
  assert.deepEqual(codes({ ...SOL(), oiBase: 99_950, oiCapBase: 100_000 }), ['cap']); assert.deepEqual(codes({ ...SOL(), tickSize: null }), ['book'], 'no tick size, no limit to write into the order');
  assert.deepEqual(C.quote(null, { usd: 100 }).reasons.map(r => r.code), ['unknown']);
  const many = C.quote({ ...SOL(), status: 'postOnly', age: { book: 99, stats: 2 } }, { side: 'long', usd: 10_000, leverage: 30, days: 7 }, { maxEntryBps: 6 }); assert.deepEqual(many.reasons.map(r => r.code), ['status', 'stale', 'entry', 'leverage', 'liq'], 'every reason at once, never only the first');
  assert.ok(many.reasons.every(r => r.text && !r.text.includes(String.fromCharCode(0x2014))), 'and not one of them carries an em dash');
});

const JUP = () => ({ venue: 'jupiter', symbol: 'SOL', kind: 'pool', status: 'active', mark: 100, index: 100, sigmaDay: 0.04, openBps: 6, closeBps: 6, impactScalarUsd: 1.25e9, wholeBps: true, borrowPerHour: { long: 0.00001, short: 0.000008 }, maxLeverage: 100, maintRatio: 0.002, availableUsd: { long: 5_000_000, short: 3_000_000 }, age: { stats: 3 } });

test('quote on a pool venue, and the two venues side by side', () => {
  const j = C.quote(JUP(), { side: 'long', usd: 10_000, leverage: 4, days: 7 }); assert.deepEqual(j.reasons, []); assert.equal(j.ok, true); assert.equal(j.order, undefined, 'a pool takes a request, not a limit order');
  near(j.entry.totalBps, 7, 1e-12, '6 of fee and 0.08 of impact, rounded up to a whole bp'); near(j.entry.totalUsd, 7, 1e-9); near(j.exit.totalUsd, 7, 1e-9); near(j.carry.perDayBps, -2.4, 1e-12); near(j.carry.overDaysUsd, -16.8, 1e-9);
  near(j.liq.price, 100 * (1 - (0.25 - 0.002 - 0.0007)), 1e-9); near(j.liqAfter.price, 100 * (1 - ((2500 - 16.8) / 10_000 - 0.002 - 0.0007)), 1e-9); near(j.breakEven.bps, 7 + 7 + 16.8, 1e-9);
  const s = C.quote(JUP(), { side: 'short', usd: 10_000, leverage: 4, days: 7 }); near(s.carry.perDayBps, -0.000008 * 24 * 1e4, 1e-12, 'a short borrows too, at its own rate'); near(s.liq.price, 100 * (1 + (0.25 - 0.0027)), 1e-9);
  assert.deepEqual(C.quote(JUP(), { side: 'long', usd: 10_000, leverage: 4, days: 7 }, { maxEntryBps: 6 }).reasons.map(r => r.code), ['entry']); assert.deepEqual(C.quote(JUP(), { side: 'short', usd: 4_000_000, leverage: 2, days: 1 }, { maxEntryBps: 100 }).reasons.map(r => r.code), ['cap']);
  assert.deepEqual(C.quote(JUP(), { side: 'long', usd: 10_000, leverage: 150, days: 1 }, { maxTouchProb: 1 }).reasons.map(r => r.code), ['leverage']); assert.deepEqual(C.quote({ ...JUP(), mark: null }, { side: 'long', usd: 10_000, leverage: 4 }).reasons.map(r => r.code), ['book']);
  // Side by side for a week: Phoenix 7.001225 in + 6.998775 out + 21 of funding = $35.00; Jupiter 7 + 7 + 16.80 of borrow = $30.80.
  const p = C.quote(SOL(), { side: 'long', usd: 10_000, leverage: 4, days: 7 }); const cmp = C.compare([p, j], 7); assert.equal(cmp.best, 'jupiter'); near(cmp.rows[0].costUsd, 30.8, 1e-9); near(cmp.rows[1].costUsd, 35, 1e-9); near(cmp.saveUsd, 4.2, 1e-9); near(cmp.rows[1].costBps, 35, 1e-9);
  // For a short the funding flows the other way and Phoenix pays to hold: 14 of costs − 21 received = −$7 against Jupiter's 14 + 13.44.
  const ps = C.quote(SOL(), { side: 'short', usd: 10_000, leverage: 4, days: 7 }); const cs = C.compare([s, ps], 7); assert.equal(cs.best, 'phoenix'); near(cs.rows[0].costUsd, -7, 1e-9); near(cs.rows[1].costUsd, 14 + 0.000008 * 24 * 7 * 10_000, 1e-9);
  assert.equal(C.compare([p], 7).saveUsd, null); assert.deepEqual(C.compare([{ venue: 'x' }], 7).rows, []);
});

test('the carry trade: how the pot is cut, when the legs go on and come off, and a week replayed by hand', () => {
  const s = C.carrySplit(3000, 2); near(s.spotUsd, 2000); near(s.shortUsd, 2000); near(s.collateralUsd, 1000); near(s.yieldShare, 2 / 3, 1e-12); near(C.carrySplit(3000, 1).spotUsd, 1500); assert.equal(C.carrySplit(0, 2), null);
  const d = (o, cfg) => C.carryDecide(o, cfg); assert.equal(d({ avgPerHour: null }).action, 'wait'); assert.equal(d({ open: true, avgPerHour: null }).action, 'hold');
  assert.equal(d({ avgPerHour: 0.0000125 }).action, 'open', '3 bps a day is over the bar of 1'); near(d({ avgPerHour: 0.0000125 }).fundingBpsDay, 3, 1e-12); assert.equal(d({ avgPerHour: 0.000002 }).code, 'low', '0.48 bps a day is under it'); assert.equal(d({ avgPerHour: -0.00001 }).code, 'against');
  assert.equal(d({ open: true, avgPerHour: 0.000002 }).action, 'hold', 'once on, the legs stay while the short is paid at all'); assert.equal(d({ open: true, avgPerHour: 0 }).action, 'unwind'); assert.equal(d({ open: true, avgPerHour: -0.00001 }).code, 'turned');
  assert.equal(d({ open: true, avgPerHour: 0.00001, moved: 0.12 }).action, 'rebalance'); assert.equal(d({ open: true, avgPerHour: 0.00001, moved: -0.1 }).action, 'rebalance'); assert.equal(d({ open: true, avgPerHour: 0.00001, moved: 0.09 }).action, 'hold'); assert.equal(d({ open: true, avgPerHour: -0.00001, moved: 0.5 }).action, 'unwind', 'a turn comes before a re-cut');
  assert.match(d({ avgPerHour: 0.0000125 }).text, /paid the short 3\.00 bps a day on average over the last 24 hours: over the bar of 1\.00\. The legs go on\./);
  // A pot of $3,000 at 2x on a still price: $2,000 held, $2,000 short. 48 hours at +0.00125% an hour, then 24 at −0.002%.
  // The first 12 hours have no average yet. From hour 12 the legs are on: 36 hours × $2,000 × 0.0000125 = $0.90.
  // Then funding turns; the 24 hour average is (24 − n) × 0.0000125 − n × 0.00002 and reaches zero or less at n = 10: hours 48..57 are held
  // and pay 10 × $2,000 × 0.00002 = $0.40, and at hour 58 the legs come off. Costs: 10 bps on $2,000 in, 10 bps on $2,000 out: $4.00.
  const t0 = 1_800_000_000; const pts = []; for (let i = 0; i < 72; i += 1) pts.push({ t: t0 + i * 3600, perHour: i < 48 ? 0.0000125 : -0.00002 });
  const r = C.carryReplay(pts, [], { potUsd: 3000, leverage: 2, costs: { perpBps: 6, spotBps: 4 } }); assert.deepEqual([r.hours, r.opens, r.unwinds, r.rebalances, r.hoursIn, r.open], [72, 1, 1, 0, 46, false]);
  near(r.fundingUsd, 36 * 2000 * 0.0000125 - 10 * 2000 * 0.00002, 1e-9); near(r.costsUsd, 4, 1e-9); near(r.netUsd, 0.9 - 0.4 - 4, 1e-9); assert.deepEqual(r.events.map(e => [e.type, (e.t - t0) / 3600]), [['open', 12], ['unwind', 58]]); assert.equal(r.now.action, 'wait'); assert.equal(r.now.code, 'against'); assert.equal(r.liquidated, false); near(r.worstRoom, 0.5 - 0.02, 1e-12, 'on a still price the short keeps half its size as collateral, less the maintenance');
  // The same funding for a week with the price rising 1% an hour for 12 hours (12.7% in all) after the legs go on: one re-cut when it has moved 10%.
  const up = pts.slice(0, 48).map((p, i) => ({ t: p.t, close: 100 * 1.01 ** Math.max(0, Math.min(12, i - 12)) })); const m = C.carryReplay(pts.slice(0, 48), up, { potUsd: 3000, leverage: 2, costs: { perpBps: 6, spotBps: 4 } });
  assert.deepEqual([m.opens, m.rebalances, m.unwinds, m.open], [1, 1, 0, true]); const at = m.events[1]; assert.equal(at.type, 'rebalance'); assert.equal((at.t - t0) / 3600, 22, '1.01^10 is the first move of 10%'); near(at.costUsd, 2000 * (1.01 ** 10 - 1) * 10 / 1e4, 1e-9, 'only what moved is paid for');
  // Just before the re-cut the short had lost 20 units × (100 × 1.01^9 − 100) of its $1,000: the closest it came to its maintenance.
  const before = 100 * 1.01 ** 9; near(m.worstRoom, (1000 - 20 * (before - 100)) / (20 * before) - 0.02, 1e-9); assert.ok(m.worstRoom > 0.35); assert.equal(m.now.action, 'hold');
  assert.equal(C.carryReplay([], [], { potUsd: 100 }), null); assert.equal(C.carryReplay(pts, [], { potUsd: 0 }), null); assert.equal(C.carryReplay(pts.slice(0, 6), [], { potUsd: 100 }).now.code, 'history');
});
