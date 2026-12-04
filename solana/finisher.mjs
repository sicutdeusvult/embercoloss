// ui.168 Finisher. A coin launched with `finisherPct` reserves that share of the supply as curve LEFTOVER (DBC never sells it). The
// wallet whose buy completes the curve gets it, and its handle is engraved on the coin page ("Graduated by @alice"). The completing buy is
// a DBC swap2 in PartialFill mode (quoteOnCurve in dbc.mjs): it takes only what the curve still needs and leaves the rest in the wallet, so
// any buy big enough finishes the curve. The keeper, once the pool has migrated: 1) finds the completing buy (the newest buy at or before
// the pool's finish_curve_timestamp, from the trade history, else from the pool's own signatures), engraves it on the launch record;
// 2) withdraws the leftover (shared with the Graduation Airdrop: whichever runs first withdraws, the other sees the signature);
// 3) sends the bag to that wallet. Resumable: every step is in the module state; a batch sent but not confirmed in time is parked, never resent blind.
// The quote surplus above the migration threshold is rounding dust in DBC 0.2 (PartialFill stops exactly at the threshold), so it keeps its usual route.
import { PublicKey, Transaction } from '@solana/web3.js';
import { getAssociatedTokenAddressSync, createAssociatedTokenAccountIdempotentInstruction, createTransferCheckedInstruction, getAccount, TOKEN_PROGRAM_ID, TOKEN_2022_PROGRAM_ID } from '@solana/spl-token';
import { solanaConnection, platformKeypair, dbcClient, listLaunches, saveLaunches, patchMarketRow, tradesBetween, indexPool, decodeSwap, marketSnapshot, SOLANA_ECON, finisherView, creatorXOf } from './dbc.mjs';
import { readModeState, writeModeState, send } from './modes.mjs';
import { recordPayout, recordWalletPayouts } from './ledger.mjs';
import { emit } from './events.mjs';

