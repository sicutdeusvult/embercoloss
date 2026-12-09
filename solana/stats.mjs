// Meteora × Ember ecosystem stats: what Ember has generated on Meteora (DBC + DAMM v2) and on Solana. Computed hourly from
// the market snapshot (all-time per pool), the all-time totals ledger, the wallet index and the trade store; served instantly.
import path from 'node:path';
import { listMarkets, listLaunches, loadQuoteRegistry, tradesBetween, SOLANA_ECON, DLMM_LIQUIDITY_FEE_SHARE } from './dbc.mjs';
import { allTimeTotals, listPayouts, walletPayouts } from './ledger.mjs';
import { readJsonSafe, atomicWrite } from './fsutil.mjs';
import fs from 'node:fs';

const file = () => path.resolve(process.env.SOLANA_STATS_SNAPSHOT || path.join(path.dirname(path.resolve(process.env.SOLANA_LAUNCHES_FILE || '.data/solana-launches.json')), 'solana-meteora-stats.json'));
const PROTOCOL_SHARE = Number(process.env.SOLANA_METEORA_PROTOCOL_SHARE || 0.2); // Meteora's protocol cut of trading fees (DBC + DAMM v2 default 20%)
const NET_FEE_SOL = Number(process.env.SOLANA_AVG_TX_FEE_SOL || 0.00012);        // avg fee per transaction incl. priority (estimate)
let cache = null, inflight = null;

