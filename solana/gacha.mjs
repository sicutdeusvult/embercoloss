// 🎴 Gacha (ui.160): the module side of a coin's fees buys Jupiter Gacha packs (Collector Crypt's Pokemon machines: real graded slabs,
// vaulted, tokenized on Solana) and every hour the cards go to holders drawn by lot. How a round runs (routeShare → runGachaRound):
//   1. the pot (pair token) is turned into USDC on Jupiter, only as much as the packs of this round cost
//   2. one winner per pack is drawn from the holders with the SuperLotto draw (tickets ⌊√balance⌋+1, seed = a finalized blockhash, published)
//   3. each pack is bought from the platform wallet with the WINNER as the card's recipient (altPlayerAddress): Collector Crypt sends the
//      card straight to the winner's wallet, so the platform never holds a card and there is nothing to lose or to forward
//   4. the pull (name, rarity, insured value, grade, image, VRF proof) is recorded in the module state, the ledger and the live feed
// A pack whose reveal did not answer in time is a pending memo: opened on the next visit; past Collector Crypt's 2-hour deadline the
// purchase is refunded to the platform wallet and the USDC returns to the pot. The USDC the coin holds for its packs is an obligation
// (gachaObligations), so the treasury sweep never takes it. SOLANA_GACHA_LIVE=1 spends money; without it the round runs dry and says so.
// API: https://docs.collectorcrypt.com/gacha/api (generatePack → sign → submitTransaction → openPack; machines, stock, status, buyback).
import fs from 'node:fs';
import path from 'node:path';
import { PublicKey, Transaction, VersionedTransaction } from '@solana/web3.js';
import { getAssociatedTokenAddressSync, getAccount, TOKEN_PROGRAM_ID } from '@solana/spl-token';
import { solanaConnection, platformKeypair, jupiterUsdPrice, USDC_MINT } from './dbc.mjs';
import { recordPayout, recordWalletPayouts } from './ledger.mjs';
import { readJsonSafe, atomicWrite } from './fsutil.mjs';
import { createHash } from 'node:crypto';
import { emit } from './events.mjs';
import { isBlocked } from './blacklist.mjs';

/** ui.166: a number from the environment that survives a pasted comment or unit ("60   # a draw every hour", "60m"): the leading number counts, anything
 *  unreadable falls back to the default and is said once in the log. Seen live: SOLANA_GACHA_MINUTES read as NaN, so the hourly slot was NaN, NaN never equals
 *  the last slot, and the round fired on every keeper tick the pot could afford a pack (5 rounds in 55 minutes); the page showed no countdown. */
const warned = new Set();
export function envNum(key, dflt, { min } = {}) {
  const raw = process.env[key]; if (raw === undefined || String(raw).trim() === '') return dflt;
  const n = parseFloat(String(raw).trim()); if (!Number.isFinite(n)) { if (!warned.has(key)) { warned.add(key); console.warn(`[gacha] ${key}=${JSON.stringify(String(raw).slice(0, 40))} is not a number; using ${dflt}`); } return dflt; }
  if (String(raw).trim() !== String(n) && !warned.has(key)) { warned.add(key); console.warn(`[gacha] ${key}=${JSON.stringify(String(raw).slice(0, 40))} read as ${n}`); }
  return min != null ? Math.max(min, n) : n;
}
export const GACHA = {
  get url() { return String(process.env.COLLECTOR_CRYPT_GACHA_URL || 'https://gacha.collectorcrypt.com').replace(/\/$/, ''); },
  get apiKey() { return String(process.env.COLLECTOR_CRYPT_API_KEY || '').trim(); },
  get live() { return /^(1|true|yes|on)$/i.test(String(process.env.SOLANA_GACHA_LIVE || '').trim()); },
  get intervalMin() { return envNum('SOLANA_GACHA_MINUTES', 15, { min: 5 }); }, /* ui.202: a round every 15 minutes by default (ui.176: 20, before that 60) */
  get maxPacks() { return envNum('SOLANA_GACHA_MAX_PACKS_PER_ROUND', 10, { min: 1 }); },
  get maxPacksCap() { return envNum('SOLANA_GACHA_MAX_PACKS_CAP', 30, { min: 1 }); }, /* ui.177: the most a coin's own gachaMaxPacks may ask for */
  get defaultPack() { return String(process.env.SOLANA_GACHA_DEFAULT_PACK || 'pokemon_50').trim(); },
  get category() { return String(process.env.SOLANA_GACHA_CATEGORY || '').trim().toLowerCase().replace(/^all$/, ''); }, /* ui.173: empty = every Collector Crypt machine is offered to launchers (Pokémon, Dragon Ball, Watches, One Piece, Sport, Riftbound…); set a category code to restrict the picker */
  get whaleUsd() { return envNum('SOLANA_GACHA_WHALE_USD', 0, { min: 0 }); }, /* ui.172: 0 = the priciest open machine is the whale pack */
  get minUsd() { return envNum('SOLANA_GACHA_MIN_USD', 10, { min: 0 }); },
  get openTries() { return envNum('SOLANA_GACHA_OPEN_TRIES', 12, { min: 1 }); }, /* reveal polls per pack, 5 s apart */
  get slippageBps() { return envNum('SOLANA_GACHA_SLIPPAGE_BPS', 300, { min: 10 }); },
  get cushionPct() { return envNum('SOLANA_GACHA_SWAP_CUSHION_PCT', 2, { min: 0 }); }, /* swap this much more than the packs cost, so a moved price still buys them */
  get keepCards() { return 60; },
  get keepRounds() { return envNum('SOLANA_GACHA_KEEP_ROUNDS', 40, { min: 5 }); }, /* ui.165: rounds kept on the coin page, pack by pack */
  get repairPerVisit() { return 8; }, /* ui.166: incomplete cards re-read from Collector Crypt per visit */
  get deadlineS() { return 2 * 3600 + 10 * 60; }, /* Collector Crypt refunds an unopened pack after 2 h 10 min */
};
export const PACK_CODE = /^[a-z0-9]+(_[a-z0-9]+)+$/;
const RARITY_TIER = { Epic: 1, Rare: 2, Uncommon: 3, Common: 4, Legendary: 0 }; const TIER_RARITY = { 0: 'Legendary', 1: 'Epic', 2: 'Rare', 3: 'Uncommon', 4: 'Common' };
/** ui.166: an openPack answer that carries no card yet (the payment webhook not in, or the send still running) is a wait, not a blank card. */
export const NOT_YET_CODES = new Set(['WAITING_FOR_WEBHOOK', 'SEND_PENDING']);
export const hasCard = open => Boolean(open && (open.nft_address || open.nftWon));
/** ui.165: one emoji per rarity, the same on the coin page, in the feed and in the keeper log. */
export const RARITY_EMOJI = { legendary: '🌟', epic: '👑', rare: '💎', uncommon: '✨', common: '🎴' };
export const rarityEmoji = r => RARITY_EMOJI[String(r || '').toLowerCase()] || '🎴';
/** ui.165: where a card and its winner can be seen. Collector Crypt's asset page shows the slab, its grade, vault and owner; Jupiter Gacha's
 *  Collection is wallet-connected (no per-wallet URL), so the winner opens it with the winning wallet; Solscan shows the NFT and the transactions. */
export const GACHA_LINKS = { card: nft => (nft ? `https://collectorcrypt.com/assets/solana/${nft}` : ''), nft: nft => (nft ? `https://solscan.io/token/${nft}` : ''), tx: sig => (sig ? `https://solscan.io/tx/${sig}` : ''), wallet: w => (w ? `https://solscan.io/account/${w}` : ''), collection: 'https://jup.ag/gacha/collection' };
const wait = ms => new Promise(r => setTimeout(r, ms));
const short = (e, n = 140) => String(e?.message || e).split('\n')[0].slice(0, n);

