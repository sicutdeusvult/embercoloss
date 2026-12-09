// 🟣 Launch economics on Meteora DLMM Pro. Pure: integers in, integers out, no RPC, no keys.
//
// A coin launched on Ember lives in ONE DLMM Pro launch pool for its whole life: the coin as token X, the pair token as token Y.
//   THE CURVE     the coins for sale, deposited by the platform as concentrated liquidity between the opening price and the graduation
//                 price: one range for `classic` (constant product, what DBC's two-point curve was), sixteen ranges weighted by the
//                 shape for the others (the same weights DBC's 16-segment curves used: more weight = more liquidity in that band =
//                 the price moves less there). Nobody else can add or remove liquidity until the pool's own bonding-curve flag is set.
//   THE RESERVE   the coins the curve does not sell, deposited as asks from the top of the curve to the top of the price range and
//                 locked for good at launch. At graduation the pair token the curve raised (less the migration fee) goes in as bids
//                 from the bottom of the range up to the graduation price, into the same locked position. The split of the supply is
//                 chosen so that those bids and these asks carry the SAME liquidity: a full-range pool at the graduation price, which
//                 is what the DAMM v2 pool of a DBC migration was.
//   THE BAG       the supply an add-on reserves (Graduation Airdrop, Finisher, Gift, fomode's trader): never deposited, held aside until
//                 graduation.
// Tick ↔ price conversion and the amounts a range takes are the SDK's own arithmetic (`getSqrtPriceFromTickId`, `getLiquidityFromAmounts`,
// `getAmountsFromLiquidity`), which is the program's: every number here that reaches the chain is one the program computes the same way.
// Prices are Q64.64 square roots of (pair-token base units per coin base unit), exactly as DBC's were, so a market cap read from one
// reads the same from the other.
import BN from 'bn.js';
import { getAmountsFromLiquidity, getLiquidityFromAmounts, getSqrtPriceFromTickId, tickIdFromSqrtPrice, MAX_TICK_ID, MIN_SQRT_PRICE, MAX_SQRT_PRICE, PoolErrorCode } from '@meteora-ag/dlmm-pro-sdk';

export const Q64 = 1n << 64n; export const Q128 = 1n << 128n; export const BPS = 10_000n;
/** One usable tick per 1% of price: the spacing Ember's DLMM Pro modules already use (pro-core.mjs PRO_POLICY.tickSpacing), so a wall or a bedrock band and a launch share one grid. */
export const TICK_SPACING = 100;
/** A shaped curve is sixteen bands, as DBC's weighted curves were. A position holds 45 ranges at most. */
export const SHAPE_BANDS = 16;
const U64_MAX = (1n << 64n) - 1n;
/** Weights are plain numbers (1.35 ** i); they enter the integer arithmetic at this precision. */
const WEIGHT_SCALE = 1_000_000_000n;
/** Extra bits carried while a per-band amount is still a ratio, so that sixteen roundings cannot add up to a whole token. */
const PRECISION = 64n;

export const toBN = v => new BN(String(v));
export const toBig = v => BigInt(v.toString());
/** Integer square root, rounded down. */
export function isqrt(n) { n = BigInt(n); if (n < 0n) throw new RangeError('isqrt of a negative number'); if (n < 2n) return n; let x = 1n << BigInt(Math.ceil(n.toString(2).length / 2)); for (;;) { const y = (x + n / x) >> 1n; if (y >= x) return x; x = y; } }
export const alignDown = (tick, spacing = TICK_SPACING) => Math.floor(tick / spacing) * spacing;
export const alignUp = (tick, spacing = TICK_SPACING) => Math.ceil(tick / spacing) * spacing;
/** The widest usable range for a tick spacing: where graduated liquidity lives. */
export function fullRange(spacing = TICK_SPACING) { const max = alignDown(MAX_TICK_ID, spacing); return { min: -max, max }; }
/** √price as Q64.64 for a tick, as a BigInt. */
export const sqrtAt = tick => toBig(getSqrtPriceFromTickId(tick));
/** Market cap in pair-token base units at a √price: supply × price. */
export const capRawAt = (sqrtX64, supplyRaw) => (BigInt(supplyRaw) * BigInt(sqrtX64) * BigInt(sqrtX64)) / Q128;
/** Pair token per whole coin at a √price, as a plain number (display only). */
export function priceAt(sqrtX64, baseDecimals, quoteDecimals) { const s = Number(BigInt(sqrtX64)) / Number(Q64); return s * s * 10 ** (baseDecimals - quoteDecimals); }
/** The program's bonding-curve target: `init_sqrt_price × target_increase_bps / 10000`, rounded down. */
export const targetSqrtFor = (initSqrtX64, targetIncreaseBps) => (BigInt(initSqrtX64) * BigInt(targetIncreaseBps)) / BPS;

