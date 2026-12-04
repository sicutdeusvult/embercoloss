// 🔵 POLY (ui.284) · The Polymarket desk, read by an agent. Ember's $POLY coin gets a tab: the markets that matter on Polymarket right now, the
// signals behind each one (price moves, volume spikes, whale trades, a close coming), a brief per market written by Claude (direction, confidence,
// why, what to watch, the news behind it, with sources), and alerts the page can turn into browser notifications per market.
//
// DATA. Polymarket's public read APIs, no key, no wallet (docs.polymarket.com, Polymarket/agent-skills):
//   Gamma    https://gamma-api.polymarket.com   /events?active=true&closed=false&order=volume24hr   /comments?parent_entity_type=Event   /public-search?q=
//   CLOB     https://clob.polymarket.com        POST /midpoints  POST /last-trades-prices  (batch, up to 500 token ids)
//   Data v2  https://data-api.polymarket.com    /v2/prices-history?token_id=  /v2/trades?condition=  /v2/holders?condition=  /v2/oi?condition=a,b
//                                               /v2/leaderboard?time_period=day  /v2/resolutions?condition=     (v1 retires 2026-10-24: v2 only here)
//   Every payload of the Data API v2 is wrapped in `data`; prices and ids are strings; outcomePrices / clobTokenIds are JSON-encoded strings;
//   a Protocol V2 market carries `positionIds` instead of clobTokenIds (the raw APIs still call the parameter token_id).
// AGENT. The Anthropic Messages API (POLY_AGENT_KEY, or METSUMI_API_KEY / ANTHROPIC_API_KEY; POLY_AGENT_MODEL, default claude-sonnet-5-5; 🧠 ui.288: thinking at
//   the model's lowest setting and effort low unless POLY_AGENT_THINKING / POLY_AGENT_EFFORT say otherwise, so the output budget is the answer), the web search
//   server tool for the news behind a market when POLY_AGENT_SEARCH=1 (billed per search by Anthropic; max 2 per brief). POLY_AGENT_MOCK=1 rehearses
//   with canned briefs, free, never in production. Without a key the desk still runs: markets, signals and alerts come from the data alone.
// LOOP. `startPolyLoop` refreshes the desk every POLY_REFRESH_MINUTES (2) and re-briefs a market every POLY_BRIEF_MINUTES (30), or at once when a
//   signal fires. The desk is snapshotted to `.data/poly-desk.json` so a restart serves the last one. Pure functions carry the reading of the
//   data (`parseMarket`, `signalsOf`, `heatOf`, `alertsBetween`, `parseBrief`); `_deps.fetch` is the seam for the suite and the demo.
import fs from 'node:fs';
import path from 'node:path';
import { readJsonSafe, atomicWrite } from './fsutil.mjs';
import { emit } from './events.mjs';

const on = v => /^(1|true|yes|on)$/i.test(String(v || ''));
export const POLY = {
  mint: () => String(process.env.POLY_MINT || 'xNoQpdhmPPKhTmwDTP9PjmBBKV46RGBTzTJGSmawUQT').trim(),
  enabled: () => !on(process.env.POLY_AGENT_OFF),
  key: () => String(process.env.POLY_AGENT_KEY || process.env.METSUMI_API_KEY || process.env.ANTHROPIC_API_KEY || '').trim(),
  model: () => String(process.env.POLY_AGENT_MODEL || 'claude-sonnet-5-5').trim(),
  modelRoutine: () => String(process.env.POLY_AGENT_MODEL_ROUTINE || 'claude-haiku-5-5').trim(), /* 💸 ui.285: the routine re-brief of a market nothing much happened to */
  apiUrl: () => String(process.env.POLY_AGENT_URL || 'https://api.anthropic.com/v1/messages').trim(),
  mock: () => on(process.env.POLY_AGENT_MOCK),
  search: () => on(process.env.POLY_AGENT_SEARCH),
  searchMax: () => Math.max(0, Math.min(5, Number(process.env.POLY_AGENT_SEARCHES || 1))),
  searchHeat: () => Math.max(0, Math.min(100, Number(process.env.POLY_SEARCH_HEAT || 60))), /* a brief searches the web only on a market this hot, or when a signal fired */
  watch: () => Math.max(6, Math.min(60, Number(process.env.POLY_WATCH || 24))),
  sports: () => on(process.env.POLY_SPORTS), /* 🔵 ui.286: sports and esports lines (spreads, totals, moneylines) are most of Polymarket's volume and none of its news; off by default */
  refreshMin: () => Math.max(1, Number(process.env.POLY_REFRESH_MINUTES || 2)),
  briefMin: () => Math.max(5, Number(process.env.POLY_BRIEF_MINUTES || 60)),
  briefTop: () => Math.max(1, Number(process.env.POLY_BRIEF_TOP || 12)), /* the hottest N get the regular cadence; the tail waits briefTailMin */
  briefTailMin: () => Math.max(30, Number(process.env.POLY_BRIEF_TAIL_MINUTES || 180)),
  briefsPerRefresh: () => Math.max(1, Number(process.env.POLY_BRIEFS_PER_REFRESH || 2)),
  rebriefMin: () => Math.max(5, Number(process.env.POLY_REBRIEF_MINUTES || 60)), /* a signal re-briefs a market at most this often */
  signalMove: () => Math.max(0.02, Number(process.env.POLY_SIGNAL_MOVE || 0.08)), /* the 1h move (in probability) that re-briefs at once */
  unchangedMove: () => Math.max(0, Number(process.env.POLY_UNCHANGED_MOVE || 0.02)), /* under this move since the last brief, with no new whale, the brief stands and no call is made */
  dailyBriefs: () => Math.max(0, Number(process.env.POLY_DAILY_BRIEFS || 240)), dailySearches: () => Math.max(0, Number(process.env.POLY_DAILY_SEARCHES || 120)), dailyAsks: () => Math.max(0, Number(process.env.POLY_DAILY_ASKS || 200)), /* hard ceilings per UTC day; 0 = none */
  whaleUsd: () => Math.max(500, Number(process.env.POLY_WHALE_USD || 5000)),
  thinking: () => String(process.env.POLY_AGENT_THINKING || 'off').trim().toLowerCase(), /* 🧠 ui.288: off = the lowest thinking setting the model accepts; on = the model's default (adaptive on Claude 5.x, billed as output) */
  effort: () => String(process.env.POLY_AGENT_EFFORT || 'low').trim().toLowerCase(), /* 🧠 ui.288: output_config.effort on the models that take it: low = terse, the cheapest; medium / high for deeper reads */
  thinkRoom: () => Math.max(0, Number(process.env.POLY_THINK_ROOM || 1200)), /* output tokens added for a model whose thinking cannot be turned off (Opus 5.5, Fable, Mythos) */
  gamma: 'https://gamma-api.polymarket.com', clob: 'https://clob.polymarket.com', data: 'https://data-api.polymarket.com',
};
export const _deps = { fetch: (...a) => globalThis.fetch(...a), now: () => Math.floor(Date.now() / 1000) };
const deskFile = () => path.resolve(process.env.POLY_DESK_FILE || path.join(path.dirname(path.resolve(process.env.SOLANA_LAUNCHES_FILE || '.data/solana-launches.json')), 'poly-desk.json'));
const jsonArr = v => { if (Array.isArray(v)) return v; try { const j = JSON.parse(String(v || '[]')); return Array.isArray(j) ? j : []; } catch { return []; } };
const n = v => { const x = Number(v); return Number.isFinite(x) ? x : 0; };
const r2 = v => Math.round(v * 100) / 100; const r4 = v => Math.round(v * 10_000) / 10_000;
const clip = (s, k = 200) => String(s || '').replace(/\s+/g, ' ').trim().slice(0, k);
/** 🧠 ui.288: the citation tags a web search turn writes into its text (cite tags with an index, wrapped around a sentence) go; the words stay. Pure. */
export const stripCites = s => String(s || '').replace(/<cite\b[^>]*>/gi, '').replace(/<\/cite>/gi, '');
/** 🧠 ui.288: the `thinking` field for a model. Claude 5.x models think before they answer unless told not to; the thinking is billed as output and
 *  counts against max_tokens, so a 400-token question came back as thinking only ("the model answered empty (max_tokens)"). Each model has its own
 *  lowest setting: Sonnet 5.5 takes `between_tools` (it rejects `disabled`), Haiku 5.5, Sonnet 5 and Opus 5 take `disabled` (at effort high or below),
 *  Opus 5.5, Fable and Mythos cannot turn it off (they get room instead), the 4.x models are off already. Null = send nothing. Pure. */
