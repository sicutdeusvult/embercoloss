// 🧩 Tessera (ui.279): three modules that exist only on Tessera pairs (tokenized pre-IPO shares: T-SpaceX, T-Kalshi, T-OpenAI). A tessera is one tile of a
// mosaic: every holder, trader and talker is a tile, and the coin pays its tiles once a day, at the 4 pm New York close, in the pre-IPO share.
//   🧩 Mosaic   the rewards module: the day's pot in three tiles. Holders (by balance), traders (the day's net buyers, by what they added, one wallet at
//               most a quarter of the tile) and newcomers (first-time buyers who still hold at the close, equally). A tile with nobody in it folds into
//               the holders' tile, so the pot always pays when anyone holds.
//   🔁 Relay    social: a relay is a reply chain in Campfire (a post with the cashtag, a reply, a reply to the reply…) run by holders, each leg a different
//               wallet. The longer the relay you ran, the more you earn: the pot splits by the longest relay each runner was part of. Relays under the
//               minimum (2 or 3 legs) do not count.
//   💓 Pulse    social: one post or comment with the cashtag a trading day keeps a holder's pulse; miss a day and the streak resets. The day's pulsers
//               split the pot by streak length (capped at 7, 14 or 30), so showing up every day is what pays.
// The rails are the Floor's (floor.mjs): the New York close as the clock, Campfire as the record of who said what (signed-in wallets), the chain for the
// holdings at the close, the trade store for the day's buys and sells. Every planner is pure over its inputs and the suite runs them on fixtures; modes.mjs
// gathers the inputs, calls them and pays. Nothing goes to the creator.
import * as NY from './nyclose.mjs';
import { KNOWN_TESSERA, isTessera } from './prestocks.mjs';
import { FLOOR, eligibleHolders, proRata, windowFor, liveWindow } from './floor.mjs';

const num = (v, d) => { const n = Number(v); return Number.isFinite(n) && n >= 0 ? n : d; };
export const TESSERA = Object.freeze({
  modes: ['mosaic', 'relay', 'pulse'],
  mosaicSplits: { balanced: [5_000, 3_500, 1_500], holders: [7_000, 2_000, 1_000], traders: [3_000, 5_000, 2_000] }, /* holders / traders / newcomers, bps */
  traderCapBps: 2_500,                 // 🧩 one wallet takes at most a quarter of the traders' tile; the rest flows to the other traders
  relayMins: [2, 3],                   // 🔁 legs a relay needs to count
  pulseCaps: [7, 14, 30],              // 💓 the streak length that stops adding weight
  defaults: { mosaicSplit: 'balanced', relayMin: 2, pulseCap: 14 },
  minUsd: FLOOR.minUsd, maxRecipients: FLOOR.maxRecipients, silentCloses: FLOOR.silentCloses, minSharePpm: FLOOR.minSharePpm,
  seenCap: num(process.env.TESSERA_SEEN_CAP, 5_000), /* 🧩 the wallets a coin has seen buying (first-time detection), newest kept */
  streakCap: 30,
});
export const isTesseraMode = m => TESSERA.modes.includes(String(m || ''));
export const TESSERA_LABELS = { mosaic: 'Mosaic', relay: 'Relay', pulse: 'Pulse' };
export const TESSERA_EMOJI = { mosaic: '🧩', relay: '🔁', pulse: '💓' };

// ------------------------------------------------------------------ the dials
/** The launch dial of one of the three modes from a client's input: a value off the ladder is the default, never an error. Pure. */
export function normalizeTessera(mode, input = {}) {
  const out = {};
  if (mode === 'mosaic') { const v = String(input?.mosaicSplit || ''); out.mosaicSplit = Object.prototype.hasOwnProperty.call(TESSERA.mosaicSplits, v) ? v : TESSERA.defaults.mosaicSplit; }
  if (mode === 'relay') { const v = Number(input?.relayMin); out.relayMin = TESSERA.relayMins.includes(v) ? v : TESSERA.defaults.relayMin; }
  if (mode === 'pulse') { const v = Number(input?.pulseCap); out.pulseCap = TESSERA.pulseCaps.includes(v) ? v : TESSERA.defaults.pulseCap; }
  return out;
}
export const dialOf = l => normalizeTessera(l?.mode, l || {});
/** '' when the pair is a Tessera share, else why not. `quoteRow` is the registry row when the caller has it; the known list answers for a mint the registry does not list yet. */
export function tesseraPairRule(quoteMint, quoteRow = null, mode = '') {
  const q = quoteRow || (KNOWN_TESSERA.some(k => k.mint === String(quoteMint || '')) ? { provider: 'Tessera', mint: quoteMint } : null);
  if (q && isTessera(q)) return '';
  return `${TESSERA_LABELS[mode] || 'This module'} runs on a Tessera pair only (T-SpaceX, T-Kalshi, T-OpenAI): pick one on the Tessera tab`;
}
export { windowFor, liveWindow, eligibleHolders, proRata };

