// ✨ ui.323 Embers: Ember's points. A ledger of what each wallet did on Ember, read by the Seeker app (and anything else) and never a token.
//
// What counts (the rules are published by GET /api/solana/points and shown in the app):
//   launch       +500 per coin launched (3 a day at most), to the creator on record (the paying wallet of an app/PayBox launch)
//   graduate     +2,000 to the creator when a coin graduates
//   volume       1 point per $1 traded on an Ember coin, counted NET of round trips: per wallet, coin and UTC day the credited
//                volume is max(bought, sold), so buying and selling the same $1,000 earns 1,000 points, not 2,000
//   swap         0.5 point per $1 of any-token swaps made through Ember's app or plugin (claimed by signature, verified on chain)
//   first trade  +50 the first time a wallet trades on a UTC day; a streak counts consecutive days with a trade
//   daily cap    5,000 points a day from volume and swaps together (launch and graduation bonuses sit outside the cap)
//   seeker       ×1.1 on volume and swap points for a wallet that holds a Seeker Genesis Token (each token counts for one wallet)
// Seasons are ISO weeks (Monday 00:00 UTC); the leaderboard is the season's, lifetime totals are kept beside it.
//
// Where the facts come from: the trade indexer's events (every buy/sell of an Ember coin, whatever the venue), the launch and graduation
// events, and POST /points/claim for swaps (the signature is fetched and read: the claiming wallet must have signed it). Nothing here
// touches a wallet, a key or the chain's state; it only reads. Env: SOLANA_POINTS=0 turns the ledger off; SOLANA_POINTS_FILE moves it;
// SOLANA_POINTS_SEEKER_MULTIPLIER (1.1; 1 disables the check and the RPC reads it costs).
import path from 'node:path';
import { atomicWrite, readJsonSafe } from './fsutil.mjs';
import { onEvent } from './events.mjs';

export const RULES = Object.freeze({ launch: 500, launchesPerDay: 3, graduate: 2000, perUsd: 1, swapPerUsd: 0.5, dailyCap: 5000, firstTradeOfDay: 50, minUsd: 1 });
export const POINTS = { get enabled() { return String(process.env.SOLANA_POINTS ?? '1') !== '0'; }, get seekerMultiplier() { const v = Number(process.env.SOLANA_POINTS_SEEKER_MULTIPLIER); return Number.isFinite(v) && v >= 1 && v <= 2 ? v : 1.1; } };
export const SGT_GROUP = 'GT22s89nU4iWFkNXj1Bw6uYhJJWDRPpShHt4Bk8f99Te'; /* the Seeker Genesis Token's Token-2022 group (Solana Mobile) */
const TOKEN_2022 = 'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb';
const file = () => path.resolve(process.env.SOLANA_POINTS_FILE || path.join(path.dirname(path.resolve(process.env.SOLANA_LAUNCHES_FILE || '.data/solana-launches.json')), 'solana-points.json'));
const isPubkey = s => /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(String(s || ''));
const n = v => (Number.isFinite(Number(v)) ? Number(v) : 0);
const r2 = v => Math.round(v * 100) / 100;