export function thinkingFor(model, mode = POLY.thinking()) {
  const id = String(model || '').toLowerCase(); if (mode !== 'off') return null;
  if (/sonnet-5-5/.test(id)) return { type: 'between_tools' };
  if (/haiku-5-5|sonnet-5(?!-5)|opus-5(?!-5)/.test(id)) return { type: 'disabled' };
  return null;
}
/** The models that take `output_config.effort` (Claude 4.5 Opus, 4.6 and later); the value sent, or null. Pure. */
export function effortFor(model, effort = POLY.effort()) {
  const id = String(model || '').toLowerCase(); if (!['low', 'medium', 'high', 'xhigh', 'max'].includes(effort)) return null;
  return /fable|mythos|opus-4-[5-8]|opus-5|sonnet-4-6|sonnet-5|haiku-5/.test(id) ? effort : null;
}
/** The output tokens to add when the model will think whatever we send (a 5.x model with thinking left on). Pure. */
export const thinkRoomFor = (model, mode = POLY.thinking()) => (thinkingFor(model, mode) === null && /-5-|-5$|fable|mythos/.test(String(model || '').toLowerCase()) ? POLY.thinkRoom() : 0);
/** What a model refused (a 400 naming `thinking` or `output_config`): remembered per model so the next call does not pay for the same refusal. */
export const _quirks = new Map(); const quirksOf = model => { if (!_quirks.has(model)) _quirks.set(model, { noThinking: false, noEffort: false }); return _quirks.get(model); };

// ---------------------------------------------------------------- reading Polymarket (pure)
/** One Gamma market (inside an event) as the desk keeps it. Pure. */
export function parseMarket(m, ev = {}) {
  const outcomes = jsonArr(m.outcomes).map(String); const prices = jsonArr(m.outcomePrices).map(n); const tokens = jsonArr(m.clobTokenIds).map(String); const positions = Array.isArray(m.positionIds) ? m.positionIds.map(String) : jsonArr(m.positionIds).map(String);
  const yesIdx = Math.max(0, outcomes.findIndex(o => /^yes$/i.test(o))); const assets = m.version === 'v2' && positions.length ? positions : tokens;
  const yes = n(prices[yesIdx] ?? m.lastTradePrice ?? 0.5);
  return { id: String(m.id || ''), conditionId: String(m.conditionId || ''), question: clip(m.question || ev.title || '', 240), slug: String(m.slug || ''), eventId: String(ev.id || m.eventId || ''), eventSlug: String(ev.slug || ''), eventTitle: clip(ev.title || '', 200), image: String(m.image || ev.image || ev.icon || ''), icon: String(m.icon || ev.icon || ''),
    outcomes, prices: prices.map(r4), yes: r4(yes), yesAsset: String(assets[yesIdx] || ''), noAsset: String(assets[yesIdx === 0 ? 1 : 0] || ''), version: String(m.version || 'v1'), negRisk: Boolean(m.negRisk || ev.negRisk),
    volume24h: r2(n(m.volume24hr)), volume: r2(n(m.volumeNum ?? m.volume)), volume1wk: r2(n(m.volume1wk ?? ev.volume1wk)), liquidity: r2(n(m.liquidityNum ?? m.liquidity)), openInterest: r2(n(m.openInterest)), bestBid: r4(n(m.bestBid)), bestAsk: r4(n(m.bestAsk)), spread: r4(n(m.spread)), lastTrade: r4(n(m.lastTradePrice)), change24h: r4(n(m.oneDayPriceChange)),
    endDate: String(m.endDateIso || m.endDate || ev.endDate || ''), startDate: String(m.startDateIso || m.startDate || ev.startDate || ''), active: m.active !== false, closed: Boolean(m.closed), acceptingOrders: m.acceptingOrders !== false, tags: (ev.tags || []).map(t => String(t.slug || t.label || t)).slice(0, 6), category: clip(ev.category || ev.tags?.[0]?.label || '', 40), commentCount: n(ev.commentCount),
    url: `https://polymarket.com/event/${ev.slug || m.slug || ''}` };
}
const SPORT_TAGS = new Set(['sports', 'esports', 'nba', 'nfl', 'mlb', 'nhl', 'wnba', 'ncaa', 'ncaab', 'ncaaf', 'soccer', 'football', 'tennis', 'mma', 'ufc', 'boxing', 'cricket', 'golf', 'f1', 'formula-1', 'nascar', 'lol', 'league-of-legends', 'cs2', 'csgo', 'counter-strike', 'dota', 'dota-2', 'valorant', 'epl', 'premier-league', 'la-liga', 'serie-a', 'bundesliga', 'ligue-1', 'ucl', 'champions-league', 'mls', 'rugby', 'baseball', 'basketball', 'hockey', 'olympics', 'games']);
const SPORT_LINE = /\b(O\/U|Over\/Under|Spread:|Game Handicap|Handicap|Moneyline|Total Maps|\(BO\d\)|\(\+?-?\d+(?:\.\d+)?\)|\bvs\.?\s)/i;
/** A sports or esports event: by its tags, its game id, or a line-shaped question. Pure. */
export const isSportsEvent = ev => { if (ev?.gameId || ev?.sportsMarketType) return true; const tags = (ev?.tags || []).map(t => String(t?.slug || t?.label || t).toLowerCase()); if (tags.some(t => SPORT_TAGS.has(t))) return true; if ((ev?.markets || []).some(m => m?.sportsMarketType || m?.gameStartTime)) return true; const known = CATEGORY_TAGS.some(([, keys]) => tags.some(t => keys.includes(t))); return !known && SPORT_LINE.test(String(ev?.title || '')); /* a line-shaped title with no other category is a game */ };
const CATEGORY_TAGS = [['politics', ['politics', 'elections', 'election', 'us-politics', 'world', 'geopolitics', 'trump', 'congress', 'senate', 'white-house', 'uk', 'europe', 'middle-east', 'war', 'ukraine', 'israel', 'china']], ['crypto', ['crypto', 'bitcoin', 'ethereum', 'solana', 'btc', 'eth', 'sol', 'defi', 'memecoins', 'stablecoins']], ['business', ['business', 'economy', 'fed', 'macro', 'stocks', 'earnings', 'ipo', 'companies', 'finance', 'inflation', 'rates', 'tariffs']], ['tech', ['tech', 'ai', 'science', 'space', 'openai', 'spacex', 'apple', 'tesla', 'nvidia']], ['culture', ['pop-culture', 'culture', 'entertainment', 'movies', 'music', 'tv', 'awards', 'oscars', 'celebrities', 'gaming']]];
/** The desk's category of a market, from its event's tags. Pure. */
export function categoryOf(ev) { const tags = (ev?.tags || []).map(t => String(t?.slug || t?.label || t).toLowerCase()); if (isSportsEvent(ev)) return 'sports'; for (const [cat, keys] of CATEGORY_TAGS) if (tags.some(t => keys.includes(t))) return cat; return 'other'; }
/** The desk's pick from a page of events: every market of every event, open and trading, by 24h volume; sports out unless POLY_SPORTS. Pure. */
export function pickMarkets(events, { watch = POLY.watch(), sports = POLY.sports() } = {}) {
  const out = [];
  for (const ev of events || []) { if (!sports && isSportsEvent(ev)) continue; const category = categoryOf(ev); for (const m of ev.markets || []) { if (m.closed || m.active === false || m.acceptingOrders === false) continue; const p = parseMarket(m, ev); if (!p.conditionId || !p.yesAsset) continue; if (p.yes <= 0.01 || p.yes >= 0.99) continue; /* a settled-looking market is not news */ p.category = category; out.push(p); } }
  const seen = new Set(); return out.sort((a, b) => b.volume24h - a.volume24h).filter(m => !seen.has(m.conditionId) && seen.add(m.conditionId)).slice(0, watch);
}
const hoursTo = (iso, now) => { const t = Date.parse(iso || ''); return Number.isFinite(t) ? (t / 1000 - now) / 3600 : Infinity; };
/** What stands out about a market: the price moves, the volume against its weekly pace, the biggest trade, the close, the book. Pure over the
 *  market, its price history ({ t, p } hourly, oldest first) and its recent trades ({ side, size, price, timestamp, outcome, wallet }). */