const usdOf = (raw, dec, usd) => Number(raw) / 10 ** dec * usd;
const r2 = v => Math.round(Number(v) * 100) / 100;
const merge = rows => { const m = new Map(); for (const r of rows) { const cur = m.get(r.owner); if (cur) { cur.raw += r.raw; if (r.role && !cur.roles.includes(r.role)) cur.roles.push(r.role); } else m.set(r.owner, { owner: r.owner, raw: r.raw, roles: r.role ? [r.role] : [] }); } return [...m.values()].sort((a, b) => (b.raw > a.raw ? 1 : b.raw < a.raw ? -1 : 0)); };

// ------------------------------------------------------------------ 🧩 Mosaic
/** The day's net buyers from the trade rows ({ trader, side, quoteAmount } in the pair token's units): bought minus sold, those above zero, excluded wallets never. Pure. */
export function netBuyers(trades, excluded = new Set()) {
  const net = new Map(); const buys = new Map();
  for (const t of trades || []) { const w = String(t?.trader || ''); if (!w || excluded.has(w)) continue; const q = Number(t.quoteAmount) || 0; if (!(q > 0)) continue; net.set(w, (net.get(w) || 0) + (t.side === 'sell' ? -q : q)); if (t.side === 'buy') buys.set(w, (buys.get(w) || 0) + 1); }
  return [...net.entries()].filter(([, v]) => v > 0).map(([wallet, netQ]) => ({ wallet, netQ, buys: buys.get(wallet) || 0 })).sort((a, b) => b.netQ - a.netQ);
}
/** Pro-rata with a cap: no row takes more than `capBps` of `raw`; the excess flows to the uncapped rows, exactly (water-filling, heaviest first). Pure. */
export function proRataCapped(raw, rows, capBps = TESSERA.traderCapBps) {
  const r = BigInt(raw); const ws = rows.map(x => ({ owner: x.owner, weight: BigInt(x.weight) })).filter(x => x.weight > 0n).sort((a, b) => (b.weight > a.weight ? 1 : b.weight < a.weight ? -1 : 0)); if (r <= 0n || !ws.length) return [];
  const cap = r * BigInt(capBps) / 10_000n; let left = r; let sumW = ws.reduce((a, x) => a + x.weight, 0n); const out = [];
  for (const x of ws) { const share = sumW > 0n ? left * x.weight / sumW : 0n; const give = BigInt(ws.length) * cap >= r && share > cap ? cap : share; out.push({ owner: x.owner, raw: give }); left -= give; sumW -= x.weight; }
  if (left > 0n && out.length) { /* rounding dust, or a cap that nobody could absorb: to the lightest uncapped row, then the heaviest */ const uncapped = [...out].reverse().find(o => o.raw < cap) || out[0]; uncapped.raw += left; }
  return out.filter(x => x.raw > 0n);
}
/** 🧩 Mosaic. `eligible` are the eligible holders (by balance), `holders` every wallet that holds (any amount: a newcomer keeps a small bag), `trades` the day's rows,
 *  `seen` the wallets this coin has seen buying before today (a buyer not in it, whose buy is today, is a newcomer). A tile with nobody folds into the holders' tile.
 *  No eligible holder: empty (the pot carries). Pure. */
