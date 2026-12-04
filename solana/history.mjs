// Ember since launch - a day-by-day history built from what the platform already writes to disk: the launches file, the
// payout/claim ledger (including archived years), the scheduled $EMBER burn plan and the tracked dev wallet. Nothing here
// touches RPC; it is a pure fold over the ledgers, cached for five minutes and served on /api/solana/history.
//
//   day          UTC calendar day
//   launches     coins launched that day · graduations that day (from the launch file's migration stamp when present)
//   feesUsd      trading tax claimed that day (every claim row × the pair's USD price at claim time)
//   volumeUsd    implied volume = fees ÷ the pool's tax rate (1% DAMM v2 after graduation) - the same derivation the coin pages use
//   revenueUsd   platform share (20% of fees) · creatorSideUsd = the routed 80%
//   paidUsd      what the modules paid out (holders, lotto, jackpots, bounties, burns, creators) · byKindUsd breakdown
//   ember        $EMBER bought (USD) and burned (tokens) that day, by source: Booster coins, scheduled burn plan, dev wallet
import { listLaunchesAll, SOLANA_ECON } from './dbc.mjs';
import { listPayoutsAll } from './ledger.mjs';
import { block0Counted, block0Waiting } from './block0.mjs'; /* 0️⃣ */

const dayOf = t => new Date(Number(t) * 1000).toISOString().slice(0, 10);
let cache = { at: 0, v: null };

