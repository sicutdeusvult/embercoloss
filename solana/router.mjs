// Single-transaction routed buys for Solana markets: SOL, USDC or any Jupiter token → the pair token (a Jupiter exact-in leg)
// → the market buy (the DBC curve), composed into ONE versioned transaction the wallet signs once.
//
// 🧭 ui.302: the route the page quoted is the route the wallet gets, or the buy is refused. The page's estimate is Jupiter's best
// route for the leg (no account cap) and the curve's answer to it. The composed transaction has to fit 1232 bytes next to the
// curve buy, so the leg is quoted down a ladder of account caps (64, 40, 28, 20 direct) and the FIRST rung that both fits and
// still delivers the page's minimum wins; a rung whose leg is poorer than that is skipped, never signed. Before this the leg was
// quoted once at 24 accounts and whatever it found went into the curve: a $10 SOL → tKalshi leg found a thin order book 40% off
// the market, the page's "min 1.67M" was never on chain, and the wallet received 1.0M. Now the leg takes HALF the slippage
// budget (its guaranteed minimum is what the curve is told to spend; any pair token above it is change that stays in the
// wallet) and the curve leg is told the page's own minimum, so the number the page shows is the number the chain enforces.
// When no rung can and the engine offers one, the buy goes to Jupiter end to end (Jupiter routes into the pools itself; no
// cashback on that route); otherwise the buy is refused with the shortfall in the message, and the page says to pay with the
// pair token directly.
import { PublicKey, TransactionMessage, VersionedTransaction, TransactionInstruction, ComputeBudgetProgram } from '@solana/web3.js';
import { solanaConnection, jupFetch } from './dbc.mjs';

const JUP = '/swap/v1'; // resolved by jupFetch (api.jup.ag with JUPITER_API_KEY, else lite-api)
export const MAX_TX_BYTES = 1232;
/** The account caps the leg is quoted at, best route first; the last rung is Jupiter's smallest (one hop, 20 accounts). */
export const ROUTE_LADDER = Object.freeze([{ maxAccounts: 64 }, { maxAccounts: 40 }, { maxAccounts: 28 }, { maxAccounts: 20, direct: true }]);
/** The Jupiter leg's slippage: half the trader's budget (at least 25 bps), so the curve leg keeps room to land the page's minimum. */
export const legSlippageBps = s => { const b = Math.max(10, Math.round(Number(s) || 300)); return Math.min(b, Math.max(25, Math.ceil(b / 2))); };
/** The page's "min": the curve's expected output for the best leg, less the whole slippage. The chain is told exactly this. */
export const promiseOut = (expectedOut, s) => BigInt(expectedOut) * BigInt(10_000 - Math.min(9_999, Number(s) || 0)) / 10_000n;
/** The least pair token a rung may guarantee the curve: the best leg's quote less the whole slippage (the cheap pre-check). */
export const legFloor = (bestQuote, s) => BigInt(bestQuote) * BigInt(10_000 - Math.min(9_999, Number(s) || 0)) / 10_000n;
/** How far `got` falls short of `expected`, in basis points (0 when it does not). */
export const shortfallBps = (expected, got) => { const e = BigInt(expected || 0), g = BigInt(got || 0); return e > 0n && g < e ? Number((e - g) * 10_000n / e) : 0; };

const ixFromJup = ix => new TransactionInstruction({ programId: new PublicKey(ix.programId), keys: ix.accounts.map(a => ({ pubkey: new PublicKey(a.pubkey), isSigner: a.isSigner, isWritable: a.isWritable })), data: Buffer.from(ix.data, 'base64') });
export async function loadAlts(addresses) { const conn = solanaConnection(); const out = []; for (const a of addresses || []) { const r = await conn.getAddressLookupTable(new PublicKey(a)); if (r.value) out.push(r.value); } return out; }
const platformAltAddresses = () => String(process.env.SOLANA_ROUTER_ALT || '').split(',').map(x => x.trim()).filter(Boolean);
const labelsOf = q => (q?.routePlan || []).map(r => r.swapInfo?.label).filter(Boolean);

