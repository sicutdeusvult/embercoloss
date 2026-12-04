// The DBC program's OWN token-supply check, in BigInt, so a config is fitted to it BEFORE it is sent (no RPC, no guessing).
//
// create_config (process_create_config.rs) recomputes, from migrationQuoteThreshold + sqrtStartPrice + curve, how much base the curve
// sells before migration (swap_base_amount), the 25%-or-curve-max buffer on it, and how much base the migrated DAMM v2 pool needs
// (migration_base_amount), then requires
//   swap_base_amount + migration_base_amount + vesting        <= post_migration_token_supply
//   post_migration_token_supply                               <= pre_migration_token_supply
//   swap_base_amount_buffer + migration_base_amount + vesting <= pre_migration_token_supply
// or answers 6020 InvalidTokenSupply. The SDK's buildCurveWithMarketCap sizes the curve so that its own version of that sum is EXACTLY
// the supply (margin 0), and its version differs from the program's by rounding: the program CEILS the migration quote amount
// (threshold × (100 − migration fee) / 100, state/config.rs get_migration_quote_amount, Rounding::Up) where SDK 1.5.x floors it,
// so with a migration fee on, the program's migration_base_amount is a hair larger than the SDK's and the sum overshoots the supply
// whenever threshold × (100 − fee) is not a multiple of 100. The overshoot is proportional to the migration base amount, so it bites
// hardest on pairs whose threshold is a small number of raw units (WBTC: 0.1 BTC = 10,676,441 units, one unit of ceil = 24M base
// units over the supply) and a $1 cap nudge only helps by luck (one rebuilt curve in ten lands on a multiple of 10). fitCurveToProgram
// RAISES the threshold by the few raw units that make the program's sum fit (a higher migration price needs a hair less base in the
// migrated pool; the buffer is the curve's maximum and does not move): a hair later graduation, for WBTC one unit is $0.0008, for SOL
// $0.0000002, which every other check tolerates. Lowering it would make things worse (less quote at a lower price needs MORE base).
// Every function below mirrors the Rust of the same name (curve.rs, params/liquidity_distribution.rs, state/config.rs,
// migration_handler/concentrated_liquidity.rs), rounding included.
export const MIN_SQRT_PRICE = 4295048016n;
export const MAX_SQRT_PRICE = 79226673521066979257578248091n;
const Q128 = 1n << 128n; const SWAP_BUFFER_PERCENTAGE = 25n;
const big = v => typeof v === 'bigint' ? v : BigInt(typeof v === 'object' && v !== null && typeof v.toString === 'function' ? v.toString(10) : String(v));
const divCeil = (a, b) => { const q = a / b; return q * b === a ? q : q + 1n; };
/** Δa = L (√P_upper − √P_lower) / (√P_upper √P_lower) */
export function deltaAmountBase(lower, upper, liquidity, roundUp) { const num = liquidity * (upper - lower); const den = lower * upper; return roundUp ? divCeil(num, den) : num / den; }
/** Δb = L (√P_upper − √P_lower) */
export function deltaAmountQuote(lower, upper, liquidity, roundUp) { const prod = liquidity * (upper - lower); return roundUp ? divCeil(prod, Q128) : prod >> 128n; }
/** √P' = √P + Δy / L (quote in, rounding down) */
export const nextSqrtPriceFromQuoteIn = (sqrtPrice, liquidity, amount) => sqrtPrice + ((amount << 128n) / liquidity);
/** get_migration_threshold_price: the sqrt price at which the curve has raised `threshold` quote. */
export function migrationThresholdPrice(threshold, sqrtStart, curve) {
  let next = sqrtStart; const total = deltaAmountQuote(next, curve[0].sqrtPrice, curve[0].liquidity, true);
  if (total > threshold) return nextSqrtPriceFromQuoteIn(next, curve[0].liquidity, threshold);
  let left = threshold - total; next = curve[0].sqrtPrice;
  for (let i = 1; i < curve.length; i++) { const max = deltaAmountQuote(next, curve[i].sqrtPrice, curve[i].liquidity, true); if (max > left) { next = nextSqrtPriceFromQuoteIn(next, curve[i].liquidity, left); left = 0n; break; } left -= max; next = curve[i].sqrtPrice; }
  if (left !== 0n) throw new Error('NotEnoughLiquidity: the curve cannot raise the migration threshold');
  return next;
}
/** get_base_token_for_swap: base sold from sqrtStart up to sqrtMigration (each segment rounded up). */
export function baseTokenForSwap(sqrtStart, sqrtMigration, curve) {
  let total = 0n;
  for (let i = 0; i < curve.length; i++) { const lower = i === 0 ? sqrtStart : curve[i - 1].sqrtPrice; if (curve[i].sqrtPrice > sqrtMigration) { total += deltaAmountBase(lower, sqrtMigration, curve[i].liquidity, true); break; } total += deltaAmountBase(lower, curve[i].sqrtPrice, curve[i].liquidity, true); }
  return total;
}
/** get_migration_quote_amount: what the migrated pool receives after the migration fee, CEILED (the SDK floors: that is the whole bug). */
export const migrationQuoteAmount = (threshold, feePct) => divCeil(threshold * BigInt(100 - Number(feePct || 0)), 100n);
/** DAMM v2 (concentrated) handler: L = Δquote << 128 / (√P_mig − √P_min), then base = L (√P_max − √P_mig) / (√P_max √P_mig) rounded up. */
export function migrationBaseAmount(quoteAmount, sqrtMigration) { const liquidity = (quoteAmount << 128n) / (sqrtMigration - MIN_SQRT_PRICE); return deltaAmountBase(sqrtMigration, MAX_SQRT_PRICE, liquidity, true); }
/** DAMM v2 COMPOUNDING handler (ui.143 Self-deepening): constant product, base = quote / price = (Δquote << 128) / √P_mig² rounded up
 *  (migration_handler/compounding_liquidity.rs get_constant_product_base_from_quote). A hair less base than the concentrated handler asks. */
