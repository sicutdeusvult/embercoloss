// 🏛 The Floor (ui.270): four social modules that exist only on PreStocks pairs (tokenized pre-IPO shares: OpenAI, Anthropic, Anduril, Neuralink…).
// The coin's fee side is paid once a day, at the 4 pm New York close, in the pre-IPO share, to the people who did something for the coin that day:
//   🎤 Earnings Call   talk to earn: holders who posted with the coin's cashtag in Campfire that day split the pot, weighted by holdings × heat
//   📣 Roadshow        share to earn: the day's referrers split the pot by the buy volume (or the new wallets) their link brought, on-chain attribution
//   🎯 Price Target    call the close: one call per holder per day on the pre-IPO share's price at the next close (the issuer's own feed is the oracle);
//                      the closest callers split the pot by holdings
//   🪧 Billboard       ads: a share of the pot buys the coin's placement (the Home Billboard slot, an @embercurve post, the money burns $EMBER through the
//                      Booster); the rest pays the three most-heated posts about the coin, 50/30/20, to anyone
// Every input is something anyone can check: Campfire posts and votes come from wallets that signed in, referrals are Meteora's on-chain attribution,
// the oracle is prestocks.com's public feed, holdings are the chain. Heat is holder-weighted (a vote counts by the voter's bag, capped), so a
// crowd of empty wallets moves nothing. Nothing here is RPC: the planners are pure over their inputs and the suite runs them on fixtures;
// modes.mjs reads the chain, calls them and pays. Nothing goes to the creator.
import fs from 'node:fs';
import path from 'node:path';
import * as NY from './nyclose.mjs';
import { KNOWN_PRESTOCKS, isPreStock, fetchPreStockMetrics } from './prestocks.mjs';
import { atomicWrite, readJsonSafe } from './fsutil.mjs';

const num = (v, d) => { const n = Number(v); return Number.isFinite(n) && n >= 0 ? n : d; };
export const FLOOR = Object.freeze({
  modes: ['earnings', 'roadshow', 'target', 'billboard'],
  speakers: [10_000, 7_000],          // 🎤 speakers only / 70% speakers, 30% every holder by balance
  roadshowBy: ['volume', 'wallets'],  // 📣 by referred buy volume / by new wallets brought
  targetTops: [1, 3, 10],             // 🎯 the closest call / the closest 3 / the closest 10% of callers
  adBps: [2_500, 5_000, 7_500],       // 🪧 the share of the pot that buys the placement
  defaults: { earningsSpeakersBps: 10_000, roadshowBy: 'volume', targetTop: 3, billboardAdBps: 5_000 },
  minSharePpm: 50,                    // a holder is one with at least 0.005% of the supply, the same floor as every holder round
  maxRecipients: num(process.env.FLOOR_MAX_RECIPIENTS, 300),
  heatCap: 10, heatMult: 2,           // heat 10 doubles a speaker's weight; nothing beyond
  voterCap: 3,                        // one voter counts at most as three average holders
  silentCloses: 3,                    // after this many closes with nobody to pay, the pot goes to every holder by balance: money is never stranded
  adSplit: [5_000, 3_000, 2_000],     // 🪧 the posters' share: first, second, third post
  minUsd: num(process.env.FLOOR_MIN_USD, 10),
  callMin: 0.000001, callMax: 1e9,
  xPost: /^(1|true|yes|on)$/i.test(String(process.env.FLOOR_X_POST || '1')),
});
export const isFloorMode = m => FLOOR.modes.includes(String(m || ''));
export const FLOOR_LABELS = { earnings: 'Earnings Call', roadshow: 'Roadshow', target: 'Price Target', billboard: 'Billboard' };

