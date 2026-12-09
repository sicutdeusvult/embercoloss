import { emergencyEnabled, emergencySettings, assertLegacyMoneyPath } from './emergency-policy.mjs';
import { runEmergencyFees, emergencyBusy, stopEmergency } from './emergency-fees.mjs';
// Fee keeper: for every pool, claim the accrued partner (platform) trading fee, keep 20%, and hand the creator side (80%)
// to the pool's module (modes.mjs). Runs in-process from server.mjs (SOLANA_KEEPER_ENABLED=1) or via scripts/solana-keeper.mjs.
import { PublicKey, Transaction, SystemProgram, sendAndConfirmTransaction } from '@solana/web3.js';
import { getAssociatedTokenAddressSync, getAccount, createAssociatedTokenAccountIdempotentInstruction, createTransferCheckedInstruction, TOKEN_PROGRAM_ID, TOKEN_2022_PROGRAM_ID } from '@solana/spl-token';
import BN from 'bn.js';
import fs from 'node:fs';
import path from 'node:path';
import { solanaConnection, platformKeypair, dbcClient, claimPartnerFeeTx, listLaunches, listLaunchesAll, invalidateMarkets, sendRaw, withPriorityFee, jupiterUsdPrice, FEATURED_MINTS, SOL_MINT_ADDRESS, forwardMigrationFee, migrationFeeCandidates, saveLaunches, loadQuoteRegistry } from './dbc.mjs';
globalThis.__dbcMod = { loadQuoteRegistry };
import { shareBpsFor, routeBpsFor } from './policy.mjs';
import { recordPayout } from './ledger.mjs';
import { routeShare, normalizeMode, unwrapAllWsol, FEATURED_BURN, isFeaturedBurn } from './modes.mjs';
import { needsKeeperWork, poolIsGraduated, keeperPriority, keeperShouldVisit, keeperIsQuiet, keeperParked, keeperParkable, keeperParkSec, keeperDueNow, resetKeeperState, keeperStopped } from './keeper-select.mjs';
// The keeper concentrates on coins with real size: after a grace window from launch, it only visits coins whose market cap is at
// or above this floor (default $10K). A brand-new coin gets KEEPER_GRACE_SEC (default 1h) to reach it; graduated coins, the platform
// coin and any coin with money parked are always visited regardless. Raise the floor to trim more, lower it to visit more.
export const KEEPER_MIN_MCAP_USD = Number(process.env.SOLANA_KEEPER_MIN_MCAP_USD || 10_000);
export const KEEPER_GRACE_SEC = Number(process.env.SOLANA_KEEPER_GRACE_MIN || 60) * 60;
/** Quiet gate: a coin with no trade since its last visit and nothing due is not fetched at all; every coin is still revisited within this many seconds. */
export const KEEPER_SWEEP_SEC = Math.max(300, Number(process.env.SOLANA_KEEPER_SWEEP_MIN || 30) * 60);

export const KEEPER_INTERVAL_MS = Math.max(60_000, Number(process.env.SOLANA_KEEPER_INTERVAL_MIN || 5) * 60_000);
// A tick should finish well inside the interval (the activity gate keeps it to a few hundred pools). If one runs far past this, a
// single await has wedged (an RPC that never resolves and never rejects): the scheduler arms the next tick anyway and the in-flight
// guard lets it in, so the keeper can never silently stop. Generous by default so a merely-slow tick never trips it. Tunable.
export const KEEPER_MAX_TICK_MS = Math.max(15 * 60_000, 4 * KEEPER_INTERVAL_MS, Number(process.env.SOLANA_KEEPER_MAX_TICK_MIN || 0) * 60_000);
const MIN_CLAIM_USD = Number(process.env.SOLANA_MIN_CLAIM_USD || 0.25); // don't spend a tx to claim dust
// Claims whose confirmation timed out are parked here and settled on the next run from the on-chain transaction, so the
// creator side of a late-landing claim is routed exactly once and never stranded in the platform wallet.
const stateFile = () => path.resolve(process.env.SOLANA_KEEPER_FILE || path.join(path.dirname(path.resolve(process.env.SOLANA_LAUNCHES_FILE || '.data/solana-launches.json')), 'solana-keeper.json'));
import { atomicWrite, readJsonSafe } from './fsutil.mjs';
const readState = () => readJsonSafe(stateFile(), { pending: {} });
const writeState = s => atomicWrite(stateFile(), JSON.stringify(s, null, 2));
/** How much quote the platform ATA gained in a confirmed transaction (exact, from token balance deltas). */
export async function claimedInTx(sig, ata) {
  const tx = await solanaConnection().getParsedTransaction(sig, { maxSupportedTransactionVersion: 255, commitment: 'confirmed' }); if (!tx) return null; if (tx.meta?.err) return 0n;
  const find = arr => (arr || []).find(b => tx.transaction.message.accountKeys[b.accountIndex]?.pubkey?.toBase58?.() === ata.toBase58());
  const pre = BigInt(find(tx.meta?.preTokenBalances)?.uiTokenAmount?.amount || '0'), post = BigInt(find(tx.meta?.postTokenBalances)?.uiTokenAmount?.amount || '0'); return post > pre ? post - pre : 0n;
}
async function settlePending(l, ata, dec, mode, log) {
  const st = readState(); const p = st.pending?.[l.pool]; if (!p) return 0n;
  const age = Date.now() / 1000 - Number(p.at || 0); let claimed = null;
  try { claimed = await claimedInTx(p.signature, ata); } catch {}
  if (claimed === null) { if (age > 600) { delete st.pending[l.pool]; writeState(st); log(`  ${l.symbol}: pending claim ${p.signature.slice(0, 8)}… never landed, dropped`); } return 0n; }
  delete st.pending[l.pool]; writeState(st);
  if (claimed > 0n) { recordPayout({ kind: 'claim', shareBps: routeBpsFor(l), mode, pool: l.pool, symbol: l.symbol, quoteMint: l.quoteMint, quoteTicker: l.quoteTicker, quoteUsd: await jupiterUsdPrice(l.quoteMint).catch(() => 0), claimed: Number(claimed) / 10 ** dec, amount: 0, signature: p.signature, at: Math.floor(Date.now() / 1000), note: 'confirmed late' }); log(`  ${l.symbol}: late claim ${Number(claimed) / 10 ** dec} ${l.quoteTicker} settled · ${p.signature}`); }
  return claimed;
}

/** Claim + route one pool. Returns a summary for logs / the ledger. */
/* Shutdown. Render stops the server on every deploy. It used to exit 2 seconds later whatever the keeper was doing, so a deploy that landed in the middle of a round killed
   it AFTER payments had gone out and BEFORE the ledger row and the state save: on restart the pot still held that money and the round paid everyone again. Now: once a
   stop is requested no NEW coin is started (keeper workers, "Claim now" and admin rounds all come through runPool), and the server waits for the ones in flight. */