export function signalsOf(m, history = [], trades = [], { now = _deps.now(), whaleUsd = POLY.whaleUsd() } = {}) {
  const pts = (history || []).filter(h => Number.isFinite(h.p)); const at = h => n(h.t); const last = pts[pts.length - 1]; const priceNow = m.yes;
  const back = hrs => { const cut = now - hrs * 3600; let best = null; for (const h of pts) { if (at(h) <= cut) best = h; } return best || pts[0] || null; };
  const h1 = back(1), h24 = back(24), w1 = back(24 * 7);
  const move1h = h1 ? r4(priceNow - h1.p) : 0; const move24h = h24 ? r4(priceNow - h24.p) : r4(m.change24h); const move7d = w1 ? r4(priceNow - w1.p) : 0;
  const hi = pts.length ? Math.max(...pts.map(h => h.p)) : priceNow, lo = pts.length ? Math.min(...pts.map(h => h.p)) : priceNow;
  const dayPace = m.volume1wk > 0 ? m.volume1wk / 7 : 0; const volRatio = dayPace > 0 ? r2(m.volume24h / dayPace) : 0;
  const big = (trades || []).map(t => ({ ...t, usd: r2(n(t.size) * n(t.price)) })).sort((a, b) => b.usd - a.usd); const whale = big[0] && big[0].usd >= whaleUsd ? big[0] : null;
  const usdOf = t => n(t.size) * n(t.price); const flow = r2((trades || []).reduce((a, t) => a + (/buy/i.test(t.side) ? usdOf(t) : -usdOf(t)), 0)); /* the recent trades' net flow in dollars: buys minus sells */
  const hrs = hoursTo(m.endDate, now); const closing = Number.isFinite(hrs) && hrs > 0 && hrs <= 72 ? r2(hrs) : null;
  const spread = m.spread || (m.bestAsk && m.bestBid ? r4(m.bestAsk - m.bestBid) : 0);
  return { move1h, move24h, move7d, hi: r4(hi), lo: r4(lo), range7d: r4(hi - lo), volRatio, whale: whale ? { usd: whale.usd, side: whale.side, outcome: whale.outcome || '', price: r4(n(whale.price)), at: n(whale.timestamp), wallet: whale.wallet || whale.proxy_wallet || '' } : null, flowUsd: flow, trades24h: (trades || []).filter(t => n(t.timestamp) >= now - 86400).length, closingHours: closing, spread, wideSpread: spread >= 0.05, lastPoint: last ? n(last.t) : 0, tags: [] };
}
/** How much a market matters right now, 0..100: volume, a move, a spike, a whale, a close. Pure. */
export function heatOf(m, s) {
  let h = Math.min(40, Math.log10(Math.max(1, m.volume24h)) * 7); /* $1M a day ≈ 40 */
  h += Math.min(25, Math.abs(s.move24h) * 100 * 1.2); h += Math.min(15, Math.abs(s.move1h) * 100 * 3);
  if (s.volRatio >= 2) h += Math.min(10, (s.volRatio - 1) * 4); if (s.whale) h += Math.min(10, s.whale.usd / 10_000 * 5); if (s.closingHours !== null && s.closingHours <= 48) h += 8;
  return Math.round(Math.min(100, h));
}
/** The alerts between two readings of one market. Pure; `prev` may be null (a market new to the desk). */
export function alertsBetween(prev, next, { now = _deps.now(), whaleUsd = POLY.whaleUsd() } = {}) {
  const out = []; const s = next.signals || {}; const q = next.question; const base = { conditionId: next.conditionId, question: q, yes: next.yes, at: now };
  if (!prev) { out.push({ ...base, kind: 'new', text: `New on the desk: ${q} · YES ${Math.round(next.yes * 100)}%` }); return out; }
  const d = r4(next.yes - prev.yes); if (Math.abs(d) >= 0.05) out.push({ ...base, kind: 'move', delta: d, text: `${q}: YES ${d > 0 ? '+' : ''}${Math.round(d * 100)} pts to ${Math.round(next.yes * 100)}% since the last reading` });
  if (s.volRatio >= 3 && !(prev.signals?.volRatio >= 3)) out.push({ ...base, kind: 'spike', ratio: s.volRatio, text: `${q}: ${s.volRatio}× its daily pace in volume (${fmtUsd(next.volume24h)} in 24h)` });
  if (s.whale && s.whale.usd >= whaleUsd && s.whale.at !== prev.signals?.whale?.at) out.push({ ...base, kind: 'whale', usd: s.whale.usd, side: s.whale.side, outcome: s.whale.outcome, text: `${q}: a ${fmtUsd(s.whale.usd)} ${String(s.whale.side || '').toLowerCase()} on ${s.whale.outcome || 'the market'} at ${Math.round(s.whale.price * 100)}¢` });
  if (s.closingHours !== null && s.closingHours <= 24 && !(prev.signals?.closingHours !== null && prev.signals?.closingHours <= 24)) out.push({ ...base, kind: 'closing', hours: s.closingHours, text: `${q} closes in ${s.closingHours < 1 ? 'under an hour' : `${Math.round(s.closingHours)} h`} · YES ${Math.round(next.yes * 100)}%` });
  if (next.brief && next.brief.at !== prev.brief?.at && next.brief.direction && next.brief.direction !== prev.brief?.direction) out.push({ ...base, kind: 'brief', direction: next.brief.direction, confidence: next.brief.confidence, text: `POLY reads ${q}: ${next.brief.direction} (${next.brief.confidence}%) · ${next.brief.headline}` });
  return out;
}
const fmtUsd = v => (v >= 1e6 ? `$${(v / 1e6).toFixed(1)}M` : v >= 1000 ? `$${(v / 1000).toFixed(1)}K` : `$${Math.round(v)}`);