/** The smallest `targetIncreaseBps` whose target price puts the market cap at or above `targetCapRaw`. */
export function targetIncreaseBpsFor(initSqrtX64, supplyRaw, targetCapRaw) {
  const startCap = capRawAt(initSqrtX64, supplyRaw); if (startCap <= 0n) throw new RangeError('the opening market cap rounds to zero in this pair token');
  if (BigInt(targetCapRaw) <= startCap) throw new RangeError('the graduation market cap must be above the opening market cap');
  const capAt = bps => capRawAt(targetSqrtFor(initSqrtX64, bps), supplyRaw);
  let bps = isqrt((BigInt(targetCapRaw) * BPS * BPS) / startCap); if (bps <= BPS) bps = BPS + 1n; /* ≈ 10000 × √(target / start); then settled exactly, since both steps round */
  let guard = 0; while (capAt(bps) < BigInt(targetCapRaw)) { bps += 1n; if (++guard > 2000) throw new Error('could not settle the graduation target'); }
  while (bps - 1n > BPS && capAt(bps - 1n) >= BigInt(targetCapRaw)) { bps -= 1n; if (++guard > 4000) throw new Error('could not settle the graduation target'); }
  if (bps > BigInt(Number.MAX_SAFE_INTEGER)) throw new RangeError('the graduation target is out of range'); return Number(bps);
}
/** The tick boundaries of a curve of `bands` bands between t0 and tu: equal steps in ticks (equal ratios in price, DBC's own segmentation),
 *  each on the spacing grid. A curve too short for that many bands gets as many as it has usable ticks. Strictly increasing. */
export function bandBounds(t0, tu, bands = SHAPE_BANDS, spacing = TICK_SPACING) {
  const steps = (tu - t0) / spacing; if (!Number.isInteger(steps) || steps < 1) throw new RangeError('the curve range is empty'); const n = Math.max(1, Math.min(bands, steps));
  const out = []; for (let i = 0; i <= n; i++) out.push(t0 + Math.round((steps * i) / n) * spacing); return out;
}
/** A shape's weights resampled to `n` bands when the curve is too short for all sixteen (the mean of the weights each band covers). */
export function resample(weights, n) { if (weights.length === n) return weights.slice(); const out = []; for (let i = 0; i < n; i++) { const a = Math.floor((i * weights.length) / n), b = Math.max(a + 1, Math.floor(((i + 1) * weights.length) / n)); const part = weights.slice(a, b); out.push(part.reduce((x, y) => x + y, 0) / part.length); } return out; }

const amountsAt = (range, liquidity, tick, sqrt) => getAmountsFromLiquidity({ tickCurrentId: tick, tickLowerId: range.lower, tickUpperId: range.upper, currentSqrtPrice: toBN(sqrt), liquidity: toBN(liquidity) });
/** Coins a range takes when it is deposited with the price at or below its lower tick (the program rounds a deposit up). */
export const depositX = (range, liquidity, tick, sqrt) => toBig(amountsAt(range, liquidity, tick, sqrt).amountX);
/** Pair token a range returns when all of `liquidity` is withdrawn at this price (the program rounds a withdrawal down). */
export function withdrawAmounts(range, liquidity, tick, sqrt) { if (BigInt(liquidity) <= 0n) return { x: 0n, y: 0n }; const a = getAmountsFromLiquidity({ tickCurrentId: tick, tickLowerId: range.lower, tickUpperId: range.upper, currentSqrtPrice: toBN(sqrt), liquidity: toBN(liquidity).neg() }); return { x: toBig(a.amountX), y: toBig(a.amountY) }; }
/** The liquidity `tokens` of the coin make in a range that lies above the price; 0n when they are too few for one unit. */
export function askLiquidity(range, tokens, tick, sqrt) { if (BigInt(tokens) <= 0n) return 0n; try { return toBig(getLiquidityFromAmounts({ maxTokenX: toBN(tokens), maxTokenY: new BN(0), tickLowerId: range.lower, tickUpperId: range.upper, tickCurrentId: tick, currentSqrtPrice: toBN(sqrt) })); } catch (e) { if (e?.code === PoolErrorCode.LiquidityIsZero) return 0n; throw e; } }
/** The liquidity `quote` of the pair token makes in a range that lies at or below the price; 0n when it is too little for one unit. */
export function bidLiquidity(range, quote, tick, sqrt) { if (BigInt(quote) <= 0n) return 0n; try { return toBig(getLiquidityFromAmounts({ maxTokenX: new BN(0), maxTokenY: toBN(quote), tickLowerId: range.lower, tickUpperId: range.upper, tickCurrentId: tick, currentSqrtPrice: toBN(sqrt) })); } catch (e) { if (e?.code === PoolErrorCode.LiquidityIsZero) return 0n; throw e; } }