export function statsSnapshot() { if (!fs.existsSync(file())) { cache = null; return null; } if (!cache) { const s = readJsonSafe(file(), null); if (s) cache = s; } return cache; }
export async function computeStats() {
  if (inflight) return inflight;
  inflight = (async () => {
    const { hiddenSet } = await import('./hidden.mjs'); const hid = hiddenSet(); const rows = (await listMarkets()).filter(r => !r.suspect && !hid.has(r.mint) && !hid.has(r.pool)); const T = allTimeTotals(); const ledger = listPayouts(); const launches = listLaunches();
    // ui.89: the pools' own lifetime fee counters (chain-metrics.mjs) count every coin ever launched, claimed or not; each figure is the larger of chain and ledger
    const CM = (await import('./chain-metrics.mjs')).chainMetrics(); const chainOf = r => CM?.pools?.[r.pool] || null; const volOf = r => Math.max(r.allTime?.volumeUsd || r.volume24hUsd || 0, chainOf(r)?.volumeUsd || 0); const feeOf = r => Math.max(r.allTime?.feesUsd || 0, chainOf(r)?.feesUsd || 0);
    // ui.102: Jupiter's launchpad stats are the volume the market sees (every venue, every trade Jupiter indexed for an Ember token); the pools' own
    // counters are the volume that paid Ember a fee. The headline is the larger; both are shown.
    const poolVolume = rows.reduce((a, r) => a + volOf(r), 0); const poolVolume24h = rows.reduce((a, r) => a + (r.volume24hUsd || 0), 0);
    let jup = null; try { jup = (await import('./jup-stats.mjs')).jupStats(); } catch {}
    const jupOk = jup && jup.volumeUsd > 0; const volume = jupOk ? Math.max(jup.volumeUsd, poolVolume) : poolVolume; const volume24h = jupOk ? Math.max(jup.stats1d?.volume || 0, poolVolume24h) : poolVolume24h;
    const fees = Math.max(T.all.claimedUsd || 0, rows.reduce((a, r) => a + feeOf(r), 0)); const fees24h = rows.reduce((a, r) => a + (r.fees24hUsd || 0), 0);
    const chainRows = rows.filter(r => chainOf(r)); const onChain = CM ? { at: CM.at, pools: chainRows.length, dammPools: chainRows.filter(r => chainOf(r).damm).length, volumeUsd: chainRows.reduce((a, r) => a + chainOf(r).volumeUsd, 0), feesUsd: chainRows.reduce((a, r) => a + chainOf(r).feesUsd, 0), protocolUsd: chainRows.reduce((a, r) => a + (chainOf(r).protocolUsd || 0), 0), curveVolumeUsd: chainRows.reduce((a, r) => a + chainOf(r).curve.volumeQuote * chainOf(r).quoteUsd, 0), dammVolumeUsd: chainRows.reduce((a, r) => a + (chainOf(r).damm ? chainOf(r).damm.volumeQuote * chainOf(r).quoteUsd : 0), 0) } : null;
    /* 🟣 the DLMM Pro launch pools: no lifetime counters to read, so their figures are the rows' own (the keeper's claims over the liquidity's share of a fee, dbc.mjs marketRow).
       Meteora's side of their fees is the rest of each fee: it never passes through the platform, so it is worked out, not read. */
    const dlmmRows = rows.filter(r => r.engine === 'dlmm'); const dlmmFees = dlmmRows.reduce((a, r) => a + feeOf(r), 0);
    const dlmm = { pools: dlmmRows.length, volumeUsd: dlmmRows.reduce((a, r) => a + volOf(r), 0), feesUsd: dlmmFees, protocolUsd: dlmmFees * (1 - DLMM_LIQUIDITY_FEE_SHARE), liquidityShare: DLMM_LIQUIDITY_FEE_SHARE };
    const paid = T.all.paidUsd || 0; const byKind = T.all.byKindUsd || {};
    // wallets: every wallet that ever received a payout is in the index; traders from the trade store (bounded) + DexScreener txns
    const walletFile = path.resolve(process.env.SOLANA_WALLET_PAYOUTS_FILE || path.join(path.dirname(file()), 'solana-wallet-payouts.json')); let walletsPaid = 0; try { walletsPaid = Object.keys(readJsonSafe(walletFile, {})).length; } catch {}
    const traders = new Set(); const now = Math.floor(Date.now() / 1000); let tradesSeen = 0; for (const r of rows) { for (const t of tradesBetween(r.pool, 0, now)) { if (t.trader) traders.add(t.trader); tradesSeen++; } }
    const trades24h = rows.reduce((a, r) => a + (r.trades24h || 0), 0); const holders = rows.reduce((a, r) => a + (r.holders || 0), 0);
    const txCount = ledger.length + tradesSeen; // keeper + trades we observed (lower bound)
    const pairs = new Map(); for (const r of rows) { const p = pairs.get(r.quoteTicker) || { ticker: r.quoteTicker, mint: r.quoteMint, coins: 0, volumeUsd: 0, feesUsd: 0 }; p.coins++; p.volumeUsd += volOf(r); p.feesUsd += feeOf(r); pairs.set(r.quoteTicker, p); }
    const quotes = loadQuoteRegistry().quotes; const stocks = quotes.filter(q => q.group !== 'base');
    const pools = rows.map(r => ({ pool: r.pool, dammPool: r.dammPool || '', mint: r.mint, symbol: r.symbol, name: r.name, image: r.image, quoteTicker: r.quoteTicker, quoteIcon: r.quoteIcon || '', quoteIconOverride: r.quoteIconOverride || '', graduated: Boolean(r.graduated), mode: r.mode, marketCapUsd: r.marketCapUsd || 0, volumeUsd: volOf(r), volume24hUsd: r.volume24hUsd || 0, feesUsd: feeOf(r), chainVolumeUsd: chainOf(r)?.volumeUsd || 0, holders: r.holders || 0, createdAt: r.createdAt || 0, route: r.route })).sort((a, b) => b.volumeUsd - a.volumeUsd);
    const snap = { computedAt: now, nextAt: now + 3600, since: T.since || launches[launches.length - 1]?.createdAt || now,
      totals: { volumeUsd: volume, volume24hUsd: volume24h, poolVolumeUsd: poolVolume, poolVolume24hUsd: poolVolume24h, volumeSource: jupOk ? 'jupiter' : 'pools', feesUsd: fees, fees24hUsd: fees24h, paidOutUsd: paid, byKindUsd: byKind, meteoraProtocolUsd: onChain?.protocolUsd > 0 ? Math.max(onChain.protocolUsd, 0) + dlmm.protocolUsd /* 🟣 the curves' and DAMM v2 pools' counters, plus the DLMM Pro pools' side */ : fees * PROTOCOL_SHARE, meteoraProtocolShare: PROTOCOL_SHARE, onChain, dlmm, creatorsSideUsd: fees * (SOLANA_ECON.creatorFeePct / 100), platformUsd: fees * (1 - SOLANA_ECON.creatorFeePct / 100) },
      jup: jupOk ? { at: jup.at, since: jup.since, volumeUsd: jup.volumeUsd, volume24hUsd: jup.stats1d?.volume || 0, volume7dUsd: jup.stats7d?.volume || 0, volume30dUsd: jup.stats30d?.volume || 0, traders24h: jup.stats1d?.traders || 0, traders7d: jup.stats7d?.traders || 0, traders30d: jup.stats30d?.traders || 0, marketShare24h: jup.stats1d?.marketShare || 0, marketShare30d: jup.stats30d?.marketShare || 0, mints30d: jup.stats30d?.mints || 0, graduates30d: jup.stats30d?.graduates || 0, rank: jup.rank || 0, launchpads: jup.launchpads || 0, daily: (jup.daily || []).slice(-31), source: jup.source } : null,
      activity: { coins: rows.length, graduated: rows.filter(r => r.graduated).length, dammPools: rows.filter(r => r.dammPool).length, holders, walletsPaid, uniqueTraders: traders.size, tradesObserved: tradesSeen, trades24h, keeperTxs: ledger.length, txCount, networkFeesSol: txCount * NET_FEE_SOL, holderPayouts: T.all.recipients || 0, lottoWinners: T.all.winners || 0, burnedTokens: T.all.burnedTokens || 0, rounds: T.all.rounds || {} },
      pairs: [...pairs.values()].sort((a, b) => b.volumeUsd - a.volumeUsd), stocksAvailable: stocks.length, pairsAvailable: quotes.length, pools };
    cache = snap; try { atomicWrite(file(), JSON.stringify(snap)); } catch {} return snap;
  })().finally(() => { inflight = null; });
  return inflight;
}
export function startStatsLoop({ log = console.log } = {}) {
  const tick = async () => { try { await (await import('./jup-stats.mjs')).refreshJupStats({ log }); } catch (e) { log(`[jup-stats] ${String(e?.message || e).slice(0, 120)} (keeping the last snapshot)`); } try { const s = await computeStats(); log(`[stats] Meteora × Ember snapshot · $${(s.totals.volumeUsd / 1e6).toFixed(2)}M volume · $${(s.totals.feesUsd / 1e3).toFixed(1)}K fees · ${s.activity.coins} coins`); } catch (e) { log(`[stats] ${String(e?.message || e)}`); } const t = setTimeout(tick, 3600 * 1000); t.unref?.(); };
  const first = setTimeout(tick, 90_000); first.unref?.(); return () => clearTimeout(first);
}
export const _fs = fs;
