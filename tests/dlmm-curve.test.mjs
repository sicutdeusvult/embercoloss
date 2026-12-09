// 🟣 The economics of a DLMM Pro launch (solana/dlmm-curve.mjs): arithmetic only, runs anywhere. `npm run test:dlmm`.
// What is asserted is what a launch promises: the supply adds up to the last base unit, the coin opens at Ember's $4,000 and graduates at the
// cap the creator picked, the curve raises what the DBC curve of the same launch raised (the same split of the supply, the same threshold),
// the locked liquidity after graduation is balanced, and a migration never offers a coin under the graduation price that the curve did not.
import test from 'node:test'; import assert from 'node:assert/strict';
import * as C from '../solana/dlmm-curve.mjs';
import { launchPlan, tollOf, launchCostLamports, launchCostEstimate } from '../solana/dlmm-launch.mjs';
process.env.SOLANA_RPC_URL ||= 'https://rpc.invalid';
const D = await import('../solana/dbc.mjs');

const SUPPLY = 1_000_000_000n * 1_000_000n; const near = (a, b, tol, what) => assert.ok(Math.abs(a - b) <= tol * Math.abs(b), `${what}: ${a} vs ${b}`);
const plan = (o = {}) => C.planLaunch({ quoteDecimals: 9, quoteUsd: 150, openUsd: 4000, graduateUsd: 35_000, supplyRaw: SUPPLY, migrationFeeBps: 1000, ...o });
const usdOf = (raw, dec, usd) => Number(raw) / 10 ** dec * usd;

test('🟣 a plan adds up: every base unit of the supply is on the curve, in the reserve, in the bag or in a few units of dust', () => {
  for (const graduateUsd of D.GRADUATE_OPTIONS || [15_000, 25_000, 35_000, 40_000, 69_000, 100_000]) for (const shape of D.CURVE_SHAPES) for (const bagPct of [0n, 10n, 60n]) {
    const p = plan({ graduateUsd, weights: shape === 'classic' ? null : D.CURVE_SHAPE_WEIGHTS[shape], bagRaw: SUPPLY * bagPct / 100n });
    assert.equal(p.curveTokens + p.reserveTokens + p.bagRaw + p.dustRaw, SUPPLY, `${shape} $${graduateUsd} bag ${bagPct}%`); assert.ok(p.dustRaw >= 0n && p.dustRaw < 10_000n, `dust ${p.dustRaw}`);
    assert.equal(p.ranges.length, shape === 'classic' ? 1 : 16); assert.equal(p.ranges[0].lower, p.t0); assert.equal(p.ranges.at(-1).upper, p.tu); for (let i = 1; i < p.ranges.length; i++) assert.equal(p.ranges[i].lower, p.ranges[i - 1].upper, 'bands are contiguous');
    assert.equal(p.ranges.reduce((a, r) => a + r.tokens, 0n), p.curveTokens); for (const r of p.ranges) { assert.ok(Number.isInteger(r.lower / p.tickSpacing) && Number.isInteger(r.upper / p.tickSpacing), 'on the usable-tick grid'); assert.ok(r.liquidity > 0n); }
  }
});

test('🟣 the opening and the graduation are where Ember says: $4,000 within half a usable tick, the target at or just above the cap, the curve reaching it before it runs out', () => {
  for (const [quoteDecimals, quoteUsd] of [[9, 150], [9, 87.31], [6, 1], [8, 104_250], [6, 0.000021]]) for (const graduateUsd of [15_000, 35_000, 100_000]) {
    const p = plan({ quoteDecimals, quoteUsd, graduateUsd }); near(usdOf(p.openCapRaw, quoteDecimals, quoteUsd), 4000, 0.0065, 'opening cap');
    const grad = usdOf(p.graduateCapRaw, quoteDecimals, quoteUsd); assert.ok(grad >= graduateUsd * 0.9999 && grad <= graduateUsd * 1.0005, `graduation cap ${grad}`);
    assert.ok(p.topSqrtPrice >= p.targetSqrtPrice, 'the curve ends at or above the target'); assert.equal(C.targetSqrtFor(p.initSqrtPrice, p.targetIncreaseBps), p.targetSqrtPrice);
    assert.ok(C.capRawAt(C.targetSqrtFor(p.initSqrtPrice, p.targetIncreaseBps - 1), SUPPLY) < C.capRawAt(p.targetSqrtPrice, SUPPLY) || p.targetIncreaseBps === 10_001, 'the smallest target that reaches the cap');
    assert.ok(p.thresholdRaw <= p.raiseRaw && p.thresholdRaw > p.raiseRaw * 95n / 100n, 'the target is worth a little less than the whole curve');
  }
});