/** The seams: the clock, the chain reads and the launch book, swapped in tests. */
export const _deps = {
  now: () => Math.floor(Date.now() / 1000),
  /** The parsed transaction for a signature, or null. */
  async tx(signature) { const D = await import('./dbc.mjs'); return D.solanaConnection().getParsedTransaction(signature, { maxSupportedTransactionVersion: 0, commitment: 'confirmed' }); },
  /** SOL in USD, for valuing a swap's SOL leg. */
  async solUsd() { const D = await import('./dbc.mjs'); const q = D.loadQuoteRegistry().quotes.find(x => x.ticker === 'SOL'); return n(q?.usd) || 0; },
  /** The creator on record of a pool (the paying wallet of an app/PayBox launch). */
  async creatorOf(pool) { const D = await import('./dbc.mjs'); return D.listLaunches().find(l => l.pool === pool || l.mint === pool)?.creatorWallet || ''; },
  /** An Ember-coin trade already indexed under this signature: { wallet, usd } or null. */
  async indexedTrade(signature) { const D = await import('./dbc.mjs'); for (const l of D.listLaunches()) { const t = D.poolTrades(l.pool).trades.find(x => x.signature === signature); if (t) { const usd = n(t.quoteAmount) * n(D.marketSnapshot?.(l.pool)?.quoteUsd); return { wallet: t.trader, usd, pool: l.pool, symbol: l.symbol }; } } return null; },
  /** The Seeker Genesis Token mints a wallet holds (Token-2022, group SGT_GROUP), [] when none or unreadable. */
  async sgtMints(wallet) {
    const D = await import('./dbc.mjs'); const { PublicKey } = await import('@solana/web3.js'); const conn = D.solanaConnection();
    const accts = await conn.getParsedTokenAccountsByOwner(new PublicKey(wallet), { programId: new PublicKey(TOKEN_2022) });
    const mints = accts.value.map(a => a.account.data?.parsed?.info).filter(i => i && String(i.tokenAmount?.amount) === '1' && n(i.tokenAmount?.decimals) === 0).map(i => String(i.mint)).slice(0, 25);
    const out = [];
    for (const m of mints) { try { const info = await conn.getParsedAccountInfo(new PublicKey(m)); const ext = info.value?.data?.parsed?.info?.extensions || []; if (ext.some(e => e?.extension === 'tokenGroupMember' && String(e?.state?.group) === SGT_GROUP)) out.push(m); } catch {} }
    return out;
  },
};

// ---------------------------------------------------------------- time
export const dayOf = at => new Date(at * 1000).toISOString().slice(0, 10);
/** The ISO week that holds `at`: { id: '2026-W44', startsAt, endsAt } with Monday 00:00 UTC bounds. */
export function seasonOf(at = _deps.now()) {
  const d = new Date(at * 1000); const day = (d.getUTCDay() + 6) % 7; /* Monday = 0 */
  const start = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - day) / 1000; const end = start + 7 * 86400;
  const thu = new Date((start + 3 * 86400) * 1000); const y = thu.getUTCFullYear(); const week = Math.floor((Date.UTC(y, thu.getUTCMonth(), thu.getUTCDate()) - Date.UTC(y, 0, 1)) / 86_400_000 / 7) + 1;
  return { id: `${y}-W${String(week).padStart(2, '0')}`, startsAt: start, endsAt: end };
}

// ---------------------------------------------------------------- the ledger
let L = null; let dirty = false; let saveTimer = null;
const blank = () => ({ v: 1, wallets: {}, claims: {}, sgt: {} });
export function ledger() { if (!L) { L = readJsonSafe(file(), null) || blank(); if (!L.wallets) L.wallets = {}; if (!L.claims) L.claims = {}; if (!L.sgt) L.sgt = {}; } return L; }
function touch() { dirty = true; if (!saveTimer) saveTimer = setTimeout(flush, 1500); }
export function flush() { if (saveTimer) { clearTimeout(saveTimer); saveTimer = null; } if (!dirty || !L) return; dirty = false; try { atomicWrite(file(), JSON.stringify(L)); } catch (e) { console.warn(`[points] save failed: ${String(e?.message || e).slice(0, 80)}`); } }
/** Tests: a fresh in-memory ledger. */
export function _reset(l = blank()) { L = l; dirty = false; return L; }

