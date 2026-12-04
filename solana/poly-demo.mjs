// 🔵 ui.284 · The POLY desk in the demo: twelve made-up markets shaped like Gamma's, a seeded week of prices each, trades, comments, the mock
// agent's briefs, the alerts the rules raise, a leaderboard. Nothing here is a real market or a real headline: the questions are the kind
// Polymarket lists, the numbers are invented, the briefs say so.
import { parseMarket, signalsOf, heatOf, alertsBetween, parseBrief, mockBrief, briefPrompt, categoryOf } from './poly-agent.mjs';

const seeded = seed => { let x = seed >>> 0 || 1; return () => { x ^= x << 13; x >>>= 0; x ^= x >> 17; x ^= x << 5; x >>>= 0; return (x % 10_000) / 10_000; }; };
const r4 = v => Math.round(v * 10_000) / 10_000;
const Q = [
  ['Fed decision in December', 'Will the Fed cut rates at the December meeting?', 0.63, 1_840_000, 'economy', 'politics'],
  ['Bitcoin price targets', 'Bitcoin above $150,000 on December 31?', 0.37, 1_210_000, 'crypto', 'bitcoin'],
  ['OpenAI IPO', 'Will OpenAI announce an IPO date in 2026?', 0.22, 690_000, 'business', 'tech'],
  ['SpaceX IPO', 'SpaceX IPO before July 2027?', 0.44, 540_000, 'business', 'space'],
  ['US recession', 'US recession declared in 2026?', 0.18, 980_000, 'economy', 'macro'],
  ['Champions League 2026-27', 'Will Real Madrid win the 2026-27 Champions League?', 0.16, 420_000, 'sports', 'football'],
  ['Ethereum ETF flows', 'Ethereum above $8,000 by March 2027?', 0.29, 310_000, 'crypto', 'ethereum'],
  ['AI regulation', 'Federal AI law signed before 2027?', 0.12, 260_000, 'politics', 'tech'],
  ['Solana price', 'Solana above $400 by December 31?', 0.33, 470_000, 'crypto', 'solana'],
  ['Oscars 2027', 'Will a sequel win Best Picture at the 2027 Oscars?', 0.09, 88_000, 'pop-culture', 'film'],
  ['Tessera pre-IPO', 'Anthropic valuation above $500B by June 2027?', 0.52, 350_000, 'business', 'ai'],
  ['Kalshi vs Polymarket', 'Prediction market volume record broken in Q4 2026?', 0.71, 150_000, 'business', 'markets'],
];
function history(seed, yesNow, now) { const rnd = seeded(seed); const pts = []; let p = yesNow - (rnd() - 0.5) * 0.3; for (let i = 168; i >= 1; i--) { p = Math.max(0.03, Math.min(0.97, p + (rnd() - 0.5) * 0.05 + (yesNow - p) * 0.03)); pts.push({ t: now - i * 3600, p: r4(p) }); } pts.push({ t: now, p: r4(yesNow) }); return pts; }
function trades(seed, yes, now) { const rnd = seeded(seed + 7); return Array.from({ length: 24 }, (_, i) => { const buy = rnd() > 0.45; const size = Math.round(50 + rnd() * (i === 2 ? 18_000 : 900)); return { side: buy ? 'BUY' : 'SELL', size, price: r4(yes + (rnd() - 0.5) * 0.04), timestamp: now - Math.round(i * 1800 + rnd() * 900), outcome: rnd() > 0.3 ? 'Yes' : 'No', wallet: `0x${(seed * 7919 + i).toString(16).padStart(8, '0')}demo`, tx: '' }; }); }
const COMMENTS = ['priced in since the minutes came out', 'book is thin on the NO side, careful', 'whale just hit the ask, something is up', 'resolution source is the official statement, not the press', 'volume says one thing, the chart says another', 'holding YES into the close'];
export function demoPolyDesk(now = Math.floor(Date.now() / 1000)) {
  const markets = Q.map(([title, question, yes, vol, tag, tag2], i) => {
    const ev = { id: String(9000 + i), slug: title.toLowerCase().replace(/[^a-z0-9]+/g, '-'), title, image: '', icon: '', volume1wk: vol * (4 + (i % 3)), commentCount: 20 + i * 7, tags: [{ slug: tag, label: tag }, { slug: tag2, label: tag2 }], endDate: new Date((now + (i === 1 ? 20 * 3600 : (30 + i * 11) * 86400)) * 1000).toISOString(), negRisk: i % 4 === 0 };
    const m = parseMarket({ id: String(12000 + i), conditionId: `0xdemo${String(i).padStart(60, '0')}`, question, slug: ev.slug + '-m', outcomes: '["Yes","No"]', outcomePrices: JSON.stringify([String(yes), String(r4(1 - yes))]), clobTokenIds: JSON.stringify([`demo-yes-${i}`, `demo-no-${i}`]), volume24hr: vol, volumeNum: vol * 23, liquidityNum: Math.round(vol / 6), bestBid: r4(yes - 0.01), bestAsk: r4(yes + 0.01), spread: 0.02, lastTradePrice: yes, oneDayPriceChange: 0, endDateIso: ev.endDate, active: true, closed: false, acceptingOrders: true, version: i % 5 === 0 ? 'v2' : 'v1', positionIds: i % 5 === 0 ? [`demo-pos-yes-${i}`, `demo-pos-no-${i}`] : null }, ev);
    m.category = categoryOf(ev); const h = history(101 + i, yes, now); const tr = trades(300 + i, yes, now); const s = signalsOf(m, h, tr, { now }); const heat = heatOf(m, s);
    const brief = { ...parseBrief(mockBrief(briefPrompt(m, s, { trades: tr, now }))), at: now - 600 - i * 300, model: 'demo', searches: 0 };
    brief.risks = [...brief.risks.filter(x => !/rehearsal/.test(x)), 'demo figures: nothing here is a real market'];
    return { ...m, openInterest: Math.round(vol * 1.7), history: h, trades: tr, signals: s, heat, brief, comments: COMMENTS.slice(0, 3 + (i % 4)).map((body, k) => ({ id: `${i}-${k}`, body, at: now - 900 * (k + 1), user: ['bob', 'ana', 'kay', 'teo'][k % 4] })), commentsAt: now, holders: [{ tokenId: `demo-yes-${i}`, holders: [{ wallet: '0xaaaademo', amount: 120_000, outcomeIndex: 0, name: 'ace' }, { wallet: '0xbbbbdemo', amount: 80_000, outcomeIndex: 0, name: '' }] }, { tokenId: `demo-no-${i}`, holders: [{ wallet: '0xccccdemo', amount: 95_000, outcomeIndex: 1, name: 'nay' }] }], firstSeen: now - 86_400 * 3 };
  }).sort((a, b) => b.heat - a.heat);
  const alerts = []; let id = 0; for (const m of markets) { const prev = { ...m, yes: r4(m.yes - (m.signals.move24h || 0) / 2), signals: { ...m.signals, volRatio: 1, whale: null, closingHours: null }, brief: null }; for (const a of alertsBetween(prev, m, { now })) alerts.push({ ...a, id: ++id, at: now - 60 * id }); }
  const leaderboard = [['ace', 48_200, 1_900_000], ['nay', 31_050, 880_000], ['marketlens', 22_400, 2_300_000], ['quietwhale', 18_900, 410_000], ['teo', 9_700, 150_000]].map(([user, pnl, volume], i) => ({ rank: i + 1, user, pnl, volume, verified: i < 2 }));
  return { at: now - 45, nextAt: now + 75, now, live: false, status: { enabled: true, agent: true, model: 'POLY Agent (demo)', search: false, briefs: markets.length, searches: 0, refreshes: 412, lastError: '', lastErrorAt: 0, source: 'demo', ms: 840 }, markets, alerts: alerts.sort((a, b) => b.at - a.at).slice(0, 60), leaderboard };
}
export function demoDeskView(now) { const D = demoPolyDesk(now); return { ...D, markets: D.markets.map(m => ({ conditionId: m.conditionId, id: m.id, question: m.question, slug: m.slug, eventSlug: m.eventSlug, eventTitle: m.eventTitle, image: m.image, icon: m.icon, url: m.url, outcomes: m.outcomes, yes: m.yes, bestBid: m.bestBid, bestAsk: m.bestAsk, volume24h: m.volume24h, volume: m.volume, liquidity: m.liquidity, openInterest: m.openInterest, endDate: m.endDate, tags: m.tags, category: m.category, negRisk: m.negRisk, heat: m.heat, signals: m.signals, spark: m.history.slice(-48).map(h => h.p), brief: { direction: m.brief.direction, confidence: m.brief.confidence, headline: m.brief.headline, at: m.brief.at }, firstSeen: m.firstSeen })) }; }
export function demoMarketView(conditionId, now) { const D = demoPolyDesk(now); const m = D.markets.find(x => x.conditionId === conditionId); if (!m) return null; return { ...m, brief: { ...m.brief, model: undefined, agent: 'demo' }, history: m.history.map(h => [h.t, h.p]), trades: m.trades.slice(0, 25), comments: m.comments, alerts: D.alerts.filter(a => a.conditionId === conditionId), now: D.now }; }
export function demoSearch(q) { const D = demoPolyDesk(); const s = String(q || '').toLowerCase(); const hit = D.markets.filter(m => m.question.toLowerCase().includes(s) || m.eventTitle.toLowerCase().includes(s)); return { events: hit.map(m => ({ id: m.eventId, slug: m.eventSlug, title: m.eventTitle, image: '', volume24h: m.volume24h, markets: [m] })), tags: [] }; }
export function demoAsk(conditionId, question) { const D = demoPolyDesk(); const m = D.markets.find(x => x.conditionId === conditionId); if (!m) throw new Error('that market is not on the desk'); return { agent: 'demo', answer: `Demo desk: ${m.question} trades at ${Math.round(m.yes * 100)}% YES, ${m.signals.move24h >= 0 ? 'up' : 'down'} ${Math.abs(Math.round(m.signals.move24h * 100))} points on the day with ${m.signals.volRatio}× its weekly pace. My read is ${m.brief.direction} at ${m.brief.confidence}%. On "${String(question).slice(0, 80)}": on the live desk Poly answers from the data and the news she finds; here the figures are invented.`, at: D.now }; }