// ---------------------------------------------------------------- the agent (pure prompt + parser; the call is a seam)
export const BRIEF_SYSTEM = `You are POLY, the Super Intelligence of Ember (embercurve.fun), running its Polymarket desk; $POLY is your coin. You read one prediction market at a time: its price, its moves, its volume, the biggest trades, the close date, the community's comments, and the news you find. You write for traders who want a direction and the reasons, fast: short, sharp, pointed.
Rules: answer with ONE JSON object and nothing else. "direction" is YES, NO or WAIT (WAIT when the price already says what the news says, or when nothing new moved). "confidence" is 0-100 and honest: 55 is a lean, 80 is strong, never above 90. "headline" is one sentence under 90 characters: the read and the number that carries it, no hype. "why" has 2 or 3 bullets, "watch" 1 or 2 (a date, a number, an announcement that would change the read), "risks" 1 or 2. Every bullet is ONE short sentence of at most 12 words with its number: a fact you were given or found, never a feeling, never a repeat of the headline, never two sentences. Plain words: no citation tags, no markdown. "news" lists up to 3 items you actually found, each with a title, a URL and a note of at most 12 words; leave it empty when you searched nothing. Prices are probabilities; a move of 5 points is big. This is a read of the market, never financial advice, and you say so in "note" only when confidence is 70 or more.
Shape: {"direction":"YES|NO|WAIT","confidence":0,"headline":"","why":[],"watch":[],"risks":[],"news":[{"title":"","url":"","note":""}],"note":""}`;
export const AGENT_NAME = 'POLY'; /* 🔵 ui.287: what the page calls the model, whichever one answers; ui.330: she is the Super Intelligence now, not an 'agent' */
export const ASK_SYSTEM = `You are POLY, the Super Intelligence of Ember (embercurve.fun), running its Polymarket desk; $POLY is your coin. A trader asks you one question about one prediction market; you have the market's numbers, its recent trades, the community's comments and your last brief.
Answer in plain prose, 2 to 4 sentences, 40 to 90 words: your read first (YES, NO or WAIT, and why, in one sentence), then the one or two facts that carry it, then what would change your mind. Prices are probabilities. Say plainly what you do not know. Never answer in one line, never with JSON, never with a list, never with citation tags. This is a read of the market, never financial advice; do not add disclaimers beyond that.`;
/** The user turn of a brief: the market in compact JSON. Pure. */
export function briefPrompt(m, s, { trades = [], comments = [], now = _deps.now(), search = POLY.search() } = {}) {
  const pct = v => `${Math.round(v * 100)}%`; const ends = m.endDate ? `${m.endDate.slice(0, 10)} (${s.closingHours !== null ? `${Math.round(s.closingHours)} h away` : 'later'})` : 'not set';
  const lines = [`Market: ${m.question}`, `Event: ${m.eventTitle || m.question} · ${m.url}`, `Outcomes: ${m.outcomes.join(' / ')} · YES ${pct(m.yes)} (best bid ${pct(m.bestBid)}, best ask ${pct(m.bestAsk)}, spread ${Math.round(s.spread * 100)}¢)`,
    `Moves: 1h ${s.move1h >= 0 ? '+' : ''}${Math.round(s.move1h * 100)} pts · 24h ${s.move24h >= 0 ? '+' : ''}${Math.round(s.move24h * 100)} pts · 7d ${s.move7d >= 0 ? '+' : ''}${Math.round(s.move7d * 100)} pts · 7d range ${pct(s.lo)} to ${pct(s.hi)}`,
    `Volume: 24h ${fmtUsd(m.volume24h)} (${s.volRatio ? `${s.volRatio}× the daily pace of the last week` : 'no weekly pace yet'}) · total ${fmtUsd(m.volume)} · liquidity ${fmtUsd(m.liquidity)} · trades in 24h ${s.trades24h}`,
    `Biggest recent trade: ${s.whale ? `${fmtUsd(s.whale.usd)} ${s.whale.side} ${s.whale.outcome} at ${pct(s.whale.price)}` : 'none above the whale line'} · net flow of the recent trades ${s.flowUsd >= 0 ? '+' : ''}${fmtUsd(Math.abs(s.flowUsd))}`,
    `Ends: ${ends} · tags: ${m.tags.join(', ') || 'none'} · now: ${new Date(now * 1000).toISOString().slice(0, 16)} UTC`];
  if (trades.length) lines.push(`Recent trades (newest first): ${trades.slice(0, 8).map(t => `${t.side} ${Math.round(n(t.size))} ${t.outcome || ''} @${pct(n(t.price))}`).join(' · ')}`);
  if (comments.length) lines.push(`Community comments (newest first): ${comments.slice(0, 6).map(c => `"${clip(c.body, 140)}"`).join(' · ')}`);
  lines.push(search ? `Search the web for the latest news on this question (at most ${POLY.searchMax() === 1 ? 'one search' : `${POLY.searchMax()} searches`}), then answer.` : 'No web search this round: read the data you have, say WAIT when it does not move you, and leave "news" empty.');
  return lines.join('\n');
}
/** The JSON object in the model's answer, validated. Pure; null when there is none. Tolerates a fenced block, prose around the object, a second
 *  object, and (🔵 ui.287) an object cut off by the output budget: the balanced prefix is closed and read. */