/**
 * Turn a dollar-denominated launch into exact on-chain parameters.
 * @param {object} p
 * @param {number}  p.quoteDecimals      decimals of the pair token (0 to 9)
 * @param {number}  p.quoteUsd           dollars per whole pair token, at launch
 * @param {number}  p.openUsd            opening market cap (Ember: $4,000)
 * @param {number}  p.graduateUsd        graduation market cap
 * @param {bigint}  p.supplyRaw          the whole supply, in base units
 * @param {bigint}  [p.bagRaw]           supply an add-on keeps out of the pool until graduation
 * @param {number}  [p.migrationFeeBps]  the share of the raise that leaves the pool at graduation (Ember: 10% = 1000)
 * @param {number[]|null} [p.weights]    sixteen band weights for a shaped curve; null for classic
 * @param {number}  [p.tickSpacing]
 * @returns the plan: every tick, every liquidity and every amount, as numbers (ticks, bps) and BigInts (amounts).
 */
export function planLaunch({ quoteDecimals, quoteUsd, openUsd, graduateUsd, supplyRaw, bagRaw = 0n, migrationFeeBps = 0, weights = null, tickSpacing = TICK_SPACING }) {
  if (!(quoteUsd > 0) || !Number.isFinite(quoteUsd)) throw new RangeError('the pair token has no price'); if (!(openUsd > 0)) throw new RangeError('the opening market cap must be positive');
  if (!(graduateUsd > openUsd)) throw new RangeError('the graduation market cap must be above the opening market cap'); if (!Number.isInteger(tickSpacing) || tickSpacing < 1) throw new RangeError('invalid tick spacing');
  if (!Number.isInteger(quoteDecimals) || quoteDecimals < 0 || quoteDecimals > 9) throw new RangeError('the pair token must have 0 to 9 decimals'); if (!(migrationFeeBps >= 0 && migrationFeeBps <= 5000)) throw new RangeError('the migration fee must be between 0 and 50%');
  const supply = BigInt(supplyRaw), bag = BigInt(bagRaw); const forPool = supply - bag; if (bag < 0n || forPool <= 0n) throw new RangeError('the reserved supply leaves nothing for the pool');
  /* dollars → pair-token base units, through micro-dollars so that no float touches an amount */
  const MICRO = 1_000_000n; const usdMicro = BigInt(Math.round(quoteUsd * 1e6 * 1e6)); /* micro-dollars per whole pair token, six more digits kept */ if (usdMicro <= 0n) throw new RangeError('the pair token has no price');
  const unit = 10n ** BigInt(quoteDecimals); const capRaw = usd => (BigInt(Math.round(usd * 1e6)) * MICRO * unit) / usdMicro; const capRawUp = usd => (BigInt(Math.round(usd * 1e6)) * MICRO * unit + usdMicro - 1n) / usdMicro;
  const wantOpen = capRaw(openUsd), wantGrad = capRawUp(graduateUsd); /* the target is rounded up: graduating a hair late is the safe direction */
  const ideal = isqrt((wantOpen * Q128) / supply); if (ideal < toBig(MIN_SQRT_PRICE) || ideal > toBig(MAX_SQRT_PRICE)) throw new RangeError('the opening price is outside what the pool supports for this pair');
  const { min: minTick, max: maxTick } = fullRange(tickSpacing);
  /* the pool opens exactly on a usable tick (below its range a position is all coin, which is where a curve starts): the nearest one to $4,000 */
  const tickIdeal = tickIdFromSqrtPrice(toBN(ideal)); const lo = alignDown(tickIdeal, tickSpacing), hi = lo + tickSpacing; const t0 = (ideal - sqrtAt(lo)) * 2n <= sqrtAt(hi) - sqrtAt(lo) ? lo : hi;
  const initSqrtPrice = sqrtAt(t0); const openCapRaw = capRawAt(initSqrtPrice, supply);
  const targetIncreaseBps = targetIncreaseBpsFor(initSqrtPrice, supply, wantGrad); const targetSqrtPrice = targetSqrtFor(initSqrtPrice, targetIncreaseBps);
  /* the curve must reach the target before it runs out of coins, or the pool could never graduate: its top is the first usable tick at or above the target */
  let tu = alignUp(tickIdFromSqrtPrice(toBN(targetSqrtPrice)), tickSpacing); while (sqrtAt(tu) < targetSqrtPrice) tu += tickSpacing;
  if (tu <= t0) throw new RangeError('the curve range is empty'); if (tu >= maxTick || t0 <= minTick) throw new RangeError('the graduation price is outside what the pool supports for this pair');
  const topSqrtPrice = sqrtAt(tu); const sMin = sqrtAt(minTick), sMax = sqrtAt(maxTick);

  const shaped = Array.isArray(weights) && weights.length > 0; const bounds = bandBounds(t0, tu, shaped ? SHAPE_BANDS : 1, tickSpacing); const n = bounds.length - 1;
  const w = (shaped ? resample(weights, n) : [1]).map(x => { const v = BigInt(Math.round(Number(x) * Number(WEIGHT_SCALE))); if (v <= 0n) throw new RangeError('a curve weight must be positive'); return v; });
  const s = bounds.map(sqrtAt);
  /* per unit of k (liquidity = k × weight): coins a band holds, a = (s₁ − s₀)·2⁶⁴ / (s₀ s₁), and pair token it returns sold out, b = (s₁ − s₀) / 2⁶⁴; both kept with PRECISION extra bits */
  let A = 0n, B = 0n; for (let i = 0; i < n; i++) { const d = s[i + 1] - s[i]; A += (w[i] * d * Q64 << PRECISION) / (s[i] * s[i + 1]); B += (w[i] * d << PRECISION) / Q64; }
  /* the balance: bids of B·(1 − fee) below the top and asks of the reserve above it carry the same liquidity L. L = quote·2⁶⁴ / (sU − sMin); reserve = L·(sMax − sU)·2⁶⁴ / (sU·sMax) */
  const keep = BPS - BigInt(Math.round(migrationFeeBps)); const G = (((B * keep) / BPS) * Q64 / (topSqrtPrice - sMin)) * (sMax - topSqrtPrice) * Q64 / (topSqrtPrice * sMax);
  /* coins on the curve + coins in the reserve = what goes into the pool: k·(A + G) = forPool, and a band's liquidity is k × its weight. Divided once per band at full
     precision: k alone is a small number (a few thousand), and rounding it first would move every band by up to a part in a few hundred */
  const denom = A + G; if (denom <= 0n) throw new RangeError('the curve would hold no liquidity');
  const ranges = []; let curveTokens = 0n, raiseRaw = 0n;
  for (let i = 0; i < n; i++) { const range = { lower: bounds[i], upper: bounds[i + 1] }; const liquidity = ((forPool << PRECISION) * w[i]) / denom; if (liquidity <= 0n) throw new RangeError('a curve band would hold no liquidity');
    const tokens = depositX(range, liquidity, t0, initSqrtPrice); const quote = withdrawAmounts(range, liquidity, tu, topSqrtPrice).y; if (tokens > U64_MAX) throw new RangeError('a curve band is too large');
    ranges.push({ ...range, liquidity, tokens, quote }); curveTokens += tokens; raiseRaw += quote; }
  if (curveTokens >= forPool) throw new Error('the curve allocation exceeds the supply');
  /* what the price target itself is worth: the bands below the last one sold out, the last one up to the target */
  const last = ranges[n - 1]; const sLast = s[n - 1]; const thresholdRaw = raiseRaw - last.quote + (targetSqrtPrice > sLast ? (last.liquidity * (targetSqrtPrice - sLast)) / Q64 : 0n);
  const reserveRange = { lower: tu, upper: maxTick }; const reserveLiquidity = askLiquidity(reserveRange, forPool - curveTokens, t0, initSqrtPrice); if (reserveLiquidity <= 0n) throw new Error('the reserve would hold no liquidity');
  const reserveTokens = depositX(reserveRange, reserveLiquidity, t0, initSqrtPrice); const dustRaw = forPool - curveTokens - reserveTokens; if (dustRaw < 0n) throw new Error('the allocation exceeds the supply');
  const migrationFeeRaw = (raiseRaw * BigInt(Math.round(migrationFeeBps))) / BPS; const bidRaw = raiseRaw - migrationFeeRaw; const bidLiq = bidLiquidity({ lower: minTick, upper: tu }, bidRaw, tu, topSqrtPrice);
  return {
    tickSpacing, t0, tu, minTick, maxTick, initSqrtPrice, targetIncreaseBps, targetSqrtPrice, topSqrtPrice, supplyRaw: supply, bagRaw: bag,
    openCapRaw, graduateCapRaw: capRawAt(targetSqrtPrice, supply), shaped, ranges, curveTokens, reserveRange, reserveTokens, reserveLiquidity, dustRaw,
    raiseRaw, thresholdRaw, migrationFeeBps: Math.round(migrationFeeBps), migrationFeeRaw, bidRaw, bidLiquidity: bidLiq,
  };
}

