// ⚖️ Parity's arithmetic, pinned. Every expected number here was worked by hand or by a second, independent computation written in
// the test itself (a constant-product pool simulated swap by swap, Token-2022's own account layout), never by calling the function
// under test twice. The NVDAx figures are the ones Jupiter's stocks directory published on 1 December 2026 at 23:20 UTC: its raw price,
// its multiplier and its own per-share price, which the desk's formula has to reproduce to the last digit.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as C from '../solana/parity-core.mjs';
import { decodeScaledUi, toRawAmount, multiplierFor, refsFor, sessionsOf, directoryAsset, SOURCES } from '../solana/parity.mjs';

const near = (a, b, tol = 1e-9, msg = '') => assert.ok(Math.abs(a - b) <= tol, `${msg} expected ${b}, got ${a}`);
const ts = iso => Math.floor(Date.parse(iso) / 1000);
const NVDA = { raw: 156.29147859090816, share: 156.02604757788444, stock: 156.194, multiplier: 1.001701196801074, newMultiplier: 1.0028200945446666, effectiveAt: ts('2026-12-02T01:30:00Z') };

test('the multiplier in force follows Solana\'s rule, and a scheduled change is announced', () => {
  const cfg = { multiplier: NVDA.multiplier, newMultiplier: NVDA.newMultiplier, newMultiplierEffectiveAt: NVDA.effectiveAt };
  const before = C.multiplierAt(cfg, ts('2026-12-01T23:20:24Z'));
  assert.equal(before.value, NVDA.multiplier); assert.equal(before.known, true);
  assert.equal(before.pending.value, NVDA.newMultiplier); assert.equal(before.pending.inS, 7776);
  near(before.pending.changeBps, 11.17, 0.005, 'a reinvested dividend of 11.17 bps'); // 1.0028200945446666 / 1.001701196801074 = 1.001117
  const at = C.multiplierAt(cfg, NVDA.effectiveAt); assert.equal(at.value, NVDA.newMultiplier); assert.equal(at.pending, null);
  const after = C.multiplierAt(cfg, NVDA.effectiveAt + 86_400); assert.equal(after.value, NVDA.newMultiplier);
  // a mint that says it carries no multiplier is a known 1; nothing at all is an assumed 1
  assert.deepEqual(C.multiplierAt({ none: true }, 0), { value: 1, known: true, pending: null });
  assert.deepEqual(C.multiplierAt(null, 0), { value: 1, known: false, pending: null });
  assert.equal(C.multiplierAt({ multiplier: 0 }, 0).known, false);
  // the initial state of the extension: the new multiplier equals the old one, effective at 0
  assert.equal(C.multiplierAt({ multiplier: 1.5, newMultiplier: 1.5, newMultiplierEffectiveAt: 0 }, 100).pending, null);
});

test('raw price over the multiplier is the share price: Jupiter\'s own two published prices agree to the last digit', () => {
  assert.equal(C.sharePrice(NVDA.raw, NVDA.multiplier), NVDA.share);
  near(C.premiumBps(NVDA.share, NVDA.stock), -10.7528, 0.0001, 'NVDAx against NVDA'); // 156.02604757788444 / 156.194 − 1 = −0.00107528
  assert.equal(C.premiumBps(null, 100), null); assert.equal(C.premiumBps(100, 0), null); assert.equal(C.sharePrice(100, 0), null);
  near(C.premiumBps(101, 100), 100, 1e-9); near(C.premiumBps(99.5, 100), -50, 1e-9);
});

test('a split is the case that makes the multiplier matter: ten shares a token', () => {
  // a 10-for-1 split: one raw token is ten shares. Raw $1,502.00, share $150.00: +13.33 bps. Read without the multiplier: +901%.
  const share = C.sharePrice(1502, 10); assert.equal(share, 150.2); near(C.premiumBps(share, 150), 13.3333, 0.0001);
  near(C.premiumBps(1502, 150), 90_133.33, 0.01, 'the same token read without its multiplier');
});

test('a fill is measured the same way: dollars paid, raw tokens received, the multiplier, the share', () => {
  // $1,000 buys 6.4 raw tokens of a ×1.001701196801074 stock at $156.194 a share: 1000 / 6.4 / 1.001701196801074 / 156.194 − 1
  near(C.fillPremiumBps({ paidUsd: 1000, tokens: 6.4, multiplier: NVDA.multiplier, referenceUsd: NVDA.stock }), (1000 / 6.4 / NVDA.multiplier / NVDA.stock - 1) * 1e4, 1e-9);
  near(C.fillPremiumBps({ paidUsd: 1000, tokens: 6.4, multiplier: NVDA.multiplier, referenceUsd: NVDA.stock }), -13.4039, 0.0001); // 156.25 / 1.001701196801074 / 156.194 − 1
  assert.equal(C.fillPremiumBps({ paidUsd: 1000, tokens: 0, multiplier: 1, referenceUsd: 100 }), null);
});