// ------------------------------------------------------------------ the dials
/** The launch dials for one of the four modes, from a client's input: a value off the ladder is the default, never an error. Pure. */
export function normalizeFloor(mode, input = {}) {
  const out = {};
  if (mode === 'earnings') { const v = Math.round(Number(input?.earningsSpeakersBps)); out.earningsSpeakersBps = FLOOR.speakers.includes(v) ? v : FLOOR.defaults.earningsSpeakersBps; }
  if (mode === 'roadshow') { const v = String(input?.roadshowBy || ''); out.roadshowBy = FLOOR.roadshowBy.includes(v) ? v : FLOOR.defaults.roadshowBy; }
  if (mode === 'target') { const v = Number(input?.targetTop); out.targetTop = FLOOR.targetTops.includes(v) ? v : FLOOR.defaults.targetTop; }
  if (mode === 'billboard') { const v = Math.round(Number(input?.billboardAdBps)); out.billboardAdBps = FLOOR.adBps.includes(v) ? v : FLOOR.defaults.billboardAdBps; }
  return out;
}
/** The dial a launch record carries, with the default for a record launched without it. Pure. */
export const dialOf = (l) => normalizeFloor(l?.mode, l || {});
/** '' when the pair is a PreStocks share, else why not. `quoteRow` is the registry row when the caller has it; the known list answers for a mint the registry does not list yet. */
export function floorPairRule(quoteMint, quoteRow = null, mode = '') {
  const q = quoteRow || (KNOWN_PRESTOCKS.some(k => k.mint === String(quoteMint || '')) ? { provider: 'PreStocks', mint: quoteMint } : null);
  if (q && isPreStock(q)) return '';
  return `${FLOOR_LABELS[mode] || 'This module'} runs on a PreStocks pair only (OpenAI, Anthropic, Anduril, Neuralink, Figure AI, Kalshi, Polymarket, Oura): pick one on the Pre-IPO tab`;
}

// ------------------------------------------------------------------ the clock
/** The day that settles at the close `now` sits in: (previous close, this close]. A Monday's day starts at Friday's close: weekend posts and buys count. Pure. */
export function windowFor(now) { const close = NY.lastClose(now); return { from: NY.lastClose(close - 1), to: close }; }
/** The day accumulating right now: (the last close, the next close]. Pure. */
export function liveWindow(now) { return { from: NY.lastClose(now), to: NY.nextClose(now) }; }
/** The close a moment belongs to: the first close at or after it. Pure. */
export const closeOf = ts => (NY.lastClose(ts) === ts ? ts : NY.nextClose(ts));

// ------------------------------------------------------------------ holders and heat
/** The eligible holders of a round: at least 0.005% of what the listed wallets hold together, the biggest `max`. Same rule as a holder round. Pure. */
export function eligibleHolders(holders, max = FLOOR.maxRecipients) {
  const rows = (holders || []).map(h => ({ owner: String(h.owner), amount: BigInt(h.amount) })).filter(h => h.amount > 0n); const total = rows.reduce((a, h) => a + h.amount, 0n); if (total <= 0n) return [];
  return rows.filter(h => h.amount * 1_000_000n / total >= BigInt(FLOOR.minSharePpm)).sort((a, b) => (b.amount > a.amount ? 1 : b.amount < a.amount ? -1 : 0)).slice(0, max);
}
/** A voter's weight: its bag over the average eligible bag, capped. A wallet that holds nothing eligible weighs nothing. Pure. */
export function voterWeights(eligible) {
  const m = new Map(); if (!eligible.length) return m; const total = eligible.reduce((a, h) => a + h.amount, 0n); const mean = Number(total) / eligible.length; if (!(mean > 0)) return m;
  for (const h of eligible) m.set(h.owner, Math.min(FLOOR.voterCap, Number(h.amount) / mean)); return m;
}
/** Holder-weighted heat per author over a set of items ({ by, votes: { wallet: ±1 } }): every vote counts by the voter's weight, the author's own vote
 *  does not count, a wallet votes once per item, and an author's heat is floored at 0 and capped at `heatCap`. Pure. */