export function planMosaic({ pending, eligible, holders = null, trades = [], seen = new Set(), split = TESSERA.defaults.mosaicSplit, excluded = new Set(), dec = 6, usd = 0 }) {
  const pot = BigInt(pending); const bps = TESSERA.mosaicSplits[split] || TESSERA.mosaicSplits.balanced; const holderSet = new Set((holders || eligible || []).map(h => String(h.owner)));
  const traders = netBuyers(trades, excluded); /* a net buyer who sold out by the close still bought today: the trades are the deed; a newcomer must hold */
  const firstBuyAt = new Map(); for (const t of trades || []) if (t?.side === 'buy' && t.trader && !excluded.has(String(t.trader))) { const w = String(t.trader); const at = Number(t.timestamp) || 0; if (!firstBuyAt.has(w) || at < firstBuyAt.get(w)) firstBuyAt.set(w, at); }
  const newcomers = [...firstBuyAt.keys()].filter(w => !seen.has(w) && holderSet.has(w)).sort((a, b) => firstBuyAt.get(a) - firstBuyAt.get(b));
  if (!eligible?.length) return { empty: true, recipients: [], summary: { split, holders: 0, traders: traders.length, newcomers: newcomers.length } };
  let holdersRaw = pot * BigInt(bps[0]) / 10_000n; let tradersRaw = pot * BigInt(bps[1]) / 10_000n; let newRaw = pot - holdersRaw - tradersRaw;
  if (!traders.length) { holdersRaw += tradersRaw; tradersRaw = 0n; } if (!newcomers.length) { holdersRaw += newRaw; newRaw = 0n; }
  const rows = [
    ...proRata(holdersRaw, eligible.map(h => ({ owner: h.owner, weight: h.amount }))).map(r => ({ ...r, role: 'holder' })),
    ...proRataCapped(tradersRaw, traders.map(t => ({ owner: t.wallet, weight: BigInt(Math.round(t.netQ * 1_000_000)) }))).map(r => ({ ...r, role: 'trader' })),
    ...proRata(newRaw, newcomers.map(w => ({ owner: w, weight: 1n }))).map(r => ({ ...r, role: 'newcomer' })),
  ];
  const recipients = merge(rows).slice(0, TESSERA.maxRecipients); const paidOf = w => recipients.find(r => r.owner === w)?.raw || 0n;
  const top = traders.slice(0, 10).map(t => ({ wallet: t.wallet, netQ: Math.round(t.netQ * 1e6) / 1e6, netUsd: r2(t.netQ * usd), buys: t.buys, usd: r2(usdOf(paidOf(t.wallet), dec, usd)) }));
  return { empty: false, recipients, newcomers, summary: { split, holders: eligible.length, traders: traders.length, newcomers: newcomers.length, holdersUsd: r2(usdOf(holdersRaw, dec, usd)), tradersUsd: r2(usdOf(tradersRaw, dec, usd)), newUsd: r2(usdOf(newRaw, dec, usd)), top, fresh: newcomers.slice(0, 10).map(w => ({ wallet: w, usd: r2(usdOf(paidOf(w), dec, usd)) })) } };
}
/** 🧩 The wallets a coin has seen buying, after a day: the old list plus today's buyers, newest last, capped. Pure. */
export function seenAfter(seen, trades, cap = TESSERA.seenCap) { const out = [...(seen || [])]; const have = new Set(out); for (const t of trades || []) { const w = String(t?.trader || ''); if (t?.side === 'buy' && w && !have.has(w)) { have.add(w); out.push(w); } } return out.slice(-cap); }

// ------------------------------------------------------------------ 🔁 Relay
/** Every relay of the day: for each thread with the cashtag (today's posts, and older posts replied to today), every root-to-leaf path of its reply tree, as the
 *  ordered legs of distinct runners (a wallet replying to itself adds no leg; a wallet already in the relay adds no leg; a non-holder's reply keeps the thread
 *  going without a leg). `eligible` null: every signed-in wallet is a runner (the live standings, before the holdings weigh in). Pure. */
