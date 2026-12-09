// 🟣 A coin on Meteora DLMM Pro, after its launch: what its pool says (in the words the rest of Ember already reads a curve in), quotes and
// swaps, the fees the platform's two positions earn, and THE GRADUATION.
//
//   ONE POOL, TWO LIVES   a coin trades in its launch pool from its opening on, and keeps trading there after it graduates: nothing migrates to
//                         another program, no address changes, no trade is ever routed elsewhere. What changes at graduation is what stands
//                         behind the price.
//   BEFORE                the platform's CURVE position sells the coins between the opening price and the graduation price; its RESERVE
//                         position (locked for good at launch) holds the rest as asks above. The pool's own gate keeps every other liquidity
//                         out, and keeps the platform from taking any back.
//   THE GRADUATION        the moment the price reaches the target, the pool sets its flag and never clears it. The keeper then, in ONE
//                         transaction: withdraws the pair token the curve raised, sends the migration fee to its vault (SOLANA_MIGRATION_FEE_PCT,
//                         the same 10% the curve program took), and deposits everything else as bids from the bottom of the price range up to the
//                         graduation price, into the locked position. Bids and asks then carry the same liquidity: a full-range pool, locked
//                         for good, which is what the DAMM v2 pool of a curve was. Every deposit is single-sided and capped at exactly what the
//                         plan computed, so a price that moved in between makes the program refuse the whole transaction and the next visit
//                         plans again (dlmm-curve.mjs planMigration). Then the curve position's last fees are claimed, it is closed (its rent goes
//                         back to the wallet that paid for the launch), and the supply an add-on reserved leaves its escrow.
//   FEES                  80% of every trade's fee accrues to the liquidity, before and after: the platform's positions. The keeper claims it in
//                         the pair token and routes it by the coin's module, the creator's side and the platform's side exactly as on a curve.
import path from 'node:path';
import { ComputeBudgetProgram, PublicKey, Transaction } from '@solana/web3.js';
import { TOKEN_2022_PROGRAM_ID, createAssociatedTokenAccountIdempotentInstruction, createTransferCheckedInstruction, unpackMint } from '@solana/spl-token';
import BN from 'bn.js';
import { D, SDK, budgetFor } from './dlmmpro.mjs';
import * as X from './dlmm-chain.mjs';
import * as L from './dlmm-launch.mjs';
import { curveAt, planFromJson, planMigration, toBN, toBig, BPS } from './dlmm-curve.mjs';
import { atomicWrite, readJsonSafe } from './fsutil.mjs';

export const isDlmm = l => l?.engine === 'dlmm';
const pk = v => (v instanceof PublicKey ? v : new PublicKey(String(v)));
const b58 = v => (v?.toBase58 ? v.toBase58() : String(v || ''));
const sleep = ms => new Promise(r => setTimeout(r, ms));
/** What the tests replace: how a launch record is patched (the launches file otherwise) and where the keeper's small marks live. */
export const _hooks = { patch: null, state: null };
const stateFile = () => path.resolve(process.env.SOLANA_DLMM_FILE || path.join(path.dirname(path.resolve(process.env.SOLANA_LAUNCHES_FILE || '.data/solana-launches.json')), 'solana-dlmm.json'));
let memState = null;
const readState = () => (_hooks.state ? _hooks.state : (memState ||= readJsonSafe(stateFile(), {}) || {}));
const writeState = () => { if (_hooks.state) return; try { atomicWrite(stateFile(), JSON.stringify(memState || {})); } catch {} };
/** Merge `dlmm` fields (and top-level `top` fields) into a launch's record, on file and on the object in hand. */
export async function patchLaunch(l, dlmm = {}, top = {}) {
  l.dlmm = { ...(l.dlmm || {}), ...dlmm }; Object.assign(l, top);
  if (_hooks.patch) return _hooks.patch(l, dlmm, top);
  const DBC = await import('./dbc.mjs'); const all = DBC.listLaunches(); const row = all.find(x => x.pool === l.pool); if (!row) return;
  if (row !== l) { row.dlmm = { ...(row.dlmm || {}), ...dlmm }; Object.assign(row, top); } DBC.saveLaunches(all);
}