test('🟣 fees and economics stay what they were: the same split of the supply and the same raise as the DBC curve of the same launch, within a usable tick', () => {
  for (const graduateUsd of [15_000, 35_000, 69_000, 100_000]) for (const shape of ['classic', 'rocket', 'wall', 'stairs', 'dome']) {
    const dbc = D.curveFor(9, 150, 200, graduateUsd, D.normalizeAddons({ curveShape: shape })); const p = plan({ graduateUsd, weights: shape === 'classic' ? null : D.CURVE_SHAPE_WEIGHTS[shape] });
    near(Number(p.raiseRaw), Number(dbc.migrationQuoteThreshold.toString()), 0.012, `${shape} $${graduateUsd}: the raise`);
    near(Number(p.curveTokens), Number(dbc.curveFit.swapBase), 0.006, `${shape} $${graduateUsd}: the coins the curve sells`);
    assert.equal(p.migrationFeeRaw, p.raiseRaw * 1000n / 10_000n, 'the migration fee is 10% of the raise, as the curve program took it');
  }
});

test('🟣 after graduation the locked liquidity is balanced: the bids the raise makes under the graduation price carry the liquidity of the reserve\'s asks above it', () => {
  for (const shape of D.CURVE_SHAPES) for (const bagPct of [0n, 5n, 50n]) { const p = plan({ weights: shape === 'classic' ? null : D.CURVE_SHAPE_WEIGHTS[shape], bagRaw: SUPPLY * bagPct / 100n }); near(Number(p.bidLiquidity), Number(p.reserveLiquidity), 0.0005, `${shape} bag ${bagPct}%`); }
});

test('🟣 the curve reads its own progress: nothing at the opening, everything at the target, and a walk of the threshold arrives there', () => {
  for (const shape of ['classic', 'rocket', 'inferno']) { const p = plan({ weights: shape === 'classic' ? null : D.CURVE_SHAPE_WEIGHTS[shape] });
    assert.equal(C.progressOf(p.ranges, p.initSqrtPrice, p.thresholdRaw), 0); assert.equal(C.progressOf(p.ranges, p.targetSqrtPrice, p.thresholdRaw), 1); assert.equal(C.curveAt(p.ranges, p.topSqrtPrice).sold > p.curveTokens * 999_999n / 1_000_000n, true);
    const w = C.walkBuy(p.ranges, p.initSqrtPrice, p.thresholdRaw); assert.equal(w.left, 0n); near(Number(w.nextSqrt), Number(p.targetSqrtPrice), 1e-9, 'the walk ends at the target');
    const half = C.walkBuy(p.ranges, p.initSqrtPrice, p.thresholdRaw / 2n); near(C.progressOf(p.ranges, half.nextSqrt, p.thresholdRaw), 0.5, 1e-4, 'half the threshold is half the bar');
    const s = C.sampleCurve(p, { quoteDecimals: 9, quoteUsd: 150, feeBps: 200, graduateUsd: 35_000 }); assert.equal(s.points.length, 41); near(s.start.mcap, 4000, 0.0065, 'the drawing opens at $4,000'); near(s.end.mcap, 35_000, 0.001, 'and ends at the cap'); assert.ok(s.buys[0].tokens > 0 && s.buys[1].tokens > s.buys[0].tokens); if (shape === 'classic') assert.ok(s.buys[2].overCap, 'a $10,000 buy is more than a classic $35K curve takes');
    for (let i = 1; i < s.points.length; i++) assert.ok(s.points[i].price >= s.points[i - 1].price && s.points[i].base >= s.points[i - 1].base, 'price and coins sold only rise along the curve');
    const back = C.planFromJson(JSON.parse(JSON.stringify(C.planToJson(p)))); for (const k of ['t0', 'tu', 'minTick', 'maxTick', 'targetIncreaseBps', 'initSqrtPrice', 'targetSqrtPrice', 'raiseRaw', 'thresholdRaw', 'curveTokens', 'reserveTokens', 'reserveLiquidity', 'bagRaw', 'supplyRaw']) assert.equal(back[k], p[k], `the record keeps ${k}`); assert.deepEqual(back.ranges.map(r => [r.lower, r.upper, r.liquidity]), p.ranges.map(r => [r.lower, r.upper, r.liquidity]));
  }
});