export function dailyHistory({ maxAgeMs = 300_000 } = {}) {
  if (cache.v && Date.now() - cache.at < maxAgeMs) return cache.v;
  const days = new Map(); const D = d => { let x = days.get(d); if (!x) { x = { day: d, launches: 0, graduations: 0, feesUsd: 0, volumeUsd: 0, poolVolumeUsd: 0, jupVolumeUsd: 0, revenueUsd: 0, creatorSideUsd: 0, paidUsd: 0, byKindUsd: {}, rounds: 0, recipients: 0, winners: 0, ember: { boughtUsd: 0, burned: 0, boosterBurned: 0, scheduledBurned: 0, devBurned: 0, devBought: 0 } }; days.set(d, x); } return x; };
  const launches = listLaunchesAll(); const byPool = new Map(launches.map(l => [l.pool, l]));
  const rows = listPayoutsAll(); const firstDamm = new Map(); for (const r of rows) if (r.kind === 'claim' && /damm/i.test(String(r.source || '')) && r.at && (!firstDamm.has(r.pool) || r.at < firstDamm.get(r.pool))) firstDamm.set(r.pool, r.at);
  for (const l of launches) { if (l.createdAt) D(dayOf(l.createdAt)).launches++; const g = firstDamm.get(l.pool) || l.graduatedAt || l.migratedAt || (l.dammPool ? l.createdAt : 0); if (g) D(dayOf(g)).graduations++; }
  const share = (SOLANA_ECON.creatorFeePct || 80) / 100;
  /* 0️⃣ Block 0: the creation block of such a coin paid 90%, not the tax, and those fees are in the coin's FIRST claims. Read at fees / tax they would
     count a 10 SOL bundle as 360 SOL of volume, so that part of a claim is counted at what was really traded there (the coin's record says how much).
     A coin whose creation block is still on its way into the record gives no volume from its claims until it is there (the hourly pass reads it); one whose
     record is no longer waited for (block0Waiting) is read like any coin, at fees / tax. */
  const b0Part = new Map(); { const curveClaims = new Map(); for (const r of rows) { if (r.kind !== 'claim' || /damm/i.test(String(r.source || '')) || !byPool.get(r.pool)?.block0?.on) continue; if (!curveClaims.has(r.pool)) curveClaims.set(r.pool, []); curveClaims.get(r.pool).push(r); }
    for (const [pool, list] of curveClaims) { const c = block0Counted(byPool.get(pool)); if (!c) { if (block0Waiting(byPool.get(pool))) for (const r of list) b0Part.set(r, null); continue; } let left = c.tradingQuote; for (const r of list.sort((a, b) => Number(a.at || 0) - Number(b.at || 0))) { if (!(left > 0)) break; const take = Math.min(left, Number(r.claimed || 0)); b0Part.set(r, { take, volume: c.volumeQuote * take / c.tradingQuote }); left -= take; } } }
  for (const r of rows) {
    if (!r.at) continue; const x = D(dayOf(r.at)); const usd = Number(r.quoteUsd || 0);
    if (r.kind === 'claim') { const f = Number(r.claimed || 0) * usd; x.feesUsd += f; x.revenueUsd += f * (1 - share); x.creatorSideUsd += f * share; const l = byPool.get(r.pool); const rate = l ? (/damm/i.test(String(r.source || '')) || (firstDamm.get(l.pool) && r.at >= firstDamm.get(l.pool)) ? (Number(l.dammFeeBps) > 0 ? Number(l.dammFeeBps) : SOLANA_ECON.dammFeeBps) / 10_000 : (l.feeBps || 200) / 10_000) : 0.02; const b0 = b0Part.get(r); x.volumeUsd += !(rate > 0) || b0 === null ? 0 : b0 ? ((Number(r.claimed || 0) - b0.take) / rate + b0.volume) * usd : f / rate; continue; }
    if (r.kind === 'note') continue;
    const q = Number(r.paidQuote ?? r.amount ?? 0); const v = r.kind === 'holders' && r.payInQuote === false && r.sol ? Number(r.sol) * Number(r.solUsd || 0) : q * usd;
    if (r.kind !== 'wheel') x.paidUsd += v; x.byKindUsd[r.kind] = (x.byKindUsd[r.kind] || 0) + v; x.rounds++;
    x.recipients += Number(r.recipients || 0); x.winners += (r.winners || []).length;
    if (r.kind === 'burn' && r.burnSymbol === 'EMBER') { x.ember.boughtUsd += v; x.ember.boosterBurned += Number(r.burned || 0); x.ember.burned += Number(r.burned || 0); }
  }
  try { const { ensurePlan } = require_burnplan(); const st = ensurePlan(); for (const s of st.schedule || []) if (s.sig) { const x = D(dayOf(s.burnedAt || s.at)); x.ember.scheduledBurned += s.amount; x.ember.burned += s.amount; } for (const h of st.history || []) if (h.burned > 0) { const a = Number(h.start || h.endedAt || 0), b = Number(h.endedAt || h.start || 0); const nDays = Math.max(1, Math.floor((b - a) / 86400) + 1); for (let i = 0; i < nDays; i++) { const x = D(dayOf(a + i * 86400)); x.ember.scheduledBurned += h.burned / nDays; x.ember.burned += h.burned / nDays; } } } catch {}
  const seenBurnSigs = new Set(rows.filter(r => r.kind === 'burn' && r.signature).map(r => r.signature)); try { const { ensurePlan } = require_burnplan(); for (const s of ensurePlan().schedule || []) if (s.sig) seenBurnSigs.add(s.sig); } catch {}
  try { const dw = devWalletSnapshot(); for (const e of dw?.allEntries || dw?.entries || []) { if (e.kind === 'burn' && seenBurnSigs.has(e.sig)) continue; const x = D(dayOf(e.at)); if (e.kind === 'burn') { x.ember.devBurned += e.amount; x.ember.burned += e.amount; } if (e.kind === 'buy') { x.ember.devBought += e.amount; x.ember.boughtUsd += e.usd || 0; } } } catch {}
  // 🔥 ui.126: the keeper wallet's $EMBER read from the chain (solana/emberwallet.mjs): per day bought / burned / paid / received next to the ledger's figures
  let chain = null; try { const cw = _ew?.cachedView?.(); if (cw) { chain = { since: cw.sinceDay, complete: cw.complete, reachedAt: cw.reachedAt, updatedAt: cw.updatedAt, balance: cw.balance, txs: cw.txs, unread: cw.unread || 0, unreadable: cw.unreadable || 0, lastError: cw.lastError, totals: cw.totals }; for (const c of cw.days) { const x = D(c.day); x.ember.chain = { bought: c.bought, boughtUsd: c.boughtUsd, buys: c.buys, burned: c.burned, burns: c.burns, paid: c.paid, paidTo: c.paidTo, received: c.received, sold: c.sold, txs: c.txs, partial: Boolean(c.partial), open: Boolean(c.open) }; } } } catch {}
  // ui.102: the day's volume is Jupiter's figure for the launchpad when it is larger than what the fees imply (every venue, not only Ember's pools)
  for (const x of days.values()) x.poolVolumeUsd = x.volumeUsd;
  try { const j = _jp?.jupStats?.(); for (const d of j?.daily || []) { if (!(d.volume > 0)) continue; const x = D(d.date); if (d.volume > x.volumeUsd) x.volumeUsd = d.volume; x.jupVolumeUsd = d.volume; } } catch {}
  const rowsOut = [...days.values()].sort((a, b) => (a.day < b.day ? 1 : -1));
  const totals = rowsOut.reduce((t, x) => { for (const k of ['launches', 'graduations', 'feesUsd', 'volumeUsd', 'poolVolumeUsd', 'jupVolumeUsd', 'revenueUsd', 'creatorSideUsd', 'paidUsd', 'rounds', 'recipients', 'winners']) t[k] += Number(x[k] || 0); for (const k of Object.keys(x.ember)) t.ember[k] += x.ember[k]; for (const [k, v] of Object.entries(x.byKindUsd)) t.byKindUsd[k] = (t.byKindUsd[k] || 0) + v; return t; }, { launches: 0, graduations: 0, feesUsd: 0, volumeUsd: 0, poolVolumeUsd: 0, jupVolumeUsd: 0, revenueUsd: 0, creatorSideUsd: 0, paidUsd: 0, rounds: 0, recipients: 0, winners: 0, byKindUsd: {}, ember: { boughtUsd: 0, burned: 0, boosterBurned: 0, scheduledBurned: 0, devBurned: 0, devBought: 0 } });
  let dev = null; try { const s = devWalletSnapshot(); if (s) dev = { wallet: s.wallet, boughtUsd: s.boughtUsd, bought: s.bought, burned: s.burned, balance: s.balance, backfilled: s.backfilled, lastError: s.lastError || '' }; } catch {}
  const v = { computedAt: Math.floor(Date.now() / 1000), since: rowsOut.length ? rowsOut[rowsOut.length - 1].day : null, days: rowsOut, totals, coins: launches.length, graduated: launches.filter(l => l.dammPool || l.graduatedAt).length, creatorShare: share, dev, chain };
  cache = { at: Date.now(), v }; return v;
}
export function invalidateHistory() { cache = { at: 0, v: null }; }