// ---- the pool, in the words the rest of Ember reads -------------------------------------------------------------------------------------------
const planCache = new WeakMap();
export function planOf(l) { let p = planCache.get(l.dlmm); if (!p) { p = planFromJson(l.dlmm); planCache.set(l.dlmm, p); } return p; }
/** The state every reader of dbc.mjs poolState() expects, for a DLMM coin: the price as the same Q64.64 square root, the pair token the curve
 *  holds over what it holds at the target (the progress bar), `isMigrated` once the pool's own flag says the target was reached, and under `raw`
 *  the few fields the keeper and the pages read off a curve's account. `decoded`: the pool as dlmm-chain readPools returns it (absent before
 *  the platform has created it, in the seconds after the creator's transaction). Pure. */
export function stateFrom(l, decoded, { feeMark = null } = {}) {
  const plan = planOf(l); const d = l.dlmm || {}; const exists = Boolean(decoded?.exists); const sqrtPrice = exists ? toBig(decoded.pool.sqrtPrice) : plan.initSqrtPrice;
  const reached = Boolean(decoded?.gate?.reachedTarget) || Boolean(l.graduatedAt); const at = curveAt(plan.ranges, sqrtPrice);
  const quoteReserve = reached ? (at.quote > plan.thresholdRaw ? at.quote : plan.thresholdRaw) : at.quote; const baseReserve = plan.curveTokens > at.sold ? plan.curveTokens - at.sold : 0n;
  const protocolFeeY = exists ? toBig(decoded.pool.protocolFeeY) : 0n; const mark = feeMark === null ? BigInt(readState()[l.pool]?.feeMark || 0) : BigInt(feeMark);
  /* a hint of what the positions can claim, without reading them: Meteora's own share of the fees since the last claim is a fifth of the whole (a sixth
     of it paid out when a swap names a referral), so the liquidity's four fifths are about four times what was added to the protocol's bucket */
  const pending = (protocolFeeY >= mark ? protocolFeeY - mark : protocolFeeY) * 4n;
  const who = String(l.creatorWallet || d.creator || ''); /* a DLMM Pro pool has no creator role to hand over (its `creator` field is the wallet that signed the launch, for good), so the creator the keeper pays is the one on the record: what a Council CTO or an admin changes. `dlmm.creator` stays the launch's fact. */
  const inner = { creator: who ? pk(who) : null, isMigrated: reached ? 1 : 0, partnerQuoteFee: new BN(pending.toString()), protocolQuoteFee: new BN(protocolFeeY.toString()), quoteReserve: new BN(quoteReserve.toString()), baseReserve: new BN(baseReserve.toString()), sqrtPrice: new BN(sqrtPrice.toString()), finishCurveTimestamp: new BN(String(d.reachedAt || l.graduatedAt || 0)), baseVault: d.reserveX ? pk(d.reserveX) : null, quoteVault: d.reserveY ? pk(d.reserveY) : null, migrationProgress: l.graduatedAt ? 3 : 0, isPartnerWithdrawSurplus: 1, config: null };
  return { pool: l.pool, config: '', engine: 'dlmm', baseMint: l.mint, quoteMint: l.quoteMint, quoteReserve: quoteReserve.toString(), baseReserve: baseReserve.toString(), migrationThreshold: plan.thresholdRaw.toString(), isMigrated: reached, creator: who, sqrtPrice: sqrtPrice.toString(),
    dlmm: { exists, stage: d.stage || '', tick: exists ? Number(decoded.pool.tickCurrentId) : plan.t0, reachedTarget: Boolean(decoded?.gate?.reachedTarget), migrated: Boolean(l.graduatedAt), openPoint: String(d.openPoint || ''), clock: d.clock || 'slot', opensAt: Number(d.opensAt || 0), lpOpensAt: Number(d.lpOpensAt || 0), protocolFeeY: protocolFeeY.toString(), liquidity: exists ? decoded.pool.liquidity.toString() : '0' },
    raw: { st: { poolState: inner }, cfg: { quoteMint: pk(l.quoteMint), migrationQuoteThreshold: new BN(plan.thresholdRaw.toString()), activationType: d.clock === 'slot' ? 0 : 1, feeClaimer: null, migrationFeePercentage: Math.round(plan.migrationFeeBps / 100) } } };
}
export async function poolStateOf(l) { return stateFrom(l, await X.readPool(l.pool)); }
/** Many DLMM coins at once: 100 pools per round trip. Returns Map(pool → state). */
export async function poolStatesOf(launches) { const out = new Map(); if (!launches.length) return out; const read = await X.readPools(launches.map(l => l.pool)); launches.forEach((l, i) => { try { out.set(l.pool, stateFrom(l, read[i])); } catch {} }); return out; }
/** The fields a market row adds for a DLMM coin. Pure. */
export function rowFields(l) { const d = l.dlmm || {}; return { engine: 'dlmm', dlmm: { stage: d.stage || '', opensAt: Number(d.opensAt || 0), clock: d.clock || 'slot', ...(d.lpOpensAt ? { lpOpensAt: Number(d.lpOpensAt) } : {}), ...(d.missedOpening ? { missedOpening: true } : {}), ...(d.completedBy ? { completedBy: d.completedBy } : {}), costLamports: Number(d.costLamports || 0) } }; }