/** The pair token the curve holds, and the coins it has sold, with the pool's price at `sqrtX64`: what a progress bar reads. Pure over a stored plan
 *  (`ranges` as [{ lower, upper, liquidity }]). Rounded down, as a withdrawal would be. */
export function curveAt(ranges, sqrtX64) {
  const p = BigInt(sqrtX64); let quote = 0n, sold = 0n;
  for (const r of ranges) { const a = sqrtAt(r.lower), b = sqrtAt(r.upper), L = BigInt(r.liquidity); const at = p <= a ? a : p >= b ? b : p; if (at === a) continue; quote += (L * (at - a)) / Q64; sold += (L * (at - a) * Q64) / (a * at); }
  return { quote, sold };
}
/** How far the curve has travelled, 0 to 1: the pair token it holds over what it holds at the target. */
export function progressOf(ranges, sqrtX64, thresholdRaw) { const t = BigInt(thresholdRaw); if (t <= 0n) return 0; const q = curveAt(ranges, sqrtX64).quote; return q >= t ? 1 : Number((q * 1_000_000n) / t) / 1e6; }

/** Walk `netRaw` of the pair token (the fee already taken off) into a curve from `fromSqrt`, band by band, as the pool does: { out, used, left, nextSqrt }.
 *  `extra` are ranges beyond the curve (the reserve's asks). A band is constant liquidity: Δy = L·Δ√p / 2⁶⁴ and Δx = L·Δ√p·2⁶⁴ / (√p₀·√p₁).
 *  A model for drawings and estimates (the Curve Studio, a first-buy preview); a trade is always quoted by the SDK against the pool itself. */