test('which price Coingecko reports is measured, not assumed', () => {
  const mk = (basis, noise) => [1.0017, 1.0031, 0.9992, 1.0105, 1.0008, 1.0044, 1.0023].map((m, i) => { const raw = 100 + i * 37; const cg = (basis === 'raw' ? raw : raw / m) * (1 + noise[i % noise.length]); return { cg, raw, multiplier: m }; });
  const noise = [0.0002, -0.0003, 0.0001, -0.0001, 0.0004, -0.0002];
  const raw = C.calibrateBasis(mk('raw', noise)); assert.equal(raw.basis, 'raw'); assert.equal(raw.measured, true); assert.equal(raw.evidence, 7); assert.ok(Math.abs(raw.medianZ) < 0.35, `z near 0, got ${raw.medianZ}`);
  const scaled = C.calibrateBasis(mk('scaled', noise)); assert.equal(scaled.basis, 'scaled'); assert.equal(scaled.measured, true); assert.ok(Math.abs(scaled.medianZ + 1) < 0.35, `z near −1, got ${scaled.medianZ}`);
  // too little to tell: raw is assumed and the answer says so
  const few = C.calibrateBasis([{ cg: 100, raw: 100.1, multiplier: 1.0017 }]); assert.equal(few.basis, 'raw'); assert.equal(few.measured, false);
  const none = C.calibrateBasis([{ cg: 100, raw: 100, multiplier: 1 }, { cg: 5, raw: 5, multiplier: 1.00001 }]); assert.equal(none.measured, false); assert.equal(none.evidence, 0);
  // one token with a large multiplier settles it alone
  assert.deepEqual([C.calibrateBasis([{ cg: 150.1, raw: 1500, multiplier: 10 }]).basis, C.calibrateBasis([{ cg: 150.1, raw: 1500, multiplier: 10 }]).measured], ['scaled', true]);
  assert.deepEqual([C.calibrateBasis([{ cg: 1501, raw: 1500, multiplier: 10 }]).basis, C.calibrateBasis([{ cg: 1501, raw: 1500, multiplier: 10 }]).measured], ['raw', true]);
  // and the conversion back to a raw price
  assert.equal(C.asRawPrice(150, 10, 'scaled'), 1500); assert.equal(C.asRawPrice(1500, 10, 'raw'), 1500); assert.equal(C.asRawPrice(null, 10, 'raw'), null);
});

test('the New York sessions, in winter and in summer time, on a weekend, a holiday and an early close', () => {
  const s = iso => C.nySession(ts(iso));
  assert.equal(s('2026-12-01T20:00:00Z').id, 'regular'); // Tue 15:00 EST
  assert.equal(s('2026-12-01T14:29:00Z').id, 'pre'); assert.equal(s('2026-12-01T14:30:00Z').id, 'regular'); // 09:29 / 09:30
  assert.equal(s('2026-12-01T20:59:00Z').id, 'regular'); assert.equal(s('2026-12-01T21:00:00Z').id, 'post'); // 15:59 / 16:00
  assert.equal(s('2026-12-01T23:20:24Z').id, 'post'); // 18:20, when the directory figures above were read
  assert.equal(s('2026-12-02T01:00:00Z').id, 'overnight'); assert.equal(s('2026-12-02T08:59:00Z').id, 'overnight'); assert.equal(s('2026-12-02T09:00:00Z').id, 'pre'); // 20:00 / 03:59 / 04:00
  assert.equal(s('2026-07-01T14:00:00Z').id, 'regular'); assert.equal(s('2026-07-01T13:29:00Z').id, 'pre'); assert.equal(s('2026-07-01T20:00:00Z').id, 'post'); // EDT: 10:00, 09:29, 16:00
  // the weekend: Friday 20:00 to Sunday 20:00
  assert.equal(s('2026-12-05T00:59:00Z').id, 'post'); assert.equal(s('2026-12-05T01:00:00Z').id, 'closed'); // Fri 19:59 / 20:00
  const sat = s('2026-12-05T17:00:00Z'); assert.equal(sat.id, 'closed'); assert.equal(sat.trading, false); assert.equal(sat.holiday, false);
  assert.equal(sat.lastCloseAt, ts('2026-12-04T21:00:00Z')); assert.equal(sat.nextOpenAt, ts('2026-12-07T14:30:00Z')); assert.equal(sat.sinceCloseS, 72_000);
  assert.equal(s('2026-12-07T00:59:00Z').id, 'closed'); assert.equal(s('2026-12-07T01:00:00Z').id, 'overnight'); // Sun 19:59 / 20:00
  // Christmas Day 2026 is a Friday: closed, the next open is Monday
  const xmas = s('2026-12-25T16:00:00Z'); assert.equal(xmas.id, 'closed'); assert.equal(xmas.holiday, true); assert.equal(xmas.nextOpenAt, ts('2026-12-28T14:30:00Z')); assert.equal(xmas.lastCloseAt, ts('2026-12-24T18:00:00Z'));
  // 24 December closes at 13:00: regular to 12:59, after hours to 17:00, closed after
  assert.equal(s('2026-12-24T17:59:00Z').id, 'regular'); assert.equal(s('2026-12-24T18:00:00Z').id, 'post'); assert.equal(s('2026-12-24T21:59:00Z').id, 'post'); assert.equal(s('2026-12-24T22:00:00Z').id, 'closed');
  assert.equal(s('2026-12-24T17:00:00Z').early, true);
  // an operator's own calendar replaces the built-in one
  assert.equal(C.nySession(ts('2026-12-01T20:00:00Z'), { closed: ['2026-12-01'], early: [] }).id, 'closed');
  assert.equal(C.nySession(ts('2026-12-01T13:00:00Z')).untilOpenS, 5400);
});

test('one price out of several pools: weighted by depth, dust and dead pools left out', () => {
  const now = 1_796_155_200; const pools = [
    { address: 'A', dex: 'raydium-clmm', priceUsd: 100.00, tokenLiquidityUsd: 600_000, lastTradeAt: now - 30 },
    { address: 'B', dex: 'orca', priceUsd: 100.40, tokenLiquidityUsd: 300_000, lastTradeAt: now - 90 },
    { address: 'C', dex: 'meteora', priceUsd: 99.80, reserveUsd: 200_000, lastTradeAt: now - 600 }, // no composition: half its reserve
    { address: 'D', dex: 'x', priceUsd: 140, tokenLiquidityUsd: 400, lastTradeAt: now - 10 }, // dust
    { address: 'E', dex: 'x', priceUsd: 80, tokenLiquidityUsd: 500_000, lastTradeAt: now - 3 * 86_400 }, // nobody trades it
  ];
  const c = C.poolConsensus(pools, { nowS: now }); assert.equal(c.pools, 3); assert.equal(c.weightUsd, 1_000_000);
  near(c.priceUsd, (100 * 600_000 + 100.4 * 300_000 + 99.8 * 100_000) / 1_000_000, 1e-9); near(c.priceUsd, 100.1, 1e-9);
  near(c.spreadBps, 59.9, 0.05, '(100.40 − 99.80) / 100.10'); assert.equal(c.used.find(p => p.address === 'B').offBps, 30);
  assert.equal(C.poolConsensus([], { nowS: now }).priceUsd, null);
  // a pool under 2% of the depth does not set the spread
  const far = C.poolConsensus([{ address: 'A', priceUsd: 100, tokenLiquidityUsd: 990_000 }, { address: 'Z', priceUsd: 130, tokenLiquidityUsd: 10_000 }], { nowS: now }); assert.equal(far.spreadBps, 0); assert.equal(far.pools, 2);
});