const slotsOf = p => p.ranges.map(r => ({ lower: r.lower, upper: r.upper, unlocked: r.liquidity }));
const migrate = (p, at, o = {}) => C.planMigration({ launch: p, pool: at, curveSlots: slotsOf(p), lockSlots: C.lockRanges(p), feeBps: p.migrationFeeBps, ...o });
const sqrtIn = (lo, hi, num, den) => C.sqrtAt(lo) + (C.sqrtAt(hi) - C.sqrtAt(lo)) * BigInt(num) / BigInt(den);

test('🟣 the migration, sold out: the whole raise less the fee goes in as bids from the bottom of the range to the graduation tick, into the slot opened for it', () => {
  for (const shape of ['classic', 'rocket']) { const p = plan({ weights: shape === 'classic' ? null : D.CURVE_SHAPE_WEIGHTS[shape] });
    for (const at of [{ tick: p.tu, sqrtPrice: p.topSqrtPrice }, { tick: p.tu + 750, sqrtPrice: sqrtIn(p.tu + 700, p.tu + 800, 1, 2) }]) { const m = migrate(p, at);
      assert.equal(m.removedTokens, 0n); near(Number(m.removedQuote), Number(p.raiseRaw), 1e-6, 'everything the curve raised'); assert.equal(m.feeSent, m.receivedQuote * 1000n / 10_000n); assert.equal(m.expand.length, 0, 'no room has to be made');
      assert.deepEqual(m.deposits.map(d => [d.slot, d.range.lower, d.range.upper, d.tokens]), [[0, p.minTick, p.tu, 0n]]); assert.ok(m.maxQuote <= m.receivedQuote - m.feeSent && m.maxQuote > (m.receivedQuote - m.feeSent) * 999_999n / 1_000_000n, 'all of it, never more than is on hand'); assert.equal(m.maxTokens, 0n);
      near(Number(m.deposits[0].liquidity), Number(p.reserveLiquidity), 0.0005, 'bids as deep as the asks'); }
  }
});

test('🟣 the migration, where the completing buy normally ends (inside the last usable tick under the top): the same slot, around the price, never deeper than the curve was there; the coins left over go ABOVE the graduation price', () => {
  for (const shape of ['classic', 'rocket', 'wall', 'dome']) { const p = plan({ weights: shape === 'classic' ? null : D.CURVE_SHAPE_WEIGHTS[shape] }); const lo = p.tu - p.tickSpacing; const last = p.ranges.at(-1).liquidity;
    for (const [num, den] of [[1, 7], [1, 2], [9, 10]]) { const at = { tick: lo + Math.floor(p.tickSpacing * num / den), sqrtPrice: sqrtIn(lo, p.tu, num, den) }; if (at.sqrtPrice < p.targetSqrtPrice) continue; const m = migrate(p, at);
      assert.equal(m.expand.length, 0, 'no room has to be made'); const d0 = m.deposits.find(d => d.slot === 0); assert.ok(d0 && d0.quote > 0n, 'the bids are in the slot that reaches the graduation tick'); assert.ok(d0.liquidity <= last, `${shape}: never more liquidity under the top than the curve had there`);
      for (const d of m.deposits) { assert.ok(d.quote === 0n || d.range.upper <= p.tu, 'no bid reaches above the graduation tick'); if (d.range.lower >= p.tu) assert.equal(d.quote, 0n); }
      const asks = m.deposits.find(d => d.slot === 1); const used = m.deposits.reduce((a, d) => a + d.tokens, 0n); assert.ok(used <= m.receivedTokens && m.maxTokens <= m.receivedTokens && m.maxQuote <= m.receivedQuote - m.feeSent, 'within what the withdrawal returned');
      if (m.receivedTokens - (d0.tokens || 0n) > 1000n) assert.ok(asks && asks.tokens > 0n, 'what the bids\' range does not take joins the reserve'); const lower = m.deposits.find(d => d.slot === 2); if (d0.liquidity === last || lower) assert.ok(m.bidRaw > (m.receivedQuote - m.feeSent) * 99n / 100n, 'the pair token the thin top tick could not take stands one tick lower'); }
  }
});