let stopping = false, inFlight = 0;
export function requestStop() { stopping = true; stopEmergency(); }
export const keeperBusy = () => inFlight > 0 || emergencyBusy();
export const _resetStopForTest = () => { stopping = false; inFlight = 0; };
const poolsInFlight = new Set(); /* ui.124: one visit per pool at a time; the $EMBER fast lane, coin:kick and the main tick can never route the same pot twice */
export const poolInFlight = pool => poolsInFlight.has(pool);
export async function runPool(l, opts = {}) { if (keeperStopped(l)) return { pool: l?.pool, symbol: l?.symbol, skipped: 'stopped (coins:stop --resume brings it back)', silent: true }; if (emergencyEnabled()) { const r = await runKeeperOnce({ ...opts, only: l.pool }); return r[0]; } if (stopping) return { pool: l?.pool, symbol: l?.symbol, skipped: 'shutting down' }; if (l?.pool && poolsInFlight.has(l.pool)) return { pool: l.pool, symbol: l?.symbol, skipped: 'in flight', silent: true }; inFlight++; if (l?.pool) poolsInFlight.add(l.pool); try { return await runPoolInner(l, opts); } finally { inFlight--; if (l?.pool) poolsInFlight.delete(l.pool); } }
async function runPoolInner(l, { dry = false, log = () => {}, kick = false, floor = 0 } = {}) {
  const conn = solanaConnection(); const owner = platformKeypair(); const dec = l.quoteDecimals || 9;
  const program = await (await import('./dbc.mjs')).tokenProgramFor(l.quoteMint); /* ui.198: never guessed */
  const ata = getAssociatedTokenAddressSync(new PublicKey(l.quoteMint), owner.publicKey, false, program);
  const before = await getAccount(conn, ata, 'confirmed', program).then(a => a.amount).catch(() => 0n);
  const { mode } = normalizeMode({ mode: l.mode, splits: l.splits, creatorWallet: l.creatorWallet, holdersBps: l.holdersBps, payInQuote: l.payInQuote });
  let claimed = await settlePending(l, ata, dec, mode, log), onChainCreator = '', claimError = ''; // claimError: a swallowed DAMM v2 claim failure, surfaced on the result so it lands in the pool's lastError instead of only the log
  /* 🟣 a DLMM Pro coin: one visit claims what the platform's positions earned and graduates the coin when its pool says so (solana/dlmm-keeper.mjs). What it claimed joins `claimed` below and is routed exactly as a curve's fees are. */
  const dv = l.engine === 'dlmm' ? await (await import('./dlmm-keeper.mjs')).visit(l, { dry, log }) : null;
  if (dv) { if (dv.error) claimError = dv.error; if (dv.claimed > 0n) { claimed += dv.claimed; const usdC = await jupiterUsdPrice(l.quoteMint).catch(() => 0); const share = routeBpsFor(l); for (const c of dv.claims) recordPayout({ kind: 'claim', shareBps: share, mode, pool: l.pool, symbol: l.symbol, quoteMint: l.quoteMint, quoteTicker: l.quoteTicker, quoteUsd: usdC, claimed: Number(c.raw) / 10 ** dec, amount: 0, signature: c.signature, at: Math.floor(Date.now() / 1000), source: 'dlmm-pro' }); } }
  const st = dv ? { poolState: dv.inner } : await dbcClient().state.getPool(new PublicKey(l.pool)); const inner = st?.poolState || st; onChainCreator = l.custodial ? '' : (inner?.creator?.toBase58?.() || ''); /* 🤖 ui.289: a custodial launch (the platform signed for an agent's user) pays the creator on the record, never the signer */
  // Graduated when the DBC pool says so OR the record already knows it (dammPool / graduatedAt). The record catches the case a
  // fresh DBC read comes back null or stale after migration, which used to make `migrated` false and skip the DAMM v2 claim.
  const migrated = poolIsGraduated(l, inner);
  // Graduation SURPLUS: the quote the curve collected above its migration threshold. DBC keeps it in a partner bucket until the
  // partner withdraws it - for non-airdrop coins it's routed 80/20 through the module exactly like a trading-fee claim.
  if (migrated && inner && !(l.airdropPct > 0 || l.giftPct > 0) && Number(inner?.isPartnerWithdrawSurplus || 0) === 0) {
    try { const cfgS = await dbcClient().state.getPoolConfig(new PublicKey(l.config)); const cs = cfgS?.poolConfig || cfgS; const surplusRaw = BigInt(inner.quoteReserve?.toString?.() || 0) - BigInt(cs.migrationQuoteThreshold?.toString?.() || 0); const partnerShare = surplusRaw > 0n ? surplusRaw * 80n / 100n : 0n; const usdS = await jupiterUsdPrice(l.quoteMint).catch(() => 0); const surplusUsd = Number(partnerShare) / 10 ** dec * usdS;
      if (partnerShare > 0n && surplusUsd >= MIN_CLAIM_USD) { if (dry) log(`  ${l.symbol}: (dry) would withdraw graduation surplus ≈ ${Number(partnerShare) / 10 ** dec} ${l.quoteTicker} ($${surplusUsd.toFixed(2)})`);
        else { const tx = await dbcClient().migration.partnerWithdrawSurplus({ feeClaimer: owner.publicKey, pool: new PublicKey(l.pool) }); withPriorityFee(tx); tx.feePayer = owner.publicKey; const bh = await conn.getLatestBlockhash('confirmed'); tx.recentBlockhash = bh.blockhash; tx.sign(owner); const sig = await sendRaw(tx.serialize(), { lastValidBlockHeight: bh.lastValidBlockHeight }); let got = null; try { got = await claimedInTx(sig, ata); } catch {} if (!(got > 0n)) got = partnerShare; claimed += got;
          recordPayout({ kind: 'claim', shareBps: routeBpsFor(l), mode, pool: l.pool, symbol: l.symbol, quoteMint: l.quoteMint, quoteTicker: l.quoteTicker, quoteUsd: usdS, claimed: Number(got) / 10 ** dec, amount: 0, signature: sig, at: Math.floor(Date.now() / 1000), source: 'surplus' }); log(`  ${l.symbol}: graduation surplus withdrawn ${Number(got) / 10 ** dec} ${l.quoteTicker} · ${sig}`); } } }
    catch (e) { log(`  ${l.symbol}: surplus withdraw · ${String(e?.message || e).slice(0, 100)}`); }
  }
  if (migrated && l.finisherPct > 0) { try { const { runFinisher } = await import('./finisher.mjs'); const r = await runFinisher(l, inner, { dry, log }); if (r && r.action !== 'finisher-done') log(`  ${l.symbol} · finisher: ${r.action}${r.error ? ' · ' + r.error : ''}`); } catch (e) { log(`  ${l.symbol} · finisher: ${String(e?.message || e).slice(0, 100)}`); } } // ui.168: the bag first, then the airdrop shares what is left of the leftover
  if (migrated && (l.airdropPct > 0 || l.giftPct > 0)) { try { const { runAirdrop } = await import('./airdrop.mjs'); const r = await runAirdrop(l, { dry, log }); if (r && r.action !== 'airdrop-done') log(`  ${l.symbol} · airdrop: ${r.action}${r.step ? ' · ' + r.step : ''}${r.error ? ' · ' + r.error : ''}`); } catch (e) { log(`  ${l.symbol} · airdrop: ${String(e?.message || e).slice(0, 100)}`); } }
  if (migrated && !dv) {
    // Graduated: fees accrue to the platform's permanently-locked DAMM v2 position(s). Claim them, then route exactly like on the curve.
    // A failure here (a malformed position, an SDK or RPC hiccup) must NOT sink the whole round: catch it, log it, and let the round go on
    // to route whatever is already claimed so the pot still pays. The per-position toBuffer guard lives inside claimDammFees; this is the
    // outer belt so the "Cannot read properties of undefined (reading 'toBuffer')" class of error can never abort a graduated coin's round.
    try {
      const { claimDammFees } = await import('./damm.mjs'); const r = await claimDammFees(l, { dry });
      if (r.reason) log(`  ${l.symbol}: graduated but ${r.reason}`);
      else if (dry) log(`  ${l.symbol}: (dry) would claim ${Number(r.claimed) / 10 ** dec} ${l.quoteTicker} from ${r.positions} DAMM v2 position(s)`);
      else if (r.signatures.length) { let exact = 0n; for (const sig of r.signatures) { try { const c = await claimedInTx(sig, ata); if (c) exact += c; } catch {} } if (exact > 0n) r.claimed = exact; }
      if (!dry && !r.reason && r.claimed > 0n) { claimed += r.claimed; for (const sig of r.signatures) recordPayout({ kind: 'claim', shareBps: routeBpsFor(l), mode, pool: l.pool, symbol: l.symbol, quoteMint: l.quoteMint, quoteTicker: l.quoteTicker, quoteUsd: await jupiterUsdPrice(l.quoteMint).catch(() => 0), claimed: Number(r.claimed) / 10 ** dec / r.signatures.length, amount: 0, signature: sig, at: Math.floor(Date.now() / 1000), source: 'damm-v2' }); log(`  ${l.symbol}: claimed ${Number(r.claimed) / 10 ** dec} ${l.quoteTicker} from DAMM v2 · ${r.signatures.join(', ')}`); }
    } catch (e) { claimError = `DAMM v2 claim failed: ${String(e?.message || e).slice(0, 140)}`; log(`  ${l.symbol}: DAMM v2 claim skipped this tick, round continues · ${String(e?.message || e).slice(0, 120)}`); }
  }
  // The DBC partner fee bucket stays claimable after migration (fees from the last swaps before graduation) - claim it always.
  const pendingQuote = dv ? 0n /* 🟣 claimed above, from the positions */ : BigInt(inner?.partnerQuoteFee?.toString?.() || '0'); const quoteUsd = await jupiterUsdPrice(l.quoteMint).catch(() => 0);
  if (pendingQuote > 0n && (Number(pendingQuote) / 10 ** dec) * (quoteUsd || 0) >= MIN_CLAIM_USD) {
    const tx = await claimPartnerFeeTx(l, { feeClaimer: owner.publicKey, maxBaseAmount: new BN(0), maxQuoteAmount: new BN(pendingQuote.toString()) }); /* ui.188: v2 claim for transfer-hook pools */
    if (dry) log(`  ${l.symbol}: (dry) would claim ${Number(pendingQuote) / 10 ** dec} ${l.quoteTicker}`);
    else {
      withPriorityFee(tx); tx.feePayer = owner.publicKey; const bh = await conn.getLatestBlockhash('confirmed'); tx.recentBlockhash = bh.blockhash; tx.sign(owner);
      const bytes = tx.serialize(); let sig;
      try { sig = await sendRaw(bytes, { lastValidBlockHeight: bh.lastValidBlockHeight }); }
      catch (e) { if (/timed out/.test(String(e?.message || ''))) { const s = readState(); s.pending = s.pending || {}; const sigOf = (await import('bs58')).default.encode(tx.signature); s.pending[l.pool] = { signature: sigOf, at: Math.floor(Date.now() / 1000) }; writeState(s); log(`  ${l.symbol}: claim ${sigOf.slice(0, 8)}… not confirmed yet, will settle next run`); } throw e; }
      // exact amount from the transaction's token-balance deltas (a load-balanced RPC can serve a stale balance right after confirm)
      let got = null; try { got = await claimedInTx(sig, ata); } catch {} if (got === null || got === 0n) { const after = await getAccount(conn, ata, 'confirmed', program).then(a => a.amount).catch(() => 0n); got = after > before ? after - before : 0n; } if (got === 0n) got = pendingQuote; claimed += got;
      recordPayout({ kind: 'claim', shareBps: routeBpsFor(l), mode, pool: l.pool, symbol: l.symbol, quoteMint: l.quoteMint, quoteTicker: l.quoteTicker, quoteUsd, claimed: Number(got) / 10 ** dec, amount: 0, signature: sig, at: Math.floor(Date.now() / 1000) });
      log(`  ${l.symbol}: claimed ${Number(got) / 10 ** dec} ${l.quoteTicker} · ${sig}`);
    }
  }
  let platformTaken = false;
  { const R = await import('./recovery.mjs'); if (R.RECOVERY.on() && R.RECOVERY.share() === 'platform' && claimed > 0n) { // RECOVERY (platform share): the platform's part → pool; the creator side routes normally below
      const routedC = claimed * BigInt(shareBpsFor(l)) / 10_000n; const platformPart = claimed - routedC;
      if (platformPart > 0n && !dry) { const md = await import('./modes.mjs'); const st0 = md.readModeState(); const key = `${l.pool}#recovery`; const ps = st0[key] || {}; const pot = BigInt(ps.pendingRaw || '0') + platformPart; let out; try { out = await R.recoverPile({ mint: l.quoteMint, ticker: l.quoteTicker, decimals: dec, raw: pot, symbol: l.symbol, log }); } catch (e) { out = { error: String(e?.message || e) }; } const st1 = md.readModeState(); st1[key] = { ...ps, pendingRaw: out?.skipped || out?.error ? pot.toString() : '0', lastRunAt: Math.floor(Date.now() / 1000), lastError: out?.error || '' }; md.writeModeState(st1); if (out?.error) log(`  🛟 ${l.symbol}: recovery (platform share) failed · ${out.error.slice(0, 100)}`); }
      claimed = routedC; platformTaken = true; /* the creator side continues below; the platform part is already in the pool */ }
    else if (R.RECOVERY.on() && claimed > 0n) { // RECOVERY MODE (all): every claimed fee → EMBER-MET pool depth
      const md = await import('./modes.mjs'); const st0 = md.readModeState(); const key = `${l.pool}#recovery`; const ps = st0[key] || {}; const pot = BigInt(ps.pendingRaw || '0') + claimed;
      let out; try { out = dry ? { dry: true } : await R.recoverPile({ mint: l.quoteMint, ticker: l.quoteTicker, decimals: dec, raw: pot, symbol: l.symbol, log }); } catch (e) { out = { error: String(e?.message || e) }; }
      const st1 = md.readModeState(); st1[key] = { ...ps, pendingRaw: out?.skipped || out?.error ? pot.toString() : '0', lastRunAt: Math.floor(Date.now() / 1000), lastError: out?.error || '', lastErrorAt: out?.error ? Math.floor(Date.now() / 1000) : 0 }; md.writeModeState(st1);
      if (out?.error) log(`  🛟 ${l.symbol}: recovery failed · ${out.error.slice(0, 120)} (kept in the recovery pot)`);
      return { pool: l.pool, symbol: l.symbol, claimed: claimed.toString(), routed: claimed.toString(), action: out?.error ? 'recovery-error' : out?.skipped ? 'recovery-wait' : 'recovery', error: out?.error }; } }
  const routed = platformTaken ? claimed : claimed * BigInt(routeBpsFor(l)) / 10_000n; /* ui.202: on a Gacha coin this includes the platform part (the boost); the rest is the treasury's */ // the module's side (creator share, or 90% for a Stock Basket); the platform's part is booked for the treasury sweep (or already in the pool)
  if (!dry && claimed > routed) { const plat = claimed - routed;
    if (plat > 0n) { const st = readState(); st.treasury ||= {}; const k = l.quoteMint; st.treasury[k] = { raw: (BigInt(st.treasury[k]?.raw || '0') + plat).toString(), ticker: l.quoteTicker, decimals: dec, at: Math.floor(Date.now() / 1000) }; writeState(st); } }
  if (onChainCreator && onChainCreator !== l.creatorWallet) log(`    note: record creator ${l.creatorWallet.slice(0, 6)}… ≠ on-chain creator ${onChainCreator.slice(0, 6)}…, paying the on-chain creator`);
  const r = await routeShare(l, routed.toString(), { dry, onChainCreator, ...(kick ? { minUsdOverride: floor > 0 ? floor : 10, ignoreSlot: true } : {}) }); /* ui.243: a kick carries its own floor; dbc:all passes $0.01, take-all */
  /* ui.257 · the toll lane: a toll coin's transfer fee (withheld in the coin on every transfer, every venue) is harvested and routed here, beside the pool-fee round.
     Its own 15-minute grid, its own state (`${pool}#toll`); a failure is a line and a lastError, never the pool's round. */
  let toll = null; if (Number(l.toll?.bps) > 0) { try { const T = await import('./toll.mjs'); toll = await T.tollTick(l, { dry, log, kick }); if (toll && !['waiting-interval', 'nothing', 'not-a-toll-coin'].includes(toll.action)) log(`  ${l.symbol} · toll ${l.toll.bps / 100}%: ${toll.action}${toll.potUsd !== undefined ? ` · pot $${Number(toll.potUsd).toFixed(2)}` : ''}${toll.recipients !== undefined ? ` · ${toll.recipients} holders` : ''}${toll.winner ? ` · ${String(toll.winner).slice(0, 6)}…` : ''}${toll.error ? ` · ${toll.error}` : ''}`); } catch (e) { log(`  ${l.symbol} · toll: ${String(e?.message || e).slice(0, 120)}`); } }
  const proQuiet = ['pro-standing', 'pro-watching'].includes(r.action) && claimed === 0n && !r.error && !claimError; /* ⛏ a DLMM Pro book that was looked after and needed nothing: counted, not listed */
  const silent = ['nothing', 'waiting-interval', 'below-minimum'].includes(r.action) && claimed === 0n && !r.error && !claimError && !(r.jackpot?.action && r.jackpot.action !== 'jackpot-already-paid' && !r.jackpot.quiet); // no claim, no payout, no error, no jackpot news: not worth a line; the tick summary counts these (ui.133: a jackpot draw that paid, rolled over, came up short or failed is always a line)
  if (!silent && !proQuiet) log(`  ${l.symbol} · ${mode}: ${r.action}${r.pendingUsd !== undefined ? ` · pending $${Number(r.pendingUsd).toFixed(2)}` : ''}${r.recipients !== undefined ? ` · ${r.recipients} holders` : ''}${r.burned ? ` · burned ${Number(r.burned) / 1e6} ${l.symbol}` : ''}${r.winners ? ` · winners ${r.winners.map(w => String(w).slice(0, 4)).join(',')}` : ''}${r.action === 'guarding' ? ` · ${(r.drawdown * 100).toFixed(1)}% below 24h high (trigger ${r.triggerPct}%)` : ''}${r.jackpot ? ` · jackpot: ${r.jackpot.action}${r.jackpot.winner ? ' → ' + String(r.jackpot.winner).slice(0, 6) + '…' : ''}${r.jackpot.error ? ' ' + r.jackpot.error : ''}` : ''}${r.results ? ' · ' + r.results.map(x => `${x.wallet.slice(0, 6)}… ${x.failed ? 'FAILED ' + x.failed : '✅'}`).join(' | ') : ''}`);
  let paper = null; if (l.mode === 'paper') { try { const P = await import('./paper-mill.mjs'); if (P.PAPER.enabled) { paper = await P.paperTick(l, { dry, log, kick, io: await P.makeIo({ log: m => log(`  🏭 ${l.symbol}: ${m}`) }) }); if (paper && !['waiting-interval', 'nothing', 'not-a-paper-coin'].includes(paper.action)) log(`  ${l.symbol} · paper mill: ${paper.action}${paper.error ? ` · ${paper.error}` : ''}`); } } catch (e) { log(`  ${l.symbol} · paper mill: ${String(e?.message || e).slice(0, 120)}`); } } /* 🏭 ui.259: the hourly lane */
  let friends = null; if (l.mode === 'friends') { try { const FR = await import('./friends.mjs'); if (FR.FRIENDS.enabled) { const FC = await import('./friends-core.mjs'); friends = await FR.friendsTick(l, { dry, log, io: await FC.liveIo({ log: m => log(`  👾 ${l.symbol}: ${m}`) }) }); if (friends && !['open', 'not-a-friends-coin'].includes(friends.action) && !/^waiting/.test(friends.action)) log(`  👾 ${l.symbol}: ${friends.action}${friends.error ? ` · ${friends.error}` : ''}`); } } catch (e) { log(`  👾 ${l.symbol}: ${String(e?.message || e).slice(0, 120)}`); } } /* 👾 ui.314: the build and the draws also run on the watch every few seconds; the tick is the slow hand */
  let yolo = null; if (l.mode === 'yolo') { try { const Y = await import('./yolo-mill.mjs'); if (Y.LANE.enabled) { yolo = await Y.yoloTick(l, { dry, log, kick, io: await Y.liveIo({ log: m => log(`  🎰 ${l.symbol}: ${m}`) }) }); if (yolo && !['waiting-interval', 'nothing', 'not-a-yolo-coin'].includes(yolo.action)) log(`  ${l.symbol} · yolo: ${yolo.action}${yolo.error ? ` · ${yolo.error}` : ''}`); } } catch (e) { log(`  ${l.symbol} · yolo: ${String(e?.message || e).slice(0, 120)}`); } } /* 🎰 ui.271: the hourly lane */
  return { pool: l.pool, symbol: l.symbol, claimed: claimed.toString(), routed: routed.toString(), ...r, silent: (silent || proQuiet) && (!toll || ['waiting-interval', 'nothing', 'not-a-toll-coin', 'below-minimum'].includes(toll.action)) && (!paper || ['waiting-interval', 'nothing', 'not-a-paper-coin'].includes(paper.action)) && (!yolo || ['waiting-interval', 'nothing', 'not-a-yolo-coin'].includes(yolo.action)) && (!friends || friends.action === 'open' || /^waiting/.test(friends.action)), ...(claimError ? { claimError } : {}), ...(toll ? { toll } : {}), ...(paper ? { paper } : {}), ...(yolo ? { yolo } : {}), ...(friends ? { friends } : {}) };
}