test('a dead pool is told by the time of its last trade, or by its empty trade counts when no endpoint sent that time', () => {
  const now = 1_796_155_200; const live = { address: 'A', priceUsd: 100, tokenLiquidityUsd: 500_000, otherLiquidityUsd: 500_000 };
  // only the token endpoints send last_trade_timestamp; a pool read from the pool endpoints carries its counts alone
  assert.equal(C.poolIdle({ lastTradeAt: now - 60 }, now), false); assert.equal(C.poolIdle({ lastTradeAt: now - 90_000 }, now), true);
  assert.equal(C.poolIdle({ lastTradeAt: null, idle24h: true }, now), true); assert.equal(C.poolIdle({ lastTradeAt: null, idle24h: false }, now), false);
  assert.equal(C.poolIdle({ lastTradeAt: now - 60, idle24h: true }, now), false, 'the time wins over the counts when both are there'); assert.equal(C.poolIdle({}, now), false, 'a pool that says neither is not called dead'); assert.equal(C.poolIdle(null, now), false);
  const dead = { address: 'B', priceUsd: 80, tokenLiquidityUsd: 400_000, otherLiquidityUsd: 400_000, lastTradeAt: null, idle24h: true };
  const d = C.depthOf([live, dead], { nowS: now }); assert.deepEqual([d.pools, d.buySideUsd, d.sellSideUsd], [1, 500_000, 500_000], 'its depth is nobody\'s to trade against');
  const c = C.poolConsensus([live, dead], { nowS: now }); assert.deepEqual([c.pools, c.priceUsd, c.spreadBps], [1, 100, 0], 'and its old price does not pull the token\'s or open a spread');
  assert.equal(C.depthOf([dead], { nowS: now }).pools, 0); assert.equal(C.depthOf([{ ...dead, idle24h: false }], { nowS: now }).pools, 1);
});

test('a pool counts only against a token a buyer pays with: a pool against anything else holds no depth and sets no price', () => {
  const now = 1_796_155_200; const usdc = { address: 'A', priceUsd: 100, tokenLiquidityUsd: 300_000, otherLiquidityUsd: 300_000, lastTradeAt: now - 30 };
  // deeper than the real pool, 4% off it, against a token the desk does not count as money (the desk marks it `unpaid`)
  const odd = { address: 'J', priceUsd: 104, tokenLiquidityUsd: 900_000, otherLiquidityUsd: 900_000, lastTradeAt: now - 30, unpaid: true };
  assert.deepEqual([C.poolOut(usdc, now), C.poolOut(odd, now), C.poolOut({ ...usdc, lastTradeAt: now - 90_000 }, now), C.poolOut({ ...odd, lastTradeAt: now - 90_000 }, now)], ['', 'quote', 'idle', 'quote']);
  const d = C.depthOf([odd, usdc], { nowS: now }); assert.deepEqual([d.pools, d.buySideUsd, d.sellSideUsd], [1, 300_000, 300_000], 'its "depth" is worth whatever the other token\'s price says: not counted');
  const c = C.poolConsensus([odd, usdc], { nowS: now }); assert.deepEqual([c.pools, c.priceUsd, c.spreadBps], [1, 100, 0], 'and a price nobody arbitrages does not open a spread: one cheap pool cannot shut a token');
  assert.equal(C.depthOf([odd], { nowS: now }).pools, 0);
});