test('🟣 the migration after the price fell back: bids up to the usable tick under the price, and every coin the curve gives back goes to the reserve above the graduation price, so nothing can be bought back cheaper than it was sold', () => {
  for (const shape of ['classic', 'rocket', 'stairs']) { const p = plan({ weights: shape === 'classic' ? null : D.CURVE_SHAPE_WEIGHTS[shape] });
    for (const back of [3, 40, 150]) { const lo = p.tu - p.tickSpacing * back; if (lo <= p.t0) continue; const at = { tick: lo + 37, sqrtPrice: sqrtIn(lo, lo + p.tickSpacing, 37, 100) }; const m = migrate(p, at);
      assert.ok(m.removedTokens > 0n && m.removedQuote < p.raiseRaw); const bids = m.deposits.filter(d => d.quote > 0n); assert.equal(bids.length, 1); assert.deepEqual([bids[0].range.lower, bids[0].range.upper, bids[0].tokens], [p.minTick, lo, 0n]); assert.ok(bids[0].range.upper <= at.tick, 'bids end under the price');
      const asks = m.deposits.filter(d => d.tokens > 0n); assert.equal(asks.length, 1); assert.deepEqual([asks[0].slot, asks[0].range.lower, asks[0].range.upper, asks[0].quote], [1, p.tu, p.maxTick, 0n]); assert.ok(asks[0].tokens > m.receivedTokens * 999_999n / 1_000_000n);
      assert.equal(m.expand.length, back === 1 ? 0 : 1); assert.equal(m.feeSent, m.receivedQuote / 10n); }
    const edge = migrate(p, { tick: p.tu - p.tickSpacing, sqrtPrice: C.sqrtAt(p.tu - p.tickSpacing) }); assert.equal(edge.expand.length, 0, 'exactly on the boundary under the top: the third slot was opened for it'); assert.deepEqual(edge.deposits.map(d => d.slot), [1, 2]);
  }
  const p = plan(); assert.equal(migrate(p, { tick: p.tu, sqrtPrice: p.topSqrtPrice }, { curveSlots: slotsOf(p).map(s => ({ ...s, unlocked: 0n })) }).alreadyMigrated, true);
  assert.throws(() => C.planMigration({ launch: p, pool: { tick: p.tu, sqrtPrice: p.topSqrtPrice }, curveSlots: [{ lower: p.t0 + 100, upper: p.tu, unlocked: 1n }], lockSlots: C.lockRanges(p), feeBps: 1000 }), /does not match/);
});

test('🟣 a toll coin and a pair token with a transfer fee: what a withdrawal brings is net of the fee, what a deposit costs is gross of it, and the plan stays within both', () => {
  const toll = tollOf(200); for (const v of [1n, 49n, 50n, 51n, 9_999n, 10_000n, 123_456_789_012n, SUPPLY]) { assert.equal(toll.net(v), v - (v * 200n + 9_999n) / 10_000n); const g = toll.gross(v); assert.ok(toll.net(g) >= v, 'what is sent for v brings at least v'); assert.ok(g === 0n || toll.net(g - 1n) < v, 'and nothing less would'); }
  assert.equal(tollOf(0).gross(77n), 77n); assert.equal(tollOf(0).net(77n), 77n);
  const p = plan(); const xfer = { x: toll, y: tollOf(100) }; const lo = p.tu - p.tickSpacing * 20; const m = migrate(p, { tick: lo + 10, sqrtPrice: sqrtIn(lo, lo + p.tickSpacing, 1, 10) }, { xfer });
  assert.equal(m.receivedTokens, toll.net(m.removedTokens)); assert.equal(m.receivedQuote, xfer.y.net(m.removedQuote)); assert.ok(m.maxTokens <= m.receivedTokens && m.maxQuote <= m.receivedQuote - m.feeSent);
  const arrive = m.deposits.reduce((a, d) => a + d.tokens, 0n); assert.ok(arrive <= toll.net(m.receivedTokens) && arrive > toll.net(m.receivedTokens) * 999n / 1000n, 'the coins that arrive in the pool are what is on hand less one more toll');
  const { plan: tp, genesisTollRaw, platformRaw } = launchPlan({ quoteDecimals: 9, quoteUsd: 150, openUsd: 4000, graduateUsd: 35_000, supplyRaw: SUPPLY, bagRaw: SUPPLY / 20n, migrationFeeBps: 1000, tollBps: 200 });
  assert.equal(tp.curveTokens + tp.reserveTokens + tp.bagRaw + tp.dustRaw, SUPPLY); assert.ok(tp.dustRaw >= 64n, 'a few units stay outside the pool so the burn after the deposits always has what it needs');
  assert.ok(genesisTollRaw >= toll.gross(tp.curveTokens) - tp.curveTokens + toll.gross(tp.reserveTokens) - tp.reserveTokens); assert.equal(platformRaw, SUPPLY - tp.bagRaw + genesisTollRaw);
});