let running = false; let runningSince = 0; let lastAuditAt = 0; let sideBusy = false;
/** Last completed tick - surfaced on /api/solana/status as `keeperTick` so a stalled keeper is visible without the logs. */
const lastTick = { at: 0, ms: 0, pools: 0, skipped: 0 };
export const keeperStats = () => ({ lastTickAt: lastTick.at || 0, lastTickMs: lastTick.ms || 0, lastPools: lastTick.pools || 0, skippedBoundaries: lastTick.skipped || 0, intervalMs: KEEPER_INTERVAL_MS, concurrency: Math.max(1, Number(process.env.SOLANA_KEEPER_CONCURRENCY || 6)), running });
const priceCache = new Map(); // last USD price seen per pair token (filled by the sweep), for /status
/** Everything the keeper wallet must KEEP of a pair token: every module's parked pot / jackpot / carry on pools quoted in it, the
 *  scheduled burn campaign's unburnt stock (for $EMBER), plus an optional per-mint reserve (SOLANA_TREASURY_RESERVE="MINT:amount,…").
 *  The sweep only ever moves what is free after these. */
export async function obligationsRaw(mint, decimals) { /* exported for basket:boost, which must never spend what a module pot or a holder is owed */
  return (await obligationsBreakdown(mint, decimals)).reduce((a, r) => a + r.raw, 0n);
}
/** ui.186: the same sum, row by row, so an operator can see WHAT the wallet owes (gacha:status --wallet): { source, label, raw } per pot, pool and bucket. */
export async function obligationsBreakdown(mint, decimals) {
  const rows = []; const add = (source, label, raw) => { if (raw > 0n) rows.push({ source, label, raw }); }; const launches = listLaunches(); const quoteOf = new Map(launches.map(l => [l.pool, l.quoteMint])); const symOf = new Map(launches.map(l => [l.pool, l.symbol]));
  try { const md = await import('./modes.mjs'); const st = md.readModeState(); for (const [key, v] of Object.entries(st)) { const pool = key.split('#')[0]; if (quoteOf.get(pool) !== mint) continue; for (const f of ['pendingRaw', 'parkedRaw', 'jackpotRaw', 'carryRaw', 'owedRaw', 'carryPayRaw']) add('pot', `${symOf.get(pool) || pool.slice(0, 6)}${key.includes('#') ? '#' + key.split('#')[1] : ''} ${f.replace(/Raw$/, '')}`, BigInt(v[f] || '0')); }
    for (const [key, v] of Object.entries(st)) if (v.owedPayMint === mint) add('owed-pay', `${symOf.get(key.split('#')[0]) || key.slice(0, 6)} owedPay`, BigInt(v.owedPayRaw || '0')); } catch {}
  try { const { ensurePlan, PLAN } = await import('./burnplan.mjs'); if (PLAN?.mint === mint && process.env.EMBER_BURN_ENABLED === '1') { const plan = ensurePlan(); let raw = 0n; for (const s of plan.schedule || []) if (!s.sig) raw += BigInt(Math.round(Number(s.amount || 0) * 10 ** decimals)); add('burn-plan', 'scheduled burns still to run', raw); } } catch {} /* the scheduled slots are owed only while the schedule runs (ui.125) */
  try { const X = await import('./xid.mjs'); add('x-escrow', 'escrow for X handles', X.escrowTotals()[mint] || 0n); } catch {}
  try { const B = await import('./basket.mjs'); add('basket', 'basket stock not yet delivered', B.basketObligations().get(mint) || 0n); } catch {} /* stocks and extras bought for basket holders, not yet delivered */
  try { const R = await import('./reserve.mjs'); add('reserve', 'Reserve Engine holdings owed to redeemers', R.reserveTotals().get(mint) || 0n); } catch {} /* 🅧 ui.329: every pool's reserve is the redeemers', never the treasury's, a basket's or a boost's */
  try { const { USDC_MINT } = await import('./dbc.mjs'); if (mint === USDC_MINT) { const md = await import('./modes.mjs'); const st = md.readModeState(); for (const [key, v] of Object.entries(st)) if (v?.gacha?.usdcRaw) add('gacha-pot', `${symOf.get(key.split('#')[0]) || key.slice(0, 6)} USDC on hand`, BigInt(v.gacha.usdcRaw)); } } catch {} /* 🎴 USDC a coin holds for its next packs (ui.160); the same sum as gacha.gachaObligations */
  try { const V = await import('./veil.mjs'); add('veil-notes', 'Veil notes queued, not yet paid', V.veilObligations().get(mint) || 0n); } catch {} /* 🕶️ ui.187 */
  try { const { SOL_MINT_ADDRESS } = await import('./dbc.mjs'); if (mint === SOL_MINT_ADDRESS) { const S = await import('./sealed.mjs'); add('sealed-round', 'SOL of a sealed round, written down and not deposited yet', S.sealedObligationsLamports()); const md = await import('./modes.mjs'); const st = md.readModeState(); const ran = new Set(S.sealedPools()); for (const l of launches) if (S.isSealedMode(l.mode) || ran.has(l.pool)) add('sealed-carry', `${l.symbol} SOL owed to a sealed round (converted, or drained back out of its vault)`, BigInt(st[l.pool]?.carryLamports || '0')); } } catch {} /* 🧧🌑 Red Packet and Blackout: owed to the coin even after a Council moved it to another module */
  try { const { SOL_MINT_ADDRESS } = await import('./dbc.mjs'); if (mint === SOL_MINT_ADDRESS) { const PR = await import('./pro-route.mjs'); const md = await import('./modes.mjs'); const st = md.readModeState(); const S = await import('./sealed.mjs'); const sealed = new Set([...S.sealedPools(), ...launches.filter(l => S.isSealedMode(l.mode)).map(l => l.pool)]);
    for (const r of PR.proObligations(st)) add('pro-book', `${symOf.get(r.pool) || r.pool.slice(0, 6)} SOL in its DLMM Pro book (budgets not placed yet)`, r.lamports);
    for (const [key, v] of Object.entries(st)) if (v?.pro && !key.includes('#') && !sealed.has(key)) add('pro-carry', `${symOf.get(key) || key.slice(0, 6)} SOL that came back from its DLMM Pro book`, BigInt(v.carryLamports || '0')); } } catch {} /* ⛏ The Wall, Bedrock, Farm, Citadel: owed to the coin even after a Council moved it to another module */
  try { const { USDC_MINT } = await import('./dbc.mjs'); if (mint === USDC_MINT) { const X = await import('./xmoney.mjs'); add('x-money', 'USDC booked to X handles, not off-ramped', X.reservedUsdcRaw()); } } catch {} /* 💵 USDC booked to X handles, not yet off-ramped */
  try { const { USDC_MINT } = await import('./dbc.mjs'); const Y = await import('./yolo-mill.mjs'); const md = await import('./modes.mjs'); const st = md.readModeState(); /* 🎰 ui.277: what the YOLO lane holds in the platform wallet between legs */
    for (const [key, v] of Object.entries(st)) { if (!key.endsWith('#yolo')) continue; const sym = symOf.get(key.split('#')[0]) || key.slice(0, 6); if (mint === Y.JUPUSD_MINT) add('yolo-pot', `${sym} YOLO pot (JupUSD for the coin's wallet)`, BigInt(v.potRaw || '0')); }
    if (mint === USDC_MINT) for (const [key, v] of Object.entries(st)) if (key.endsWith('#paper')) add('paper-pot', `${symOf.get(key.split('#')[0]) || key.slice(0, 6)} Paper Mill pot (USDC for the bridge)`, BigInt(v.potRaw || '0')); } catch {}
  for (const part of String(process.env.SOLANA_TREASURY_RESERVE || '').split(',')) { const [m, a] = part.split(':'); if (m?.trim() === mint && Number(a) > 0) add('reserve', 'SOLANA_TREASURY_RESERVE', BigInt(Math.round(Number(a) * 10 ** decimals))); }
  return rows;
}
/** Treasury sweep: the platform's share of every claim accumulates per pair token in the keeper wallet; once a token's pile is worth
 *  SOLANA_TREASURY_SWEEP_MIN_USD it is sent to SOLANA_PLATFORM_RECEIVER (Fg5F… by default) and written to the ledger as `treasury`.
 *  SOL keeps a fee buffer. Nothing is swept when no receiver is configured - the share simply stays in the keeper wallet. */