/** The quote URL for a leg: Jupiter's best route when `maxAccounts` is 0, else capped (and one hop only when `direct`). */
export function legQuotePath({ inputMint, outputMint, amountIn, slippageBps, maxAccounts = 0, direct = false }) {
  return `${JUP}/quote?inputMint=${inputMint}&outputMint=${outputMint}&amount=${amountIn}&slippageBps=${slippageBps}&restrictIntermediateTokens=true${maxAccounts ? `&maxAccounts=${maxAccounts}` : ''}${direct ? '&onlyDirectRoutes=true' : ''}`;
}
/** Jupiter exact-in quote: how much `outputMint` does `amountIn` of `inputMint` buy, best route (no cap) or within a cap. */
export async function jupiterExactInQuote({ inputMint, outputMint, amountIn, slippageBps, maxAccounts = 0, direct = false, fetchJup = jupFetch }) {
  const q = await fetchJup(legQuotePath({ inputMint, outputMint, amountIn, slippageBps, maxAccounts, direct }));
  if (!q || q.error || !q.outAmount) throw new Error(`Jupiter quote failed: ${q?.error || 'no route'}`);
  return { outAmount: String(q.outAmount), minOut: String(q.otherAmountThreshold || q.outAmount), route: labelsOf(q), raw: q };
}
/** The leg's instructions for a quote Jupiter gave: setup, the swap, cleanup, and the lookup tables they need. */
async function jupiterLegInstructions({ owner, quote, fetchJup = jupFetch }) {
  const ins = await fetchJup(`${JUP}/swap-instructions`, { method: 'POST', body: JSON.stringify({ quoteResponse: quote, userPublicKey: owner, wrapAndUnwrapSol: true, dynamicComputeUnitLimit: false }) });
  if (!ins || ins.error || !ins.swapInstruction) throw new Error(`Jupiter swap-instructions failed: ${ins?.error || 'unknown'}`);
  return { instructions: [...(ins.setupInstructions || []).map(ixFromJup), ixFromJup(ins.swapInstruction), ...(ins.cleanupInstruction ? [ixFromJup(ins.cleanupInstruction)] : [])], alts: ins.addressLookupTableAddresses || [] };
}

/** The sentence the page shows when no route is good enough: the shortfall when the trouble is price, the size when it is bytes. */
export function refusalText(tried, { inputTicker = 'that token', quoteTicker = 'the pair token' } = {}) {
  const poor = tried.filter(t => t.why === 'poor').map(t => t.shortBps); const sized = tried.some(t => t.why === 'size');
  if (poor.length) { const best = Math.min(...poor); return `The one-transaction route is ${(best / 100).toFixed(1)}% worse than the market right now: next to the curve buy Jupiter only finds thin liquidity from ${inputTicker} to ${quoteTicker}. Pay with ${quoteTicker} directly, or buy ${quoteTicker} first.`; }
  if (sized) return `The route from ${inputTicker} does not fit in one transaction right now. Pay with ${quoteTicker} directly, or buy ${quoteTicker} first.`;
  return `Jupiter has no route from ${inputTicker} to ${quoteTicker} right now. Pay with ${quoteTicker} directly.`;
}

/**
 * Build ONE transaction: [compute budget] + Jupiter exact-in (input → pair token) + market buy (pair token → coin).
 * `buildBuyIxs(quoteAmountRaw, { minimumAmountOut })` must return { instructions, expectedOut, alts?, signers?, cashback?, referral?, fill? }
 * for the engine; `minimumAmountOut` is the page's minimum, which the engine's buy is told instead of its own (it may only raise it).
 * `direct({ slippageBps, minOut })`, when given, builds the engine's Jupiter end-to-end transaction ({ transaction, outAmount, minimumAmountOut?, route? })
 * and is the fallback when no rung of the ladder delivers the page's minimum. Everything else is injectable for the tests.
 */
