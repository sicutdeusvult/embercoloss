// Curve Studio (ui.64): the drawing the launch studio shows is the SDK's own curve, sampled. Nothing here is an approximation of the
// program: the points come from the same `curveFor` the launch sends on-chain, walked with the SDK's swap math
// (`calculateQuoteToBaseFromAmountIn`), so "$1K buys 20.2% of the supply and leaves the price at $0.0000061" is what the pool would do.
//   sampleCurve(params, opts)   → { points: [{ q, base, price, usd, mcap, pct }], buys: [{ usd, tokens, pct, price, mcap }], ... }
//     q      quote raised so far (ui units), from 0 to the migration threshold
//     base   tokens sold so far (ui units), pct = share of the total supply
//     price  quote per token; usd = price × quoteUsd; mcap = usd × total supply
// Pure: no RPC. The route in server.mjs builds `params` with curveFor and caches by input.
import BN from 'bn.js';
import { quoteToBaseFromAmountIn as calculateQuoteToBaseFromAmountIn, getPriceFromSqrtPrice } from './dbc-sdk.mjs'; /* ui.257: the curve math lives under ./math on SDK 2.0 */
const TOTAL_SUPPLY = Number(process.env.SOLANA_TOTAL_SUPPLY || 1_000_000_000); // the same figure as dbc.mjs SOLANA_ECON.totalSupply (not imported: dbc.mjs imports this file)

const BASE_DEC = 6;
const numBN = (bn, dec) => Number(bn.toString()) / 10 ** dec;
/** Price (quote per token) at a sqrt price, as a plain number. */
export function priceAt(sqrtPrice, quoteDecimals) { return Number(getPriceFromSqrtPrice(sqrtPrice, BASE_DEC, quoteDecimals).toString()); }
/** Walk `amountInRaw` quote (fee already removed) into the curve from its start: tokens out and the sqrt price after. */
function walk(params, amountInRaw) {
  const stop = params.curve[params.curve.length - 1].sqrtPrice;
  const r = calculateQuoteToBaseFromAmountIn({ curve: params.curve }, params.sqrtStartPrice, new BN(amountInRaw.toString()), stop);
  return { baseOut: new BN(r.outputAmount.toString()), nextSqrtPrice: new BN(r.nextSqrtPrice.toString()), amountLeft: new BN((r.amountLeft ?? 0).toString()) };
}
export function sampleCurve(params, { quoteDecimals, quoteUsd, feeBps = 200, points = 40, buysUsd = [100, 1_000, 10_000], graduateUsd = 0, airdropPct = 0 } = {}) {
  const supply = TOTAL_SUPPLY; const threshold = new BN(params.migrationQuoteThreshold.toString()); const thresholdUi = numBN(threshold, quoteDecimals);
  const startPrice = priceAt(new BN(params.sqrtStartPrice.toString()), quoteDecimals);
  const out = { quoteDecimals, quoteUsd, feeBps, supply, leftoverPct: airdropPct, start: { price: startPrice, usd: startPrice * quoteUsd, mcap: startPrice * quoteUsd * supply }, threshold: { quote: thresholdUi, usd: thresholdUi * quoteUsd }, points: [], buys: [] };
  const N = Math.max(8, Math.min(120, points));
  for (let i = 0; i <= N; i++) {
    const q = threshold.muln(i).divn(N); const w = i === 0 ? { baseOut: new BN(0), nextSqrtPrice: new BN(params.sqrtStartPrice.toString()) } : walk(params, q);
    const price = priceAt(w.nextSqrtPrice, quoteDecimals); const base = numBN(w.baseOut, BASE_DEC);
    out.points.push({ q: numBN(q, quoteDecimals), base, pct: base / supply, price, usd: price * quoteUsd, mcap: price * quoteUsd * supply });
  }
  const last = out.points[out.points.length - 1]; out.end = { pct: last.pct, price: last.price, usd: last.usd, mcap: last.mcap, quote: last.q, usdRaised: last.q * quoteUsd };
  out.graduateUsd = graduateUsd || last.mcap;
  for (const usd of buysUsd) { // a buy of `usd` from the very start, the tax taken off the quote first, as the program does
    const gross = usd / quoteUsd; const net = gross * (1 - feeBps / 10_000); const raw = new BN(Math.max(0, Math.round(net * 10 ** quoteDecimals)).toString());
    if (raw.gt(threshold)) { out.buys.push({ usd, overCap: true, tokens: last.base, pct: last.pct, price: last.price, mcap: last.mcap }); continue; }
    const w = walk(params, raw); const price = priceAt(w.nextSqrtPrice, quoteDecimals); const tokens = numBN(w.baseOut, BASE_DEC);
    out.buys.push({ usd, tokens, pct: tokens / supply, price, priceUsd: price * quoteUsd, mcap: price * quoteUsd * supply, avgUsd: tokens > 0 ? usd / tokens : 0 });
  }
  return out;
}