export const TREASURY = { receiver: String(process.env.SOLANA_PLATFORM_RECEIVER || 'Fg5Fs1Bn1bXAKZDM6FiDM2iLEvtzvA9rY7eMMhwjBM1z').trim(), minUsd: Number(process.env.SOLANA_TREASURY_SWEEP_MIN_USD || 25), solBufferSol: Number(process.env.SOLANA_TREASURY_SOL_BUFFER || 1), rpcUrl: String(process.env.SOLANA_TREASURY_RPC_URL || '').trim(), rps: Number(process.env.SOLANA_TREASURY_RPC_RPS || 5) };
/** The sweep gets its own RPC when SOLANA_TREASURY_RPC_URL is set, so it never competes with the main pool. Calls are spaced to stay
 *  under SOLANA_TREASURY_RPC_RPS (default 5 per second). Falls back to the main connection when unset. */
let treasuryConn = null, treasuryLastCall = 0;
async function treasuryConnection() {
  if (!TREASURY.rpcUrl) return solanaConnection();
  if (!treasuryConn) { const { Connection } = await import('@solana/web3.js'); const base = new Connection(TREASURY.rpcUrl, { commitment: 'confirmed', disableRetryOnRateLimit: false }); const gap = Math.ceil(1000 / Math.max(1, TREASURY.rps));
    const origFetch = base._rpcRequest?.bind?.(base); // pace every JSON-RPC request through the same connection
    treasuryConn = new Proxy(base, { get(t, k) { const v = t[k]; if (typeof v !== 'function' || k === 'constructor') return v; return async (...a) => { const wait = treasuryLastCall + gap - Date.now(); if (wait > 0) await new Promise(r => setTimeout(r, wait)); treasuryLastCall = Date.now(); return v.apply(t, a); }; } }); void origFetch; }
  return treasuryConn;
}
export async function sweepTreasury({ dry = false, log = () => {} } = {}) { assertLegacyMoneyPath('legacy treasury sweep');
  if (!TREASURY.receiver) return []; const st = readState(); st.treasuryLastSweepAt = Math.floor(Date.now() / 1000); const owed = st.treasury || {}; const out = []; const owner = platformKeypair(); let conn; try { conn = await treasuryConnection(); } catch (e) { note(st, '-', 'rpc', `FAILED to open the treasury RPC: ${String(e?.message || e).slice(0, 120)}`); return []; } let receiver; try { receiver = new PublicKey(TREASURY.receiver); } catch { return []; }
  if (receiver.equals(owner.publicKey)) { note(st, '-', 'self', 'receiver is the keeper wallet: the platform share stays in the keeper wallet, nothing to sweep. Set SOLANA_PLATFORM_RECEIVER to a different wallet to move it out.'); return []; }
  for (const [mint, v] of Object.entries(owed)) { const raw = BigInt(v.raw || '0'); if (raw <= 0n) continue; const dec = Number(v.decimals || 9); let usd = await jupiterUsdPrice(mint).catch(() => 0); if (!(usd > 0)) { try { const { listMarkets } = await import('./dbc.mjs'); const rows = await listMarkets(); usd = Number(rows.find(r => r.quoteMint === mint && r.quoteUsd > 0)?.quoteUsd || 0); } catch {} } priceCache.set(mint, usd); const ui = Number(raw) / 10 ** dec;
    if (!(usd > 0)) { try { usd = Number((await import('./dbc.mjs')).loadQuoteRegistry().quotes.find(q => q.mint === mint)?.usdPrice || 0); } catch {} }
    if (!(usd > 0)) { if (ui < 1) { note(st, mint, v.ticker, `no USD price for ${v.ticker} and under 1 token, skipped`); continue; } usd = TREASURY.minUsd; /* unknown price: treat any pile ≥ 1 token as over the floor and send it */ } if (ui * usd < TREASURY.minUsd) { note(st, mint, v.ticker, `queued ${ui.toFixed(4)} ${v.ticker} ≈ $${(ui * usd).toFixed(2)} (under $${TREASURY.minUsd})`, true); continue; }
    // what is actually free in the wallet: balance − every module's obligations − reserves. Never sweep more than that.
    let free = 0n; try { if (mint === SOL_MINT_ADDRESS) { const bal = BigInt(await conn.getBalance(owner.publicKey)); free = bal - BigInt(Math.floor(TREASURY.solBufferSol * 1e9)); } else { const mintPk = new PublicKey(mint); const info = await conn.getAccountInfo(mintPk); const program = info?.owner?.equals(TOKEN_2022_PROGRAM_ID) ? TOKEN_2022_PROGRAM_ID : TOKEN_PROGRAM_ID; const from = getAssociatedTokenAddressSync(mintPk, owner.publicKey, false, program); const acct = await getAccount(conn, from, 'confirmed', program).catch(e => ({ amount: -1n, err: String(e?.message || e).slice(0, 80) })); if (acct.amount < 0n) { if (/could not find|TokenAccountNotFound|Invalid/i.test(acct.err)) { note(st, mint, v.ticker, `no ${v.ticker} token account in the keeper wallet, nothing to send`); continue; } note(st, mint, v.ticker, `balance read FAILED (${acct.err}), retry next sweep`); continue; } free = acct.amount; } free -= await obligationsRaw(mint, dec); } catch (e) { note(st, mint, v.ticker, `FAILED reading the wallet balance: ${String(e?.message || e).slice(0, 100)}`); continue; }
    const sendRawAmt = raw < free ? raw : free; const sendUi = Number(sendRawAmt) / 10 ** dec;
    if (sendRawAmt <= 0n || sendUi * usd < TREASURY.minUsd) { note(st, mint, v.ticker, `waiting: ${ui.toFixed(4)} ${v.ticker} booked but only ${Math.max(0, Number(free) / 10 ** dec).toFixed(4)} free in the wallet after module pots and reserves, the rest sweeps as fees arrive`, true); continue; }
    try {
      let sig = '';
      if (dry) { log(`  treasury: would send ${ui.toFixed(4)} ${v.ticker} (≈ $${(ui * usd).toFixed(2)}) → ${TREASURY.receiver.slice(0, 6)}…`); continue; }
      const { send } = await import('./modes.mjs'); // the keeper's normal send path: fresh blockhash + priority fee + retry on the main pool
      if (mint === SOL_MINT_ADDRESS) { const tx = new Transaction().add(SystemProgram.transfer({ fromPubkey: owner.publicKey, toPubkey: receiver, lamports: sendRawAmt })); sig = await send(tx, [owner]); }
      else { const mintPk = new PublicKey(mint); const info = await conn.getAccountInfo(mintPk); const program = info?.owner?.equals(TOKEN_2022_PROGRAM_ID) ? TOKEN_2022_PROGRAM_ID : TOKEN_PROGRAM_ID; const from = getAssociatedTokenAddressSync(mintPk, owner.publicKey, false, program); const to = getAssociatedTokenAddressSync(mintPk, receiver, true, program); const tx = new Transaction(); try { await getAccount(conn, to, 'confirmed', program); } catch { tx.add(createAssociatedTokenAccountIdempotentInstruction(owner.publicKey, to, receiver, mintPk, program)); } tx.add(createTransferCheckedInstruction(from, mintPk, to, owner.publicKey, sendRawAmt, dec, [], program)); sig = await send(tx, [owner]); }
      st.treasury[mint].raw = (raw - sendRawAmt).toString(); writeState(st); recordPayout({ kind: 'treasury', mode: 'platform', pool: 'platform', symbol: 'PLATFORM', quoteMint: mint, quoteTicker: v.ticker, amount: sendUi, quoteUsd: usd, claimed: 0, recipients: 1, signature: sig, at: Math.floor(Date.now() / 1000), note: `platform share → ${TREASURY.receiver.slice(0, 6)}…${sendRawAmt < raw ? ` (partial: ${((Number(sendRawAmt) / Number(raw)) * 100).toFixed(0)}% of the booked pile was free)` : ''}` });
      log(`  treasury: ${sendUi.toFixed(4)} ${v.ticker} (≈ $${(sendUi * usd).toFixed(2)}) → ${TREASURY.receiver.slice(0, 6)}… · ${sig}`); note(st, mint, v.ticker, `sent ${sendUi.toFixed(4)} ${v.ticker} ≈ $${(sendUi * usd).toFixed(2)}${sendRawAmt < raw ? ` (partial, ${ui.toFixed(4)} booked)` : ''} · ${sig}`); out.push({ mint, ui: sendUi, sig });
    } catch (e) { const msg = String(e?.message || e).replace(/\s+/g, ' ').slice(0, 160); log(`  treasury: ${v.ticker} sweep failed · ${msg}`); note(st, mint, v.ticker, `FAILED ${v.ticker}: ${msg}`); }
  }
  return out;
}
/** EXTRA official pools: DAMM v2 pools the platform made by hand and permanently locked next to a coin's migration pool, listed as
 *  `extraDammPools` on its launch record (the $EMBER/SOL and $EMBER/USDC pools from `npm run ember:pool`). Their fees are in the POOL's
 *  own quote token (SOL, USDC), not the coin's pair token (MET for $EMBER), so they cannot go through the coin's per-launch module
 *  route. They are claimed here every tick, recorded in the ledger under the coin, and booked in full to the platform treasury pile for
 *  that token, which the sweep moves out. Captured and visible, never stranded. Routing a share of them into the coin's module (a swap
 *  into its pair token, or a buyback) is a separate step layered on top of this. A failure on one pool never stops the others. */
