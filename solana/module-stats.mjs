// 📊 ui.281 · Module statistics, all-time. One block per module, each the sum of what its coins did since the first launch, never a 24h window.
// The Paper Mill is the first block: the venue side (what the coins' Papertrade accounts did: fees bridged in, notional traded, rounds, PAPER
// minted and staked, dividends home and paid) and the curve side (the coins' own volume, fees, holders and traders on Ember). The reducers are
// pure over `{ row, view, traders }` per coin so the suite runs them on fixtures and the demo feeds them its own; `computeModuleStats` reads the
// live books (market rows, the mode state, the ledger) and is memoised a minute. Served by GET /api/solana/stats/modules.
import { listMarkets, listLaunches, tradesBetween } from './dbc.mjs';
import { readModeState } from './modes.mjs';
import { paperStateOf, paperViewOf, seedPaperCounters, PAPER } from './paper-mill.mjs';
import { payoutsForPool, walletKindRollup, allTimeTotals } from './ledger.mjs';

export const MODULE_STATS = ['paper']; /* the blocks served, in page order; the next modules append here */
const n = v => (Number.isFinite(Number(v)) ? Number(v) : 0);
const r2 = v => Math.round(v * 100) / 100;

/** The Paper Mill block. `coins`: one `{ row, view, traders }` per Paper Mill coin, row = the market row (curve side, may be the bare launch record),
 *  view = `paperView` (venue side), traders = the distinct wallets that traded the coin on its curve (the trade index, a lower bound). */
export function paperTotals(coins, { now = Math.floor(Date.now() / 1000), walletsPaid = 0, payments = 0 } = {}) {
  const T = { coinCount: 0, liveCoins: 0, since: 0, feesInUsd: 0, depositedUsd: 0, potUsd: 0, inFlightUsd: 0, balanceUsd: 0, volumeUsd: 0, opens: 0, openNow: 0, rounds: 0, wins: 0, losses: 0, busts: 0, winUsd: 0, lossUsd: 0, pnlUsd: 0,
    paperMinted: 0, paperStaked: 0, paperUnstaked: 0, pendingRewardUsd: 0, dividendsUsd: 0, claimedUsd: 0, paidUsd: 0, withdrawnUsd: 0, holders: 0, curveVolumeUsd: 0, curveFeesUsd: 0, curveTrades: 0, traders: 0, walletsPaid: n(walletsPaid), payments: n(payments), countersPartial: false, markets: {}, leverages: {} };
  const traders = new Set(); const rows = [];
  for (const c of coins) {
    const row = c.row || {}; const v = c.view || {}; const live = !row.retired && !row.stopped && !row.paused;
    const feesInUsd = n(v.depositedUsd) + n(v.potUsd) + n(v.inFlightUsd); const openNow = (v.open || []).length; const pnlUsd = n(v.winUsd) - n(v.lossUsd);
    const opens = Math.max(n(v.opens), n(v.rounds) + openNow); if (!v.countersAt) T.countersPartial = true;
    const coin = { pool: row.pool || '', mint: row.mint || '', symbol: row.symbol || '', name: row.name || '', image: row.image || '', quoteTicker: row.quoteTicker || '', createdAt: n(row.createdAt), live, market: String(v.market || row.paperMarket || 'BTC'), leverage: n(v.leverage || row.paperLev || 500), stance: String(v.stance || row.paperStance || 'coinflip'),
      account: v.account || '', leaderboardName: v.leaderboardName || '', explorerUrl: v.explorerUrl || '', venueUrl: v.venueUrl || '',
      feesInUsd: r2(feesInUsd), depositedUsd: r2(n(v.depositedUsd)), potUsd: r2(n(v.potUsd)), inFlightUsd: r2(n(v.inFlightUsd)), balanceUsd: r2(n(v.balanceUsd)), volumeUsd: r2(n(v.volumeUsd)), opens, openNow, rounds: n(v.rounds), wins: n(v.wins), losses: n(v.losses), busts: n(v.busts), winUsd: r2(n(v.winUsd)), lossUsd: r2(n(v.lossUsd)), pnlUsd: r2(pnlUsd),
      paperMinted: n(v.paperMinted), paperStaked: n(v.paperStaked), paperUnstaked: n(v.paperUnstaked), pendingRewardUsd: r2(n(v.pendingRewardUsd)), dividendsUsd: r2(n(v.dividendsUsd)), claimedUsd: r2(n(v.dividendsUsd) + n(v.withdrawnUsd)) /* claimed on the venue all-time: what is still there plus what came home */, paidUsd: r2(n(v.paidUsd)), withdrawnUsd: r2(n(v.withdrawnUsd)),
      holders: n(row.holders), curveVolumeUsd: r2(n(row.allTime?.volumeUsd ?? row.volumeUsd)), curveFeesUsd: r2(n(row.allTime?.feesUsd ?? row.feesUsd)), curveTrades: n(row.tradesTotal ?? row.trades), traders: (c.traders || []).length, lastRunAt: n(v.lastRunAt), countersAt: n(v.countersAt) };
    rows.push(coin); for (const w of c.traders || []) traders.add(w);
    T.coinCount++; if (live) T.liveCoins++; if (coin.createdAt && (!T.since || coin.createdAt < T.since)) T.since = coin.createdAt;
    for (const k of ['feesInUsd', 'depositedUsd', 'potUsd', 'inFlightUsd', 'balanceUsd', 'volumeUsd', 'opens', 'openNow', 'rounds', 'wins', 'losses', 'busts', 'winUsd', 'lossUsd', 'pnlUsd', 'paperMinted', 'paperStaked', 'paperUnstaked', 'pendingRewardUsd', 'dividendsUsd', 'claimedUsd', 'paidUsd', 'withdrawnUsd', 'holders', 'curveVolumeUsd', 'curveFeesUsd', 'curveTrades']) T[k] += coin[k];
    T.markets[coin.market] = (T.markets[coin.market] || 0) + 1; T.leverages[coin.leverage] = (T.leverages[coin.leverage] || 0) + 1;
  }
  for (const k of ['feesInUsd', 'depositedUsd', 'potUsd', 'inFlightUsd', 'balanceUsd', 'volumeUsd', 'winUsd', 'lossUsd', 'pnlUsd', 'pendingRewardUsd', 'dividendsUsd', 'claimedUsd', 'paidUsd', 'withdrawnUsd', 'curveVolumeUsd', 'curveFeesUsd']) T[k] = r2(T[k]);
  T.traders = traders.size; T.winRate = T.rounds ? r2((T.wins / T.rounds) * 100) : 0; T.bustRate = T.rounds ? r2((T.busts / T.rounds) * 100) : 0; T.now = now;
  rows.sort((a, b) => b.volumeUsd - a.volumeUsd || b.feesInUsd - a.feesInUsd || a.createdAt - b.createdAt);
  return { ...T, venue: { name: 'Papertrade', url: PAPER.venue, explorer: PAPER.explorer, intervalMin: PAPER.intervalMin }, coins: rows };
}

