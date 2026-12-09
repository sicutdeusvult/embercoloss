// 🟣 The keeper's side of a DLMM Pro coin: one visit claims what the platform's positions earned and, when the pool says the coin reached its
// target, graduates it (solana/dlmm-engine.mjs). keeper.mjs calls visit() where it used to read a curve's account, and routes what comes back
// exactly as it routes a curve's fees: the creator's side and the platform's side, by the coin's module.
//
// THE WATCH. A graduation should follow the completing buy by seconds, not by the keeper's next tick: until the migration runs, the pair token
// the curve raised still stands as the curve's own liquidity. So every SOLANA_DLMM_WATCH_SECONDS (8; 0 turns it off) the pools of the coins
// that are still on their curve are read, a hundred per round trip, and a coin whose flag is set is handed to the keeper right away. The same
// pass finishes a launch whose opening was interrupted (dbc.mjs resumeDlmmLaunches).
import { readModeState, writeModeState } from './modes.mjs';
import { recordPayout } from './ledger.mjs';

const MIN_CLAIM_USD = Number(process.env.SOLANA_MIN_CLAIM_USD || 0.25); /* the keeper's own floor (keeper.mjs): no transaction for dust */
const busy = new Set();
const nowS = () => Math.floor(Date.now() / 1000);

/** Write what a graduation did where the rest of Ember reads it: the record (graduatedAt, the migration fee as paid), the ledger's note, and the
 *  marks the Graduation Airdrop, the Gift and the Finisher wait for (the reserved supply is in the platform's account now; who completed the curve). */
export async function stampGraduation(l, g, { log = () => {} } = {}) {
  const E = await import('./dlmm-engine.mjs'); const grad = g.grad || l.dlmm?.grad || {}; const dec = Number(l.quoteDecimals ?? 9); const at = Number(grad.migratedAt || nowS());
  if (grad.migrateSig && !l.graduatedAt) {
    const fee = Number(grad.feeRaw || 0) / 10 ** dec; const vault = String(grad.vault || '');
    await E.patchLaunch(l, {}, { graduatedAt: at, migrationFeePending: false, migrationFeeDone: 'paid in the graduation transaction', ...(fee > 0 ? { migrationFeeForwarded: { amount: fee, ticker: l.quoteTicker, vault, sig: grad.migrateSig, withdrawSig: grad.migrateSig, at } } : {}) });
    try { const { jupiterUsdPrice, invalidateMarkets } = await import('./dbc.mjs'); const usd = await jupiterUsdPrice(l.quoteMint).catch(() => 0); invalidateMarkets();
      recordPayout({ kind: 'note', mode: l.mode, pool: l.pool, symbol: l.symbol, quoteMint: l.quoteMint, quoteTicker: l.quoteTicker, quoteUsd: usd, amount: 0, claimed: 0, at, signature: grad.migrateSig, note: `graduated on DLMM Pro: ${Number(grad.raisedRaw || 0) / 10 ** dec} ${l.quoteTicker} raised, ${Number(grad.bidRaw || 0) / 10 ** dec} locked as liquidity, migration fee ${fee} ${l.quoteTicker}${usd ? ` ($${(fee * usd).toFixed(2)})` : ''} → ${vault ? `${vault.slice(0, 6)}…` : 'the platform wallet'}` }); } catch {}
    log(`  ${l.symbol}: 🎓 graduated on DLMM Pro · ${grad.migrateSig}`);
  }
  if (!grad.done) return;
  const state = readModeState(); const ps = state[l.pool] ||= {}; let dirty = false;
  if (Number(l.airdropPct) > 0 || Number(l.giftPct) > 0 || Number(l.finisherPct) > 0) { const a = ps.airdrop ||= {}; if (!a.leftoverSig) { a.leftoverSig = grad.bagSig || 'dlmm'; a.surplusSig ||= 'none'; dirty = true; } } /* what airdrop.mjs and finisher.mjs call the leftover: here, the escrow's release */
  if (Number(l.finisherPct) > 0 && grad.completedBy?.wallet) { const f = ps.finisher ||= {}; if (!f.wallet) { Object.assign(f, { wallet: grad.completedBy.wallet, signature: grad.completedBy.signature || '', at: Number(grad.completedBy.at || at), quoteAmount: Number(grad.completedBy.quoteAmount || 0), baseAmount: Number(grad.completedBy.baseAmount || 0), foundAt: nowS() }); dirty = true; } }
  if (dirty) writeModeState(state);
}

/**
 * One keeper visit to a DLMM Pro coin. Returns what keeper.mjs needs in the places it had a curve's account:
 *   inner     the fields it reads off that account (creator, isMigrated, finishCurveTimestamp, …)
 *   claimed   pair token that reached the platform's account in this visit (BigInt), with `claims` = [{ raw, signature }] for the ledger
 *   error     a graduation or a claim that did not go through, for the pool's lastError (the round goes on)
 */