export function walkBuy(ranges, fromSqrt, netRaw, extra = []) {
  let p = BigInt(fromSqrt), left = BigInt(netRaw), out = 0n; const all = [...ranges, ...extra].map(r => ({ a: sqrtAt(r.lower), b: sqrtAt(r.upper), L: BigInt(r.liquidity) })).filter(r => r.L > 0n).sort((x, y) => (x.a < y.a ? -1 : 1));
  for (const r of all) { if (left <= 0n) break; if (p >= r.b) continue; if (p < r.a) p = r.a; /* an empty gap costs nothing to cross */
    const room = (r.L * (r.b - p)) / Q64; const take = left < room ? left : room; const next = take === room ? r.b : p + (take * Q64) / r.L; if (next > p) out += (r.L * (next - p) * Q64) / (p * next); left -= take; p = next; }
  return { out, used: BigInt(netRaw) - left, left, nextSqrt: p };
}

/**
 * The drawing the launch studio shows, in the shape solana/curve-preview.mjs has always answered: the curve sampled from the opening to the
 * graduation target (pair token raised on x, price and market cap on y), and what a first buy of a few sizes gets. Display numbers.
 */
export function sampleCurve(plan, { quoteDecimals, quoteUsd, feeBps = 200, points = 40, buysUsd = [100, 1_000, 10_000], graduateUsd = 0, leftoverPct = 0, baseDecimals = 6 } = {}) {
  const supply = Number(plan.supplyRaw) / 10 ** baseDecimals; const ui = (raw, dec) => Number(raw) / 10 ** dec; const price = sq => priceAt(sq, baseDecimals, quoteDecimals);
  const start = price(plan.initSqrtPrice); const thresholdUi = ui(plan.thresholdRaw, quoteDecimals);
  const out = { engine: 'dlmm', quoteDecimals, quoteUsd, feeBps, supply, leftoverPct, start: { price: start, usd: start * quoteUsd, mcap: start * quoteUsd * supply }, threshold: { quote: thresholdUi, usd: thresholdUi * quoteUsd }, points: [], buys: [] };
  const N = Math.max(8, Math.min(120, points)); const row = (q, wk) => { const pr = price(wk.nextSqrt), base = ui(wk.out, baseDecimals); return { q: ui(q, quoteDecimals), base, pct: base / supply, price: pr, usd: pr * quoteUsd, mcap: pr * quoteUsd * supply }; };
  for (let i = 0; i <= N; i++) { const q = (plan.thresholdRaw * BigInt(i)) / BigInt(N); out.points.push(row(q, i === 0 ? { out: 0n, nextSqrt: plan.initSqrtPrice } : walkBuy(plan.ranges, plan.initSqrtPrice, q))); }
  const lastPoint = out.points[out.points.length - 1]; out.end = { pct: lastPoint.pct, price: lastPoint.price, usd: lastPoint.usd, mcap: lastPoint.mcap, quote: lastPoint.q, usdRaised: lastPoint.q * quoteUsd };
  out.graduateUsd = graduateUsd || lastPoint.mcap;
  for (const usd of buysUsd) { /* a buy of `usd` from the very start, the tax taken off the pair token first, as the pool does */
    const raw = BigInt(Math.max(0, Math.round((usd / quoteUsd) * (1 - feeBps / 10_000) * 10 ** quoteDecimals)));
    if (raw > plan.thresholdRaw) { out.buys.push({ usd, overCap: true, tokens: lastPoint.base, pct: lastPoint.pct, price: lastPoint.price, mcap: lastPoint.mcap }); continue; }
    const wk = walkBuy(plan.ranges, plan.initSqrtPrice, raw); const pr = price(wk.nextSqrt), tokens = ui(wk.out, baseDecimals); out.buys.push({ usd, tokens, pct: tokens / supply, price: pr, priceUsd: pr * quoteUsd, mcap: pr * quoteUsd * supply, avgUsd: tokens > 0 ? usd / tokens : 0 }); }
  out.curvePct = Number(plan.curveTokens) / Number(plan.supplyRaw); out.reservePct = Number(plan.reserveTokens) / Number(plan.supplyRaw); out.raise = { quote: ui(plan.raiseRaw, quoteDecimals), usd: ui(plan.raiseRaw, quoteDecimals) * quoteUsd };
  out.locked = { quote: ui(plan.bidRaw, quoteDecimals), usd: ui(plan.bidRaw, quoteDecimals) * quoteUsd }; out.migrationFee = { bps: plan.migrationFeeBps, quote: ui(plan.migrationFeeRaw, quoteDecimals), usd: ui(plan.migrationFeeRaw, quoteDecimals) * quoteUsd };
  return out;
}