// lazy requires so this module has no import-time side effects (tests import it with an empty data dir)
let _bp, _dw, _jp, _ew;
function require_burnplan() { if (!_bp) throw new Error('burnplan not loaded'); return _bp; }
export function devWalletSnapshot() { try { return _dw?.snapshot?.() || null; } catch { return null; } }
export async function wireHistory() { try { _bp = await import('./burnplan.mjs'); } catch {} try { _dw = await import('./devwallet.mjs'); } catch {} try { _jp = await import('./jup-stats.mjs'); } catch {} try { _ew = await import('./emberwallet.mjs'); if (!_ew.cachedView()) await _ew.emberWalletView().catch(() => null); } catch {} }

/** CSV for the "share the numbers" crowd - one row per day, newest first. */
export function historyCsv() {
  const h = dailyHistory(); const f = n => (Math.round(Number(n || 0) * 100) / 100).toString();
  const head = ['day', 'launches', 'graduations', 'volume_usd', 'fees_usd', 'platform_revenue_usd', 'creator_side_usd', 'paid_out_usd', 'holders_usd', 'lotto_usd', 'jackpot_usd', 'bounty_usd', 'burns_usd', 'ember_bought_usd', 'ember_burned', 'ember_burned_booster', 'ember_burned_scheduled', 'ember_burned_dev_wallet'];
  const lines = h.days.map(x => [x.day, x.launches, x.graduations, f(x.volumeUsd), f(x.feesUsd), f(x.revenueUsd), f(x.creatorSideUsd), f(x.paidUsd), f(x.byKindUsd.holders), f(x.byKindUsd.lotto), f(x.byKindUsd.jackpot), f(x.byKindUsd.bounty), f(x.byKindUsd.burn), f(x.ember.boughtUsd), f(x.ember.burned), f(x.ember.boosterBurned), f(x.ember.scheduledBurned), f(x.ember.devBurned)].join(','));
  const t = h.totals; lines.push(['TOTAL', t.launches, t.graduations, f(t.volumeUsd), f(t.feesUsd), f(t.revenueUsd), f(t.creatorSideUsd), f(t.paidUsd), f(t.byKindUsd.holders), f(t.byKindUsd.lotto), f(t.byKindUsd.jackpot), f(t.byKindUsd.bounty), f(t.byKindUsd.burn), f(t.ember.boughtUsd), f(t.ember.burned), f(t.ember.boosterBurned), f(t.ember.scheduledBurned), f(t.ember.devBurned)].join(','));
  return head.join(',') + '\n' + lines.join('\n') + '\n';
}