export function heatByAuthor(items, weights) {
  const heat = new Map();
  for (const it of items || []) { const by = String(it.by || ''); if (!by) continue; let h = heat.get(by) || 0; for (const [voter, dir] of Object.entries(it.votes || {})) { if (voter === by) continue; const w = weights.get(voter) || 0; if (!w) continue; h += (Number(dir) > 0 ? 1 : Number(dir) < 0 ? -1 : 0) * w; } heat.set(by, h); }
  for (const [k, v] of heat) heat.set(k, Math.max(0, Math.min(FLOOR.heatCap, v))); return heat;
}
/** Holder-weighted heat per item (for ranking posts). Pure. */
export function heatOfItem(item, weights) { let h = 0; const by = String(item?.by || ''); for (const [voter, dir] of Object.entries(item?.votes || {})) { if (voter === by) continue; const w = weights.get(voter) || 0; if (w) h += (Number(dir) > 0 ? 1 : Number(dir) < 0 ? -1 : 0) * w; } return Math.max(0, h); }
/** Split `raw` across rows by BigInt weight, exactly: the remainder goes to the heaviest row. Rows with weight 0 get nothing. Pure. */
export function proRata(raw, rows) {
  const r = BigInt(raw); const ws = rows.map(x => ({ owner: x.owner, weight: BigInt(x.weight) })).filter(x => x.weight > 0n); const total = ws.reduce((a, x) => a + x.weight, 0n); if (r <= 0n || total <= 0n) return [];
  const out = ws.map(x => ({ owner: x.owner, raw: r * x.weight / total })); const given = out.reduce((a, x) => a + x.raw, 0n); if (given < r) { let top = 0; for (let i = 1; i < ws.length; i++) if (ws[i].weight > ws[top].weight) top = i; out[top].raw += r - given; }
  return out.filter(x => x.raw > 0n);
}
const merge = rows => { const m = new Map(); for (const r of rows) { const cur = m.get(r.owner); if (cur) { cur.raw += r.raw; if (r.role && !cur.roles.includes(r.role)) cur.roles.push(r.role); } else m.set(r.owner, { owner: r.owner, raw: r.raw, roles: r.role ? [r.role] : [] }); } return [...m.values()].sort((a, b) => (b.raw > a.raw ? 1 : b.raw < a.raw ? -1 : 0)); };
const usdOf = (raw, dec, usd) => Number(raw) / 10 ** dec * usd;

// ------------------------------------------------------------------ the planners (pure: inputs in, recipients out)
/** 🎤 Earnings Call. `items` are the day's Campfire posts and comments carrying the cashtag. Speakers are eligible holders with at least one item;
 *  weight = holdings × (1 + heat / heatCap), so heat 10 doubles a bag. `speakersBps` of the pot goes to speakers, the rest to every eligible holder by balance.
 *  Nobody spoke: empty (the pot carries). */