/**
 * Where the reserve (the coins the curve does not sell) is deposited. Normally: asks from the top of the curve to the top of the range, at
 * the planned liquidity. The reserve goes in before trading opens; should it ever land after (a server that was held up), and the whole curve
 * was bought and the price pushed above its top meanwhile, the asks start at the first usable tick above the price instead. Either way the
 * deposit is coins only: it never needs the pair token and can never be bought below its range.
 */
export function planReserve({ tu, maxTick, tickSpacing, topSqrtPrice, reserveTokens, reserveLiquidity }, { tick, sqrtPrice }) {
  if (BigInt(sqrtPrice) <= BigInt(topSqrtPrice)) return { range: { lower: tu, upper: maxTick }, liquidity: BigInt(reserveLiquidity), tokens: BigInt(reserveTokens), moved: false };
  const lower = alignDown(tick, tickSpacing) + tickSpacing; if (lower >= maxTick) throw new RangeError('the pool price is above the supported range'); const range = { lower, upper: maxTick };
  const liquidity = askLiquidity(range, reserveTokens, tick, sqrtPrice); if (liquidity <= 0n) throw new Error('the reserve is too small for the range above the price');
  const need = amountsAt(range, liquidity, tick, sqrtPrice); if (!need.amountY.isZero()) throw new Error('the reserve range would need the pair token at the current price'); const tokens = toBig(need.amountX); if (tokens > BigInt(reserveTokens)) throw new Error('the reserve deposit exceeds the reserve');
  return { range, liquidity, tokens, moved: true };
}

const sameRange = (a, b) => Number(a.lower) === Number(b.lower) && Number(a.upper) === Number(b.upper);
const identity = { net: v => BigInt(v), gross: v => BigInt(v) };
/** The slots the locked position is opened with at launch, in order: [0] from the bottom of the range to the graduation tick (the bids of a
 *  graduation that finds the price at or above it, or inside the last usable tick under it), [1] the reserve's asks, [2] from the bottom to one
 *  usable tick under the graduation tick (the bids when the price sits exactly on that boundary, and whatever [0] could not take). Opened up
 *  front so that the graduation transaction itself never has to make room: it is at the size limit of a transaction as it is. */