// ---- quotes and swaps -------------------------------------------------------------------------------------------------------------------------
const quoted = new Map(); /* the last quote of an amount on a pool, for the swap that follows it within a few seconds */
const remember = (key, q) => { quoted.set(key, { at: Date.now(), q }); if (quoted.size > 400) for (const [k, v] of quoted) if (Date.now() - v.at > 10_000) quoted.delete(k); };
/** Why the chain refused a quote or a swap, in words. */
export function explain(e, l) {
  const msg = String(e?.message || e); const d = l?.dlmm || {};
  if (/activation access|InvalidActivationAccess|"Custom":6040|0x1798/i.test(msg)) { const left = Number(d.opensAt || 0) - Math.floor(Date.now() / 1000); return new X.DlmmError('NOT_OPEN', d.stage && d.stage !== 'live' ? `${l.symbol} is being opened: its pool is a few seconds from ready` : `trading on ${l.symbol} opens ${left > 0 ? `in about ${left} second${left === 1 ? '' : 's'}` : 'in a moment'} (every launch opens at the same instant for everyone)`); }
  if (/liquidity is zero|LiquidityIsZero|"Custom":6023/i.test(msg)) return new X.DlmmError('NO_LIQUIDITY', d.stage && d.stage !== 'live' ? `${l.symbol} is being opened: its liquidity is a few seconds from in place` : 'there is no liquidity in that direction right now');
  if (/pool not found|Account does not exist|could not find account/i.test(msg)) return new X.DlmmError('NOT_OPEN', `${l.symbol} is being opened: its pool is a few seconds from ready`);
  return e instanceof Error ? e : new Error(msg);
}
/** A quote in the shape dbc.mjs quoteSwap answers. A buy the pool cannot take whole is quoted for the part it can (`fill.partial`, as the buy
 *  that completed a curve was); the buy that carries the price to the graduation target says so (`fill.completes`). */
export async function quoteSwap(l, { amountIn, swapBaseForQuote, slippageBps = 300, owner = '', cashback = true }) {
  const plan = planOf(l); let q; try { q = await X.quoteExactIn({ pool: l.pool, amount: BigInt(amountIn), sell: Boolean(swapBaseForQuote), swapper: owner || null, referral: Boolean(cashback) }); } catch (e) { throw explain(e, l); }
  if (q.capped && swapBaseForQuote) throw new X.DlmmError('NO_LIQUIDITY', `the pool can take ${Number(q.amountIn) / 10 ** Number(l.baseDecimals ?? 6)} ${l.symbol} right now, not more`);
  remember(`${l.pool}:${swapBaseForQuote ? 1 : 0}:${BigInt(amountIn)}`, q);
  const min = q.amountOut * BigInt(10_000 - Math.max(0, Math.min(10_000, Math.round(Number(slippageBps))))) / BPS; const completes = !swapBaseForQuote && !l.graduatedAt && q.nextSqrtPrice >= plan.targetSqrtPrice && !(await reachedCached(l));
  const fill = q.capped ? { partial: true, usedRaw: q.amountIn.toString(), refundRaw: (BigInt(amountIn) - q.amountIn).toString(), completes } : completes ? { partial: false, usedRaw: q.amountIn.toString(), refundRaw: '0', completes: true } : null;
  return { engine: 'dlmm', amountOut: q.amountOut.toString(), minimumAmountOut: min.toString(), fee: { trading: q.lpFee.toString(), protocol: q.protocolFee.toString(), referral: q.hostFee.toString() }, nextSqrtPrice: q.nextSqrtPrice.toString(), amountLeft: '0', cashback: cashback ? { raw: q.hostFee.toString(), shareOfTax: 0.04 } : null, fill, guard: null, ...(fill ? { finisherPct: Number(l.finisherPct || 0) } : {}) };
}
const reachedMemo = new Map();
async function reachedCached(l) { const hit = reachedMemo.get(l.pool); if (hit && (hit.v || Date.now() - hit.at < 4000)) return hit.v; const st = await X.readPool(l.pool).catch(() => null); const v = Boolean(st?.gate?.reachedTarget); reachedMemo.set(l.pool, { at: Date.now(), v }); return v; }
/** The swap as an unsigned transaction (no blockhash, no priority fee: dbc.mjs assembleSwap adds both). `referralTokenAccount`: where Meteora
 *  pays the host fee (a referrer's account of the pair token, or the trader's own for Cashback). */
