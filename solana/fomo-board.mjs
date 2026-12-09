// 👀 fomode board: every fomode coin and every FOMO trader it pays, ranked by what they have received. Pure: it takes market
// rows and ledger totals and returns JSON, so the real server, the demo server and the tests all build the same board.
//   coins    one row per fomode coin (hidden coins already filtered by the caller): the trader it pays, what it paid all-time
//            (curve + DAMM v2 payouts, and the graduation airdrop priced when it happened), the last 24h, the last payout.
//   traders  the same money grouped by handle, so a trader with three coins ranks by the sum, with a chip per coin.
// Amounts are USD at the time each row was booked (the ledger prices every row); nothing here re-prices history.
import { FOMO_SHARE_BPS } from './policy.mjs';

const num = v => { const n = Number(v); return Number.isFinite(n) ? n : 0; };
const key = h => String(h || '').replace(/^@/, '').toLowerCase();

/**
 * @param rows        market rows (marketRowStatic + live fields); only `mode === 'fomo'` rows with a `fomo` view are used
 * @param byPool      allTimeTotals().byPool: { [pool]: { claimedUsd, paidUsd, byKindUsd: { payout, airdrop }, rounds: { payout } } }
 * @param last24h     pool → { paidUsd } for the last 24 hours (optional)
 * @param lastPaidAt  pool → unix seconds of the last payout row (optional)
 */