function walletRow(w) { const Lg = ledger(); let x = Lg.wallets[w]; if (!x) { x = Lg.wallets[w] = { lifetime: 0, seasons: {}, days: {}, launches: 0, graduations: 0, volumeUsd: 0, swapUsd: 0, streak: 0, lastDay: '', recent: [], seeker: null }; } return x; }
function seasonRow(x, s) { let r = x.seasons[s.id]; if (!r) { r = x.seasons[s.id] = { points: 0, launches: 0, volumeUsd: 0, swapUsd: 0, breakdown: { launches: 0, volume: 0, swaps: 0, bonuses: 0 } }; for (const k of Object.keys(x.seasons)) if (k < s.id && Object.keys(x.seasons).length > 6) delete x.seasons[k]; } return r; }
function dayRow(x, day) { let d = x.days[day]; if (!d) { d = x.days[day] = { points: 0, capped: 0, volumeUsd: 0, launches: 0, coins: {}, traded: false }; for (const k of Object.keys(x.days)) if (k < day && Object.keys(x.days).length > 10) delete x.days[k]; } return d; }
function note(x, at, kind, points, text) { x.recent.unshift({ at, kind, points: r2(points), note: text }); x.recent = x.recent.slice(0, 20); }

/** Points under the daily cap: how many of `want` fit today. */
function underCap(d, want) { const room = Math.max(0, RULES.dailyCap - d.capped); const give = Math.min(room, want); d.capped += give; return give; }
function award(x, s, at, kind, points, text, { capped = false } = {}) {
  if (!(points > 0)) return 0; const sr = seasonRow(x, s); const d = dayRow(x, dayOf(at));
  const give = capped ? underCap(d, points) : points; if (!(give > 0)) return 0;
  x.lifetime = r2(x.lifetime + give); sr.points = r2(sr.points + give); d.points = r2(d.points + give);
  const bucket = kind === 'launch' || kind === 'graduate' ? 'launches' : kind === 'swap' ? 'swaps' : kind === 'volume' ? 'volume' : 'bonuses'; sr.breakdown[bucket] = r2(sr.breakdown[bucket] + give);
  note(x, at, kind, give, text); touch(); return give;
}
function multiplierOf(x) { return x.seeker?.holder ? POINTS.seekerMultiplier : 1; }

/** A trade on an Ember coin: `side` buy|sell, `usd` its size. Net of round trips per coin and day; first trade of the day pays its bonus; streaks move. */
export function creditTrade({ wallet, pool, symbol = '', side, usd, at = _deps.now() }) {
  if (!POINTS.enabled || !isPubkey(wallet) || !(n(usd) >= RULES.minUsd)) return 0;
  const x = walletRow(wallet); const s = seasonOf(at); const day = dayOf(at); const d = dayRow(x, day); const sr = seasonRow(x, s);
  const c = d.coins[pool] || (d.coins[pool] = { buy: 0, sell: 0, credited: 0 }); c[side === 'sell' ? 'sell' : 'buy'] = r2(c[side === 'sell' ? 'sell' : 'buy'] + n(usd));
  const net = Math.max(c.buy, c.sell); const fresh = Math.max(0, net - c.credited); c.credited = net;
  x.volumeUsd = r2(x.volumeUsd + n(usd)); sr.volumeUsd = r2(sr.volumeUsd + n(usd)); d.volumeUsd = r2(d.volumeUsd + n(usd));
  let got = 0;
  if (!d.traded) { d.traded = true; got += award(x, s, at, 'bonus', RULES.firstTradeOfDay, 'first trade of the day'); const prev = x.lastDay; const yesterday = dayOf(at - 86400); x.streak = prev === yesterday ? x.streak + 1 : prev === day ? x.streak : 1; x.lastDay = day; }
  if (fresh > 0) got += award(x, s, at, 'volume', fresh * RULES.perUsd * multiplierOf(x), `${side === 'sell' ? 'sold' : 'bought'} $${Math.round(usd)} of ${symbol || 'a coin'}`, { capped: true });
  touch(); return r2(got);
}
/** A launch by `wallet` (the creator on record). Three a day pay; the rest are recorded without points. */
export function creditLaunch({ wallet, symbol = '', at = _deps.now() }) {
  if (!POINTS.enabled || !isPubkey(wallet)) return 0; const x = walletRow(wallet); const s = seasonOf(at); const d = dayRow(x, dayOf(at)); const sr = seasonRow(x, s);
  x.launches++; sr.launches++; d.launches++; touch();
  if (d.launches > RULES.launchesPerDay) { note(x, at, 'launch', 0, `launched ${symbol} (daily launch bonuses used)`); return 0; }
  return award(x, s, at, 'launch', RULES.launch, `launched ${symbol}`);
}
export function creditGraduation({ wallet, symbol = '', at = _deps.now() }) {
  if (!POINTS.enabled || !isPubkey(wallet)) return 0; const x = walletRow(wallet); x.graduations++; return award(x, seasonOf(at), at, 'graduate', RULES.graduate, `${symbol} graduated`);
}
/** A swap of any token through Ember (already verified): `usd` the size. */
export function creditSwap({ wallet, usd, at = _deps.now(), text = '' }) {
  if (!POINTS.enabled || !isPubkey(wallet) || !(n(usd) >= RULES.minUsd)) return 0; const x = walletRow(wallet); const s = seasonOf(at); const sr = seasonRow(x, s); const d = dayRow(x, dayOf(at));
  x.swapUsd = r2(x.swapUsd + n(usd)); sr.swapUsd = r2(sr.swapUsd + n(usd)); let got = 0;
  if (!d.traded) { d.traded = true; got += award(x, s, at, 'bonus', RULES.firstTradeOfDay, 'first trade of the day'); const prev = x.lastDay; x.streak = prev === dayOf(at - 86400) ? x.streak + 1 : prev === dayOf(at) ? x.streak : 1; x.lastDay = dayOf(at); }
  got += award(x, s, at, 'swap', n(usd) * RULES.swapPerUsd * multiplierOf(x), text || `swapped $${Math.round(usd)}`, { capped: true }); return r2(got);
}