export async function claimExtraPools({ dry = false, log = () => {} } = {}) {
  const launches = listLaunches().filter(l => !keeperStopped(l) && Array.isArray(l.extraDammPools) && l.extraDammPools.length); if (!launches.length) return [];
  const { claimPoolFees, extraOfficialPools } = await import('./damm.mjs'); const reg = loadQuoteRegistry().quotes; const out = [];
  for (const l of launches) for (const p of await extraOfficialPools(l)) {
    try {
      const r = await claimPoolFees(l, p, { dry }); const q = reg.find(x => x.mint === r.quoteMint); const ticker = q?.ticker || (r.quoteMint === SOL_MINT_ADDRESS ? 'SOL' : r.quoteMint.slice(0, 4)); const dec = q?.decimals ?? (r.quoteMint === SOL_MINT_ADDRESS ? 9 : 6);
      if (dry) { if (r.claimed > 0n) log(`  ${l.symbol}: (dry) would claim ${Number(r.claimed) / 10 ** dec} ${ticker} from extra pool ${p.pool.slice(0, 6)}…`); out.push({ pool: p.pool, dry: true, claimed: r.claimed.toString() }); continue; }
      if (!(r.claimed > 0n)) { out.push({ pool: p.pool, claimed: '0' }); continue; }
      const ui = Number(r.claimed) / 10 ** dec; const usd = await jupiterUsdPrice(r.quoteMint).catch(() => 0); const now = Math.floor(Date.now() / 1000);
      for (const sig of r.signatures) recordPayout({ kind: 'claim', shareBps: 0, mode: l.mode, pool: l.pool, symbol: l.symbol, quoteMint: r.quoteMint, quoteTicker: ticker, quoteUsd: usd, claimed: ui / Math.max(1, r.signatures.length), amount: 0, signature: sig, at: now, source: 'damm-v2-extra', extraPool: p.pool });
      const st = readState(); st.treasury ||= {}; st.treasury[r.quoteMint] = { raw: (BigInt(st.treasury[r.quoteMint]?.raw || '0') + r.claimed).toString(), ticker, decimals: dec, at: now }; writeState(st);
      if (r.quoteMint === SOL_MINT_ADDRESS) { try { await unwrapAllWsol(platformKeypair()); } catch {} } // the claim lands as wrapped SOL; the sweep reads native
      log(`  ${l.symbol}: claimed ${ui.toFixed(4)} ${ticker} ($${(ui * usd).toFixed(2)}) from extra pool ${p.pool.slice(0, 6)}… → platform treasury · ${r.signatures.join(', ')}`);
      out.push({ pool: p.pool, claimed: r.claimed.toString(), ticker, usd: ui * usd });
    } catch (e) { log(`  ${l.symbol}: extra pool ${p.pool.slice(0, 6)}… claim failed · ${String(e?.message || e).slice(0, 120)}`); out.push({ pool: p.pool, error: String(e?.message || e).slice(0, 120) }); }
  }
  return out;
}
/** ⚙️ ui.327 · the timed LP lock's handover (SOLANA_LP_LOCK_DAYS): every graduated coin whose lock has run gets its DAMM v2 position handed to its creator, after one
 *  last claim-and-route visit (damm.mjs releaseLockedLiquidity). One pass at a time; the lane in startKeeper runs it every LP_RELEASE_INTERVAL_MS, the admin trigger
 *  (`POST /api/solana/keeper/run?job=lp-release`) and `npm run lp:release` call it by hand. Nothing happens, and nothing is read, on a deployment without a lock. */