export async function buildRoutedBuy({ owner, inputMint, quoteMint, amountIn, slippageBps = 300, buildBuyIxs, direct = null, inputTicker = '', quoteTicker = 'the pair token', fetchJup = jupFetch, loadTables = loadAlts, latestBlockhash = null, ladder = ROUTE_LADDER, log = () => {} }) {
  const s = Math.min(5_000, Math.max(10, Math.round(Number(slippageBps) || 300))); const sj = legSlippageBps(s); const payer = new PublicKey(owner);
  // 1. the page's quote: Jupiter's best leg, and the curve's answer to it (the probe also runs the guard check, so a refusal comes before any signature)
  const best = await jupiterExactInQuote({ inputMint, outputMint: quoteMint, amountIn, slippageBps: s, fetchJup });
  const probe = await buildBuyIxs(best.outAmount, {});
  const promise = promiseOut(probe.expectedOut, s); const floor = legFloor(best.outAmount, s);
  const tried = []; let platformAlts = null, bh = null;
  // 2. the ladder: the first rung that fits AND delivers the promise
  for (const rung of ladder) {
    const at = { maxAccounts: rung.maxAccounts, direct: Boolean(rung.direct) };
    let leg; try { leg = await jupiterExactInQuote({ inputMint, outputMint: quoteMint, amountIn, slippageBps: sj, maxAccounts: rung.maxAccounts, direct: rung.direct, fetchJup }); } catch (e) { tried.push({ ...at, why: 'no route', note: String(e?.message || e).slice(0, 80) }); continue; }
    if (BigInt(leg.minOut) < floor) { tried.push({ ...at, why: 'poor', shortBps: shortfallBps(best.outAmount, leg.outAmount), route: leg.route }); continue; }
    const buy = await buildBuyIxs(leg.minOut, { minimumAmountOut: promise.toString() });
    if (BigInt(buy.expectedOut) < promise) { tried.push({ ...at, why: 'poor', shortBps: shortfallBps(probe.expectedOut, buy.expectedOut), route: leg.route }); continue; }
    let ins; try { ins = await jupiterLegInstructions({ owner, quote: leg.raw, fetchJup }); } catch (e) { tried.push({ ...at, why: 'no route', note: String(e?.message || e).slice(0, 80) }); continue; }
    platformAlts ??= await loadTables(platformAltAddresses()); bh ??= await (latestBlockhash ? latestBlockhash() : solanaConnection().getLatestBlockhash('confirmed'));
    const alts = [...(await loadTables(ins.alts)), ...(buy.alts || []), ...platformAlts];
    const instructions = [ComputeBudgetProgram.setComputeUnitLimit({ units: 900_000 }), ...ins.instructions, ...buy.instructions];
    let bytes; try { const msg = new TransactionMessage({ payerKey: payer, recentBlockhash: bh.blockhash, instructions }).compileToV0Message(alts); const tx = new VersionedTransaction(msg); if (buy.signers?.length) tx.sign(buy.signers); bytes = tx.serialize(); } catch (e) { tried.push({ ...at, why: 'size', note: String(e?.message || e).slice(0, 80) }); continue; }
    if (bytes.length > MAX_TX_BYTES) { tried.push({ ...at, why: 'size', bytes: bytes.length }); continue; }
    log(`[router] ${inputTicker || inputMint.slice(0, 4)} → ${quoteTicker}: ${rung.maxAccounts} accounts, ${bytes.length} bytes, leg ${leg.route.join(' › ')}${tried.length ? ` after ${tried.map(t => `${t.maxAccounts}:${t.why}`).join(' ')}` : ''}`);
    return { transaction: Buffer.from(bytes).toString('base64'), versioned: true, via: 'composed', quoteAmount: leg.minOut, expectedQuote: best.outAmount, legQuote: leg.outAmount, expectedOut: String(buy.expectedOut), minimumAmountOut: promise.toString(), quote: { amountOut: String(buy.expectedOut), minimumAmountOut: promise.toString() }, route: [...leg.route, 'market'], legRoute: leg.route, bestRoute: best.route, maxAccounts: rung.maxAccounts, legSlippageBps: sj, compact: Boolean(rung.direct), bytes: bytes.length, lastValidBlockHeight: bh.lastValidBlockHeight, tried, cashback: buy.cashback ?? null, referral: buy.referral ?? '', fill: buy.fill ?? null };
  }
  // 3. the fallback: Jupiter end to end, when the engine offers it and Jupiter's own route still lands the promise
  if (direct) {
    try { const d = await direct({ slippageBps: s, minOut: promise.toString() });
      if (d?.transaction && BigInt(d.outAmount || 0) >= promise) { log(`[router] ${inputTicker || inputMint.slice(0, 4)} → ${quoteTicker}: Jupiter end to end (${(d.route || []).join(' › ')}) after ${tried.map(t => `${t.maxAccounts}:${t.why}`).join(' ')}`); const min = String(d.minimumAmountOut || promiseOut(d.outAmount, s)); return { transaction: d.transaction, versioned: true, via: 'jupiter', quoteAmount: '0', expectedQuote: best.outAmount, legQuote: '0', expectedOut: String(d.outAmount), minimumAmountOut: min, quote: { amountOut: String(d.outAmount), minimumAmountOut: min }, route: d.route || [], legRoute: [], bestRoute: best.route, maxAccounts: 0, legSlippageBps: 0, compact: false, bytes: 0, lastValidBlockHeight: d.lastValidBlockHeight, tried, cashback: null, referral: '', fill: null }; }
      tried.push({ maxAccounts: 0, direct: false, why: d?.transaction ? 'poor' : 'no route', shortBps: shortfallBps(probe.expectedOut, d?.outAmount || 0), route: d?.route || [] }); }
    catch (e) { tried.push({ maxAccounts: 0, direct: false, why: 'no route', note: String(e?.message || e).slice(0, 80) }); }
  }
  log(`[router] ${inputTicker || inputMint.slice(0, 4)} → ${quoteTicker}: refused, ${tried.map(t => `${t.maxAccounts}:${t.why}${t.shortBps ? `(${(t.shortBps / 100).toFixed(1)}%)` : ''}`).join(' ')}`);
  const err = new Error(refusalText(tried, { inputTicker: inputTicker || inputMint.slice(0, 4), quoteTicker })); err.tried = tried; err.statusCode = 409; throw err;
}