export function buildFomoBoard(rows, { byPool = {}, last24h = () => null, lastPaidAt = () => 0, now = Math.floor(Date.now() / 1000) } = {}) {
  const coins = [];
  for (const r of rows || []) {
    if (!r || r.mode !== 'fomo' || !r.fomo?.wallet) continue;
    const t = byPool[r.pool] || null; const dec = Number(r.quoteDecimals || 9); const usd = num(r.quoteUsd);
    // the module's own counter (quote raw) is the fallback when the totals file has no row yet (a coin whose first round is still pending)
    const moduleUsd = num(r.module?.fomo?.paidRaw) / 10 ** dec * usd;
    const flame = Boolean(r.fomo.flame); const flamePct = flame ? Number(r.fomo.flamePct || r.airdropPct || 60) : 0; // 🔥 Flame: the trader is paid in supply at graduation only; the fees go to the holders (their own column)
    const paidUsd = flame ? 0 : t ? num(t.byKindUsd?.payout) : moduleUsd; const airdropUsd = t ? num(t.byKindUsd?.airdrop) : 0; const holdersUsd = flame ? (t ? num(t.byKindUsd?.holders) : moduleUsd) : 0;
    const d24 = last24h(r.pool) || null;
    coins.push({
      pool: r.pool, mint: r.mint, symbol: r.symbol, name: r.name, image: r.image || '', route: r.route || `/t/${r.mint}`, quoteTicker: r.quoteTicker, quoteUsd: usd,
      marketCapUsd: num(r.marketCapUsd), volume24hUsd: num(r.volume24hUsd), fees24hUsd: num(r.fees24hUsd), holders: num(r.holders), trades: num(r.trades), progress: num(r.progress), graduated: Boolean(r.graduated), createdAt: num(r.createdAt), curated: Boolean(r.curated), ...(r.engine === 'dlmm' ? { dlmm: true } : {}),
      feeBps: num(r.feeBps) || 200, graduateUsd: num(r.graduateUsd) || 40_000, airdropPct: num(r.airdropPct) || 10, shareBps: num(r.shareBps) || FOMO_SHARE_BPS,
      fomo: r.fomo, flame, flamePct, paidUsd, airdropUsd, holdersUsd, totalUsd: paidUsd + airdropUsd, claimedUsd: t ? num(t.claimedUsd) : 0, paid24hUsd: d24 ? (flame ? num(d24.holdersUsd) : num(d24.paidUsd)) : 0,
      rounds: num(r.module?.fomo?.rounds) || num(t?.rounds?.payout) || num(r.module?.rounds), lastPaidAt: num(lastPaidAt(r.pool)) || num(r.module?.lastRunAt), nextRunAt: num(r.module?.nextRunAt), pendingRaw: String(r.module?.pendingRaw || '0'),
    });
  }
  coins.sort((a, b) => b.totalUsd - a.totalUsd || b.paid24hUsd - a.paid24hUsd || b.marketCapUsd - a.marketCapUsd);
  coins.forEach((c, i) => { c.rank = i + 1; });
  const byHandle = new Map();
  for (const c of coins) {
    const k = key(c.fomo.handle); let t = byHandle.get(k);
    if (!t) { t = { handle: c.fomo.handle, name: c.fomo.name, pic: c.fomo.pic, wallet: c.fomo.wallet, followers: c.fomo.followers, clan: c.fomo.clan, clanRank: c.fomo.clanRank, pnl: c.fomo.pnl, x: c.fomo.x, verifiedAt: c.fomo.verifiedAt, coins: [], paidUsd: 0, airdropUsd: 0, holdersUsd: 0, flames: 0, totalUsd: 0, paid24hUsd: 0, volume24hUsd: 0, marketCapUsd: 0, graduated: 0, holders: 0, rounds: 0, lastPaidAt: 0, firstCoinAt: 0 }; byHandle.set(k, t); }
    t.coins.push({ pool: c.pool, mint: c.mint, symbol: c.symbol, name: c.name, image: c.image, route: c.route, quoteTicker: c.quoteTicker, flame: c.flame, flamePct: c.flamePct, holdersUsd: c.holdersUsd, totalUsd: c.totalUsd, paidUsd: c.paidUsd, airdropUsd: c.airdropUsd, marketCapUsd: c.marketCapUsd, graduated: c.graduated, progress: c.progress, createdAt: c.createdAt });
    t.paidUsd += c.paidUsd; t.airdropUsd += c.airdropUsd; t.holdersUsd += c.holdersUsd; t.flames += c.flame ? 1 : 0; t.totalUsd += c.totalUsd; t.paid24hUsd += c.paid24hUsd; t.volume24hUsd += c.volume24hUsd; t.marketCapUsd += c.marketCapUsd; t.graduated += c.graduated ? 1 : 0; t.holders += c.holders; t.rounds += c.rounds; t.lastPaidAt = Math.max(t.lastPaidAt, c.lastPaidAt); t.firstCoinAt = t.firstCoinAt ? Math.min(t.firstCoinAt, c.createdAt) : c.createdAt;
    // the freshest verified profile wins (a later launch re-checked the handle against fomo.family)
    if (c.fomo.verifiedAt > t.verifiedAt) Object.assign(t, { name: c.fomo.name, pic: c.fomo.pic, followers: c.fomo.followers, clan: c.fomo.clan, clanRank: c.fomo.clanRank, pnl: c.fomo.pnl, verifiedAt: c.fomo.verifiedAt });
  }
  const traders = [...byHandle.values()].map(t => ({ ...t, coins: t.coins.sort((a, b) => b.totalUsd - a.totalUsd), coinsCount: t.coins.length }));
  traders.sort((a, b) => b.totalUsd - a.totalUsd || b.paid24hUsd - a.paid24hUsd || b.coinsCount - a.coinsCount || b.marketCapUsd - a.marketCapUsd);
  traders.forEach((t, i) => { t.rank = i + 1; });
  const totals = { coins: coins.length, traders: traders.length, graduated: coins.filter(c => c.graduated).length, flames: coins.filter(c => c.flame).length, paidUsd: coins.reduce((a, c) => a + c.totalUsd, 0), holdersUsd: coins.reduce((a, c) => a + c.holdersUsd, 0), paid24hUsd: coins.reduce((a, c) => a + c.paid24hUsd, 0), volume24hUsd: coins.reduce((a, c) => a + c.volume24hUsd, 0), marketCapUsd: coins.reduce((a, c) => a + c.marketCapUsd, 0), holders: coins.reduce((a, c) => a + c.holders, 0) };
  return { computedAt: now, shareBps: FOMO_SHARE_BPS, totals, traders, coins };
}