export const LP_RELEASE_INTERVAL_MS = Math.max(60_000, Number(process.env.SOLANA_LP_RELEASE_MINUTES || 10) * 60_000);
let lpReleasing = false;
export async function runLpRelease({ dry = false, log = console.log } = {}) {
  if (lpReleasing) return [{ skipped: 'a handover pass is already running' }]; if (stopping) return [{ skipped: 'shutting down' }]; lpReleasing = true; inFlight++;
  try { const DM = await import('./damm.mjs'); const out = await DM.releaseLockedLiquidity({ dry, log }); const done = out.filter(r => r.released).length, failed = out.filter(r => r.error).length; if (out.length) log(`[lp lock] ${out.length} coin(s) due · ${dry ? 'dry run' : `${done} handed over`}${failed ? ` · ${failed} failed` : ''}`); return out; }
  finally { lpReleasing = false; inFlight--; }
}
/** Keep the last 30 sweep outcomes in the keeper state so /status and treasury:check can show why a pile is not moving. */
let noteSink = null; export const setTreasuryNoteSink = f => { noteSink = f; };
function note(st, mint, ticker, msg, quiet = false) { st.treasuryLog = [...(st.treasuryLog || []).filter(x => !(quiet && x.mint === mint && x.quiet)), { at: Math.floor(Date.now() / 1000), mint, ticker, msg, quiet }].slice(-80); writeState(st); if (noteSink) noteSink(`  ${String(ticker).padEnd(9)} ${msg}`); }
const lastPriceOf = mint => { try { const { loadQuoteRegistry } = globalThis.__dbcMod || {}; const q = loadQuoteRegistry?.().quotes.find(x => x.mint === mint); return Number(q?.usdPrice || 0); } catch { return 0; } };
export const _readStateForOps = () => readState(); export const _writeStateForOps = s => writeState(s);
export const treasuryState = () => { const st = readState(); const px = m => { try { return Number(priceCache.get(m) || 0); } catch { return 0; } }; return { receiver: TREASURY.receiver, minUsd: TREASURY.minUsd, log: (st.treasuryLog || []).slice(-12).reverse(), lastSweepAt: Number(st.treasuryLastSweepAt || 0), rpc: TREASURY.rpcUrl ? (() => { try { return new URL(TREASURY.rpcUrl).hostname; } catch { return 'custom'; } })() : 'main pool', owed: Object.entries(st.treasury || {}).map(([mint, v]) => { const ui = Number(v.raw || 0) / 10 ** Number(v.decimals || 9); return { mint, ticker: v.ticker, ui, usd: ui * px(mint), at: v.at }; }) }; };
export async function runKeeperOnce({ dry = false, log = console.log, only = '', kick = false, allCoins = false, floor = 0 } = {}) {
  if (emergencyEnabled()) {
    const settings = emergencySettings();
    if (!dry && !settings.autoExecute) { log('[emergency] legacy payouts frozen; automatic emergency execution is OFF'); return [{ emergency: true, frozen: true, autoExecute: false }]; }
    const report = await runEmergencyFees({ execute: !dry && settings.autoExecute, only, log });
    return [{ ...report, emergency: true }];
  }
  if (running && !only) { if (Date.now() - runningSince < KEEPER_MAX_TICK_MS) { lastTick.skipped = (lastTick.skipped || 0) + 1; log(`[keeper] previous tick still running (${Math.round((Date.now() - runningSince) / 1000)}s), this boundary skipped · raise SOLANA_KEEPER_CONCURRENCY / SOLANA_RPC_PRIMARY_RPS if this repeats`); return []; } log(`[keeper] previous tick has been running ${Math.round((Date.now() - runningSince) / 1000)}s (> ${Math.round(KEEPER_MAX_TICK_MS / 1000)}s watchdog): it wedged on a hung call, starting a fresh tick so automation never stops`); }
  if (!only) { running = true; runningSince = Date.now(); } const out = [];
  // Pools are independent; run several at once so a tick over hundreds of pools finishes in minutes, not tens of minutes.
  const t0 = Date.now(); let launches = listLaunches().filter(l => (!only || l.pool === only || l.mint === only) && !keeperStopped(l)); /* ui.198: a stopped coin is never visited, not even by a kick */ let idx = 0; const conc = Math.max(1, Number(process.env.SOLANA_KEEPER_CONCURRENCY || 6));
  // RETIRED COINS (ui.99): the policy runs once per tick without RPC (coins that never reached $500 of volume are retired, their dust booked to
  // the treasury), then every retired coin is dropped before any gate: no pool read, no holder scan, no line. A targeted run (coin:kick) still goes.
  // 🕶️ ui.187 Veil: notes whose moment has come are paid first, whatever else the tick does (one payer call per coin; a kick on one coin drains that coin's notes)
  if (!dry) { try { const V = await import('./veil.mjs'); const md = await import('./modes.mjs'); const Gh = await import('./ghost.mjs'); const { recordPayout } = await import('./ledger.mjs'); const r = await V.drainNotes({ only, log, pay: (l, recipients, signer) => md.payQuote(l, recipients, signer, { forceAta: true }), ghost: Gh, launches: listLaunches().filter(l => !keeperStopped(l)), platform: platformKeypair(), record: ({ l, paid, raw, now }) => { try { recordPayout({ kind: 'holders', mode: 'veil', pool: l.pool, symbol: l.symbol, quoteMint: l.quoteMint, quoteTicker: l.quoteTicker, quoteDecimals: l.quoteDecimals, amount: Number(raw) / 10 ** (l.quoteDecimals || 9), paidQuote: Number(raw) / 10 ** (l.quoteDecimals || 9), recipients: paid.length, claimed: 0, signature: paid[0]?.signature || '', at: now, note: `veil: ${paid.length} note(s) paid` }); } catch {} } }); if (r.paid || r.carried) log(`[keeper] 🕶️ veil: ${r.paid} note(s) paid across ${r.pools} coin(s)${r.carried ? `, ${r.carried} carried` : ''}`); } catch (e) { log(`[keeper] veil notes skipped · ${String(e?.message || e).slice(0, 100)}`); } }
  if (!only) { try { const R = await import('./retire.mjs'); await R.autoRetire({ log, dry }); } catch (e) { log(`[keeper] retire policy skipped · ${String(e?.message || e).slice(0, 80)}`); } const before = launches.length; launches = launches.filter(l => !l.retired); if (before > launches.length) log(`[keeper] ${before - launches.length} retired coin(s) skipped (coins:retire --list)`); }
  // ACTIVITY GATE (no RPC). Before reading any pool state, drop the small-cap long tail using the in-memory market snapshot + mode
  // state, so a tick over thousands of coins becomes a tick over the few that can actually need work. After a 1h grace from launch a
  // coin is kept only if its market cap is >= KEEPER_MIN_MCAP_USD (default $10K); featured, graduated, and any coin with money parked
  // are always kept so nothing is stranded. Everything under the floor is skipped until it trades up past it, or is kicked with coin:kick.
  if (!only && !allCoins) { try { const { marketVolumeMap } = await import('./dbc.mjs'); const { readModeState } = await import('./modes.mjs'); const vol = marketVolumeMap(); const ms0 = readModeState(); const nowS = Math.floor(Date.now() / 1000); const before0 = launches.length;
    launches = launches.filter(l => keeperShouldVisit(l, ms0[l.pool], vol.get(l.pool), KEEPER_MIN_MCAP_USD, nowS, FEATURED_MINTS.includes(l.mint), KEEPER_GRACE_SEC));
    log(`[keeper] activity gate: ${launches.length}/${before0} coins (skipped ${before0 - launches.length} under $${KEEPER_MIN_MCAP_USD} mcap after ${Math.round(KEEPER_GRACE_SEC / 60)}m with nothing parked)`); } catch (e) { log(`[keeper] activity gate skipped · ${String(e?.message || e).slice(0, 80)}`); } }
  // one batched read of the SURVIVORS' pool state, then only visit pools that can actually need work: fees waiting in the curve,
  // graduated (DAMM fees + surplus), or parked funds / a running module. Idle curve pools (the long tail) are already gated out above.
  try { const { prefetchPoolStates, poolState } = await import('./dbc.mjs'); const { readModeState } = await import('./modes.mjs'); await prefetchPoolStates(launches, { maxAgeMs: 60_000 }); const ms = readModeState(); const before = launches.length;
    const cached = await Promise.all(launches.map(l => poolState(l.pool, l.config, { maxAgeMs: 120_000 }).catch(() => null)));
    launches = launches.filter((l, i) => needsKeeperWork(l, cached[i], ms[l.pool]));
    log(`[keeper] ${launches.length}/${before} pools need work this tick`); } catch (e) { log(`[keeper] prefilter skipped · ${String(e?.message || e).slice(0, 80)}`); }
  // QUIET GATE (no RPC): of the survivors, a coin visited recently with no trade since, no claim to settle and no pot due before its
  // next round boundary is not fetched at all. It is revisited within KEEPER_SWEEP_SEC regardless, so a swap the trade feed missed
  // waits at most that long. A kick or a single-pool run always goes.
  if (!only && !kick) { try { const { marketVolumeMap } = await import('./dbc.mjs'); const md = await import('./modes.mjs'); const vol = marketVolumeMap(); const ms = md.readModeState(); const pend = readState().pending || {}; const nowS = Math.floor(Date.now() / 1000); const before = launches.length; const beforeList = launches;
    launches = launches.filter(l => { let iv = 15; try { iv = Number(md.modeParams(l, l.mode)?.intervalMin || 15); } catch {} return !keeperIsQuiet(l, ms[l.pool], vol.get(l.pool), pend[l.pool], nowS, iv, KEEPER_SWEEP_SEC); });
    const parked = launches.length < before ? beforeList.filter(x => !launches.includes(x) && keeperParked(ms[x.pool], nowS)).length : 0;
    if (before > launches.length) log(`[keeper] quiet gate: ${before - launches.length} coin(s) skipped without a fetch (no trade since their last visit, nothing due${parked ? `, ${parked} parked on a repeated error` : ''}), ${launches.length} to visit · everyone else is revisited within ${Math.round(KEEPER_SWEEP_SEC / 60)}m`); } catch (e) { log(`[keeper] quiet gate skipped · ${String(e?.message || e).slice(0, 80)}`); } }
  // ui.197: coins whose round is DUE NOW run first (a pot whose slot just rolled over is the one that is late if it waits), then EMBER,
  // then graduated coins (real locked-LP fee streams) ahead of the idle curve tail, so money never waits behind it
  { let due = new Set(); try { const md = await import('./modes.mjs'); const ms = md.readModeState(); const nowS = Math.floor(Date.now() / 1000); for (const l of launches) { let iv = 15; try { iv = Number(md.modeParams(l, l.mode)?.intervalMin || 15); } catch {} if (keeperDueNow(ms[l.pool], nowS, iv)) due.add(l.pool); } if (due.size) log(`[keeper] ${due.size} coin(s) with a round due now go first`); } catch {}
    const key = l => (due.has(l.pool) ? 4 : 0) + keeperPriority(l, FEATURED_MINTS.includes(l.mint)); launches.sort((a, b) => key(b) - key(a)); }
  const noteErr = async (l, msg) => { try { const md = await import('./modes.mjs'); const s = md.readModeState(); const prev = s[l.pool] || {}; const nowS = Math.floor(Date.now() / 1000); const streak = msg ? (keeperParkable(msg) ? Number(prev.errorStreak || 0) + 1 : 0) : 0; s[l.pool] = { ...prev, keeperAt: nowS, errorStreak: streak, ...(msg ? { lastError: msg.slice(0, 200), lastErrorAt: nowS } : { lastError: '', lastErrorAt: 0 }) }; if (!dry) md.writeModeState(s);
    if (streak && !kick) { const h = keeperParkSec(streak) / 3600; log(`  ${l.symbol}: parked ${h >= 1 ? `${h} h` : `${Math.round(h * 60)} min`} (${streak} visit${streak > 1 ? 's' : ''} in a row ended with: ${msg.slice(0, 80)}) · a trade or coin:kick brings it back sooner`); } } catch {} }; /* keeperAt: the quiet gate's "last visit"; errorStreak: consecutive hard failures, the park doubles with each */
  const hardFailure = r => { const res = Array.isArray(r?.results) ? r.results : []; return res.length && res.every(x => x.failed) ? String(res[0].failed) : ''; }; /* every recipient of a keep / split round refused: that is the round failing, not a partial carry */
  const worker = async () => { for (;;) { const i = idx++; if (i >= launches.length) return; const l = launches[i]; try { const r = await runPool(l, { dry, log, kick, floor }); out.push(r); const err = r?.error || r?.claimError || hardFailure(r); if (err) await noteErr(l, String(err)); else await noteErr(l, ''); } catch (e) { const msg = String(e?.message || e); log(`  ${l.symbol}: ${msg.slice(0, 140)}`); out.push({ pool: l.pool, symbol: l.symbol, error: msg.slice(0, 140) }); await noteErr(l, msg); } } };
  try { await Promise.all(Array.from({ length: Math.min(conc, launches.length || 1) }, worker)); const silent = out.filter(r => r?.silent).length; log(`[keeper] ${launches.length} pool(s) in ${((Date.now() - t0) / 1000).toFixed(0)}s · ${conc} workers${silent ? ` · ${silent} had nothing to do (not listed)` : ''}`); lastTick.at = Math.floor(Date.now() / 1000); lastTick.ms = Date.now() - t0; lastTick.pools = launches.length; }
  finally { if (only) { for (const r of out) log(`  → ${r?.symbol || only}: claimed ${r?.claimed || 0} · routed ${r?.routed || 0} · ${r?.error ? `ERROR ${r.error}` : r?.action || r?.reason || 'no action'}${r?.claimError ? ` · ⚠️ ${r.claimError}` : ''}${r?.action === 'paused' ? ' · this coin is PAUSED (Council or admin); npm run coin:meta -- <coin> --resume' : ''}${r?.pendingRaw ? ` · pending ${r.pendingRaw}` : ''}`); invalidateMarkets(); return out; } /* a targeted single-pool run skips the tick-wide work below */
    // 💸 Owed holder shares (ui.122): a carried share (no token account yet, a failed send) used to wait for the coin's NEXT round, which a coin
    // with no new fees never runs. Now every coin that owes something is tried once an hour, a few per tick; the money is in the platform wallet.
    try { const nowS = Math.floor(Date.now() / 1000); const md = await import('./modes.mjs'); const st = md.readModeState(); const due = md.owedCoins().filter(l => !keeperStopped(l)).filter(l => nowS - Number(st[l.pool]?.owedSettledAt || 0) >= 3600).slice(0, Math.max(1, Number(process.env.SOLANA_OWED_PER_TICK || 10)));
      for (const l of due) { try { const r = await md.settleOwedHolders(l, { log, dry }); if (r?.dry) log(`  ${l.symbol}: (dry) would settle ${r.rows.length} owed wallet(s)`); if (!dry && r && !r.paid?.length) { const s2 = md.readModeState(); if (s2[l.pool]) { s2[l.pool].owedSettledAt = nowS; md.writeModeState(s2); } } } catch (e) { log(`  ${l.symbol}: owed settlement failed: ${String(e?.message || e).slice(0, 120)}`); try { const s2 = md.readModeState(); if (s2[l.pool]) { s2[l.pool].owedSettledAt = nowS; md.writeModeState(s2); } } catch {} } } } catch {}
    // 💰 Migration fee (ui.121): every graduated coin, whoever cranked its migration, until its row says withdrawn. A few per tick; a coin whose
    // withdraw failed waits an hour before the next try. Dry ticks only read.
    try { const nowS = Math.floor(Date.now() / 1000); const due = migrationFeeCandidates().filter(l => !keeperStopped(l)).filter(l => nowS - Number(l.migrationFeeTriedAt || 0) >= 3600).slice(0, 5);
      for (const l of due) { try { const r = await forwardMigrationFee(l, { log, dry }); if (r?.dry) log(`  ${l.symbol}: (dry) would withdraw the migration fee ${r.amount} ${r.ticker}`); else if (r?.skipped && !/already|0% config|curve not complete/.test(r.skipped)) log(`  ${l.symbol}: migration fee: ${r.skipped}`); }
        catch (e) { log(`  ${l.symbol}: migration fee withdraw failed: ${String(e?.message || e).slice(0, 100)}`); try { const all = listLaunches(); const row = all.find(x => x.pool === l.pool); if (row) { row.migrationFeeTriedAt = nowS; row.migrationFeeError = String(e?.message || e).slice(0, 160); saveLaunches(all); } } catch {} } } } catch {}
    if ((await import('./modes.mjs')).routingFrozen()) log(`  routing FROZEN until ${new Date((await import('./modes.mjs')).ROUTING_FREEZE_UNTIL() * 1000).toISOString()}, fees claimed and booked, nothing paid out (except $EMBER buyback & burn)`);
    try { const XP = await import('./xpost.mjs'); if (!dry && XP.xPostEnabled()) { const X = await import('./xid.mjs'); const board = X.paidBoard({ priceOf: mint => lastPriceOf(mint) }); const st = readState(); st.xNotified ||= {}; let sent = 0;
      for (const h of board.handles) { if (h.linked || h.waitingUsd < 5 || sent >= 5) continue; const m = XP.milestoneFor(h.waitingUsd); if (!m || (st.xNotified[h.handle] || 0) >= m) continue; try { const coins = h.coins.slice(0, 2).map(c => `$${c}`).join(' and '); const { id } = await XP.postTweet(`@${h.handle} you have $${m.toLocaleString()} in trading fees waiting for you on Ember${coins ? ` from ${coins}` : ''}. Sign in with your X account to claim it, no wallet needed: https://embercurve.fun/paid`); st.xNotified[h.handle] = m; sent++; log(`  📣 notified @${h.handle} · $${m} milestone · tweet ${id}`); } catch (e) { log(`  📣 notify @${h.handle} failed: ${String(e?.message || e).slice(0, 100)}`); } }
      if (sent) writeState(st); } } catch {}
    try { const md = await import('./modes.mjs'); const dust = md.takeDustForTreasury(); if (dust.length && !dry) { const st = readState(); st.treasury ||= {}; for (const d of dust) { st.treasury[d.mint] = { raw: (BigInt(st.treasury[d.mint]?.raw || '0') + BigInt(d.raw)).toString(), ticker: d.ticker, decimals: d.decimals, at: Math.floor(Date.now() / 1000) }; } writeState(st); log(`  treasury: booked ${dust.length} dust pot(s) from stale/empty modules`); } } catch {}
    try { if (!dry) (await import('./basket.mjs')).trimBasketsToAllowlist({ log }); } catch (e) { log(`  basket trim: ${String(e?.message || e).slice(0, 80)}`); } /* ui.100: every basket holds only the allowlist; a dropped asset's slice goes to the kept ones */
    try { if (!dry) await (await import('./basket.mjs')).settleAllBasketClaims({ log }); } catch (e) { log(`  basket settle: ${String(e?.message || e).slice(0, 80)}`); } /* claims and pushes that confirmed after their timeout are booked within a tick, so the vault never shows them as owed for long */
    try { if (!dry) await (await import('./basket.mjs')).refreshBasketTradable({ log }); } catch (e) { log(`  basket tradability: ${String(e?.message || e).slice(0, 80)}`); } /* keeps the Stock Basket catalog honest: a few Jupiter probes per tick, so the picker never offers what cannot be bought */
    try { await claimExtraPools({ dry, log }); } catch (e) { log(`  extra pools: ${String(e?.message || e).slice(0, 80)}`); } /* the $EMBER/SOL + /USDC locked pools: claimed into the treasury pile before the sweep below */
    try { if (!(await import('./modes.mjs')).routingFrozen()) await sweepTreasury({ dry, log }); } catch (e) { log(`  treasury: ${String(e?.message || e).slice(0, 80)}`); }
    try { if (!dry && !(await import('./modes.mjs')).routingFrozen()) { const P = await import('./perp.mjs'); await P.refreshMarkets().catch(() => {}); for (const l of listLaunches().filter(x => x.mode === 'perp' && !keeperStopped(x))) { try { if (P.coinState(l.pool)?.flipTo) { try { await P.flipStep(l, { log }); } catch (e) { log(`  🎯 ${l.symbol}: flip: ${String(e?.message || e).slice(0, 80)}`); } } const r = await P.step(l, 0, { log }); if (r?.harvest) { const md = await import('./modes.mjs'); await md.settlePerpHarvest(l, r, { log }); } } catch (e) { log(`  🎯 ${l.symbol}: ${String(e?.message || e).slice(0, 80)}`); } }
      /* coins that LEFT Conviction (Council vote, or the three-liquidations fallback) but still have a position, a reserve or parked money: never leave them unattended. See PERP.unwind */
      { const md = await import('./modes.mjs'); for (const l of listLaunches().filter(x => x.mode !== 'perp' && !keeperStopped(x) && P.coinState(x.pool))) { try { if (await md.perpLeftovers(l)) await md.unwindPerp(l, { log }); } catch (e) { log(`  🎯 ${l.symbol}: wind-down · ${String(e?.message || e).slice(0, 80)}`); } } }
      /* ⛏ DLMM Pro: a coin that LEFT The Wall, Bedrock, Farm or Citadel (a Council vote) still has a wall on chain and SOL in its book: the wall comes down, what it bought is burned, the SOL goes back to the coin. Bedrock stays, locked. The same for a coin whose wind-down an operator asked for (npm run pro:unwind writes the request, this lane serves it: the keeper is the one process that writes a coin's row). Switched off and nothing asked for, the lane does nothing. */
      try { const PR = await import('./pro-route.mjs'); await PR.proUpkeep({ log, busy: pool => poolsInFlight.has(pool), enter: pool => poolsInFlight.add(pool), leave: pool => poolsInFlight.delete(pool) }); } catch (e) { log(`  ⛏ dlmm pro: ${String(e?.message || e).slice(0, 100)}`); }
      /* 🔮 Predict (ui.103): the vote list from Jupiter, then every coin that runs Predict or still has a position from it: place the stake once the vote closed, mark and settle positions, pay prizes */
      try { const PR = await import('./predict.mjs'); const coins = listLaunches().filter(x => !keeperStopped(x) && (x.mode === 'predict' || PR.coinState(x.pool))); if (coins.length) { await PR.refreshCandidates({ log }).catch(e => log(`  🔮 vote list: ${String(e?.message || e).slice(0, 100)}`)); const md = await import('./modes.mjs'); for (const l of coins) { try { await md.predictUpkeep(l, { log }); } catch (e) { log(`  🔮 ${l.symbol}: ${String(e?.message || e).slice(0, 100)}`); } } } } catch (e) { log(`  🔮 predict: ${String(e?.message || e).slice(0, 80)}`); }
      /* 🧧🌑 Red Packet and Blackout: finish any round still being delivered (a restart, a prover that was down) and unseal the rounds whose seal period is over */
      try { const S = await import('./sealed.mjs'); const md = await import('./modes.mjs'); const u = await S.sealedUpkeep({ log, credit: (pool, sig, lamports) => md.creditSealedDrain(pool, sig, lamports) }); if (u.unsealed || u.advanced) log(`  🧧 sealed rounds: ${u.advanced} finished · ${u.unsealed} unsealed · ${u.open - u.advanced} still open`); } catch (e) { log(`  🧧 sealed: ${String(e?.message || e).slice(0, 100)}`); }
      /* 💵 X Money → PayBox (ui.205): payouts that reached their milestone are PAID here, on-chain: USDC from the platform wallet straight to the wallet PayBox resolves for the handle. The reserve releases only when a send lands; a handle not on PayBox keeps its money booked. */
      if (!only) { try { const XP = await import('./xmoney-pay.mjs'); const r = await XP.settleDueOnchain({ log }); if (r && (r.paid || r.held)) log(`  💵 X Money: ${r.paid} payout(s) sent via PayBox ($${(r.paidUsd || 0).toFixed(2)})${r.waiting ? ` · ${r.waiting} waiting for PayBox opt-in` : ''}${r.held ? ` · ${r.held} HELD for the operator` : ''}`); } catch (e) { log(`  💵 X Money/PayBox: ${String(e?.message || e).slice(0, 100)}`); } }
      /* self-repair: whatever a money path could not finish or confirm is settled against the chain here, so nothing waits for an operator (solana/reconcile.mjs) */
      if (!only) { try { const R = await import('./reconcile.mjs'); await R.selfRepair({ log }); } catch (e) { log(`  🔧 self-repair skipped · ${String(e?.message || e).slice(0, 80)}`); } }
      /* the books check themselves: once for the whole ledger after a start (what did the old bugs cost?), then hourly for the last 24 h (is anything STILL being paid twice?). Read-only */
      if (!only && Date.now() - lastAuditAt > 3_600_000) { try { const A = await import('./audit.mjs'); const L = await import('./ledger.mjs'); const first = lastAuditAt === 0; lastAuditAt = Date.now(); const rows = first && L.listPayoutsAll ? L.listPayoutsAll() : L.listPayouts(); if (first) log(A.auditLine(A.auditLedger(rows), 'whole ledger')); log(A.auditLine(A.auditLedger(rows, { since: Math.floor(Date.now() / 1000) - 86400 }), 'last 24 h')); } catch (e) { log(`📒 audit skipped · ${String(e?.message || e).slice(0, 80)}`); } } } } catch {}
    /* ui.197: the dev-wallet / keeper-wallet history readers are READ-ONLY and can spend up to EMBER_WALLET_TICK_MS (45 s) each tick. They used to run
       inside the tick lock, so every tick ended ~1 min later and the next 5-min boundary was often skipped. They now run detached with their own guard. */
    if (!dry && !sideBusy) { sideBusy = true; const sideTimer = setTimeout(() => { sideBusy = false; }, 10 * 60_000); sideTimer.unref?.(); /* a hung read never blocks the next ones */ (async () => { try { const dw = await import('./devwallet.mjs'); await dw.refreshDevWallet({ log }).catch(e => log(`  devwallet: ${String(e?.message || e).slice(0, 80)}`)); const ew = await import('./emberwallet.mjs'); await ew.refreshEmberWallet({ log, budgetMs: Number(process.env.EMBER_WALLET_TICK_MS || 45_000) }).catch(e => log(`  emberwallet: ${String(e?.message || e).slice(0, 80)}`)); await ew.emberWalletView().catch(() => null); /* 🔥 ui.126: the keeper wallet's $EMBER from the chain, a slice per tick */ const h = await import('./history.mjs'); await h.wireHistory(); h.invalidateHistory(); } catch {} finally { clearTimeout(sideTimer); sideBusy = false; } })(); }
    if (process.env.EMBER_BURN_ENABLED === '1') { try { const b = await import('./burnplan.mjs'); await b.runBurns({ dry, log }); } catch (e) { log(`  ember-burn: ${String(e?.message || e).slice(0, 100)}`); } }
    if (process.env.SOLANA_AUTO_MIGRATE !== '0') { try { const mg = await import('./migrate.mjs'); const r = await mg.migrateStuck({ dry, log }); if (r.stuck) log(`[keeper] stuck curves: ${r.stuck} · migrated ${r.migrated}`);
      // A coin migrated in THIS tick was already skipped by the pool loop above (it was still a curve then). Claim it now instead
      // of waiting a full tick: runPool reads fresh DBC state (now migrated) and discovers + records its DAMM v2 pool.
      if (!dry) for (const l of r.migratedLaunches || []) { try { log(`  ${l.symbol}: just migrated, claiming its DAMM v2 fees now`); await runPool(l, { dry, log }); } catch (e) { log(`  ${l.symbol}: first post-migration claim failed, will retry next tick · ${String(e?.message || e).slice(0, 100)}`); } } } catch (e) { log(`  migrate: ${String(e?.message || e).slice(0, 100)}`); } }
    if (!only) running = false; invalidateMarkets(); }
  return out;
}
/* ui.197 RESET → RESTART: `npm run modules:reset` drops a request file next to the keeper state; the keeper INSIDE the server picks it up within ~15 s,
   between ticks, clears the stuck state itself (the only writer, so it can never race a round that is paying) and, with --pay-now, runs one full kicked
   tick in-process (every coin, slot ignored, $10 floor). No second keeper process is ever started, so nothing can be paid twice. */