// ---------- the API ----------
let fetchImpl = (...a) => globalThis.fetch(...a); export const _setFetchForTest = f => { fetchImpl = f || ((...a) => globalThis.fetch(...a)); };
class ApiError extends Error { constructor(status, body, path) { super(`${path} → ${status}${body?.error ? `: ${String(body.error).slice(0, 120)}` : body?.message ? `: ${String(body.message).slice(0, 120)}` : ''}`); this.status = status; this.body = body; } }
export async function api(method, p, body, { timeoutMs = 20_000 } = {}) {
  const headers = { accept: 'application/json', 'user-agent': 'Mozilla/5.0 (compatible; EmberCurve/1.0; +https://embercurve.fun)' }; if (GACHA.apiKey) headers['x-api-key'] = GACHA.apiKey; if (body !== undefined) headers['content-type'] = 'application/json';
  const r = await fetchImpl(`${GACHA.url}${p}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(timeoutMs) });
  let j = null; try { j = await r.json(); } catch { j = null; } if (!r.ok) throw new ApiError(r.status, j, p); return j;
}
const cacheFile = () => path.resolve(process.env.SOLANA_GACHA_CACHE_FILE || path.join(path.dirname(path.resolve(process.env.SOLANA_LAUNCHES_FILE || '.data/solana-launches.json')), 'solana-gacha-machines.json'));
let machinesMem = null;
/** The machines Ember offers (Pokemon only), from GET /api/machines: code, name, price (USDC), odds, ev, instantBuyback %, stock, image. Cached 5 minutes in memory, on disk across restarts. */
export async function machines({ refresh = false, all = false } = {}) {
  const now = Date.now(); if (!machinesMem) machinesMem = readJsonSafe(cacheFile(), null);
  if (!refresh && machinesMem?.at && now - machinesMem.at < 300_000 && Array.isArray(machinesMem.list)) return all ? machinesMem.list : machinesMem.list.filter(inCategory);
  try { const raw = await api('GET', '/api/machines'); const arr = Array.isArray(raw) ? raw : Array.isArray(raw?.machines) ? raw.machines : Object.values(raw || {}).filter(x => x && typeof x === 'object' && x.code);
    /* ui.162: open or closed comes from /api/status (machineStatus + per-machine isOpen), the way the app reads it; the machine rows carry no status field on the real API */
    let status = null; try { status = await api('GET', '/api/status'); } catch {} const running = !status?.machineStatus || /^running$/i.test(String(status.machineStatus)); const openOf = code => { const g = (status?.gachas || []).find(x => String(x.code) === code); if (!g) return running; if (g.isOpen === false) return false; if (g.status && /closed|stopped|disabled|off/i.test(String(g.status))) return false; return running; };
    /* ui.172: every machine on Collector Crypt is cached, with its category read off the code (pokemon_50 → Pokémon, watches_500 → Watches…); the
       Pokemon-only view the launch picker shows is a filter over it, and a mixed coin (the roll) plays them all */
    const list = arr.map(m => ({ code: String(m.code), category: categoryOf(String(m.code), String(m.name || m.shortName || '')), categoryLabel: categoryLabel(String(m.code), String(m.name || m.shortName || '')), name: String(m.name || m.shortName || m.code), shortName: String(m.shortName || m.name || m.code), price: Number(m.price || 0), contains: Number(m.contains || 1), odds: m.odds || {}, ev: m.ev ?? null, instantBuyback: Number(m.instantBuyback || 0), stock: m.stock || {}, image: String(m.thumbnailUrl || m.imageNobg || m.image || ''), status: m.status || '', open: openOf(String(m.code)) })).filter(m => m.price > 0).sort((a, b) => a.price - b.price);
    machinesMem = { at: now, list }; try { atomicWrite(cacheFile(), JSON.stringify(machinesMem)); } catch {} return all ? list : list.filter(inCategory); }
  catch (e) { if (Array.isArray(machinesMem?.list)) return all ? machinesMem.list : machinesMem.list.filter(inCategory); throw e; }
}
const inCategory = m => !GACHA.category || categoryOf(m.code) === GACHA.category || String(m.code || '').startsWith(`${GACHA.category}_`);
/** ui.172: the category of a machine code and its label. `pokemon_50` → pokemon; a code with more segments and a trailing price, `dragon_ball_50` or `one_piece_100`, keeps every
 *  leading segment (dragonball, onepiece), so a brand written with underscores is one category. Unknown prefixes keep their own name, capitalised. ui.173: Dragon Ball (Zenith $50, Storm $100) and the other lines Collector Crypt may add. */
export const CATEGORY_LABELS = { pokemon: 'Pokémon', watches: 'Watches', watch: 'Watches', timepiece: 'Watches', onepiece: 'One Piece', one: 'One Piece', op: 'One Piece', sports: 'Sport', sport: 'Sport', riftbound: 'Riftbound', rift: 'Riftbound', comics: 'Comics', comic: 'Comics', anime: 'Anime', solana: 'Solana', vintage: 'Vintage', dragonball: 'Dragon Ball', dragonballz: 'Dragon Ball', dbz: 'Dragon Ball', dragon: 'Dragon Ball', db: 'Dragon Ball', lorcana: 'Lorcana', mtg: 'Magic', magic: 'Magic', yugioh: 'Yu-Gi-Oh!', ygo: 'Yu-Gi-Oh!', digimon: 'Digimon', basketball: 'Sport', football: 'Sport', baseball: 'Sport', soccer: 'Sport', sneakers: 'Sneakers', comics: 'Comics' };
/* ui.174: Collector Crypt's real table (77 machines on 2 Oct 2026) names machines freely: pokemon_50, espider_25 (an exclusive Spider-Man comic), eopoke_25, fb_poke50_1,
   edc_25 (DC comics), esolana_75 ("Exclusive Solana"), basketball_50 / baseball_50 / football_50 / soccer_50 (all Sport)… So the line is read from the code's words AND the
   machine's name: a word rule first (pokemon / poke / pkmn / charizard → Pokémon, dragon / drgnbll / dbz → Dragon Ball, basketball… → Sport, spider / dc / marvel / comic → Comics…),
   then an "e…" or "eo…" / "fb…" exclusive prefix is dropped when the name confirms the rest ("Exclusive Solana" → solana), then the first segment as before. */
const WORD_RULES = [
  ['pokemon', /^(e|eo|fb)?(pokemon|poke|pkmn|charizard|snorlax|pikachu|eevee|mewtwo|pokewatch)/],
  ['dragonball', /^(e|eo|fb)?(dragonball|dragon|drgnbll|dbz|goku)/],
  ['onepiece', /^(e|eo|fb)?(onepiece|luffy)/],
  ['sports', /^(e|eo|fb)?(sport|basketball|baseball|football|soccer|hockey|nba|nfl|mlb|ufc)/],
  ['watches', /^(e|eo|fb)?(watch|timepiece|rolex|seiko)/],
  ['riftbound', /^(e|eo|fb)?(riftbound|rftbnd)/],
  ['comics', /^(e|eo|fb)?(comic|spider|marvel|batman|superman|dc)$/],
  ['anime', /^(e|eo|fb)?anime/],
  ['lorcana', /^(e|eo|fb)?lorcana/], ['mtg', /^(e|eo|fb)?(mtg|magic)/], ['yugioh', /^(e|eo|fb)?(yugioh|ygo)/], ['digimon', /^(e|eo|fb)?digimon/],
];
const words = s => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').split(' ').filter(Boolean);
export const categoryOf = (code, name = '') => {
  const cw = words(code); const nw = words(name); const all = [...cw, ...nw.map(w => w.replace(/^\d+$/, ''))].filter(Boolean);
  for (const [cat, re] of WORD_RULES) if (all.some(w => re.test(w))) return cat;
  if (nw.includes('one') && nw.includes('piece')) return 'onepiece'; if (nw.includes('dragon') && nw.includes('ball')) return 'dragonball';
  const s = String(code || '').toLowerCase().split('_').filter(Boolean); if (!s.length) return 'other';
  let head = s.length >= 3 && /^\d/.test(s[s.length - 1]) ? s.slice(0, -1).join('') : s[0];
  const m = /^(eo|fb|e)(.{3,})$/.exec(head); if (m && nw.some(w => w === m[2] || w.startsWith(m[2]))) head = m[2]; /* the exclusive prefix, confirmed by the name */
  return head.replace(/\d+$/, '') || head;
};
export const categoryLabel = (code, name = '') => { const c = categoryOf(code, name); return CATEGORY_LABELS[c] || (c.charAt(0).toUpperCase() + c.slice(1)); };
export const MIX = 'mix'; export const isMix = code => String(code || '').toLowerCase() === MIX;
/** The cached price of a machine (sync, for the round floor); 0 when the table was never loaded. */
export function machinePriceCached(code) { if (!machinesMem) machinesMem = readJsonSafe(cacheFile(), null); const list = machinesMem?.list || []; if (isMix(code)) { const open = list.filter(m => m.open !== false && m.price > 0); return open.length ? Math.min(...open.map(m => m.price)) : 0; } /* ui.172: a mixed coin's floor is one of the cheapest packs */ const m = list.find(x => x.code === code) || list.find(x => sameCode(x.code, code)); return Number(m?.price || 0); }
export const sameCode = (a, b) => String(a || '').trim().toLowerCase() === String(b || '').trim().toLowerCase(); /* ui.174: codes are matched without regard to case; the table's own spelling is what the record keeps */
export const machineOf = async code => { const list = await machines({ all: true }); return list.find(m => m.code === code) || list.find(m => sameCode(m.code, code)) || null; };
/** ui.172: the machines a mixed coin plays: every open machine on Collector Crypt, cheapest first. */
export const openMachines = async ({ refresh = false } = {}) => (await machines({ refresh, all: true })).filter(m => m.open !== false && m.price > 0);
export const _resetForTest = () => { machinesMem = null; };

// ---------- the roll (ui.172) ----------
/** ui.172 The roll: how a mixed coin spends its pot. Seeded by the round's finalized blockhash exactly like the holder draw (sha256 chain), so anyone
 *  can replay it from the published seed: pack by pack, among the machines the remaining pot can still afford, one is picked with weight 1/√price
 *  (cheap packs come up more often, so more holders are drawn; big ones still come). Whale rule: a pot that covers the most expensive open machine
 *  (`whaleUsd` overrides which price counts as the whale) is spent on exactly one of those packs for one holder, the rest carried. Pure. */
export function rollMix({ potUsd, machines: list, seed, pool = '', round = 0, maxPacks = GACHA.maxPacks, whaleUsd = 0 }) {
  const open = (list || []).filter(m => m && m.open !== false && Number(m.price) > 0).map(m => ({ code: m.code, name: m.name || m.code, category: m.category || categoryOf(m.code), categoryLabel: m.categoryLabel || categoryLabel(m.code), price: Number(m.price) })).sort((a, b) => a.price - b.price);
  const base = createHash('sha256').update(Buffer.concat([Buffer.from(String(seed || '')), Buffer.from(String(pool)), Buffer.from(`roll:${round}`)])).digest();
  const rnd = i => Number(BigInt('0x' + createHash('sha256').update(Buffer.concat([base, Buffer.from(String(i))])).digest('hex').slice(0, 12))) / 2 ** 48; /* 48 bits of the hash as a float in [0, 1) */
  const whale = open.length ? (whaleUsd > 0 ? open.filter(m => m.price >= whaleUsd)[0] || null : open[open.length - 1]) : null;
  const out = { seed: String(seed || ''), round, potUsd: Number(potUsd || 0), plan: [], carriedUsd: Number(potUsd || 0), whale: whale ? { code: whale.code, name: whale.name, price: whale.price, categoryLabel: whale.categoryLabel } : null, whaleRound: false, steps: [] };
  if (!open.length || !(potUsd > 0)) return out;
  let left = Number(potUsd);
  /* ui.179: a whale round buys ONE whale pack first and then rolls the rest like any round (before, it bought the whale pack alone and carried everything else: with a low whale bar that was one pack a round, whatever the pot) */
  if (whale && open.length > 1 && potUsd >= whale.price) { out.plan.push({ ...whale }); left -= whale.price; out.whaleRound = true; out.steps.push({ i: 0, u: null, pick: whale.code, why: 'whale: the pot covers the whale machine' }); }
  for (let i = out.plan.length; i < maxPacks; i++) {
    const can = open.filter(m => m.price <= left + 1e-9); if (!can.length) break;
    const weights = can.map(m => 1 / Math.sqrt(m.price)); const total = weights.reduce((a, b) => a + b, 0); const u = rnd(i); let acc = 0, pick = can[can.length - 1];
    for (let k = 0; k < can.length; k++) { acc += weights[k] / total; if (u < acc) { pick = can[k]; break; } }
    out.plan.push({ ...pick }); left -= pick.price; out.steps.push({ i, u: Number(u.toFixed(6)), pick: pick.code });
  }
  out.carriedUsd = Math.max(0, left); return out;
}
/** The plan of a round as the launch's machine setting asks: one machine n times (`n` = what the pot affords), or the roll on a mixed coin. */
/** ui.177: packs per round for one coin: its own gachaMaxPacks (set at launch by an operator or later with gacha:set), else the server default, never past the cap. */
export const maxPacksFor = l => Math.max(1, Math.min(GACHA.maxPacksCap, Number(l?.gachaMaxPacks) > 0 ? Math.floor(Number(l.gachaMaxPacks)) : GACHA.maxPacks));
/** ui.177: the per-coin Gacha settings an operator may change after launch. Pure: validates and returns the patched record and what changed; the server saves it. */
export const GACHA_SETTINGS = ['gachaTurbo', 'gachaMaxPacks', 'gachaWhaleUsd', 'gachaShareBps'];
export function applyGachaSettings(l, patch = {}) {
  if (!l || l.mode !== 'gacha') throw new Error(`${l?.symbol || 'this coin'} is not a Gacha coin`);
  const out = { ...l }; const changes = [];
  if (patch.turbo !== undefined && patch.turbo !== null && patch.turbo !== '') { const v = /^(1|true|yes|on)$/i.test(String(patch.turbo)); if (!/^(1|true|yes|on|0|false|no|off)$/i.test(String(patch.turbo))) throw new Error('turbo must be on or off'); if (Boolean(l.gachaTurbo) !== v) { out.gachaTurbo = v; changes.push(`turbo ${l.gachaTurbo ? 'on' : 'off'} → ${v ? 'on' : 'off'}`); } }
  if (patch.maxPacks !== undefined && patch.maxPacks !== null && patch.maxPacks !== '') { const n = Number(patch.maxPacks); if (!Number.isInteger(n) || n < 1 || n > GACHA.maxPacksCap) throw new Error(`maxPacks must be a whole number from 1 to ${GACHA.maxPacksCap} (SOLANA_GACHA_MAX_PACKS_CAP)`); if ((l.gachaMaxPacks || 0) !== n) { out.gachaMaxPacks = n; changes.push(`max packs per round ${maxPacksFor(l)} → ${n}`); } }
  if (patch.whaleUsd !== undefined && patch.whaleUsd !== null && patch.whaleUsd !== '') { const w = Number(patch.whaleUsd); if (!Number.isFinite(w) || w < 0 || w > 1_000_000) throw new Error('whaleUsd must be a number from 0 to 1000000'); if (Number(l.gachaWhaleUsd || 0) !== w) { if (w > 0) out.gachaWhaleUsd = w; else delete out.gachaWhaleUsd; changes.push(`whale bar $${Number(l.gachaWhaleUsd || 0)} → $${w}${w ? '' : ' (the priciest open machine)'}`); } }
  if (patch.shareBps !== undefined && patch.shareBps !== null && patch.shareBps !== '') { const b = Number(patch.shareBps); if (!Number.isInteger(b) || b < 1000 || b > 10_000) throw new Error('shareBps must be a whole number from 1000 to 10000'); if ((l.gachaShareBps || 0) !== b) { out.gachaShareBps = b; changes.push(`module share ${l.gachaShareBps ? l.gachaShareBps / 100 : 'default'}% → ${b / 100}%`); } }
  return { record: out, changes };
}
export function planFor(l, { potUsd, machines: list, seed, round, maxPacks = maxPacksFor(l) }) {
  if (isMix(l.gachaPack)) return rollMix({ potUsd, machines: list, seed, pool: l.pool, round, maxPacks, whaleUsd: Number(l.gachaWhaleUsd || GACHA.whaleUsd || 0) });
  const m = (list || []).find(x => sameCode(x.code, l.gachaPack || GACHA.defaultPack)); if (!m || !(m.price > 0)) return { seed: String(seed || ''), round, potUsd, plan: [], carriedUsd: potUsd, whale: null, whaleRound: false, steps: [] };
  const n = Math.min(maxPacks, Math.floor(potUsd / m.price)); const row = { code: m.code, name: m.name || m.code, category: m.category || categoryOf(m.code), categoryLabel: m.categoryLabel || categoryLabel(m.code), price: Number(m.price) };
  return { seed: String(seed || ''), round, potUsd, plan: Array.from({ length: n }, () => ({ ...row })), carriedUsd: potUsd - n * m.price, whale: null, whaleRound: false, steps: [] };
}
/** ui.172 the pulls archive: every card a coin ever pulled, kept for good (the coin page keeps the last 60 in the module state). solana-gacha-pulls.json, by pool. */
const pullsFile = () => path.resolve(process.env.SOLANA_GACHA_PULLS_FILE || path.join(path.dirname(path.resolve(process.env.SOLANA_LAUNCHES_FILE || '.data/solana-launches.json')), 'solana-gacha-pulls.json'));
let pullsMem = null; const PULLS_CAP = 5000;
/* ui.181: the archive follows the FILE, not one process's memory. The server and a `coin:kick` / keeper run in another process both write it; before, each kept its
   first read for good, so the server showed 8 pulls while the file (and Ember's coin page, which reads the module state fresh) had 19, and the next writer could
   overwrite the other's pulls. Now every read checks the file's mtime and re-reads when it moved; a write records the new mtime. */
const pullsMtime = () => { try { return fs.statSync(pullsFile()).mtimeMs; } catch { return 0; } };
const loadPulls = () => { const m = pullsMtime(); if (!pullsMem || pullsMem.__mtime !== m) { const data = readJsonSafe(pullsFile(), null) || {}; Object.defineProperty(data, '__mtime', { value: m, enumerable: false, writable: true }); pullsMem = data; } return pullsMem; };
export function recordPull(l, card) { const all = loadPulls(); const list = all[l.pool] ||= []; const key = card.memo || card.nft; if (key && list.some(c => (c.memo || c.nft) === key)) { const i = list.findIndex(c => (c.memo || c.nft) === key); list[i] = { ...list[i], ...card }; } else list.unshift({ ...card }); if (list.length > PULLS_CAP) list.length = PULLS_CAP; try { atomicWrite(pullsFile(), JSON.stringify(all)); all.__mtime = pullsMtime(); } catch {} return list.length; }
export function pullsOf(pool) { return loadPulls()[pool] || []; }
/** ui.183: a wipe (`gacha-reset --wipe`) takes a coin's pulls out of the archive; the file keeps a copy under `${pool}@wiped-<ts>` so nothing is lost for good. */
export function clearPulls(pool, { now = Math.floor(Date.now() / 1000) } = {}) { const all = loadPulls(); const list = all[pool] || []; if (!list.length) return 0; all[`${pool}@wiped-${now}`] = list; delete all[pool]; try { atomicWrite(pullsFile(), JSON.stringify(all)); all.__mtime = pullsMtime(); } catch {} return list.length; }
export const _resetPullsForTest = () => { pullsMem = null; };
/** ui.172: the categories in a machine list, with a count each, for a picker. */
export function categoriesOf(list) { const by = new Map(); for (const m of list || []) { const label = m.categoryLabel || categoryLabel(m.code, m.name); const row = by.get(label) || { code: m.category || categoryOf(m.code, m.name), label, machines: 0, open: 0, cheapest: 0 }; row.machines++; if (m.open !== false && m.price > 0) { row.open++; row.cheapest = row.cheapest ? Math.min(row.cheapest, m.price) : m.price; } by.set(label, row); } return [...by.values()].sort((a, b) => b.open - a.open || b.machines - a.machines || a.label.localeCompare(b.label)); } /* ui.174: one row per label (basketball, baseball, soccer… are all Sport), most open first */
/** ui.172: one archived pull as the API shows it (links, category, buyback). `xOf(wallet)` → the winner's public handle or null. */
export function pullRow(c, { l = {}, xOf = () => null } = {}) { const x = xOf; const gn = (c.grade && c.gradingCompany) ? null : gradeFromName(c.name); return { nft: c.nft || '', name: c.name || '', image: c.image || '', imageThumb: thumbOf(c.image, 320), imageLarge: thumbOf(c.image, 720), rarity: c.rarity || '', tier: c.tier ?? 9, insuredValue: Number(c.insuredValue || 0), grade: c.grade || gn?.grade || '', gradingCompany: c.gradingCompany || gn?.company || '', winner: c.winner || '', winnerX: x(c.winner), round: c.round || 0, at: c.at || 0, machine: c.machine || c.machineName || '', machineCode: c.machineCode || (isMix(l.gachaPack) ? '' : l.gachaPack || ''), category: c.category || categoryOf(c.machineCode || (isMix(l.gachaPack) ? '' : l.gachaPack)), categoryLabel: c.categoryLabel || categoryLabel(c.machineCode || (isMix(l.gachaPack) ? 'other' : l.gachaPack)), priceUsdc: Number(c.priceUsdc || 0), soldBack: Number(c.turboBuyback || 0) > 0, buybackUsdc: Number(c.turboBuyback || 0) / 1e6, refunded: Boolean(c.refunded), links: { card: GACHA_LINKS.card(c.nft), nft: GACHA_LINKS.nft(c.nft), buy: GACHA_LINKS.tx(c.buySig), sent: GACHA_LINKS.tx(c.sendSig), wallet: GACHA_LINKS.wallet(c.winner) } }; }
/** ui.172 Everything a show front end needs for one coin, in one answer. `xOf(wallet)` → a public identity or null (the linked handle); `seed` → the preview roll's seed. Pure given its inputs. */
export function gachaShow(l, ps = {}, { quoteUsd = 0, machines: list = [], xOf = () => null, now = Math.floor(Date.now() / 1000) } = {}) {
  const view = gachaView(l, ps, { quoteUsd }); const g = stateOf(ps); const pulls = pullsOf(l.pool).length ? pullsOf(l.pool) : g.cards;
  const xCache = new Map(); const x = w => { if (!w) return null; if (!xCache.has(w)) xCache.set(w, xOf(w) || null); return xCache.get(w); };
  const cards = pulls.map(c => pullRow(c, { l, xOf: x }));
  const delivered = cards.filter(c => !c.soldBack && !c.refunded); const byCat = {}; for (const c of cards) { if (c.refunded) continue; const k = c.categoryLabel || 'Other'; byCat[k] = byCat[k] || { packs: 0, insuredUsd: 0, delivered: 0 }; byCat[k].packs++; byCat[k].insuredUsd += c.soldBack ? 0 : c.insuredValue; if (!c.soldBack) byCat[k].delivered++; }
  const books = new Map(); for (const c of delivered) { const b = books.get(c.winner) || { wallet: c.winner, x: c.winnerX, cards: 0, insuredUsd: 0, best: null }; b.cards++; b.insuredUsd += c.insuredValue; if (!b.best || c.insuredValue > b.best.insuredValue) b.best = { name: c.name, insuredValue: c.insuredValue, image: c.image, imageThumb: c.imageThumb, rarity: c.rarity }; books.set(c.winner, b); }
  const cardbooks = [...books.values()].sort((a, b) => b.insuredUsd - a.insuredUsd).slice(0, 50);
  const biggest = delivered.reduce((a, c) => (!a || c.insuredValue > a.insuredValue ? c : a), null);
  const openList = (list || []).filter(m => m.open !== false && m.price > 0).sort((a, b) => a.price - b.price); const whale = openList.length ? openList[openList.length - 1] : null;
  return { ...view, mix: isMix(l.gachaPack), machines: openList.map(m => ({ code: m.code, name: m.name, shortName: m.shortName, price: m.price, category: m.category || categoryOf(m.code), categoryLabel: m.categoryLabel || categoryLabel(m.code), image: m.image || '', unlocked: view.potUsd >= m.price })),
    whaleMeter: whale ? { code: whale.code, name: whale.name, price: whale.price, potUsd: view.potUsd, pct: Math.min(100, Math.round(view.potUsd / whale.price * 1000) / 10) } : null,
    pulls: cards, cardbooks, stats: { packs: cards.filter(c => !c.refunded).length, delivered: delivered.length, soldBack: cards.filter(c => c.soldBack).length, feesToPacksUsd: view.spentUsd, buybackUsd: view.buybackUsd, netSpentUsd: view.netSpentUsd, insuredDeliveredUsd: view.insuredDeliveredUsd, pnlUsd: view.pnlUsd, /* ui.179: gross spent, what came back from sold-back Commons, the net cost, what the holders got (insured), and the difference */ byCategory: byCat, biggest: biggest ? { name: biggest.name, insuredValue: biggest.insuredValue, image: biggest.image, winner: biggest.winner, winnerX: biggest.winnerX, round: biggest.round, rarity: biggest.rarity, grade: biggest.grade, gradingCompany: biggest.gradingCompany, categoryLabel: biggest.categoryLabel, machine: biggest.machine, links: biggest.links } : null, rounds: g.round, lastAt: g.lastAt, intervalMin: GACHA.intervalMin, nextSlotAt: (Math.floor(now / (GACHA.intervalMin * 60)) + 1) * GACHA.intervalMin * 60 },
    roll: { ...planFor(l, { potUsd: view.potUsd, machines: openList, seed: `preview:${g.round + 1}`, round: g.round + 1 }), preview: true, note: 'projected from the pot right now; the real roll uses the finalized blockhash at round time' }, lastRoll: g.lastRoll || null };
}

// ---------- signing ----------
/** Sign Collector Crypt's base64 transaction (partially signed by them) with the platform key and give it back as base64. Versioned or legacy. */
export function signB64(b64, keypair) {
  const buf = Buffer.from(b64, 'base64');
  try { const tx = VersionedTransaction.deserialize(buf); tx.sign([keypair]); return Buffer.from(tx.serialize()).toString('base64'); }
  catch { const tx = Transaction.from(buf); tx.partialSign(keypair); return tx.serialize({ requireAllSignatures: false, verifySignatures: false }).toString('base64'); }
}

// ---------- state helpers ----------
/** ui.183: what the platform wallet owes in USDC apart from this coin's pot: every other pot and pending fee, holders owed, basket stock, X money, reserves
 *  (keeper.obligationsRaw), minus this coin's own entries (its pot, and its pending fees as they will stand after this round). 0 when the deps cannot say. */
export async function otherObligations(D, l, g, pendingRaw = 0n) {
  let all = 0n; try { all = BigInt(await D.obligationsRaw?.(USDC_MINT) ?? 0n); } catch { return 0n; }
  const own = BigInt(g.usdcRaw || 0) + (l.quoteMint === USDC_MINT ? BigInt(pendingRaw || 0) : 0n); /* as the books stand on disk when the round begins */
  const others = all - own; return others > 0n ? others : 0n;
}
/** ui.183: the reset an operator asks for when the books drifted (`gacha-reset`). `books` (default): the USDC on hand goes to `usdcUsd` (0 unless given), the
 *  refund counter to 0; rounds, cards, the archive, the paid-but-unrevealed packs all stay. `wipe`: the module state goes back to empty (the paid-but-unrevealed
 *  packs included: say so) and the caller clears the pulls archive. Pure: returns the new state and a note. */
export function resetGachaState(g, { usdcUsd = 0, wipe = false } = {}) {
  const n = Number(usdcUsd); if (!Number.isFinite(n) || n < 0 || n > 1_000_000) throw new Error('usdc must be 0 to 1000000');
  if (wipe) return { state: { ...emptyState(), usdcRaw: String(Math.round(n * 1e6)) }, note: `wiped: ${g.cards?.length || 0} card(s), ${g.rounds?.length || 0} round row(s), ${g.pendingMemos?.length || 0} pending pack(s) dropped; USDC on hand set to $${n.toFixed(2)}` };
  return { state: { ...g, usdcRaw: String(Math.round(n * 1e6)), refundedRaw: '0', lastError: '' }, note: `books reset: USDC on hand $${(Number(g.usdcRaw || 0) / 1e6).toFixed(2)} → $${n.toFixed(2)}; rounds, cards and the archive kept` };
}
/** 🎁 ui.225: a one-time bonus on top of a coin's USDC on hand (a marketing top-up for the pack fund). Pure over the state; the server
 *  op checks the platform wallet's free USDC first (balance minus everything owed), because books must never say more than the wallet holds. */
export function addGachaBonus(g, usd) {
  const n = Number(usd); if (!Number.isFinite(n) || !(n > 0) || n > 100_000) throw new Error('bonus must be over $0 and at most $100000');
  const raw = BigInt(Math.round(n * 1e6)); const next = BigInt(g.usdcRaw || '0') + raw;
  return { state: { ...g, usdcRaw: next.toString(), lastError: '' }, addedRaw: raw.toString(), note: `bonus +$${n.toFixed(2)}: USDC on hand $${(Number(g.usdcRaw || 0) / 1e6).toFixed(2)} → $${(Number(next) / 1e6).toFixed(2)}` };
}
export const emptyState = () => ({ packType: '', round: 0, lastAt: 0, packsOpened: 0, spentUsdcRaw: '0', usdcRaw: '0', refundedRaw: '0', cards: [], pendingMemos: [], byRarity: {}, lastDraw: null, lastError: '', rounds: [] });
export const stateOf = ps => ({ ...emptyState(), ...(ps?.gacha || {}) });
/** ui.165: the slot of one pack in the round list (by memo), so a late reveal, a refund or a drop shows against the holder who was drawn for it. */
export function slotOf(g, memo) { for (const r of g.rounds || []) { const s = (r.slots || []).find(x => x.memo === memo); if (s) return s; } return null; }
const markSlot = (g, memo, patch) => { const s = slotOf(g, memo); if (s) Object.assign(s, patch); return s; };
export function cardFromOpen(open, status, extra = {}) {
  const meta = open?.nftWon?.content?.metadata || open?.nftWon?.metadata || {}; const attrs = Array.isArray(meta.attributes) ? meta.attributes : [];
  const attr = k => { const a = attrs.find(x => String(x.trait_type || x.traitType || x.key || '').toLowerCase() === k); return a ? String(a.value ?? '') : ''; };
  const image = open?.nftWon?.content?.links?.image || open?.nftWon?.image || open?.nftWon?.content?.files?.[0]?.uri || ''; const send = status?.send || {};
  /* ui.166: no rarity in the answer but a prize tier on the send → the tier names it (seen live: three "Unknown" cards that were Uncommon and Common); no tier at all → 9, never "Legendary" */
  const tierKnown = send.prize_tier !== undefined && send.prize_tier !== null && send.prize_tier !== ''; const rarity = String(open?.rarity || (tierKnown ? TIER_RARITY[Number(send.prize_tier)] || '' : '')); const tier = RARITY_TIER[rarity] ?? (tierKnown ? Number(send.prize_tier) : 9);
  const g = gradeFromName(meta.name); /* ui.182: Collector Crypt's newer cards carry the grade in the name only ("2025 #129 Team Rocket's Giovanni PSA 10") */
  return { nft: String(open?.nft_address || send.nft_address || ''), name: String(meta.name || ''), image: String(image), rarity, tier, roll: open?.roll ?? null, insuredValue: Number(send.insured_value ?? attr('insured value') ?? 0) || 0, gradingCompany: attr('grading company') || attr('gradingcompany') || attr('grader') || g.company, grade: attr('grade') || g.grade, certId: attr('certid') || attr('cert id') || attr('certificate'), vrf: send.vrf_proof ? String(send.vrf_proof).slice(0, 200) : '', sendSig: String(send.transaction_signature || open?.transactionSignature || ''), turboBuyback: open?.code === 'TURBO_MODE_BUYBACK' ? Number(open.buybackAmount || 0) : 0, ...extra };
}
/** ui.182: the grader and grade read off a card name: "… PSA 10", "… CGC 8.5 Sp", "… CBCS 9.6 DC", "… BGS 9.5". '' when the name has none. */
export function gradeFromName(name) { const m = /\b(PSA|CGC|BGS|CBCS|SGC|TAG|ACE|HGA)\s*(10|[0-9](?:\.[0-9])?)\b/i.exec(String(name || '')); return m ? { company: m[1].toUpperCase(), grade: m[2] } : { company: '', grade: '' }; }
/** ui.182: a card image through an image CDN that resizes and caches (Collector Crypt's scans are multi-megabyte originals on slow storage). SOLANA_IMG_CDN is a
 *  pattern with {w} and {u}; the default is Helius's Cloudflare image CDN, which the logo proxy already uses. Empty = the original URL. */
export const IMG_CDN = () => String(process.env.SOLANA_IMG_CDN ?? 'https://cdn.helius-rpc.com/cdn-cgi/image/width={w},quality=78,format=auto/{u}').trim();
export function thumbOf(url, w = 320) { const u = String(url || ''); const cdn = IMG_CDN(); if (!u || !/^https:\/\//.test(u) || !cdn || u.startsWith(cdn.split('{')[0])) return u; return cdn.replace('{w}', String(w)).replace('{u}', u); }
/** Everything the coin page shows. Pure. */
export function gachaView(l, ps = {}, { quoteUsd = 0 } = {}) {
  const g = stateOf(ps); const dec = l.quoteDecimals || 9; const pendingUsd = Number(ps.pendingRaw || 0) / 10 ** dec * quoteUsd; const usdcUsd = Number(g.usdcRaw || 0) / 1e6; const price = machinePriceCached(l.gachaPack || GACHA.defaultPack); /* ui.172: on a mixed coin the cheapest open pack */
  const potUsd = pendingUsd + usdcUsd; const packsAffordable = price > 0 ? Math.min(maxPacksFor(l), Math.floor(potUsd / price)) : 0;
  /* ui.179: the real cost of the show: gross spent on packs, minus what sold-back Commons returned (turbo) and what expired packs refunded; against it, the insured value of the cards that reached holders */
  const archive = pullsOf(l.pool); const every = archive.length >= g.cards.length ? archive : g.cards; const buybackUsd = every.reduce((a, c) => a + Number(c.turboBuyback || 0) / 1e6, 0); const spentUsd = Number(g.spentUsdcRaw || 0) / 1e6; const refundedUsd = Number(g.refundedRaw || 0) / 1e6; const netSpentUsd = Math.max(0, spentUsd - buybackUsd - refundedUsd); const insuredDeliveredUsd = every.filter(c => !(Number(c.turboBuyback || 0) > 0) && !c.refunded).reduce((a, c) => a + Number(c.insuredValue || 0), 0); const pnlUsd = insuredDeliveredUsd - netSpentUsd;
  return { packType: l.gachaPack || GACHA.defaultPack, mix: isMix(l.gachaPack), turbo: Boolean(l.gachaTurbo), price, potUsd, usdcUsd, packsAffordable, walletHold: g.walletHold || null, maxPacks: maxPacksFor(l), buybackUsd, netSpentUsd, insuredDeliveredUsd, pnlUsd, soldBack: every.filter(c => Number(c.turboBuyback || 0) > 0).length, delivered: every.filter(c => !(Number(c.turboBuyback || 0) > 0) && !c.refunded).length, intervalMin: GACHA.intervalMin, live: GACHA.live, round: g.round, lastAt: g.lastAt, packsOpened: g.packsOpened, spentUsd: Number(g.spentUsdcRaw || 0) / 1e6, refundedUsd: Number(g.refundedRaw || 0) / 1e6, byRarity: g.byRarity, pending: g.pendingMemos.length, cards: g.cards.slice(0, 24).map(c => { const gn = (c.grade && c.gradingCompany) ? null : gradeFromName(c.name); return { ...c, imageThumb: thumbOf(c.image, 320), grade: c.grade || gn?.grade || '', gradingCompany: c.gradingCompany || gn?.company || '' }; }), lastDraw: g.lastDraw, lastError: g.lastError || '', rounds: roundsView(g), links: { collection: GACHA_LINKS.collection } };
}
/** ui.166: rounds that ran before the round list existed are rebuilt from their cards (and pending memos): the winner, the memo, the buy and send
 *  signatures are on the card; the last of them also gets the draw (seed, blockhash, holders, tickets) from lastDraw. Marked `backfilled`. */
export function allRounds(g) {
  const have = new Set((g.rounds || []).map(r => Number(r.round))); const extra = new Map();
  const slotFor = (no, x, status) => { let r = extra.get(no); if (!r) { r = { round: no, at: Number(x.at || 0), machine: g.packType || '', packType: g.packType || '', price: Number(x.priceUsdc || 0), packs: 0, wanted: 0, participants: 0, totalTickets: '', blockhash: '', seed: '', swapSig: '', usdSpent: 0, backfilled: true, slots: [] }; extra.set(no, r); } r.slots.push({ wallet: x.winner, tickets: '', memo: x.memo || '', buySig: x.buySig || '', status, error: '' }); r.packs += 1; r.wanted += 1; r.usdSpent += Number(x.priceUsdc || 0); if (Number(x.at || 0) > r.at) r.at = Number(x.at || 0); };
  for (const c of [...(g.cards || [])].reverse()) { const no = Number(c.round || 0); if (!no || have.has(no)) continue; slotFor(no, c, 'card'); }
  for (const m of g.pendingMemos || []) { const no = Number(m.round || 0); if (!no || have.has(no)) continue; slotFor(no, m, 'pending'); }
  const ld = g.lastDraw; for (const r of extra.values()) { if (ld && Number(ld.round) === r.round) Object.assign(r, { participants: ld.participants, totalTickets: ld.totalTickets, blockhash: ld.blockhash, seed: ld.seed }); }
  return [...(g.rounds || []), ...extra.values()].sort((a, b) => Number(b.round) - Number(a.round));
}
/** ui.165: the rounds, newest first, every pack slot joined to the card it turned into (or its state: pending, refunded, not bought). */
export function roundsView(g, n = 20) {
  const byMemo = new Map(); for (const c of g.cards || []) if (c.memo) byMemo.set(c.memo, c);
  return allRounds(g).slice(0, n).map(r => ({ ...r, slots: (r.slots || []).map(s => { const card = byMemo.get(s.memo) || null; return { ...s, status: card ? 'card' : s.status, emoji: card ? rarityEmoji(card.rarity) : s.status === 'pending' ? '⏳' : s.status === 'refunded' ? '↩️' : s.status === 'dropped' ? '🕳️' : '✗', card, links: { wallet: GACHA_LINKS.wallet(s.wallet), buy: GACHA_LINKS.tx(s.buySig), sent: GACHA_LINKS.tx(card?.sendSig), card: GACHA_LINKS.card(card?.nft), nft: GACHA_LINKS.nft(card?.nft) } }; }), links: { swap: GACHA_LINKS.tx(r.swapSig) } }));
}
/** USDC the coins hold for their packs (raw), by mint: an obligation the treasury sweep must leave alone. */
export function gachaObligations(state) { let raw = 0n; for (const v of Object.values(state || {})) if (v?.gacha?.usdcRaw) raw += BigInt(v.gacha.usdcRaw); return new Map([[USDC_MINT, raw]]); }

// ---------- deps ----------
export function realDeps() {
  return {
    platform: () => platformKeypair(),
    now: () => Math.floor(Date.now() / 1000),
    quotePrice: mint => jupiterUsdPrice(mint),
    holders: async (mint, exclude) => (await import('./modes.mjs')).holdersOf(mint, exclude),
    excluded: async (l, platform) => (await import('./modes.mjs')).excludedFor(l, platform),
    draw: async (holders, o) => (await import('./modes.mjs')).drawWinners(holders, o),
    blockhash: async () => (await solanaConnection().getLatestBlockhash('finalized')).blockhash,
    swap: async o => (await import('./modes.mjs')).swapResilient(o),
    usdcBalance: async owner => { try { return (await getAccount(solanaConnection(), getAssociatedTokenAddressSync(new PublicKey(USDC_MINT), owner, false, TOKEN_PROGRAM_ID), 'confirmed', TOKEN_PROGRAM_ID)).amount; } catch (e) { if (/TokenAccountNotFound|could not find/i.test(`${e?.name} ${e?.message}`)) return 0n; throw e; } },
    api, sleep: wait,
    obligationsRaw: async mint => (await import('./keeper.mjs')).obligationsRaw(mint, 6), /* ui.183: everything else the platform wallet owes in USDC (other pots, pending fees, holders owed, basket stock, X money, reserves) */
  };
}
const withDeps = d => ({ ...realDeps(), ...(d || {}) });

/** ui.177: Collector Crypt answers a purchase with 429 / 503 / 500 when a machine is busy. Before, one such answer ended the whole round ("the rest waits for the
 *  next hour"), which on the roll (every pack a different machine) meant one pack per round. Now a busy answer is retried with a pause (4 s, 8 s, 16 s); a machine
 *  that stays busy is skipped and the round moves on to the next pack. Any other error is thrown at once. */
const BUSY = e => e?.status === 429 || e?.status === 503 || e?.status === 500;
export async function buyWithRetry(D, body, { log = () => {}, symbol = '', label = '', waits = [4000, 8000, 16000] } = {}) {
  for (let k = 0; ; k++) { try { return await D.api('POST', '/api/generatePack', body); } catch (e) { if (!BUSY(e) || k >= waits.length) throw e; log(`  ⏳ ${symbol}: ${label} busy (${e?.status}), retry ${k + 1}/${waits.length} in ${waits[k] / 1000} s`); await D.sleep(waits[k]); } }
}
// ---------- the reveal ----------
/** Open a paid pack: poll /api/openPack until the purchase is confirmed (404 → not yet). Returns the card, or null when it still is not confirmed. Throws on a hard error. */
async function reveal(D, memo, { tries = GACHA.openTries, log = () => {} } = {}) {
  for (let i = 0; i < tries; i++) { try { const open = await D.api('POST', '/api/openPack', { memo }); if (open?.success === false) throw new Error(open?.error || 'openPack failed');
      /* ui.166: 200 with WAITING_FOR_WEBHOOK (payment not seen yet) or SEND_PENDING (the card is on its way) carries no card: wait and ask again; anything else without a card is logged and treated the same */
      if (!hasCard(open)) { const code = String(open?.code || ''); if (!NOT_YET_CODES.has(code)) log(`  ⏳ pack ${memo.slice(0, 12)}… answered without a card (${code || Object.keys(open || {}).join(',') || 'empty'}); asked again`); if (i < tries - 1) await D.sleep(5000); continue; }
      let status = null; try { status = await D.api('GET', `/api/pack/status?memo=${encodeURIComponent(memo)}`); } catch {} return cardFromOpen(open, status); }
    catch (e) { if (e?.status === 404) { if (i < tries - 1) await D.sleep(5000); continue; } throw e; } }
  return null;
}
/** ui.166: a card is complete when it has its mint, its name and its rarity. */
export const cardIncomplete = c => !c?.nft || !c?.name || !c?.rarity;
/** ui.166: cards recorded blank (an openPack answer that carried no card yet was once kept as one) are re-read: Collector Crypt answers an already-opened memo with
 *  the full award and never sends a second card. A pack that was refunded instead is taken off the list and its price rejoins the USDC on hand. */
export async function repairCards(l, g, D, { log = () => {}, now = D.now(), price = 0 } = {}) {
  const fixed = []; let refunded = 0n; let n = 0;
  for (const c of g.cards) { if (!cardIncomplete(c) || !c.memo) continue; if (Number(c.repairTries || 0) >= 30) continue; if (n >= GACHA.repairPerVisit) break; n++; c.repairTries = Number(c.repairTries || 0) + 1;
    try { const open = await D.api('POST', '/api/openPack', { memo: c.memo }); let status = null; try { status = await D.api('GET', `/api/pack/status?memo=${encodeURIComponent(c.memo)}`); } catch {}
      if (!hasCard(open)) { if (status?.pack?.refunded) { refunded += BigInt(Math.round(Number(c.priceUsdc || price || 0) * 1e6)); c.refunded = true; const k0 = c.rarity || 'Unknown'; g.byRarity[k0] = Math.max(0, Number(g.byRarity[k0] || 0) - 1); if (!g.byRarity[k0]) delete g.byRarity[k0]; markSlot(g, c.memo, { status: 'refunded', error: '' }); log(`  ↩️ ${l.symbol}: pack ${c.memo.slice(0, 12)}… (round ${c.round}) was refunded, not opened; off the card list, $${c.priceUsdc || price} back in the pot`); continue; } c.lastError = String(open?.code || 'no card yet'); continue; }
      const fresh = cardFromOpen(open, status); const before = { rarity: c.rarity, nft: c.nft }; Object.assign(c, { ...fresh, memo: c.memo, winner: c.winner, buySig: c.buySig, round: c.round, at: c.at, priceUsdc: c.priceUsdc, machine: c.machine || '', machineCode: c.machineCode || '', categoryLabel: c.categoryLabel || '', repairedAt: now, lastError: '' }); try { recordPull(l, c); } catch {}
      if (before.rarity !== c.rarity) { const k0 = before.rarity || 'Unknown'; g.byRarity[k0] = Math.max(0, Number(g.byRarity[k0] || 0) - 1); if (!g.byRarity[k0]) delete g.byRarity[k0]; const k1 = c.rarity || 'Unknown'; g.byRarity[k1] = Number(g.byRarity[k1] || 0) + 1; }
      markSlot(g, c.memo, { status: 'card', error: '' }); fixed.push({ card: c, hadNft: Boolean(before.nft) }); log(`  ${rarityEmoji(c.rarity)} ${l.symbol}: card of round ${c.round} filled in: ${c.rarity} · ${c.name || c.nft} (insured $${c.insuredValue}) → ${String(c.winner).slice(0, 6)}…`); }
    catch (e) { c.lastError = short(e, 100); if (e?.status === 429 || e?.status === 503) break; } }
  if (refunded > 0n) g.cards = g.cards.filter(c => !c.refunded);
  return { fixed, refunded };
}
/** Packs bought earlier whose reveal never answered: open them now; past the deadline, read the refund. */
export async function settlePendingPacks(l, g, D, { log = () => {}, now = D.now() } = {}) {
  const keep = []; const cards = []; let refunded = 0n; let buybacks = 0n;
  for (const m of g.pendingMemos) { try { const card = await reveal(D, m.memo, { tries: 2, log }); if (card) { if (card.turboBuyback > 0) buybacks += BigInt(Math.round(card.turboBuyback)); cards.push({ ...card, memo: m.memo, winner: m.winner, buySig: m.buySig, round: m.round, at: now, priceUsdc: m.priceUsdc, machine: m.machine || '', machineCode: m.machineCode || '', categoryLabel: m.categoryLabel || '', resolvedLate: true }); markSlot(g, m.memo, { status: 'card', error: '' }); log(`  ${rarityEmoji(card.rarity)} ${l.symbol}: pending pack ${m.memo.slice(0, 12)}… revealed late: ${card.rarity} ${card.name} → ${m.winner.slice(0, 6)}…`); continue; } }
    catch (e) { if (e?.status === 400 && now - Number(m.at || 0) > GACHA.deadlineS) { let st = null; try { st = await D.api('GET', `/api/pack/status?memo=${encodeURIComponent(m.memo)}`); } catch {} if (st?.pack?.refunded) { refunded += BigInt(Math.round(Number(m.priceUsdc || 0) * 1e6)); markSlot(g, m.memo, { status: 'refunded', error: '' }); log(`  ↩️ ${l.symbol}: pack ${m.memo.slice(0, 12)}… expired unopened and was refunded ($${m.priceUsdc}); back in the pot`); continue; } }
      m.tries = Number(m.tries || 0) + 1; m.lastError = short(e, 100); markSlot(g, m.memo, { error: m.lastError }); }
    if (now - Number(m.at || 0) > 2 * GACHA.deadlineS) { markSlot(g, m.memo, { status: 'dropped' }); log(`  🕳️ ${l.symbol}: pack ${m.memo.slice(0, 12)}… dropped after ${Math.round((now - m.at) / 3600)} h without a reveal or a refund (${m.lastError || '?'})`); continue; } keep.push(m); }
  g.pendingMemos = keep; return { cards, refunded, buybacks };
}
/** ui.165: a card's feed line, the winner on it, so the feed and the coin page say who got what. */
function emitCard(l, c, round) { try { emit({ kind: 'gacha', pool: l.pool, mint: l.mint, symbol: l.symbol, wallet: c.winner, usd: Number(c.insuredValue || 0), extra: { action: 'card', round, rarity: c.rarity, name: c.name, insured: c.insuredValue, nft: c.nft, grade: c.grade, gradingCompany: c.gradingCompany || '', image: c.image || '', machine: c.machine || '', machineCode: c.machineCode || '', category: c.categoryLabel || '', priceUsdc: c.priceUsdc || 0, late: Boolean(c.resolvedLate), soldBack: c.turboBuyback > 0, sendSig: c.sendSig || '' } }); } catch {} }

// ---------- the round ----------
/** Buy as many packs as the pot affords (≤ maxPacks, ≤ eligible holders), one drawn winner per pack, the card straight to the winner.
 *  `pendingRaw` is the pot in the pair token, already in the platform wallet. Returns what left the pot and the new module state. */
/** ui.167: one Gacha round at a time, whatever the keeper's concurrency or an admin "run every Gacha coin now": the round measures the platform wallet's
 *  USDC before and after and books the difference to the coin, so two rounds at once would book each other's swap and packs. */
let gachaChain = Promise.resolve();
/** ui.169: the wait for the lock is bounded (SOLANA_GACHA_LOCK_WAIT_MIN, 10 min). A round that cannot get it in time answers `busy` and goes next tick instead of
 *  queueing behind a slow round forever: the keeper watchdog starts a fresh tick every 15 min, and each tick used to add another waiter for the same coins,
 *  so one round stuck on a long holder scan or a slow Collector Crypt call grew a queue nothing could drain. Whoever holds the lock keeps it: the accounting
 *  (the wallet's USDC before and after the round) still never sees two rounds at once. */
export const GACHA_LOCK_WAIT_MS = () => Math.max(50, envNum('SOLANA_GACHA_LOCK_WAIT_MIN', 10, { min: 0 }) * 60_000);
let lockHolder = null; export const gachaLockState = () => (lockHolder ? { symbol: lockHolder.symbol, since: lockHolder.since } : null);
function gachaLock() { let release; const held = new Promise(r => { release = r; }); const prev = gachaChain; gachaChain = prev.then(() => held); return prev.then(() => release); }
export async function runGachaRound(l, pendingRaw, opts = {}) {
  let timer; const ticket = gachaLock(); const waited = await Promise.race([ticket, new Promise(r => { timer = setTimeout(() => r(null), GACHA_LOCK_WAIT_MS()); })]); clearTimeout(timer);
  if (!waited) { ticket.then(release => release()); /* the abandoned place in the queue frees itself the moment it comes up, so the queue never jams on a caller that left */ const h = lockHolder; return { action: 'busy', reason: `another Gacha round (${h?.symbol || '?'}, running ${h ? Math.round((Date.now() - h.since) / 60_000) : '?'} min) still holds the lock; this coin goes next tick`, packs: 0, spentRaw: 0n, winners: [], cards: [] }; }
  const release = waited; lockHolder = { symbol: l.symbol, since: Date.now() };
  try { return await runGachaRoundInner(l, pendingRaw, opts); } finally { lockHolder = null; release(); }
}
async function runGachaRoundInner(l, pendingRaw, { dry = false, log = () => {}, deps, ps = {} } = {}) {
  const D = withDeps(deps); const platform = D.platform(); const owner = platform.publicKey.toBase58(); const dec = l.quoteDecimals || 9; const pending = BigInt(pendingRaw); const now = D.now(); const g = stateOf(ps); const packType = l.gachaPack || GACHA.defaultPack; const isUsdc = l.quoteMint === USDC_MINT;
  const usd = isUsdc ? 1 : await D.quotePrice(l.quoteMint).catch(() => 0); const summary = { packType, spentRaw: 0n, packs: 0, winners: [], cards: [], state: g, error: '' };
  // the machine(s): one machine, or every open machine for a mixed coin (ui.172, the roll)
  const mix = isMix(packType); let list = []; try { list = await machines({ all: true }); } catch (e) { return { ...summary, action: 'waiting', reason: `Collector Crypt machines unavailable (${short(e, 80)})` }; }
  const m = mix ? null : list.find(x => sameCode(x.code, packType)) || null; const openList = list.filter(x => x.open !== false && x.price > 0);
  if (!mix && !m) return { ...summary, action: 'waiting', reason: `${packType} is not a machine on Collector Crypt right now` }; if (!mix && m.open === false) return { ...summary, action: 'waiting', reason: `${m.name} is closed on Collector Crypt right now` };
  if (mix && !openList.length) return { ...summary, action: 'waiting', reason: 'no machine is open on Collector Crypt right now' };
  const price = mix ? Math.min(...openList.map(x => x.price)) : m.price; /* the floor: one of the cheapest packs */ const machineName = mix ? 'the roll' : m.name;
  const othersRaw = dry ? 0n : await otherObligations(D, l, g, pending); /* ui.183: everything else owed in USDC, read before this round moves anything */
  // late reveals and refunds first
  if (!dry && g.pendingMemos.length) { const s = await settlePendingPacks(l, g, D, { log, now }); for (const c of s.cards) { pushCard(g, c, l); emitCard(l, c, c.round); } if (s.cards.length) { try { recordWalletPayouts(s.cards.map(c => walletRow(l, c, now))); } catch {} } if (s.refunded > 0n) { g.usdcRaw = (BigInt(g.usdcRaw) + s.refunded).toString(); g.refundedRaw = (BigInt(g.refundedRaw) + s.refunded).toString(); } if (s.buybacks > 0n) { g.usdcRaw = (BigInt(g.usdcRaw) + s.buybacks).toString(); } /* ui.183: a late reveal's sold-back Common is booked like an on-time one */ }
  /* ui.166: blank cards from an earlier visit are filled in from Collector Crypt (the award of an already-opened memo), a refunded one is taken off and credited */
  if (!dry && g.cards.some(cardIncomplete)) { const before = g.cards.length; const rp = await repairCards(l, g, D, { log, now, price }); for (const f of rp.fixed) { emitCard(l, f.card, f.card.round); if (!f.hadNft) { try { recordWalletPayouts([walletRow(l, f.card, now)]); } catch {} } } if (rp.refunded > 0n) { g.packsOpened = Math.max(0, g.packsOpened - (before - g.cards.length)); g.usdcRaw = (BigInt(g.usdcRaw) + rp.refunded).toString(); g.refundedRaw = (BigInt(g.refundedRaw) + rp.refunded).toString(); } }
  /* ui.183: the USDC the books say the coin holds, capped by what the wallet really holds for it before anything is planned, so an over-booked pot never plans a
   *  whale pack it cannot pay (a trim from the end of a whale-first plan would leave nothing to buy) */
  const usdcStart = dry || !GACHA.live ? null : await D.usdcBalance(platform.publicKey); /* a paper round touches no money and no books */
  /* ui.204: the wallet check caps what THIS round may spend; it no longer rewrites g.usdcRaw. Before, a transient dip (another module's swap or payout
   *  in flight) permanently slashed the coin's pack fund on the books, and the money quietly stopped being owed to its holders. The books now change only
   *  from this round's own swap, buys, refunds and the post-round ceiling. */
  const bookRaw = BigInt(g.usdcRaw); let heldRaw = bookRaw;
  if (usdcStart !== null) { const forThisCoin = usdcStart - othersRaw - (isUsdc ? pending : 0n); if (bookRaw > forThisCoin) { heldRaw = forThisCoin > 0n ? forThisCoin : 0n; log(`  📉 ${l.symbol}: spendable this round $${(Number(heldRaw) / 1e6).toFixed(2)} (the books keep $${(Number(bookRaw) / 1e6).toFixed(2)}): the wallet holds $${(Number(usdcStart) / 1e6).toFixed(2)} USDC with $${(Number(othersRaw + (isUsdc ? pending : 0n)) / 1e6).toFixed(2)} owed elsewhere or still pending`);
    /* ui.235, seen live: this cap used to exist only as a log line, so the card kept saying "1 pack(s) ready" while every round quietly waited and the
     * operator kicked coins for hours before reading the keeper log. The hold is written on the books and the card says it out loud. */
    g.walletHold = { at: now, walletUsd: Number(usdcStart) / 1e6, othersUsd: Number(othersRaw + (isUsdc ? pending : 0n)) / 1e6, booksUsd: Number(bookRaw) / 1e6, spendableUsd: Number(heldRaw) / 1e6 }; }
    else if (g.walletHold) { delete g.walletHold; } }
  const potUsd = Number(pending) / 10 ** dec * usd + Number(heldRaw) / 1e6;
  if (potUsd < price) return { ...summary, action: 'waiting', reason: `pot $${potUsd.toFixed(2)} is under one ${mix ? 'pack' : m.name} ($${price})`, potUsd, price };
  const holders = (await D.holders(l.mint, await D.excluded(l, platform))).filter(h => !isBlocked(h.owner)).slice(0, 5000); if (!holders.length) return { ...summary, action: 'no-holders', reason: 'no eligible holders', potUsd, price };
  // the plan: which packs this round buys. One machine n times, or the roll (seeded by the round's blockhash, published with it) on a mixed coin
  const round = g.round + 1; const blockhash = (GACHA.live && !dry) ? await D.blockhash() : 'preview'; let plan = planFor(l, { potUsd, machines: mix ? openList : [m], seed: blockhash, round });
  if (plan.plan.length > holders.length) plan = { ...plan, plan: plan.plan.slice(0, holders.length) };
  let n = plan.plan.length; const planText = () => { const by = new Map(); for (const x of plan.plan) by.set(x.code, { ...x, n: (by.get(x.code)?.n || 0) + 1 }); return [...by.values()].map(x => `${x.n} × ${x.name} ($${x.price})`).join(', '); };
  if (n < 1) return { ...summary, action: 'waiting', reason: `pot $${potUsd.toFixed(2)} affords no pack`, potUsd, price };
  if (!GACHA.live) { log(`  🎴 ${l.symbol}: SOLANA_GACHA_LIVE is not 1: would buy ${planText()} for ${n} drawn holders (pot $${potUsd.toFixed(2)})${plan.whaleRound ? ' · whale round' : ''}`); return { ...summary, action: 'paper', reason: 'SOLANA_GACHA_LIVE is not set: nothing bought', potUsd, price, packs: n, wouldPacks: n, plan: plan.plan, whaleRound: plan.whaleRound }; }
  if (dry) return { ...summary, action: 'dry', potUsd, price, packs: n, wouldPacks: n, eligible: holders.length, plan: plan.plan, whaleRound: plan.whaleRound };
  if (mix) log(`  🎲 ${l.symbol}: the roll (seed ${blockhash.slice(0, 8)}…): ${planText()}, $${plan.carriedUsd.toFixed(2)} carried${plan.whaleRound ? ' · WHALE ROUND' : ''}`);
  // the draw: one distinct winner per pack, the same seed
  const draw = await D.draw(holders, { blockhash, pool: l.pool, round: `gacha:${round}`, n }); const winners = draw.winners.map(w => w.owner); n = winners.length;
  const costRaw = k => plan.plan.slice(0, k).reduce((a, x) => a + BigInt(Math.round(x.price * 1e6)), 0n);
  // the USDC: what the packs cost beyond what the coin already holds, swapped from the pot (a USDC-paired coin pays straight from it)
  let spentRaw = 0n; let swapSig = ''; let swapUsdc = 0n; let usdcHave = heldRaw + (isUsdc ? pending : 0n); /* ui.204: plans spend the capped figure, the books stay bookRaw */
  if (!isUsdc && usdcHave < costRaw(n)) { const needRaw = costRaw(n) - usdcHave; const quoteRaw = BigInt(Math.ceil(Number(needRaw) / 1e6 / usd * 10 ** dec * (1 + GACHA.cushionPct / 100))); const amountRaw = quoteRaw > pending ? pending : quoteRaw;
    const r = await D.swap({ inputMint: l.quoteMint, outputMint: USDC_MINT, amountRaw, platform, slippageBps: GACHA.slippageBps, maxImpactPct: 5 }); spentRaw = BigInt(r.spentRaw || 0n); swapSig = String(r.sig || ''); const after = await D.usdcBalance(platform.publicKey); const got = after > usdcStart ? after - usdcStart : 0n; swapUsdc = got; usdcHave += got; log(`  💱 ${l.symbol}: swapped ${Number(spentRaw) / 10 ** dec} ${l.quoteTicker} → ${Number(got) / 1e6} USDC for ${n} pack(s) · ${r.sig || ''}`); }
  /* ui.172: never buy more than the wallet really holds: the plan is trimmed from the end until the USDC on hand covers it */
  /* ui.183: never what is owed elsewhere. ui.186: but always the coin's OWN fresh money (a USDC coin's pending fees, a swapped coin's USDC from this round's swap):
   *  it just arrived for this coin, and spending it leaves the wallet's shortfall toward the others exactly where it was. Without this, once the wallet was short
   *  of what every pot together was owed, no Gacha coin could buy anything, ever, even from fees it had just claimed (PACKZ: "plan trimmed to 0 of 1"). */
  const walletRaw = usdcStart + (swapUsdc || 0n); const ownRaw = (isUsdc ? pending : swapUsdc) < walletRaw ? (isUsdc ? pending : swapUsdc) : walletRaw; const spendableRaw = walletRaw - othersRaw > ownRaw ? walletRaw - othersRaw : ownRaw; const planned = n; while (n > 0 && (costRaw(n) > usdcHave || costRaw(n) > spendableRaw)) n--;
  const trimmed = n < planned ? (costRaw(planned) > spendableRaw ? `the wallet holds $${(Number(walletRaw) / 1e6).toFixed(2)} USDC${othersRaw > 0n ? ` ($${(Number(othersRaw) / 1e6).toFixed(2)} owed elsewhere)` : ''}, the books say $${(Number(usdcHave) / 1e6).toFixed(2)}` : `USDC on hand $${(Number(usdcHave) / 1e6).toFixed(2)} covers ${n} of ${planned}`) : '';
  if (trimmed) log(`  ✂️ ${l.symbol}: plan trimmed to ${n} of ${planned} pack(s): ${trimmed}`); /* ui.177: the trim is said out loud and kept on the round row */
  if (n < 1) { g.usdcRaw = (bookRaw + swapUsdc).toString(); g.lastError = 'the swap did not yield one pack price'; return { ...summary, action: 'waiting', reason: g.lastError, spentRaw, potUsd, price, state: g }; } /* ui.204: bank the swap result; never shrink the books here */
  // the packs: bought by the platform, delivered to the winner. ui.165: every drawn holder gets a slot in the round row, whatever became of the pack
  const cards = []; const pendingNew = []; let bought = 0; let refunds = 0n; const buySigs = []; const slots = []; let boughtRaw = 0n; let busyStreak = 0;
  for (let i = 0; i < n; i++) { const winner = winners[i]; const pk = plan.plan[i]; let memo = '', buySig = ''; const slot = { wallet: winner, tickets: String(draw.winners[i]?.tickets || ''), memo: '', buySig: '', status: 'not bought', error: '', machine: pk.name, machineCode: pk.code, category: pk.categoryLabel, price: pk.price }; slots.push(slot);
    try { const gen = await buyWithRetry(D, { playerAddress: owner, packType: pk.code, turbo: Boolean(l.gachaTurbo), altPlayerAddress: winner, altFundsRecipient: owner }, { log, symbol: l.symbol, label: `pack ${i + 1}/${n} ${pk.name}` }); memo = String(gen.memo || ''); if (!memo || !gen.transaction) throw new Error('generatePack answered without a transaction'); slot.memo = memo;
      const signed = signB64(gen.transaction, platform); const sub = await D.api('POST', '/api/submitTransaction', { signedTransaction: signed }); if (sub?.success === false) throw new Error(sub?.error || 'submit failed'); buySig = String(sub.signature || ''); bought++; boughtRaw += BigInt(Math.round(pk.price * 1e6)); buySigs.push(buySig); slot.buySig = buySig; slot.status = 'pending'; log(`  🎁 ${l.symbol}: pack ${i + 1}/${n} ${pk.name} bought for ${winner.slice(0, 6)}… · ${buySig}`); }
    catch (e) { const msg = short(e); g.lastError = msg; slot.error = msg; busyStreak = (e?.status === 429 || e?.status === 503 || e?.status === 500) ? busyStreak + 1 : 0; log(`  ✗ ${l.symbol}: pack ${i + 1}/${n} not bought (${msg})${busyStreak ? `; machine busy after retries, skipping it (${busyStreak} in a row)` : ''}`); if (busyStreak >= 3) { log(`  ⏸️ ${l.symbol}: three machines busy in a row, the rest of the plan waits for the next slot`); break; } continue; } /* ui.177: one busy machine no longer ends the round; the roll moves on to the next pack */
    try { const card = await reveal(D, memo, { log }); if (!card) { pendingNew.push({ memo, winner, buySig, round, at: now, priceUsdc: pk.price, machine: pk.name, machineCode: pk.code, categoryLabel: pk.categoryLabel, tries: 1, lastError: 'not confirmed yet' }); log(`  ⏳ ${l.symbol}: pack ${memo.slice(0, 12)}… paid, reveal pending (opened on the next visit)`); continue; }
      const row = { ...card, memo, winner, buySig, round, at: now, priceUsdc: pk.price, machine: pk.name, machineCode: pk.code, categoryLabel: pk.categoryLabel }; cards.push(row); pushCard(g, row, l); slot.status = 'card'; if (row.turboBuyback > 0) refunds += BigInt(Math.round(row.turboBuyback)); log(`  ${rarityEmoji(row.rarity)} ${l.symbol}: ${row.rarity || '?'} · ${row.name || row.nft} (insured $${row.insuredValue}) → ${winner.slice(0, 6)}…${row.turboBuyback ? ` · Common sold back for ${row.turboBuyback / 1e6} USDC (turbo)` : ''}${row.sendSig ? ` · sent ${row.sendSig}` : ''}`); }
    catch (e) { pendingNew.push({ memo, winner, buySig, round, at: now, priceUsdc: pk.price, machine: pk.name, machineCode: pk.code, categoryLabel: pk.categoryLabel, tries: 1, lastError: short(e, 100) }); slot.error = short(e, 100); log(`  ⏳ ${l.symbol}: pack ${memo.slice(0, 12)}… paid, reveal failed (${short(e, 80)}); retried next visit`); } }
  /* the accounting (ui.183). Before, the coin was booked the wallet's USDC delta over the round, so anything else that moved USDC meanwhile (a fee claim, another
   *  coin's round or payout, a coin:kick running next to the server's keeper, which the per-process lock cannot see) landed in this pot; $PULL showed $800 it did
   *  not have. Now the round books its own amounts: the swap in, the packs out, the Commons Collector Crypt reports sold back; a USDC coin's packs come out of its
   *  pending fees first. Then a ceiling: the books can never say more than the wallet holds once everything else owed in USDC is set aside. */
  const usdcEnd = await D.usdcBalance(platform.publicKey); const delta = usdcEnd - usdcStart; const fromPot = isUsdc ? (boughtRaw > pending ? pending : boughtRaw) : 0n; if (isUsdc) spentRaw = fromPot;
  let usdcNow = bookRaw + swapUsdc - (boughtRaw - fromPot) + refunds; if (usdcNow < 0n) usdcNow = 0n; const booked = usdcNow; /* ui.204: settle from the books as they stood, not a mid-round rewrite */
  const reservedRaw = othersRaw + (isUsdc ? pending - spentRaw : 0n); /* the others' money and this coin's own fees left pending are in the wallet too, and are not the pot */ const ceilingRaw = usdcEnd - reservedRaw; let capped = '';
  if (ceilingRaw < usdcNow) { capped = `the books said $${(Number(usdcNow) / 1e6).toFixed(2)}, the wallet holds $${(Number(usdcEnd) / 1e6).toFixed(2)} USDC with $${(Number(reservedRaw) / 1e6).toFixed(2)} owed elsewhere`; usdcNow = ceilingRaw > 0n ? ceilingRaw : 0n; log(`  📉 ${l.symbol}: USDC on hand set to $${(Number(usdcNow) / 1e6).toFixed(2)}: ${capped}`); }
  g.usdcRaw = usdcNow.toString(); g.pendingMemos = [...g.pendingMemos, ...pendingNew]; g.spentUsdcRaw = (BigInt(g.spentUsdcRaw) + boughtRaw).toString(); g.packsOpened += cards.length; g.packType = packType;
  const usdSpent = Number(boughtRaw) / 1e6;
  if (bought) { g.round = round; g.lastAt = now; g.lastDraw = { round, blockhash, seed: draw.seed, participants: draw.participants, totalTickets: draw.totalTickets, winners: winners.slice(0, bought), packs: bought }; g.lastError = cards.length || pendingNew.length ? '' : g.lastError;
    if (mix) g.lastRoll = { round, seed: blockhash, potUsd, plan: plan.plan.slice(0, bought), planned: plan.plan.slice(0, planned), carriedUsd: plan.carriedUsd, whaleRound: plan.whaleRound, steps: plan.steps.slice(0, bought), trimmed: trimmed || '', notBought: slots.filter(s => s.status === 'not bought').length }; /* ui.172: the roll as it was played, replayable from the seed */
    /* ui.165: the round row, pack by pack: who was drawn, what they got, the transactions */ g.rounds = [{ round, at: now, machine: machineName, packType, price: bought ? usdSpent / bought : price, packs: bought, wanted: n, participants: draw.participants, totalTickets: draw.totalTickets, blockhash, seed: draw.seed, swapSig, swapRaw: spentRaw.toString(), swapUsdc: swapUsdc.toString(), quoteTicker: l.quoteTicker, quoteDecimals: dec, usdSpent, turbo: Boolean(l.gachaTurbo), mix, whaleRound: plan.whaleRound, carriedUsd: plan.carriedUsd, planned, trimmed: trimmed || '', walletUsd: Number(walletRaw) / 1e6, slots, books: { bookedUsd: Number(booked) / 1e6, buybackUsd: Number(refunds) / 1e6, walletDeltaUsd: Number(delta) / 1e6, walletEndUsd: Number(usdcEnd) / 1e6, owedElsewhereUsd: Number(reservedRaw) / 1e6, capped } }, ...(g.rounds || [])].slice(0, GACHA.keepRounds); } /* ui.183: the round says what it booked and what the wallet did */
  if (bought) { const planNote = (() => { const by = new Map(); for (const x of plan.plan.slice(0, bought)) by.set(x.code, { ...x, n: (by.get(x.code)?.n || 0) + 1 }); return [...by.values()].map(x => `${x.n} × ${x.name} ($${x.price})`).join(', '); })(); const wins = cards.map(c => ({ wallet: c.winner, nft: c.nft, name: c.name, rarity: c.rarity, insuredValue: c.insuredValue, image: c.image, grade: c.grade, buySig: c.buySig, signature: c.sendSig || c.buySig, sol: 0, amount: c.insuredValue }));
    try { recordPayout({ kind: 'gacha', mode: 'gacha', pool: l.pool, mint: l.mint, symbol: l.symbol, quoteMint: l.quoteMint, quoteTicker: l.quoteTicker, quoteDecimals: dec, amount: Number(spentRaw) / 10 ** dec, claimed: 0, quoteUsd: usd, at: now, signature: buySigs[0] || '', swapSignature: swapSig, round, packType, machine: machineName, price: bought ? usdSpent / bought : price, packs: bought, usd: usdSpent, winners: wins, mix, whaleRound: plan.whaleRound, pending: pendingNew.length, drawn: slots.map(s => s.wallet), seed: draw.seed, blockhash, participants: draw.participants, totalTickets: draw.totalTickets, note: `${planNote} opened for ${bought} drawn holder(s)${pendingNew.length ? `, ${pendingNew.length} reveal(s) pending` : ''}${plan.whaleRound ? ' · whale round' : ''}` }); } catch {}
    try { recordWalletPayouts(cards.map(c => walletRow(l, c, now))); } catch {}
    try { emit({ kind: 'gacha', pool: l.pool, mint: l.mint, symbol: l.symbol, usd: usdSpent, extra: { action: 'round', round, packs: bought, winners: bought, machine: machineName, price: bought ? usdSpent / bought : price, mix, whaleRound: plan.whaleRound, plan: plan.plan.slice(0, bought).map(x => ({ code: x.code, name: x.name, price: x.price, category: x.categoryLabel })), pending: pendingNew.length, epic: cards.filter(c => c.tier <= 1).length, top: [...cards].sort((a, b) => b.insuredValue - a.insuredValue)[0]?.name || '' } }); } catch {}
    for (const c of cards) emitCard(l, c, round); }
  return { ...summary, action: bought ? 'gacha' : 'not-bought', packs: bought, winners: winners.slice(0, bought), cards, spentRaw, potUsd, price, pending: pendingNew.length, refundsRaw: refunds, state: g, error: bought ? '' : g.lastError };
}
/** ui.165: the winner's ledger row (Portfolio, /w/<wallet>): the card, its rarity, the NFT and the transaction that sent it. */
const walletRow = (l, c, now) => ({ kind: 'gacha', wallet: c.winner, pool: l.pool, symbol: l.symbol, mint: l.mint, quoteTicker: 'card', amount: 1, usd: c.insuredValue, at: now, signature: c.sendSig || c.buySig, round: c.round, note: `${c.rarity} ${c.name}`.trim(), nft: c.nft, cardImage: c.image, rarity: c.rarity, grade: c.grade, buySig: c.buySig });
function pushCard(g, row, l = null) { g.cards = [row, ...g.cards].slice(0, GACHA.keepCards); const k = String(row.rarity || 'Unknown'); g.byRarity[k] = Number(g.byRarity[k] || 0) + 1; if (l) { try { recordPull(l, row); } catch {} } }
