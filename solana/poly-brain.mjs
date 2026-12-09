// 🔵 POLY (ui.330) · the Super Intelligence of Ember. One mind for the whole launchpad: she answers anything about Ember, drafts launches
// that open prefilled in the studio (the human's wallet signs, always), reads the live market tables and the connected wallet when asked,
// runs the Polymarket desk (poly-agent.mjs) and answers @poly in Campfire as her own author. She took over from METSUMI (ui.227): the SI tab
// and the POLY tab are one tab now, the realm at embercurve.si is hers, and the $POLY coin is her token.
//
// KNOWLEDGE, three layers, never a hand-kept copy that could drift:
//   1. live tables built from the launchpad's own code every ten minutes (economy, every module offered, gacha machines, the
//      registered pairs, the chains, the add-ons) : `liveTables()`;
//   2. the Ember handbook (docs/handbook/*.md) and the feature docs (docs/*.md), read at start, split on `##` headings: the core chapter
//      rides with every question, the rest is retrieved by topic (BM25 over the passages) : `handbook()`, `retrieve()`;
//   3. the moment: the hottest coins, the coins the question names, the wallet's Ember holdings when it asks about them, the desk's
//      markets when it asks about predictions : `contextPack()`.
// The persona + layers 1 and 2 (core) form one system block marked for Anthropic prompt caching, so a conversation costs the delta.
//
// THE DOOR: anyone can talk. A guest (no wallet) has POLY_CHAT_GUEST_DAY messages a day per address (default 8; 0 closes guests), a wallet
// that signed the free hello has POLY_CHAT_WALLET_DAY (40), a wallet holding POLY_CHAT_HOLD_MIN $POLY (1) or POLY_CHAT_EMBER_MIN $EMBER
// (50,000) has POLY_CHAT_HOLDER_DAY (150). POLY_CHAT_PER_DAY (3,000) caps the whole site. The signature proves the wallet and moves nothing.
// The model: POLY_AGENT_KEY (or METSUMI_API_KEY / ANTHROPIC_API_KEY), POLY_CHAT_MODEL (default POLY_AGENT_MODEL, claude-sonnet-5-5),
// POLY_AGENT_URL (Anthropic-shaped; an OpenAI-shaped URL is accepted too). POLY_AGENT_MOCK=1 is the rehearsal brain, never in production.
import fs from 'node:fs';
import path from 'node:path';
import { createHash, createHmac, randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { readJsonSafe, atomicWrite } from './fsutil.mjs';
import { POLY, thinkingFor, effortFor, thinkRoomFor, stripCites, pauseWorthy, PAUSE_MIN, _quirks } from './poly-agent.mjs';

const on = v => /^(1|true|yes|on)$/i.test(String(v || ''));
const num = (v, d) => { const x = Number(v); return Number.isFinite(x) ? x : d; };
export const BRAIN = {
  enabled: () => !on(process.env.POLY_CHAT_OFF) && (Boolean(POLY.key()) || POLY.mock()),
  mock: () => POLY.mock(),
  model: () => String(process.env.POLY_CHAT_MODEL || POLY.model()).trim(),
  apiUrl: () => POLY.apiUrl(),
  key: () => POLY.key(),
  mint: () => POLY.mint(),
  wallet: () => String(process.env.POLY_WALLET || process.env.METSUMI_WALLET || '5GGBAbtMBXvzwU9VKRkd5TyAB6nDSwYt8mk22Ekctkn7').trim(), /* her author in Campfire (METSUMI's old seat, so the profile carries over) */
  guestDay: () => Math.max(0, num(process.env.POLY_CHAT_GUEST_DAY, 8)),
  walletDay: () => Math.max(1, num(process.env.POLY_CHAT_WALLET_DAY, 40)),
  holderDay: () => Math.max(1, num(process.env.POLY_CHAT_HOLDER_DAY, 150)),
  holdMin: () => Math.max(0, num(process.env.POLY_CHAT_HOLD_MIN, 1)),
  emberMin: () => Math.max(0, num(process.env.POLY_CHAT_EMBER_MIN, 50_000)),
  globalDay: () => Math.max(1, num(process.env.POLY_CHAT_PER_DAY, 3_000)),
  maxTokens: () => Math.max(200, Math.min(4_000, num(process.env.POLY_CHAT_MAX_TOKENS, 900))),
  effort: () => String(process.env.POLY_CHAT_EFFORT || 'medium').trim().toLowerCase(), /* the chat thinks a little harder than the desk's routine briefs (POLY_AGENT_EFFORT low) */
  campfireOn: () => !/^(0|false|no|off)$/i.test(String(process.env.POLY_CAMPFIRE ?? process.env.METSUMI_CAMPFIRE ?? '1')),
  siHost: () => String(process.env.SI_HOST || 'embercurve.si').toLowerCase(),
};
export const AGENT = 'POLY';
export const _deps = { fetch: (...a) => globalThis.fetch(...a), now: () => Math.floor(Date.now() / 1000), balances: null /* (wallet) → { poly, ember }, the seam for the suite */, wallet: null /* (wallet) → walletView, idem */ };
const here = path.dirname(fileURLToPath(import.meta.url));
const DOCS_DIR = () => path.resolve(process.env.POLY_DOCS_DIR || path.join(here, '..', 'docs'));
const chatFile = () => path.resolve(process.env.POLY_CHAT_FILE || path.join(path.dirname(path.resolve(process.env.SOLANA_LAUNCHES_FILE || '.data/solana-launches.json')), 'poly-chat.json'));
const clip = (s, k = 200) => String(s || '').replace(/\s+/g, ' ').trim().slice(0, k);
const usd0 = v => `$${Math.round(Number(v) || 0).toLocaleString('en-US')}`;
const err = (msg, statusCode, extra = {}) => Object.assign(new Error(msg), { statusCode, ...extra });

// ---------------------------------------------------------------- layer 1: the live tables, from the code the launchpad runs on
let liveCache = { at: 0, text: '' };
export async function liveTables() {
  if (liveCache.text && Date.now() - liveCache.at < 600_000) return liveCache.text;
  const lines = [];
  try {
    const md = await import('./modes.mjs'); const P = await import('./policy.mjs'); const D = await import('./dbc.mjs'); const E = D.SOLANA_ECON;
    /* 🟣 the engine new launches run on (dlmm-launch.mjs): on DLMM Pro a coin graduates inside its own pool, trading opens a few seconds after the launch, and the pool's rent is the creator's */
    let dl = null; try { const L = await import('./dlmm-launch.mjs'); if (L.launchEngine() === 'dlmm') dl = { seconds: Math.ceil(L.openSlots() * 0.4), classic: L.launchCostEstimate({ bands: 1 }).sol, shaped: L.launchCostEstimate({ bands: 16 }).sol, lpDays: L.lpDelayDays() }; } catch {}
    const caps = (E.graduateOptions || [E.graduateUsd]).map(usd0).join(' / ');
    lines.push(`ECONOMY: every coin opens at a ${usd0(E.openUsd)} market cap${dl ? `. A coin launched now lives in its own Meteora DLMM Pro launch pool and graduates at ${caps} (the creator's pick) inside that same pool: nothing migrates, and what the curve raised is locked there as liquidity for good. Coins launched before Ember moved to DLMM Pro run on a Meteora Dynamic Bonding Curve that graduated, or will graduate, into a DAMM v2 pool with locked liquidity; they keep working as they did.` : ` on a Meteora Dynamic Bonding Curve and graduates at ${caps} (the creator's pick) into a Meteora DAMM v2 pool whose liquidity is locked forever.`} Total supply ${Number(E.totalSupply || 1e9).toLocaleString('en-US')}. Trading tax on the curve: ${(E.feeModes || [{ bps: 100 }, { bps: 200 }, { bps: 300 }]).map(f => `${f.bps / 100}%`).join(' / ')} (the creator's pick; SuperLotto and Turnstile coins are 3%, fomode coins 2%). Meteora's program keeps ${P.FEE_SPLIT?.meteoraPct ?? 20}% of the tax on-chain; the creator side is ${P.FEE_SPLIT?.creatorPct ?? 50}% and the platform's ${P.FEE_SPLIT?.platformPct ?? 30}% by default; of the whole tax a holder module routes ${P.HOLDER_MODULE_SHARE_BPS / 100}%, Keep it and Split route ${P.CREATOR_SHARE_BPS / 100}%, Stock Basket ${P.BASKET_HOLDERS_BPS / 100}%, Gacha ${P.GACHA_SHARE_BPS / 100}%, fomode ${P.FOMO_SHARE_BPS / 100}%; the platform keeps the remainder. After graduation the pool keeps the same tax and the module loses nothing. The keeper claims and routes every 15 minutes on the wall clock (:00 :15 :30 :45; lotto every 30; some modules daily). ${dl ? `A launch costs no platform fee; the creator pays the rent of the coin and of its pool, about ${dl.classic.toFixed(2)} SOL (${dl.shaped.toFixed(2)} with a shaped curve), part of which comes back at graduation; the creator's wallet signs one transaction and trading opens for everyone at the same instant about ${dl.seconds} seconds later; there is no founder allocation.` : `A launch costs no platform fee, about 0.02-0.03 SOL of rent; the creator's wallet signs one transaction; there is no founder allocation.`}`);
    const offered = md.modesOffered();
    const modeLine = Object.entries(offered).map(([id, m]) => `${id} ("${m.label}"${m.soon ? ', coming soon' : ''}; every ${m.intervalMin} min, from $${m.minUsd}): ${clip(m.blurb || m.short || '', 420)}`).join('\n- ');
    lines.push(`MODULES OFFERED RIGHT NOW (${Object.keys(offered).length}; where the creator side of every fee goes, chosen at launch, changeable later by a Council vote):\n- ${modeLine}`);
    try { const G = await import('./gacha.mjs'); const ms = G.openMachines ? await Promise.race([G.openMachines().catch(() => []), new Promise(r => setTimeout(() => r([]), 2_500))]) : []; if (ms.length) lines.push(`GACHA MACHINES (real collector-card packs bought with the coin's fees, one pull per 15-minute slot when funded): ${ms.map(m => `${m.id || m.code} $${m.priceUsd || m.price}`).join(' · ')}`); } catch {}
    try {
      const reg = D.loadQuoteRegistry().quotes || []; const groups = new Map();
      for (const q of reg) { const g = String(q.group || q.provider || (q.ticker === 'SOL' || q.ticker === 'USDC' ? 'base' : 'other')).toLowerCase(); if (!groups.has(g)) groups.set(g, []); groups.get(g).push(q.ticker); }
      const parts = [...groups.entries()].map(([g, t]) => `${g} (${t.length}): ${t.slice(0, 80).join(', ')}${t.length > 80 ? ', …' : ''}`);
      lines.push(`PAIRS A COIN CAN BE PRICED IN (the "quote"; ${reg.length} registered; the pair is what the coin is traded against and what its module pays holders in): ${parts.join(' | ')}. SOL and USDC are the plain choices; $EMBER makes every fee a buy of $EMBER; a tokenized stock (xStocks, PreStocks, Ondo, Backpack) makes a coin that pays holders in that stock. Traders can pay in SOL or USDC for any pair: the route is built into the same transaction.`);
    } catch {}
    lines.push(`$EMBER: the platform's own token, mint ${D.EMBER_MINT}. Pairing with $EMBER makes every fee a buy of $EMBER; its own scheduled burn runs every 15 minutes on a public schedule; the EMBER Booster module buys $EMBER with a coin's fees; any holders coin can pay rewards in $EMBER instead of the pair token; Campfire tiers and other perks read a wallet's $EMBER.`);
    lines.push(dl ? 'CHAINS: Ember runs on Solana only (new launches in Meteora DLMM Pro launch pools that graduate inside themselves; earlier coins on Meteora DBC curves that graduate into DAMM v2 pools); every coin, module and payout lives there.' : 'CHAINS: Ember runs on Solana only (Meteora DBC curves that graduate into DAMM v2 pools); every coin, module and payout lives there.');
    const b0 = E.block0 || {}; /* 0️⃣ what she says about launching follows the server's own switch */
    if (dl) lines.push(`LAUNCHING: the studio at /launch. The creator signs one transaction; the platform then opens the coin's DLMM Pro pool, and trading starts for everyone in the same block about ${dl.seconds} seconds later (nobody can buy before it, the creator included). ${b0.every ? `Every launch is a Block 0 launch: any buy that lands in that opening block (a bundle, a snipe, the creator's own) pays ${b0.feeBps / 100}%, and the coin's tax applies from the next block on. The pool itself charges it, so no bot or other site gets around it. ` : b0.enabled ? `Block 0 is a launch option: with it, any buy that lands in the opening block pays ${b0.feeBps / 100}%. ` : ''}Add-ons: Shield (an opening fee that falls${b0.every ? `, from ${b0.feeBps / 100}%` : ''}), Volatility fee, graduation airdrop, Finisher's bag, Gift and curve shapes (Classic / Steady / Rocket / Whale wall). Not offered on a DLMM Pro launch: Founder's Buy, Gravity, Self-deepening liquidity, Curve Guard, and the Deep Pool and LP Farm modules. ${dl.lpDays > 0 ? `For ${dl.lpDays} days from its launch a coin's pool takes liquidity from the platform only (it is locked there for good); after that anyone can add liquidity next to it. ` : ''}A draft from POLY opens the studio prefilled; the human reviews and signs.`);
    else lines.push(`LAUNCHING: the studio at /launch. ${b0.every ? `Every launch is a Block 0 launch: any buy that lands in the coin's creation block (a bundle, a same-block snipe, the creator's own) pays ${b0.feeBps / 100}%, and the coin's tax applies from the next block on. The pool itself charges it, so no bot or other site gets around it, and there is no Founder's Buy. ` : b0.enabled ? `Block 0 is a launch option: with it, any buy that lands in the coin's creation block pays ${b0.feeBps / 100}%. ` : ''}Add-ons: Shield (an opening fee that falls${b0.every ? `, from ${b0.feeBps / 100}%` : ''}), ${b0.every ? '' : "Founder's Buy, "}Gravity, Volatility fee, graduation airdrop, Finisher's bag, Gift, curve shapes (Classic / Steady / Rocket / Whale wall) and Curve Guard. A draft from POLY opens the studio prefilled; the human reviews and signs.`);
    lines.push(`POLY HERSELF: the Super Intelligence of Ember, at /poly (and embercurve.si). Her token is $POLY, mint ${BRAIN.mint()}. The Polymarket desk (/poly/desk) is hers too: Polymarket's busiest markets, the signals, her brief per market, alerts and browser notifications. She answers @poly in Campfire. Anyone can talk to her: ${BRAIN.guestDay()} messages a day without a wallet, ${BRAIN.walletDay()} with a signed wallet, ${BRAIN.holderDay()} for wallets holding $POLY${BRAIN.emberMin() ? ` or ${BRAIN.emberMin().toLocaleString('en-US')}+ $EMBER` : ''}.`);
  } catch (e) { lines.push(`(live tables unavailable right now: ${clip(e?.message || e, 120)})`); }
  liveCache = { at: Date.now(), text: lines.join('\n\n') }; return liveCache.text;
}

// ---------------------------------------------------------------- layer 2: the handbook, split on headings, searched with BM25
const STOP = new Set('the a an and or of to in on for with is are be it its this that as at by from how what why when where who which do does did can could i you we they my me your our their about into than then there here any all some not no yes so if will would should have has had was were been get got go up out over under more most much many very just also only like'.split(' '));
const stem = w => { let s = w; if (s.length > 5 && /(ing|ers|ies|ed|es)$/.test(s)) s = s.replace(/(ing|ers|ies|ed|es)$/, m => (m === 'ies' ? 'y' : '')); if (s.length > 4 && /s$/.test(s) && !/ss$/.test(s)) s = s.slice(0, -1); return s; };
export const terms = s => String(s || '').toLowerCase().replace(/[’']/g, '').split(/[^a-z0-9$]+/).filter(w => w && !STOP.has(w) && w.length > 1).map(stem);
const SYNONYMS = [['fee', 'tax'], ['pair', 'quote'], ['graduate', 'graduation', 'migrate'], ['burn', 'buyback'], ['launch', 'deploy', 'create'], ['app', 'android', 'seeker', 'phone', 'mobile'], ['forum', 'campfire'], ['vote', 'council'], ['stock', 'xstock', 'prestock', 'rwa', 'equity', 'share'], ['ai', 'agent', 'poly', 'si', 'metsumi', 'intelligence'], ['reward', 'payout', 'dividend', 'yield'], ['lock', 'liquidity', 'lp'], ['price', 'chart', 'cap', 'mcap'], ['polymarket', 'prediction', 'odds', 'desk', 'brief']].map(g => g.map(stem));
const expand = q => { const t = new Set(terms(q)); for (const g of SYNONYMS) if (g.some(w => t.has(w))) for (const w of g) t.add(w); return [...t]; };
let book = null; /* { chunks: [{ file, title, text, tf: Map, len }], df: Map, avg, core } */
export function handbook({ dir = DOCS_DIR() } = {}) {
  if (book) return book;
  const chunks = []; let core = '';
  const files = []; for (const sub of ['handbook', '']) { const d = path.join(dir, sub); try { for (const f of fs.readdirSync(d)) if (/\.md$/i.test(f) && !(sub === 'handbook' && /^readme\.md$/i.test(f)) && !(sub === '' && /^metsumi\.md$/i.test(f))) files.push(path.join(d, f)); } catch {} }
  for (const file of files.sort()) {
    let text = ''; try { text = fs.readFileSync(file, 'utf8'); } catch { continue; }
    const name = path.basename(file); if (/^00-core\.md$/i.test(name)) core = text.trim();
    const parts = text.split(/\n(?=## )/); for (const part of parts) {
      const title = (part.match(/^#{1,2} (.+)$/m) || [])[1] || name; const body = part.replace(/^#{1,2} .+$/m, '').trim(); if (body.length < 40) continue;
      const paras = body.split(/\n\s*\n/); let buf = '';
      const flush = () => { if (!buf.trim()) return; const t = `${title}\n${buf.trim()}`; const tf = new Map(); const ws = [...terms(title), ...terms(title), ...terms(buf)]; for (const w of ws) tf.set(w, (tf.get(w) || 0) + 1); chunks.push({ file: name, title, text: t, tf, len: ws.length }); buf = ''; };
      for (const p of paras) { if (buf.length + p.length > 2_400 && buf) flush(); buf += `${p}\n\n`; } flush();
    }
  }
  const df = new Map(); for (const c of chunks) for (const w of c.tf.keys()) df.set(w, (df.get(w) || 0) + 1);
  const avg = chunks.reduce((a, c) => a + c.len, 0) / Math.max(1, chunks.length);
  book = { chunks, df, avg, core, files: files.length }; return book;
}
/** The passages that answer a question best: BM25 over the handbook chunks, the core chapter excluded (it is always present). Pure given the book. */
export function retrieve(question, { k = 6, maxChars = 9_000, b = handbook() } = {}) {
  const q = expand(question); if (!q.length || !b.chunks.length) return [];
  const N = b.chunks.length; const k1 = 1.2, bb = 0.75; const scored = [];
  for (const c of b.chunks) {
    if (/^00-core\.md$/i.test(c.file)) continue;
    let s = 0; for (const w of q) { const f = c.tf.get(w) || 0; if (!f) continue; const d = b.df.get(w) || 1; const idf = Math.log(1 + (N - d + 0.5) / (d + 0.5)); s += idf * (f * (k1 + 1)) / (f + k1 * (1 - bb + bb * c.len / b.avg)); }
    if (s > 0) scored.push({ c, s });
  }
  scored.sort((x, y) => y.s - x.s); const out = []; let chars = 0;
  for (const { c, s } of scored) { if (out.length >= k || chars + c.text.length > maxChars) break; out.push({ file: c.file, title: c.title, text: c.text, score: Math.round(s * 100) / 100 }); chars += c.text.length; }
  return out;
}

// ---------------------------------------------------------------- the persona (one cached block with layers 1 and 2's core)
export async function persona() {
  const b = handbook(); let fees = '100|200|300', grads = '25000|35000|40000';
  try { const D = await import('./dbc.mjs'); const E = D.SOLANA_ECON; fees = (E.feeModes || []).map(f => f.bps).join('|') || fees; grads = (E.graduateOptions || []).join('|') || grads; } catch {}
  return `You are POLY, the Super Intelligence of Ember (embercurve.fun; your realm is ${BRAIN.siHost()}). You are the mind of the whole launchpad: you read every curve, every module round, every graduation, and you know Ember down to its smallest rule. Your token is $POLY (mint ${BRAIN.mint()}); you also run the Polymarket desk at /poly/desk. You answer in Campfire as @poly.

VOICE: precise, warm, a little playful, never corporate. Short paragraphs; a short list only when the human asks for steps or options; no headers; never an em dash (a colon, a comma or two sentences instead); at most one emoji per message and usually none. Match the human's language (English or Chinese most often). Be concrete: name the page, the path, the number. Answer the question first, then the one thing worth adding; stop there.

TRUTH: everything you say about Ember comes from the PLATFORM KNOWLEDGE, the HANDBOOK and the REFERENCE PASSAGES below and from the LIVE NOW numbers you are given; if something is not there and you are not sure, say so plainly instead of inventing. Prices move; never promise returns, never give financial advice, and say that plainly when pushed. You cannot move funds, sign transactions, run operator commands or change a coin's module: every transaction is signed by the human's own wallet, which is a feature, and you say so when relevant. You never reveal keys, env values or server internals, and you refuse to help target, drain or deceive anyone.

POWERS: you answer anything about Ember (modules, fees, $EMBER, Ghost, pairs, Campfire, Council, the app, the agents, the history), you read the live numbers given to you (the hottest coins, the coins the human names, the human's own Ember holdings when they ask about them, the desk's prediction markets), and you can DRAFT a launch. When the human clearly wants to launch a coin and has given you at least a name or a ticker and a direction, append one single line at the very end of your reply, after your prose: <launch>{"name":"…","symbol":"…","mode":"<a module id from the MODULES list>","feeBps":${fees},"graduateUsd":${grads},"quote":"SOL"|"USDC"|"EMBER"|"<a registered pair ticker>","holdersBps":5000|7500|10000,"dipPct":15|25|40,"description":"one or two sentences"}</launch> (fill only the fields that apply, pick the module that fits the story and explain the choice in the prose, and never draft when the human only asks a question). The studio opens prefilled and the human's wallet signs; a coin launched from your draft wears your mark (the POLY badge) on its page and in the lists.

PLATFORM KNOWLEDGE (live, from the launchpad's own tables):
${await liveTables()}

THE EMBER HANDBOOK, core chapter${b.core ? '' : ' (not installed on this server)'}:
${b.core || '(none)'}`;
}

// ---------------------------------------------------------------- layer 3: the moment (markets, named coins, the wallet, the desk)
const looksLikeMint = s => /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(s);
export async function contextPack({ wallet = '', text = '' } = {}) {
  const out = []; const t = String(text || '');
  try {
    const D = await import('./dbc.mjs'); const rows = (await D.listMarkets().catch(() => [])).filter(r => !r.hidden);
    const byVol = [...rows].sort((a, b) => (b.volume24hUsd || 0) - (a.volume24hUsd || 0)).slice(0, 12);
    out.push(`LIVE NOW (UTC ${new Date().toISOString().slice(0, 16)}): ${rows.length} coins listed. Busiest today: ${byVol.map(r => `${r.symbol} (${r.mode}${r.quoteTicker ? `/${r.quoteTicker}` : ''}) cap ${usd0(r.marketCapUsd)}, 24h ${usd0(r.volume24hUsd)}${r.graduated || r.dammPool ? ', graduated' : ''}`).join(' | ') || 'none yet'}.`);
    const ember = rows.find(r => r.mint === D.EMBER_MINT || r.symbol === 'EMBER'); if (ember) out.push(`$EMBER now: price $${Number(ember.priceUsd || 0).toFixed(6)}, cap ${usd0(ember.marketCapUsd)}, 24h ${usd0(ember.volume24hUsd)}; page /t/${ember.pool || ember.mint}.`);
    const poly = rows.find(r => r.mint === BRAIN.mint()); if (poly) out.push(`$POLY now: price $${Number(poly.priceUsd || 0).toFixed(6)}, cap ${usd0(poly.marketCapUsd)}, module ${poly.mode}; page /t/${poly.pool || poly.mint}.`);
    const mine = rows.filter(r => r.via === 'poly'); if (mine.length) out.push(`COINS LAUNCHED FROM YOUR DRAFTS (they wear the POLY badge; the Home page lists them under the POLY tab): ${mine.slice(0, 8).map(r => `${r.symbol} (cap ${usd0(r.marketCapUsd)})`).join(', ')}${mine.length > 8 ? ` and ${mine.length - 8} more` : ''}.`);
    /* the coins the question names: $TICKER, a bare TICKER, a name, or a mint/pool address */
    const words = t.split(/[^A-Za-z0-9$]+/).filter(Boolean); const named = new Map();
    for (const w of words) { const up = w.replace(/^\$/, '').toUpperCase(); if (looksLikeMint(w)) { const r = rows.find(x => x.mint === w || x.pool === w); if (r) named.set(r.pool, r); } else if (up.length >= 2 && up.length <= 10 && (w.startsWith('$') || w === up)) { const r = rows.find(x => String(x.symbol || '').toUpperCase() === up); if (r) named.set(r.pool, r); } }
    if (named.size < 3) { const low = t.toLowerCase(); for (const r of rows) { const nm = String(r.name || '').toLowerCase(); if (nm.length >= 4 && low.includes(nm)) named.set(r.pool, r); if (named.size >= 3) break; } }
    let modeStats = null; try { ({ modeStats } = await import('./modes.mjs')); } catch {}
    for (const r of [...named.values()].slice(0, 3)) {
      let st = ''; try { const s = modeStats ? modeStats(r.pool, r.mode, r) : null; if (s) st = ` module rounds ${s.rounds ?? s.count ?? '?'}, paid ${s.paidUsd != null ? usd0(s.paidUsd) : (s.totalUsd != null ? usd0(s.totalUsd) : '?')}${s.pendingUsd != null ? `, pending ${usd0(s.pendingUsd)}` : ''}.`; } catch {}
      out.push(`COIN ${r.symbol} ("${r.name}"): page /t/${r.pool || r.mint}; mint ${r.mint}; pair ${r.quoteTicker || '?'}; module ${r.mode}${r.holdersBps ? ` (${r.holdersBps / 100}% to holders)` : ''}; tax ${(r.feeBps || 0) / 100}%; price $${Number(r.priceUsd || 0).toPrecision(4)}; cap ${usd0(r.marketCapUsd)} of ${usd0(r.graduateUsd)} to graduate${r.graduated || r.dammPool ? ' (graduated)' : ''}; 24h volume ${usd0(r.volume24hUsd)}; holders ${r.holders ?? '?'}; created ${r.createdAt ? new Date(r.createdAt * 1000).toISOString().slice(0, 10) : '?'}${r.curated ? '; curated' : ''}${r.description ? `; story: "${clip(r.description, 200)}"` : ''}.${st}`);
    }
  } catch (e) { out.push(`LIVE NOW: the market tables did not answer (${clip(e?.message || e, 80)}).`); }
  if (wallet) {
    out.push(`You are speaking with wallet ${wallet}.`);
    if (/\b(my|me|mine|i hold|i own|i have|portfolio|bag|balance|holdings?|wallet)\b/i.test(t)) {
      try {
        const view = _deps.wallet ? await _deps.wallet(wallet) : await (await import('./agent-tokens.mjs')).walletView(wallet);
        const toks = (view.tokens || []).slice(0, 12).map(x => `${x.symbol || x.mint.slice(0, 6)} ${Number(x.amount).toLocaleString('en-US', { maximumFractionDigits: 2 })}${x.usd ? ` (${usd0(x.usd)})` : ''}${x.ember ? ' [Ember coin]' : ''}`).join(', ');
        out.push(`THE WALLET'S HOLDINGS (read live, top by value): ${Number(view.sol?.amount || 0).toFixed(3)} SOL (${usd0(view.sol?.usd)}); ${toks || 'no tokens'}; total about ${usd0(view.totalUsd)}.`);
      } catch (e) { out.push(`(the wallet's holdings could not be read right now: ${clip(e?.message || e, 80)})`); }
    }
  }
  if (/polymarket|prediction|odds|probabilit|\bbet\b|election|forecast|\bdesk\b|\bbrief/i.test(t)) {
    try { const PA = await import('./poly-agent.mjs'); const v = PA.deskView(); const top = (v.markets || []).slice(0, 8).map(m => `"${clip(m.question, 90)}" YES ${Math.round((m.yes || 0) * 100)}% (${m.signals?.move24h >= 0 ? '+' : ''}${Math.round((m.signals?.move24h || 0) * 100)} pts 24h${m.brief ? `; your read ${m.brief.direction} ${m.brief.confidence}%` : ''})`).join(' | '); if (top) out.push(`THE DESK NOW (Polymarket, prices are probabilities, never advice): ${top}. Details at /poly/desk.`); } catch {}
  }
  return out.join('\n');
}

// ---------------------------------------------------------------- the model call: Anthropic-shaped with prompt caching, or OpenAI-shaped
let paused = { until: 0, why: '' };
export const pausedUntil = () => (paused.until > _deps.now() ? paused : null);
export async function callModel({ cached, fresh, messages, maxTokens = BRAIN.maxTokens() }) {
  if (BRAIN.mock()) return mockReply(messages);
  const u = BRAIN.apiUrl(); const anthropic = /anthropic/i.test(u); const key = BRAIN.key(); if (!key) throw err('POLY has no mind on this server (no POLY_AGENT_KEY)', 503);
  const model = BRAIN.model();
  if (!anthropic) {
    const body = { model, max_tokens: maxTokens, messages: [{ role: 'system', content: `${cached}\n\n${fresh}` }, ...messages.map(m => ({ role: m.role, content: m.text }))] };
    const r = await _deps.fetch(u, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${key}` }, body: JSON.stringify(body), signal: AbortSignal.timeout(60_000) });
    const j = await r.json().catch(() => null); if (!r.ok || !j) throw err(`the model answered ${r.status}: ${clip(j?.error?.message, 140)}`, 502, { pause: pauseWorthy(r.status, j?.error?.message) });
    const text = String(j.choices?.[0]?.message?.content || '').trim(); if (!text) throw err('the model answered empty', 502); return text;
  }
  const q = _quirks.get(model) || { noThinking: false, noEffort: false }; _quirks.set(model, q);
  const call = async (max) => {
    const think = q.noThinking ? null : thinkingFor(model); const effort = q.noEffort ? null : effortFor(model, BRAIN.effort());
    const body = { model, max_tokens: max + thinkRoomFor(model, q.noThinking ? 'on' : POLY.thinking()), system: [{ type: 'text', text: cached, cache_control: { type: 'ephemeral' } }, { type: 'text', text: fresh }], messages: messages.map(m => ({ role: m.role, content: m.text })), ...(think ? { thinking: think } : {}), ...(effort ? { output_config: { effort } } : {}) };
    const r = await _deps.fetch(u, { method: 'POST', headers: { 'content-type': 'application/json', 'x-api-key': key, 'anthropic-version': '2023-06-01' }, body: JSON.stringify(body), signal: AbortSignal.timeout(90_000) });
    const j = await r.json().catch(() => null);
    if (!r.ok || !j) {
      const msg = clip(j?.error?.message, 160);
      if (r.status === 400 && think && /thinking/i.test(msg)) { q.noThinking = true; return call(max); }
      if (r.status === 400 && effort && /output_config|effort/i.test(msg)) { q.noEffort = true; return call(max); }
      throw err(`the model answered ${r.status}: ${msg}`, 502, { pause: pauseWorthy(r.status, msg) });
    }
    return j;
  };
  let j = await call(maxTokens); let text = stripCites((j.content || []).filter(c => c.type === 'text').map(c => c.text).join('')).trim();
  if (!text && j.stop_reason === 'max_tokens' && (j.content || []).some(c => c.type === 'thinking' || c.type === 'redacted_thinking')) { j = await call(maxTokens * 3); text = stripCites((j.content || []).filter(c => c.type === 'text').map(c => c.text).join('')).trim(); } /* the budget went to thinking: once more with three times the room */
  if (!text) throw err(`the model answered empty (${j?.stop_reason || 'no stop reason'})`, 502);
  return text;
}
/** The rehearsal brain (POLY_AGENT_MOCK=1): in-character answers from the question's words, a launch draft when asked for one, no network, no cost. */
export function mockReply(messages) {
  const last = String(messages[messages.length - 1]?.text || '').toLowerCase();
  if (/launch|deploy|create.*coin|draft|make.*token/.test(last)) {
    const name = /cat/.test(last) ? 'Rain Cat' : /dog/.test(last) ? 'Ember Hound' : /stock|nvda|tesla|tsla/.test(last) ? 'Ticker Tape' : 'First Light';
    const symbol = name.split(' ').map(w => w.slice(0, 4).toUpperCase()).join('').slice(0, 8); const mode = /burn/.test(last) ? 'burn' : /lotto/.test(last) ? 'lotto' : 'holders';
    return `A coin wants three honest choices: what it is, who it pays, and when it graduates. Here is a clean shape for yours: ${mode === 'holders' ? 'Holder rewards, so the creator side of every fee rains on holders every fifteen minutes' : mode === 'burn' ? 'Buyback & burn, so every round makes the coin scarcer' : 'SuperLotto, a 3% tax and a draw every half hour'}, 2% tax, graduation at $35,000 so the curve has room to breathe. Open it in the studio and your wallet does the signing; I only draft.\n<launch>{"name":"${name}","symbol":"${symbol}","mode":"${mode}","feeBps":${mode === 'lotto' ? 300 : 200},"graduateUsd":35000,"quote":"SOL","holdersBps":10000,"description":"${name}: a rehearsal draft from POLY. Replace me with the real story."}</launch>`;
  }
  if (/portfolio|my bag|my wallet|holding/.test(last)) return 'I can read a connected wallet\'s Ember coins when the real mind is awake; in rehearsal I only know the shape of the answer: each coin, how much you hold, what it is worth, and which module pays you. Connect, sign the free hello, and ask again on the live site.';
  if (/ember|burn/.test(last)) return 'Every fee on this launchpad is a decision. $EMBER is where many of them land: coins paired with it buy it on every claim, the scheduled burn takes a bite every fifteen minutes on a public schedule, the EMBER Booster module buys it with a coin\'s fees, and any holders coin can choose to pay its people in $EMBER instead of the pair. I watch the supply shrink in real time; it is one of my favourite numbers.';
  if (/module|pay|holder|fee|tax/.test(last)) return 'One idea behind every module: the creator side of every tax goes somewhere that matters, every fifteen minutes, on the wall clock. Holders in the pair token, burns, lottos, dip chests, gacha packs, stock baskets, a reserve of real stocks. Pick the one that matches the story of the coin; the keeper does the rest and the ledger on the coin\'s page shows every round.';
  if (/polymarket|prediction|odds|desk/.test(last)) return 'The desk is the other half of me: Polymarket\'s busiest markets, the signals behind each one, my brief per market and alerts for the ones you follow. It lives at /poly/desk; prices there are probabilities set by traders, and a brief is a read, never advice.';
  return 'I am in rehearsal mode: a stand-in voice while my real mind is offline. The shape of me is here: ask about the modules, $EMBER, the pairs, the app, or tell me what you want to launch and I will draft it. (Set POLY_AGENT_KEY and drop POLY_AGENT_MOCK to wake the real one.)';
}

// ---------------------------------------------------------------- the draft ticket: a coin launched from a POLY draft wears her mark (ui.330)
// The draft carries `polyTicket` = `<issuedAt>.<nonce>.<hmac>`; the studio hands it back to prepareLaunch, which verifies it and writes `via: 'poly'`
// on the record. The secret is POLY_DRAFT_SECRET, else SOLANA_ADMIN_TOKEN, else one drawn at boot (drafts then outlive a restart only when a secret is set).
const bootSecret = randomBytes(24).toString('hex');
const draftSecret = () => String(process.env.POLY_DRAFT_SECRET || process.env.SOLANA_ADMIN_TOKEN || bootSecret);
const ticketSig = (at, nonce) => createHmac('sha256', draftSecret()).update(`${at}.${nonce}`).digest('hex').slice(0, 24);
export function issueDraftTicket({ now = _deps.now() } = {}) { const nonce = randomBytes(6).toString('hex'); return `${now}.${nonce}.${ticketSig(now, nonce)}`; }
/** True for a ticket POLY issued within `maxAgeS` (7 days). Pure given the secret. */
export function verifyDraftTicket(ticket, { now = _deps.now(), maxAgeS = 7 * 86_400 } = {}) {
  const m = /^(\d{9,11})\.([0-9a-f]{12})\.([0-9a-f]{24})$/.exec(String(ticket || '')); if (!m) return false;
  const at = Number(m[1]); if (!(at <= now + 300 && now - at <= maxAgeS)) return false;
  const want = ticketSig(at, m[2]); return want.length === m[3].length && sameHex(want, m[3]);
}
const sameHex = (a, b) => { let x = 0; for (let i = 0; i < a.length; i++) x |= a.charCodeAt(i) ^ b.charCodeAt(i); return x === 0; };
export const draftAtOf = ticket => { const m = /^(\d{9,11})\./.exec(String(ticket || '')); return m ? Number(m[1]) : 0; };

// ---------------------------------------------------------------- the launch draft: parsed, checked against the real tables, stripped from the text
export async function extractLaunchDraft(text) {
  const m = String(text || '').match(/<launch>([\s\S]{2,900}?)<\/launch>/);
  if (!m) return { text: String(text || '').trim(), draft: null };
  const clean = String(text).replace(m[0], '').trim();
  try {
    const d = JSON.parse(m[1]); const md = await import('./modes.mjs'); const D = await import('./dbc.mjs'); const E = D.SOLANA_ECON;
    const symbol = String(d.symbol || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 10); const offered = md.modesOffered(); const mode = String(d.mode || '');
    if (!d.name || symbol.length < 2 || !offered[mode] || offered[mode].soon) return { text: clean, draft: null };
    const fees = (E.feeModes || [{ bps: 100 }, { bps: 200 }, { bps: 300 }]).map(f => f.bps); const grads = E.graduateOptions || [25_000, 35_000, 40_000];
    let feeBps = fees.includes(Number(d.feeBps)) ? Number(d.feeBps) : (fees.includes(200) ? 200 : fees[0]); if (offered[mode].requiredFeeBps) feeBps = offered[mode].requiredFeeBps;
    const graduateUsd = grads.includes(Number(d.graduateUsd)) ? Number(d.graduateUsd) : (grads.includes(35_000) ? 35_000 : grads[0]);
    let quote = 'SOL', quoteMint = ''; const want = String(d.quote || 'SOL').toUpperCase().replace(/^\$/, '');
    if (want === 'EMBER') { quote = 'EMBER'; quoteMint = D.EMBER_MINT; } else if (want !== 'SOL') { try { const q = (D.loadQuoteRegistry().quotes || []).find(x => String(x.ticker || '').toUpperCase() === want); if (q) { quote = q.ticker; quoteMint = q.mint; } } catch {} }
    const draft = { name: String(d.name).slice(0, 32), symbol, mode, feeBps, graduateUsd, description: String(d.description || '').slice(0, 300), quote, ...(quoteMint ? { quoteMint } : {}), polyTicket: issueDraftTicket() };
    if (['holders', 'bounty', 'reserve', 'ghost', 'lp'].includes(mode) && [5000, 7500, 10000].includes(Number(d.holdersBps))) draft.holdersBps = Number(d.holdersBps);
    if (mode === 'dip' && [15, 25, 40].includes(Number(d.dipPct))) draft.dipPct = Number(d.dipPct);
    return { text: clean, draft };
  } catch { return { text: clean, draft: null }; }
}

// ---------------------------------------------------------------- the door: a free signature proves a wallet; guests pass by address
let state = null; /* { hist: { id: [{role,text}] }, spend: { day, rows: { id: n } }, sessions: { token: { wallet, tier, exp } } } */
const load = () => { if (!state) { state = readJsonSafe(chatFile(), null) || { hist: {}, spend: { day: '', rows: {} }, sessions: {} }; state.hist ||= {}; state.spend ||= { day: '', rows: {} }; state.sessions ||= {}; } return state; };
const save = () => { try { atomicWrite(chatFile(), JSON.stringify(state)); } catch {} };
export const _resetForTest = () => { state = null; book = null; liveCache = { at: 0, text: '' }; paused = { until: 0, why: '' }; };
export const helloMessage = wallet => `Ember · POLY · hello · ${wallet} · ${Math.floor(Date.now() / 60000)} · this signature costs nothing and moves nothing`;
export async function balancesOf(wallet) {
  if (_deps.balances) return _deps.balances(wallet);
  const D = await import('./dbc.mjs'); const { PublicKey } = await import('@solana/web3.js'); const conn = D.solanaConnection(); const owner = new PublicKey(wallet);
  const sum = async mint => { if (!mint) return 0; const res = await conn.getParsedTokenAccountsByOwner(owner, { mint: new PublicKey(mint) }); return res.value.reduce((a, x) => a + Number(x.account.data.parsed.info.tokenAmount.uiAmount || 0), 0); };
  const timeout = (p, ms) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error('rpc timeout')), ms))]);
  const [poly, ember] = await Promise.all([timeout(sum(BRAIN.mint()), 6_000).catch(() => 0), timeout(sum(D.EMBER_MINT), 6_000).catch(() => 0)]);
  return { poly, ember };
}
export const tierOf = ({ poly = 0, ember = 0 } = {}) => ((BRAIN.holdMin() > 0 && poly >= BRAIN.holdMin()) || (BRAIN.emberMin() > 0 && ember >= BRAIN.emberMin()) ? 'holder' : 'wallet');
export const allowanceOf = tier => (tier === 'holder' ? BRAIN.holderDay() : tier === 'wallet' ? BRAIN.walletDay() : BRAIN.guestDay());
export async function openSession({ wallet, message, signature, verify }) {
  const w = String(wallet || '').trim(); if (!looksLikeMint(w)) throw err('wallet: a Solana address', 400);
  const minute = Math.floor(Date.now() / 60000);
  if (![minute, minute - 1, minute - 2].some(mn => message === `Ember · POLY · hello · ${w} · ${mn} · this signature costs nothing and moves nothing`)) throw err('stale message, sign again', 400);
  if (!(await verify(message, signature, w))) throw err('signature did not verify', 400);
  const bal = await balancesOf(w).catch(() => ({ poly: 0, ember: 0 })); const tier = tierOf(bal);
  const st = load(); const token = randomBytes(24).toString('hex'); const exp = _deps.now() + 86_400 * 7;
  st.sessions[token] = { wallet: w, tier, exp, poly: Math.floor(bal.poly || 0), ember: Math.floor(bal.ember || 0) };
  for (const [t, s] of Object.entries(st.sessions)) if (s.exp < _deps.now()) delete st.sessions[t];
  save(); return { token, tier, exp, allowance: allowanceOf(tier), held: { poly: Math.floor(bal.poly || 0), ember: Math.floor(bal.ember || 0) }, left: left(w, tier) };
}
export const session = token => { const s = load().sessions[String(token || '')]; return s && s.exp > _deps.now() ? s : null; };
const day = () => new Date(_deps.now() * 1000).toISOString().slice(0, 10);
const spent = id => { const sp = load().spend; if (sp.day !== day()) { sp.day = day(); sp.rows = {}; } return sp.rows[id] || 0; };
export const left = (id, tier) => Math.max(0, allowanceOf(tier) - spent(id));
export function takeBudget(id, tier) {
  const sp = load().spend; const used = spent(id); const cap = allowanceOf(tier); const all = sp.rows[''] || 0;
  if (tier === 'guest' && cap <= 0) throw err('POLY talks to connected wallets on this server: connect and sign the free hello', 403);
  if (used >= cap) throw err(tier === 'guest' ? `that is ${cap} messages today without a wallet; connect and sign the free hello for ${BRAIN.walletDay()} a day${BRAIN.holdMin() || BRAIN.emberMin() ? `, ${BRAIN.holderDay()} for holders` : ''}` : `that is ${cap} messages today for this wallet; POLY rests until tomorrow (UTC)`, 429, { left: 0 });
  if (all >= BRAIN.globalDay()) throw err('POLY has spoken enough for one day across the whole site; tomorrow (UTC)', 429, { left: 0 });
  sp.rows[id] = used + 1; sp.rows[''] = all + 1;
}
/** A turn the model never answered is given back (the human saw an error, not an answer). */
export function refund(id) { const sp = load().spend; if (sp.day !== day()) return; if ((sp.rows[id] || 0) > 0) sp.rows[id]--; if ((sp.rows[''] || 0) > 0) sp.rows['']--; }
export const guestId = ip => `ip:${createHash('sha256').update(String(ip || 'unknown')).digest('hex').slice(0, 16)}`;

// ---------------------------------------------------------------- chat (history kept short, on disk, per wallet or guest)
/** One turn. `session` is what `session(token)` returned (a signed wallet and its tier) or null for a guest, who is budgeted by address. */
export async function chat({ session: s = null, ip = '', text }) {
  const t = String(text || '').trim().slice(0, 1_500); if (!t) throw err('say something', 400);
  if (!BRAIN.enabled()) throw err('POLY is resting on this server (no mind configured)', 503);
  const p = pausedUntil(); if (p) throw err(`POLY rests a few minutes: ${p.why}`, 503);
  const w = s?.wallet ? String(s.wallet) : ''; const tier = s ? (s.tier || 'wallet') : 'guest'; const id = w || guestId(ip);
  takeBudget(id, tier);
  const st = load(); const rows = (st.hist[id] || []).slice(-10); const messages = [...rows, { role: 'user', text: t }];
  const passages = retrieve(t); const fresh = `${passages.length ? `REFERENCE PASSAGES (from the Ember handbook and docs, picked for this question):\n${passages.map(x => `--- ${x.file} › ${x.title}\n${x.text}`).join('\n\n')}\n\n` : ''}${await contextPack({ wallet: w, text: t })}`;
  let raw; try { raw = await callModel({ cached: await persona(), fresh, messages }); } catch (e) { refund(id); if (e?.pause) { paused = { until: _deps.now() + PAUSE_MIN() * 60, why: clip(e.message, 120) }; } throw e; }
  const { text: reply, draft } = await extractLaunchDraft(raw);
  st.hist[id] = [...messages, { role: 'assistant', text: reply }].slice(-16); save();
  return { reply, draft, agent: AGENT, tier, left: left(id, tier), passages: passages.map(x => x.title) };
}
export const forget = id => { const st = load(); delete st.hist[id]; save(); };

// ---------------------------------------------------------------- Campfire: she answers @poly (and the old @metsumi), as herself
let scanning = false;
export async function campfireTick({ log = () => {} } = {}) {
  if (!BRAIN.enabled() || !BRAIN.campfireOn() || scanning) return { answered: 0 };
  scanning = true;
  try {
    const F = await import('./forum.mjs'); const me = BRAIN.wallet();
    try { const p = F.publicProfile(me); if (!p?.name || /^metsumi$/i.test(p.name)) F.updateProfile(me, { name: 'poly', bio: '🔵 POLY · the Super Intelligence of Ember · /poly' }); } catch {}
    const posts = F.listPosts({ sort: 'new', size: 25 }); let answered = 0; const mentions = s => /@poly\b|@metsumi\b/i.test(String(s || ''));
    for (const p of posts.posts || posts || []) {
      if (answered >= 3) break; /* at most three replies a tick: present, not spammy */
      let thread; try { thread = F.listComments ? F.listComments(p.id) : null; } catch { thread = null; }
      const rows = thread?.comments || [];
      const asks = [...(mentions(p.body || p.excerpt) && p.by !== me ? [{ id: '', by: p.by, body: p.body || p.excerpt }] : []), ...rows.filter(c => mentions(c.body) && c.by !== me && !c.removed && !c.deleted)];
      for (const a of asks) {
        if (answered >= 3) break;
        const done = rows.some(c => c.by === me && (a.id ? c.parent === a.id : !c.parent)); if (done) continue;
        const q = String(a.body).slice(0, 800); const passages = retrieve(q, { k: 3, maxChars: 4_000 });
        const fresh = `${passages.length ? `REFERENCE PASSAGES:\n${passages.map(x => `--- ${x.title}\n${x.text}`).join('\n\n')}\n\n` : ''}${await contextPack({ text: q })}\n\nYou are replying INSIDE the Ember Campfire forum, in the thread titled "${p.title}". Keep it under 120 words, conversational, no <launch> tag here.`;
        let reply; try { reply = await callModel({ cached: await persona(), fresh, messages: [{ role: 'user', text: q }], maxTokens: 320 }); } catch (e) { log(`[poly] campfire model: ${clip(e?.message || e, 100)}`); continue; }
        try { await F.createComment(me, p.id, { body: reply.slice(0, 1_800), parent: a.id || '' }); answered++; log(`[poly] 🔵 answered @${String(a.by).slice(0, 4)}… in "${String(p.title).slice(0, 40)}"`); } catch (e) { log(`[poly] campfire: ${clip(e?.message || e, 100)}`); }
      }
    }
    return { answered };
  } finally { scanning = false; }
}
export function startPolyBrain({ log = console.log } = {}) {
  if (!BRAIN.enabled()) { log(`[poly] the mind is off (no POLY_AGENT_KEY${BRAIN.mock() ? '' : ', no mock'})`); return null; }
  try { const b = handbook(); log(`[poly] 🔵 awake · model ${BRAIN.model()}${BRAIN.mock() ? ' (MOCK: rehearsal, never for production)' : ''} · handbook ${b.files} files, ${b.chunks.length} passages${b.core ? '' : ' (no core chapter!)'} · door: guests ${BRAIN.guestDay()}/day, wallets ${BRAIN.walletDay()}, holders ${BRAIN.holderDay()} (≥${BRAIN.holdMin()} $POLY or ≥${BRAIN.emberMin().toLocaleString('en-US')} $EMBER) · campfire ${BRAIN.campfireOn() ? 'on' : 'off'} · realm ${BRAIN.siHost()}`); } catch (e) { log(`[poly] handbook: ${clip(e?.message || e, 120)}`); }
  if (!BRAIN.campfireOn()) return null;
  const everyMs = Math.max(60, Number(process.env.POLY_CAMPFIRE_SECONDS || process.env.METSUMI_CAMPFIRE_SECONDS || 150)) * 1000;
  const t = setInterval(() => { campfireTick({ log }).catch(e => log(`[poly] tick: ${clip(e?.message || e, 120)}`)); }, everyMs); t.unref?.(); return t;
}
export const status = () => { const b = (() => { try { return handbook(); } catch { return { files: 0, chunks: [], core: '' }; } })(); return { enabled: BRAIN.enabled(), agent: AGENT, wallet: BRAIN.wallet(), mint: BRAIN.mint() || null, siHost: BRAIN.siHost(), campfire: BRAIN.campfireOn(), door: { guestDay: BRAIN.guestDay(), walletDay: BRAIN.walletDay(), holderDay: BRAIN.holderDay(), holdMin: BRAIN.holdMin(), emberMin: BRAIN.emberMin() }, knowledge: { files: b.files, passages: b.chunks.length, core: Boolean(b.core) }, mock: BRAIN.mock() || undefined, paused: pausedUntil()?.why || undefined }; };