export function relaysOf(items, eligible = null) {
  const holders = new Set((eligible || []).map(h => String(h.owner))); const runner = by => (eligible === null ? Boolean(by) : holders.has(by));
  const comments = (items || []).filter(i => i.kind === 'comment'); const ids = new Set(comments.map(c => String(c.id))); const kids = new Map();
  for (const c of comments) { const parent = ids.has(String(c.parent || '')) ? String(c.parent) : ''; const k = `${c.postId}|${parent}`; if (!kids.has(k)) kids.set(k, []); kids.get(k).push(c); }
  const roots = new Map(); for (const p of (items || []).filter(i => i.kind === 'post')) roots.set(String(p.id), { id: String(p.id), by: String(p.by), at: Number(p.at) || 0, title: String(p.title || '').slice(0, 80), today: true });
  for (const c of comments) if (!roots.has(String(c.postId))) roots.set(String(c.postId), { id: String(c.postId), by: '', at: 0, title: String(c.title || '').slice(0, 80), today: false }); /* an older thread, alive today */
  const out = [];
  for (const p of roots.values()) {
    const walk = (nodeId, legs, lastBy, lastAt, nodes) => {
      const children = (kids.get(`${p.id}|${nodeId}`) || []).sort((a, b) => a.at - b.at);
      if (!children.length) { if (nodes > 1 || p.today) out.push({ postId: p.id, title: p.title, legs, runners: legs.map(l => l.wallet), at: lastAt, nodes }); return; }
      for (const c of children) { const by = String(c.by); const leg = runner(by) && by !== lastBy && !legs.some(l => l.wallet === by) ? [...legs, { wallet: by, id: String(c.id), at: Number(c.at) || 0 }] : legs; walk(String(c.id), leg, by, Number(c.at) || 0, nodes + 1); }
    };
    walk('', p.today && runner(p.by) ? [{ wallet: p.by, id: p.id, at: p.at }] : [], p.by, p.at, 1);
  }
  return out.sort((a, b) => b.legs.length - a.legs.length || a.at - b.at);
}
/** 🔁 Relay. The pot splits among the runners of every relay with at least `min` legs, by the longest relay each ran. Nobody relayed: empty (the pot carries). Pure. */
export function planRelay({ pending, eligible, items, min = TESSERA.defaults.relayMin, dec = 6, usd = 0 }) {
  const pot = BigInt(pending); const all = relaysOf(items, eligible); const relays = all.filter(r => r.legs.length >= Math.max(1, min));
  const best = new Map(); for (const r of relays) for (const w of r.runners) if ((best.get(w) || 0) < r.legs.length) best.set(w, r.legs.length);
  if (!best.size) return { empty: true, recipients: [], summary: { relays: 0, runners: 0, min, longest: all[0] ? { legs: all[0].legs.length, runners: all[0].runners, postId: all[0].postId, title: all[0].title } : null } };
  const recipients = proRata(pot, [...best.entries()].map(([owner, legs]) => ({ owner, weight: BigInt(legs) }))).map(r => ({ ...r, roles: ['runner'] })).slice(0, TESSERA.maxRecipients);
  const longest = relays[0]; const top = [...best.entries()].sort((a, b) => b[1] - a[1]).slice(0, 10).map(([wallet, legs]) => ({ wallet, legs, usd: r2(usdOf(recipients.find(x => x.owner === wallet)?.raw || 0n, dec, usd)) }));
  return { empty: false, recipients, summary: { relays: relays.length, runners: best.size, min, longest: { legs: longest.legs.length, runners: longest.runners, postId: longest.postId, title: longest.title }, top } };
}

// ------------------------------------------------------------------ 💓 Pulse
/** The streak ledger after a settled trading day: the day's pulsers (eligible holders with an item in the window) continue a streak that ran through the
 *  previous settled close (or start one); everyone else resets. `prevClose` is the close the ledger was last settled at. Pure. */
export function streaksAfter(streaks, pulsers, { close, prevClose, cap = TESSERA.streakCap }) {
  const out = {}; for (const w of pulsers) { const prev = (streaks || {})[w]; const cont = prev && Number(prev.lastClose) === Number(prevClose) ? Number(prev.streak) || 0 : 0; out[w] = { streak: Math.min(cap, cont + 1), lastClose: close, best: Math.max(Number(prev?.best) || 0, Math.min(cap, cont + 1)) }; }
  return out;
}
/** 💓 Pulse. The day's pulsers split the pot by their streak after today (capped at `cap`). Nobody pulsed: empty (the pot carries; every streak resets). Pure. */
export function planPulse({ pending, eligible, items, streaks = {}, close, prevClose, cap = TESSERA.defaults.pulseCap, dec = 6, usd = 0 }) {
  const pot = BigInt(pending); const holders = new Set((eligible || []).map(h => String(h.owner))); const counts = new Map();
  for (const it of items || []) { const by = String(it.by || ''); if (holders.has(by)) counts.set(by, (counts.get(by) || 0) + 1); }
  const pulsers = [...counts.keys()]; const next = streaksAfter(streaks, pulsers, { close, prevClose, cap: TESSERA.streakCap });
  if (!pulsers.length) return { empty: true, recipients: [], streaks: next, summary: { pulsers: 0, talkers: new Set((items || []).map(i => String(i.by))).size, cap } };
  const recipients = proRata(pot, pulsers.map(w => ({ owner: w, weight: BigInt(Math.min(cap, next[w].streak)) }))).map(r => ({ ...r, roles: ['pulser'] })).slice(0, TESSERA.maxRecipients);
  const top = pulsers.map(w => ({ wallet: w, streak: next[w].streak, items: counts.get(w), usd: r2(usdOf(recipients.find(x => x.owner === w)?.raw || 0n, dec, usd)) })).sort((a, b) => b.streak - a.streak || b.items - a.items).slice(0, 10);
  return { empty: false, recipients, streaks: next, summary: { pulsers: pulsers.length, talkers: new Set((items || []).map(i => String(i.by))).size, cap, longest: top[0] ? { wallet: top[0].wallet, streak: top[0].streak } : null, top } };
}
/** The fallback after `silentCloses` closes with nobody to pay: every eligible holder by balance. Pure. */
export function planHolders({ pending, eligible }) { const recipients = proRata(BigInt(pending), (eligible || []).map(h => ({ owner: h.owner, weight: h.amount }))).map(r => ({ ...r, roles: ['holder'] })); return { empty: !recipients.length, recipients }; }
/** One entry point: the mode's planner over the gathered inputs. Pure. */
export function planTessera(mode, args) { return mode === 'mosaic' ? planMosaic(args) : mode === 'relay' ? planRelay(args) : planPulse(args); }