export async function swapTx(l, { owner, amountIn, minimumAmountOut, swapBaseForQuote, referralTokenAccount = null, fill = null }) {
  const a = await X.addressesOf(l); const amount = fill?.partial ? BigInt(fill.usedRaw) : BigInt(amountIn); const key = `${l.pool}:${swapBaseForQuote ? 1 : 0}:${BigInt(amountIn)}`; const hit = quoted.get(key);
  let q = hit && Date.now() - hit.at < 8000 && hit.q.amountIn === amount ? hit.q : null; if (!q) { try { q = await X.quoteExactIn({ pool: a.pool, amount, sell: Boolean(swapBaseForQuote), swapper: owner, referral: Boolean(referralTokenAccount) }); } catch (e) { throw explain(e, l); } }
  const ixs = await X.swapInstructions({ a, user: owner, sell: Boolean(swapBaseForQuote), amountIn: q.amountIn, minimumOut: BigInt(minimumAmountOut), quoted: q, referral: referralTokenAccount });
  return new Transaction().add(...ixs);
}

// ---- reading what a transaction did -----------------------------------------------------------------------------------------------------------
const keysOf = tx => [...(tx.transaction.message.staticAccountKeys || tx.transaction.message.accountKeys || []), ...(tx.meta?.loadedAddresses?.writable || []), ...(tx.meta?.loadedAddresses?.readonly || [])].map(k => b58(k?.pubkey ?? k));
const balanceOf = (rows, keys, account) => { const r = (rows || []).find(b => keys[b.accountIndex] === account); return r ? BigInt(r.uiTokenAmount?.amount || 0) : null; };
/** One swap on the pool, read from what its two reserves gained and lost: { side, baseRaw, quoteRaw, postBaseRaw, trader } or null when the
 *  transaction was not a swap (a deposit moves one side or both the same way; a claim moves one). Pure. */
export function tradeOf(tx, { reserveX, reserveY }) {
  if (!tx?.meta || tx.meta.err) return null; const keys = keysOf(tx); const x0 = balanceOf(tx.meta.preTokenBalances, keys, reserveX), x1 = balanceOf(tx.meta.postTokenBalances, keys, reserveX), y0 = balanceOf(tx.meta.preTokenBalances, keys, reserveY), y1 = balanceOf(tx.meta.postTokenBalances, keys, reserveY);
  if (x1 === null || y1 === null) return null; const dx = x1 - (x0 ?? 0n), dy = y1 - (y0 ?? 0n);
  if (dx < 0n && dy > 0n) return { side: 'buy', baseRaw: -dx, quoteRaw: dy, postBaseRaw: x1, trader: keys[0] || '' };
  if (dx > 0n && dy < 0n) return { side: 'sell', baseRaw: dx, quoteRaw: -dy, postBaseRaw: x1, trader: keys[0] || '' };
  return null;
}
async function txOf(conn, signature, tries = 4) { for (let i = 0; i < tries; i++) { try { const tx = await conn.getTransaction(signature, { commitment: 'confirmed', maxSupportedTransactionVersion: 0 }); if (tx) return tx; } catch (e) { if (i === tries - 1) throw e; } await sleep(500 * (i + 1)); } return null; }
/** What a confirmed transaction added to a token account, exactly (0n when it took from it; null when the RPC does not have it yet). */
export async function gainedInTx(signature, account) { const tx = await txOf(await D.conn(), signature); if (!tx?.meta) return null; if (tx.meta.err) return 0n; const keys = keysOf(tx); const pre = balanceOf(tx.meta.preTokenBalances, keys, b58(account)) ?? 0n, post = balanceOf(tx.meta.postTokenBalances, keys, b58(account)) ?? 0n; return post > pre ? post - pre : 0n; }
export const reservesOf = l => ({ reserveX: l.dlmm?.reserveX || '', reserveY: l.dlmm?.reserveY || '' });
/** New trades on the pool since `until` (a signature), oldest first, as the trade store keeps them: { signature, timestamp, slot, side, trader,
 *  baseAmount, quoteAmount }. `platform` transactions that are not swaps never match (see tradeOf). */