const kickFile = () => path.join(path.dirname(stateFile()), 'solana-keeper-kick.json');
export function requestKick({ all = false, pay = true, reset = false, unpause = false, stop = [], resume = [], fresh = null, reason = '', by = 'cli', floor = 0 } = {}) { atomicWrite(kickFile(), JSON.stringify({ at: Math.floor(Date.now() / 1000), all: Boolean(all), pay: Boolean(pay), reset: Boolean(reset), unpause: Boolean(unpause), stop, resume, fresh: fresh ? { by: String(fresh.by || by), reason: String(fresh.reason || reason || '').slice(0, 200) } : null, reason: String(reason || '').slice(0, 200), by, ...(Number(floor) > 0 ? { floor: Number(floor) } : {}) })); return kickFile(); }
/** ui.198: stop / resume coins (pools). Writes the launch file; call it only from the process that owns it (the server keeper, or --offline). */
export function applyStop({ stop = [], resume = [], reason = '', by = 'cli' } = {}) { const all = listLaunchesAll(); const now = Math.floor(Date.now() / 1000); const did = { stopped: [], resumed: [] };
  for (const l of all) { if (stop.includes(l.pool) && !l.stopped) { l.stopped = { at: now, by, reason: reason || 'stopped by an operator' }; did.stopped.push(l.symbol); } if (resume.includes(l.pool) && l.stopped) { delete l.stopped; l.resumedAt = now; did.resumed.push(l.symbol); } }
  if (did.stopped.length || did.resumed.length) { saveLaunches(all); invalidateMarkets(); } return did; }
