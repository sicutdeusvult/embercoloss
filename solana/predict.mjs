// 🔮 Predict - fees that bet on the world (ui.103). The prediction-market module, built like Conviction, on Jupiter Prediction Markets.
//
// Every hour the module's share of the fees is split in two: HALF pays the holders straight away (a normal holder round on the coin's
// side pot, `<pool>#holders`), HALF is the hour's STAKE. During the first 45 minutes of the hour the holders vote, with a signed message
// (no gas, weight = balance), on which Jupiter prediction market the stake goes to and which side (YES or NO). When the vote closes the
// keeper swaps the stake to USDC, moves it to the coin's own prediction wallet and buys the winning pick's contracts. Nobody voted?
// The stake waits for the next hour. Then the keeper looks after the position every tick:
//   stop-loss    the position is worth 50% of what it cost      → sold, whatever comes back is the prize
//   take-profit  the position is worth 180% of what it cost      → sold
//   settlement   the market resolves: our side won → every contract pays $1, claimed · lost → nothing comes back
// Every prize (a sale or a claim) is swapped back to the pair token and joins the coin's holder pot: 100% of it goes to the holders
// with the next holder round. Nothing to the creator, nothing to the platform, nothing burned.
//
// VENUE. Jupiter Prediction (api.jup.ag/prediction/v1, an API key from developers.jup.ag/portal; EMBER_PREDICT_API_KEY, or the swap key
// JUPITER_API_KEY). Orders are $5 minimum, contracts pay $1 when right, prices are probabilities. Jupiter fills an order off-chain a few
// seconds after the order transaction lands; the adapter polls the order and only books what filled. `paper` (the default until
// EMBER_PREDICT_LIVE=1) simulates fills at Jupiter's live prices and marks the position with them: the whole product runs on real markets
// and real odds while the live path is verified on mainnet with the platform key. The stake stays parked in the platform wallet meanwhile.
//
// ONE WALLET PER COIN. A Jupiter position is one account per (owner, market, side), so two coins on the same pick would share one. Each
// coin trades from its own keypair, DERIVED (HMAC-SHA512) from the master secret and the pool address: nothing new is stored, the key is
// recoverable from EMBER_PREDICT_SEED (or EMBER_PERP_JUP_SEED, or the platform key). Never rotate that secret while a position is open.
import fs from 'node:fs';
import path from 'node:path';
import { createHmac, randomBytes } from 'node:crypto';
import nacl from 'tweetnacl';
import bs58 from 'bs58';
import { PublicKey, Keypair, Transaction, SystemProgram, VersionedTransaction, LAMPORTS_PER_SOL } from '@solana/web3.js';
import { getAssociatedTokenAddressSync, createAssociatedTokenAccountIdempotentInstruction, createTransferCheckedInstruction, getAccount, TOKEN_PROGRAM_ID, TOKEN_2022_PROGRAM_ID } from '@solana/spl-token';
import { readJsonSafe, atomicWrite } from './fsutil.mjs';

const USDC = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
export const JUPUSD = String(process.env.EMBER_PREDICT_JUPUSD_MINT || 'JuprjznTrTSp2UFa3ZBUFgwdAmtZCq4MQCwysN55USD'); /* Jupiter Prediction settles and refunds in JupUSD (ui.112) */
const STABLES = [USDC, JUPUSD];
const env = (k, d) => (process.env[k] === undefined || process.env[k] === '' ? d : process.env[k]);
const clampN = (v, lo, hi, d) => { const n = Number(v); return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : d; };
export const CATEGORIES = ['all', 'crypto', 'sports', 'politics', 'esports', 'culture', 'economics', 'tech'];
/* 🔮 ui.236: per-coin appetite, oracle and streak fire. 'standard' keeps the envs, so every coin from before behaves exactly as it did. */
export const PREDICT_STAKE = { timid: { bpsX: 0.6, maxX: 0.5 }, degen: { bpsX: 1.4, maxX: 3 } };
export const stakePresetFor = l => (['timid', 'standard', 'degen'].includes(String(l?.predictStake)) ? String(l.predictStake) : 'standard');
export const stakeBpsFor = l => { const px = PREDICT_STAKE[stakePresetFor(l)]; return clampN(Math.round(PREDICT.stakeBps * (px?.bpsX || 1)), 1000, 9000, PREDICT.stakeBps); };
export const maxStakeUsdFor = l => PREDICT.maxStakeUsd * (PREDICT_STAKE[stakePresetFor(l)]?.maxX || 1);
export const ORACLE_MODES = ['balance', 'sqrt', 'top50'];
export const oracleModeFor = l => (ORACLE_MODES.includes(String(l?.predictOracle)) ? String(l.predictOracle) : 'balance');
/** The coin's oracle shapes the vote weights: balance (one token one voice), sqrt (whales tamed), top50 (a council of the fifty largest). Pure. */
export function oracleWeights(l, weights) {
  const mode = oracleModeFor(l); if (mode === 'balance' || !weights) return weights;
  const entries = Object.entries(weights);
  if (mode === 'sqrt') return Object.fromEntries(entries.map(([w, b]) => [w, Math.sqrt(Math.max(0, Number(b) || 0))]));
  const top = new Set(entries.sort((a, b) => Number(b[1]) - Number(a[1])).slice(0, 50).map(([w]) => w));
  return Object.fromEntries(entries.map(([w, b]) => [w, top.has(w) ? Number(b) || 0 : 0]));
}
/** Streak fire: consecutive wins raise the stake ceiling (+25% per win, capped at 2x); any loss puts the fire out. Pure. */
export const streakMult = (streak, on) => (on ? Math.min(2, 1 + 0.25 * Math.max(0, Number(streak) || 0)) : 1);
export const PREDICT = {
  get apiKey() { return String(env('EMBER_PREDICT_API_KEY', '') || env('JUPITER_API_KEY', '')).trim(); },
  get enabled() { return env('EMBER_PREDICT_ENABLED', '') === '1' || (env('EMBER_PREDICT_ENABLED', '') !== '0' && Boolean(this.apiKey)); }, /* open for launches once Jupiter can be read */
  get live() { return env('EMBER_PREDICT_LIVE', '') === '1'; },
  get apiBase() { return String(env('EMBER_PREDICT_API', 'https://api.jup.ag/prediction/v1')).replace(/\/$/, ''); },
  get stakeBps() { return clampN(env('EMBER_PREDICT_STAKE_BPS', 5000), 1000, 9000, 5000); },       /* half the module side is the stake, half pays holders at once */
  get roundMin() { return clampN(env('EMBER_PREDICT_ROUND_MINUTES', 60), 15, 1440, 60); },
  get voteMin() { return clampN(env('EMBER_PREDICT_VOTE_MINUTES', 45), 5, 1435, 45); },
  get minStakeUsd() { return clampN(env('EMBER_PREDICT_MIN_STAKE_USD', 5), 5, 1_000_000, 5); },        /* Jupiter's minimum order */
  get maxStakeUsd() { return clampN(env('EMBER_PREDICT_MAX_STAKE_USD', 500), 5, 1_000_000, 500); },   /* the rest of a bigger stake waits for the next hour */
  get slPct() { return clampN(env('EMBER_PREDICT_SL_PCT', 50), 0, 99, 50); },                          /* sold when worth (100 - sl)% of its cost; 0 = never */
  get tpPct() { return clampN(env('EMBER_PREDICT_TP_PCT', 80), 0, 100_000, 80); },                     /* sold when worth (100 + tp)% of its cost; 0 = hold to settlement */
  get minCloseMin() { return clampN(env('EMBER_PREDICT_MIN_CLOSE_MINUTES', 10), 1, 100_000, 10); },     /* a market must stay open this long after the stake is placed */
  get maxCloseDays() { return clampN(env('EMBER_PREDICT_MAX_CLOSE_DAYS', 7), 1, 365, 7); },             /* and resolve within this long, so the prize comes back */
  get waitMs() { return clampN(env('EMBER_PREDICT_WAIT_MS', 60_000), 5000, 600_000, 60_000); },
  get gasSol() { return clampN(env('EMBER_PREDICT_GAS_SOL', 0.03), 0.002, 1, 0.03); },              /* what the platform sends the coin wallet for fees and rent (an order opens an order account and a position account) */
  get minGasSol() { return clampN(env('EMBER_PREDICT_MIN_GAS_SOL', 0.015), 0.001, 1, 0.015); },     /* topped up when the wallet falls under this */
  get slippageBps() { return clampN(env('EMBER_PREDICT_SELL_SLIPPAGE_BPS', 2500), 100, 5000, 2500); },
  get minGapMs() { return clampN(env('EMBER_PREDICT_MIN_GAP_MS', 1100), 0, 60_000, 1100); },              /* one Jupiter call at a time, this far apart: the free API plan allows about one a second across every Jupiter API the key is used for */
  get marketCacheS() { return clampN(env('EMBER_PREDICT_MARKET_CACHE_S', 20), 0, 600, 20); },            /* one market read serves every position and vote that asks within this window */
  depositMint: USDC,
};
const file = () => path.resolve(env('EMBER_PREDICT_FILE', '') || path.join(path.dirname(path.resolve(env('SOLANA_LAUNCHES_FILE', '.data/solana-launches.json'))), 'solana-predict.json'));
let state = null, stateMtime = 0;
const empty = () => ({ coins: {}, nonces: {}, candidates: { at: 0, list: [], error: '' } });
const load = () => { let mt = 0; try { mt = fs.statSync(file()).mtimeMs; } catch {} if (!state || (mt && mt !== stateMtime)) { state = readJsonSafe(file(), null) || empty(); state.coins ||= {}; state.nonces ||= {}; state.candidates ||= { at: 0, list: [], error: '' }; stateMtime = mt; } return state; };
const save = () => { try { fs.mkdirSync(path.dirname(file()), { recursive: true }); atomicWrite(file(), JSON.stringify(state)); try { stateMtime = fs.statSync(file()).mtimeMs; } catch {} } catch {} };
export const _resetForTest = () => { state = empty(); try { stateMtime = fs.statSync(file()).mtimeMs; } catch { stateMtime = 0; } };
const now = () => Math.floor(Date.now() / 1000);
const num = v => (Number.isFinite(Number(v)) ? Number(v) : 0);
const round2 = v => Math.round(num(v) * 100) / 100;

// ---------------------------------------------------------------- the clock (pure)
/** Where the hour stands: the vote is open from the top of the hour for voteMin minutes, then the keeper places the stake. Pure. */
export function roundClock(t = now(), { roundMin = PREDICT.roundMin, voteMin = PREDICT.voteMin } = {}) {
  const len = roundMin * 60; const slot = Math.floor(t / len); const opensAt = slot * len; const closesAt = opensAt + Math.min(voteMin * 60, len - 60); const nextAt = opensAt + len;
  return { slot, opensAt, closesAt, nextAt, phase: t < closesAt ? 'voting' : 'placing', voteLeftS: Math.max(0, closesAt - t), nextInS: Math.max(0, nextAt - t) };
}