export function planEarnings({ pending, eligible, items, speakersBps = FLOOR.defaults.earningsSpeakersBps, dec = 6, usd = 0 }) {
  const pot = BigInt(pending); const weights = voterWeights(eligible); const heat = heatByAuthor(items, weights); const byOwner = new Map(eligible.map(h => [h.owner, h]));
  const counts = new Map(); for (const it of items || []) counts.set(String(it.by), (counts.get(String(it.by)) || 0) + 1);
  const speakers = [...counts.keys()].filter(w => byOwner.has(w)).map(w => { const h = heat.get(w) || 0; const bag = byOwner.get(w).amount; return { owner: w, items: counts.get(w), heat: Math.round(h * 10) / 10, weight: bag * BigInt(Math.round((1 + h / FLOOR.heatCap * (FLOOR.heatMult - 1)) * 1000)) / 1000n, bag }; });
  if (!speakers.length) return { empty: true, recipients: [], speakers: [], talkers: counts.size, summary: { speakers: 0, talkers: counts.size } };
  const speakRaw = pot * BigInt(speakersBps) / 10_000n; const restRaw = pot - speakRaw;
  const rows = [...proRata(speakRaw, speakers).map(r => ({ ...r, role: 'speaker' })), ...proRata(restRaw, eligible.map(h => ({ owner: h.owner, weight: h.amount }))).map(r => ({ ...r, role: 'holder' }))];
  const recipients = merge(rows).slice(0, FLOOR.maxRecipients);
  const top = speakers.sort((a, b) => (b.weight > a.weight ? 1 : b.weight < a.weight ? -1 : 0)).slice(0, 10).map(s => ({ wallet: s.owner, items: s.items, heat: s.heat, usd: usdOf(recipients.find(r => r.owner === s.owner)?.raw || 0n, dec, usd) }));
  return { empty: false, recipients, speakers: top, talkers: counts.size, summary: { speakers: speakers.length, talkers: counts.size, speakersBps, speakersUsd: usdOf(speakRaw, dec, usd), holdersUsd: usdOf(restRaw, dec, usd), top } };
}
/** 📣 Roadshow. `refs` are the day's referrers ({ wallet, volumeUsd, newBuyers, trades }); the pot splits by volume or by new wallets, excluded wallets never earn. */
export function planRoadshow({ pending, refs, by = FLOOR.defaults.roadshowBy, excluded = new Set(), dec = 6, usd = 0 }) {
  const pot = BigInt(pending); const rows = (refs || []).filter(r => r?.wallet && !excluded.has(r.wallet)).map(r => ({ owner: String(r.wallet), weight: BigInt(Math.round(Math.max(0, Number(by === 'wallets' ? r.newBuyers : r.volumeUsd) || 0) * 1_000_000)), volumeUsd: Number(r.volumeUsd) || 0, newBuyers: Number(r.newBuyers) || 0, trades: Number(r.trades) || 0 })).filter(r => r.weight > 0n).sort((a, b) => (b.weight > a.weight ? 1 : b.weight < a.weight ? -1 : 0)).slice(0, FLOOR.maxRecipients);
  if (!rows.length) return { empty: true, recipients: [], top: [], summary: { referrers: 0, by } };
  const recipients = proRata(pot, rows).map(r => ({ ...r, roles: ['referrer'] })); const top = rows.slice(0, 10).map(r => ({ wallet: r.owner, volumeUsd: Math.round(r.volumeUsd * 100) / 100, newBuyers: r.newBuyers, trades: r.trades, usd: usdOf(recipients.find(x => x.owner === r.owner)?.raw || 0n, dec, usd) }));
  return { empty: false, recipients, top, summary: { referrers: rows.length, by, volumeUsd: Math.round(rows.reduce((a, r) => a + r.volumeUsd, 0) * 100) / 100, newBuyers: rows.reduce((a, r) => a + r.newBuyers, 0), top } };
}
/** 🎯 Price Target. `calls` are the day's calls ({ wallet, price, at }); only eligible holders' calls count; the closest `top` (1, 3, or 10 = ten percent, at least one)
 *  split the pot by holdings. Ties: the earlier call. No oracle price or no eligible call: empty. */
export function planTarget({ pending, calls, closePrice, eligible, top = FLOOR.defaults.targetTop, dec = 6, usd = 0 }) {
  const pot = BigInt(pending); const byOwner = new Map(eligible.map(h => [h.owner, h])); const px = Number(closePrice);
  const rows = (calls || []).filter(c => c?.wallet && byOwner.has(String(c.wallet)) && Number(c.price) > 0).map(c => ({ owner: String(c.wallet), price: Number(c.price), at: Number(c.at) || 0, diff: Math.abs(Number(c.price) - px), bag: byOwner.get(String(c.wallet)).amount }));
  if (!(px > 0) || !rows.length) return { empty: true, recipients: [], winners: [], callers: rows.length, summary: { closePrice: px > 0 ? px : 0, callers: rows.length, top } };
  rows.sort((a, b) => a.diff - b.diff || a.at - b.at); const n = top === 10 ? Math.max(1, Math.ceil(rows.length / 10)) : Math.min(Math.max(1, top), rows.length); const win = rows.slice(0, n);
  const recipients = proRata(pot, win.map(w => ({ owner: w.owner, weight: w.bag }))).map(r => ({ ...r, roles: ['analyst'] }));
  const winners = win.map(w => ({ wallet: w.owner, price: w.price, diffPct: Math.round(w.diff / px * 10_000) / 100, usd: usdOf(recipients.find(x => x.owner === w.owner)?.raw || 0n, dec, usd) }));
  return { empty: false, recipients, winners, callers: rows.length, summary: { closePrice: px, callers: rows.length, top, winners } };
}
/** 🪧 Billboard. `posts` are the day's Campfire POSTS carrying the cashtag. `adBps` of the pot is the placement budget (spent whatever happens); the rest pays the
 *  three most-heated posts 50/30/20, to their authors (holders or not: the heat has to come from holders). No heated post: the posters' part is empty (carries). */