export async function visit(l, { dry = false, log = () => {} } = {}) {
  const E = await import('./dlmm-engine.mjs'); const DBC = await import('./dbc.mjs'); const out = { inner: E.stateFrom(l, null).raw.st.poolState, claims: [], claimed: 0n, error: '', graduated: Boolean(l.graduatedAt) };
  if (l.dlmm?.stage !== 'live') return out; /* its opening is not finished: dbc.mjs resumeDlmmLaunches finishes it; there is nothing to claim yet */
  if (busy.has(l.pool)) return out; busy.add(l.pool);
  try {
    let st = await E.poolStateOf(l); out.inner = st.raw.st.poolState; const dec = Number(l.quoteDecimals ?? 9);
    if (st.dlmm.reachedTarget && !l.dlmm?.grad?.done) {
      try { let trades = null; try { await DBC.indexPool(l); trades = DBC.tradesBetween(l.pool, 0, nowS() + 60); } catch {}
        const g = await E.graduate(l, { vault: DBC.MIGRATION_FEE_VAULT, log, dry, trades });
        if (!dry) { if (g.claimed > 0n) { out.claimed += g.claimed; out.claims.push({ raw: g.claimed, signature: g.grad?.lastFeeSig || l.dlmm?.grad?.lastFeeSig || '' }); } await stampGraduation(l, { grad: l.dlmm?.grad || g.grad }, { log }); }
        if (!g.done && g.reason && g.reason !== 'the target is not reached') out.error = `graduation: ${g.reason}`.slice(0, 180);
      } catch (e) { out.error = `graduation: ${String(e?.message || e)}`.slice(0, 180); log(`  ${l.symbol} · graduation: ${String(e?.message || e).slice(0, 140)}`); }
      st = await E.poolStateOf(l); out.inner = st.raw.st.poolState;
    } else if (l.dlmm?.grad?.done && !dry) await stampGraduation(l, { grad: l.dlmm.grad }, { log }); /* a graduation whose marks were interrupted is finished here */
    out.graduated = Boolean(l.graduatedAt) || st.isMigrated;
    try { const usd = await DBC.jupiterUsdPrice(l.quoteMint).catch(() => 0); const minRaw = usd > 0 ? BigInt(Math.ceil(MIN_CLAIM_USD / usd * 10 ** dec)) : 1n;
      const c = await E.claimFees(l, { minRaw, dry, log });
      if (dry && c.claimed > 0n) log(`  ${l.symbol}: (dry) would claim ${Number(c.claimed) / 10 ** dec} ${l.quoteTicker} from its DLMM Pro position(s)`);
      else if (c.claimed > 0n) { out.claimed += c.claimed; const each = c.claimed / BigInt(c.signatures.length || 1); c.signatures.forEach((signature, i) => out.claims.push({ raw: i === 0 ? c.claimed - each * BigInt(c.signatures.length - 1) : each, signature })); log(`  ${l.symbol}: claimed ${Number(c.claimed) / 10 ** dec} ${l.quoteTicker} from DLMM Pro · ${c.signatures.join(', ')}`); }
    } catch (e) { out.error ||= `DLMM Pro claim failed: ${String(e?.message || e).slice(0, 140)}`; log(`  ${l.symbol}: DLMM Pro claim skipped this tick, round continues · ${String(e?.message || e).slice(0, 120)}`); }
    return out;
  } finally { busy.delete(l.pool); }
}

/** Is this coin worth a look on the watch? Live, still on its curve, and either young, recently traded, or past half of its curve. */
export function watched(l, snap, now = nowS()) {
  if (l.engine !== 'dlmm' || l.stopped || l.retired || l.dlmm?.stage !== 'live' || l.dlmm?.grad?.done) return false;
  if (l.dlmm?.grad && !l.dlmm.grad.done) return true; /* a graduation under way */
  return now - Number(l.createdAt || 0) < 172_800 || Number(snap?.progress || 0) >= 0.5 || now - Number(snap?.lastTradeAt || 0) < 3600;
}
let watchTimer = null;
/** Start the watch (see the header). `run(l)` is the keeper's own per-pool round (keeper.mjs runPool), which graduates, claims and routes. Returns a stop function. */
export function startDlmmWatch({ run, log = console.log, seconds = Number(process.env.SOLANA_DLMM_WATCH_SECONDS ?? 8) } = {}) {
  if (!(seconds > 0) || watchTimer) return () => {}; let stopped = false; let inFlight = false; let lastResume = 0;
  const pass = async () => {
    if (stopped || inFlight) return; inFlight = true;
    try { const DBC = await import('./dbc.mjs'); const E = await import('./dlmm-engine.mjs'); const now = nowS();
      if (now - lastResume >= 30) { lastResume = now; try { await DBC.resumeDlmmLaunches({ log }); } catch (e) { log(`[dlmm] resume: ${String(e?.message || e).slice(0, 120)}`); } }
      const due = DBC.listLaunches().filter(l => watched(l, DBC.marketSnapshot(l.pool), now)); if (!due.length) return;
      const states = await E.poolStatesOf(due);
      for (const l of due) { const st = states.get(l.pool); if (!st?.dlmm?.reachedTarget) continue; log(`[dlmm] ${l.symbol}: the target is reached, graduating`); try { const r = await run(l); if (r?.error) log(`[dlmm] ${l.symbol}: ${String(r.error).slice(0, 160)}`); } catch (e) { log(`[dlmm] ${l.symbol}: graduation pass · ${String(e?.message || e).slice(0, 160)}`); } }
    } catch (e) { log(`[dlmm] watch: ${String(e?.message || e).slice(0, 140)}`); } finally { inFlight = false; }
  };
  watchTimer = setInterval(pass, Math.max(3, seconds) * 1000); watchTimer.unref?.();
  return () => { stopped = true; clearInterval(watchTimer); watchTimer = null; };
}