// ---------------------------------------------------------------- reads
export function rankOf(wallet, s = seasonOf()) { const rows = Object.entries(ledger().wallets).map(([w, x]) => [w, n(x.seasons?.[s.id]?.points)]).filter(([, p]) => p > 0).sort((a, b) => b[1] - a[1]); const i = rows.findIndex(([w]) => w === wallet); return i < 0 ? null : i + 1; }
export function view(wallet, { now = _deps.now() } = {}) {
  const s = seasonOf(now); const x = ledger().wallets[wallet] || null; const sr = x?.seasons?.[s.id] || { points: 0, launches: 0, volumeUsd: 0, swapUsd: 0, breakdown: { launches: 0, volume: 0, swaps: 0, bonuses: 0 } }; const d = x?.days?.[dayOf(now)] || { points: 0, volumeUsd: 0, capped: 0 };
  const streak = x && (x.lastDay === dayOf(now) || x.lastDay === dayOf(now - 86400)) ? x.streak : 0;
  return { wallet, points: r2(sr.points), lifetime: r2(x?.lifetime || 0), rank: x ? rankOf(wallet, s) : null, season: s, today: { volumeUsd: r2(d.volumeUsd), points: r2(d.points), cap: RULES.dailyCap, capLeft: Math.max(0, RULES.dailyCap - n(d.capped)) }, breakdown: sr.breakdown, launches: x?.launches || 0, streak, recent: (x?.recent || []).slice(0, 12), rules: { ...RULES }, seeker: x?.seeker ? { holder: Boolean(x.seeker.holder), multiplier: x.seeker.holder ? POINTS.seekerMultiplier : 1 } : { holder: false, multiplier: 1 }, note: 'Embers are points on Ember, not a token, and carry no promise of one. Volume is counted net of round trips; the daily cap covers volume and swaps.' };
}
export function leaderboard({ limit = 50, now = _deps.now() } = {}) {
  const s = seasonOf(now); const cap = Math.max(1, Math.min(200, Math.round(n(limit) || 50)));
  const rows = Object.entries(ledger().wallets).map(([wallet, x]) => { const sr = x.seasons?.[s.id]; return sr && sr.points > 0 ? { wallet, points: r2(sr.points), launches: sr.launches || 0, volumeUsd: r2(sr.volumeUsd + (sr.swapUsd || 0)) } : null; }).filter(Boolean).sort((a, b) => b.points - a.points).slice(0, cap);
  return { season: s, rows, total: Object.keys(ledger().wallets).length };
}