export function planBillboard({ pending, posts, eligible, adBps = FLOOR.defaults.billboardAdBps, dec = 6, usd = 0 }) {
  const pot = BigInt(pending); const adRaw = pot * BigInt(adBps) / 10_000n; const restRaw = pot - adRaw; const weights = voterWeights(eligible);
  const ranked = (posts || []).map(p => ({ id: String(p.id), by: String(p.by), title: String(p.title || '').slice(0, 80), heat: heatOfItem(p, weights), at: Number(p.at) || 0 })).filter(p => p.heat > 0).sort((a, b) => b.heat - a.heat || a.at - b.at);
  const seen = new Set(); const top = []; for (const p of ranked) { if (seen.has(p.by)) continue; seen.add(p.by); top.push(p); if (top.length === 3) break; } /* one prize per author: the best post of each */
  if (!top.length) return { empty: true, adRaw, restRaw, recipients: [], top: [], summary: { adBps, adUsd: usdOf(adRaw, dec, usd), posts: (posts || []).length, heated: 0 } };
  const totalBps = FLOOR.adSplit.slice(0, top.length).reduce((a, b) => a + b, 0); const recipients = proRata(restRaw, top.map((p, i) => ({ owner: p.by, weight: BigInt(FLOOR.adSplit[i]) * 1_000_000n / BigInt(totalBps) }))).map(r => ({ ...r, roles: ['poster'] }));
  const winners = top.map((p, i) => ({ wallet: p.by, postId: p.id, title: p.title, heat: Math.round(p.heat * 10) / 10, rank: i + 1, usd: usdOf(recipients.find(x => x.owner === p.by)?.raw || 0n, dec, usd) }));
  return { empty: false, adRaw, restRaw, recipients, top: winners, summary: { adBps, adUsd: usdOf(adRaw, dec, usd), postersUsd: usdOf(restRaw, dec, usd), posts: (posts || []).length, heated: ranked.length, winners } };
}
/** The fallback after `silentCloses` closes with nobody to pay: every eligible holder by balance. Pure. */
export function planHolders({ pending, eligible }) { const recipients = proRata(BigInt(pending), eligible.map(h => ({ owner: h.owner, weight: h.amount }))).map(r => ({ ...r, roles: ['holder'] })); return { empty: !recipients.length, recipients }; }
/** One entry point for the round: the mode's planner over the gathered inputs. Pure. */
export function planFloor(mode, args) { return mode === 'earnings' ? planEarnings(args) : mode === 'roadshow' ? planRoadshow(args) : mode === 'target' ? planTarget(args) : planBillboard(args); }

