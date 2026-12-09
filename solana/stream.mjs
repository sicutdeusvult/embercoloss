// Real-time trades over Helius LaserStream (Yellowstone gRPC). Subscribes to every transaction that touches one of our pools
// (DBC curve pools + DAMM v2 pools after graduation; 🟣 DLMM Pro launch pools, for life), decodes the swap from token-balance deltas exactly like the poller, and
// pushes it into the trade store + live feed within ~1 s of confirmation. The HTTP poller keeps running as backfill.
//   LASERSTREAM_URL=https://laserstream-mainnet-fra.helius-rpc.com   LASERSTREAM_TOKEN=<gRPC token from the Helius dashboard>
import bs58 from 'bs58';
import { listLaunches, decodeSwap, decodeDlmmSwap, ingestTrades, poolVaults } from './dbc.mjs';

let handle = null, watching = '', stopping = false, stats = { started: 0, txs: 0, trades: 0, reconnects: 0, lastAt: 0, error: '' };
export const streamStats = () => ({ ...stats, enabled: Boolean(process.env.LASERSTREAM_URL && process.env.LASERSTREAM_TOKEN), pools: watching ? watching.split(',').length : 0 });

/* ui.197: DAMM v2 vaults are remembered across resubscribes. They used to be re-fetched (async) on every resubscribe - which happens each time a coin
   launches or graduates - and until the fetch came back every swap on a graduated pool was dropped (strict mode needs the vaults). */
const vaultCache = new Map();
function poolIndex() {
  const byAddr = new Map(); for (const l of listLaunches().filter(x => !x.stopped)) { /* ui.198: stopped coins are not watched */ byAddr.set(l.pool, { l, vaults: null, kind: 'dbc' }); if (l.dammPool) { const e = { l, vaults: vaultCache.get(l.dammPool) || null, kind: 'damm' }; byAddr.set(l.dammPool, e); if (!e.vaults) import('./damm.mjs').then(({ dammPool }) => dammPool(l)).then(dp => { if (dp?.vaults) { e.vaults = dp.vaults; vaultCache.set(l.dammPool, dp.vaults); } }).catch(() => {}); } }
  return byAddr;
}
async function open(log) {
  const url = String(process.env.LASERSTREAM_URL || '').trim(), token = String(process.env.LASERSTREAM_TOKEN || '').trim(); if (!url || !token) return null;
  let mod; try { mod = await import('helius-laserstream'); } catch { log('[laserstream] client not installed on this platform (Linux/macOS only), trades come from the HTTP poller'); return null; }
  const { subscribe, CommitmentLevel } = mod;
  const index = poolIndex(); const accounts = [...index.keys()]; if (!accounts.length) return null;
  const request = { transactions: { ember: { vote: false, failed: false, accountInclude: accounts, accountExclude: [], accountRequired: [] } }, commitment: CommitmentLevel.CONFIRMED, accounts: {}, slots: {}, transactionsStatus: {}, blocks: {}, blocksMeta: {}, entry: {}, accountsDataSlice: [] };
  const onData = update => {
    try {
      const t = update.transaction; if (!t?.transaction) return; stats.txs++; stats.lastAt = Math.floor(Date.now() / 1000);
      const info = t.transaction; const meta = info.meta; if (!meta || meta.err) return;
      const keys = [...(info.transaction?.message?.accountKeys || []), ...(meta.loadedWritableAddresses || []), ...(meta.loadedReadonlyAddresses || [])].map(k => bs58.encode(k));
      const hit = keys.map(k => index.get(k)).find(Boolean); if (!hit) return;
      const { l } = hit; const owner = keys[0]; const pre = meta.preTokenBalances || [], post = meta.postTokenBalances || [];
      if (l.engine === 'dlmm') { /* 🟣 a DLMM Pro launch pool is read at its own two reserves, as the poller reads it (dbc.mjs decodeDlmmSwap). The curve's decoder would take the platform's deposits, the graduation or anybody's liquidity for trades: they touch the same pool. */
        const d = decodeDlmmSwap(l, { keys, pre, post }); if (!d) return;
        stats.trades += ingestTrades(l, [{ signature: bs58.encode(info.signature), timestamp: Math.floor(Date.now() / 1000), ...(Number(t.slot) > 0 ? { slot: Number(t.slot) } : {}), side: d.side, trader: owner, baseAmount: d.baseAmount, quoteAmount: d.quoteAmount, postBase: d.postBase, live: true }]); return; }
      // A graduated pool is measured only at its own DAMM vaults: routed transactions that merely pass through it (SOL→MET→EMBER→X)
      // are either decoded exactly or ignored, never guessed from wallet deltas - that guessing is what inflated $EMBER's price.
      const strict = hit.kind === 'damm'; const vaults = strict ? hit.vaults : poolVaults(l.pool); if (strict && !vaults) return;
      const dec = decodeSwap(l, { keys, pre, post, owner, preLamports: meta.preBalances?.[0], postLamports: meta.postBalances?.[0], vaults, strict }); if (!dec || !(dec.quoteDelta > 0)) return;
      const trade = { signature: bs58.encode(info.signature), timestamp: Math.floor(Date.now() / 1000), side: dec.baseDelta > 0 ? 'buy' : 'sell', trader: owner, baseAmount: Math.abs(dec.baseDelta), quoteAmount: dec.quoteDelta, live: true };
      stats.trades += ingestTrades(l, [trade]);
    } catch (e) { stats.error = String(e?.message || e).slice(0, 120); }
  };
  const onError = err => { stats.error = String(err?.message || err).slice(0, 120); stats.reconnects++; log(`[laserstream] ${stats.error}`); };
  const replay = !/^(0|false|no|off)$/i.test(String(process.env.LASERSTREAM_REPLAY || '1')); /* ui.197: on a reconnect, resume from the last slot seen so the swaps during the gap are not lost (trades are de-duplicated by signature) */
  const h = await subscribe({ apiKey: token, endpoint: url, maxReconnectAttempts: Number(process.env.LASERSTREAM_MAX_RECONNECTS || 1000), replay }, request, onData, onError);
  watching = accounts.join(','); stats.started = Math.floor(Date.now() / 1000); log(`[laserstream] subscribed · ${accounts.length} pool account(s) · ${url.replace(/^https?:\/\//, '')}`);
  return h;
}
/** Start (and keep in sync with new launches / graduations). Returns a stop function. */
export async function startStream({ log = console.log } = {}) {
  if (!process.env.LASERSTREAM_URL || !process.env.LASERSTREAM_TOKEN) return () => {};
  try { handle = await open(log); } catch (e) { log(`[laserstream] failed to start: ${String(e?.message || e)}`); }
  let resubscribing = false; const timer = setInterval(async () => { if (stopping || resubscribing) return; const now = [...poolIndex().keys()].join(','); if (now !== watching) { resubscribing = true; /* ui.197: open the new subscription BEFORE closing the old one, so a new launch never opens a blind window on every other pool */ const old = handle; try { const h = await open(log); if (h) { handle = h; try { old?.cancel?.(); } catch {} } } catch (e) { log(`[laserstream] resubscribe failed, keeping the current subscription: ${String(e?.message || e)}`); } finally { resubscribing = false; } } }, 60_000); timer.unref?.();
  return () => { stopping = true; clearInterval(timer); try { handle?.cancel?.(); } catch {} };
}