test('depth and size: the formulas against a constant-product pool simulated in the test', () => {
  // one pool: 10,000 tokens against $1,000,000 (mid $100). Buy with $5,000 and sell 100 tokens, by the pool's own rule x·y = k.
  const X = 10_000, Y = 1_000_000, mid = Y / X; const depth = C.depthOf([{ priceUsd: mid, tokenBalance: X, tokenLiquidityUsd: X * mid, otherLiquidityUsd: Y }]);
  assert.deepEqual([depth.buySideUsd, depth.sellSideUsd, depth.tokenBalance, depth.pools, depth.exact], [1_000_000, 1_000_000, 10_000, 1, true]);
  const pay = 5000; const out = X - (X * Y) / (Y + pay); const avgBuy = pay / out; near(C.buyImpactBps(pay, depth), (avgBuy / mid - 1) * 1e4, 1e-6, 'buy impact'); near(C.buyImpactBps(pay, depth), 50, 1e-9);
  const sold = 100; const got = Y - (X * Y) / (X + sold); const avgSell = got / sold; near(C.sellImpactBps(sold * mid, depth), (1 - avgSell / mid) * 1e4, 1e-6, 'sell impact'); near(C.sellImpactBps(10_000, depth), 99.0099, 0.0001);
  // the largest size inside a budget, and back again
  assert.equal(C.maxBuyUsd(50, depth), 5000); near(C.buyImpactBps(C.maxBuyUsd(25, depth), depth), 25, 1e-9);
  near(C.maxSellUsd(100, depth), 10_101.0101, 0.0001); near(C.sellImpactBps(C.maxSellUsd(100, depth), depth), 100, 1e-9);
  assert.equal(C.maxBuyUsd(50, { buySideUsd: 0 }), 0); assert.equal(C.buyImpactBps(100, { buySideUsd: 0 }), null); assert.equal(C.buyImpactBps(0, depth), 0);
  // two pools at the same price behave as one pool with the reserves summed: split the order by depth and compare
  const two = C.depthOf([{ priceUsd: 100, tokenLiquidityUsd: 600_000, otherLiquidityUsd: 600_000, feePct: 0.25 }, { priceUsd: 100, tokenLiquidityUsd: 400_000, otherLiquidityUsd: 400_000, feePct: 0.05 }]);
  const split = [0.6, 0.4].map((w, i) => { const y = [600_000, 400_000][i], x = y / 100, p = pay * w; return { paid: p, out: x - (x * y) / (y + p) }; }); const avg2 = split.reduce((a, s) => a + s.paid, 0) / split.reduce((a, s) => a + s.out, 0);
  near(C.buyImpactBps(pay, two), (avg2 / 100 - 1) * 1e4, 1e-6, 'two pools, split by depth'); assert.equal(two.feeBps, 17); // (0.25 × 1.2M + 0.05 × 0.8M) / 2M = 0.17% = 17 bps
  // a pool without its composition is counted as half its reserve a side, and the answer says it is not exact
  const rough = C.depthOf([{ priceUsd: 50, reserveUsd: 80_000 }]); assert.deepEqual([rough.buySideUsd, rough.sellSideUsd, rough.exact], [40_000, 40_000, false]);
  // premium and impact compound
  near(C.effectivePremiumBps(-10, 50), ((1 - 0.001) * (1 + 0.005) - 1) * 1e4, 1e-9); near(C.effectivePremiumBps(-10, 50), 39.95, 1e-9);
  assert.deepEqual(C.sizeLadder(depth, [10, 50])[1], { budgetBps: 50, buyUsd: 5000, sellUsd: 5025.13 });
});

test('a buy draws on the token a pool holds, a sale on what stands against it: the side matters when the two differ', () => {
  // a concentrated pool after a run of buying: almost no token left to buy, plenty of USDC standing as bids
  const drained = { priceUsd: 100, tokenBalance: 20, tokenLiquidityUsd: 2000, otherLiquidityUsd: 998_000 }; const d = C.depthOf([drained]);
  assert.deepEqual([d.buySideUsd, d.sellSideUsd, d.tokenBalance], [2000, 998_000, 20], 'what can be bought is the 20 tokens it holds; what a seller is paid from is its USDC');
  assert.equal(C.buyImpactBps(1000, d), 5000, 'half of all the token in the pool does not fill at 10 bps: sized on the bids it would have read 1000 / 998,000'); assert.equal(C.maxBuyUsd(50, d), 10);
  assert.ok(Math.abs(C.sellImpactBps(1000, d) - 1000 / 999_000 * 1e4) < 1e-9, 'a sale of the same size barely moves it'); assert.ok(C.maxSellUsd(50, d) > 5000);
  // the mirror image: token piled up to be sold, nothing left to pay a seller with
  const full = C.depthOf([{ priceUsd: 100, tokenLiquidityUsd: 998_000, otherLiquidityUsd: 2000 }]); assert.equal(C.buyImpactBps(1000, full).toFixed(2), '10.02'); assert.ok(C.sellImpactBps(1000, full) > 3000);
  // where the two sides are worth the same (a constant-product pool) the choice changes nothing, and both formulas are exact (the test above)
  const even = C.depthOf([{ priceUsd: 100, tokenLiquidityUsd: 500_000, otherLiquidityUsd: 500_000 }]); assert.equal(even.buySideUsd, even.sellSideUsd);
  // the gate's floor is on the side a buy draws on
  const now = 1_796_155_200; const r = row({ token: { priceUsd: NVDA.raw, lastTradeAt: now - 20, pools: [{ address: 'P', priceUsd: NVDA.raw, tokenLiquidityUsd: 6000, otherLiquidityUsd: 900_000, lastTradeAt: now - 20 }] } });
  assert.deepEqual(r.flags.map(f => f.code), ['thin']); assert.match(r.flags[0].text, /hold \$6,000 of the token to be bought/); assert.ok(C.gate(r, { sizeUsd: 50, capBps: 500, session: C.nySession(now) }).reasons.some(x => x.code === 'thin'));
});

test('the reference: the first source that has a price leads, the second is the cross-check', () => {
  const now = 1_796_155_200; const r = C.pickReference([{ source: 'Pyth', usd: 156.20, at: now - 4, confUsd: 0.05 }, { source: 'Jupiter stocks directory', usd: 156.194, at: now - 40 }], now);
  assert.equal(r.source, 'Pyth'); assert.equal(r.ageS, 4); near(r.confBps, 3.2, 0.05); assert.equal(r.check.source, 'Jupiter stocks directory'); near(r.check.disagreeBps, -0.4, 0.05);
  assert.equal(C.pickReference([{ source: 'x', usd: 0 }], now), null); assert.equal(C.pickReference([], now), null);
  const sess = id => ({ id, regular: id === 'regular', trading: id !== 'closed' }); const asset = { underlying: 'NVDA', ref: { usd: 156.194, at: now - 40 } }; const pyth = new Map([['NVDA', { usd: 156.2, confUsd: 0.05, at: now - 4 }]]);
  assert.deepEqual(refsFor(asset, pyth, now, sess('regular')).map(x => x.source), [SOURCES.pyth, SOURCES.directory]);
  assert.deepEqual(refsFor(asset, pyth, now, sess('post')).map(x => x.source), [SOURCES.directory], 'after the close Pyth\'s last print is not a cross-check');
  assert.deepEqual(refsFor(asset, new Map([['NVDA', { usd: 156.2, at: now - 600 }]]), now, sess('regular')).map(x => x.source), [SOURCES.directory], 'a Pyth price ten minutes old does not lead');
  assert.deepEqual(refsFor({ underlying: 'NVDA', ref: null }, pyth, now, sess('closed')).map(x => x.source), [SOURCES.pyth], 'the fallback when the directory has no price');
});