// ------------------------------------------------------------------ 🎯 the calls (one per holder per close)
const callsFile = () => path.resolve(process.env.FLOOR_CALLS_FILE || path.join(path.dirname(path.resolve(process.env.SOLANA_MODES_FILE || process.env.SOLANA_LAUNCHES_FILE || '.data/solana-launches.json')), 'floor-calls.json'));
let CALLS = null, callsPath = '';
function calls() { const f = callsFile(); if (!CALLS || callsPath !== f) { CALLS = readJsonSafe(f, null) || {}; callsPath = f; } return CALLS; }
function saveCalls() { atomicWrite(callsFile(), JSON.stringify(CALLS)); }
export const isWallet = w => /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(String(w || ''));
/** Place (or change) a wallet's call for the close the moment belongs to. Throws with statusCode on a bad price. Returns the call and the close it counts for. */
export function placeCall({ pool, wallet, price, now = Math.floor(Date.now() / 1000) }) {
  if (!pool) throw Object.assign(new Error('no pool'), { statusCode: 400 }); if (!isWallet(wallet)) throw Object.assign(new Error('sign in with your wallet first'), { statusCode: 401 });
  const px = Number(price); if (!Number.isFinite(px) || px < FLOOR.callMin || px > FLOOR.callMax) throw Object.assign(new Error('the call is a price in dollars, above 0'), { statusCode: 400 });
  const close = NY.nextClose(now); const st = calls(); const day = (st[pool] ||= {})[String(close)] ||= {}; const prev = day[wallet];
  day[wallet] = { price: Math.round(px * 1e6) / 1e6, at: prev?.at || now, changedAt: prev ? now : 0, changes: (prev?.changes || 0) + (prev ? 1 : 0) };
  for (const k of Object.keys(st[pool])) if (Number(k) < close - 14 * 86400) delete st[pool][k]; /* two weeks of history is plenty */
  saveCalls(); return { close, call: day[wallet], callers: Object.keys(day).length };
}
/** The calls for one close: [{ wallet, price, at }]. */
export function callsFor(pool, close) { const day = calls()[pool]?.[String(close)] || {}; return Object.entries(day).map(([wallet, c]) => ({ wallet, price: c.price, at: c.at, changes: c.changes || 0 })); }
/** Drop a settled day's calls (after the ledger has them). */
export function dropCalls(pool, close) { const st = calls(); if (st[pool]?.[String(close)]) { delete st[pool][String(close)]; saveCalls(); } }
export function resetCallsForTests() { CALLS = null; callsPath = ''; }

// ------------------------------------------------------------------ 🎯 the oracle
/** The pre-IPO share's price from the issuer's own feed (prestocks.com), by mint. Null when the feed does not answer or does not list it; the caller falls back to Jupiter. */
export async function preStockPrice(mint, { fetchImpl = fetch } = {}) { try { const rows = await fetchPreStockMetrics({ fetchImpl }); const r = rows.find(x => x.mint === String(mint)); return r && r.usdPrice > 0 ? r.usdPrice : null; } catch { return null; } }