/** Pure: the completing buy among trades in chronological order: the last buy at or before the finish time (0 = unknown: the last buy). */
export function pickFinisher(trades, finishedAt = 0) {
  let best = null; for (const t of trades || []) { if (t.side !== 'buy' || !(t.baseAmount > 0) || !t.trader) continue; if (finishedAt && t.timestamp > finishedAt) continue; best = t; } return best;
}
/** The bag in raw units: finisherPct of the total supply. Pure. */
export function bagRawFor(l) { return BigInt(Math.round(SOLANA_ECON.totalSupply * Number(l.finisherPct || 0) / 100)) * 10n ** BigInt(SOLANA_ECON.baseDecimals); }
/** The completing buy read from the chain: the pool's newest signatures, decoded like the indexer does, the first buy at or before the finish time. */
export async function finisherFromChain(l, inner, finishedAt, { limit = 60 } = {}) {
  const conn = solanaConnection(); const b58 = v => (v && v.toBase58 ? v.toBase58() : String(v || ''));
  const vaults = inner?.baseVault && inner?.quoteVault ? { base: b58(inner.baseVault), quote: b58(inner.quoteVault) } : undefined;
  const sigs = await conn.getSignaturesForAddress(new PublicKey(l.pool), { limit }, 'confirmed');
  for (const s of sigs) { if (s.err || (finishedAt && Number(s.blockTime || 0) > finishedAt)) continue;
    let tx = null; try { tx = await conn.getParsedTransaction(s.signature, { maxSupportedTransactionVersion: 255, commitment: 'confirmed' }); } catch { continue; } if (!tx?.meta) continue;
    const keys = tx.transaction.message.accountKeys.map(k => k.pubkey?.toBase58?.() || String(k.pubkey || k)); const owner = keys[0] || '';
    const dec = decodeSwap(l, { keys, pre: tx.meta.preTokenBalances || [], post: tx.meta.postTokenBalances || [], owner, preLamports: tx.meta.preBalances?.[0], postLamports: tx.meta.postBalances?.[0], vaults });
    if (dec && dec.baseDelta > 0) return { signature: s.signature, timestamp: Number(s.blockTime || tx.blockTime || 0), side: 'buy', trader: owner, baseAmount: Math.abs(dec.baseDelta), quoteAmount: Math.abs(dec.quoteDelta) }; }
  return null;
}
function engrave(l, f) {
  try { const all = listLaunches(); const row = all.find(x => x.pool === l.pool); if (!row) return; row.finisher = { wallet: f.wallet, signature: f.signature || '', at: Number(f.at || 0), quoteAmount: Number(f.quoteAmount || 0), bagRaw: String(f.bagRaw || '0'), paidSignature: f.paidSignature || '' }; saveLaunches(all); l.finisher = row.finisher; patchMarketRow(l.pool, { finisher: finisherView(row) }); } catch {}
}
const programOfMint = async mint => (await import('./dbc.mjs')).tokenProgramFor(mint); /* ui.198: never guessed */
export async function runFinisher(l, inner, { dry = false, log = () => {} } = {}) {
  if (!(l.finisherPct > 0)) return null;
  const state = readModeState(); const ps = state[l.pool] ||= {}; const f = ps.finisher ||= {}; const a = ps.airdrop ||= {}; const save = () => { state[l.pool] = ps; writeModeState(state); };
  if (f.done) return { action: 'finisher-done', wallet: f.wallet };
  const now = Math.floor(Date.now() / 1000); const finishedAt = Number(inner?.finishCurveTimestamp?.toString?.() || inner?.finishCurveTimestamp || 0) || Number(l.graduatedAt || 0) || 0;
  // 1) who completed the curve
  if (!f.wallet) {
    let t = pickFinisher(tradesBetween(l.pool, 0, finishedAt || now), finishedAt);
    if (!t) { try { await indexPool(l); } catch {} t = pickFinisher(tradesBetween(l.pool, 0, finishedAt || now), finishedAt); }
    if (!t) { try { t = await finisherFromChain(l, inner, finishedAt); } catch (e) { log(`  ${l.symbol} · finisher: chain scan · ${String(e?.message || e).slice(0, 80)}`); } }
    if (!t) { f.attempts = Number(f.attempts || 0) + 1; save(); log(`  ${l.symbol} · finisher: the completing buy is not in the history yet (attempt ${f.attempts})`); if (f.attempts >= 30) { f.done = true; f.note = 'no completing buy could be found; the bag stays with the platform'; save(); } return { action: 'finisher-unknown' }; }
    f.wallet = t.trader; f.signature = t.signature; f.at = t.timestamp; f.quoteAmount = t.quoteAmount; f.baseAmount = t.baseAmount; f.foundAt = now; save(); engrave(l, f);
    const x = creatorXOf(f.wallet); log(`  ${l.symbol} · finisher: 🏁 ${x?.display || f.wallet.slice(0, 6) + '…'} completed the curve (${t.quoteAmount} ${l.quoteTicker}, ${t.signature.slice(0, 8)}…)`);
  }
  if (dry) return { action: 'would-pay-finisher', wallet: f.wallet };
  const platform = platformKeypair(); const pool = new PublicKey(l.pool); const mint = new PublicKey(l.mint); const conn = solanaConnection();
  // 2) the leftover, once (the Graduation Airdrop shares this signature and never withdraws twice)
  if (!a.leftoverSig) { try { const tx = await dbcClient().migration.withdrawLeftover({ payer: platform.publicKey, pool }); a.leftoverSig = await send(tx, [platform]); save(); log(`  ${l.symbol} · finisher: leftover withdrawn · ${a.leftoverSig}`); }
    catch (e) { const msg = String(e?.message || e); a.attempts = Number(a.attempts || 0) + 1; if (/already|withdrawn|NotAllowed|0x/.test(msg) && a.attempts > 2) a.leftoverSig = 'skipped'; save(); log(`  ${l.symbol} · finisher: leftover withdraw failed · ${msg.slice(0, 90)}`); if (!a.leftoverSig) return { action: 'finisher-retry', error: msg.slice(0, 90) }; } }
  // 3) the bag
  const program = await programOfMint(l.mint); const fromAta = getAssociatedTokenAddressSync(mint, platform.publicKey, false, program); const dec = SOLANA_ECON.baseDecimals; const baseUsd = marketSnapshot(l.pool)?.priceUsd || 0;
  const to = new PublicKey(f.wallet); const toAta = getAssociatedTokenAddressSync(mint, to, true, program);
  const book = (sig, raw) => { f.paidSignature = sig; f.bagRaw = raw.toString(); f.done = true; f.paidAt = now; delete f.pending; save(); engrave(l, f); const amount = Number(raw) / 10 ** dec;
    recordWalletPayouts([{ wallet: f.wallet, amount, usd: amount * baseUsd, unit: 'base', kind: 'finisher', pool: l.pool, symbol: l.symbol, quoteTicker: l.symbol, signature: sig, at: now }]);
    recordPayout({ kind: 'finisher', mode: l.mode, pool: l.pool, symbol: l.symbol, quoteMint: l.quoteMint, quoteTicker: l.quoteTicker, quoteUsd: 0, amount: 0, baseAmount: amount, baseUsd, recipients: 1, wallet: f.wallet, signature: sig, claimed: 0, at: now });
    const x = creatorXOf(f.wallet); emit({ kind: 'finisher', pool: l.pool, mint: l.mint, symbol: l.symbol, wallet: f.wallet, usd: amount * baseUsd, extra: { bag: amount, handle: x?.display || '' } });
    log(`  ${l.symbol} · finisher: 🏁 bag of ${amount.toLocaleString()} ${l.symbol} sent to ${x?.display || f.wallet.slice(0, 6) + '…'} · ${sig}`); };
  if (f.pending) { // sent but not confirmed in time: look it up before anything else
    let st = null; try { st = (await conn.getSignatureStatuses([f.pending.sig], { searchTransactionHistory: true })).value?.[0]; } catch {}
    if (st && !st.err && (st.confirmationStatus === 'confirmed' || st.confirmationStatus === 'finalized')) { book(f.pending.sig, BigInt(f.pending.raw)); return { action: 'finisher-paid', wallet: f.wallet }; }
    if (st?.err || now - Number(f.pending.at || 0) > 300) { log(`  ${l.symbol} · finisher: ${f.pending.sig.slice(0, 8)}… ${st?.err ? 'failed on chain' : 'never landed'}, sending again`); delete f.pending; save(); }
    else { log(`  ${l.symbol} · finisher: ${f.pending.sig.slice(0, 8)}… still unconfirmed, waiting`); return { action: 'finisher-retry' }; } }
  const have = await getAccount(conn, fromAta, 'confirmed', program).then(x => x.amount).catch(() => 0n); const want = bagRawFor(l); const raw = have < want ? have : want;
  if (raw <= 0n) { f.tries = Number(f.tries || 0) + 1; save(); log(`  ${l.symbol} · finisher: the platform wallet holds no ${l.symbol} yet (leftover ${a.leftoverSig}); try ${f.tries}`); if (f.tries >= 10) { f.done = true; f.note = 'the leftover never reached the platform wallet'; save(); } return { action: 'finisher-retry' }; }
  if (raw < want) log(`  ${l.symbol} · finisher: wallet holds ${Number(raw) / 10 ** dec} ${l.symbol}, bag is ${Number(want) / 10 ** dec}: sending what is there`);
  const tx = new Transaction(); tx.add(createAssociatedTokenAccountIdempotentInstruction(platform.publicKey, toAta, to, mint, program)); tx.add(createTransferCheckedInstruction(fromAta, mint, toAta, platform.publicKey, raw, dec, [], program));
  try { const sig = await send(tx, [platform]); book(sig, raw); return { action: 'finisher-paid', wallet: f.wallet }; }
  catch (e) { if (e?.landed === null && e?.sig) { f.pending = { sig: e.sig, at: now, raw: raw.toString() }; save(); log(`  ${l.symbol} · finisher: ${String(e.sig).slice(0, 8)}… sent but not confirmed in time, parked`); return { action: 'finisher-retry' }; }
    f.failures = Number(f.failures || 0) + 1; save(); const msg = String(e?.message || e).slice(0, 120); log(`  ${l.symbol} · finisher: send failed · ${msg}`); if (f.failures >= 8) { f.done = true; f.note = `gave up after ${f.failures} failed sends: ${msg}`; save(); } return { action: 'finisher-retry', error: msg }; }
}
