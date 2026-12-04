// 🏷️ ui.276 · Listings: tokens that were not launched on Ember but belong on its lists. An admin pastes a mint; the site reads the rest
// (name, symbol, decimals, logo, links from the chain and Jupiter's token directory), the admin can override any of it and picks the badge
// the token wears on every card; from then on the keeper-free refresh below keeps the price, market cap, volume, liquidity and holders
// current from Jupiter's token directory (one call per token a minute) with DexScreener as the second source and the chart's home.
// A listing is not a launch: it has no pool, no fee module, no keeper lane; it trades through Jupiter like a graduated coin.
import fs from 'node:fs';
import path from 'node:path';
import { atomicWrite, readJsonSafe } from './fsutil.mjs';

const env = k => String(process.env[k] || '').trim();
const file = () => path.resolve(env('SOLANA_LISTINGS_FILE') || path.join(path.dirname(path.resolve(env('SOLANA_LAUNCHES_FILE') || '.data/solana-launches.json')), 'solana-listings.json'));
export const BADGES = ['Listed', 'Partner', 'Ecosystem', 'Backed', 'Community', 'Launchpad'];
export const COLORS = ['gold', 'teal', 'coral', 'violet', 'ink'];
export const PAIRS = {
  'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v': { ticker: 'USDC', decimals: 6, icon: 'https://raw.githubusercontent.com/solana-labs/token-list/main/assets/mainnet/EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v/logo.png' },
  'So11111111111111111111111111111111111111112': { ticker: 'SOL', decimals: 9, icon: 'https://raw.githubusercontent.com/solana-labs/token-list/main/assets/mainnet/So11111111111111111111111111111111111111112/logo.png' },
};
export const DEFAULT_PAIR = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
export const ID_PREFIX = 'listed:';
export const REFRESH_MS = Number(env('LISTINGS_REFRESH_MS') || 60_000);
const isMint = s => /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(String(s || ''));
const clean = (v, n) => String(v ?? '').trim().slice(0, n);
const urlOk = v => { const s = clean(v, 300); return !s || /^https?:\/\//i.test(s) ? s : ''; };
const imageOk = v => { const s = clean(v, 400); return !s || /^(https?:\/\/|ipfs:\/\/)/i.test(s) ? s : ''; };
const now = () => Math.floor(Date.now() / 1000);

/* ───────────────────────────── the store ───────────────────────────── */
let mem = null; let memMtime = -1;
export function listListings() {
  let mt = 0; try { mt = fs.statSync(file()).mtimeMs; } catch {}
  if (!mem || mt !== memMtime) { const d = readJsonSafe(file(), { listings: [] }) || { listings: [] }; mem = Array.isArray(d.listings) ? d.listings : []; memMtime = mt; }
  return mem;
}
function save(rows) { fs.mkdirSync(path.dirname(file()), { recursive: true }); atomicWrite(file(), JSON.stringify({ listings: rows }, null, 2)); mem = rows; try { memMtime = fs.statSync(file()).mtimeMs; } catch {} }
export const idOf = mint => `${ID_PREFIX}${mint}`;
export const mintOf = id => (String(id || '').startsWith(ID_PREFIX) ? String(id).slice(ID_PREFIX.length) : String(id || ''));
export function getListing(id) { const mint = mintOf(id); return listListings().find(r => r.mint === mint) || null; }
/** Validate and store a listing (add or update). Everything the admin leaves blank keeps what the fetch found. Throws on bad input. */
export function upsertListing(input = {}, { by = 'admin' } = {}) {
  const mint = clean(input.mint, 64); if (!isMint(mint)) throw new Error('a Solana mint address is required');
  const rows = listListings(); const prev = rows.find(r => r.mint === mint) || null; const fetched = input.fetched || prev?.fetched || {};
  const symbol = (clean(input.symbol, 12) || fetched.symbol || '').replace(/^\$/, '').toUpperCase(); if (!symbol) throw new Error('a symbol is required (fetch the token first, or type one)');
  const name = clean(input.name, 60) || fetched.name || symbol;
  const decimals = Number.isInteger(Number(input.decimals)) ? Number(input.decimals) : Number.isInteger(Number(fetched.decimals)) ? Number(fetched.decimals) : 6; if (decimals < 0 || decimals > 12) throw new Error('decimals must be 0 to 12');
  const image = imageOk(input.image) || fetched.image || ''; if (input.image && !imageOk(input.image)) throw new Error('the logo must be an https:// or ipfs:// URL');
  const badgeIn = clean(input.badge, 14); const badge = badgeIn || prev?.badge || 'Listed'; const color = COLORS.includes(String(input.color)) ? String(input.color) : prev?.color || 'gold';
  const quoteMint = PAIRS[String(input.quoteMint)] ? String(input.quoteMint) : prev?.quoteMint || DEFAULT_PAIR;
  const links = { ...(prev?.links || {}) }; for (const k of ['website', 'x', 'telegram', 'discord']) { if (k in input) links[k] = urlOk(input[k]); else if (!links[k] && fetched.links?.[k]) links[k] = urlOk(fetched.links[k]); }
  const row = { ...(prev || { addedAt: now(), addedBy: by }), mint, name, symbol, decimals, image, description: 'description' in input ? clean(input.description, 600) : prev?.description || clean(fetched.description, 600), links, badge, color, quoteMint,
    featured: 'featured' in input ? Boolean(input.featured) : Boolean(prev?.featured), hidden: 'hidden' in input ? Boolean(input.hidden) : Boolean(prev?.hidden), fetched, updatedAt: now(), updatedBy: by, stats: prev?.stats || null };
  const next = prev ? rows.map(r => (r.mint === mint ? row : r)) : [...rows, row]; save(next); return row;
}
/** ui.300: the coin console's edit, for a listing. Only the fields a listing has: logo, description, the four links, hidden,
 *  featured. The console's curve-only fields (display pair, display mode, curation) are ignored, and named as such. */
export function adminEditListing(id, fields = {}, { by = 'admin' } = {}) {
  const r = getListing(id); if (!r) throw new Error('unknown listing');
  const input = { mint: r.mint, symbol: r.symbol, name: r.name, decimals: r.decimals }; const changed = []; const ignored = []; /* identity carried so the upsert never asks for a fetch */
  if ('image' in fields) { if (fields.image && !imageOk(fields.image)) throw new Error('the logo must be an https:// or ipfs:// URL'); input.image = clean(fields.image, 400); changed.push('image'); }
  if ('description' in fields) { input.description = clean(fields.description, 600); changed.push('description'); }
  for (const k of ['website', 'x', 'telegram', 'discord']) if (k in fields) { input[k] = urlOk(fields[k]); changed.push(k); }
  if ('hidden' in fields) { input.hidden = Boolean(fields.hidden); changed.push('hidden'); }
  if ('featured' in fields) { input.featured = Boolean(fields.featured); changed.push('featured'); }
  for (const k of ['displayMode', 'displayPair', 'displayPairMint', 'curated', 'curatedNote']) if (k in fields && fields[k] !== '' && fields[k] !== false && fields[k] !== null && fields[k] !== undefined) ignored.push(k);
  const row = upsertListing(input, { by });
  return { ok: true, changed, ignored, listed: true, note: ignored.length ? `a listed token has no ${ignored.join(', ')}: it trades on Jupiter, not on a curve` : '' };
}
export function removeListing(id) { const mint = mintOf(id); const rows = listListings(); const r = rows.find(x => x.mint === mint); if (!r) return null; save(rows.filter(x => x.mint !== mint)); return r; }
export function setStats(mint, stats) { const rows = listListings(); const r = rows.find(x => x.mint === mint); if (!r) return null; r.stats = { ...(r.stats || {}), ...stats, at: now() }; save(rows); return r; }
export function _resetForTests(rows = []) { save(rows); }

/* ───────────────────────────── the fetchers ───────────────────────────── */
const UA = { accept: 'application/json', 'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36' };
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function getJson(url, { fetchImpl = fetch, tries = 3 } = {}) { for (let i = 0; i < tries; i++) { try { const r = await fetchImpl(url, { headers: UA, signal: AbortSignal.timeout(12_000) }); if (r.status === 429) { await sleep(1500 * (i + 1)); continue; } if (!r.ok) return null; return await r.json(); } catch { await sleep(400); } } return null; }
const n = v => { const x = Number(v); return Number.isFinite(x) ? x : 0; };
/** Jupiter's token directory (tokens v2 search): identity, links, holders, market cap, volume, the 24 h change, the audit flags. null when it does not know the mint. */
export async function jupiterTokenInfo(mint, { fetchImpl = fetch } = {}) {
  const b = await getJson(`https://lite-api.jup.ag/tokens/v2/search?query=${mint}`, { fetchImpl }); const t = Array.isArray(b) ? b.find(x => (x.id || x.address) === mint) : b && (b.id || b.address) === mint ? b : null; if (!t) return null;
  const s = t.stats24h || {}; const vol = n(s.buyVolume) + n(s.sellVolume);
  return { name: String(t.name || ''), symbol: String(t.symbol || ''), decimals: Number.isInteger(Number(t.decimals)) ? Number(t.decimals) : null, image: String(t.icon || t.logoURI || ''), links: { website: String(t.website || ''), x: String(t.twitter || '') },
    holders: n(t.holderCount), marketCapUsd: n(t.mcap), fdvUsd: n(t.fdv), priceUsd: n(t.usdPrice), liquidityUsd: n(t.liquidity), volume24hUsd: vol, change24h: n(s.priceChange), txns24h: n(s.numBuys) + n(s.numSells), traders24h: n(s.numTraders),
    verified: Boolean(t.isVerified || (t.tags || []).includes('verified')), organicScore: n(t.organicScore), organicLabel: String(t.organicScoreLabel || ''), tokenProgram: String(t.tokenProgram || ''), supply: n(t.totalSupply), circulating: n(t.circSupply), launchpad: String(t.launchpad || ''), tags: Array.isArray(t.tags) ? t.tags.map(String) : [],
    audit: t.audit && typeof t.audit === 'object' ? { mintAuthorityDisabled: Boolean(t.audit.mintAuthorityDisabled), freezeAuthorityDisabled: Boolean(t.audit.freezeAuthorityDisabled), topHoldersPct: n(t.audit.topHoldersPercentage), devPct: n(t.audit.devBalancePercentage) } : null };
}
/** DexScreener: the deepest Solana pair of the mint (the chart's home) and its numbers. null when none. */
export async function dexPairInfo(mint, { fetchImpl = fetch } = {}) {
  const dd = await getJson(`https://api.dexscreener.com/latest/dex/tokens/${mint}`, { fetchImpl }); const pairs = (dd?.pairs || []).filter(x => x.chainId === 'solana' && (x.baseToken?.address === mint)); if (!pairs.length) return null;
  const p = pairs.sort((a, b) => n(b.liquidity?.usd) - n(a.liquidity?.usd))[0]; const pi = pairs.find(x => x.info && (x.info.imageUrl || x.info.websites?.length || x.info.socials?.length)) || p; /* the token's profile (logo, links) rides whichever pair carries it */
  return { pair: String(p.pairAddress || ''), dex: String(p.dexId || ''), url: String(p.url || `https://dexscreener.com/solana/${p.pairAddress}`), quoteSymbol: String(p.quoteToken?.symbol || ''), baseName: String(p.baseToken?.name || ''), baseSymbol: String(p.baseToken?.symbol || ''), priceUsd: n(p.priceUsd), fdvUsd: n(p.fdv), marketCapUsd: n(p.marketCap), volume24hUsd: n(p.volume?.h24), change24h: n(p.priceChange?.h24), liquidityUsd: n(p.liquidity?.usd), txns24h: n(p.txns?.h24?.buys) + n(p.txns?.h24?.sells), createdAt: p.pairCreatedAt ? Math.floor(n(p.pairCreatedAt) / 1000) : 0,
    image: String(pi.info?.imageUrl || ''), links: { website: String((pi.info?.websites || [])[0]?.url || ''), ...Object.fromEntries((pi.info?.socials || []).filter(s => ['twitter', 'telegram', 'discord'].includes(String(s.type))).map(s => [String(s.type) === 'twitter' ? 'x' : String(s.type), String(s.url || '')])) } };
}
/** The chain's word on the mint: decimals, supply, the token program. `chain` is injected (the server passes solanaConnection + spl-token) so this file stays pure. */
export async function chainMintInfo(mint, { chain } = {}) { if (!chain) return null; try { return await chain(mint); } catch { return null; } }
/** Everything the admin form pre-fills from one paste: identity, logo, links, and a first set of numbers. The admin overrides what it likes. */
export async function fetchToken(mint, { fetchImpl = fetch, chain = null } = {}) {
  if (!isMint(mint)) throw new Error('that is not a Solana mint address');
  const [jup, dex, ch] = await Promise.all([jupiterTokenInfo(mint, { fetchImpl }).catch(() => null), dexPairInfo(mint, { fetchImpl }).catch(() => null), chainMintInfo(mint, { chain })]);
  if (!jup && !dex && !ch) throw new Error('nothing known about this mint: not on Jupiter, not on DexScreener, not readable on chain');
  const links = { website: jup?.links?.website || dex?.links?.website || '', x: jup?.links?.x || dex?.links?.x || '', telegram: dex?.links?.telegram || '', discord: dex?.links?.discord || '' };
  return { mint, name: jup?.name || dex?.baseName || '', symbol: jup?.symbol || dex?.baseSymbol || '', decimals: ch?.decimals ?? jup?.decimals ?? null, image: jup?.image || dex?.image || '', description: '', links, supply: ch?.supply ?? jup?.supply ?? 0, tokenProgram: ch?.program || jup?.tokenProgram || '', verified: Boolean(jup?.verified), audit: jup?.audit || null, launchpad: jup?.launchpad || '', tags: jup?.tags || [], sources: { jupiter: Boolean(jup), dexscreener: Boolean(dex), chain: Boolean(ch) }, stats: statsOf(jup, dex), at: now() };
}
/** One set of numbers from the two sources: Jupiter first (holders, organic volume), DexScreener where Jupiter is silent, the pair always from DexScreener. */
export function statsOf(jup, dex) {
  const pick = k => (jup && n(jup[k]) > 0 ? n(jup[k]) : dex ? n(dex[k]) : 0);
  return { priceUsd: pick('priceUsd'), marketCapUsd: pick('marketCapUsd') || pick('fdvUsd'), fdvUsd: pick('fdvUsd'), volume24hUsd: pick('volume24hUsd'), change24h: jup && jup.change24h !== 0 ? jup.change24h : dex ? dex.change24h : 0, liquidityUsd: pick('liquidityUsd'), txns24h: pick('txns24h'), holders: n(jup?.holders), traders24h: n(jup?.traders24h), pair: dex?.pair || '', dex: dex?.dex || '', dexUrl: dex?.url || '', quoteSymbol: dex?.quoteSymbol || '', pairCreatedAt: dex?.createdAt || 0, verified: Boolean(jup?.verified), organicScore: n(jup?.organicScore), source: jup ? 'jupiter' : dex ? 'dexscreener' : '' };
}
/** The refresh: every listing's numbers, one at a time (Jupiter's public tier is 60 a minute). `at` on each row says when. Returns what changed. */
let refreshing = false; let lastRefreshAt = 0;
export async function refreshAll({ fetchImpl = fetch, force = false, log = () => {} } = {}) {
  if (refreshing) return { skipped: 'running' }; const rows = listListings(); if (!rows.length) return { refreshed: 0 }; if (!force && Date.now() - lastRefreshAt < REFRESH_MS - 500) return { skipped: 'fresh' };
  refreshing = true; lastRefreshAt = Date.now(); let refreshed = 0; const errors = [];
  try { for (const r of rows) { try { const [jup, dex] = await Promise.all([jupiterTokenInfo(r.mint, { fetchImpl }).catch(() => null), dexPairInfo(r.mint, { fetchImpl }).catch(() => null)]); if (jup || dex) { setStats(r.mint, statsOf(jup, dex)); refreshed++; } else errors.push(`${r.symbol}: no source answered`); } catch (e) { errors.push(`${r.symbol}: ${String(e?.message || e).slice(0, 80)}`); } if (rows.length > 1) await sleep(250); } }
  finally { refreshing = false; }
  if (errors.length) log(`listings: ${errors.join(' · ')}`); return { refreshed, errors };
}

/* ───────────────────────────── the rows the site reads ───────────────────────────── */
/** A listing as a market row: the shape every card and the coin page already read, with `listed` carrying what is its own. `quoteUsd` prices the display pair. */
export function marketRow(r, { quoteUsd = 1 } = {}) {
  const s = r.stats || {}; const q = PAIRS[r.quoteMint] || PAIRS[DEFAULT_PAIR]; const quoteMint = PAIRS[r.quoteMint] ? r.quoteMint : DEFAULT_PAIR; const price = n(s.priceUsd);
  return { chain: 'solana', engine: 'external', pool: idOf(r.mint), mint: r.mint, config: '', name: r.name, symbol: r.symbol, image: r.image, description: r.description || '', links: r.links || {}, creator: '', quoteMint, quoteTicker: q.ticker, quoteIcon: q.icon, quoteDecimals: q.decimals, quoteUsd: n(quoteUsd) || 1, feeBps: 0, graduateUsd: 0, mode: 'listed', holdersBps: 0, payInQuote: true,
    createdAt: Number(r.addedAt || 0), route: `/t/${r.mint}`, priceUsd: price, marketCapUsd: n(s.marketCapUsd), quoteReserve: 0, migrationThreshold: 0, progress: 1, graduated: true, noGraduation: false, volume24hUsd: n(s.volume24hUsd), fees24hUsd: 0, trades: n(s.txns24h), trades24h: n(s.txns24h), holders: n(s.holders), holdersCapped: false, change24h: n(s.change24h), featured: Boolean(r.featured), curated: false, spark: [],
    liquidityUsd: n(s.liquidityUsd), decimals: Number(r.decimals ?? 6), explorer: { token: `https://solscan.io/token/${r.mint}`, pool: s.pair ? `https://solscan.io/account/${s.pair}` : '', dexscreener: s.dexUrl || `https://dexscreener.com/solana/${r.mint}`, geckoterminal: s.pair ? `https://www.geckoterminal.com/solana/pools/${s.pair}` : '', uniswap: '' },
    listed: { badge: r.badge || 'Listed', color: r.color || 'gold', at: Number(r.addedAt || 0), by: String(r.addedBy || ''), pair: s.pair || '', dex: s.dex || '', dexUrl: s.dexUrl || '', quoteSymbol: s.quoteSymbol || '', fdvUsd: n(s.fdvUsd), liquidityUsd: n(s.liquidityUsd), txns24h: n(s.txns24h), traders24h: n(s.traders24h), verified: Boolean(s.verified), organicScore: n(s.organicScore), supply: n(r.fetched?.supply), tokenProgram: String(r.fetched?.tokenProgram || ''), audit: r.fetched?.audit || null, launchpad: String(r.fetched?.launchpad || ''), statsAt: Number(s.at || 0), source: String(s.source || '') },
    module: { mode: 'listed', intervalMin: 0, pendingRaw: '0', nextRunAt: 0, rounds: 0, lastRecipients: 0, lastWinners: [], burnedRaw: '0', paidHoldersRaw: '0', paidLottoRaw: '0', lastRunAt: 0, emptyRounds: 0, carryLamports: '0', paidRaw: '0', paidHoldersLamports: '0', paidLottoLamports: '0', lastPrizeRaw: '0', lastPrizeLamports: '0' } };
}
export function marketRows({ quoteUsdOf = () => 1, includeHidden = false } = {}) { return listListings().filter(r => includeHidden || !r.hidden).map(r => marketRow(r, { quoteUsd: quoteUsdOf(PAIRS[r.quoteMint] ? r.quoteMint : DEFAULT_PAIR) })); }
/** The launch-shaped object the swap routes read (quote, mint, decimals): a listing trades on Jupiter like a graduated coin. */
export function launchOf(id) { const r = getListing(id); if (!r) return null; const quoteMint = PAIRS[r.quoteMint] ? r.quoteMint : DEFAULT_PAIR; const q = PAIRS[quoteMint]; return { pool: idOf(r.mint), mint: r.mint, symbol: r.symbol, name: r.name, image: r.image, quoteMint, quoteTicker: q.ticker, quoteDecimals: q.decimals, decimals: Number(r.decimals ?? 6), mode: 'listed', feeBps: 0, listed: true, graduated: true }; }
export const isListingId = id => String(id || '').startsWith(ID_PREFIX) || Boolean(getListing(id));