let memo = { at: 0, v: null, inflight: null };
export const _resetModuleStats = () => { memo = { at: 0, v: null, inflight: null }; };
/** Every block from the live books; memoised `ttlMs` (a minute). */
export async function computeModuleStats({ now = Math.floor(Date.now() / 1000), ttlMs = 60_000 } = {}) {
  if (memo.v && Date.now() - memo.at < ttlMs) return memo.v;
  if (memo.inflight) return memo.inflight;
  memo.inflight = (async () => {
    let rows = []; try { rows = await listMarkets(); } catch {} const state = readModeState(); const launches = listLaunches();
    const paper = [];
    for (const l of launches.filter(x => x.mode === 'paper')) {
      const row = rows.find(x => x.pool === l.pool) || { ...l, holders: 0, tradesTotal: 0, allTime: { volumeUsd: n(l.retired?.volumeUsd), feesUsd: n(allTimeTotals().byPool?.[l.pool]?.claimedUsd) } }; /* a retired or stopped coin is not in the market list: its retire record and the totals ledger keep its curve side */
      let s = paperStateOf(l.pool, state); if (!s.countersAt) { let tape = []; try { tape = payoutsForPool(l.pool, { limit: Infinity, kinds: ['paper'] }); } catch {} s = seedPaperCounters(s, tape, now); } /* a coin the keeper has not visited on this build yet: read its tape here, without writing */
      const traders = new Set(); try { for (const t of tradesBetween(l.pool, 0, now)) if (t.trader) traders.add(t.trader); } catch {}
      paper.push({ row: { ...row, retired: l.retired, stopped: l.stopped, paused: l.paused }, view: paperViewOf(l, s, now), traders: [...traders] });
    }
    let wk = { wallets: 0, payments: 0 }; try { wk = walletKindRollup('paper'); } catch {}
    const v = { computedAt: now, live: true, modules: MODULE_STATS, paper: paperTotals(paper, { now, walletsPaid: wk.wallets, payments: wk.payments }) };
    memo = { at: Date.now(), v, inflight: null }; return v;
  })().catch(e => { memo.inflight = null; throw e; });
  return memo.inflight;
}