export async function tradesSince(l, { until, limit = 25, conn = null } = {}) {
  const c = conn || await D.conn(); const sigs = await c.getSignaturesForAddress(pk(l.pool), { limit, ...(until ? { until } : {}) }, 'confirmed'); const rows = []; const r = reservesOf(l); const bd = 10 ** Number(l.baseDecimals ?? 6), qd = 10 ** Number(l.quoteDecimals ?? 9);
  for (const s of [...sigs].reverse()) { if (s.err) continue; let tx = null; try { tx = await txOf(c, s.signature, 3); } catch { continue; } const t = tradeOf(tx, r); if (!t) continue;
    rows.push({ signature: s.signature, timestamp: Number(s.blockTime || tx.blockTime || 0), slot: Number(s.slot || tx.slot || 0), side: t.side, trader: t.trader, baseAmount: Number(t.baseRaw) / bd, quoteAmount: Number(t.quoteRaw) / qd, postBase: t.postBaseRaw.toString() /* the pool's coins after it: what says which buy reached the target */ }); }
  return { rows, newest: sigs[0]?.signature || until, count: sigs.length };
}
/** The pool's coin balance at the graduation price: before graduation that balance and the price move together (nobody else can add or remove
 *  liquidity, and no fee is ever taken in the coin), so a swap that left the pool with no more than this is a swap that reached the target. */
export function coinsAtTarget(l) { const plan = planOf(l); return plan.curveTokens + plan.reserveTokens - curveAt(plan.ranges, plan.targetSqrtPrice).sold; }
/** The buy that carried the price to the target, among trades in chronological order (rows of tradesSince, which carry `postBase`): the first buy
 *  after which the pool held no more coins than it holds at that price. Null when no row says so. Pure. */
export function completingFrom(l, trades) { const at = coinsAtTarget(l); for (const t of trades || []) { if (t.side !== 'buy' || t.postBase === undefined) continue; let post; try { post = BigInt(t.postBase); } catch { continue; } if (post <= at) return t; } return null; }
/** The same, read from the chain when the trade store cannot say: back through the pool's newest signatures (`pages` × 100 at most) to the newest swap
 *  that still left the pool short of the target; the buy right after it is the one. Null when that is further back than the pages read. */
export async function completingBuy(l, { pages = 2, conn = null } = {}) {
  const c = conn || await D.conn(); const r = reservesOf(l); const atTarget = coinsAtTarget(l); let before, found = null;
  for (let page = 0; page < pages; page++) { const sigs = await c.getSignaturesForAddress(pk(l.pool), { limit: 100, ...(before ? { before } : {}) }, 'confirmed'); if (!sigs.length) break;
    for (const s of sigs) { if (s.err) continue; let tx = null; try { tx = await txOf(c, s.signature, 3); } catch { continue; } const t = tradeOf(tx, r); if (!t) continue;
      if (t.postBaseRaw > atTarget) return found; /* newest first: this swap left the pool short of the target, so the buy found after it (in time) is the first that reached it */
      if (t.side === 'buy') found = { signature: s.signature, timestamp: Number(s.blockTime || tx.blockTime || 0), slot: Number(s.slot || 0), side: 'buy', trader: t.trader, baseAmount: Number(t.baseRaw) / 10 ** Number(l.baseDecimals ?? 6), quoteAmount: Number(t.quoteRaw) / 10 ** Number(l.quoteDecimals ?? 9) }; }
    before = sigs[sigs.length - 1].signature; if (sigs.length < 100) return found; }
  return null;
}