// ---------------------------------------------------------------- claims (a signature from the app or the plugin)
/** `kind` trade: an Ember-coin trade (credited by the indexer; this answers whether it is in yet). `kind` swap: an any-token swap, read from the chain and credited once. */
export async function claim({ wallet, signature, kind = 'trade' }) {
  if (!POINTS.enabled) return { ok: false, points: 0, note: 'points are off on this server' };
  if (!isPubkey(wallet)) throw new Error('wallet: a Solana address'); if (!/^[1-9A-HJ-NP-Za-km-z]{64,90}$/.test(String(signature || ''))) throw new Error('signature: a transaction signature');
  const Lg = ledger(); if (Lg.claims[signature]) return { ok: true, points: 0, note: 'already counted' };
  if (kind === 'trade') { const t = await _deps.indexedTrade(signature).catch(() => null); if (!t) return { ok: true, points: 0, note: 'counted when the indexer sees it (a minute at most)' }; if (t.wallet !== wallet) return { ok: false, points: 0, note: 'that trade was made by another wallet' }; Lg.claims[signature] = _deps.now(); touch(); return { ok: true, points: 0, note: 'counted by the indexer' }; }
  if (kind !== 'swap') throw new Error('kind: trade or swap');
  const tx = await _deps.tx(signature); if (!tx) return { ok: false, points: 0, note: 'not found on chain yet; try again in a few seconds' }; if (tx.meta?.err) return { ok: false, points: 0, note: 'that transaction failed' };
  const keys = tx.transaction.message.accountKeys || []; const signer = keys.find(k => k.signer)?.pubkey?.toBase58?.() || String(keys.find(k => k.signer)?.pubkey || ''); if (signer !== wallet) return { ok: false, points: 0, note: 'the claiming wallet did not sign that transaction' };
  const usd = await swapUsdOf(tx, wallet); if (!(usd >= RULES.minUsd)) return { ok: false, points: 0, note: 'no SOL or USDC leg to value (token-to-token swaps count by their SOL or USDC side)' };
  const at = n(tx.blockTime) || _deps.now(); if (_deps.now() - at > 7 * 86400) return { ok: false, points: 0, note: 'older than a week' };
  Lg.claims[signature] = _deps.now(); const points = creditSwap({ wallet, usd, at, text: `swapped $${Math.round(usd)}` }); touch();
  return { ok: true, points, note: points > 0 ? `+${points} embers for a $${Math.round(usd)} swap` : 'counted (daily cap reached)' };
}
const USDC = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v'; const WSOL = 'So11111111111111111111111111111111111111112';
/** The size of a swap for `wallet`: the larger of its SOL and USDC legs (balance deltas, fee excluded), in USD. */
export async function swapUsdOf(tx, wallet) {
  const keys = (tx.transaction.message.accountKeys || []).map(k => k.pubkey?.toBase58?.() || String(k.pubkey || k)); const i = keys.indexOf(wallet); const m = tx.meta || {};
  let sol = 0; if (i >= 0 && m.preBalances && m.postBalances) sol = Math.abs((n(m.postBalances[i]) - n(m.preBalances[i]) + (i === 0 ? n(m.fee) : 0)) / 1e9);
  const bal = (list, mint) => (list || []).filter(b => b.owner === wallet && b.mint === mint).reduce((a, b) => a + n(b.uiTokenAmount?.uiAmount), 0);
  const usdc = Math.abs(bal(m.postTokenBalances, USDC) - bal(m.preTokenBalances, USDC)); const wsol = Math.abs(bal(m.postTokenBalances, WSOL) - bal(m.preTokenBalances, WSOL));
  const solUsd = sol || wsol ? await _deps.solUsd() : 0;
  return r2(Math.max(usdc, Math.max(sol, wsol) * solUsd));
}

