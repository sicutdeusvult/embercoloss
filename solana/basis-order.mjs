// 📐 Basis, the guarded open: the one place of the desk that builds a transaction. It asks the ticket's question again on the book of
// that moment (solana/basis.mjs, basis-core.mjs), with the wallet's own fee, and builds nothing unless the guard passes:
//   the way in fits inside the wallet's cost limit, with the whole size filling under the price limit,
//   the liquidation price is far enough that the chance of touching it stays under the wallet's risk limit,
//   the market is open, its figures are fresh, and the wallet's Phoenix account can take the position.
// When it passes, the order it builds carries the promise ON CHAIN: a price limit in ticks no fill may cross and a least amount that
// has to fill, both held by Phoenix's program. The transaction is then simulated against the chain before anyone is asked to sign.
// The wallet signs; this server never holds a user's key. Phoenix's Rise SDK builds the instructions, through the same client the
// Conviction module's live adapter uses (solana/perp-phoenix.mjs).
//
// The account is the wallet's own cross-margin account on Phoenix (the one phoenix.trade opens for it). Collateral the position needs
// and the account lacks is deposited from the wallet's USDC in the same transaction. Everything in a cross account stands behind every
// position in it, so the liquidation price the desk states, worked from this position's collateral alone, is never closer than the
// real one unless another position of the account is losing; the answer says when the account holds others.
import { PublicKey } from '@solana/web3.js';
import * as B from './basis.mjs';
import * as C from './basis-core.mjs';
import * as PHX from './phoenix-data.mjs';