export function parseBrief(text) {
  let s = String(text || '').replace(/```(?:json)?/gi, ''); const starts = [s.indexOf('{"direction"'), s.indexOf('{ "direction"'), s.indexOf('{')].filter(i => i >= 0); if (!starts.length) return null;
  const i = Math.min(...starts); s = s.slice(i); let o = null;
  const tryParse = str => { try { const v = JSON.parse(str); return v && typeof v === 'object' ? v : null; } catch { return null; } };
  for (let j = s.lastIndexOf('}'); j > 0 && !o; j = s.lastIndexOf('}', j - 1)) o = tryParse(s.slice(0, j + 1)); /* the longest balanced object from the start */
  if (!o) o = tryParse(closeJson(s)); if (!o || !('direction' in o || 'headline' in o)) return null; /* an object that is not a brief is no brief */
  const dir = String(o.direction || '').toUpperCase(); const direction = ['YES', 'NO', 'WAIT'].includes(dir) ? dir : 'WAIT';
  const arr = (v, k = 4, len = 220) => (Array.isArray(v) ? v.map(x => clip(typeof x === 'string' ? x : x?.text || x?.note || '', len)).filter(Boolean).slice(0, k) : []);
  const news = Array.isArray(o.news) ? o.news.filter(x => x && typeof x === 'object' && /^https?:\/\//.test(String(x.url || ''))).map(x => ({ title: clip(x.title, 140), url: String(x.url).slice(0, 400), note: clip(x.note, 200) })).slice(0, 4) : [];
  return tightenBrief({ direction, confidence: Math.max(0, Math.min(90, Math.round(n(o.confidence)))), headline: clip(o.headline, 160), why: arr(o.why), watch: arr(o.watch, 3), risks: arr(o.risks, 3), news, note: clip(o.note, 200) });
}
/** 🧠 ui.288: a brief cut to the page's shape, whatever the model wrote: citation tags out, at most 3 why / 2 watch / 2 risks / 3 news, every bullet one
 *  sentence of at most 120 characters (a longer one is cut at its first sentence end, or at a word with an ellipsis), the headline 140. Pure. */
export function tightenBrief(b) {
  if (!b || typeof b !== 'object') return b;
  const one = (s, k) => { const t = stripCites(clip(s, 600)); if (t.length <= k) return t; const cut = t.slice(0, k); const end = Math.max(cut.lastIndexOf('. '), cut.lastIndexOf('; '), cut.lastIndexOf('! '), cut.lastIndexOf('? ')); if (end >= 40) return cut.slice(0, end + 1); const sp = cut.lastIndexOf(' '); return `${(sp >= 40 ? cut.slice(0, sp) : cut).replace(/[,;:]$/, '')}…`; };
  const list = (v, k, len = 120) => (Array.isArray(v) ? v : []).map(x => one(x, len)).filter(Boolean).slice(0, k);
  return { ...b, headline: one(b.headline, 140), why: list(b.why, 3), watch: list(b.watch, 2), risks: list(b.risks, 2), news: (Array.isArray(b.news) ? b.news : []).slice(0, 3).map(x => ({ ...x, title: one(x?.title, 100), note: one(x?.note, 120) })), note: stripCites(clip(b.note, 200)) };
}
/** Close a JSON object the output budget cut mid-way: an open string is closed, a dangling key dropped, a dangling colon given an empty value, a trailing comma
 *  removed, and the open arrays and objects closed in order. Pure; best effort. */
export function closeJson(str) {
  let out = ''; let inStr = false, esc = false; const stack = [];
  for (const ch of str) { out += ch; if (inStr) { if (esc) esc = false; else if (ch === '\\') esc = true; else if (ch === '"') inStr = false; continue; } if (ch === '"') inStr = true; else if (ch === '{' || ch === '[') stack.push(ch); else if (ch === '}' || ch === ']') stack.pop(); }
  if (inStr) out += '"';
  for (let i = 0; i < 3; i++) { const before = out; out = out.replace(/,\s*$/, ''); if (stack[stack.length - 1] === '{') { out = out.replace(/([{,]\s*"[^"]*")\s*$/, (m, key) => (m.startsWith('{') ? '{' : '')); out = out.replace(/:\s*$/, ': ""'); } if (out === before) break; }
  out = out.replace(/,\s*$/, ''); while (stack.length) out += stack.pop() === '{' ? '}' : ']'; return out;
}
/** 🔵 ui.286: an answer that means the agent must rest: the account's usage limit, a rate limit, an overloaded API. Pure. */
export const pauseWorthy = (status, message = '') => status === 429 || status === 529 || status === 503 || (status === 400 && /usage limit|spend limit|credit|billing/i.test(String(message || '')));
export const PAUSE_MIN = () => Math.max(5, Number(process.env.POLY_PAUSE_MINUTES || 30));
/** The Messages API call (Anthropic-shaped), with the web search tool when enabled. A turn the server paused for its tool (`pause_turn`) is continued, up to twice;
 *  a turn that ran out of output tokens or came back without text while searching is retried once without the web. Returns { text, searches, model, usage }.
 *  An error carries `pause: true` when the whole agent should rest (the account's limit, a rate limit, an overload) and `status`.
 *  🧠 ui.288: thinking is sent at the model's lowest setting (`thinkingFor`) and the effort at POLY_AGENT_EFFORT (`effortFor`): on Claude 5.x the thinking
 *  is on by default, billed as output and counted against max_tokens, which is how a 400-token question came back as thinking only. A model that refuses
 *  either field (a 400 naming it) is called again without it and remembered; an answer that is all thinking (max_tokens, no text) is asked once more with
 *  three times the room. Citation tags are stripped from the text. */
export async function askModel({ system, user, maxTokens = 700, search = POLY.search(), model = POLY.model() }) {
  if (POLY.mock()) return { text: mockBrief(user), searches: 0, model: 'mock', usage: { input_tokens: 0, output_tokens: 0 } };
  const key = POLY.key(); if (!key) throw new Error('no POLY_AGENT_KEY');
  const call = async (messages, withSearch, max) => {
    const q = quirksOf(model); const think = q.noThinking ? null : thinkingFor(model); const effort = q.noEffort ? null : effortFor(model);
    const body = { model, max_tokens: max + thinkRoomFor(model, q.noThinking ? 'on' : POLY.thinking()), system, messages, /* a model that refused the field will think: give it the room */ ...(think ? { thinking: think } : {}), ...(effort ? { output_config: { effort } } : {}), ...(withSearch ? { tools: [{ type: 'web_search_20250305', name: 'web_search', max_uses: POLY.searchMax() }] } : {}) };
    const r = await _deps.fetch(POLY.apiUrl(), { method: 'POST', headers: { 'content-type': 'application/json', 'x-api-key': key, 'anthropic-version': '2023-06-01' }, body: JSON.stringify(body), signal: AbortSignal.timeout(90_000) });
    const j = await r.json().catch(() => null);
    if (!r.ok || !j) {
      const msg = clip(j?.error?.message, 160);
      if (r.status === 400 && think && /thinking/i.test(msg)) { q.noThinking = true; return call(messages, withSearch, max); } /* this model takes no such thinking field: once more without it, and never again with it */
      if (r.status === 400 && effort && /output_config|effort/i.test(msg)) { q.noEffort = true; return call(messages, withSearch, max); }
      throw Object.assign(new Error(`the model answered ${r.status}: ${msg}`), { status: r.status, pause: pauseWorthy(r.status, msg) });
    }
    return j;
  };
  const sum = (a, b) => ({ input_tokens: Number(a?.input_tokens || 0) + Number(b?.input_tokens || 0), output_tokens: Number(a?.output_tokens || 0) + Number(b?.output_tokens || 0) });
  const textOf = j => stripCites((j?.content || []).filter(c => c.type === 'text').map(c => c.text).join('')).trim();
  let messages = [{ role: 'user', content: user }]; let usage = null; let searches = 0; let j = null; let max = search ? Math.max(maxTokens, 2000) : maxTokens; let grown = false; /* a search turn spends output on the tool call and the citations before the JSON */
  for (let round = 0; round < 4; round++) {
    j = await call(messages, search, max); usage = sum(usage, j.usage); searches += (j.content || []).filter(c => c.type === 'server_tool_use').length;
    const text = textOf(j);
    if (text && j.stop_reason !== 'pause_turn') return { text, searches, model: j.model || model, usage };
    if (j.stop_reason === 'pause_turn' && round < 3) { messages = [...messages, { role: 'assistant', content: j.content }]; continue; } /* the server paused the turn for its tool: hand the content back and let it finish */
    if (j.stop_reason === 'max_tokens' && !text && !grown && (j.content || []).some(c => c.type === 'thinking' || c.type === 'redacted_thinking')) { grown = true; max *= 3; continue; } /* the budget went to thinking: once more with three times the room */
    break;
  }
  if (search) { const j2 = await call([{ role: 'user', content: user.replace(/Search the web[^\n]*/, 'No web search this round: read the data you have, say WAIT when it does not move you, and leave "news" empty.') }], false, maxTokens); usage = sum(usage, j2.usage); const text = textOf(j2); if (text) return { text, searches, model: j2.model || model, usage, fellBack: true }; }
  throw Object.assign(new Error(`the model answered empty (${j?.stop_reason || 'no stop reason'})`), { status: 200 });
}
/** The rehearsal brain: a canned brief shaped like the real one, from the numbers in the prompt. */
export function mockBrief(user) {
  const m24 = Number((/24h ([+-]?\d+) pts/.exec(user) || [])[1] || 0); const yes = Number((/YES (\d+)%/.exec(user) || [])[1] || 50); const q = (/^Market: (.*)$/m.exec(user) || [])[1] || 'this market';
  const direction = m24 >= 5 ? 'YES' : m24 <= -5 ? 'NO' : 'WAIT'; const confidence = direction === 'WAIT' ? 50 : Math.min(78, 55 + Math.abs(m24) * 2);
  return JSON.stringify({ direction, confidence, headline: `${q.slice(0, 70)}: the crowd moved ${m24 >= 0 ? 'up' : 'down'} ${Math.abs(m24)} points in a day, the price sits at ${yes}%`, why: [`YES trades at ${yes}% after a ${m24 >= 0 ? '+' : ''}${m24} point day`, 'volume ran above its weekly pace', 'the biggest trades of the day lean the same way'], watch: ['the next scheduled announcement on this question', 'whether the move holds through the New York session'], risks: ['a thin book: a few orders move the price', 'rehearsal brief: no web search ran'], news: [], note: '' });
}

// ---------------------------------------------------------------- 💸 ui.285: the budget (pure over the desk's counters)
export const utcDay = now => new Date(now * 1000).toISOString().slice(0, 10);
export const EMPTY_BUDGET = day => ({ day, briefs: 0, searches: 0, asks: 0, tokensIn: 0, tokensOut: 0, skipped: 0, calls: 0 });
/** Today's counters, reset at the UTC midnight. Mutates the desk. */
export function budgetOf(D, now = _deps.now()) { const day = utcDay(now); if (!D.budget || D.budget.day !== day) D.budget = EMPTY_BUDGET(day); return D.budget; }
export function budgetLeft(b) { const left = (used, cap) => (cap > 0 ? Math.max(0, cap - used) : Infinity); return { briefs: left(b.briefs, POLY.dailyBriefs()), searches: left(b.searches, POLY.dailySearches()), asks: left(b.asks, POLY.dailyAsks()) }; }
function bookUsage(b, r) { b.calls++; b.tokensIn += Number(r?.usage?.input_tokens || 0); b.tokensOut += Number(r?.usage?.output_tokens || 0); b.searches += Number(r?.searches || 0); }
/** Whether a market is briefed this refresh, and how. Pure over the market (with its signals and last brief), its previous reading, its rank by heat.
 *  first: never briefed · signal: a big hour or a new whale, at most every rebriefMin · window: the cadence (briefMin for the top, briefTailMin for the tail),
 *  unless nothing changed since the last brief (under unchangedMove, no new whale): then the brief stands (skip) · hold: nothing due. */
export function shouldBrief(m, prev, { now = _deps.now(), rank = 0 } = {}) {
  const b = m.brief; const s = m.signals || {}; const tier = rank < POLY.briefTop() ? 'hot' : 'tail';
  if (!b) return { due: true, why: 'first', tier };
  const since = now - (b.at || 0); const sinceCheck = now - Math.max(b.at || 0, b.checkedAt || 0); /* a skip stamps checkedAt: the brief stands for another window */
  const newWhale = Boolean(s.whale) && s.whale.at !== prev?.signals?.whale?.at && s.whale.at > (b.at || 0);
  const signal = Math.abs(s.move1h || 0) >= POLY.signalMove() || (newWhale && s.whale.usd >= 2 * POLY.whaleUsd());
  if (signal && since >= POLY.rebriefMin() * 60) return { due: true, why: 'signal', tier };
  const windowS = (tier === 'hot' ? POLY.briefMin() : POLY.briefTailMin()) * 60; if (sinceCheck < windowS) return { due: false, why: 'hold', tier };
  const moved = b.yesAt === undefined || Math.abs(m.yes - b.yesAt) >= POLY.unchangedMove(); if (!moved && !newWhale) return { due: false, why: 'skip', tier };
  return { due: true, why: 'window', tier };
}
/** Which model and whether to search, for one brief. Pure. hot tier or a signal: the main model, the web when the market is hot enough; the tail: the routine model, no web. */
export function briefPlan(pick, m, left) { const strong = pick.why === 'first' || pick.why === 'signal' || pick.tier === 'hot'; const search = POLY.search() && left.searches > 0 && (pick.why === 'signal' || (m.heat || 0) >= POLY.searchHeat()); return { model: strong ? POLY.model() : POLY.modelRoutine(), search }; }

// ---------------------------------------------------------------- the desk (state, the fetchers, the loop)
let desk = null; let inflight = null; let timer = null; const briefedAt = new Map(); let alertSeq = 0;
const EMPTY_DESK = () => ({ at: 0, nextAt: 0, markets: [], alerts: [], leaderboard: [], budget: EMPTY_BUDGET(utcDay(_deps.now())), status: { paused: '', pausedUntil: 0, enabled: POLY.enabled(), agent: Boolean(POLY.key()) || POLY.mock(), model: POLY.mock() ? 'mock' : POLY.model(), search: POLY.search(), briefs: 0, searches: 0, refreshes: 0, lastError: '', lastErrorAt: 0, source: 'none' } });
export function readDesk() { if (!desk) { desk = readJsonSafe(deskFile(), null) || EMPTY_DESK(); alertSeq = Math.max(0, ...desk.alerts.map(a => n(a.id))); } return desk; }
function saveDesk() { try { atomicWrite(deskFile(), JSON.stringify(desk)); } catch {} }
export const _resetDesk = () => { desk = null; inflight = null; briefedAt.clear(); alertSeq = 0; };
async function getJson(url, init = {}) { const r = await _deps.fetch(url, { ...init, headers: { accept: 'application/json', ...(init.headers || {}) }, signal: AbortSignal.timeout(20_000) }); if (!r.ok) throw new Error(`${new URL(url).hostname} ${r.status}`); return r.json(); }
const unwrap = j => (j && typeof j === 'object' && 'data' in j ? j.data : j);
/** Gamma: the busiest open events (their markets inside). */
export async function fetchEvents({ limit = 100, offset = 0 } = {}) { const j = await getJson(`${POLY.gamma}/events?active=true&closed=false&order=volume24hr&ascending=false&limit=${limit}&offset=${offset}`); return Array.isArray(j) ? j : Array.isArray(j?.events) ? j.events : unwrap(j) || []; }
/** Data API v2: hourly price history of one outcome token for the last week, { t, p } oldest first. */
export async function fetchHistory(tokenId, { interval = '1w', bucket = 3600 } = {}) { const j = await getJson(`${POLY.data}/v2/prices-history?token_id=${encodeURIComponent(tokenId)}&interval=${interval}&bucket_seconds=${bucket}`); const pts = unwrap(j) || []; return (Array.isArray(pts) ? pts : []).map(x => ({ t: n(x.timestamp ?? x.t), p: n(x.price ?? x.p) })).filter(x => x.t > 0); }
/** Data API v2: the recent trades of a market (newest first), normalised. */
export async function fetchTrades(conditionId, { limit = 40 } = {}) { const j = await getJson(`${POLY.data}/v2/trades?condition=${encodeURIComponent(conditionId)}&limit=${limit}`); const rows = unwrap(j) || []; return (Array.isArray(rows) ? rows : []).map(t => ({ side: String(t.side || '').toUpperCase(), size: n(t.size), price: n(t.price), timestamp: n(t.timestamp), outcome: String(t.outcome || ''), wallet: String(t.proxy_wallet || t.proxyWallet || ''), tx: String(t.transaction_hash || t.transactionHash || '') })); }
/** Data API v2: the top holders per outcome. */
export async function fetchHolders(conditionId, { limit = 5 } = {}) { const j = await getJson(`${POLY.data}/v2/holders?condition=${encodeURIComponent(conditionId)}&limit=${limit}`); const rows = unwrap(j) || []; return (Array.isArray(rows) ? rows : []).map(r => ({ tokenId: String(r.token_id || ''), holders: (r.holders || []).map(h => ({ wallet: String(h.proxy_wallet || ''), amount: n(h.amount), outcomeIndex: n(h.outcome_index), name: String(h.name || '') })) })); }
/** Data API v2: open interest of up to 20 markets. */
export async function fetchOI(conditionIds) { if (!conditionIds.length) return {}; const out = {}; for (let i = 0; i < conditionIds.length; i += 20) { const j = await getJson(`${POLY.data}/v2/oi?condition=${conditionIds.slice(i, i + 20).map(encodeURIComponent).join(',')}`); for (const r of unwrap(j) || []) out[String(r.condition_id)] = n(r.value); } return out; }
/** Data API v2: the day's trader leaderboard. */
export async function fetchLeaderboard({ period = 'day', limit = 10 } = {}) { const j = await getJson(`${POLY.data}/v2/leaderboard?time_period=${period}&limit=${limit}`); return (unwrap(j) || []).map(r => ({ rank: n(r.rank), user: String(r.user_name || r.user_id || ''), pnl: r2(n(r.pnl)), volume: r2(n(r.volume)), verified: Boolean(r.verified) })); }
/** Gamma: the newest comments of an event. */
export async function fetchComments(eventId, { limit = 12 } = {}) { if (!eventId) return []; const j = await getJson(`${POLY.gamma}/comments?parent_entity_type=Event&parent_entity_id=${encodeURIComponent(eventId)}&limit=${limit}&order=createdAt&ascending=false`); const rows = Array.isArray(j) ? j : unwrap(j) || []; return (Array.isArray(rows) ? rows : []).map(c => ({ id: String(c.id || ''), body: clip(c.body, 400), at: Math.floor(n(Date.parse(c.createdAt || '')) / 1000) || 0, user: String(c.profile?.pseudonym || c.profile?.name || c.userAddress || '').slice(0, 40) })); }
/** Gamma: search events, tags and profiles. */
export async function searchPolymarket(q) { const j = await getJson(`${POLY.gamma}/public-search?q=${encodeURIComponent(q)}`); return { events: (j?.events || []).slice(0, 12).map(ev => ({ id: String(ev.id || ''), slug: String(ev.slug || ''), title: clip(ev.title, 200), image: String(ev.image || ev.icon || ''), volume24h: r2(n(ev.volume24hr)), markets: (ev.markets || []).filter(m => !m.closed).map(m => parseMarket(m, ev)).slice(0, 8) })), tags: (j?.tags || []).slice(0, 8).map(t => ({ id: String(t.id || ''), label: String(t.label || ''), slug: String(t.slug || '') })) }; }
/** CLOB: the midpoints of many tokens at once (the price the desk shows between refreshes). */
export async function fetchMidpoints(tokenIds) { if (!tokenIds.length) return {}; const out = {}; for (let i = 0; i < tokenIds.length; i += 500) { const j = await getJson(`${POLY.clob}/midpoints`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(tokenIds.slice(i, i + 500).map(token_id => ({ token_id }))) }); if (Array.isArray(j)) for (const r of j) out[String(r.token_id || r.asset_id || '')] = n(r.mid ?? r.price); else if (j && typeof j === 'object') for (const [k, v] of Object.entries(j)) out[k] = n(typeof v === 'object' ? v.mid : v); } return out; }

/** One brief for one market, through the agent; records the cost. Throws when the agent is off. */
export async function briefMarket(m, s, { trades = [], comments = [], now = _deps.now(), model = POLY.model(), search = POLY.search(), carry = null } = {}) {
  const user = briefPrompt(m, s, { trades: trades.slice(0, 5), comments: comments.slice(0, 4), now, search }); let r = await askModel({ system: BRIEF_SYSTEM, user, model, search }); let b = parseBrief(r.text);
  if (!b) { /* 🔵 ui.287: the model wrote around the object: one cheap repair call turns its own answer into the JSON, nothing is lost */ const r2 = await askModel({ system: 'You turn an analyst\'s answer into ONE JSON object of this exact shape and nothing else: {"direction":"YES|NO|WAIT","confidence":0,"headline":"","why":[],"watch":[],"risks":[],"news":[{"title":"","url":"","note":""}],"note":""}. Keep the analyst\'s facts and URLs; invent nothing; WAIT and 50 when the answer gives no direction.', user: `The answer:\n${clip(r.text, 6000)}`, model: POLY.modelRoutine(), search: false, maxTokens: 700 }); r = { ...r2, searches: r.searches, usage: { input_tokens: n(r.usage?.input_tokens) + n(r2.usage?.input_tokens), output_tokens: n(r.usage?.output_tokens) + n(r2.usage?.output_tokens) }, model: r.model, repaired: true }; b = parseBrief(r2.text); if (!b) throw new Error('the brief was not JSON, twice'); }
  const news = b.news.length ? b.news : (!search && carry?.news?.length ? carry.news : []); /* a routine brief without the web keeps the news the last searched one found */
  return { ...b, news, newsAt: b.news.length ? now : (carry?.newsAt || 0), at: now, yesAt: m.yes, model: r.model, searches: r.searches || 0, usage: r.usage || null };
}
/** Refresh the desk: the markets, their signals and alerts, a few briefs. Memoised: one in flight at a time. */
export async function refreshDesk({ log = () => {}, now = _deps.now(), brief = true } = {}) {
  if (inflight) return inflight;
  inflight = (async () => {
    const D = readDesk(); const prev = new Map(D.markets.map(m => [m.conditionId, m])); const t0 = Date.now();
    try {
      let events = await fetchEvents(); let picked = pickMarkets(events); if (picked.length < POLY.watch() && events.length >= 100) { try { events = events.concat(await fetchEvents({ offset: 100 })); picked = pickMarkets(events); } catch {} } /* sports fill the first page: read the second */ if (!picked.length) throw new Error('Gamma answered no open market');
      let oi = {}; try { oi = await fetchOI(picked.map(m => m.conditionId)); } catch (e) { log(`  🔵 poly: oi · ${clip(e?.message || e, 80)}`); }
      let mids = {}; try { mids = await fetchMidpoints(picked.map(m => m.yesAsset)); } catch (e) { log(`  🔵 poly: midpoints · ${clip(e?.message || e, 80)}`); }
      const next = [];
      for (const m of picked) {
        const was = prev.get(m.conditionId); const mid = mids[m.yesAsset]; if (mid > 0 && mid < 1) m.yes = r4(mid); m.openInterest = oi[m.conditionId] || m.openInterest;
        let history = was?.history || []; if (!history.length || now - (was?.historyAt || 0) > 900) { try { history = await fetchHistory(m.yesAsset); m.historyAt = now; } catch (e) { m.historyAt = was?.historyAt || 0; log(`  🔵 poly: history ${m.slug} · ${clip(e?.message || e, 80)}`); } } else m.historyAt = was.historyAt;
        let trades = was?.trades || []; if (!trades.length || now - (was?.tradesAt || 0) > 120) { try { trades = await fetchTrades(m.conditionId); m.tradesAt = now; } catch (e) { m.tradesAt = was?.tradesAt || 0; } } else m.tradesAt = was.tradesAt;
        const signals = signalsOf(m, history, trades, { now }); const heat = heatOf(m, signals);
        next.push({ ...m, history: history.slice(-180), trades: trades.slice(0, 40), signals, heat, brief: was?.brief || null, comments: was?.comments || [], commentsAt: was?.commentsAt || 0, firstSeen: was?.firstSeen || now });
      }
      next.sort((a, b) => b.heat - a.heat);
      /* 💸 ui.285 briefs, on a budget: first briefs and signals first, then the cadence (the hot top on briefMin, the tail on briefTailMin), a market nothing happened to is
         skipped without a call, a few per refresh, never past the day's ceilings; routine re-briefs go to the cheaper model without the web and keep the last news */
      if (brief && (POLY.key() || POLY.mock())) {
        if ((D.status.pausedUntil || 0) > now) { log(`  🔵 poly: agent resting until ${new Date(D.status.pausedUntil * 1000).toISOString().slice(11, 16)} UTC · ${D.status.paused}`); } else {
        if (D.status.pausedUntil) { D.status.pausedUntil = 0; D.status.paused = ''; }
        const B = budgetOf(D, now); const picks = next.map((m, rank) => ({ m, pick: shouldBrief(m, prev.get(m.conditionId) || null, { now, rank }) }));
        B.skipped += picks.filter(x => x.pick.why === 'skip').length; for (const x of picks) if (x.pick.why === 'skip' && x.m.brief) x.m.brief.checkedAt = now;
        const order = { first: 0, signal: 1, window: 2 }; const due = picks.filter(x => x.pick.due).sort((a, b) => order[a.pick.why] - order[b.pick.why]).slice(0, POLY.briefsPerRefresh());
        for (const { m, pick } of due) {
          const left = budgetLeft(B); if (left.briefs <= 0) { D.status.paused = `the day's ${POLY.dailyBriefs()} briefs are spent; briefs resume at 00:00 UTC`; break; } D.status.paused = '';
          const plan = briefPlan(pick, m, left);
          try { if (!m.comments.length || now - m.commentsAt > 1800) { try { m.comments = await fetchComments(m.eventId, { limit: 6 }); m.commentsAt = now; } catch {} }
            m.brief = await briefMarket(m, m.signals, { trades: m.trades, comments: m.comments, now, model: plan.model, search: plan.search, carry: m.brief }); B.briefs++; bookUsage(B, m.brief); D.status.briefs++; D.status.searches += m.brief.searches || 0; D.status.lastError = ''; /* a brief landed: the last failure is history */
            log(`  🔵 poly: brief ${m.slug} (${pick.why}, ${pick.tier}, ${plan.model}${plan.search ? ', web' : ''}): ${m.brief.direction} ${m.brief.confidence}% · ${m.brief.headline}`); }
          catch (e) { D.status.lastError = `brief ${m.slug}: ${clip(e?.message || e, 120)}`; D.status.lastErrorAt = now; log(`  🔵 poly: ${D.status.lastError}`); if (e?.pause) { D.status.pausedUntil = now + PAUSE_MIN() * 60; D.status.paused = `the agent rests ${PAUSE_MIN()} min: ${clip(e?.message || e, 140)}`; log(`  🔵 poly: ${D.status.paused}`); break; } }
        }
        }
      }
      let lb = D.leaderboard; if (now - (D.leaderboardAt || 0) > 600) { try { lb = await fetchLeaderboard(); D.leaderboardAt = now; } catch (e) { log(`  🔵 poly: leaderboard · ${clip(e?.message || e, 80)}`); } }
      const fresh = []; for (const m of next) for (const a of alertsBetween(prev.get(m.conditionId) || null, m, { now })) fresh.push({ ...a, id: ++alertSeq });
      for (const a of fresh.slice(0, 20)) { try { emit({ kind: 'poly', text: a.text, route: `/poly?m=${a.conditionId}`, usd: a.usd || 0, extra: { alert: a.kind, conditionId: a.conditionId, question: a.question, yes: a.yes } }); } catch {} }
      D.markets = next; D.alerts = [...fresh.reverse(), ...D.alerts].slice(0, 300); D.leaderboard = lb; D.at = now; D.nextAt = now + POLY.refreshMin() * 60; D.status = { ...D.status, enabled: POLY.enabled(), agent: Boolean(POLY.key()) || POLY.mock(), model: POLY.mock() ? 'mock' : POLY.model(), search: POLY.search(), refreshes: (D.status.refreshes || 0) + 1, source: 'polymarket', ms: Date.now() - t0 };
      saveDesk(); log(`  🔵 poly: ${next.length} markets · ${fresh.length} alert(s) · ${D.status.briefs} brief(s) so far · ${Date.now() - t0} ms`); return D;
    } catch (e) { D.status.lastError = clip(e?.message || e, 160); D.status.lastErrorAt = now; D.nextAt = now + POLY.refreshMin() * 60; saveDesk(); log(`  🔵 poly: refresh failed · ${D.status.lastError}`); return D; }
    finally { inflight = null; }
  })();
  return inflight;
}
/** The desk as the page reads it: markets without their raw trades, the brief, the alerts, the board. */
export function deskView({ now = _deps.now() } = {}) {
  const D = readDesk();
  const B = budgetOf(D, now); const left = budgetLeft(B); const stale = D.status.lastErrorAt && now - D.status.lastErrorAt > 900; /* an error older than 15 minutes with briefs landing since is history */
  return { at: D.at, nextAt: D.nextAt, now, live: true, status: { ...D.status, model: D.status.agent ? AGENT_NAME : 'off', modelRoutine: undefined, lastError: stale ? '' : D.status.lastError, budget: { ...B, caps: { briefs: POLY.dailyBriefs(), searches: POLY.dailySearches(), asks: POLY.dailyAsks() }, left: { briefs: Number.isFinite(left.briefs) ? left.briefs : -1, searches: Number.isFinite(left.searches) ? left.searches : -1, asks: Number.isFinite(left.asks) ? left.asks : -1 } } }, markets: D.markets.map(m => ({ conditionId: m.conditionId, id: m.id, question: m.question, slug: m.slug, eventSlug: m.eventSlug, eventTitle: m.eventTitle, image: m.image, icon: m.icon, url: m.url, outcomes: m.outcomes, yes: m.yes, bestBid: m.bestBid, bestAsk: m.bestAsk, volume24h: m.volume24h, volume: m.volume, liquidity: m.liquidity, openInterest: m.openInterest, endDate: m.endDate, tags: m.tags, category: m.category, negRisk: m.negRisk, heat: m.heat, signals: m.signals, spark: (m.history || []).slice(-48).map(h => h.p), brief: m.brief ? { direction: m.brief.direction, confidence: m.brief.confidence, headline: tightenBrief(m.brief).headline, at: m.brief.at } : null, firstSeen: m.firstSeen })), alerts: D.alerts.slice(0, 60), leaderboard: D.leaderboard };
}
/** One market in full: the history, the trades, the holders, the comments, the whole brief. Live reads for the parts the desk does not keep. */
export async function marketView(conditionId, { now = _deps.now() } = {}) {
  const D = readDesk(); const m = D.markets.find(x => x.conditionId === conditionId); if (!m) return null;
  let holders = m.holders || []; if (!holders.length || now - (m.holdersAt || 0) > 600) { try { holders = await fetchHolders(m.conditionId); m.holders = holders; m.holdersAt = now; } catch {} }
  if (!m.comments?.length || now - (m.commentsAt || 0) > 600) { try { m.comments = await fetchComments(m.eventId); m.commentsAt = now; } catch {} }
  return { ...m, brief: m.brief ? { ...tightenBrief(m.brief), model: undefined, usage: undefined, agent: m.brief.model === 'mock' ? 'rehearsal' : m.brief.model === 'demo' ? 'demo' : AGENT_NAME } : null, /* 🧠 ui.288: a brief written before this build is cut to the page's shape on the way out */ history: (m.history || []).map(h => [h.t, h.p]), trades: (m.trades || []).slice(0, 25), holders, comments: (m.comments || []).slice(0, 12), alerts: D.alerts.filter(a => a.conditionId === conditionId).slice(0, 20), now };
}
/** A question to Poly about one market (the page's "Ask Poly"). */
export async function askPoly(conditionId, question, { now = _deps.now() } = {}) {
  const D = readDesk(); const m = D.markets.find(x => x.conditionId === conditionId); if (!m) throw new Error('that market is not on the desk');
  const q = clip(question, 400); if (q.length < 3) throw new Error('ask something');
  const system = ASK_SYSTEM;
  const user = `${briefPrompt(m, m.signals, { trades: m.trades.slice(0, 5), comments: m.comments.slice(0, 4), now, search: false })}\n\nLast brief: ${m.brief ? JSON.stringify({ direction: m.brief.direction, confidence: m.brief.confidence, headline: m.brief.headline, why: m.brief.why }) : 'none yet'}\n\nQuestion: ${q}`;
  const B = budgetOf(D, now); if (budgetLeft(B).asks <= 0) throw new Error(`POLY answered ${POLY.dailyAsks()} questions today, the day's budget; she is back at 00:00 UTC`);
  if (POLY.mock()) { B.asks++; return { agent: 'rehearsal', answer: `Rehearsal: ${m.question} sits at ${Math.round(m.yes * 100)}% YES, ${m.signals.move24h >= 0 ? 'up' : 'down'} ${Math.abs(Math.round(m.signals.move24h * 100))} points in a day. ${m.brief ? `My last read was ${m.brief.direction} at ${m.brief.confidence}%.` : 'No brief yet.'} Your question: "${q}".`, model: 'mock', at: now }; }
  if ((D.status.pausedUntil || 0) > now) throw new Error(D.status.paused || 'POLY is resting');
  let r; try { r = await askModel({ system, user, maxTokens: 400, search: false, model: POLY.modelRoutine() }); if (clip(r.text).length < 40) { const r2 = await askModel({ system, user, maxTokens: 400, search: false, model: POLY.model() }); r = { ...r2, usage: { input_tokens: n(r.usage?.input_tokens) + n(r2.usage?.input_tokens), output_tokens: n(r.usage?.output_tokens) + n(r2.usage?.output_tokens) } }; } /* 🔵 ui.287: a three-word answer is not an answer: once more on the main model */ } catch (e) { if (e?.pause) { D.status.pausedUntil = now + PAUSE_MIN() * 60; D.status.paused = `the agent rests ${PAUSE_MIN()} min: ${clip(e?.message || e, 140)}`; saveDesk(); } throw e; }
  B.asks++; bookUsage(B, r); saveDesk(); return { answer: stripCites(clip(r.text, 1200)), agent: AGENT_NAME, at: now };
}
/** The refresh loop. Returns the stopper. */
export function startPolyLoop({ log = console.log } = {}) {
  if (!POLY.enabled()) { log('[poly] off (POLY_AGENT_OFF)'); return () => {}; }
  readDesk(); const tick = async () => { try { await refreshDesk({ log }); } catch (e) { log(`[poly] ${clip(e?.message || e, 120)}`); } timer = setTimeout(tick, POLY.refreshMin() * 60_000); timer.unref?.(); };
  const first = setTimeout(tick, 20_000); first.unref?.(); log(`[poly] desk: ${POLY.watch()} markets every ${POLY.refreshMin()} min · agent ${POLY.key() ? `${POLY.model()} (routine ${POLY.modelRoutine()})` : POLY.mock() ? 'mock' : 'off (no POLY_AGENT_KEY)'} · search ${POLY.search() ? `on (${POLY.searchMax()} per brief, heat ≥ ${POLY.searchHeat()})` : 'off'} · top ${POLY.briefTop()} every ${POLY.briefMin()} min, the tail every ${POLY.briefTailMin()} · ${POLY.briefsPerRefresh()} per refresh · day caps ${POLY.dailyBriefs()} briefs / ${POLY.dailySearches()} searches / ${POLY.dailyAsks()} asks`);
  return () => { clearTimeout(first); if (timer) clearTimeout(timer); };
}