// ---------------------------------------------------------------- the Seeker Genesis Token
/** Marks a wallet as a Seeker holder when it holds a Genesis Token no other wallet has used; cached a day. */
export async function checkSeeker(wallet, { now = _deps.now() } = {}) {
  if (!POINTS.enabled || POINTS.seekerMultiplier <= 1 || !isPubkey(wallet)) return null;
  const x = walletRow(wallet); if (x.seeker && now - n(x.seeker.at) < 86400) return x.seeker;
  let mints = []; try { mints = await _deps.sgtMints(wallet); } catch { return x.seeker; }
  const Lg = ledger(); const mine = mints.find(m => !Lg.sgt[m] || Lg.sgt[m] === wallet) || '';
  if (mine) Lg.sgt[mine] = wallet; x.seeker = { holder: Boolean(mine), mint: mine, at: now }; touch(); return x.seeker;
}

// ---------------------------------------------------------------- wiring: the indexer's events feed the ledger
let wired = false;
export function wire() {
  if (wired || !POINTS.enabled) return; wired = true;
  onEvent(ev => { try {
    if ((ev.kind === 'buy' || ev.kind === 'sell') && ev.wallet && ev.usd >= RULES.minUsd) creditTrade({ wallet: ev.wallet, pool: ev.pool, symbol: ev.symbol, side: ev.kind, usd: ev.usd, at: ev.at });
    else if (ev.kind === 'launch' && ev.wallet) creditLaunch({ wallet: ev.wallet, symbol: ev.symbol, at: ev.at });
    else if (ev.kind === 'graduate') _deps.creatorOf(ev.pool).then(w => { if (w) creditGraduation({ wallet: w, symbol: ev.symbol, at: ev.at }); }).catch(() => {});
  } catch (e) { console.warn(`[points] ${String(e?.message || e).slice(0, 80)}`); } });
  process.on('beforeExit', flush);
}

// ---------------------------------------------------------------- the demo: the same shapes from the wallet's letters
export function demoView(wallet, { now = _deps.now() } = {}) {
  const h = [...String(wallet)].reduce((a, c) => (a * 31 + c.charCodeAt(0)) >>> 0, 7); const s = seasonOf(now); const pts = 1200 + (h % 9000); const today = 180 + (h % 1400);
  return { wallet, points: pts, lifetime: pts * 3 + 410, rank: 12 + (h % 300), season: s, today: { volumeUsd: today * 1.6, points: today, cap: RULES.dailyCap, capLeft: RULES.dailyCap - today }, breakdown: { launches: 500 * (1 + (h % 2)), volume: Math.round(pts * 0.6), swaps: Math.round(pts * 0.2), bonuses: 150 }, launches: 1 + (h % 2), streak: 1 + (h % 6), recent: [{ at: now - 1800, kind: 'volume', points: 240, note: 'bought $240 of EMBERCAT' }, { at: now - 7200, kind: 'bonus', points: 50, note: 'first trade of the day' }, { at: now - 86400, kind: 'swap', points: 60, note: 'swapped $120' }, { at: now - 172800, kind: 'launch', points: 500, note: 'launched DEMO' }], rules: { ...RULES }, seeker: { holder: h % 3 === 0, multiplier: h % 3 === 0 ? POINTS.seekerMultiplier : 1 }, note: 'demo figures', demo: true };
}
export function demoLeaderboard({ limit = 50, now = _deps.now() } = {}) {
  const names = ['46j3F1npJhcKmmHiaFRUNQg246ubsshqqyvtPUTDj3HL', '7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU', 'DemoWa11et00000000000000000000000000000003', 'DemoWa11et00000000000000000000000000000004', 'DemoWa11et00000000000000000000000000000005', 'DemoWa11et00000000000000000000000000000006', 'DemoWa11et00000000000000000000000000000007', 'DemoWa11et00000000000000000000000000000008'];
  const rows = names.map((wallet, i) => ({ wallet, points: 9800 - i * 1130, launches: 3 - (i % 3), volumeUsd: 14000 - i * 1500 })).slice(0, Math.max(1, Math.min(200, n(limit) || 50)));
  return { season: seasonOf(now), rows, total: rows.length, demo: true };
}