// ---------------------------------------------------------------- 🔵 ui.330 · the Super Intelligence in the demo: canned, in character, free
import { mockReply, extractLaunchDraft, helloMessage, AGENT } from './poly-brain.mjs';
const demoSessions = new Map(); /* token → wallet; a demo "signature" is accepted unverified: nothing here is real */
export function demoStatus() { return { enabled: true, agent: AGENT, demo: true, wallet: 'DemoPoly1111111111111111111111111111111111', mint: String(process.env.POLY_MINT || 'xNoQpdhmPPKhTmwDTP9PjmBBKV46RGBTzTJGSmawUQT'), siHost: 'embercurve.si', campfire: true, door: { guestDay: 8, walletDay: 40, holderDay: 150, holdMin: 1, emberMin: 50_000 }, knowledge: { files: 6, passages: 240, core: true } }; }
export function demoHello(wallet) { if (!/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(String(wallet || ''))) throw new Error('wallet: a Solana address'); const token = `demo-${Math.random().toString(36).slice(2, 14)}`; demoSessions.set(token, wallet); return { token, tier: 'holder', exp: Math.floor(Date.now() / 1000) + 86_400, allowance: 150, held: { poly: 1_250_000, ember: 72_400 }, left: 150, demo: true }; }
export function demoSession(token) { const w = demoSessions.get(String(token || '')); return w ? { wallet: w, tier: 'holder', exp: Math.floor(Date.now() / 1000) + 86_400, allowance: 150, left: 150 } : null; }
export async function demoChat(text, { token = '' } = {}) {
  const t = String(text || '').trim(); if (!t) throw Object.assign(new Error('say something'), { statusCode: 400 });
  const raw = mockReply([{ role: 'user', text: t }]); const { text: reply, draft } = await extractLaunchDraft(raw);
  return { reply: reply.replace(/\s*\(Set POLY_AGENT_KEY[^)]*\)/, ' (Demo server: the live one answers from Ember\'s own tables and the handbook.)'), draft, agent: AGENT, tier: demoSessions.has(token) ? 'holder' : 'guest', left: demoSessions.has(token) ? 149 : 7, demo: true, hello: helloMessage('demo').slice(0, 12) };
}