const row = (over = {}) => {
  const now = 1_796_155_200; const session = C.nySession(now);
  return C.buildRow({ nowS: now, session, basis: 'raw', multiplier: { value: NVDA.multiplier, known: true, pending: null, source: 'Solana (mint account)' },
    asset: { mint: 'Xsc9qvGR1efVDFGLrVsmkzv3qi45LTBjeUKSPmx9qEh', symbol: 'NVDAx', name: 'NVIDIA xStock', issuer: 'xStocks', underlying: 'NVDA', decimals: 8 },
    refs: [{ source: 'Jupiter stocks directory', usd: NVDA.stock, at: now - 36 }],
    token: { mint: 'Xsc9qvGR1efVDFGLrVsmkzv3qi45LTBjeUKSPmx9qEh', symbol: 'NVDAx', priceUsd: NVDA.raw, reserveUsd: 1_500_000, volume24hUsd: 18_000_000, lastTradeAt: now - 20, at: now - 5, stale: false,
      pools: [{ address: 'P1', dex: 'raydium-clmm', priceUsd: NVDA.raw, tokenLiquidityUsd: 900_000, otherLiquidityUsd: 1_100_000, lastTradeAt: now - 20 }, { address: 'P2', dex: 'orca', priceUsd: NVDA.raw * 1.0004, tokenLiquidityUsd: 400_000, otherLiquidityUsd: 400_000, lastTradeAt: now - 200 }] }, ...over });
};