export const lockRanges = plan => [{ lower: plan.minTick, upper: plan.tu }, { lower: plan.tu, upper: plan.maxTick }, { lower: plan.minTick, upper: plan.tu - plan.tickSpacing }];
/**
 * The graduation migration, as a plan computed from the chain. When the pool's own flag says the target was reached, the curve position holds
 * the pair token buyers paid. The migration withdraws all of it, takes the migration fee, and puts the rest back into the same pool as locked
 * liquidity, in one transaction:
 *   • the price at or above the graduation tick (the curve is sold out): every unit goes in as bids from the bottom of the range up to that tick;
 *   • the price inside the last usable tick under it (where the buy that reaches the target normally ends): the same range, deposited around
 *     the price, with the few coins the curve had left in that tick on its other side. Its liquidity is the smaller of what the pair token and
 *     those coins make, so the pool never offers more coins under the graduation price than the curve itself did; pair token it cannot take
 *     goes in as bids one tick lower;
 *   • the price further down (the target was touched and sellers brought it back before the migration ran): bids from the bottom up to the
 *     usable tick under the price.
 * Coins the curve gives back and the bids' range does not take go to the reserve's asks, ABOVE the graduation price: never back under it. That
 * is what keeps a migration from being gamed: whoever pushes the price down first finds, after it, fewer coins for sale under the graduation
 * price than before, not more, so there is nothing to buy back cheaper.
 * Every amount is capped at exactly what this plan computes: if the price moves between planning and execution the program refuses the whole
 * transaction, nothing happens, and the next attempt plans again. Bids never reach above the price at planning, nor above the graduation tick.
 * `xfer.x` / `xfer.y` are { net(sent) → arrives, gross(mustArrive) → send } for a coin with a toll or a pair token that charges a transfer fee
 * (identity otherwise): what the wallet receives from a withdrawal is net of it, and what a deposit costs is gross of it.
 * @param {{ tickSpacing: number, t0: number, tu: number, minTick: number, maxTick: number }} p.launch
 * @param {{ tick: number, sqrtPrice: bigint }} p.pool
 * @param {{ lower: number, upper: number, unlocked: bigint }[]} p.curveSlots  the curve position's slots, as on chain
 * @param {{ lower: number, upper: number }[]} p.lockSlots                    the locked position's slots, in order
 */
export function planMigration({ launch, pool, curveSlots, lockSlots, feeBps, xfer = {} }) {
  const X = xfer.x || identity, Y = xfer.y || identity; const { tickSpacing: spacing, t0, tu, minTick, maxTick } = launch; const tick = Number(pool.tick), sqrtPrice = BigInt(pool.sqrtPrice);
  if (!curveSlots.length || Number(curveSlots[0].lower) !== t0 || Number(curveSlots[curveSlots.length - 1].upper) !== tu) throw new Error('the curve position does not match the launch');
  const base = { tick, sqrtPrice }; const live = curveSlots.filter(sl => BigInt(sl.unlocked) > 0n);
  if (!live.length) return { ...base, alreadyMigrated: true, removedQuote: 0n, removedTokens: 0n, receivedQuote: 0n, receivedTokens: 0n, feeRaw: 0n, feeSent: 0n, bidRaw: 0n, expand: [], deposits: [], maxTokens: 0n, maxQuote: 0n };
  let removedQuote = 0n, removedTokens = 0n; for (const sl of live) { const a = withdrawAmounts(sl, sl.unlocked, tick, sqrtPrice); removedQuote += a.y; removedTokens += a.x; }
  const receivedQuote = Y.net(removedQuote), receivedTokens = X.net(removedTokens); /* what the platform's accounts hold after the withdrawal (one transfer of each) */
  const feeSent = (receivedQuote * BigInt(Math.round(feeBps))) / BPS; /* leaves the platform for the vault; the vault receives it net of the pair token's own transfer fee, if it has one */
  /* what can ARRIVE in the pool from what is on hand: a deposit is one transfer of each asset, charged that asset's own transfer fee once */
  let quoteLeft = Y.net(receivedQuote - feeSent), tokensLeft = X.net(receivedTokens); const wanted = [];
  const take = (range, liquidity, kind) => { if (liquidity <= 0n) return; const need = amountsAt(range, liquidity, tick, sqrtPrice); const tokens = toBig(need.amountX), quote = toBig(need.amountY);
    /* the whole design rests on these deposits holding only what they are meant to hold, within what is on hand */
    if (kind === 'ask' && quote !== 0n) throw new Error('an ask range would need the pair token at the current price'); if (kind === 'bid' && tokens !== 0n) throw new Error('a bid range would need coins at the current price');
    if (tokens > tokensLeft || quote > quoteLeft) throw new Error('a deposit exceeds what the withdrawal returns'); if (quote > 0n && range.upper > tu) throw new Error('bids may not extend above the graduation tick');
    tokensLeft -= tokens; quoteLeft -= quote; wanted.push({ range, liquidity, tokens, quote }); };
  const below = alignDown(tick, spacing); const onBoundary = below === tick && sqrtAt(below) === sqrtPrice;
  if (tick >= tu) take({ lower: minTick, upper: tu }, bidLiquidity({ lower: minTick, upper: tu }, quoteLeft, tick, sqrtPrice), 'bid'); /* the usual case after a strong last buy: the curve is sold out, the price at or above its top */
  else if (below === tu - spacing && !onBoundary) { /* inside the last usable tick under the top: where the buy that reaches the target normally ends */
    const range = { lower: minTick, upper: tu }; let liquidity = 0n; try { liquidity = toBig(getLiquidityFromAmounts({ maxTokenX: toBN(tokensLeft), maxTokenY: toBN(quoteLeft), tickLowerId: range.lower, tickUpperId: range.upper, tickCurrentId: tick, currentSqrtPrice: toBN(sqrtPrice) })); } catch (e) { if (e?.code !== PoolErrorCode.LiquidityIsZero) throw e; }
    take(range, liquidity, 'both');
    if (quoteLeft > 0n) { const under = { lower: minTick, upper: below }; take(under, bidLiquidity(under, quoteLeft, tick, sqrtPrice), 'bid'); } /* the curve's last tick was thinner than the bids: the rest of the pair token stands one tick lower */
  } else { /* the target was touched and the price fell back before the migration ran: bids up to the usable tick under the price */
    if (below <= minTick) throw new Error('the pool price is below the supported range'); const range = { lower: minTick, upper: below }; take(range, bidLiquidity(range, quoteLeft, tick, sqrtPrice), 'bid'); }
  if (tokensLeft > 0n) { const asks = { lower: tu, upper: maxTick }; take(asks, askLiquidity(asks, tokensLeft, tick, sqrtPrice), 'ask'); } /* coins the curve gave back join the reserve's asks, above the graduation price */
  const expand = [], deposits = []; let tokens = 0n, bidRaw = 0n;
  for (const want of wanted) { let slot = lockSlots.findIndex(sl => sameRange(sl, want.range)); if (slot < 0) { slot = lockSlots.length + expand.length; expand.push(want.range); } deposits.push({ slot, range: want.range, liquidity: want.liquidity, tokens: want.tokens, quote: want.quote }); tokens += want.tokens; bidRaw += want.quote; }
  deposits.sort((a, b) => a.slot - b.slot); const maxTokens = tokens > 0n ? X.gross(tokens) : 0n, maxQuote = bidRaw > 0n ? Y.gross(bidRaw) : 0n;
  if (maxTokens > receivedTokens || maxQuote > receivedQuote - feeSent) throw new Error('the deposits cost more than the withdrawal returns');
  return { ...base, alreadyMigrated: false, removedQuote, removedTokens, receivedQuote, receivedTokens, feeRaw: feeSent, feeSent, bidRaw, askTokens: tokens, expand, deposits, maxTokens, maxQuote };
}

