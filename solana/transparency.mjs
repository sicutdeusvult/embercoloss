// 📖 Transparency (ui.139): what the platform kept, what creators were paid, what the modules paid out, and what the keeper wallet bought and
// burned of $EMBER, per UTC day since EMBER_TRANSPARENCY_SINCE (default 2026-09-28), from the ledger and the chain scan. Served on
// /api/solana/transparency every 30 s for the /meteora page. Pure over the ledger rows and the wallet view; no chain calls here.
//   platform   the platform's part of every fee claim: claim × (1 − shareBps) at the share stamped on the row (ui.139), else the coin's share now
//   creators   ledger payouts to people: Keep it / Split wallets, X handles (payout, xmoney, xescrow)
//   modules    every other payout: holders, lotto, jackpot, bounty, burn, dip, deep, lp, vault, perp, predict, booster, basket, council
//   $EMBER     the keeper wallet's buys and burns from the chain scan (solana/emberwallet.mjs), not the ledger
import { listPayoutsAll } from './ledger.mjs';
import { listLaunchesAll } from './dbc.mjs';
import { shareBpsFor, shareByMode, FEE_SPLIT, METEORA_TAX_PCT, CREATOR_SHARE_BPS, HOLDER_MODULE_SHARE_BPS, MODULE_SHARE_GRADUATED_BPS, CREATOR_MODES } from './policy.mjs';

export const TRANSPARENCY_SINCE = (() => { const v = String(process.env.EMBER_TRANSPARENCY_SINCE || '2026-09-28T00:00:00Z'); const n = Number(v); if (n > 1e9) return Math.floor(n); const d = Date.parse(v); return Number.isFinite(d) ? Math.floor(d / 1000) : 0; })();
export const CREATOR_KINDS = ['payout', 'xmoney', 'xescrow'];
export const MODULE_KINDS = ['holders', 'lotto', 'jackpot', 'bounty', 'burn', 'dip', 'deep-zap', 'deep-reward', 'lp', 'vault', 'perp', 'predict', 'booster', 'basket', 'council', 'sister', 'diamond'];
export const IGNORED_KINDS = ['claim', 'note', 'treasury', 'sweep', 'custody', 'writeoff', 'wheel', 'crypto', 'stock', 'commodity', 'meme', 'xmoney-send', 'rescue']; /* 'rescue' (a refund paid by the platform, ui.207) is platform compensation, counted nowhere */ /* ui.205: the PayBox send moves dollars the `xmoney` booking row already counted; counting the row again would double the creator money */
const dayOf = t => new Date(Number(t) * 1000).toISOString().slice(0, 10);
/** The dollar value of a payout row, the way the ledger prices it. Pure. */
export const rowUsd = r => { const usd = Number(r.quoteUsd || 0); const q = Number(r.paidQuote ?? r.amount ?? 0); return r.kind === 'holders' && r.payInQuote === false && r.sol ? Number(r.sol) * Number(r.solUsd || 0) : q * usd; };
/** Fold ledger rows and the chain view's days into the day table. Pure. `shareNow(pool)` gives a coin's share today for rows made before the stamp.
 *  `chainBehindFrom` (seconds, 0 when the chain scan is up to date): the scan has not read the wallet's transactions from that moment on yet, so
 *  every day from that day on is marked `chainPartial`, the days the scan has no row for included. A nought the scan has not looked for is not a nought. */