test('a row of the board: the numbers, and every reason to be careful in words', () => {
  const r = row(); assert.equal(r.symbol, 'NVDAx'); assert.equal(r.price.rawUsd, NVDA.raw); assert.equal(r.price.shareUsd, NVDA.share); assert.equal(r.premiumBps, -10.7528); assert.equal(r.level, 'ok'); assert.deepEqual(r.flags, []);
  // a buy draws on the token the pools hold (900,000 + 400,000 of it), a sale on what stands against it (1,100,000 + 400,000)
  assert.deepEqual([r.liquidity.buySideUsd, r.liquidity.sellSideUsd, r.liquidity.pools, r.liquidity.exact, r.liquidity.buy50Usd, r.liquidity.sell50Usd], [1_300_000, 1_500_000, 2, true, 6500, 7538]);
  assert.equal(r.reference.source, 'Jupiter stocks directory'); assert.equal(r.reference.ageS, 36); assert.equal(r.quietS, 20);
  const codes = x => x.flags.map(f => f.code); const now = 1_796_155_200;
  assert.deepEqual(codes(row({ refs: [] })), ['no-reference']); assert.equal(row({ refs: [] }).level, 'avoid'); assert.equal(row({ refs: [] }).premiumBps, null);
  assert.ok(codes(row({ refs: [{ source: 'd', usd: NVDA.stock, at: now - 600 }] })).includes('stale-reference'), 'ten minutes old in the regular session');
  assert.ok(codes(row({ session: C.nySession(now + 6 * 3600) })).includes('off-hours')); assert.ok(codes(row({ session: C.nySession(ts('2026-12-05T17:00:00Z')), nowS: ts('2026-12-05T17:00:00Z') })).includes('market-closed'));
  assert.ok(!codes(row({ session: C.nySession(ts('2026-12-05T17:00:00Z')), nowS: ts('2026-12-05T17:00:00Z'), refs: [{ source: 'd', usd: NVDA.stock, at: ts('2026-12-05T01:00:00Z') }] })).includes('stale-reference'), 'a closed market has no stale reference');
  assert.ok(codes(row({ multiplier: { value: 1, known: false, pending: null } })).includes('multiplier-unknown'));
  assert.ok(codes(row({ multiplier: { value: NVDA.multiplier, known: true, pending: { value: NVDA.newMultiplier, effectiveAt: now + 7776, inS: 7776, changeBps: 11.17 } } })).includes('multiplier-pending'));
  assert.ok(codes(row({ multiplier: { value: NVDA.multiplier, known: true, pending: null, mismatchBps: 11.2 } })).includes('multiplier-mismatch'));
  assert.ok(codes(row({ refs: [{ source: 'a', usd: NVDA.stock, at: now - 5 }, { source: 'b', usd: NVDA.stock * 1.008, at: now - 5 }] })).includes('reference-disagree'));
  const thin = row({ token: { priceUsd: NVDA.raw, lastTradeAt: now - 20, pools: [{ address: 'P', priceUsd: NVDA.raw, tokenLiquidityUsd: 9000, otherLiquidityUsd: 12_000, lastTradeAt: now - 20 }] } }); assert.deepEqual(codes(thin), ['thin']); assert.equal(thin.level, 'caution');
  assert.ok(codes(row({ token: { priceUsd: NVDA.raw, lastTradeAt: now - 20, pools: [{ address: 'P', priceUsd: NVDA.raw, tokenLiquidityUsd: 3000, otherLiquidityUsd: 3000, lastTradeAt: now - 20 }] } })).includes('too-thin'));
  assert.ok(codes(row({ token: { priceUsd: NVDA.raw, lastTradeAt: now - 20, pools: [] } })).includes('no-depth'));
  assert.ok(codes(row({ token: null })).includes('no-price'));
  // only the deepest pool is in the row so far: the depth is a floor, and the row says so in a note that does not change its level
  const one = { address: 'P', priceUsd: NVDA.raw, tokenLiquidityUsd: 9e5, otherLiquidityUsd: 9e5, lastTradeAt: now - 20 }; const part = row({ token: { priceUsd: NVDA.raw, lastTradeAt: now - 20, pools: [one], complete: false } });
  assert.deepEqual(codes(part), ['depth-partial']); assert.equal(part.flags[0].level, 'info'); assert.equal(part.level, 'ok'); assert.equal(part.liquidity.complete, false); assert.equal(C.gate(part, { sizeUsd: 1000, capBps: 25 }).ok, true, 'a note is not a no');
  assert.equal(row({ token: { priceUsd: NVDA.raw, lastTradeAt: now - 20, pools: [one], complete: true } }).liquidity.complete, true); assert.equal(r.liquidity.complete, true, 'a row that was not told otherwise is whole'); assert.equal(row({ token: null }).liquidity.complete, true);
  assert.ok(!codes(row({ token: { priceUsd: NVDA.raw, lastTradeAt: now - 20, pools: [], complete: false } })).includes('depth-partial'), 'with no pool at all the row says no-depth, not partial');
  // the pool Coingecko prices the token from is one the desk does not count: the headline price is not one to buy against, however deep the other pools are
  const odd = { ...one, address: 'J', unpaid: true }; const priced = row({ token: { priceUsd: NVDA.raw, lastTradeAt: now - 20, pools: [odd, one], lead: 'J' } });
  assert.deepEqual(codes(priced), ['price-pool']); assert.equal(priced.level, 'avoid'); assert.match(priced.flags[0].text, /does not stand against a token a buyer pays with/); assert.equal(priced.liquidity.pools, 1); assert.equal(C.gate(priced, { sizeUsd: 100, capBps: 2000 }).ok, false);
  const old = row({ token: { priceUsd: NVDA.raw, lastTradeAt: now - 20, pools: [{ ...one, address: 'Q', lastTradeAt: now - 2 * 86_400 }, one], lead: 'Q' } }); assert.deepEqual(codes(old), ['price-pool']); assert.match(old.flags[0].text, /nobody has traded that pool for a day/);
  assert.deepEqual(codes(row({ token: { priceUsd: NVDA.raw, lastTradeAt: now - 20, pools: [one, odd], lead: 'P' } })), [], 'an odd pool that is not the one the price comes from is simply not counted');
  // nothing counted yet and the census still to come: the row says which of the two it is
  const wait = row({ token: { priceUsd: NVDA.raw, lastTradeAt: now - 20, pools: [odd], lead: 'J', complete: false } }); assert.deepEqual(codes(wait), ['no-depth']); assert.match(wait.flags[0].text, /its other pools are still to be read/);
  assert.match(row({ token: { priceUsd: NVDA.raw, lastTradeAt: now - 20, pools: [odd], lead: 'J', complete: true } }).flags[0].text, /No pool with a recent trade and real depth against a token a buyer pays with/);
  const quiet = row({ token: { priceUsd: NVDA.raw, lastTradeAt: now - 3600, pools: [{ address: 'P', priceUsd: NVDA.raw, tokenLiquidityUsd: 9e5, otherLiquidityUsd: 9e5, lastTradeAt: now - 3600 }] } }); assert.ok(codes(quiet).includes('quiet'));
  const apart = row({ token: { priceUsd: NVDA.raw, lastTradeAt: now - 20, pools: [{ address: 'P1', priceUsd: 156, tokenLiquidityUsd: 5e5, otherLiquidityUsd: 5e5, lastTradeAt: now - 20 }, { address: 'P2', priceUsd: 158.5, tokenLiquidityUsd: 5e5, otherLiquidityUsd: 5e5, lastTradeAt: now - 20 }] } }); assert.ok(codes(apart).includes('pools-apart'));
  assert.ok(codes(row({ refs: [{ source: 'd', usd: 140, at: now - 5 }] })).includes('anomaly'), '11% over the share in the regular session is not a premium, it is a problem');
  assert.ok(codes(row({ token: { ...row().__proto__, priceUsd: NVDA.raw, stale: true, lastTradeAt: now - 20, pools: [{ address: 'P', priceUsd: NVDA.raw, tokenLiquidityUsd: 9e5, otherLiquidityUsd: 9e5, lastTradeAt: now - 20 }] } })).includes('stale-data'));
  // Coingecko's price already per share: the same row, the same premium
  const scaled = row({ basis: 'scaled', token: { priceUsd: NVDA.share, lastTradeAt: now - 20, pools: [{ address: 'P', priceUsd: NVDA.share, tokenLiquidityUsd: 9e5, otherLiquidityUsd: 9e5, lastTradeAt: now - 20 }] } }); near(scaled.price.rawUsd, NVDA.raw, 1e-9); assert.equal(scaled.premiumBps, -10.7528);
});