// ---- fees -------------------------------------------------------------------------------------------------------------------------------------
const budgeted = (ixs, units) => { const tx = new Transaction(); const b = budgetFor(units); tx.add(ComputeBudgetProgram.setComputeUnitLimit({ units: b.limit })); if (b.price) tx.add(ComputeBudgetProgram.setComputeUnitPrice({ microLamports: b.price })); tx.add(...ixs); return tx; };
/** What the platform's positions on this pool can claim now, in the pair token: { feeY, positions: [{ nft, feeY }] }. A few RPC reads. */
export async function claimable(l) {
  const a = await X.addressesOf(l); const platform = (await D.platform()).publicKey; const out = { feeY: 0n, positions: [] };
  for (const [name, nft] of [['curve', a.curveNft.publicKey], ['locked', a.lockNft.publicKey]]) { if (name === 'curve' && l.dlmm?.curveClosed) continue; const pos = await X.readPosition(nft); if (!pos.exists) continue; try { const f = await X.claimFeeInstructions({ a, nftMint: nft, owner: platform, guard: true }); out.positions.push({ name, nft, feeY: f.feeY, instructions: f.instructions }); out.feeY += f.feeY; } catch (e) { out.positions.push({ name, nft, feeY: 0n, instructions: [], error: String(e?.message || e).slice(0, 120) }); } }
  return out;
}
/** Claim the fees of the platform's positions into its own pair-token account (wrapped, for SOL: where the keeper has always found a claim).
 *  `minRaw`: leave it for a later visit when less than this is waiting. Returns { claimed, signatures } with `claimed` read from the transaction itself. */
export async function claimFees(l, { minRaw = 1n, dry = false, log = () => {} } = {}) {
  const c = await claimable(l); const due = c.positions.filter(p => p.feeY > 0n && p.instructions.length); if (!due.length || c.feeY < BigInt(minRaw)) return { claimed: 0n, signatures: [], waiting: c.feeY };
  if (dry) return { claimed: c.feeY, signatures: [], waiting: c.feeY, dry: true };
  const platform = await D.platform(); const a = await X.addressesOf(l); let claimed = 0n; const signatures = [];
  for (const p of due) { /* one position a transaction: each claim carries its own minimum, so none can pay out on fees another already took */
    let sig; try { sig = await D.send(budgeted(p.instructions, 160_000), [platform]); } catch (e) { log(`  ${l.symbol}: fee claim (${p.name}) failed · ${String(e?.message || e).slice(0, 110)}`); continue; }
    let got = null; try { got = await gainedInTx(sig, a.platformY); } catch {} claimed += got === null ? p.feeY : got; signatures.push(sig); }
  if (signatures.length) { try { const st = await X.readPool(l.pool); if (st.exists) { const s = readState(); s[l.pool] = { ...(s[l.pool] || {}), feeMark: toBig(st.pool.protocolFeeY).toString(), claimedAt: D.now() }; writeState(); } } catch {} }
  return { claimed, signatures, waiting: 0n };
}

// ---- the graduation ---------------------------------------------------------------------------------------------------------------------------
const identity = { net: v => BigInt(v), gross: v => BigInt(v) };
/** How a mint's own transfer fee changes an amount on the way: Token-2022's arithmetic for the current epoch (the SDK's), identity for a mint without one. */
async function transferMath(S, conn, mint, program, epoch) {
  if (!program.equals(TOKEN_2022_PROGRAM_ID)) return identity; const info = await conn.getAccountInfo(mint, 'confirmed'); if (!info) return identity; const m = unpackMint(mint, info, program);
  return { net: v => (BigInt(v) <= 0n ? 0n : toBig(S.calculateTransferFeeExcludedAmount(m, epoch, toBN(v)).amount)), gross: v => (BigInt(v) <= 0n ? 0n : toBig(S.calculateTransferFeeIncludedAmount(m, epoch, toBN(v)).amount)) };
}
/** The migration fee's destination: SOLANA_MIGRATION_FEE_VAULT, unless it is the platform itself (then the fee simply stays where the withdrawal put it). */
const vaultOf = (vault, platform) => { const v = String(vault || '').trim(); if (!v || v === b58(platform)) return null; try { return new PublicKey(v); } catch { return null; } };
/**
 * Graduate a coin whose pool has reached its target. Idempotent and resumable: each step is decided from the chain and from what the record
 * already carries. Returns { done, migrated, claimed (pair token the curve position's last fees brought, for the keeper to route), ... } or
 * { done: false, reason } when there is nothing to do yet or the price moved under the plan (the next visit plans again).
 * @param opts { vault, log, dry, trades }  `trades`: the pool's indexed trades, oldest first (the store's rows), to name the completing buy without reading the chain again
 */