const USDC = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v'; const COMPUTE_BUDGET = 'ComputeBudget111111111111111111111111111111';
const fin = v => typeof v === 'number' && Number.isFinite(v); const r2 = v => (fin(v) ? Math.round(v * 100) / 100 : null); const usd = v => `$${(Math.round(v * 100) / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const isAddress = s => { try { return new PublicKey(String(s)).toBase58() === String(s); } catch { return false; } };

async function liveTraderAddress(authority) { const R = await import('@ellipsis-labs/rise'); return String(await R.getPhoenixTraderSubaccountAddress({ authority, traderPdaIndex: 0, subaccountIndex: 0 })); }
async function liveUsdcBalance(owner) { const { solanaConnection } = await import('./dbc.mjs'); const { getAssociatedTokenAddressSync } = await import('@solana/spl-token'); const ata = getAssociatedTokenAddressSync(new PublicKey(USDC), new PublicKey(owner), true); try { const b = await solanaConnection().getTokenAccountBalance(ata, 'confirmed'); return Number(b?.value?.uiAmount ?? 0); } catch (e) { if (/could not find account|Invalid param/i.test(String(e?.message || e))) return 0; throw e; } }
/** The instructions of a deposit (when one is needed) and of the order, from Phoenix's SDK, as web3.js instructions. */
async function liveBuild({ authority, symbol, taker, lots, limitTicks, minLots, depositMicros }) {
  const X = await import('./perp-phoenix.mjs'); const { R, fc } = await X.phoenix(); const ixs = [];
  if (depositMicros > 0n) ixs.push(...(await R.buildDepositFlow({ authority, amount: depositMicros, traderPdaIndex: 0 }, fc)).instructions);
  ixs.push(...(await R.buildPlaceMarketOrderFlow({ authority, symbol, side: taker === 'buy' ? R.Side.Bid : R.Side.Ask, numBaseLots: R.baseLots(BigInt(lots)), marginType: R.MarginType.Cross, subaccountIndex: 0, pdaIndex: 0, priceInTicksLimit: R.ticks(BigInt(limitTicks)), minBaseLotsToFill: R.baseLots(BigInt(minLots)) }, fc)).instructions);
  return ixs.map(X.toWeb3);
}
/** One unsigned v0 transaction paid by the wallet, with a compute budget when the SDK set none, and its simulation against the chain. */
async function liveAssemble({ payer, instructions }) {
  const web3 = await import('@solana/web3.js'); const { solanaConnection } = await import('./dbc.mjs'); const conn = solanaConnection(); const { blockhash, lastValidBlockHeight } = await conn.getLatestBlockhash('confirmed');
  const has = tag => instructions.some(ix => ix.programId.toBase58() === COMPUTE_BUDGET && ix.data?.[0] === tag); const budget = [];
  if (!has(2)) budget.push(web3.ComputeBudgetProgram.setComputeUnitLimit({ units: 600_000 })); if (!has(3)) budget.push(web3.ComputeBudgetProgram.setComputeUnitPrice({ microLamports: Math.max(1, Number(process.env.SOLANA_PRIORITY_FEE_MICROLAMPORTS || 100_000)) }));
  const tx = new web3.VersionedTransaction(new web3.TransactionMessage({ payerKey: new PublicKey(payer), recentBlockhash: blockhash, instructions: [...budget, ...instructions] }).compileToV0Message()); const raw = tx.serialize(); if (raw.length > 1232) throw Object.assign(new Error(`the transaction is ${raw.length} bytes; Solana carries 1232`), { code: 'TOO_LARGE' });
  const sim = await conn.simulateTransaction(tx, { sigVerify: false, replaceRecentBlockhash: true, commitment: 'processed' });
  return { transactionBase64: Buffer.from(raw).toString('base64'), lastValidBlockHeight, sim: { err: sim.value.err || null, logs: sim.value.logs || [], units: sim.value.unitsConsumed ?? null } };
}
export const _deps = { env: () => process.env, traderAddress: liveTraderAddress, usdcBalance: liveUsdcBalance, build: liveBuild, assemble: liveAssemble };
export const fail = B.fail;
const inviteCode = () => String(_deps.env().EMBER_PERP_REFERRAL_CODE || '').trim().replace(/[^A-Za-z0-9_-]/g, '').slice(0, 40);

/**
 * A wallet's account on Phoenix: whether there is one, whether it may open positions, its collateral (all of it, and the part free to
 * back something new), and what it holds. `walletUsdc` is the USDC in the wallet itself, null when this server has no RPC to ask.
 */
export async function walletView(address, { demo = false } = {}) {
  const owner = String(address || '').trim(); if (!isAddress(owner)) throw fail('wallet: a Solana address (base58).', 400, 'BAD_INPUT');
  const account = await _deps.traderAddress(owner); let view = null; try { view = (await PHX.phxGet(`/v1/view/trader/${encodeURIComponent(account)}`, {}, { ttlMs: 3000, family: 'trader' })).body; } catch (e) { if (!(e instanceof PHX.PhxError) || e.code !== 'NOT_FOUND') throw e; }
  let walletUsdc = null; if (!demo) { try { walletUsdc = r2(await _deps.usdcBalance(owner)); } catch { walletUsdc = null; } }
  const invite = inviteCode(); const base = { venue: 'phoenix', wallet: owner, account, walletUsdc, site: B.VENUES.phoenix.site, invite: invite || undefined, source: B.source() };
  if (!view) return { ...base, exists: false, canOpen: false, note: `This wallet has no Phoenix account yet. Open one at phoenix.trade${invite ? ` (invite code ${invite})` : ''}; the desk builds the order, Phoenix holds the account.` };
  const cap = view.capabilities || {}; const may = k => Boolean(cap[k]?.immediate); const canOpen = may('placeMarketOrder') && may('riskIncreasingTrade');
  const positions = (view.positions || []).map(p => { const size = PHX.amount(p.positionSize); return { id: String(p.symbol || ''), symbol: PHX.baseOf(p.symbol), side: size < 0 ? 'short' : 'long', base: Math.abs(size || 0), entry: PHX.amount(p.entryPrice), valueUsd: r2(Math.abs(PHX.amount(p.positionValue) || 0)), pnlUsd: r2(PHX.amount(p.unrealizedPnl)), liq: PHX.amount(p.liquidationPrice) || null, maintenanceUsd: r2(PHX.amount(p.maintenanceMargin)) }; }).filter(p => p.base > 0);
  const mult = PHX.num(view.takerFeeOverrideMultiplier);
  return { ...base, exists: true, state: String(view.state || ''), canOpen, canDeposit: may('depositCollateral'), collateralUsd: r2(PHX.amount(view.collateralBalance)), effectiveUsd: r2(PHX.amount(view.effectiveCollateral)), freeUsd: r2(Math.max(0, PHX.amount(view.effectiveCollateralForWithdrawals) || 0)), initialMarginUsd: r2(PHX.amount(view.initialMargin)), maintenanceUsd: r2(PHX.amount(view.maintenanceMargin)), riskTier: String(view.riskTier ?? ''), feeMultiplier: mult !== null && mult > 0 && mult <= 1 ? mult : 1, positions,
    note: canOpen ? undefined : 'Phoenix has not switched this account on for new positions yet. Activate it at phoenix.trade, then come back.' };
}
const lastError = logs => { const lines = (logs || []).map(String); const hit = [...lines].reverse().find(l => /error|failed|insufficient|exceed|invalid/i.test(l) && !/^Program \w+ invoke/.test(l)) || lines.at(-1) || ''; return hit.replace(/^Program log: /, '').slice(0, 180); };
/**
 * The guarded open. `args`: { sender, market, side, usd, leverage, days, cap (bps), risk (percent), hours, minFill (percent) }.
 * Answers the unsigned transaction with everything it promises, or throws 409 carrying `reasons` (every one of them) and the quote.
 * `demo`: the guard and the account are checked, nothing is built.
 */
export async function prepareOpen(args = {}, { demo = false } = {}) {
  const sender = String(args.sender || '').trim(); if (!isAddress(sender)) throw fail('sender: the Solana address that will sign (base58).', 400, 'BAD_INPUT');
  const t = await B.quoteFor(args, { raw: true }); const { v, ask, limits } = t.raw; const w = await walletView(sender, { demo });
  // the wallet's own fee: Phoenix lowers it for some accounts (a referral), and the limit is worked from the fee that will be charged
  const q = w.exists && w.feeMultiplier !== 1 && fin(v.takerBps) ? C.quote({ ...v, takerBps: v.takerBps * w.feeMultiplier }, ask, limits) : t.raw.q; const reasons = [...q.reasons]; const no = (code, text, extra = {}) => reasons.push({ code, text, ...extra });
  const held = w.exists ? w.positions.find(p => p.symbol === v.symbol) : null; let depositUsd = 0;
  if (!w.exists || !w.canOpen) no('account', w.note);
  else if (held) no('position', `This wallet already holds ${held.side === 'long' ? 'a long' : 'a short'} of ${Number(held.base.toPrecision(6))} ${v.symbol} on Phoenix. The desk opens new positions; change that one at phoenix.trade.`);
  else if (q.ok) { depositUsd = Math.max(0, Math.ceil((q.collateralUsd - w.freeUsd) * 100) / 100); if (depositUsd > 0 && w.walletUsdc !== null && w.walletUsdc < depositUsd) no('funds', `This position needs ${usd(q.collateralUsd)} of collateral. The Phoenix account has ${usd(w.freeUsd)} free and the wallet holds ${usd(w.walletUsdc)} of USDC: ${usd(depositUsd - w.walletUsdc)} short.`, { needUsd: r2(q.collateralUsd), freeUsd: w.freeUsd, walletUsdc: w.walletUsdc }); }
  const quote = B.wire({ ...q, reasons, ok: reasons.length === 0 }); const wallet = { account: w.account, exists: w.exists, freeUsd: w.freeUsd ?? null, walletUsdc: w.walletUsdc, feeMultiplier: w.feeMultiplier ?? 1, shared: Boolean(w.exists && w.positions.length) };
  const refuse = (code, list) => Object.assign(fail(`Not built. ${list.map(x => x.text).join(' ')}`, 409, code), { reasons: list, quote: { ...quote, ok: false, reasons: list, order: undefined } });
  if (reasons.length) throw refuse(reasons.some(x => ['account', 'position', 'funds'].includes(x.code)) && q.ok ? 'ACCOUNT' : 'GUARD', reasons);
  const promise = { limitPrice: quote.order.limitAt ?? quote.order.limitPrice, limitTicks: q.order.limitTicks, lots: q.order.lots, minLots: q.order.minLots, maxEntryBps: limits.maxEntryBps, maxTouchPct: limits.maxTouchProb * 100, days: ask.days };
  const market = { id: v.id, symbol: v.symbol, name: v.name }; const deposit = { usd: depositUsd };
  if (demo) return { demo: true, venue: 'phoenix', market, quote, wallet, deposit, promise, note: 'This is the demo: the guard passed and nothing was built. A live server answers with the unsigned transaction.', source: B.source() };
  let instructions; try { instructions = await _deps.build({ authority: sender, symbol: v.id, taker: q.order.taker, lots: q.order.lots, limitTicks: q.order.limitTicks, minLots: q.order.minLots, depositMicros: BigInt(Math.round(depositUsd * 1e6)) }); }
  catch (e) { throw refuse('BUILD', [{ code: 'venue', text: `Phoenix's SDK could not build this order: ${String(e?.message || e).replace(/\bhttps?:\/\/[^\s'"<>)]+/gi, '(an address)').slice(0, 200)}` }]); }
  let built; try { built = await _deps.assemble({ payer: sender, instructions }); }
  catch (e) { throw refuse('BUILD', [e?.code === 'TOO_LARGE' && depositUsd > 0 ? { code: 'funds', text: `The order and its deposit of ${usd(depositUsd)} do not fit in one transaction. Deposit that at phoenix.trade first, then open here.` } : { code: 'venue', text: `The transaction could not be put together: ${String(e?.message || e).replace(/\bhttps?:\/\/[^\s'"<>)]+/gi, '(an address)').slice(0, 200)}` }]); }
  if (built.sim?.err) throw refuse('SIMULATION', [{ code: 'simulation', text: `Phoenix's program refused this order when it was simulated against the chain (${lastError(built.sim.logs) || JSON.stringify(built.sim.err).slice(0, 120)}). Nothing to sign.` }]);
  return { transactionBase64: built.transactionBase64, versioned: true, venue: 'phoenix', market, quote, wallet, deposit, promise, simulated: { ok: true, units: built.sim?.units ?? null }, lastValidBlockHeight: built.lastValidBlockHeight ?? null,
    note: `The order fills at ${promise.limitPrice} or better, ${q.order.minLots === q.order.lots ? 'in full' : `at least ${Math.round(q.order.minLots / q.order.lots * 100)}% of it`} or not at all: Phoenix's program holds both.${wallet.shared ? ' This account holds other positions, and in a cross account a loss on one moves the liquidation price of the others.' : ''}`, source: B.source() };
}