export function foldTransparency(rows, chainDays = [], { since = TRANSPARENCY_SINCE, shareNow = () => CREATOR_SHARE_BPS, now = Math.floor(Date.now() / 1000), chainBehindFrom = 0 } = {}) {
  const days = new Map(); const D = d => { let x = days.get(d); if (!x) { x = { day: d, feesUsd: 0, platformUsd: 0, creatorsUsd: 0, modulesUsd: 0, claims: 0, creatorPayouts: 0, modulePayouts: 0, byKindUsd: {}, emberBought: 0, emberBoughtUsd: 0, emberBurned: 0, emberBuys: 0, emberBurns: 0 }; days.set(d, x); } return x; };
  for (const r of rows) {
    const at = Number(r.at || 0); if (!at || at < since) continue; const x = D(dayOf(at));
    if (r.kind === 'claim') { const f = Number(r.claimed || 0) * Number(r.quoteUsd || 0); if (!(f > 0)) continue; const share = Number.isFinite(Number(r.shareBps)) && r.shareBps !== undefined && r.shareBps !== null ? Number(r.shareBps) : shareNow(r.pool); x.feesUsd += f; x.platformUsd += f * (1 - Math.max(0, Math.min(10_000, share)) / 10_000); x.claims++; continue; }
    if (IGNORED_KINDS.includes(r.kind)) continue;
    const v = rowUsd(r); if (!(v > 0)) continue; x.byKindUsd[r.kind] = (x.byKindUsd[r.kind] || 0) + v;
    if (CREATOR_KINDS.includes(r.kind)) { x.creatorsUsd += v; x.creatorPayouts++; } else { x.modulesUsd += v; x.modulePayouts++; }
  }
  for (const c of chainDays || []) { if (!c?.day || c.day < dayOf(since)) continue; const x = D(c.day); x.emberBought = Number(c.bought || 0); x.emberBoughtUsd = Number(c.boughtUsd || 0); x.emberBurned = Number(c.burned || 0); x.emberBuys = Number(c.buys || 0); x.emberBurns = Number(c.burns || 0); x.chainPartial = Boolean(c.partial); }
  const today = dayOf(now); D(today); const list = [...days.values()].sort((a, b) => (a.day < b.day ? 1 : -1)); const behindDay = Number(chainBehindFrom) > 0 ? dayOf(chainBehindFrom) : ''; for (const x of list) { x.open = x.day === today; if (behindDay && x.day >= behindDay) x.chainPartial = true; for (const k of ['feesUsd', 'platformUsd', 'creatorsUsd', 'modulesUsd', 'emberBought', 'emberBoughtUsd', 'emberBurned']) x[k] = Math.round(x[k] * 100) / 100; }
  const totals = list.reduce((t, x) => { for (const k of ['feesUsd', 'platformUsd', 'creatorsUsd', 'modulesUsd', 'claims', 'creatorPayouts', 'modulePayouts', 'emberBought', 'emberBoughtUsd', 'emberBurned', 'emberBuys', 'emberBurns']) t[k] += Number(x[k] || 0); for (const [k, v] of Object.entries(x.byKindUsd)) t.byKindUsd[k] = (t.byKindUsd[k] || 0) + v; return t; }, { feesUsd: 0, platformUsd: 0, creatorsUsd: 0, modulesUsd: 0, claims: 0, creatorPayouts: 0, modulePayouts: 0, emberBought: 0, emberBoughtUsd: 0, emberBurned: 0, emberBuys: 0, emberBurns: 0, byKindUsd: {} });
  for (const k of ['feesUsd', 'platformUsd', 'creatorsUsd', 'modulesUsd', 'emberBought', 'emberBoughtUsd', 'emberBurned']) totals[k] = Math.round(totals[k] * 100) / 100;
  return { since, sinceDay: dayOf(since), days: list, totals };
}
/** The policy as the page explains it: per `volume` of trading at `taxPct`, what Meteora keeps, what the creator's wallet gets, what the module gets and what the
 *  platform keeps, on the curve and after graduation, for Keep it / Split and for the holder modules. Pure over policy.mjs. */
export function policyModel({ volume = 1_000_000, taxPct = 2 } = {}) {
  const fees = volume * taxPct / 100; const meteora = fees * METEORA_TAX_PCT / 100; const claim = fees - meteora;
  const line = (label, graduated, mode) => { const share = shareBpsFor({ mode, holdersBps: 10_000, ...(graduated ? { graduated: true } : {}) }) / 10_000; const routed = claim * share; const creator = CREATOR_MODES.includes(mode) ? routed : 0; const module = CREATOR_MODES.includes(mode) ? 0 : routed; const platform = claim - routed; return { label, graduated, creatorUsd: Math.round(creator), creatorPct: Math.round(creator / fees * 1000) / 10, moduleUsd: Math.round(module), modulePct: Math.round(module / fees * 1000) / 10, platformUsd: Math.round(platform), platformPct: Math.round(platform / fees * 1000) / 10 }; };
  return { volume, taxPct, feesUsd: fees, meteoraUsd: meteora, meteoraPct: METEORA_TAX_PCT, claimUsd: claim, creatorShareBps: CREATOR_SHARE_BPS, moduleShareBps: HOLDER_MODULE_SHARE_BPS, moduleShareGraduatedBps: MODULE_SHARE_GRADUATED_BPS ?? HOLDER_MODULE_SHARE_BPS, split: FEE_SPLIT, byMode: shareByMode(),
    rows: [line('Curve · Keep it / Split', false, 'keep'), line('Curve · holder modules', false, 'holders'), line('Graduated · Keep it / Split', true, 'keep'), line('Graduated · holder modules', true, 'holders')] };
}
let cache = { at: 0, v: null };
/** The route's answer: the day table since `since` plus today's live figures, the policy model and the keeper wallet's newest transactions. */
export async function transparencyView({ maxAgeMs = 30_000 } = {}) {
  if (cache.v && Date.now() - cache.at < maxAgeMs) return cache.v;
  const launches = listLaunchesAll(); const byPool = new Map(launches.map(l => [l.pool, l])); const shareNow = pool => { const l = byPool.get(pool); return l ? shareBpsFor(l) : CREATOR_SHARE_BPS; };
  let chain = null; try { const W = await import('./emberwallet.mjs'); chain = W.cachedView() || await W.emberWalletView(); } catch {}
  const fold = foldTransparency(listPayoutsAll(), chain?.days || [], { shareNow, chainBehindFrom: Number(chain?.catchingUpFrom || 0) });
  const v = { ...fold, updatedAt: Math.floor(Date.now() / 1000), policy: policyModel(), wallet: chain ? { wallet: chain.wallet, balance: chain.balance, updatedAt: chain.updatedAt, newestAt: Number(chain.newestAt || 0), catchingUpFrom: Number(chain.catchingUpFrom || 0), complete: chain.complete, unread: (chain.unread || 0) + (chain.unreadable || 0), recent: (chain.recent || []).slice(0, 12) } : null };
  cache = { at: Date.now(), v }; return v;
}
export const _resetForTest = () => { cache = { at: 0, v: null }; };