export function migrationBaseAmountCompounding(quoteAmount, sqrtMigration) { return divCeil(quoteAmount << 128n, sqrtMigration * sqrtMigration); }
const isqrt = n => { if (n < 0n) throw new Error('isqrt'); if (n < 2n) return n; let x = BigInt(Math.floor(Math.sqrt(Number(n)))); while (x * x > n) x -= 1n; while ((x + 1n) * (x + 1n) <= n) x += 1n; return x; };
export const DAMM_V2_COMPOUNDING_DEAD_LIQUIDITY = 100n << 64n;
/** compounding_liquidity.rs validate_initial_pool_information, run by create_config on a Compounding config: after the 0.2% protocol
 *  migration fee on each side, the pool's opening √price (ceil-sqrt of quote << 128 / base) must sit within 1% of the curve's migration
 *  √price, and its liquidity (floor-sqrt × base) must exceed the dead liquidity locked in every compounding pool. Pure. */
export function compoundingInitialCheck(migBase, quoteAmount, sqrtMigration, protocolBps = 20n) {
  const a = migBase - migBase * protocolBps / 10_000n, b = quoteAmount - quoteAmount * protocolBps / 10_000n;
  const s1 = isqrt(divCeil(b << 128n, a)), s2 = isqrt((b << 128n) / a); const liquidity = s2 * a;
  const diff = s1 > sqrtMigration ? s1 - sqrtMigration : sqrtMigration - s1; const max = s1 > sqrtMigration ? s1 : sqrtMigration;
  return { ok: s1 >= MIN_SQRT_PRICE && s1 <= MAX_SQRT_PRICE && liquidity > DAMM_V2_COMPOUNDING_DEAD_LIQUIDITY && diff * 100n <= max, sqrtPrice: s1, liquidity, diffBps: max > 0n ? Number(diff * 10_000n / max) : 0 };
}
export function swapAmountWithBuffer(swapBase, sqrtStart, curve) { const buffered = swapBase * SWAP_BUFFER_PERCENTAGE / 100n + swapBase; const max = baseTokenForSwap(sqrtStart, MAX_SQRT_PRICE, curve); return buffered < max ? buffered : max; }
const normCurve = curve => (curve || []).map(p => ({ sqrtPrice: big(p.sqrtPrice), liquidity: big(p.liquidity) }));
const vestingTotal = v => { if (!v) return 0n; const per = big(v.amountPerPeriod ?? 0), n = big(v.numberOfPeriod ?? 0), cliff = big(v.cliffUnlockAmount ?? 0); return per * n + cliff; };
/** The program's verdict on a config's supply, from the SDK's config params. `excess` is how many base units the program's sum is over the supply (0 when it fits). */
export function programSupplyCheck(cfg) {
  const threshold = big(cfg.migrationQuoteThreshold), sqrtStart = big(cfg.sqrtStartPrice), curve = normCurve(cfg.curve); const feePct = Number(cfg.migrationFee?.feePercentage || 0);
  const pre = big(cfg.tokenSupply?.preMigrationTokenSupply ?? 0), post = big(cfg.tokenSupply?.postMigrationTokenSupply ?? 0); const vesting = vestingTotal(cfg.lockedVesting);
  const sqrtMigration = migrationThresholdPrice(threshold, sqrtStart, curve); if (sqrtMigration >= MAX_SQRT_PRICE) throw new Error('InvalidCurve: migration price at the top of the curve');
  const compounding = Number(cfg.migratedPoolFee?.collectFeeMode ?? 0) === 2; // ui.143: the migrated pool's handler decides how much base it needs
  const swapBase = baseTokenForSwap(sqrtStart, sqrtMigration, curve); const quoteAmount = migrationQuoteAmount(threshold, feePct); const migBase = compounding ? migrationBaseAmountCompounding(quoteAmount, sqrtMigration) : migrationBaseAmount(quoteAmount, sqrtMigration);
  const buffer = swapAmountWithBuffer(swapBase, sqrtStart, curve); const withBuffer = buffer + migBase + vesting, noBuffer = swapBase + migBase + vesting;
  const fixed = pre > 0n; const ok = !fixed || (noBuffer <= post && post <= pre && withBuffer <= pre);
  const excess = !fixed ? 0n : [withBuffer - pre, noBuffer - post].reduce((a, b) => (b > a ? b : a), 0n);
  const compoundingCheck = compounding ? compoundingInitialCheck(migBase, quoteAmount, sqrtMigration) : null;
  return { ok: ok && (!compoundingCheck || compoundingCheck.ok), excess, threshold, sqrtMigration, swapBase, buffer, migrationQuote: quoteAmount, migrationBase: migBase, withBuffer, noBuffer, pre, post, compounding, compoundingCheck };
}
/** Raise migrationQuoteThreshold by the fewest raw units that make the program's sum fit the supply (a higher threshold means a higher
 *  migration price, so the migrated pool needs a hair less base; the buffer is the curve's maximum and does not move). Returns
 *  { params, check, moved }: `params` is a copy of the SDK config params with the fitted threshold (same BN class as the input), `moved` how
 *  many units it went up (0 when the SDK's own params already pass). Throws when nothing within `maxSteps` units fits, which no curve the
 *  studio builds does: every failing one above fits at +1. */
export function fitCurveToProgram(cfg, { maxSteps = 1000 } = {}) {
  const first = programSupplyCheck(cfg); if (first.ok) return { params: cfg, check: first, moved: 0n };
  for (let d = 1n; d <= BigInt(maxSteps); d++) {
    const threshold = first.threshold + d; const check = programSupplyCheck({ ...cfg, migrationQuoteThreshold: threshold }); if (!check.ok) continue;
    const BNc = cfg.migrationQuoteThreshold?.constructor; const fitted = typeof cfg.migrationQuoteThreshold === 'bigint' ? threshold : BNc && typeof cfg.migrationQuoteThreshold?.toString === 'function' && BNc.name === 'BN' ? new BNc(threshold.toString(10)) : threshold;
    return { params: { ...cfg, migrationQuoteThreshold: fitted }, check, moved: d };
  }
  throw new Error(`cannot fit the curve to the program's supply check (${first.excess} base units over the supply, nothing within ${maxSteps} threshold units fits)`);
}