export const kickRequest = () => readJsonSafe(kickFile(), null);
const GRACE_MS = 20_000; // run shortly after each boundary so module slots (:00 :15 :30 :45) have definitely rolled over
const msToNextTick = () => { const now = Date.now(); const next = Math.floor(now / KEEPER_INTERVAL_MS) * KEEPER_INTERVAL_MS + GRACE_MS; return next > now ? next - now : next + KEEPER_INTERVAL_MS - now; };
export function startKeeper({ log = console.log } = {}) {
  let timer = null; let stopped = false;
  const arm = ms => { if (stopped) return; timer = setTimeout(tick, ms); timer.unref?.(); };
  // Each tick arms the NEXT tick exactly once (the `armed` latch), from whichever comes first: the tick finishing, or a watchdog that
  // fires if the tick runs past KEEPER_MAX_TICK_MS. So even if runKeeperOnce hangs forever on a wedged await (never resolves, never
  // throws - the old code awaited it before scheduling, so the whole keeper would stop), ticks keep being scheduled and the in-flight
  // guard lets the fresh one run. A healthy tick finishes long before the watchdog, so there is never a real overlap.
  const tick = async () => {
    const startedAt = Date.now();
    /* ui.197 catch-up: a tick that runs past the next boundary used to wait for the boundary AFTER that, so module slots (:00 :15 :30 :45) that
       rolled over during a long tick were paid up to one full interval late. Now a tick that overran starts the next one right away. */
    let armed = false; const armNext = () => { if (armed || stopped) return; armed = true; const overran = Math.floor((Date.now() - GRACE_MS) / KEEPER_INTERVAL_MS) > Math.floor((startedAt - GRACE_MS) / KEEPER_INTERVAL_MS); if (overran && !running) log('[keeper] tick overran a boundary, catching up now'); arm(overran && !running ? 2_000 : msToNextTick()); };
    const wd = setTimeout(() => { log(`[keeper] watchdog: tick still running after ${Math.round(KEEPER_MAX_TICK_MS / 1000)}s, arming the next tick so ticks never stop`); armNext(); }, KEEPER_MAX_TICK_MS); wd.unref?.();
    try { log(`[keeper] ${new Date().toISOString()}`); await runKeeperOnce({ log }); } catch (e) { log(`[keeper] ${String(e?.message || e)}`); } finally { clearTimeout(wd); armNext(); }
  };
  arm(Math.min(15_000, msToNextTick()));
  /* 🟣 DLMM Pro: a coin that reaches its target is graduated within seconds, and a launch whose opening was interrupted is finished (solana/dlmm-keeper.mjs) */
  let stopDlmmWatch = () => {}; import('./dlmm-keeper.mjs').then(K => { if (!stopped) stopDlmmWatch = K.startDlmmWatch({ run: l => runPool(l, { log }), log }); }).catch(e => log(`[dlmm] watch not started: ${String(e?.message || e).slice(0, 120)}`));
  // 🔥 ui.124: the $EMBER fast lane. The platform coin's Buyback & burn runs every FEATURED_BURN.intervalMin minutes (3) on its own timer,
  // aligned to its slot grid plus a few seconds, through the same runKeeperOnce({ only }) path as coin:kick: claim, then the round. The
  // per-pool lock keeps it from overlapping the main tick's visit; a failure only logs, the next slot tries again.
  let fast = null;
  const fastMs = () => { const iv = Math.max(60_000, FEATURED_BURN.intervalMin * 60_000); const now = Date.now(); const next = Math.floor(now / iv) * iv + 8_000; return next > now ? next - now : next + iv - now; };
  const fastTick = async () => { if (stopped) return; try { for (const l of listLaunches().filter(x => isFeaturedBurn(x) && !x.hidden && !keeperStopped(x))) { if (poolInFlight(l.pool)) continue; try { const r = await runKeeperOnce({ log: () => {}, only: l.pool }); const x = r?.[0]; if (x && !x.silent && x.action !== 'nothing' && x.action !== 'waiting-interval') log(`[burn lane] ${l.symbol}: claimed ${x.claimed || 0} · ${x.error ? `ERROR ${x.error}` : x.action || x.reason || 'no action'}${x.claimError ? ` · ⚠️ ${x.claimError}` : ''}`); } catch (e) { log(`[burn lane] ${l.symbol}: ${String(e?.message || e).slice(0, 140)}`); } }
      try { const b = await import('./burnplan.mjs'); const r = await b.surplusBurn({ log }); if (r?.amount) log(`[burn lane] surplus: ${r.amount} $EMBER burned · ${r.free.toFixed(0)} still free above the ${r.floor} floor`); } catch (e) { log(`[burn lane] surplus: ${String(e?.message || e).slice(0, 140)}`); } /* 🔥 ui.125: the extra burn from the wallet's free $EMBER */
      try { const b = await import('./burnplan.mjs'); const r = await b.extraBuyAndBurn({ log }); if (r?.bought) log(`[burn lane] extra buy: ${r.sol} SOL → ${r.bought.toFixed(0)} $EMBER burned`); } catch (e) { log(`[burn lane] extra buy: ${String(e?.message || e).slice(0, 140)}`); } /* 🔥 ui.127: optional SOL buy & burn per pass */
    } finally { if (!stopped) { fast = setTimeout(fastTick, fastMs()); fast.unref?.(); } } };
  fast = setTimeout(fastTick, Math.min(20_000, fastMs())); fast.unref?.();
  // 🏭 ui.268: the Paper Mill watch. Every PAPER.watchSec, every Paper Mill coin with a round open and a take-profit set gets its positions checked against
  // Hyperliquid's marks, and a position at or above its target is closed on the spot; the coin's next visit books the win and opens the next round.
  // A coin the main tick is visiting right now is skipped (the per-pool lock), and a failure only logs.
  let watch = null; let watchIo = null;
  const watchTick = async () => { if (stopped) return; try { const P = await import('./paper-mill.mjs'); if (P.PAPER.enabled) { if (!watchIo) watchIo = await P.makeIo({ log: () => {} }); const r = await P.paperWatch({ io: watchIo, log, skip: poolInFlight }); if (r.closed?.length) log(`[paper watch] ${r.closed.map(c => `${c.symbol} ${c.side} +${c.pct}%`).join(' · ')}`); } }
    catch (e) { log(`[paper watch] ${String(e?.message || e).slice(0, 140)}`); }
    finally { if (!stopped) { let ms = 30_000; try { ms = (await import('./paper-mill.mjs')).PAPER.watchSec * 1000; } catch {} watch = setTimeout(watchTick, ms); watch.unref?.(); } } };
  watch = setTimeout(watchTick, 25_000); watch.unref?.();
  // 👾 ui.314: the Friends watch. Every FRIENDS.watchSec, every Friends coin gets one bounded visit: the collection builds on (collection, atlas, vault,
  // mint batches, registrations) and every ticket whose slot has passed is drawn, so a staker sees the Friend within seconds. A coin the main tick is on is skipped.
  let fwatch = null; let fwatchIo = null;
  const friendsWatchTick = async () => { if (stopped) return; try { const FR = await import('./friends.mjs'); if (FR.FRIENDS.enabled) { if (!fwatchIo) { const FC = await import('./friends-core.mjs'); fwatchIo = await FC.liveIo({ log: () => {} }); } const r = await FR.friendsWatch({ io: fwatchIo, log, skip: poolInFlight }); if (r.drawn || r.errors.length) log(`[friends watch] ${r.visited} coin(s) · ${r.building} building · ${r.drawn} with draws${r.errors.length ? ` · ${r.errors.join(' · ').slice(0, 200)}` : ''}`); } }
    catch (e) { log(`[friends watch] ${String(e?.message || e).slice(0, 140)}`); }
    finally { if (!stopped) { let ms = 10_000; try { ms = (await import('./friends.mjs')).FRIENDS.watchSec() * 1000; } catch {} fwatch = setTimeout(friendsWatchTick, ms); fwatch.unref?.(); } } };
  fwatch = setTimeout(friendsWatchTick, 15_000); fwatch.unref?.();
  // 🎰 ui.271: the YOLO watch. Every LANE.watchSec, every YOLO coin with a round open gets its positions checked against Pyth's marks: at or beyond its
  // take-profit, or at its stop-loss, the position is closed on the venue (the venue has neither); the coin's next visit books it and opens the next round.
  let ywatch = null; let ywatchIo = null;
  const yoloWatchTick = async () => { if (stopped) return; try { const Y = await import('./yolo-mill.mjs'); if (Y.LANE.enabled) { if (!ywatchIo) ywatchIo = await Y.liveIo({ log: () => {} }); const r = await Y.yoloWatch({ io: ywatchIo, log, skip: poolInFlight }); if (r.closed?.length) log(`[yolo watch] ${r.closed.map(c => `${c.symbol} ${c.side} ${c.pct >= 0 ? '+' : ''}${c.pct}% ${c.why}`).join(' · ')}`); } }
    catch (e) { log(`[yolo watch] ${String(e?.message || e).slice(0, 140)}`); }
    finally { if (!stopped) { let ms = 20_000; try { ms = (await import('./yolo-mill.mjs')).LANE.watchSec * 1000; } catch {} ywatch = setTimeout(yoloWatchTick, ms); ywatch.unref?.(); } } };
  ywatch = setTimeout(yoloWatchTick, 35_000); ywatch.unref?.();
  // ⚙️ ui.327: the LP lock lane. Every LP_RELEASE_INTERVAL_MS (10 min) the coins whose timed lock has run get their DAMM v2 position handed to the creator. Without a lock
  // on any coin the pass returns at once, reading nothing.
  let lpTimer = null;
  const lpTick = async () => { if (stopped) return; try { await runLpRelease({ log }); } catch (e) { log(`[lp lock] ${String(e?.message || e).slice(0, 140)}`); } finally { if (!stopped) { lpTimer = setTimeout(lpTick, LP_RELEASE_INTERVAL_MS); lpTimer.unref?.(); } } };
  lpTimer = setTimeout(lpTick, 45_000); lpTimer.unref?.();
  const kickPoll = setInterval(async () => { if (stopped || running) return; const req = kickRequest(); if (!req) return; try { fs.unlinkSync(kickFile()); } catch {} if (Date.now() / 1000 - Number(req.at || 0) > 3600) { log('[keeper] ignored a reset request older than 1 h'); return; }
    const t0 = Date.now(); running = true; runningSince = Date.now(); /* hold the tick lock while the state is rewritten */
    try {
      if ((req.stop || []).length || (req.resume || []).length) { const d = applyStop({ stop: req.stop || [], resume: req.resume || [], reason: req.reason, by: req.by }); log(`[keeper] ⛔ ${d.stopped.length ? `stopped for good: ${d.stopped.join(', ')}` : ''}${d.stopped.length && d.resumed.length ? ' · ' : ''}${d.resumed.length ? `resumed: ${d.resumed.join(', ')}` : ''}${!d.stopped.length && !d.resumed.length ? 'nothing to change (already in that state)' : ''} · their pots stay put and stay counted as owed`); }
      if (req.fresh) { try { const F = await import('./fresh.mjs'); const r = await F.applyFreshStart({ by: req.fresh.by || req.by, reason: req.fresh.reason || '', log }); log(`[keeper] 🧹 fresh start: ${r.rows} module book(s) and ${r.baskets} basket vault(s) zeroed · archive ${r.archive} · day one from here`); } catch (e) { log(`[keeper] 🧹 fresh start FAILED: ${String(e?.message || e).slice(0, 160)}`); } } /* 🧹 ui.226: applied here, between ticks, so no paying round can resurrect the old books */
      if (req.reset) { const md = await import('./modes.mjs'); const st = md.readModeState(); const n = resetKeeperState(st); md.writeModeState(st); let up = 0; if (req.unpause) { const all = listLaunches(); for (const l of all) if (l.paused) { l.paused = false; up++; } if (up) saveLaunches(all); } invalidateMarkets();
        log(`[keeper] 🔁 modules reset (${req.by || 'cli'}): ${n.errors} error memory(ies) · ${n.parked} parked coin(s) released · ${n.clocks} round clock(s) due now · ${n.visits} quiet-gate visit(s) forgotten · ${n.owed} owed settlement(s) retried${req.unpause ? ` · ${up} un-paused` : ''} · pots untouched`); }
    } catch (e) { log(`[keeper] 🔁 reset failed: ${String(e?.message || e).slice(0, 140)}`); } finally { running = false; }
    if (req.pay === false) { if (req.reset) log('[keeper] 🔁 every coin runs on the next tick'); return; }
    log(`[keeper] 🔁 restart: running one full tick now${req.all ? ', every coin incl. under the market-cap floor' : ''}, every round due, $${Number(req.floor) > 0 ? Number(req.floor).toFixed(2) : '10'} floor`);
    try { const out = await runKeeperOnce({ log, kick: true, allCoins: Boolean(req.all), floor: Number(req.floor || 0) }); const failed = out.filter(r => r?.error); log(`[keeper] 🔁 reset tick done: ${out.length} pool(s) · ${failed.length} failed${failed.length ? ' · ' + failed.slice(0, 10).map(f => `${f.symbol}: ${String(f.error).slice(0, 60)}`).join(' | ') : ''}`); } catch (e) { log(`[keeper] 🔁 reset tick failed: ${String(e?.message || e).slice(0, 140)}`); }
    /* the reset tick held the lock across a boundary: catch up at once instead of waiting a full interval */
    if (!stopped && Math.floor((Date.now() - GRACE_MS) / KEEPER_INTERVAL_MS) > Math.floor((t0 - GRACE_MS) / KEEPER_INTERVAL_MS)) { clearTimeout(timer); arm(2_000); }
  }, 15_000); kickPoll.unref?.();
  return () => { stopped = true; stopDlmmWatch(); clearTimeout(timer); clearTimeout(fast); clearTimeout(watch); clearTimeout(ywatch); clearTimeout(fwatch); clearTimeout(lpTimer); clearInterval(kickPoll); };
}