test('🟣 what a launch costs is said before it is signed: the platform\'s part grows with the bands of a shaped curve, and most of a shaped curve\'s rent comes back', () => {
  const c1 = launchCostLamports({ bands: 1, priorityMicroLamports: 100_000 }), c16 = launchCostLamports({ bands: 16, priorityMicroLamports: 100_000 }); assert.ok(c1 >= 48_600_000 && c1 <= 51_000_000, `classic ${c1}`); assert.ok(c16 >= 96_900_000 && c16 <= 101_000_000, `shaped ${c16}`);
  assert.ok(launchCostLamports({ bands: 1, priorityMicroLamports: 5_000_000 }) > c1, 'a higher priority price is in it'); const e = launchCostEstimate({ bands: 16, bag: true }); assert.ok(e.sol > 0.115 && e.sol < 0.13, `shaped, with a reserved supply: ${e.sol} SOL`); assert.ok(e.backLamports > 55_000_000);
});

test('🟣 the smallest pieces: usable ticks, band bounds, and a plan that cannot be made says why', () => {
  assert.equal(C.alignDown(-105_250), -105_300); assert.equal(C.alignUp(-105_250), -105_200); assert.deepEqual(C.fullRange(100), { min: -443_600, max: 443_600 }); assert.equal(C.isqrt(10n ** 40n), 10n ** 20n); assert.equal(C.isqrt(99n), 9n);
  const b = C.bandBounds(-105_300, -83_600, 16, 100); assert.equal(b.length, 17); assert.equal(b[0], -105_300); assert.equal(b[16], -83_600); for (let i = 1; i < b.length; i++) assert.ok(b[i] > b[i - 1] && b[i] % 100 === 0);
  assert.deepEqual(C.bandBounds(0, 300, 16, 100), [0, 100, 200, 300], 'a curve shorter than sixteen ticks gets as many bands as it has'); assert.equal(C.resample([1, 2, 3, 4], 2).length, 2);
  assert.throws(() => plan({ graduateUsd: 3000 }), /above the opening/); assert.throws(() => plan({ quoteUsd: 0 }), /no price/); assert.throws(() => plan({ bagRaw: SUPPLY }), /nothing for the pool/); assert.throws(() => plan({ quoteDecimals: 12 }), /0 to 9 decimals/);
  assert.deepEqual(C.lockRanges(plan()).map(r => r.upper - r.lower > 0), [true, true, true]);
});

test('🟣 one rule says what a new launch runs on: the server\'s tag (the metadata file, /healthz, /status, its first log line) reads SOLANA_LAUNCH_ENGINE exactly as the engine does', async () => {
  const fs = await import('node:fs'); const L = await import('../solana/dlmm-launch.mjs'); const rule = "String(process.env.SOLANA_LAUNCH_ENGINE || 'dlmm').trim().toLowerCase() === 'dbc'";
  const server = fs.readFileSync(new URL('../server.mjs', import.meta.url), 'utf8'); const engine = fs.readFileSync(new URL('../solana/dlmm-launch.mjs', import.meta.url), 'utf8');
  assert.ok(engine.includes(`export const launchEngine = () => (${rule} ? 'dbc' : 'dlmm');`), 'the engine\'s rule'); assert.ok(server.includes(`function launchEngineTag() { return ${rule} ? 'meteora-dbc' : 'meteora-dlmm-pro'; }`), 'the server\'s tag is the same expression');
  assert.ok(server.includes('...(await friendsEconomics()) /* 👾 ui.314 */, ...(await launchEconomics())'), 'the sample server\'s studio is the engine\'s too');
  assert.equal((server.match(/engine: 'meteora-dbc'/g) || []).length, 0, 'no endpoint of the server still says by itself that launches run on the curve program');
  const was = process.env.SOLANA_LAUNCH_ENGINE; try { delete process.env.SOLANA_LAUNCH_ENGINE; assert.equal(L.launchEngine(), 'dlmm', 'unset: DLMM Pro, nothing to switch on'); process.env.SOLANA_LAUNCH_ENGINE = ' DBC '; assert.equal(L.launchEngine(), 'dbc'); process.env.SOLANA_LAUNCH_ENGINE = 'anything else'; assert.equal(L.launchEngine(), 'dlmm'); }
  finally { if (was === undefined) delete process.env.SOLANA_LAUNCH_ENGINE; else process.env.SOLANA_LAUNCH_ENGINE = was; }
});