test('the gate: yes only when nothing says no, and every no is a sentence', () => {
  const now = 1_796_155_200; const session = C.nySession(now); const r = row();
  const yes = C.gate(r, { sizeUsd: 1000, capBps: 25, session }); assert.equal(yes.ok, true); assert.deepEqual(yes.reasons, []); assert.equal(yes.premiumBps, -10.75); assert.equal(yes.impactBps, 7.69); assert.equal(yes.effectiveBps, -3.07); // 1000 / 1.3M of the token = 7.69 bps; 0.998925 × 1.000769 − 1 = −3.07 bps
  // the size is what breaks the cap: $60,000 against the $1.3M of the token in the pools is 462 bps
  const big = C.gate(r, { sizeUsd: 60_000, capBps: 25, session }); assert.equal(big.ok, false); assert.deepEqual(big.reasons.map(x => x.code), ['impact', 'over-cap']); assert.match(big.reasons[0].text, /about 462 bps.*largest size inside it is \$13,000/);
  // a discount asked for and not there
  assert.deepEqual(C.gate(r, { sizeUsd: 100, capBps: -50, session }).reasons.map(x => x.code), ['over-cap']);
  assert.equal(C.gate(r, { sizeUsd: 100, capBps: -5, session }).ok, true, '−10.75 bps and 0.77 of impact is under a cap of −5');
  // with a real quote in the caller's hands the cap is held against the pool price alone, and the size against the impact bound
  assert.equal(C.gate(r, { sizeUsd: 12_000, capBps: 25, session }).ok, false, '92 bps of estimated impact over a +25 cap'); assert.equal(C.gate(r, { sizeUsd: 12_000, capBps: 25, session, quoteDecides: true }).ok, true);
  assert.deepEqual(C.gate(r, { sizeUsd: 100, capBps: -20, session, quoteDecides: true }).reasons.map(x => x.code), ['over-cap']); assert.deepEqual(C.gate(r, { sizeUsd: 60_000, capBps: 25, session, quoteDecides: true }).reasons.map(x => x.code), ['impact']);
  // sessions
  const post = C.nySession(now + 2 * 3600); assert.equal(post.id, 'post'); assert.deepEqual(C.gate(row({ session: post }), { sizeUsd: 100, session: post }).reasons.map(x => x.code), ['session']);
  assert.equal(C.gate(row({ session: post }), { sizeUsd: 100, session: post, sessions: ['regular', 'post'] }).ok, true);
  // never against a stale reference, an unknown multiplier, references that disagree, or data that is not live
  assert.ok(C.gate(row({ refs: [{ source: 'd', usd: NVDA.stock, at: now - 600 }] }), { sizeUsd: 100, session }).reasons.some(x => x.code === 'stale-reference'));
  assert.ok(C.gate(row({ multiplier: { value: 1, known: false, pending: null } }), { sizeUsd: 100, session, capBps: 100 }).reasons.some(x => x.code === 'multiplier-unknown'));
  assert.ok(C.gate(row({ refs: [{ source: 'a', usd: NVDA.stock, at: now - 5 }, { source: 'b', usd: NVDA.stock * 1.008, at: now - 5 }] }), { sizeUsd: 100, session }).reasons.some(x => x.code === 'reference-disagree'));
  assert.deepEqual(C.gate(row({ refs: [] }), { sizeUsd: 100, session }).reasons.map(x => x.code), ['no-reference']);
  assert.deepEqual(C.gate(null, { sizeUsd: 100, session }).reasons.map(x => x.code), ['unknown']);
  const thin = row({ token: { priceUsd: NVDA.raw, lastTradeAt: now - 20, pools: [{ address: 'P', priceUsd: NVDA.raw, tokenLiquidityUsd: 9000, otherLiquidityUsd: 8000, lastTradeAt: now - 20 }] } }); assert.ok(C.gate(thin, { sizeUsd: 10, session }).reasons.some(x => x.code === 'thin'));
  const apart = row({ token: { priceUsd: 156, lastTradeAt: now - 20, pools: [{ address: 'P1', priceUsd: 156, tokenLiquidityUsd: 5e5, otherLiquidityUsd: 5e5, lastTradeAt: now - 20 }, { address: 'P2', priceUsd: 158.6, tokenLiquidityUsd: 5e5, otherLiquidityUsd: 5e5, lastTradeAt: now - 20 }] } }); assert.ok(C.gate(apart, { sizeUsd: 10, session, capBps: 500 }).reasons.some(x => x.code === 'spread'));
});

test('the Scaled UI Amount extension is read from a mint account exactly as @solana/spl-token lays it out', async () => {
  const { PublicKey } = await import('@solana/web3.js'); const spl = await import('@solana/spl-token');
  const T22 = spl.TOKEN_2022_PROGRAM_ID.toBase58(); const authority = new PublicKey('7pt9tkctJPK7PPNQJ77GKg8ZffSF6QxoMiCFYHxrtaCj');
  // a Token-2022 mint: the classic 82 bytes, padding to 165, the account type, then two extensions (a metadata pointer first, so the reader has to walk)
  const mintData = Buffer.alloc(spl.MINT_SIZE); spl.MintLayout.encode({ mintAuthorityOption: 1, mintAuthority: authority, supply: 52_982_603_134_643n, decimals: 8, isInitialized: true, freezeAuthorityOption: 0, freezeAuthority: PublicKey.default }, mintData);
  const ext = (type, value) => { const h = Buffer.alloc(4); h.writeUInt16LE(type, 0); h.writeUInt16LE(value.length, 2); return Buffer.concat([h, value]); };
  const cfg = Buffer.alloc(spl.SCALED_UI_AMOUNT_CONFIG_SIZE); spl.ScaledUiAmountConfigLayout.encode({ authority, multiplier: NVDA.multiplier, newMultiplierEffectiveTimestamp: BigInt(NVDA.effectiveAt), newMultiplier: NVDA.newMultiplier }, cfg);
  const data = Buffer.concat([mintData, Buffer.alloc(165 - spl.MINT_SIZE), Buffer.from([1]), ext(spl.ExtensionType.MetadataPointer, Buffer.alloc(64)), ext(spl.ExtensionType.ScaledUiAmountConfig, cfg)]);
  assert.equal(spl.SCALED_UI_AMOUNT_CONFIG_SIZE, 56); assert.equal(spl.ExtensionType.ScaledUiAmountConfig, 25);
  const mine = decodeScaledUi(data, T22); assert.deepEqual(mine, { multiplier: NVDA.multiplier, newMultiplier: NVDA.newMultiplier, newMultiplierEffectiveAt: NVDA.effectiveAt });
  // the library's own reader on the same bytes
  const lib = spl.getScaledUiAmountConfig(spl.unpackMint(new PublicKey('Xsc9qvGR1efVDFGLrVsmkzv3qi45LTBjeUKSPmx9qEh'), { data, owner: spl.TOKEN_2022_PROGRAM_ID, lamports: 1, executable: false }, spl.TOKEN_2022_PROGRAM_ID));
  assert.equal(lib.multiplier, mine.multiplier); assert.equal(lib.newMultiplier, mine.newMultiplier); assert.equal(Number(lib.newMultiplierEffectiveTimestamp), mine.newMultiplierEffectiveAt);
  // mints without the extension, and things that are not mints
  assert.deepEqual(decodeScaledUi(mintData, spl.TOKEN_PROGRAM_ID.toBase58()), { none: true }); assert.deepEqual(decodeScaledUi(mintData, T22), { none: true });
  assert.deepEqual(decodeScaledUi(Buffer.concat([mintData, Buffer.alloc(165 - spl.MINT_SIZE), Buffer.from([1]), ext(spl.ExtensionType.MetadataPointer, Buffer.alloc(64))]), T22), { none: true });
  assert.equal(decodeScaledUi(Buffer.alloc(165), T22), null); assert.equal(decodeScaledUi(data, '11111111111111111111111111111111'), null); assert.equal(decodeScaledUi(Buffer.concat([mintData, Buffer.alloc(83), Buffer.from([2])]), T22), null, 'account type 2 is a token account');
  // which multiplier the desk uses: the chain's first, and it says when the directory disagrees
  const asset = { fromDirectory: true, scaled: { multiplier: 1.0017, newMultiplier: null, newMultiplierEffectiveAt: null } };
  const m = multiplierFor(asset, mine, NVDA.effectiveAt - 10); assert.equal(m.value, NVDA.multiplier); assert.equal(m.source, SOURCES.chain); near(m.mismatchBps, (1.0017 / NVDA.multiplier - 1) * 1e4, 0.01);
  assert.equal(multiplierFor(asset, null, 0).source, SOURCES.directory); assert.equal(multiplierFor({ fromDirectory: true, scaled: null }, null, 0).known, true); assert.equal(multiplierFor({ scaled: null }, null, 0).known, false);
});