export async function graduate(l, { vault = '', log = () => {}, dry = false, trades = null } = {}) {
  const S = await SDK(); const conn = await D.conn(); const platform = await D.platform(); const owner = platform.publicKey; const a = await X.addressesOf(l); const plan = planOf(l); const g = { ...(l.dlmm?.grad || {}) };
  const st = await X.readPool(a.pool); if (!st.exists) return { done: false, reason: 'no pool' }; if (!st.gate.reachedTarget) return { done: false, reason: 'the target is not reached' };
  const problems = X.checkPool(S, st, l, { platform: owner }); if (problems.length) return { done: false, reason: `the pool is not this launch's pool: ${problems.join('; ')}`, fatal: true };
  const out = { done: false, migrated: Boolean(g.migrateSig), claimed: 0n, signatures: [] };
  // 1) who completed the curve, and when: read once, before anything else moves the reserves
  if (!g.reachedAt) { let by = trades ? completingFrom(l, trades) : null; try { by ||= await completingBuy(l, { conn }); } catch (e) { log(`  ${l.symbol} · graduation: completing buy · ${String(e?.message || e).slice(0, 90)}`); }
    g.reachedAt = by?.timestamp || D.now(); if (by) g.completedBy = { wallet: by.trader, signature: by.signature, at: by.timestamp, quoteAmount: by.quoteAmount, baseAmount: by.baseAmount }; if (!dry) await patchLaunch(l, { grad: g, reachedAt: g.reachedAt, ...(g.completedBy ? { completedBy: g.completedBy } : {}) }); }
  // 2) the migration itself: one transaction, or nothing
  const curve = await X.readPosition(a.curveNft.publicKey); const lock = await X.readPosition(a.lockNft.publicKey); if (!lock.exists) return { ...out, reason: 'the locked position is missing', fatal: true };
  if (curve.exists && curve.slots.some(s => s.unlocked > 0n)) {
    const clock = await X.chainClock(); const xfer = { x: await transferMath(S, conn, a.x, a.xProgram, clock.epoch), y: await transferMath(S, conn, a.y, a.yProgram, clock.epoch) };
    const m = planMigration({ launch: plan, pool: { tick: Number(st.pool.tickCurrentId), sqrtPrice: toBig(st.pool.sqrtPrice) }, curveSlots: curve.slots, lockSlots: lock.slots, feeBps: plan.migrationFeeBps, xfer });
    const to = vaultOf(vault, owner); const dest = to && m.feeSent > 0n ? X.ataOf(a.y, to, a.yProgram) : null;
    /* the accounts the migration pays into are made first, on their own: the migration transaction is at the size limit of a transaction without them */
    { const need = [[a.platformX, owner, a.x, a.xProgram], [a.platformY, owner, a.y, a.yProgram], ...(dest ? [[dest, to, a.y, a.yProgram]] : [])]; const have = await conn.getMultipleAccountsInfo(need.map(n => n[0]), 'confirmed'); const missing = need.filter((_, i) => !have[i]);
      if (missing.length && !dry) { try { out.signatures.push(await D.send(budgeted(missing.map(([acct, who, mint, program]) => createAssociatedTokenAccountIdempotentInstruction(owner, acct, who, mint, program)), 30_000 * missing.length), [platform])); } catch (e) { return { ...out, reason: `the accounts of the migration could not be made: ${String(e?.message || e).slice(0, 110)}` }; } } }
    const ixs = [await X.removeAllInstruction({ a, nftMint: a.curveNft.publicKey, owner, spacing: plan.tickSpacing, ranges: curve.slots, minX: m.receivedTokens, minY: m.receivedQuote, expectedLayoutVersion: curve.layoutVersion })];
    if (dest) ixs.push(createTransferCheckedInstruction(a.platformY, a.y, dest, owner, m.feeSent, Number(l.quoteDecimals ?? 9), [], a.yProgram));
    if (m.expand.length) ixs.push(await X.expandPositionInstruction({ a, nftMint: a.lockNft.publicKey, owner, payer: owner, ranges: m.expand, spacing: plan.tickSpacing }));
    if (m.deposits.length) ixs.push(await X.addLiquidityInstruction({ a, nftMint: a.lockNft.publicKey, owner, spacing: plan.tickSpacing, deposits: m.deposits, maxX: m.maxTokens, maxY: m.maxQuote }), await X.lockInstruction({ a, nftMint: a.lockNft.publicKey, owner }));
    if (dry) return { ...out, dry: true, plan: m };
    let sig; try { sig = await D.send(budgeted(ixs, 320_000 + 22_000 * curve.slots.length), [platform]); }
    catch (e) { const msg = String(e?.message || e); const moved = /ExceededSlippage|"Custom":6019|0x1783|InvalidLayoutVersion|"Custom":6050|0x17a2/i.test(msg); log(`  ${l.symbol} · graduation: ${moved ? 'the price moved under the plan, planning again next visit' : `migration failed · ${msg.slice(0, 140)}`}`); return { ...out, reason: moved ? 'price moved' : msg.slice(0, 160) }; }
    g.migrateSig = sig; g.migratedAt = D.now(); g.raisedRaw = m.receivedQuote.toString(); g.feeRaw = m.feeSent.toString(); g.bidRaw = m.bidRaw.toString(); g.vault = to ? to.toBase58() : owner.toBase58(); out.migrated = true; out.signatures.push(sig);
    await patchLaunch(l, { grad: g }); log(`  ${l.symbol} · graduation: ${Number(m.receivedQuote) / 10 ** Number(l.quoteDecimals ?? 9)} ${l.quoteTicker} raised · ${Number(m.bidRaw) / 10 ** Number(l.quoteDecimals ?? 9)} locked as bids · ${Number(m.feeSent) / 10 ** Number(l.quoteDecimals ?? 9)} migration fee${to ? ' → vault' : ''} · ${sig}`);
  } else if (!g.migrateSig && !dry) { g.migrateSig = 'found-migrated'; g.migratedAt = D.now(); await patchLaunch(l, { grad: g }); out.migrated = true; }
  if (dry) return { ...out, dry: true };
  // 3) the curve position's last fees, then its end. Its rent goes back to the wallet that paid for the launch.
  if (curve.exists && !g.closeSig) {
    const f = await X.claimFeeInstructions({ a, nftMint: a.curveNft.publicKey, owner, guard: true }).catch(() => ({ feeY: 0n, instructions: [] }));
    if (f.instructions.length) { try { const sig = await D.send(budgeted(f.instructions, 160_000 + 8_000 * curve.slots.length), [platform]); let got = null; try { got = await gainedInTx(sig, a.platformY); } catch {} out.claimed += got === null ? f.feeY : got; out.signatures.push(sig); g.lastFeeSig = sig; } catch (e) { log(`  ${l.symbol} · graduation: last curve fees · ${String(e?.message || e).slice(0, 110)}`); return { ...out, reason: 'the last fee claim did not land' }; } }
    try { const receiver = l.dlmm?.payer && l.dlmm.payer !== owner.toBase58() ? l.dlmm.payer : owner.toBase58(); const sig = await D.send(budgeted(await X.closePositionInstructions({ a, nftMint: a.curveNft.publicKey, owner, rentReceiver: receiver, ranges: curve.slots }), 90_000 + 6_000 * curve.slots.length), [platform]); g.closeSig = sig; g.rentTo = receiver; out.signatures.push(sig); await patchLaunch(l, { grad: g, curveClosed: true }); }
    catch (e) { log(`  ${l.symbol} · graduation: closing the curve position · ${String(e?.message || e).slice(0, 110)}`); await patchLaunch(l, { grad: g }); return { ...out, reason: 'the curve position is not closed yet' }; }
  } else if (!curve.exists && !l.dlmm?.curveClosed) await patchLaunch(l, { grad: { ...g, closeSig: g.closeSig || 'found-closed' }, curveClosed: true });
  // 4) the supply an add-on reserved leaves its escrow
  if (l.dlmm?.escrow && !g.bagSig) { try { g.bagSig = await L.releaseBag(l, { log }) || 'empty'; out.signatures.push(g.bagSig); await patchLaunch(l, { grad: g }); } catch (e) { log(`  ${l.symbol} · graduation: releasing the reserved supply · ${String(e?.message || e).slice(0, 110)}`); return { ...out, reason: 'the reserved supply is not released yet' }; } }
  g.done = true; await patchLaunch(l, { grad: g }); return { ...out, done: true, grad: g };
}