// ---------------------------------------------------------------- markets (Jupiter data, normalized)
const toUnix = v => { if (v == null || v === '') return 0; const n = Number(v); if (Number.isFinite(n)) return n > 1e12 ? Math.floor(n / 1000) : Math.floor(n); const p = Date.parse(String(v)); return p > 0 ? Math.floor(p / 1000) : 0; };
const price = v => { const n = num(v); return n > 1.5 ? n / 1e6 : n; }; /* micro-USD on the wire (650000 = $0.65); tolerate a decimal too */
/** One market as the vote sees it. Tolerant of the beta's field names (pricing nested or flat, ids under a few names). Pure. */
export function normalizeMarket(m, e = {}) {
  if (!m) return null; const p = m.pricing || m; const md = e?.metadata || {}; const marketId = String(m.marketId || m.id || m.pubkey || m.marketPda || ''); if (!marketId) return null;
  const eventTitle = String(md.title || e.title || m.eventTitle || ''); const team = String(m.team || ''); const line = m.sportsLine == null ? '' : String(m.sportsLine); const title = String(m.title || m.question || m.metadata?.title || (team ? `${team}${line ? ` ${line}` : ''}` : '') || eventTitle || marketId);
  const tags = [...(Array.isArray(e?.tags) ? e.tags : []), e?.subcategory || ''].map(x => String(x || '').toLowerCase()).filter(Boolean);
  return { marketId, eventId: String(m.eventId || e.eventId || md.eventId || e.id || ''), title, eventTitle, category: String(e.category || m.category || '').toLowerCase(), tags, image: String(m.imageUrl || m.image || md.imageUrl || e.imageUrl || e.image || ''), provider: String(m.provider || e.provider || ''),
    status: String(m.status || (m.tradable === false ? 'closed' : 'open')).toLowerCase(), tradable: m.tradable !== false, lifecycle: String(m.lifecycleStatus || ''), result: m.result == null ? null : String(m.result).toLowerCase(), closeTime: toUnix(m.closeTime ?? m.closeAt ?? e.closeTime ?? md.closeTime), resolveAt: toUnix(m.resolveAt), yes: price(p.buyYesPriceUsd), no: price(p.buyNoPriceUsd), sellYes: price(p.sellYesPriceUsd), sellNo: price(p.sellNoPriceUsd), volume: num(p.volume) > 1e7 ? num(p.volume) / 1e6 : num(p.volume), outcomes: Array.isArray(m.outcomes) && m.outcomes.length >= 2 ? m.outcomes.slice(0, 2).map(String) : ['Yes', 'No'], team, sportsType: String(m.sportsMarketType || '') };
}
/** What a side is called on this market: "Yes" / "No", or "Up" / "Down", or the team. Pure. */
export const sideName = (m, side) => { const o = Array.isArray(m?.outcomes) ? m.outcomes : []; const i = side === 'yes' ? 0 : 1; const v = String(o[i] || '').trim(); return v && !/^(yes|no)$/i.test(v) ? v : side.toUpperCase(); };
/** Can the stake go on this market? It must be open, still open for minCloseMin after the placement, and resolve within maxCloseDays. Pure. */
export function marketOk(m, placeAt = now()) { if (!m) return 'unknown market'; if (m.status !== 'open') return `market is ${m.status}`; if (m.tradable === false) return 'market is not tradable on Jupiter right now'; if (m.result) return 'market already resolved'; if (!(m.closeTime > 0)) return 'market has no close time'; if (m.closeTime < placeAt + PREDICT.minCloseMin * 60) return `market closes too soon (${new Date(m.closeTime * 1000).toISOString()})`; if (m.closeTime > placeAt + PREDICT.maxCloseDays * 86400) return `market closes more than ${PREDICT.maxCloseDays} days out`; if (!(m.yes > 0 && m.no > 0)) return 'no price on this market yet'; if (Math.max(m.yes, m.no) >= 0.995) return 'market is all but decided (a side at 100¢)'; if (Math.min(m.yes, m.no) >= 0.9) return 'no side worth buying (both above 90¢)'; return ''; }
/** The most a side may cost: above this a right pick returns almost nothing. */
export const SIDE_MAX_PRICE = 0.97;
export const sideOk = (m, side) => { const px = side === 'yes' ? m?.yes : m?.no; if (!(px > 0)) return 'no price'; if (px >= SIDE_MAX_PRICE) return `${side.toUpperCase()} costs ${Math.round(px * 100)}¢: at most ${Math.max(0, Math.round((1 / px - 1) * 100))}% if right`; return ''; };
/** The events list flattened to markets, filtered for the vote and sorted so the ones that resolve soonest come first. Pure. */
export const inCategory = (m, category) => !category || category === 'all' || !m.category || m.category === category || (m.tags || []).includes(category);
export function candidatesFrom(events, { placeAt = now(), category = 'all', limit = 60, dropped = null } = {}) {
  const out = []; const seen = new Set();
  for (const e of Array.isArray(events) ? events : []) { const ms = Array.isArray(e?.markets) ? e.markets : []; if (!ms.length && dropped) dropped.noMarkets = (dropped.noMarkets || 0) + 1; for (const m of ms) { const n = normalizeMarket(m, e); if (!n || seen.has(n.marketId)) continue; if (!inCategory(n, category)) continue; const why = marketOk(n, placeAt); if (why) { if (dropped) { const k = why.replace(/\(.*$/, '').trim(); dropped[k] = (dropped[k] || 0) + 1; } continue; } seen.add(n.marketId); out.push(n); } }
  const dull = m => (Math.max(m.yes, m.no) >= 0.9 ? 1 : 0); out.sort((a, b) => dull(a) - dull(b) || a.closeTime - b.closeTime || b.volume - a.volume); return out.slice(0, limit);
}

// ---------------------------------------------------------------- Jupiter Prediction client
/** One lane to Jupiter for the whole process: calls go out one at a time, `minGapMs` apart, a visitor's call (a vote, a search) ahead of the keeper's; a 429 pauses the lane for what Retry-After says (else 2 s, 4 s, 8 s) and is retried up to three times before it is an error. */
const lane = { busy: false, lastAt: 0, cooldownUntil: 0, hi: [], lo: [], stats: { calls: 0, throttled: 0, waitedMs: 0 } };
const laneSleep = ms => new Promise(r => setTimeout(r, ms));
function laneRun() { if (lane.busy) return; const job = lane.hi.shift() || lane.lo.shift(); if (!job) return; lane.busy = true; (async () => { const t0 = Date.now(); const wait = Math.max(lane.cooldownUntil - Date.now(), lane.lastAt + PREDICT.minGapMs - Date.now(), 0); if (wait > 0) { lane.stats.waitedMs += wait; await laneSleep(wait); } lane.lastAt = Date.now(); try { job.resolve(await job.fn()); } catch (e) { job.reject(e); } finally { void t0; lane.busy = false; laneRun(); } })(); }
export const laneStats = () => ({ ...lane.stats, queued: lane.hi.length + lane.lo.length, cooldownS: Math.max(0, Math.ceil((lane.cooldownUntil - Date.now()) / 1000)) });
const scheduled = (fn, priority) => new Promise((resolve, reject) => { (priority ? lane.hi : lane.lo).push({ fn, resolve, reject }); laneRun(); });
const retryAfterMs = (r, attempt) => { const h = Number(r?.headers?.get?.('retry-after') || 0); return h > 0 && h < 600 ? h * 1000 : Math.min(8000, 2000 * 2 ** attempt); };
const marketCache = new Map(); /* marketId → { at, value } */
export function jupClient({ fetchImpl = globalThis.fetch, apiKey = PREDICT.apiKey, base = PREDICT.apiBase, priority = false } = {}) {
  const once = async (p, { method = 'GET', body, query } = {}) => {
    const url = `${base}${p}${query ? `?${new URLSearchParams(Object.fromEntries(Object.entries(query).filter(([, v]) => v !== undefined && v !== '').map(([k, v]) => [k, String(v)])))}` : ''}`;
    for (let attempt = 0; ; attempt++) {
      lane.stats.calls++; const r = await fetchImpl(url, { method, headers: { accept: 'application/json', 'x-api-key': apiKey, ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(20_000) });
      const text = await r.text(); let j = null; try { j = text ? JSON.parse(text) : null; } catch {}
      if (r.status === 429 && attempt < 3) { const ms = retryAfterMs(r, attempt); lane.stats.throttled++; lane.cooldownUntil = Math.max(lane.cooldownUntil, Date.now() + ms); await laneSleep(ms); continue; } /* the gateway said too many: everyone waits, then this call goes again */
      if (!r.ok) throw Object.assign(new Error(`Jupiter Prediction ${r.status}: ${String(j?.error || j?.message || text || '').slice(0, 160)}`), { status: r.status }); return j;
    }
  };
  const call = (p, o) => { if (!apiKey) return Promise.reject(new Error('EMBER_PREDICT_API_KEY is not set (a Jupiter API key from developers.jup.ag/portal)')); return scheduled(() => once(p, o), priority); };
  const market = async id => { const ttl = PREDICT.marketCacheS * 1000; const c = marketCache.get(id); if (c && Date.now() - c.at < ttl) return c.value; const value = await call(`/markets/${encodeURIComponent(id)}`); if (ttl > 0) { marketCache.set(id, { at: Date.now(), value }); if (marketCache.size > 500) marketCache.delete(marketCache.keys().next().value); } return value; };
  return {
    events: (q = {}) => call('/events', { query: { includeMarkets: 'true', ...q } }),
    search: (query, limit = 10) => call('/events/search', { query: { query, limit } }),
    event: id => call(`/events/${encodeURIComponent(id)}`),
    market,
    tradingStatus: () => call('/trading-status'),
    createOrder: body => call('/orders', { method: 'POST', body }),
    orderStatus: pk => call(`/orders/status/${encodeURIComponent(pk)}`),
    positions: owner => call('/positions', { query: { ownerPubkey: owner, start: 0, end: 100 } }),
    orders: owner => call('/orders', { query: { ownerPubkey: owner, start: 0, end: 50 } }),
    position: pk => call(`/positions/${encodeURIComponent(pk)}`),
    closePosition: (pk, owner) => call(`/positions/${encodeURIComponent(pk)}`, { method: 'DELETE', body: { ownerPubkey: owner, minSellPriceSlippageBps: PREDICT.slippageBps } }),
    claim: (pk, owner) => call(`/positions/${encodeURIComponent(pk)}/claim`, { method: 'POST', body: { ownerPubkey: owner } }),
  };
}
const asList = j => (Array.isArray(j) ? j : Array.isArray(j?.data) ? j.data : Array.isArray(j?.data?.events) ? j.data.events : Array.isArray(j?.events) ? j.events : Array.isArray(j?.items) ? j.items : []);
/** Events the list endpoint returned without their markets are read one by one (GET /events/{id}), a few at a time. */
export async function withMarkets(client, events, { max = 12 } = {}) { const out = []; let reads = 0; for (const e of events) { if (Array.isArray(e?.markets) && e.markets.length) { out.push(e); continue; } const id = e?.eventId || e?.metadata?.eventId || e?.id; if (!id || reads >= max) { out.push(e); continue; } reads++; try { const j = await client.event(id); const full = j?.data || j; out.push(full && (Array.isArray(full.markets) ? full : { ...e, ...full })); } catch { out.push(e); } } return out; }
/** The shared candidate list: live markets across every category, read from Jupiter at most every 10 minutes (every coin's vote shows a filtered view of it). */
export async function refreshCandidates({ client = jupClient(), log = () => {}, force = false, t = now() } = {}) {
  const st = load(); if (!force && t - (st.candidates.at || 0) < 600 && st.candidates.list.length) return st.candidates;
  let all = []; let error = ''; const page = async q => { try { return asList(await client.events({ ...q, start: 0, end: 50 })); } catch (e1) { try { return asList(await client.events({ ...q, start: 0, end: 20 })); } catch (e) { error = error || String(e?.message || e).slice(0, 160); return []; } } };
  for (const filter of ['live', 'trending', 'upcoming']) all.push(...await page({ filter }));
  for (const category of CATEGORIES.slice(1)) for (const filter of ['live', 'upcoming']) all.push(...await page({ category, filter })); /* every category, live and upcoming: a coin sees every market Jupiter has (ui.111); live at 1 AM is finished tennis, the games people bet on are upcoming */
  all.push(...await page({ provider: 'kalshi', filter: 'live' }));
  all = await withMarkets(client, all);
  const dropped = {}; const list = candidatesFrom(all, { placeAt: roundClock(t).closesAt, limit: 400, dropped });
  const sample = all[0] ? { eventKeys: Object.keys(all[0]).slice(0, 30), marketKeys: Object.keys((all[0].markets || [])[0] || {}).slice(0, 40), metadataKeys: Object.keys(all[0].metadata || {}).slice(0, 20) } : null;
  const diag = { events: all.length, markets: all.reduce((a, e) => a + (Array.isArray(e?.markets) ? e.markets.length : 0), 0), dropped, sample, at: t };
  if (list.length || !st.candidates.list.length) st.candidates = { at: t, list, error: list.length ? '' : error || (all.length ? `Jupiter listed ${all.length} events but none has an open, priced market that fits (${Object.entries(dropped).map(([k, v]) => `${k}: ${v}`).join(', ') || 'no markets on the events'})` : 'Jupiter listed no events'), diag }; else { st.candidates.at = t - 300; st.candidates.error = error; st.candidates.diag = diag; } /* keep the last good list, retry in 5 minutes */
  save(); log(`[predict] ${list.length} markets open for the vote · ${diag.events} events, ${diag.markets} markets read${Object.keys(dropped).length ? ` · dropped ${JSON.stringify(dropped)}` : ''}${error ? ` · ${error}` : ''}${sample ? ` · event keys ${sample.eventKeys.join(',')} · market keys ${sample.marketKeys.join(',')}` : ''}`); return st.candidates;
}
export function candidateList(category = 'all', limit = 60) { const st = load(); const placeAt = roundClock().closesAt; const open = st.candidates.list.filter(m => !marketOk(m, placeAt)); const shelf = open.filter(m => inCategory(m, category)); return { at: st.candidates.at || 0, error: st.candidates.error || '', list: (shelf.length ? shelf : open).slice(0, limit), all: st.candidates.list.length, open: open.length, shelf: shelf.length, diag: st.candidates.diag || null }; } /* an empty shelf shows every open market rather than nothing */

// ---------------------------------------------------------------- votes (signed messages, weight = balance)
export const messageFor = (pool, wallet, nonce) => `Ember Predict · vote · pool ${pool} · wallet ${wallet} · nonce ${nonce}`;
/** The wallet's challenge. A wallet keeps a few live nonces (10 minutes each) and a read within 4 minutes hands back the same one, so the card and the grid
 *  polling the challenge every 30 s never invalidate what the holder is about to sign (ui.108: "Signature challenge expired" on every vote). */
const NONCE_TTL_S = 600, NONCE_REUSE_S = 240, NONCE_KEEP = 6;
const liveNonces = (st, wallet, t) => { const cur = st.nonces[wallet]; const list = Array.isArray(cur?.list) ? cur.list : cur?.nonce ? [{ nonce: cur.nonce, at: cur.at }] : []; return list.filter(x => t - Number(x.at || 0) < NONCE_TTL_S); };
export function nonceFor(wallet) {
  const st = load(); const t = now(); const live = liveNonces(st, wallet, t); const fresh = [...live].reverse().find(x => t - x.at < NONCE_REUSE_S);
  if (fresh) { st.nonces[wallet] = { list: live }; save(); return fresh.nonce; }
  const n = randomBytes(8).toString('hex'); st.nonces[wallet] = { list: [...live, { nonce: n, at: t }].slice(-NONCE_KEEP) };
  for (const w of Object.keys(st.nonces)) if (w !== wallet && !liveNonces(st, w, t).length) delete st.nonces[w]; save(); return n;
}
function verify(pool, wallet, signature, message) {
  const st = load(); const t = now(); const live = liveNonces(st, wallet, t); const hit = message ? live.find(x => message === messageFor(pool, wallet, x.nonce)) : null;
  if (!hit) throw new Error('Signature challenge expired. Refresh and try again.');
  let ok = false; try { ok = nacl.sign.detached.verify(Buffer.from(message, 'utf8'), bs58.decode(signature), new PublicKey(wallet).toBytes()); } catch {} if (!ok) throw new Error('Signature did not verify.');
  st.nonces[wallet] = { list: live.filter(x => x !== hit) }; save(); /* single use: the signed one is gone, the others stay */
}
/** Tally a round: weight per (market, side) is the sum of the voters' balances; the heaviest pick wins, more voters break a tie, then the earlier first vote. Pure. */
export const liveWeight = v => Math.min(num(v?.bal), v?.balNow == null ? num(v?.bal) : num(v.balNow)); /* what the vote weighs right now: never more than the bag held when it was cast, and nothing once that bag is sold */
export function tally(votes, weights = null) {
  const picks = new Map(); let total = 0, voters = 0, dropped = 0;
  for (const [w, v] of Object.entries(votes || {})) { const bal = weights ? num(weights[w]) : liveWeight(v); if (!(bal > 0)) { dropped++; continue; } const k = `${v.marketId}#${v.side}`; const p = picks.get(k) || { marketId: v.marketId, side: v.side, sideName: v.sideName || v.side.toUpperCase(), title: v.title || '', eventTitle: v.eventTitle || '', image: v.image || '', closeTime: v.closeTime || 0, weight: 0, voters: 0, firstAt: v.at || 0 }; p.weight += bal; p.voters++; p.firstAt = Math.min(p.firstAt || v.at || 0, v.at || 0); picks.set(k, p); total += bal; voters++; }
  const list = [...picks.values()].sort((a, b) => b.weight - a.weight || b.voters - a.voters || a.firstAt - b.firstAt).map(p => ({ ...p, pct: total > 0 ? (p.weight / total) * 100 : 0 }));
  return { picks: list, winner: list[0] || null, total, voters, dropped };
}

// ---------------------------------------------------------------- position policy (pure)
/** What the position is worth at Jupiter's current sell price for its side, and what to do about it. `mark` = the normalized market. Pure. */
export function decide(pos, mark, { slPct = PREDICT.slPct, tpPct = PREDICT.tpPct } = {}) {
  if (!pos || pos.status !== 'open') return { action: 'none' }; if (!mark) return { action: 'hold', reason: 'no market data' };
  if (mark.status === 'cancelled') return { action: 'refund', reason: 'market cancelled' };
  if (mark.result) return mark.result === pos.side ? { action: 'claim', reason: `market resolved ${mark.result.toUpperCase()}`, value: pos.contracts } : { action: 'lost', reason: `market resolved ${mark.result.toUpperCase()}`, value: 0 };
  const sell = pos.side === 'yes' ? mark.sellYes : mark.sellNo; const value = pos.contracts * sell; const pnlPct = pos.costUsd > 0 ? ((value - pos.costUsd) / pos.costUsd) * 100 : 0;
  if (mark.status !== 'open') return { action: 'hold', reason: 'market closed, waiting for the result', value, sell, pnlPct };
  if (slPct > 0 && value <= pos.costUsd * (1 - slPct / 100)) return { action: 'sell', reason: `stop-loss: worth ${pnlPct.toFixed(0)}% of its cost`, value, sell, pnlPct };
  if (tpPct > 0 && value >= pos.costUsd * (1 + tpPct / 100)) return { action: 'sell', reason: `take-profit: +${pnlPct.toFixed(0)}%`, value, sell, pnlPct };
  return { action: 'hold', value, sell, pnlPct };
}
/** Apply a fill to a new position record. Pure. */
export function openPosition(pick, fill, t = now()) {
  const cost = num(fill.costUsd), contracts = num(fill.contracts); return { id: `${pick.marketId.slice(0, 8)}-${t}`, marketId: pick.marketId, eventId: pick.eventId || '', title: pick.title, eventTitle: pick.eventTitle || '', image: pick.image || '', side: pick.side, sideName: pick.sideName || '', closeTime: num(pick.closeTime), openedAt: t, status: 'open', costUsd: round2(cost), contracts, avgPrice: fill.avgPrice > 0 ? num(fill.avgPrice) : contracts > 0 ? cost / contracts : 0, orderPubkey: fill.orderPubkey || '', positionPubkey: fill.positionPubkey || '', sig: fill.sig || '', paper: Boolean(fill.paper), unverified: Boolean(fill.unverified), fillSource: fill.source || (fill.paper ? 'paper' : ''), voters: num(pick.voters), weight: num(pick.weight), marks: [], lastValue: round2(cost), lastPnlPct: 0, lastMarkAt: t };
}
/** Put a fill on the books: a new position, or added onto the open one that sits on the same Jupiter position account (the same side of the same market lands in one account, and a sale closes all of it). */
export function bookFill(coin, pick, fill, t = now()) {
  const twin = fill.positionPubkey && !fill.paper ? (coin.positions || []).find(p => p.status === 'open' && p.positionPubkey === fill.positionPubkey) : null;
  if (!twin) { const pos = openPosition(pick, fill, t); coin.positions = [...(coin.positions || []), pos]; return pos; }
  const add = { t, costUsd: round2(num(fill.costUsd)), contracts: num(fill.contracts), sig: fill.sig || '', voters: num(pick.voters) }; twin.contracts = num(twin.contracts) + add.contracts; twin.costUsd = round2(num(twin.costUsd) + add.costUsd); twin.avgPrice = twin.contracts > 0 ? twin.costUsd / twin.contracts : 0; twin.unverified = Boolean(twin.unverified) || Boolean(fill.unverified); twin.voters = num(twin.voters) + add.voters; twin.adds = [...(twin.adds || []), add].slice(-12); twin.lastValue = round2(num(twin.lastValue) + add.costUsd); return twin;
}
/** Close a position on the books. `proceedsUsd` is what came back (a sale, a claim, a refund; 0 when lost). Pure. */
export function closePosition(pos, { how, proceedsUsd, sig = '', reason = '', paper = false }, t = now()) { const p = round2(proceedsUsd); return { ...pos, status: 'closed', closedAt: t, how, closeReason: reason, proceedsUsd: p, pnlUsd: round2(p - pos.costUsd), pnlPct: pos.costUsd > 0 ? ((p - pos.costUsd) / pos.costUsd) * 100 : 0, closeSig: sig, paidHoldersUsd: 0, paper: pos.paper || paper }; }

// ---------------------------------------------------------------- keys and money (live only)
let masterKp = null;
function masterKeypair() { if (masterKp) return masterKp; const s = String(env('EMBER_PREDICT_SEED', '') || env('EMBER_PERP_JUP_SEED', '') || '').trim(); if (s) { masterKp = s.startsWith('[') ? Keypair.fromSecretKey(Uint8Array.from(JSON.parse(s))) : Keypair.fromSecretKey(bs58.decode(s)); return masterKp; } return null; }
async function masterSecret() { const kp = masterKeypair() || (await import('./dbc.mjs')).platformKeypair(); return Buffer.from(kp.secretKey.slice(0, 32)); }
/** The coin's own prediction wallet: deterministic from the master secret and the pool. Pure given the secret. */
export function deriveCoinKeypair(secret32, pool) { const seed = createHmac('sha512', secret32).update(`ember-predict:${pool}`).digest().subarray(0, 32); return Keypair.fromSeed(seed); }
export async function coinKeypair(pool) { return deriveCoinKeypair(await masterSecret(), pool); }
const ata = (mint, owner) => getAssociatedTokenAddressSync(new PublicKey(mint), new PublicKey(owner), true);
async function conn() { return (await import('./dbc.mjs')).solanaConnection(); }
async function sendTx(tx, signers) { const { send } = await import('./modes.mjs'); const r = await send(tx, signers); return typeof r === 'string' ? r : String(r?.sig || r?.signature || ''); }
const programCache = new Map();
/** The token program a mint lives under (JupUSD may be Token-2022), cached. */
async function programOf(mint) { if (programCache.has(mint)) return programCache.get(mint); let pid = TOKEN_PROGRAM_ID; try { const info = await (await conn()).getAccountInfo(new PublicKey(mint)); if (info?.owner?.equals(TOKEN_2022_PROGRAM_ID)) pid = TOKEN_2022_PROGRAM_ID; } catch {} programCache.set(mint, pid); return pid; }
const ataOf = async (mint, owner) => getAssociatedTokenAddressSync(new PublicKey(mint), new PublicKey(owner), true, await programOf(mint));
async function tokenRaw(mint, owner) { try { return (await getAccount(await conn(), await ataOf(mint, owner), 'confirmed', await programOf(mint))).amount; } catch { return 0n; } }
async function usdcOf(owner) { return tokenRaw(USDC, owner); }
/** USDC + JupUSD in a wallet, raw (both 6 decimals): what a sale, a claim or a refund can land as. */
async function stablesOf(owner) { const [u, j] = await Promise.all([tokenRaw(USDC, owner), tokenRaw(JUPUSD, owner)]); return { usdc: u, jup: j, total: u + j }; }
/** Whatever JupUSD the coin wallet holds → USDC, on Jupiter's swap, signed by the coin wallet. Returns the USDC gained (raw). Best effort: a failed swap leaves the JupUSD where it is. */
async function jupToUsdc(kp, { minRaw = 500_000n } = {}) { const jr = await tokenRaw(JUPUSD, kp.publicKey); if (jr < minRaw) return { raw: 0n, sig: '' }; const { prepareEntrySwap } = await import('./dbc.mjs'); const before = await tokenRaw(USDC, kp.publicKey); const e = await prepareEntrySwap({ owner: kp.publicKey.toBase58(), inputMint: JUPUSD, outputMint: USDC, amountIn: jr.toString(), slippageBps: 100 }); if (e.skip) throw new Error('no JupUSD → USDC route'); const sig = await signAndSend(e.transaction, kp); const after = await tokenRaw(USDC, kp.publicKey); return { raw: after - before, sig }; }
async function ensureGas(kp, { force = false } = {}) { const c = await conn(); const bal = await c.getBalance(kp.publicKey); if (!force && bal >= PREDICT.minGasSol * LAMPORTS_PER_SOL) return ''; const { platformKeypair } = await import('./dbc.mjs'); const plat = platformKeypair(); return sendTx(new Transaction().add(SystemProgram.transfer({ fromPubkey: plat.publicKey, toPubkey: kp.publicKey, lamports: Math.round(PREDICT.gasSol * LAMPORTS_PER_SOL) })), [plat]); }
async function moveToken(mint, fromKp, toPubkey, raw) { if (raw <= 0n) return ''; const m = new PublicKey(mint); const pid = await programOf(mint); const from = await ataOf(mint, fromKp.publicKey), to = await ataOf(mint, toPubkey); const tx = new Transaction().add(createAssociatedTokenAccountIdempotentInstruction(fromKp.publicKey, to, new PublicKey(toPubkey), m, pid), createTransferCheckedInstruction(from, m, to, fromKp.publicKey, raw, 6, [], pid)); return sendTx(tx, [fromKp]); }
const moveUsdc = (fromKp, toPubkey, raw) => moveToken(USDC, fromKp, toPubkey, raw);
/** What Jupiter's order status says was filled. The beta's field names vary, so every name seen in the docs is tried; contracts are 0 when none is there. Pure. */
export function fillOf(st) { const o = st?.data?.order || st?.data || st?.order || st || {}; const status = String(o.status || o.state || '').toLowerCase(); const micro = [o.filledContractsMicro, o.contractsFilledMicro, o.fill?.contractsMicro, o.fill?.filledContractsMicro, o.contractsMicro].find(v => v != null); const dec = [o.filledContractsDecimal, o.fill?.filledContractsDecimal, o.contractsDecimal, o.filledContracts, o.fill?.filledContracts, o.contracts].find(v => v != null); const contracts = micro != null ? Number(BigInt(String(micro))) / 1e6 : num(dec); const avg = price(o.avgFillPriceUsd ?? o.averageFillPriceUsd ?? o.avgPriceUsd ?? o.fill?.avgFillPriceUsd ?? o.fill?.avgPriceUsd); const fees = num(o.feesUsd ?? o.feeUsd ?? o.fill?.feesUsd) / 1e6; return { status, contracts: contracts > 0 ? contracts : 0, avg, fees, keys: Object.keys(o).slice(0, 30) }; }
/** The position on Jupiter, normalized: the authority on what was filled when the order status does not say. */
export function positionOf(j) { if (Array.isArray(j?.data)) return null; const p = j?.data?.position || (j?.data && typeof j.data === 'object' ? j.data : null) || (j?.position && typeof j.position === 'object' ? j.position : null) || j; if (!p || typeof p !== 'object' || Array.isArray(p) || !['pubkey', 'positionPubkey', 'contractsMicro', 'contractsDecimal', 'contracts', 'marketId'].some(k => p[k] != null)) return null; const contracts = p.contractsMicro != null ? Number(BigInt(String(p.contractsMicro))) / 1e6 : num(p.contractsDecimal ?? p.contracts); const mm = p.marketMetadata || {}; return { pubkey: String(p.pubkey || p.positionPubkey || ''), marketId: String(p.marketId || mm.marketId || ''), eventId: String(p.eventId || mm.eventId || ''), side: p.isYes === true ? 'yes' : p.isYes === false ? 'no' : '', title: String(mm.title || ''), closeTime: num(mm.closeTime), contracts, costUsd: num(p.totalCostUsd ?? p.sizeUsd) / 1e6, avgPrice: price(p.avgPriceUsd), valueUsd: p.valueUsd == null ? null : num(p.valueUsd) / 1e6, markPrice: price(p.markPriceUsd), sellPrice: price(p.sellPriceUsd), feesUsd: num(p.feesPaidUsd) / 1e6, claimable: Boolean(p.claimable), claimed: Boolean(p.claimed), payoutUsd: num(p.payoutUsd) / 1e6, claimedUsd: num(p.claimedUsd) / 1e6, result: mm.result ?? null, status: String(mm.status || '') }; }
/** Every position the list endpoint returned, normalized. */
export function positionsOf(j) { return asList(j).map(positionOf).filter(Boolean); }
/** What the order Jupiter built says it will buy: its own estimate, used as the fallback when neither the status nor the position can be read yet. */
export function orderQuote(o) { const q = o?.order || o || {}; const micro = q.contractsMicro ?? q.newContractsMicro; const contracts = micro != null ? Number(BigInt(String(micro))) / 1e6 : num(q.contractsDecimal ?? q.newContractsDecimal ?? q.contracts ?? q.newContracts); const costUsd = num(q.orderCostUsd) / 1e6; const avg = price(q.newAvgPriceUsd); return { contracts, costUsd, avg: avg || (contracts > 0 && costUsd > 0 ? costUsd / contracts : 0) }; }
const signAndSend = async (b64, kp) => sendTx(VersionedTransaction.deserialize(Buffer.from(b64, 'base64')), [kp]);
const sleep = ms => new Promise(r => setTimeout(r, ms));

// ---------------------------------------------------------------- venues
/** Paper: fills at Jupiter's buy price, sells at its sell price, claims at $1. Nothing touches the chain; the stake stays parked in the platform wallet. */
const paperVenue = {
  name: 'paper',
  async place(coin, pick, usd, mark) { const px = pick.side === 'yes' ? mark.yes : mark.no; if (!(px > 0)) throw new Error('no price'); return { costUsd: usd, contracts: usd / px, orderPubkey: '', positionPubkey: '', sig: '', paper: true }; },
  async sell(coin, pos, mark) { const px = pos.side === 'yes' ? mark.sellYes : mark.sellNo; return { proceedsUsd: pos.contracts * px, sig: '', paper: true }; },
  async claim(coin, pos) { return { proceedsUsd: pos.contracts, sig: '', paper: true }; },
  async refund(coin, pos) { return { proceedsUsd: pos.costUsd, sig: '', paper: true }; },
  async collect() { return { usd: 0, sig: '' }; },
};
/** Live: the coin wallet buys on Jupiter with USDC moved over from the platform wallet; sales and claims land in the coin wallet and are moved back. */
const liveVenue = {
  name: 'jupiter',
  /** Buy `usd` of the pick. The USDC must already be in the coin wallet (place() below moves it). Books what Jupiter reports filled: from the order status when it
   *  carries the count, else from the position itself (the authority), else an estimate at the quoted price marked `unverified`. */
  async place(coin, pick, usd, mark, { client = jupClient() } = {}) {
    const kp = await coinKeypair(coin.pool); const owner = kp.publicKey.toBase58();
    try { await jupToUsdc(kp); } catch {} /* JupUSD a refund or a sale left behind becomes USDC first, so the whole stake can go in one order */
    const have = await tokenRaw(USDC, owner); const raw = BigInt(Math.min(Math.floor(usd * 1e6), Number(have))); if (raw < BigInt(Math.floor(PREDICT.minStakeUsd * 0.98 * 1e6))) throw new Error(`only $${(Number(have) / 1e6).toFixed(2)} USDC in the coin wallet (wanted $${usd.toFixed(2)}); under Jupiter's $${PREDICT.minStakeUsd} minimum`); usd = Number(raw) / 1e6; /* never more than the wallet holds: a swap's slippage or a fee must not make the order bounce */
    const order = () => client.createOrder({ ownerPubkey: owner, marketId: pick.marketId, isYes: pick.side === 'yes', isBuy: true, depositAmount: raw.toString(), depositMint: PREDICT.depositMint });
    let o; try { o = await order(); } catch (e) { if (!/insufficient sol/i.test(String(e?.message || e))) throw e; await ensureGas(kp, { force: true }); await sleep(3000); o = await order(); } /* the order needs SOL for its accounts on top of the USDC: top the wallet up and ask once more */
    if (!o?.transaction) throw new Error('Jupiter returned no order transaction'); const orderPubkey = String(o.order?.orderPubkey || ''); const positionPubkey = String(o.order?.positionPubkey || ''); const quote = orderQuote(o); const px = pick.side === 'yes' ? mark.yes : mark.no;
    const already = coin.positions.filter(p => p.status === 'open' && p.positionPubkey && p.positionPubkey === positionPubkey).reduce((a, p) => a + num(p.contracts), 0); /* the same side of the same market lands in the same position account: only what this order added is new */
    const before = await stablesOf(owner); const sig = await signAndSend(o.transaction, kp);
    let f = { status: '', contracts: 0, avg: 0, fees: 0, keys: [] }; const until = Date.now() + PREDICT.waitMs; while (Date.now() < until) { await sleep(4000); try { f = fillOf(await client.orderStatus(orderPubkey)); } catch {} if (f.status === 'filled' || f.status === 'failed' || (f.status === 'partiallyfilled' && f.contracts > 0)) break; }
    if (f.status === 'failed') throw new Error(`Jupiter could not fill the order (${orderPubkey.slice(0, 8)}…), the USDC stays in the coin wallet`);
    const resolved = await resolveFill(client, { orderPubkey, positionPubkey, usd, px, fill: f, before, owner, quote, already });
    if (!resolved) throw Object.assign(new Error(`order ${orderPubkey.slice(0, 8)}… not filled yet (${f.status || 'pending'}); it is checked again next tick`), { pending: { orderPubkey, positionPubkey, sig, usd, px, quote, already } });
    return { ...resolved, orderPubkey, positionPubkey, sig, paper: false };
  },
  /** What Jupiter says the position is: contracts, mark, claimable. null when it cannot be read. */
  async livePosition(coin, pos, { client = jupClient() } = {}) { if (!pos.positionPubkey) return null; try { return positionOf(await client.position(pos.positionPubkey)); } catch { return null; } },
  async sell(coin, pos, mark, { client = jupClient() } = {}) { const kp = await coinKeypair(coin.pool); const before = await stablesOf(kp.publicKey); let r; try { r = await client.closePosition(pos.positionPubkey, kp.publicKey.toBase58()); } catch (e) { if (/no contracts to close|no valid position/i.test(String(e?.message || e))) return { emptied: true, sig: '', paper: false, proceedsUsd: 0 }; throw e; } /* Jupiter has nothing left in that account: an earlier sell filled, or it was closed by hand; the caller books it from the wallet */ const txs = r?.transaction ? [r.transaction] : (r?.data || []).map(x => x.transaction).filter(Boolean); if (!txs.length) throw new Error('Jupiter returned no sell transaction'); let sig = ''; for (const b64 of txs) sig = await signAndSend(b64, kp); await sleep(6000); const after = await stablesOf(kp.publicKey); return { proceedsUsd: Number(after.total - before.total) / 1e6, sig, paper: false, pendingFill: after.total <= before.total, before: { usdc: before.usdc.toString(), jup: before.jup.toString() } }; },
  /** The coin wallet's stables now, raw strings (for a sell that fills after we looked). */
  async stables(coin) { const kp = await coinKeypair(coin.pool); const b = await stablesOf(kp.publicKey); return { usdc: b.usdc.toString(), jup: b.jup.toString() }; },
  async claim(coin, pos, { client = jupClient() } = {}) { const kp = await coinKeypair(coin.pool); const before = await stablesOf(kp.publicKey); const r = await client.claim(pos.positionPubkey, kp.publicKey.toBase58()); let sig = ''; if (r?.transaction) { sig = await signAndSend(r.transaction, kp); await sleep(4000); } const after = await stablesOf(kp.publicKey); return { proceedsUsd: Number(after.total - before.total) / 1e6, sig, paper: false, noClaim: !r?.transaction }; },
  async refund(coin, pos) { const kp = await coinKeypair(coin.pool); return { proceedsUsd: Number((await stablesOf(kp.publicKey)).total) / 1e6, sig: '', paper: false }; },
  /** Move every stable the coin wallet holds (USDC and JupUSD) back to the platform wallet. Returns what moved, raw per mint. */
  async collect(coin, { capUsd = Infinity } = {}) { const kp = await coinKeypair(coin.pool); const b = await stablesOf(kp.publicKey); const { platformKeypair } = await import('./dbc.mjs'); const plat = platformKeypair().publicKey.toBase58(); const out = { usdcRaw: 0n, jupRaw: 0n, sigs: [] }; let cap = Number.isFinite(capUsd) ? BigInt(Math.max(0, Math.round(capUsd * 1e6))) : b.total; /* JupUSD first: a prize lands as JupUSD, the parked stake is USDC */ const j = b.jup < cap ? b.jup : cap; if (j >= 10_000n) { out.sigs.push(await moveToken(JUPUSD, kp, plat, j)); out.jupRaw = j; cap -= j; } const u = b.usdc < cap ? b.usdc : cap; if (u >= 10_000n) { out.sigs.push(await moveToken(USDC, kp, plat, u)); out.usdcRaw = u; } return { ...out, usd: Number(out.usdcRaw + out.jupRaw) / 1e6, sig: out.sigs[0] || '' }; },
  /** What the coin wallet holds in stables right now, ui: a stake that never went into an order, or a prize that has not gone home yet. */
  async parked(coin) { const kp = await coinKeypair(coin.pool); return Number((await stablesOf(kp.publicKey)).total) / 1e6; },
};
/** A filled order, from the best source available: the status' own count, else the position on Jupiter, else the wallet's own books. null = truly not filled yet. */
export async function resolveFill(client, { orderPubkey, positionPubkey, usd, px, fill, before, owner, quote = null, already = 0 }) {
  void orderPubkey; if (fill.contracts > 0) return { costUsd: fill.avg > 0 ? Math.min(usd, fill.contracts * fill.avg + fill.fees) : usd, contracts: fill.contracts, avgPrice: fill.avg || (usd / fill.contracts), source: 'order' };
  if (positionPubkey) { try { const p = positionOf(await client.position(positionPubkey)); const added = p ? p.contracts - num(already) : 0; if (p && added > 0) { const cost = p.costUsd > 0 && already > 0 ? Math.min(usd, added * (p.avgPrice || p.costUsd / p.contracts)) : p.costUsd > 0 ? p.costUsd : usd; return { costUsd: round2(cost), contracts: added, avgPrice: p.avgPrice || (cost / added), source: 'position' }; } } catch {} } /* the position account is the authority (the status endpoint never carries a count) */
  if (fill.status === 'filled' || fill.status === 'partiallyfilled') { let spent = usd; if (before) { try { const after = await stablesOf(owner); spent = Math.max(0.01, Number(before.total - after.total) / 1e6); } catch {} } if (quote && quote.contracts > 0) return { costUsd: round2(Math.min(spent, quote.costUsd > 0 ? quote.costUsd : spent)), contracts: quote.contracts, avgPrice: quote.avg || (spent / quote.contracts), source: 'quote', unverified: true }; const p = px > 0 ? px : 0.5; return { costUsd: round2(spent), contracts: spent / p, avgPrice: p, source: 'estimate', unverified: true }; } /* filled by Jupiter's word, no count anywhere yet: booked from the order's own quote (else the market price) and what left the wallet, refined by the next position read */
  return null;
}
/** Every open position Jupiter lists for the coin wallet that the books do not carry is adopted (a fill the books missed, a pending order Jupiter filled after we stopped looking, a bet placed by hand from the wallet). The wallet is the truth; the card must show what it holds. */
export async function adoptPositions(l, coin, { client = jupClient(), t = now(), log = () => {} } = {}) {
  if (!coin.wallet) return []; let list = []; try { list = positionsOf(await client.positions(coin.wallet)); } catch (e) { coin.lastAdoptErr = String(e?.message || e).slice(0, 120); return []; } delete coin.lastAdoptErr; coin.lastAdoptAt = t; const out = [];
  for (const p of list) { if (!(p.contracts > 0) || !p.pubkey || p.claimed) continue; const known = coin.positions.find(x => x.positionPubkey === p.pubkey); if (known) continue; const closedLately = (coin.history || []).find(h => h.positionPubkey === p.pubkey && t - num(h.closedAt) < 6 * 3600); if (closedLately) continue; /* Jupiter's listing lags a sale by a while: an account we closed within the last hours is not a new bet (a real new buy in the same account shows up after that) */
    const orphan = coin.positions.find(x => x.status === 'open' && !x.paper && !x.positionPubkey && x.marketId === p.marketId && x.side === p.side); if (orphan) { orphan.positionPubkey = p.pubkey; orphan.unverified = true; orphan.attachedNow = true; delete orphan.lastMarkErr; save(); log(`  🔮 ${l.symbol}: position account ${p.pubkey.slice(0, 8)}… attached to ${orphan.side.toUpperCase()} ${orphan.title} (booked without one; sized from Jupiter on the next read)`); out.push(orphan); continue; }
    const po = coin.pendingOrder && coin.pendingOrder.positionPubkey === p.pubkey ? coin.pendingOrder : null; const base = po || { marketId: p.marketId, eventId: p.eventId, side: p.side, sideName: p.side.toUpperCase(), title: p.title, eventTitle: '', image: '', closeTime: p.closeTime, voters: 0, weight: 0 };
    const pos = openPosition({ ...base, title: base.title || p.title, marketId: base.marketId || p.marketId, side: base.side || p.side }, { costUsd: p.costUsd > 0 ? p.costUsd : (po ? po.usd : 0), contracts: p.contracts, avgPrice: p.avgPrice || (p.costUsd > 0 ? p.costUsd / p.contracts : 0), positionPubkey: p.pubkey, orderPubkey: po?.orderPubkey || '', sig: po?.sig || '', paper: false, source: po ? 'position' : 'adopted' }, po?.at || t); if (!po) pos.adopted = true;
    coin.positions = [...coin.positions, pos]; { const S = statsFor(coin, false); S.placed = num(S.placed) + 1; S.stakedUsd = round2(num(S.stakedUsd) + pos.costUsd); } if (po) { delete coin.pendingOrder; coin.lastError = ''; coin.lastErrorAt = 0; } out.push(pos);
    log(`  🔮 ${l.symbol}: ${po ? 'order filled (found as a position on Jupiter)' : 'position found on Jupiter, adopted'} · ${pos.side.toUpperCase()} ${pos.title} · ${pos.contracts.toFixed(2)} contracts @ ${pos.avgPrice.toFixed(2)} · $${pos.costUsd.toFixed(2)}`); }
  if (out.length) save(); return out;
}
let testVenue = null; export const _setVenueForTest = v => { testVenue = v; };
export const venue = () => testVenue || (PREDICT.live ? liveVenue : paperVenue);
/** The venue a position lives on. A position opened on paper stays paper after the coin goes live: Jupiter never had it, so it is marked, sold and claimed on paper and its prize is simulated, never collected. */
export const venueFor = pos => (pos?.paper ? paperVenue : venue());

// ---------------------------------------------------------------- per-coin engine
export function coinState(pool) { return load().coins[pool] || null; }
/** 🧹 ui.304: every coin the module ever booked (the sweep walks them all). */
export function allCoins() { return Object.values(load().coins || {}); }
/** 🧹 ui.304: the sweep's own booking. A position closed by the sweep leaves the open list for the history with its outcome and proceeds, and
 *  the stats count it, but NOTHING is owed to the holders: the money went to the keeper wallet, not into the prize route. With `posId`
 *  null, only the collect is noted. Pure on the record, saved here. */
export function bookSwept(pool, posId, { how = 'sold', proceedsUsd = 0, sig = '', reason = 'swept', collectedUsd = 0 } = {}, t = now()) {
  const st = load(); const coin = st.coins[pool]; if (!coin) return null;
  let closed = null;
  if (posId !== null && posId !== undefined) { const pos = (coin.positions || []).find(p => p.id === posId); if (pos) { closed = closePosition(pos, { how, proceedsUsd, sig, reason, paper: false }, t); coin.positions = coin.positions.filter(p => p.id !== posId); coin.history = [closed, ...(coin.history || [])].slice(0, 60); const S = statsFor(coin, false); S.proceedsUsd = round2(num(S.proceedsUsd) + closed.proceedsUsd); if (how === 'won') { S.wins = num(S.wins) + 1; S.wonUsd = round2(num(S.wonUsd) + Math.max(0, closed.pnlUsd)); } else if (how === 'lost') { S.losses = num(S.losses) + 1; S.lostUsd = round2(num(S.lostUsd) + closed.costUsd); } else { S.sold = num(S.sold) + 1; } } }
  if (collectedUsd > 0) { coin.collectedUsd = round2(num(coin.collectedUsd) + collectedUsd); coin.sweptUsd = round2(num(coin.sweptUsd) + collectedUsd); coin.lastSweptAt = t; }
  coin.usdcParkedUsd = 0; coin.prizeOwedUsd = 0; coin.prizeUsdcRaw = '0'; coin.prizeJupRaw = '0'; /* the wallet is empty now: nothing parked, nothing owed to the prize route */
  save(); return closed;
}
const emptyStats = () => ({ rounds: 0, placed: 0, skipped: 0, stakedUsd: 0, proceedsUsd: 0, wonUsd: 0, lostUsd: 0, wins: 0, losses: 0, sold: 0, paidHoldersUsd: 0 });
/** The counters a position belongs to: paper trades count on `paperStats`, real ones on `stats`, so a coin that went live carries nothing simulated in what the card and the board show. */
export const statsFor = (coin, paper) => (paper ? (coin.paperStats ||= emptyStats()) : (coin.stats ||= emptyStats()));
/** ui.116: a coin whose counters were written before the split is recounted once from its history and open positions (rounds and skips are round-level and stay). Pure apart from the flag. */
export function splitStats(coin) {
  if (!coin || coin.statsSplit) return coin; const live = emptyStats(), paper = emptyStats(); live.rounds = num(coin.stats?.rounds); live.skipped = num(coin.stats?.skipped);
  for (const p of coin.positions || []) { if (p.status !== 'open') continue; const S = p.paper ? paper : live; S.placed++; S.stakedUsd = round2(S.stakedUsd + num(p.costUsd)); }
  for (const h of coin.history || []) { const S = h.paper ? paper : live; S.placed++; S.stakedUsd = round2(S.stakedUsd + num(h.costUsd)); S.proceedsUsd = round2(S.proceedsUsd + num(h.proceedsUsd)); S.paidHoldersUsd = round2(S.paidHoldersUsd + num(h.paidHoldersUsd)); if (h.how === 'won') { S.wins++; S.wonUsd = round2(S.wonUsd + Math.max(0, num(h.pnlUsd))); } else if (h.how === 'lost') { S.losses++; S.lostUsd = round2(S.lostUsd + num(h.costUsd)); } else if (h.how === 'sold') { S.sold++; if (num(h.pnlUsd) >= 0) S.wonUsd = round2(S.wonUsd + num(h.pnlUsd)); else S.lostUsd = round2(S.lostUsd - num(h.pnlUsd)); } }
  coin.stats = live; coin.paperStats = paper; coin.statsSplit = true; return coin;
}
export function ensureCoin(l) { const st = load(); if (st.coins[l.pool] && st.coins[l.pool].category !== 'all') { st.coins[l.pool].category = 'all'; save(); } /* ui.111: every coin sees every market */ if (st.coins[l.pool] && !st.coins[l.pool].statsSplit) { splitStats(st.coins[l.pool]); save(); } if (!st.coins[l.pool]) { st.coins[l.pool] = { pool: l.pool, mint: l.mint, symbol: l.symbol, category: 'all', wallet: '', round: null, positions: [], history: [], rounds: [], stats: { rounds: 0, placed: 0, skipped: 0, stakedUsd: 0, proceedsUsd: 0, wonUsd: 0, lostUsd: 0, wins: 0, losses: 0, sold: 0, paidHoldersUsd: 0 }, venue: venue().name, createdAt: now() }; save(); } return st.coins[l.pool]; }
export function setCategory(pool) { const st = load(); const c = st.coins[pool]; if (!c) return false; c.category = 'all'; save(); return true; } /* ui.111: shelves are gone; kept for callers */
/** The current round record, opening a new one when the hour rolled over (the old one goes to `rounds` with its result). */
export function ensureRound(coin, t = now()) {
  const k = roundClock(t); if (coin.round && coin.round.slot === k.slot) return coin.round;
  if (coin.round) { const r = coin.round; if (!r.result && Object.keys(r.votes || {}).length) { const ty = tally(r.votes); r.result = { ...ty.winner, total: ty.total, voters: ty.voters, placed: false, why: 'the hour ended before the stake was placed' }; } coin.rounds = [...(coin.rounds || []), { slot: r.slot, opensAt: r.opensAt, closesAt: r.closesAt, voters: Object.keys(r.votes || {}).length, result: r.result, placed: r.placed || null, skipped: r.skipped || '' }].slice(-48); coin.stats.rounds = num(coin.stats.rounds) + 1; }
  coin.round = { slot: k.slot, opensAt: k.opensAt, closesAt: k.closesAt, votes: {}, result: null, placed: null, skipped: '' }; return coin.round;
}
/** What the wallet needs to vote: a nonce, the message to sign, its balance, its current vote. */
const balanceReader = async deps => deps?.balanceOf || (await import('./council.mjs')).balanceOf;
export async function me(l, wallet, { deps = {} } = {}) {
  const t = deps.now ? deps.now() : now(); const coin = ensureCoin(l); ensureRound(coin, t); save(); const balanceOf = await balanceReader(deps); const bal = await balanceOf(l.mint, wallet); const nonce = nonceFor(wallet); const v = coin.round.votes[wallet] || null; const k = roundClock(t);
  if (v) { v.balNow = Math.min(bal, num(v.bal)); v.sold = !(v.balNow > 0); v.checkedAt = t; save(); }
  return { wallet, balance: bal, canVote: k.phase === 'voting' && bal > 0, phase: k.phase, voteLeftS: k.voteLeftS, voted: v ? { marketId: v.marketId, side: v.side, title: v.title, at: v.at, weight: liveWeight(v), sold: Boolean(v.sold) } : null, nonce, voteMessage: messageFor(l.pool, wallet, nonce) };
}
/** A holder's vote for this hour's stake: one per wallet, changeable until the vote closes, weight = balance (read again when the vote closes). */
export async function vote({ l, wallet, signature, message, marketId, side, client = jupClient(), deps = {} }) {
  const t0 = deps.now ? deps.now() : now(); const coin = ensureCoin(l); const r = ensureRound(coin, t0); save(); const k = roundClock(t0); if (k.phase !== 'voting') throw new Error(`Voting closed for this hour. The next vote opens in ${Math.ceil(k.nextInS / 60)} min.`);
  const s = String(side || '').toLowerCase(); if (!['yes', 'no'].includes(s)) throw new Error('Vote YES or NO.'); const id = String(marketId || ''); if (!id) throw new Error('Pick a market.');
  verify(l.pool, wallet, signature, message);
  const balanceOf = await balanceReader(deps); const bal = await balanceOf(l.mint, wallet); if (!(bal > 0)) throw new Error('You need to hold the coin to vote.');
  let m = load().candidates.list.find(x => x.marketId === id) || null; if (!m) { try { const j = await client.market(id); m = normalizeMarket(j?.data || j); } catch (e) { throw new Error(`That market could not be read on Jupiter: ${String(e?.message || e).slice(0, 100)}`); } }
  const why = marketOk(m, k.closesAt); if (why) throw new Error(`That market cannot take the stake: ${why}.`); const sw = sideOk(m, s); if (sw) throw new Error(`${sw}. Pick the other side or another market.`);
  const t = t0; r.votes[wallet] = { marketId: id, side: s, at: r.votes[wallet]?.at || t, changedAt: t, bal, balNow: bal, sold: false, checkedAt: t, title: m.title, eventTitle: m.eventTitle, image: m.image, closeTime: m.closeTime, yes: m.yes, no: m.no, outcomes: m.outcomes, sideName: sideName(m, s) }; save();
  const ty = tally(r.votes); return { ok: true, voters: ty.voters, leading: ty.winner ? { marketId: ty.winner.marketId, side: ty.winner.side, title: ty.winner.title, pct: ty.winner.pct } : null };
}
/** Re-read every voter's bag while the vote is open, so the live tally shows a sold vote as gone the moment the keeper looks (every tick), not only at the close. */
export async function refreshVoteWeights(l, coin, { deps = {}, t = now(), max = 200 } = {}) {
  const r = coin?.round; if (!r || !Object.keys(r.votes || {}).length) return 0; const balanceOf = await balanceReader(deps); let n = 0, changed = 0;
  for (const [wallet, v] of Object.entries(r.votes)) { if (n++ >= max) break; const nowB = await balanceOf(l.mint, wallet).catch(() => null); if (nowB == null) continue; const was = liveWeight(v); v.balNow = Math.min(nowB, num(v.bal)); v.sold = !(v.balNow > 0); v.checkedAt = t; if (liveWeight(v) !== was) changed++; }
  save(); return changed;
}
/** Weights at close: the balance now, capped at the balance when the vote was cast (a bag sold before the close does not count). */
async function weightsAtClose(l, votes, deps = {}) { const balanceOf = await balanceReader(deps); const w = {}; for (const [wallet, v] of Object.entries(votes)) { const nowB = await balanceOf(l.mint, wallet).catch(() => 0); w[wallet] = Math.min(nowB, num(v.bal)); } return w; }
/** The prize path: USDC that came back (already in the platform wallet) → the pair token → the coin's holder pot → paid with the next holder round. `deps` for tests. */
export async function routePrize(l, legs, { deps = {}, log = () => {} } = {}) {
  const L = typeof legs === 'number' ? { usdcRaw: BigInt(Math.floor(legs * 1e6)), jupRaw: 0n } : { usdcRaw: BigInt(legs?.usdcRaw || 0n), jupRaw: BigInt(legs?.jupRaw || 0n) }; const usd = Number(L.usdcRaw + L.jupRaw) / 1e6;
  if (!(usd > 0.01)) return { holdersUsd: 0, done: { usdc: true, jup: true } }; const md = await import('./modes.mjs'); const { platformKeypair, jupiterUsdPrice, USDC_MINT } = await import('./dbc.mjs');
  const swap = deps.swap || md.swapExactDetailed; const pay = deps.payHolderPot || (x => md.payPerpHolderPot(x)); const dec = l.quoteDecimals || 9; let q = 0n; const sigs = []; const done = { usdc: L.usdcRaw <= 0n, jup: L.jupRaw <= 0n }; let err = null;
  const plat = deps.platform || platformKeypair(); for (const [mint, raw, k] of [[USDC_MINT, L.usdcRaw, 'usdc'], [JUPUSD, L.jupRaw, 'jup']]) { if (raw <= 0n) continue; try { const r = await swap(mint, l.quoteMint, raw, plat); const got = BigInt(r?.out || 0n); if (got <= 0n) throw Object.assign(new Error(`prize swap (${k}) sent but proceeds not confirmed`), { sig: r?.sig || '' }); q += got; done[k] = true; if (r?.sig) sigs.push(r.sig); } catch (e) { err = err || e; } } /* each leg stands alone: one failed swap never blocks the other */
  if (q > 0n) { const st = md.readModeState(); const key = `${l.pool}#holders`; const ps = st[key] || { pendingRaw: '0', emptyRounds: 0, lastRunAt: 0, rounds: 0 }; st[key] = { ...ps, pendingRaw: (BigInt(ps.pendingRaw || '0') + q).toString() }; md.writeModeState(st); }
  const px = l.quoteMint === USDC_MINT ? 1 : await jupiterUsdPrice(l.quoteMint).catch(() => 0); const holdersUsd = Number(q) / 10 ** dec * (px || 0); if (q > 0n) log(`  🔮 ${l.symbol}: prize $${usd.toFixed(2)} → ${(Number(q) / 10 ** dec).toFixed(4)} ${l.quoteTicker} into the holder pot`);
  const round = q > 0n ? await pay(l) : null; if (err && q <= 0n) throw err; return { holdersUsd: holdersUsd || (done.usdc && done.jup ? usd : 0), quoteRaw: q.toString(), sig: sigs[0] || '', round, done, error: err ? String(err?.message || err) : '' };
}
/** Book a closed position and send its prize to the holders. The books are written BEFORE the prize is routed, so a failed swap is retried from `prizeOwedUsd`, never paid twice. */
async function settle(l, coin, pos, close, { log, deps, emit, recordPayout, t = now() }) {
  const closed = closePosition(pos, close, t); coin.positions = coin.positions.filter(p => p.id !== pos.id); coin.history = [closed, ...(coin.history || [])].slice(0, 60); const S = statsFor(coin, closed.paper);
  S.proceedsUsd = round2(num(S.proceedsUsd) + closed.proceedsUsd); /* ui.236 streak fire */ if (closed.how === 'won' || (closed.how === 'sold' && closed.pnlUsd >= 0)) coin.streak = num(coin.streak) + 1; else if (closed.how === 'lost' || closed.how === 'sold') coin.streak = 0; if (closed.how === 'won') { S.wins = num(S.wins) + 1; S.wonUsd = round2(num(S.wonUsd) + Math.max(0, closed.pnlUsd)); } else if (closed.how === 'lost') { S.losses = num(S.losses) + 1; S.lostUsd = round2(num(S.lostUsd) + closed.costUsd); } else if (closed.how === 'sold') { S.sold = num(S.sold) + 1; if (closed.pnlUsd >= 0) S.wonUsd = round2(num(S.wonUsd) + closed.pnlUsd); else S.lostUsd = round2(num(S.lostUsd) - closed.pnlUsd); }
  if (!closed.paper && closed.proceedsUsd > 0) coin.prizeOwedUsd = round2(num(coin.prizeOwedUsd) + closed.proceedsUsd); save();
  const label = closed.how === 'won' ? `won · ${closed.title} · ${closed.side.toUpperCase()} paid $${closed.proceedsUsd.toFixed(2)} on $${closed.costUsd.toFixed(2)}` : closed.how === 'lost' ? `lost · ${closed.title} · ${closed.side.toUpperCase()} · $${closed.costUsd.toFixed(2)} gone` : closed.how === 'refund' ? `refunded · ${closed.title} · market cancelled · $${closed.proceedsUsd.toFixed(2)} back` : `sold · ${closed.title} · ${closed.side.toUpperCase()} · ${closed.closeReason} · $${closed.proceedsUsd.toFixed(2)} on $${closed.costUsd.toFixed(2)}`;
  log(`  🔮 ${l.symbol}: ${label}${closed.paper ? ' · paper' : ''}`);
  recordPayout?.({ kind: 'note', pool: l.pool, mint: l.mint, symbol: l.symbol, quoteMint: l.quoteMint, quoteTicker: l.quoteTicker, mode: 'predict', amount: 0, claimed: 0, at: closed.closedAt, note: `Predict: ${label}${closed.paper ? ' · paper' : ''}`, predict: { how: closed.how, marketId: closed.marketId, side: closed.side, costUsd: closed.costUsd, proceedsUsd: closed.proceedsUsd, sig: closed.closeSig } });
  emit?.({ kind: 'predict', pool: l.pool, mint: l.mint, symbol: l.symbol, usd: closed.proceedsUsd, extra: { action: closed.how, title: closed.title, side: closed.side, costUsd: closed.costUsd, proceedsUsd: closed.proceedsUsd, pnlPct: closed.pnlPct, paper: closed.paper } });
  if (closed.paper) { S.paidHoldersUsd = round2(num(S.paidHoldersUsd) + closed.proceedsUsd); coin.history[0].paidHoldersUsd = closed.proceedsUsd; save(); return closed; }
  await payOwed(l, coin, { log, deps }); return closed;
}
/** Pay what the coin owes its holders from prizes that came back: collect the coin wallet's USDC to the platform wallet, then route it. Retried every tick until clean. */
async function payOwed(l, coin, { log = () => {}, deps = {} } = {}) {
  const v = venue();
  if (v.name !== 'paper') { try { const c = await v.collect(coin, { capUsd: num(coin.prizeOwedUsd) + 0.05 }); if (c.usd > 0) { coin.collectedUsd = round2(num(coin.collectedUsd) + c.usd); coin.lastCollectSig = c.sig; coin.prizeUsdcRaw = (BigInt(coin.prizeUsdcRaw || '0') + c.usdcRaw).toString(); coin.prizeJupRaw = (BigInt(coin.prizeJupRaw || '0') + c.jupRaw).toString(); save(); } } catch (e) { coin.lastError = `collect: ${String(e?.message || e).slice(0, 140)}`; coin.lastErrorAt = now(); save(); return; } } /* every stable in the coin wallet goes home first: a prize, a refund, change from an order */
  const legs = { usdcRaw: BigInt(coin.prizeUsdcRaw || '0'), jupRaw: BigInt(coin.prizeJupRaw || '0') }; const owed = num(coin.prizeOwedUsd); const have = Number(legs.usdcRaw + legs.jupRaw) / 1e6;
  if (!(have > 0.01)) { if (owed > 0.01 && v.name === 'paper') { coin.prizeOwedUsd = 0; save(); } return; } /* nothing collected yet (a claim still settling): the owed figure stays and the next tick tries again */
  try { const r = await routePrize(l, legs, { deps, log }); if (r.done.usdc) coin.prizeUsdcRaw = '0'; if (r.done.jup) coin.prizeJupRaw = '0'; const paid = r.holdersUsd || 0; coin.stats.paidHoldersUsd = round2(num(coin.stats.paidHoldersUsd) + paid); if (coin.history[0]) coin.history[0].paidHoldersUsd = round2(num(coin.history[0].paidHoldersUsd) + paid); coin.prizeOwedUsd = r.done.usdc && r.done.jup ? 0 : round2(Math.max(0, owed - paid)); coin.lastError = r.error ? `prize → holders (one leg): ${r.error.slice(0, 120)}` : ''; coin.lastErrorAt = r.error ? now() : 0; save(); }
  catch (e) { coin.lastError = `prize → holders: ${String(e?.message || e).slice(0, 140)}`; coin.lastErrorAt = now(); if (e?.sig) { coin.prizeStuck = [...(coin.prizeStuck || []), { at: now(), usd: have, sig: e.sig, err: String(e?.message || e).slice(0, 100) }].slice(-10); coin.prizeUsdcRaw = '0'; coin.prizeJupRaw = '0'; coin.prizeOwedUsd = 0; } save(); } /* a swap that was sent is never retried (it may have landed): it is on record with its signature */
}
/** Read the market a position sits on (live: the position too, for the claimable flag). */
async function markOf(coin, pos, client) { let m = null; try { const j = await client.market(pos.marketId); m = normalizeMarket(j?.data || j); } catch (e) { return { mark: null, err: String(e?.message || e).slice(0, 120) }; } const v = venueFor(pos); let lp = null; if (v.livePosition) lp = await v.livePosition(coin, pos, { client }); if (lp?.result && m && !m.result) m.result = String(lp.result).toLowerCase(); return { mark: m, lp }; }
/**
 * One keeper pass for a coin: close the vote and place the stake when the hour says so, then look after every open position.
 * `stakeRaw` is what the module parked for the stake (pair token, in the platform wallet); returns how much of it was used.
 * `deps`: { client, swapToUsdc(l, raw) → { usd, sig }, swap, payHolderPot, emit, recordPayout } for tests.
 */
export async function tick(l, { stakeRaw = 0n, quoteUsd = 0, log = () => {}, t = now(), deps = {}, placing = l.mode === 'predict' } = {}) {
  const coin = ensureCoin(l); const r = ensureRound(coin, t); const k = roundClock(t); const client = deps.client || jupClient(); const out = { usedRaw: 0n, placed: null, closed: [], actions: [] }; const v = venue(); const dec = l.quoteDecimals || 9;
  if (!coin.wallet && !deps.noWallet) { try { coin.wallet = (await coinKeypair(coin.pool)).publicKey.toBase58(); save(); } catch {} } /* derived from the master seed; the same address trades once the venue is live */
  const emit = deps.emit || (await import('./events.mjs')).emit; const recordPayout = deps.recordPayout || (await import('./ledger.mjs')).recordPayout;
  // 0. while the vote is open, every voter's bag is read again: a vote sold out from under shows as gone on the card within a tick
  if (k.phase === 'voting' && Object.keys(r.votes || {}).length) { try { const ch = await refreshVoteWeights(l, coin, { deps, t }); if (ch) log(`  🔮 ${l.symbol}: ${ch} vote weight(s) changed (bags sold or grown)`); } catch {} }
  // 1. the vote closed: place the stake on the holders' pick
  if (placing && k.phase === 'placing' && !r.result) {
    const w = Object.keys(r.votes).length ? await weightsAtClose(l, r.votes, deps) : {}; for (const [wallet, bal] of Object.entries(w)) { const v = r.votes[wallet]; if (v) { v.balNow = bal; v.sold = !(bal > 0); v.checkedAt = t; } } const ty = tally(r.votes, oracleWeights(l, w)); const stakeUsd = Number(stakeRaw) / 10 ** dec * quoteUsd; /* ui.236: the coin's oracle shapes the vote */
    if (!ty.winner) { r.result = { placed: false, voters: 0, total: 0, dropped: ty.dropped, why: ty.dropped ? `nobody voted (${ty.dropped} vote${ty.dropped === 1 ? '' : 's'} dropped: sold before the close)` : 'nobody voted' }; r.skipped = stakeRaw > 0n ? `no votes · $${stakeUsd.toFixed(2)} waits for the next hour` : 'no votes'; coin.stats.skipped = num(coin.stats.skipped) + 1; save(); log(`  🔮 ${l.symbol}: ${r.skipped}`); }
    else {
      // the heaviest pick that can be placed wins: a pick on a market that died meanwhile (decided, closed, a side at 100¢) is passed over, on record with why
      let pick = ty.winner, mark = null, readErr = '', why = ''; const passed = [];
      for (const cand of ty.picks.slice(0, 6)) { let mk = null; try { const j = await client.market(cand.marketId); mk = normalizeMarket(j?.data || j); } catch (e) { readErr = `market unreadable: ${String(e?.message || e).slice(0, 100)}`; break; } const w = mk ? (marketOk(mk, t) || sideOk(mk, cand.side)) : 'unknown market'; if (!w) { pick = cand; mark = mk; why = ''; break; } passed.push({ marketId: cand.marketId, side: cand.side, title: cand.title, pct: cand.pct, why: w }); pick = cand; why = w; }
      r.result = { marketId: pick.marketId, side: pick.side, sideName: pick.sideName, title: pick.title, eventTitle: pick.eventTitle, image: pick.image, closeTime: pick.closeTime, weight: pick.weight, pct: pick.pct, voters: ty.voters, total: ty.total, dropped: ty.dropped, placed: false, why: readErr || '', passed };
      if (passed.length && !readErr) log(`  🔮 ${l.symbol}: ${passed.length} heavier pick(s) passed over: ${passed.map(x => `${x.side.toUpperCase()} ${x.title} (${x.why})`).join('; ')}`);
      if (readErr) why = readErr; const capUsd = maxStakeUsdFor(l) * streakMult(coin.streak, Boolean(l.predictStreak)); const useUsd = Math.min(stakeUsd, capUsd); /* ui.236: preset ceiling x streak fire */
      let parkedUsdc = 0; if (v.name !== 'paper' && !coin.pendingOrder && !why) { try { parkedUsdc = round2(Math.max(0, (await v.parked(coin)) - num(coin.prizeOwedUsd))); } catch { parkedUsdc = num(coin.usdcParkedUsd); } coin.usdcParkedUsd = parkedUsdc; } /* read from the wallet: USDC or JupUSD a refund, change or a failed order left there, less any prize not yet gone home */
      if (why && !mark && num(r.tries) < 2) { r.tries = num(r.tries) + 1; r.result = null; save(); log(`  🔮 ${l.symbol}: ${why} · retried next tick`); }
      else if (why) { r.result.why = why; r.skipped = `${why} · the stake waits`; coin.stats.skipped = num(coin.stats.skipped) + 1; save(); log(`  🔮 ${l.symbol}: ${r.skipped}`); }
      else if (useUsd + parkedUsdc < PREDICT.minStakeUsd) { r.result.why = `stake $${(stakeUsd + parkedUsdc).toFixed(2)} is under Jupiter's $${PREDICT.minStakeUsd} minimum`; r.skipped = `${r.result.why} · it waits for the next hour`; coin.stats.skipped = num(coin.stats.skipped) + 1; save(); log(`  🔮 ${l.symbol}: ${r.skipped}`); }
      else {
        const fromWallet = v.name !== 'paper' && parkedUsdc >= 0.5 ? Math.min(parkedUsdc, capUsd) : 0; const fromStake = v.name === 'paper' ? useUsd : Math.min(useUsd, Math.max(0, capUsd - fromWallet)); /* what the wallet already holds (change, a refund, a JupUSD leftover) joins this hour's stake in one order */
        let useRaw = stakeUsd > 0 && fromStake >= 0.5 ? BigInt(Math.floor(Number(stakeRaw) * Math.min(1, fromStake / stakeUsd))) : 0n; let movedUsd = 0, swapped = 0, swapSig = '';
        try {
          let usd = useUsd;
          if (v.name !== 'paper') {
            const kp = await coinKeypair(coin.pool); coin.wallet = kp.publicKey.toBase58(); await ensureGas(kp);
            if (useRaw > 0n) { const sw = deps.swapToUsdc || (async (ll, raw) => { const md = await import('./modes.mjs'); const { platformKeypair, USDC_MINT } = await import('./dbc.mjs'); const q = await md.swapExactDetailed(ll.quoteMint, USDC_MINT, raw, platformKeypair()); return { usd: Number(q.out) / 1e6, sig: q.sig }; }); const s = await sw(l, useRaw); swapped = round2(s.usd); swapSig = s.sig; out.usedRaw = useRaw; if (!(swapped > 0)) throw new Error('the stake swapped to nothing'); const { platformKeypair } = await import('./dbc.mjs'); await moveUsdc(platformKeypair(), coin.wallet, BigInt(Math.floor(swapped * 1e6))); movedUsd = swapped; } /* the pair token is spent from here: the module's parked pot is reduced by the caller, and the USDC sits in the coin wallet whatever happens next */
            usd = round2(fromWallet + swapped); coin.usdcParkedUsd = round2(Math.max(0, parkedUsdc - fromWallet)); save(); if (usd < PREDICT.minStakeUsd * 0.98) throw new Error(`the stake came to $${usd.toFixed(2)} USDC in the coin wallet, under Jupiter's $${PREDICT.minStakeUsd} minimum`);
          }
          else out.usedRaw = useRaw; /* paper: committed, not spent */
          const fill = await v.place(coin, pick, usd, mark, { client }); const pos = bookFill(coin, { ...pick, eventId: mark.eventId }, { ...fill, sig: fill.sig || swapSig }, t); r.result.placed = true; r.placed = { id: pos.id, costUsd: pos.costUsd, contracts: pos.contracts, avgPrice: pos.avgPrice, sig: pos.sig }; { const S = statsFor(coin, pos.paper); S.placed = num(S.placed) + 1; S.stakedUsd = round2(num(S.stakedUsd) + pos.costUsd); } coin.lastError = ''; coin.lastErrorAt = 0; save();
          out.placed = pos; out.actions.push('placed'); log(`  🔮 ${l.symbol}: placed $${pos.costUsd.toFixed(2)} on ${pick.side.toUpperCase()} · ${pick.title} · ${pos.contracts.toFixed(2)} contracts @ ${pos.avgPrice.toFixed(2)} · ${ty.voters} voter(s), ${pick.pct.toFixed(0)}% of the weight${v.name === 'paper' ? ' · paper' : ''}`);
          recordPayout({ kind: 'predict', pool: l.pool, mint: l.mint, symbol: l.symbol, quoteMint: l.quoteMint, quoteTicker: l.quoteTicker, quoteUsd, mode: 'predict', amount: Number(useRaw) / 10 ** dec, claimed: 0, at: t, note: `stake $${pos.costUsd.toFixed(2)} on ${pick.side.toUpperCase()} · ${pick.title} · ${ty.voters} voter(s)${v.name === 'paper' ? ' · paper' : ''}`, predict: { marketId: pick.marketId, side: pick.side, costUsd: pos.costUsd, contracts: pos.contracts, avgPrice: pos.avgPrice, sig: pos.sig } });
          emit({ kind: 'predict', pool: l.pool, mint: l.mint, symbol: l.symbol, usd: pos.costUsd, extra: { action: 'placed', title: pick.title, side: pick.side, avgPrice: pos.avgPrice, voters: ty.voters, paper: v.name === 'paper' } });
        } catch (e) {
          const msg = String(e?.message || e).slice(0, 160); r.result.why = msg;
          if (e?.pending) { coin.pendingOrder = { ...e.pending, marketId: pick.marketId, side: pick.side, sideName: pick.sideName, title: pick.title, eventTitle: pick.eventTitle, image: pick.image, closeTime: pick.closeTime, eventId: mark?.eventId || '', voters: ty.voters, weight: pick.weight, at: t }; r.result.placed = true; r.result.why = ''; r.placed = { pending: true, sig: e.pending.sig, usd: e.pending.usd }; coin.lastError = ''; coin.lastErrorAt = 0; log(`  🔮 ${l.symbol}: ${msg}`); } /* not an error: the order is on chain, Jupiter's keeper fills it in its own time */
          else { coin.lastError = `place: ${msg}`; coin.lastErrorAt = t; }
          if (swapped > 0 && movedUsd === 0) { coin.stuckSwaps = [...(coin.stuckSwaps || []), { at: t, usd: swapped, sig: swapSig, err: msg }].slice(-10); log(`  🔮 ${l.symbol}: $${swapped.toFixed(2)} USDC from the stake swap is in the platform wallet, not the coin wallet (${msg}); on record under stuckSwaps`); } /* swapped but never moved: the USDC is safe in the platform wallet, on record for the operator */
          if (e?.pending) { /* booked above */ } else if (out.usedRaw > 0n || fromWallet > 0) { coin.usdcParkedUsd = round2(num(coin.usdcParkedUsd) + movedUsd + fromWallet); log(`  🔮 ${l.symbol}: place failed${movedUsd > 0 ? ' after the swap' : ''} · ${msg} · $${(movedUsd + fromWallet).toFixed(2)} USDC waits in the coin wallet and joins the next hour's stake`); } /* live: the USDC is in the coin wallet; the next placement spends it before moving more */
          else { r.tries = num(r.tries) + 1; if (r.tries < 3) r.result = null; log(`  🔮 ${l.symbol}: place failed · ${msg} · ${r.tries < 3 ? 'retried next tick' : 'the stake waits for the next hour'}`); } /* nothing was spent: try again, up to three times this hour */
          save();
        }
      }
    }
  }
  // 1a. live: what Jupiter lists for the coin wallet is the truth. A position the books miss is adopted (and a pending order it explains is booked)
  if (v.name !== 'paper' && coin.wallet && !deps.noAdopt) { try { const got = await adoptPositions(l, coin, { client, t, log }); for (const pos of got) { if (pos.attachedNow) { delete pos.attachedNow; out.actions.push('attached'); continue; } out.actions.push(pos.adopted ? 'adopted' : 'filled'); emit({ kind: 'predict', pool: l.pool, mint: l.mint, symbol: l.symbol, usd: pos.costUsd, extra: { action: 'placed', title: pos.title, side: pos.side, avgPrice: pos.avgPrice, voters: pos.voters || 0, paper: false, adopted: Boolean(pos.adopted) } }); } } catch {} }
  // 1b. an order Jupiter had not filled when we last looked
  if (coin.pendingOrder && v.name !== 'paper') { const po = coin.pendingOrder; try { let f = { status: '', contracts: 0, avg: 0, fees: 0, keys: [] }; try { f = fillOf(await client.orderStatus(po.orderPubkey)); } catch (e) { f.err = String(e?.message || e).slice(0, 100); }
      const resolved = await resolveFill(client, { orderPubkey: po.orderPubkey, positionPubkey: po.positionPubkey, usd: po.usd, px: num(po.px), fill: f, before: null, owner: coin.wallet, quote: po.quote || null, already: num(po.already) });
      const book = (fill, note) => { const pos = bookFill(coin, po, { ...fill, orderPubkey: po.orderPubkey, positionPubkey: po.positionPubkey, sig: po.sig }, t); { const S = statsFor(coin, false); S.placed = num(S.placed) + 1; S.stakedUsd = round2(num(S.stakedUsd) + pos.costUsd); } delete coin.pendingOrder; coin.lastError = ''; coin.lastErrorAt = 0; save(); out.actions.push('filled'); log(`  🔮 ${l.symbol}: order filled${note} · ${pos.contracts.toFixed(2)} contracts @ ${pos.avgPrice.toFixed(2)} · $${pos.costUsd.toFixed(2)}`); };
      if (resolved) book(resolved, resolved.source === 'order' ? '' : ` (${resolved.source})`);
      else if (f.status === 'failed' || t - po.at > 3600) { let have = 0; try { have = await v.parked(coin); } catch {} if (have >= po.usd * 0.9) { coin.usdcParkedUsd = round2(have); delete coin.pendingOrder; coin.lastError = `order ${po.orderPubkey.slice(0, 8)}… ${f.status || 'never filled'}: $${have.toFixed(2)} waits in the coin wallet and goes first next hour`; coin.lastErrorAt = t; save(); log(`  🔮 ${l.symbol}: ${coin.lastError}`); } else book({ costUsd: po.usd, contracts: po.usd / (num(po.px) > 0 ? num(po.px) : 0.5), avgPrice: num(po.px) > 0 ? num(po.px) : 0.5, unverified: true }, ' (by the wallet: the money left, so the order filled; refined from the position on the next read)'); } /* the wallet is the authority: money gone = filled, money there = not filled */
      else { coin.lastPendingCheck = { at: t, status: f.status, keys: f.keys, err: f.err || '' }; save(); } } catch (e) { coin.lastError = `order status: ${String(e?.message || e).slice(0, 120)}`; coin.lastErrorAt = t; save(); } }
  // 2. every open position: mark it, and act on the policy
  for (const pos of [...coin.positions]) {
    if (pos.status !== 'open') continue; const { mark, lp, err } = await markOf(coin, pos, client); if (!mark) { pos.lastMarkErr = err || 'no market data'; continue; }
    const d = decide(pos, mark); const cur = coin.positions.find(p => p.id === pos.id); if (!cur) continue;
    if (d.value != null) { cur.lastValue = round2(lp?.valueUsd > 0 ? lp.valueUsd : d.value); cur.lastPnlPct = cur.costUsd > 0 ? ((cur.lastValue - cur.costUsd) / cur.costUsd) * 100 : 0; cur.lastSell = d.sell; cur.lastMarkAt = t; cur.marks = [...(cur.marks || []), { t, p: cur.lastPnlPct }].slice(-48); } delete cur.lastMarkErr;
    if (lp && lp.contracts > 0 && coin.positions.filter(p => p.status === 'open' && p.positionPubkey && p.positionPubkey === cur.positionPubkey).length === 1 && (cur.unverified || Math.abs(lp.contracts - cur.contracts) / Math.max(cur.contracts, 1e-9) > 0.02)) { const dCost = (lp.costUsd > 0 ? lp.costUsd : cur.costUsd) - cur.costUsd; cur.contracts = lp.contracts; if (lp.costUsd > 0) cur.costUsd = round2(lp.costUsd); cur.avgPrice = lp.avgPrice > 0 ? lp.avgPrice : cur.costUsd / lp.contracts; cur.unverified = false; { const S = statsFor(coin, false); S.stakedUsd = round2(num(S.stakedUsd) + dCost); } } /* Jupiter's position record is the authority on what was filled */
    cur.marketStatus = mark.status; cur.marketResult = mark.result;
    if (lp && !cur.paper && !cur.sellSig && !(lp.contracts > 0) && !lp.claimed && !lp.claimable && mark.status === 'open') { const parked = num(coin.usdcParkedUsd) + num(coin.prizeOwedUsd); let got = 0; try { const nowB = await venueFor(cur).stables(coin); got = Math.max(0, Number(BigInt(nowB.usdc) + BigInt(nowB.jup)) / 1e6 - parked); } catch {} await settle(l, coin, cur, { how: 'sold', proceedsUsd: round2(got), sig: '', reason: 'closed on Jupiter outside this keeper (by hand); proceeds read from the wallet', paper: false }, { log, deps, emit, recordPayout, t }); out.closed.push('sold'); continue; } /* the account is empty and the market is still open: somebody sold it from the wallet; the books follow the wallet */
    if (lp?.claimed && lp.claimedUsd > 0 && d.action !== 'lost') { await settle(l, coin, cur, { how: 'won', proceedsUsd: lp.claimedUsd, reason: 'claimed by Jupiter for us', paper: false }, { log, deps, emit, recordPayout, t }); out.closed.push('won'); continue; } /* Jupiter auto-claims after 24 h */
    try {
      const pv = venueFor(cur); if (!cur.paper && pv.name !== 'paper' && !cur.positionPubkey) { cur.lastMarkErr = 'no position account on record yet: waiting for the wallet listing to name it'; save(); continue; } /* a live position without its account cannot be sold or claimed; adoptPositions attaches it from the wallet listing */
      if (!cur.paper && cur.sellSig && pv.name !== 'paper') { /* a sell went out on an earlier tick: follow it up, never send another. Jupiter fills a sell in its own time; the proceeds land in the wallet as JupUSD */
        const emptied = lp ? !(lp.contracts > 0) : false; if (!emptied && t - num(cur.sellAt) < 1800) { cur.lastMarkErr = 'sell order sent, waiting for Jupiter to fill it'; save(); continue; }
        if (emptied) { let got = 0; try { const nowB = await pv.stables(coin); const b0 = cur.sellBefore || { usdc: '0', jup: '0' }; got = Math.max(0, Number(BigInt(nowB.usdc) + BigInt(nowB.jup) - BigInt(b0.usdc) - BigInt(b0.jup)) / 1e6); } catch {} await settle(l, coin, cur, { how: 'sold', proceedsUsd: got, sig: cur.sellSig, reason: `${cur.sellReason || 'sold'} (filled after the order)`, paper: false }, { log, deps, emit, recordPayout, t }); out.closed.push('sold'); continue; }
        const ageMin = Math.round((t - num(cur.sellAt)) / 60); delete cur.sellSig; delete cur.sellAt; delete cur.sellBefore; log(`  🔮 ${l.symbol}: the sell sent ${ageMin} min ago never filled and the position still holds its contracts; a new one goes out if the policy still says so`); }
      if (d.action === 'sell') { const s = await pv.sell(coin, cur, mark, { client });
        if (s.emptied) { const parked = num(coin.usdcParkedUsd) + num(coin.prizeOwedUsd); let got = 0; try { const nowB = await pv.stables(coin); got = Math.max(0, Number(BigInt(nowB.usdc) + BigInt(nowB.jup)) / 1e6 - parked); } catch {} await settle(l, coin, cur, { how: 'sold', proceedsUsd: round2(got), sig: '', reason: 'closed on Jupiter outside this keeper (by hand, or an earlier sell that filled); proceeds read from the wallet', paper: false }, { log, deps, emit, recordPayout, t }); out.closed.push('sold'); continue; } /* nothing left in the account: what the wallet holds beyond the parked stake is the prize */
        if (s.pendingFill) { cur.sellSig = s.sig; cur.sellAt = t; cur.sellBefore = s.before || null; cur.sellReason = d.reason; cur.lastMarkErr = 'sell order sent, waiting for Jupiter to fill it'; save(); continue; } await settle(l, coin, cur, { how: 'sold', proceedsUsd: s.proceedsUsd, sig: s.sig, reason: d.reason, paper: s.paper }, { log, deps, emit, recordPayout, t }); out.closed.push('sold'); }
      else if (d.action === 'claim') { const c = await pv.claim(coin, cur, { client }); await settle(l, coin, cur, { how: 'won', proceedsUsd: c.noClaim && !(c.proceedsUsd > 0) ? cur.contracts : c.proceedsUsd, sig: c.sig, reason: d.reason, paper: c.paper }, { log, deps, emit, recordPayout, t }); out.closed.push('won'); }
      else if (d.action === 'lost') { await settle(l, coin, cur, { how: 'lost', proceedsUsd: 0, reason: d.reason, paper: pv.name === 'paper' }, { log, deps, emit, recordPayout, t }); out.closed.push('lost'); }
      else if (d.action === 'refund') { const rf = await pv.refund(coin, cur); await settle(l, coin, cur, { how: 'refund', proceedsUsd: rf.proceedsUsd, sig: rf.sig, reason: d.reason, paper: rf.paper }, { log, deps, emit, recordPayout, t }); out.closed.push('refund'); }
      else save();
    } catch (e) { const rl = e?.status === 429 || /429|too many requests/i.test(String(e?.message || e)); cur.lastMarkErr = rl ? `${d.action}: Jupiter is rate-limiting us; tried again next tick` : `${d.action}: ${String(e?.message || e).slice(0, 120)}`; if (!rl) { coin.lastError = cur.lastMarkErr; coin.lastErrorAt = t; } save(); log(`  🔮 ${l.symbol}: ${cur.lastMarkErr}`); }
  }
  // 3. anything still owed to the holders (a prize whose swap failed last time)
  if (num(coin.prizeOwedUsd) > 0.01) await payOwed(l, coin, { log, deps });
  save(); return out;
}

// ---------------------------------------------------------------- public views
/** The coin page card. `stakeRaw`/`quoteUsd` come from the module state (the parked stake). */
export function publicCoin(l, { stakeRaw = '0', quoteUsd = 0, t = now() } = {}) {
  const c = coinState(l.pool); const k = roundClock(t); const dec = l.quoteDecimals || 9; const stakeUsd = Number(BigInt(stakeRaw || '0')) / 10 ** dec * quoteUsd;
  const r = c?.round && c.round.slot === k.slot ? c.round : null; const ty = r ? tally(r.votes) : { picks: [], winner: null, total: 0, voters: 0 };
  const cands = candidateList('all', 80);
  return { enabled: PREDICT.enabled, live: PREDICT.live, paper: !PREDICT.live, venue: c?.venue || venue().name, category: 'all', wallet: c?.wallet || '', lastError: c?.lastError || '', lastErrorAt: num(c?.lastErrorAt),
    clock: { ...k, roundMin: PREDICT.roundMin, voteMin: PREDICT.voteMin }, stake: { raw: String(stakeRaw || '0'), usd: round2(stakeUsd), minUsd: PREDICT.minStakeUsd, maxUsd: PREDICT.maxStakeUsd, usdcParkedUsd: num(c?.usdcParkedUsd) },
    round: r ? { slot: r.slot, opensAt: r.opensAt, closesAt: r.closesAt, voters: ty.voters, dropped: ty.dropped || 0, total: ty.total, picks: ty.picks.slice(0, 8).map(p => { const cm = cands.list.find(x => x.marketId === p.marketId) || load().candidates.list.find(x => x.marketId === p.marketId); const blocked = cm ? (marketOk(cm, k.closesAt) || sideOk(cm, p.side)) : ''; return { marketId: p.marketId, side: p.side, sideName: p.sideName || p.side.toUpperCase(), title: p.title, eventTitle: p.eventTitle, image: p.image, closeTime: p.closeTime, weight: p.weight, voters: p.voters, pct: p.pct, blocked }; }), result: r.result, placed: r.placed, skipped: r.skipped || '' } : { slot: k.slot, opensAt: k.opensAt, closesAt: k.closesAt, voters: 0, total: 0, picks: [], result: null, placed: null, skipped: '', dropped: 0 },
    candidates: cands.list, candidatesAt: cands.at, candidatesError: cands.error, candidatesOpen: cands.open, candidatesAll: cands.all, candidatesDiag: cands.diag, pendingOrder: c?.pendingOrder ? { title: c.pendingOrder.title, side: c.pendingOrder.side, usd: c.pendingOrder.usd, sig: c.pendingOrder.sig, at: c.pendingOrder.at, orderPubkey: c.pendingOrder.orderPubkey || '', lastCheck: c.lastPendingCheck || null } : null,
    jupiterUrl: c?.wallet ? `https://jup.ag/portfolio/${c.wallet}` : '',
    positions: (c?.positions || []).filter(p => !(PREDICT.live && p.paper)).map(p => ({ id: p.id, marketId: p.marketId, eventId: p.eventId, title: p.title, eventTitle: p.eventTitle, image: p.image, side: p.side, sideName: p.sideName || '', unverified: Boolean(p.unverified), adopted: Boolean(p.adopted), adds: (p.adds || []).length, closeTime: p.closeTime, openedAt: p.openedAt, costUsd: p.costUsd, contracts: p.contracts, avgPrice: p.avgPrice, value: num(p.lastValue), pnlPct: num(p.lastPnlPct), sell: num(p.lastSell), markAt: num(p.lastMarkAt), marketStatus: p.marketStatus || 'open', sig: p.sig, positionPubkey: p.positionPubkey, paper: Boolean(p.paper), voters: p.voters, spark: (p.marks || []).map(x => x.p), err: p.lastMarkErr || '', slAt: round2(p.costUsd * (1 - PREDICT.slPct / 100)), tpAt: round2(p.costUsd * (1 + PREDICT.tpPct / 100)), maxPayout: round2(p.contracts) })),
    history: (c?.history || []).filter(h => !(PREDICT.live && h.paper)).slice(0, 12).map(h => ({ id: h.id, title: h.title, eventTitle: h.eventTitle, image: h.image, side: h.side, how: h.how, reason: h.closeReason || '', costUsd: h.costUsd, proceedsUsd: h.proceedsUsd, pnlUsd: h.pnlUsd, pnlPct: h.pnlPct, openedAt: h.openedAt, closedAt: h.closedAt, sig: h.sig, closeSig: h.closeSig, paper: Boolean(h.paper), paidHoldersUsd: num(h.paidHoldersUsd) })),
    rounds: (c?.rounds || []).slice(-12).reverse(), stats: (() => { const S = PREDICT.live ? c?.stats : (c?.paperStats || c?.stats); return { rounds: num(c?.stats?.rounds), placed: num(S?.placed), skipped: num(c?.stats?.skipped), stakedUsd: num(S?.stakedUsd), proceedsUsd: num(S?.proceedsUsd), wonUsd: num(S?.wonUsd), lostUsd: num(S?.lostUsd), wins: num(S?.wins), losses: num(S?.losses), sold: num(S?.sold), paidHoldersUsd: num(S?.paidHoldersUsd), prizeOwedUsd: num(c?.prizeOwedUsd), paperPlaced: num(c?.paperStats?.placed), paperPaidUsd: num(c?.paperStats?.paidHoldersUsd) }; })(),
    policy: { stakeBps: stakeBpsFor(l), slPct: PREDICT.slPct, tpPct: PREDICT.tpPct, minStakeUsd: PREDICT.minStakeUsd, maxStakeUsd: maxStakeUsdFor(l), minCloseMin: PREDICT.minCloseMin, maxCloseDays: PREDICT.maxCloseDays, categories: CATEGORIES, preset: stakePresetFor(l), oracle: oracleModeFor(l), streakOn: Boolean(l?.predictStreak) }, streak: num(c?.streak) };
}
/** The coin row's module block (sync, no reads beyond the state file): what rides, what the vote says, what has been paid. */
export function summary(pool, { parkedRaw = '0', quoteUsd = 0, quoteDecimals = 9 } = {}) { const statsOf = c => (PREDICT.live ? c?.stats : (c?.paperStats || c?.stats));
  const c = coinState(pool); const k = roundClock(); const open = (c?.positions || []).filter(p => p.status === 'open' && !(PREDICT.live && p.paper)); const r = c?.round && c.round.slot === k.slot ? c.round : null; const ty = r ? tally(r.votes) : null;
  return { phase: k.phase, voteLeftS: k.voteLeftS, nextInS: k.nextInS, closesAt: k.closesAt, nextAt: k.nextAt, stakeUsd: round2(Number(BigInt(String(parkedRaw || '0'))) / 10 ** quoteDecimals * quoteUsd), voters: ty?.voters || 0, leading: ty?.winner ? { title: ty.winner.title, side: ty.winner.side, pct: ty.winner.pct } : null, open: open.length, ridingUsd: round2(open.reduce((a, p) => a + num(p.lastValue), 0)), stakedUsd: round2(open.reduce((a, p) => a + p.costUsd, 0)), pick: open[0] ? { title: open[0].title, side: open[0].side, pnlPct: num(open[0].lastPnlPct), closeTime: open[0].closeTime } : null, wins: num(statsOf(c)?.wins), losses: num(statsOf(c)?.losses), sold: num(statsOf(c)?.sold), paidHoldersUsd: num(statsOf(c)?.paidHoldersUsd), paper: !PREDICT.live, lastError: c?.lastError || '' };
}
/** Every Predict coin, for the lists: what is riding right now and what has been paid. */
export function board(marketRow) { const st = load(); const t = now(); return Object.values(st.coins).map(c => { const m = marketRow?.(c.pool); const open = (c.positions || []).filter(p => p.status === 'open' && !(PREDICT.live && p.paper)); return { pool: c.pool, mint: c.mint, symbol: c.symbol, name: m?.name || c.symbol, image: m?.image || '', route: m?.route || `/t/${c.mint}`, quoteTicker: m?.quoteTicker || '', paper: c.venue === 'paper', open: open.length, riding: round2(open.reduce((a, p) => a + num(p.lastValue), 0)), staked: round2(open.reduce((a, p) => a + p.costUsd, 0)), pick: open[0] ? { title: open[0].title, side: open[0].side, pnlPct: num(open[0].lastPnlPct) } : null, wins: num((PREDICT.live ? c.stats : (c.paperStats || c.stats))?.wins), losses: num((PREDICT.live ? c.stats : (c.paperStats || c.stats))?.losses), paidHoldersUsd: num((PREDICT.live ? c.stats : (c.paperStats || c.stats))?.paidHoldersUsd), voters: c.round && c.round.slot === roundClock(t).slot ? Object.keys(c.round.votes || {}).length : 0 }; }).sort((a, b) => b.paidHoldersUsd - a.paidHoldersUsd || b.riding - a.riding); }
/** '' when the coin can leave Predict, else why not (an open position is looked after by the keeper until it settles; nothing blocks). */
export function moduleChangeBlocked() { return ''; }