test('amounts, sessions and the directory row are read strictly', () => {
  assert.equal(toRawAmount('12.5', 6), '12500000'); assert.equal(toRawAmount('0.000001', 6), '1'); assert.equal(toRawAmount('1.23456789', 6), '1234567'); assert.equal(toRawAmount(250, 6), '250000000');
  assert.equal(toRawAmount('0.1', 9), '100000000'); assert.equal(toRawAmount('0', 6), null); assert.equal(toRawAmount('-5', 6), null); assert.equal(toRawAmount('1e3', 6), null); assert.equal(toRawAmount('abc', 6), null); assert.equal(toRawAmount('5', null), null);
  assert.deepEqual(sessionsOf(''), ['regular']); assert.deepEqual(sessionsOf('regular,post, bogus'), ['regular', 'post']); assert.deepEqual(sessionsOf(['pre', 'pre']), ['pre']); assert.equal(sessionsOf('any').length, 5);
  // the directory's NVDAx row as it was published, cut to what the desk reads
  const a = directoryAsset({ id: 'Xsc9qvGR1efVDFGLrVsmkzv3qi45LTBjeUKSPmx9qEh', name: 'NVIDIA xStock', symbol: 'NVDAx', decimals: 8, tokenProgram: 'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb', usdPrice: NVDA.share, liquidity: 2926495.0018082475, holderCount: 234472, isVerified: true, tags: ['stocks', 'xstocks'],
    stockData: { id: 'xstocks', price: NVDA.stock, underlyingName: 'Nvidia Corp', underlyingSymbol: 'NVDA', updatedAt: '2026-12-01T23:20:24.036Z', issuerTradingHours: '24/7' }, scaledUiConfig: { multiplier: NVDA.multiplier, newMultiplier: NVDA.newMultiplier, newMultiplierEffectiveAt: '2026-12-02T01:30:00Z', usdPricePrescaled: NVDA.raw },
    stats24h: { buyVolume: 9146001.513466958, sellVolume: 8982782.328973 }, audit: { permanentControlEnabled: true }, mintAuthority: '7pt9', freezeAuthority: 'JDq1' });
  assert.deepEqual([a.symbol, a.issuer, a.underlying, a.decimals, a.token2022], ['NVDAx', 'xStocks', 'NVDA', 8, true]); assert.deepEqual(a.ref, { usd: NVDA.stock, at: ts('2026-12-01T23:20:24Z') });
  assert.deepEqual(a.jup, { shareUsd: NVDA.share, rawUsd: NVDA.raw }); assert.deepEqual(a.scaled, { multiplier: NVDA.multiplier, newMultiplier: NVDA.newMultiplier, newMultiplierEffectiveAt: NVDA.effectiveAt }); near(a.volume24hUsd, 18_128_783.84, 0.01);
  assert.equal(directoryAsset({ id: 'not a mint', symbol: 'X' }), null); assert.equal(directoryAsset({ id: 'Xsc9qvGR1efVDFGLrVsmkzv3qi45LTBjeUKSPmx9qEh' }), null);
  const plain = directoryAsset({ id: 'ANTBTZQ1EUuTxUs3tfeampxdqTWPHmwyJmcWj4xoAyNe', symbol: 'ANT', decimals: 6, usdPrice: 108.78630001120416, stockData: { id: 'backpack', price: 108.873, underlyingSymbol: 'ANT', updatedAt: '2026-12-01T23:20:24.037Z' } });
  assert.equal(plain.scaled, null); assert.deepEqual(plain.jup, { shareUsd: 108.78630001120416, rawUsd: 108.78630001120416 }, 'no multiplier: the two prices are one'); assert.equal(plain.issuer, 'Backpack');
});

test('the words: basis points under one percent, a percentage over it', () => {
  assert.equal(C.bpsText(-10.75), '−11 bps'); assert.equal(C.bpsText(4.2), '+4.2 bps'); assert.equal(C.bpsText(0), '0.0 bps'); assert.equal(C.bpsText(125), '+1.25%'); assert.equal(C.bpsText(null), '–');
  assert.match(C.rowLine(row()), /^NVDAx \$156\.29 raw · ×1\.001701 · share \$156\.03 vs NVDA \$156\.19 \(Jupiter stocks directory, 36 s\) · −11 bps$/);
});