// ------------------------------------------------------------------ the day's standings and the ticket's view
/** The live standings of the accumulating day, without holdings (those weigh in at the close): the net buyers and newcomers so far, the longest relay so far,
 *  today's pulsers and the streak board. Pure. */
export function standings(mode, { items = [], trades = [], seen = new Set(), streaks = {}, usd = 0, excluded = new Set() } = {}) {
  if (mode === 'mosaic') { const traders = netBuyers(trades, excluded); const first = new Set(); for (const t of trades) if (t?.side === 'buy' && t.trader && !seen.has(String(t.trader)) && !excluded.has(String(t.trader))) first.add(String(t.trader)); const vol = trades.reduce((a, t) => a + (Number(t.quoteAmount) || 0), 0); return { traders: traders.length, newcomers: first.size, buys: trades.filter(t => t.side === 'buy').length, sells: trades.filter(t => t.side === 'sell').length, volumeUsd: r2(vol * usd), top: traders.slice(0, 5).map(t => ({ wallet: t.wallet, netUsd: r2(t.netQ * usd), buys: t.buys })) }; }
  if (mode === 'relay') { const all = relaysOf(items, null); /* no holdings yet: every signed-in wallet is a runner until the close */ const longest = all[0] || null; const runners = new Set(); for (const r of all) for (const w of r.runners) runners.add(w); return { relays: all.filter(r => r.legs.length >= 2).length, runners: runners.size, items: items.length, longest: longest ? { legs: longest.legs.length, runners: longest.runners, postId: longest.postId, title: longest.title, lastId: longest.legs[longest.legs.length - 1]?.id || longest.postId } : null }; }
  const pulsers = new Set((items || []).map(i => String(i.by))); const board = Object.entries(streaks || {}).map(([wallet, s]) => ({ wallet, streak: Number(s.streak) || 0, best: Number(s.best) || 0, today: pulsers.has(wallet) })).sort((a, b) => b.streak - a.streak || b.best - a.best).slice(0, 10);
  return { pulsers: pulsers.size, pulsed: [...pulsers].slice(0, 300), board, longest: board[0] ? { wallet: board[0].wallet, streak: board[0].streak } : null };
}
/** The ticket's view: the dial, the clocks, today's standings, the last close. `s` is the mode row (the module's state under s.tessera). Pure given the inputs. */
export function tesseraView(l, s, { now = Math.floor(Date.now() / 1000), items = [], trades = [], usd = 0, excluded = new Set() } = {}) {
  const mode = String(l?.mode || ''); const dial = dialOf(l); const ts = s?.tessera || {}; const live = liveWindow(now);
  return { mode, label: TESSERA_LABELS[mode] || mode, emoji: TESSERA_EMOJI[mode] || '🧩', dial, window: live, nextClose: live.to, lastClose: live.from, open: NY.nyOpen(now), today: standings(mode, { items, trades, seen: new Set(ts.seen || []), streaks: ts.streaks || {}, usd, excluded }), last: ts.last || null, silent: Number(ts.silent || 0), silentCloses: TESSERA.silentCloses, closes: Number(ts.closes || 0), paidUsd: Number(ts.paidUsd || 0), seen: (ts.seen || []).length, history: Array.isArray(ts.history) ? ts.history.slice(-10) : [] };
}