// ------------------------------------------------------------------ the day's standings and the ticket's view
/** The live standings of the accumulating day, from the gathered inputs, without holdings (those are read at the close). Pure. */
export function standings(mode, { items = [], posts = [], refs = [], calls: cs = [], dial = {} }) {
  if (mode === 'earnings') { const m = new Map(); for (const it of items) { const r = m.get(it.by) || { wallet: it.by, items: 0, votes: 0 }; r.items++; r.votes += Object.entries(it.votes || {}).filter(([v, d]) => v !== it.by && Number(d) > 0).length; m.set(it.by, r); } return { talkers: m.size, items: items.length, top: [...m.values()].sort((a, b) => b.votes - a.votes || b.items - a.items).slice(0, 10) }; }
  if (mode === 'roadshow') { const rows = refs.map(r => ({ wallet: r.wallet, volumeUsd: Math.round(Number(r.volumeUsd || 0) * 100) / 100, newBuyers: Number(r.newBuyers || 0), trades: Number(r.trades || 0) })).sort((a, b) => (dial.roadshowBy === 'wallets' ? b.newBuyers - a.newBuyers : b.volumeUsd - a.volumeUsd)); return { referrers: rows.length, volumeUsd: Math.round(rows.reduce((a, r) => a + r.volumeUsd, 0) * 100) / 100, newBuyers: rows.reduce((a, r) => a + r.newBuyers, 0), top: rows.slice(0, 10) }; }
  if (mode === 'target') { const rows = cs.map(c => ({ wallet: c.wallet, price: c.price, at: c.at })).sort((a, b) => a.at - b.at); const prices = rows.map(r => r.price).sort((a, b) => a - b); return { callers: rows.length, median: prices.length ? prices[Math.floor(prices.length / 2)] : 0, low: prices[0] || 0, high: prices[prices.length - 1] || 0, calls: rows.slice(-50) }; }
  const ranked = posts.map(p => ({ id: String(p.id), by: String(p.by), title: String(p.title || '').slice(0, 80), votes: Object.entries(p.votes || {}).filter(([v, d]) => v !== p.by && Number(d) > 0).length, at: Number(p.at) || 0 })).sort((a, b) => b.votes - a.votes || a.at - b.at);
  return { posts: posts.length, top: ranked.slice(0, 5) };
}
/** 🪧 The Home Billboard: every Billboard coin that bought placement in the last day, heaviest spend first. `rows` are { pool, symbol, mint, image, adUsd, at, pendingUsd }. Pure. */
export function billboardBoard(rows, now = Math.floor(Date.now() / 1000)) {
  const live = (rows || []).filter(r => r && Number(r.adUsd) > 0 && Number(r.at) > now - 86_400 * 1.5).sort((a, b) => b.adUsd - a.adUsd).slice(0, 5); const total = live.reduce((a, r) => a + r.adUsd, 0);
  return { slots: live.map(r => ({ pool: r.pool, mint: r.mint, symbol: r.symbol, image: r.image || '', adUsd: Math.round(r.adUsd * 100) / 100, weight: total > 0 ? Math.round(r.adUsd / total * 1000) / 1000 : 0, at: r.at, pendingUsd: Math.round(Number(r.pendingUsd || 0) * 100) / 100 })), total: Math.round(total * 100) / 100, nextClose: NY.nextClose(now) };
}
/** The @embercurve post for a Billboard close. Pure. */
export function billboardPost(l, { adUsd = 0, winner = null, base = String(process.env.PUBLIC_BASE_URL || 'https://embercurve.fun').replace(/\/+$/, '') } = {}) {
  const sym = String(l?.symbol || '').toUpperCase(); const q = String(l?.quoteTicker || 'a pre-IPO share');
  const line1 = `🪧 $${sym} bought the Billboard: $${Number(adUsd || 0).toFixed(2)} of today's fees became $EMBER and burned.`;
  const line2 = winner ? `Best post of the day: ${winner.title ? `"${String(winner.title).slice(0, 60)}"` : 'see the thread'}, paid in ${q}.` : `Post about $${sym} in Campfire with the cashtag: the most-heated posts are paid in ${q} at the close.`;
  return `${line1}\n${line2}\n${base}/t/${encodeURIComponent(String(l?.pool || ''))}`.slice(0, 280);
}
/** The ticket's view: the dial, the clocks, today's standings, the last close. `s` is the mode row (floor state under s.floor). Pure given the inputs. */
export function floorView(l, s, { now = Math.floor(Date.now() / 1000), items = [], posts = [], refs = [], calls: cs = [] } = {}) {
  const mode = String(l?.mode || ''); const dial = dialOf(l); const f = s?.floor || {}; const live = liveWindow(now);
  return { mode, label: FLOOR_LABELS[mode] || mode, dial, window: live, nextClose: live.to, lastClose: live.from, open: NY.nyOpen(now), today: standings(mode, { items, posts, refs, calls: cs, dial }), last: f.last || null, silent: Number(f.silent || 0), silentCloses: FLOOR.silentCloses, closes: Number(f.closes || 0), paidUsd: Number(f.paidUsd || 0), adUsd: Number(f.adUsd || 0), history: Array.isArray(f.history) ? f.history.slice(-10) : [] };
}