/** A plan as plain JSON (BigInts as decimal strings), for the launch record; and back. */
export function planToJson(plan) { const s = v => v.toString(); return { v: 1, tickSpacing: plan.tickSpacing, t0: plan.t0, tu: plan.tu, minTick: plan.minTick, maxTick: plan.maxTick, initSqrtPrice: s(plan.initSqrtPrice), targetBps: plan.targetIncreaseBps, targetSqrtPrice: s(plan.targetSqrtPrice), topSqrtPrice: s(plan.topSqrtPrice), supplyRaw: s(plan.supplyRaw), bagRaw: s(plan.bagRaw), shaped: Boolean(plan.shaped),
  ranges: plan.ranges.map(r => [r.lower, r.upper, s(r.liquidity), s(r.tokens)]), curveTokens: s(plan.curveTokens), reserveTokens: s(plan.reserveTokens), reserveLiquidity: s(plan.reserveLiquidity), dustRaw: s(plan.dustRaw), raiseRaw: s(plan.raiseRaw), thresholdRaw: s(plan.thresholdRaw), migrationFeeBps: plan.migrationFeeBps, migrationFeeRaw: s(plan.migrationFeeRaw), bidRaw: s(plan.bidRaw) }; }
export function planFromJson(j) { const b = v => BigInt(v ?? 0); return { tickSpacing: Number(j.tickSpacing), t0: Number(j.t0), tu: Number(j.tu), minTick: Number(j.minTick), maxTick: Number(j.maxTick), initSqrtPrice: b(j.initSqrtPrice), targetIncreaseBps: Number(j.targetBps), targetSqrtPrice: b(j.targetSqrtPrice), topSqrtPrice: b(j.topSqrtPrice ?? sqrtAt(Number(j.tu))), supplyRaw: b(j.supplyRaw), bagRaw: b(j.bagRaw), shaped: Boolean(j.shaped),
  ranges: (j.ranges || []).map(r => ({ lower: Number(r[0]), upper: Number(r[1]), liquidity: b(r[2]), tokens: b(r[3]) })), curveTokens: b(j.curveTokens), reserveRange: { lower: Number(j.tu), upper: Number(j.maxTick) }, reserveTokens: b(j.reserveTokens), reserveLiquidity: b(j.reserveLiquidity), dustRaw: b(j.dustRaw), raiseRaw: b(j.raiseRaw), thresholdRaw: b(j.thresholdRaw), migrationFeeBps: Number(j.migrationFeeBps || 0), migrationFeeRaw: b(j.migrationFeeRaw), bidRaw: b(j.bidRaw) }; }
