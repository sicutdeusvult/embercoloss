// ⚖️ Parity, the desk: what every tokenized stock on Solana costs against the share it stands for, where, and at what size.
//
// WHO SAYS WHAT (each number on the desk names its source, and no source is credited with another's figure)
//   Coingecko API             the market: every token's onchain price, each pool it trades in with what the pool holds of each side,
//                             volume and trades by window, candles, the token's score and holders; the real-world-asset map (which
//                             tokens track which stock, by issuer, on which chain) and where those tokens trade off Solana.
//                             A token's pools come from three endpoints laid over one another (see "the pool census" below).
//                             The movers: the megafilter for coins, which orders the tokenized stocks on Solana by how far each
//                             moved over a window, with its market cap and its volume on every venue (see "the movers" below).
//                             A wallet: three of its four wallet endpoints (what the address holds, what it made token by token,
//                             its swaps of the last week), for any address and with nothing connected (see "a wallet" below)
//   Solana                    the token's own share multiplier: the Scaled UI Amount extension of its Token-2022 mint, read from the
//                             mint account (PARITY_RPC_URL, else this server's RPC, else the public endpoint; "off" skips it)
//   Jupiter's stocks directory the universe (the same list Ember registers its pairs from) and the share's price (`stockData.price`)
//   Pyth (optional)           a second price of the share, when PYTH_API_KEY is set (Hermes needs a key since 26 August 2026): the
//                             cross-check, and the first choice while it is fresh
//
// The arithmetic is solana/parity-core.mjs. This file gathers, caches and answers; every part it reads from the outside is injected
// through `_deps`, so tests/parity.test.mjs runs the whole desk on fixtures.
//
//   PARITY_MAX_ASSETS   how many tokens the board carries, the busiest first (100)
//   PARITY_BOARD_SEC    how long a computed board is served (20) · PARITY_PRICE_SEC how long Coingecko's prices are fresh (30)
//   PARITY_REF_SEC      how long the directory's share prices are fresh (20)
//   PARITY_SAMPLE_SEC   how often the server samples the board for the premium history when nobody is looking (120; 0: never)
//   PARITY_POOLS_SEC    how long the pools' compositions are fresh (60) · PARITY_POOLS_PER_TOKEN the deepest pools counted per token (5)
//   PARITY_POOLS_MAX    the most pools the board reads a refresh, the busiest tokens first (200; 0: the deepest pool of each token only)
//   PARITY_CENSUS_STEP  how many tokens' pool lists are read per board (8) · PARITY_CENSUS_HOURS how long a list is kept (6)
//   PARITY_QUOTE_MINTS  more mints a pool may stand against and still count, beside SOL, USDC, USDT, PYUSD, USD1, USDG, USDS and JupUSD
//   PARITY_MOVERS_CATEGORIES  the Coingecko categories the movers are read from, the first one by default (tokenized-stock)
//   PARITY_MOVERS_SEC   how long a page of movers is fresh (120)
//   PARITY_WALLET_SEC   how long a wallet's reading is kept (30) · COINGECKO_WALLET_READS wallets read fresh a minute, server-wide (30)
// With COINGECKO_API_PLAN=demo the defaults shrink to what a free key carries: 30 tokens, prices every 60 s, pools every 120 s,
// 3 pools a token and 30 a refresh, 2 lists a board kept 24 hours, no sampling; and no movers (the megafilter is a paid plan's endpoint).
//   PARITY_STOCKS_URL   the directory (https://datapi.jup.ag/v2/assets/stocks/24h) · PARITY_PAGES how many pages of 50 are read (2)
//   PARITY_HOLIDAYS / PARITY_EARLY_CLOSES   comma lists of YYYY-MM-DD that replace the built-in NYSE calendar
import fs from 'node:fs';
import path from 'node:path';
import * as CG from './coingecko.mjs';
import * as C from './parity-core.mjs';

const TOKEN_2022 = 'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb'; const TOKEN_CLASSIC = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA';
export const USDC = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v'; export const WSOL = 'So11111111111111111111111111111111111111112'; export const USDT = 'Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB';
/** What a guarded buy may be paid with: the three tokens whose decimals are a fact and whose dollar value Coingecko prices every few seconds. */
export const PAY_TOKENS = Object.freeze({ USDC: { mint: USDC, decimals: 6, symbol: 'USDC' }, SOL: { mint: WSOL, decimals: 9, symbol: 'SOL' }, USDT: { mint: USDT, decimals: 6, symbol: 'USDT' } });
/**
 * What may stand against a tokenized stock in a pool for that pool to count: SOL and the dollar tokens a buyer pays with or Jupiter
 * routes a dollar through. A pool against anything else (another stock token, a memecoin) is listed on the token's page and counted
 * nowhere: its "depth" is worth whatever the other token's price says, nobody arbitrages its price, and anyone can open one.
 * PARITY_QUOTE_MINTS adds mints (comma-separated). The addresses are the issuers' own mainnet mints.
 */
export const QUOTE_TOKENS = Object.freeze({ [USDC]: 'USDC', [USDT]: 'USDT', [WSOL]: 'SOL', '2b1kV6DkPAnxd5ixfnxCpjxmKwqjjaYmCZfHsFu24GXo': 'PYUSD', USD1ttGY1N17NEEHLmELoaybftRBUSErhqYiQzvEmuB: 'USD1', '2u1tszSeqZ3qBWF3uNGPFc8TzMk2tdiwknnRMWGWjGWH': 'USDG', USDSwr9ApdHk5bvJKMjzff41FfuX8bSxdKcR81vTwcA: 'USDS', JuprjznTrTSp2UFa3ZBUFgwdAmtZCq4MQCwysN55USD: 'JupUSD' });
const PUBLIC_RPC = 'https://api.mainnet-beta.solana.com';
export const SOURCES = Object.freeze({ directory: 'Jupiter stocks directory', pyth: 'Pyth', chain: 'Solana (mint account)' });
export const ATTRIBUTION = Object.freeze({ text: 'Powered by Coingecko API', url: 'https://www.coingecko.com/en/api/?utm_source=ember&utm_medium=referral', covers: 'onchain prices, pools, liquidity, volume, trades, candles and the real-world-asset map' });
/** What stands beside the data. A server pointed at anything but Coingecko's own hosts (COINGECKO_API_BASE: the test upstream of scripts/parity-smoke.mjs) does not
 *  put Coingecko's name on what it shows: it says the figures are test fixtures, and which host they came from. */
export function attribution() { let host = ''; try { host = new URL(CG.cgConfig(_deps.env()).base).host; } catch {} return /(^|\.)coingecko\.com$/i.test(host) ? ATTRIBUTION : { text: 'Test fixtures, not market data', url: '', covers: 'hand-written test data in the shapes of the Coingecko API', fixture: true, host }; }

export const _deps = {
  now: () => Date.now(),
  env: () => process.env,
  /** GET a JSON document from somewhere that is not Coingecko (the directory, Hermes). */
  fetchJson: async (url, { headers = {}, timeoutMs = 7000 } = {}) => { let r; try { r = await fetch(url, { headers: { accept: 'application/json', ...headers }, signal: AbortSignal.timeout(timeoutMs) }); } catch (e) { throw new Error(`${safeHost(url)} did not answer (${e?.name === 'TimeoutError' ? 'timeout' : String(e?.cause?.code || e?.message || e).slice(0, 60)})`); } if (!r.ok) throw new Error(`${safeHost(url)} answered ${r.status}`); return r.json(); },
  /** Mint accounts from Solana: [{ owner (base58), data (Buffer) } | null], in the order asked. */
  accounts: async (mints, rpcUrl) => {
    const { Connection, PublicKey } = await import('@solana/web3.js'); let conn = null;
    if (!rpcUrl) { try { conn = (await import('./dbc.mjs')).solanaConnection(); } catch { conn = null; } }
    conn ||= new Connection(rpcUrl || PUBLIC_RPC, 'confirmed'); const out = [];
    for (let i = 0; i < mints.length; i += 100) { const infos = await conn.getMultipleAccountsInfo(mints.slice(i, i + 100).map(m => new PublicKey(m))); for (const a of infos) out.push(a ? { owner: a.owner.toBase58(), data: Buffer.from(a.data) } : null); }
    return out;
  },
  /** Jupiter, through the engine's own builders (solana/dbc.mjs), with the cut Ember takes on an agent's swap (AGENT_SWAP_FEE_BPS) so the
   *  fill the guard measures is the fill the wallet gets. Amounts are raw (smallest units), in and out. */
  quote: async ({ inputMint, outputMint, amountInRaw, slippageBps }) => { const [D, AT] = await Promise.all([import('./dbc.mjs'), import('./agent-tokens.mjs')]); const fee = await AT.swapFeeFor(inputMint, outputMint).catch(() => null); const q = await D.jupiterQuote({ inputMint, outputMint, amountIn: amountInRaw, slippageBps, platformFeeBps: fee?.bps || 0 }); return { amountOutRaw: String(q.amountOut), minimumAmountOutRaw: String(q.minimumAmountOut), priceImpactPct: Number(q.priceImpactPct) || 0, route: q.route || [], platformFeeBps: fee?.bps || 0 }; },
  swap: async ({ owner, inputMint, outputMint, amountInRaw, slippageBps }) => { const [D, AT] = await Promise.all([import('./dbc.mjs'), import('./agent-tokens.mjs')]); const fee = await AT.swapFeeFor(inputMint, outputMint).catch(() => null); const r = await D.prepareEntrySwap({ owner, inputMint, outputMint, amountIn: amountInRaw, slippageBps, platformFeeBps: fee?.bps || 0, feeAccount: fee?.account || '' }); return { transaction: r.transaction, amountOutRaw: String(r.outAmount), minimumAmountOutRaw: String(r.minimumAmountOut), priceImpactPct: Number(r.priceImpactPct) || 0, route: r.route || [], slippageBps: Number(r.slippageBps) || slippageBps, platformFeeBps: fee?.bps || 0 }; },
  dataDir: () => path.resolve(process.env.DATA_DIR || '.data', 'parity'),
};
const safeHost = u => { try { return new URL(u).host; } catch { return 'the source'; } };
const fin = v => typeof v === 'number' && Number.isFinite(v); const pos = v => fin(v) && v > 0;
const nowS = () => Math.floor(_deps.now() / 1000);
const r2 = v => (fin(v) ? Math.round(v * 100) / 100 : null);
const unix = v => { if (v === null || v === undefined || v === '') return null; if (typeof v === 'number') return v > 1e12 ? Math.floor(v / 1000) : Math.floor(v); const t = Date.parse(String(v)); return Number.isFinite(t) ? Math.floor(t / 1000) : null; };
const isMint = s => /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(String(s || ''));
export const fail = (message, statusCode = 400, code = '') => Object.assign(new Error(message), { statusCode, code });

export function parityConfig(env = _deps.env()) {
  const n = (k, d, lo, hi) => { const v = Number(env[k]); return Number.isFinite(v) && String(env[k] ?? '').trim() !== '' ? Math.max(lo, Math.min(hi, v)) : d; };
  const list = (k, d) => { const s = String(env[k] || '').trim(); return s ? s.split(',').map(x => x.trim()).filter(x => /^\d{4}-\d{2}-\d{2}$/.test(x)) : d; };
  const rpcRaw = String(env.PARITY_RPC_URL || '').trim(); const ownRpc = Boolean(String(env.SOLANA_RPC_URL || env.SOLANA_RPC_URLS || '').trim());
  /* a free Demo key is 10,000 calls a month and about 30 a minute: the defaults below keep a desk on one alive (fewer tokens, slower refreshes, a small census, no sampling while nobody looks). Each is still a setting */
  const demo = CG.cgConfig(env).plan === 'demo';
  return {
    stocksUrl: String(env.PARITY_STOCKS_URL || 'https://datapi.jup.ag/v2/assets/stocks/24h').trim(), pages: n('PARITY_PAGES', 2, 1, 10), maxAssets: n('PARITY_MAX_ASSETS', demo ? 30 : 100, 5, 400),
    boardMs: n('PARITY_BOARD_SEC', 20, 5, 600) * 1000, priceMs: n('PARITY_PRICE_SEC', demo ? 60 : 30, 10, 600) * 1000, refMs: n('PARITY_REF_SEC', 20, 5, 600) * 1000, sampleSec: n('PARITY_SAMPLE_SEC', demo ? 0 : 120, 0, 3600),
    quotes: new Set([...Object.keys(QUOTE_TOKENS), ...String(env.PARITY_QUOTE_MINTS || '').split(',').map(x => x.trim()).filter(isMint)]),
    poolsMs: n('PARITY_POOLS_SEC', demo ? 120 : 60, 15, 900) * 1000, poolsPerToken: Math.round(n('PARITY_POOLS_PER_TOKEN', demo ? 3 : 5, 1, 20)), poolsMax: Math.round(n('PARITY_POOLS_MAX', demo ? 30 : 200, 0, 1000)), censusStep: Math.round(n('PARITY_CENSUS_STEP', demo ? 2 : 8, 0, 50)), censusMs: n('PARITY_CENSUS_HOURS', demo ? 24 : 6, 0.25, 168) * 3_600_000, demo,
    moversCategories: (() => { const l = [...new Set(String(env.PARITY_MOVERS_CATEGORIES || '').split(',').map(x => x.trim().toLowerCase()).filter(x => /^[a-z0-9][a-z0-9._-]{0,79}$/.test(x)))].slice(0, 6); return l.length ? l : ['tokenized-stock']; })(), moversMs: n('PARITY_MOVERS_SEC', 120, 30, 3600) * 1000, walletMs: n('PARITY_WALLET_SEC', 30, 10, 600) * 1000,
    /* '' = this server's own RPC (dbc.mjs), a URL = that endpoint, null = do not read the chain */
    rpc: /^off$/i.test(rpcRaw) ? null : rpcRaw || (ownRpc ? '' : PUBLIC_RPC), rpcLabel: /^off$/i.test(rpcRaw) ? 'off' : rpcRaw ? 'PARITY_RPC_URL' : ownRpc ? 'this server\'s RPC' : 'the public Solana endpoint',
    pythKey: String(env.PYTH_API_KEY || '').trim(), pythUrl: String(env.PYTH_HERMES_URL || 'https://hermes.pyth.network').trim().replace(/\/+$/, ''),
    calendar: { closed: list('PARITY_HOLIDAYS', C.NYSE_CLOSED), early: list('PARITY_EARLY_CLOSES', C.NYSE_EARLY) },
  };
}

// ---------------------------------------------------------------- the directory: the universe and the share's price
const ISSUERS = { xstocks: 'xStocks', ondo: 'Ondo', backpack: 'Backpack', prestocks: 'PreStocks', tessera: 'Tessera', shift: 'Shift', sunrise: 'Sunrise', dinari: 'Dinari', remora: 'Remora' };
/** One row of Jupiter's stocks directory as the desk keeps it. A row without a mint, a symbol or a share price is not a row. Pure. */
export function directoryAsset(a) {
  const mint = String(a?.id || ''); const sd = a?.stockData || null; const sc = a?.scaledUiConfig || null; if (!isMint(mint) || !a?.symbol) return null;
  const issuerId = String(sd?.id || '').toLowerCase(); const vol = a?.stats24h ? Number(a.stats24h.buyVolume || 0) + Number(a.stats24h.sellVolume || 0) : null;
  return {
    mint, symbol: String(a.symbol), name: String(a.name || a.symbol), icon: String(a.icon || ''), decimals: fin(Number(a.decimals)) ? Number(a.decimals) : null, token2022: String(a.tokenProgram || '') === TOKEN_2022,
    issuerId, issuer: ISSUERS[issuerId] || (issuerId ? issuerId[0].toUpperCase() + issuerId.slice(1) : ''), underlying: String(sd?.underlyingSymbol || '').toUpperCase(), underlyingName: String(sd?.underlyingName || ''), tradingHours: String(sd?.issuerTradingHours || ''),
    ref: pos(Number(sd?.price)) ? { usd: Number(sd.price), at: unix(sd.updatedAt) } : null,
    /* Jupiter's own two prices of the token: per share (usdPrice) and raw (usdPricePrescaled). They are the second opinion that tells which of the two Coingecko reports */
    jup: { shareUsd: pos(Number(a.usdPrice)) ? Number(a.usdPrice) : null, rawUsd: pos(Number(sc?.usdPricePrescaled)) ? Number(sc.usdPricePrescaled) : pos(Number(a.usdPrice)) && !sc ? Number(a.usdPrice) : null },
    scaled: sc && pos(Number(sc.multiplier)) ? { multiplier: Number(sc.multiplier), newMultiplier: pos(Number(sc.newMultiplier)) ? Number(sc.newMultiplier) : null, newMultiplierEffectiveAt: unix(sc.newMultiplierEffectiveAt) } : null,
    liquidityUsd: fin(Number(a.liquidity)) ? Number(a.liquidity) : null, volume24hUsd: fin(vol) ? vol : null, holders: fin(Number(a.holderCount)) ? Number(a.holderCount) : null, verified: Boolean(a.isVerified), tags: Array.isArray(a.tags) ? a.tags.map(String) : [],
    controls: { mintAuthority: Boolean(a.mintAuthority), freezeAuthority: Boolean(a.freezeAuthority), permanentControl: Boolean(a.audit?.permanentControlEnabled) },
  };
}
const dir = { at: 0, assets: null, error: '', errorAt: 0, inflight: null, fromDisk: false };
const dirFile = () => path.join(_deps.dataDir(), 'directory.json');
/** The directory, the busiest token first. Served from memory while fresh; a failed read keeps the last good one (and says so). */
export async function directory({ force = false } = {}) {
  const cfg = parityConfig(); const now = _deps.now(); if (!force && dir.assets && now - dir.at < cfg.refMs) return { assets: dir.assets, at: Math.floor(dir.at / 1000), stale: false, error: '' };
  if (dir.inflight) return dir.inflight;
  dir.inflight = (async () => {
    try {
      const seen = new Map(); let offset = 0, total = Infinity;
      for (let p = 0; p < cfg.pages && offset < total && seen.size < cfg.maxAssets; p++) {
        const u = new URL(cfg.stocksUrl); u.searchParams.set('sortBy', 'volume'); u.searchParams.set('sortDir', 'desc'); u.searchParams.set('offset', String(offset)); u.searchParams.set('includeOndoStatus', 'true');
        const body = await _deps.fetchJson(u.toString(), { headers: { 'user-agent': 'Mozilla/5.0 (ember-parity)' }, timeoutMs: 8000 }); const list = Array.isArray(body?.assets) ? body.assets : []; if (!list.length) break;
        for (const a of list) { const row = directoryAsset(a); if (row && !seen.has(row.mint)) seen.set(row.mint, row); }
        total = Number(body?.total || total); const next = Number(body?.next); offset = Number.isFinite(next) && next > offset ? next : offset + list.length;
      }
      if (!seen.size) throw new Error('the stocks directory answered with no token');
      dir.assets = [...seen.values()]; dir.at = _deps.now(); dir.error = ''; dir.fromDisk = false;
      try { fs.mkdirSync(_deps.dataDir(), { recursive: true }); const tmp = `${dirFile()}.tmp`; fs.writeFileSync(tmp, JSON.stringify({ at: dir.at, assets: dir.assets })); fs.renameSync(tmp, dirFile()); } catch { /* the copy on disk is a convenience for the next start, nothing more */ }
      return { assets: dir.assets, at: Math.floor(dir.at / 1000), stale: false, error: '' };
    } catch (e) {
      dir.error = String(e?.message || e).slice(0, 160); dir.errorAt = _deps.now();
      if (!dir.assets) { try { const d = JSON.parse(fs.readFileSync(dirFile(), 'utf8')); if (Array.isArray(d?.assets) && d.assets.length) { dir.assets = d.assets; dir.at = Number(d.at) || 0; dir.fromDisk = true; } } catch { /* no copy yet */ } }
      if (dir.assets) return { assets: dir.assets, at: Math.floor(dir.at / 1000), stale: true, error: dir.error };
      throw fail(`The stocks directory cannot be read (${dir.error}): the desk has no list of tokens yet.`, 503, 'NO_DIRECTORY');
    } finally { dir.inflight = null; }
  })();
  return dir.inflight;
}

// ---------------------------------------------------------------- the multiplier, from the mint account
/**
 * The Scaled UI Amount configuration inside a mint account, or `{ none: true }` when the mint carries none (a classic SPL mint, or a
 * Token-2022 mint without the extension), or null when the account is not a mint. Token-2022 lays a mint out as the 82 bytes of the
 * classic mint, padding to 165, one byte of account type (1 is a mint), then the extensions as type (u16), length (u16), value; type
 * 25 is ScaledUiAmountConfig: authority (32 bytes), multiplier (f64), the time the new multiplier takes effect (i64), the new
 * multiplier (f64). tests/parity-core.test.mjs builds such an account with @solana/spl-token's own layout and reads it back. Pure.
 */
export function decodeScaledUi(data, owner) {
  if (!data || !owner) return null; if (owner === TOKEN_CLASSIC) return data.length === 82 ? { none: true } : null; if (owner !== TOKEN_2022) return null;
  const b = Buffer.from(data); if (b.length === 82) return { none: true }; if (b.length < 166 || b[165] !== 1) return null;
  for (let o = 166; o + 4 <= b.length;) { const type = b.readUInt16LE(o), len = b.readUInt16LE(o + 2); if (type === 0) break; if (o + 4 + len > b.length) break;
    if (type === 25 && len >= 56) { const v = b.subarray(o + 4, o + 4 + len); const m = v.readDoubleLE(32), at = Number(v.readBigInt64LE(40)), m2 = v.readDoubleLE(48); return pos(m) ? { multiplier: m, newMultiplier: pos(m2) ? m2 : null, newMultiplierEffectiveAt: at > 0 ? at : null } : { none: true }; }
    o += 4 + len; }
  return { none: true };
}
const mult = new Map(); const MULT_MS = 600_000; const multState = { error: '', errorAt: 0, okAt: 0 };
/** Each mint's configuration as the chain has it, cached ten minutes (a multiplier changes on an ex-dividend date, announced ahead). */
export async function chainMultipliers(mints) {
  const cfg = parityConfig(); const out = new Map(); if (cfg.rpc === null) return out; const now = _deps.now(); const need = [];
  for (const m of mints) { const hit = mult.get(m); if (hit && now - hit.at < MULT_MS) out.set(m, hit.cfg); else need.push(m); }
  if (!need.length) return out;
  try { const infos = await _deps.accounts(need, cfg.rpc); need.forEach((m, i) => { const c = infos?.[i] ? decodeScaledUi(infos[i].data, infos[i].owner) : null; if (c) { mult.set(m, { at: now, cfg: c }); out.set(m, c); } }); multState.okAt = now; multState.error = ''; }
  catch (e) { multState.error = String(e?.message || e).replace(/https?:\/\/\S+/g, '(rpc)').slice(0, 120); multState.errorAt = now; for (const m of need) { const hit = mult.get(m); if (hit && now - hit.at < 6 * MULT_MS) out.set(m, hit.cfg); } }
  return out;
}
/** The multiplier the desk uses for an asset: the chain's when it was read, else the directory's, else "one, as the directory lists none". Pure. */
export function multiplierFor(asset, chainCfg, atS) {
  if (chainCfg) { const m = C.multiplierAt(chainCfg, atS); const d = asset?.scaled ? C.multiplierAt(asset.scaled, atS) : null; return { ...m, source: SOURCES.chain, mismatchBps: d && pos(d.value) && pos(m.value) ? Math.round((d.value / m.value - 1) * 1e6) / 100 : 0 }; }
  if (asset?.scaled) return { ...C.multiplierAt(asset.scaled, atS), source: SOURCES.directory, mismatchBps: 0 };
  if (asset?.fromDirectory) return { ...C.multiplierAt({ none: true }, atS), source: SOURCES.directory, mismatchBps: 0 };
  return { value: 1, known: false, pending: null, source: '', mismatchBps: 0 };
}

// ---------------------------------------------------------------- Pyth, when there is a key: the cross-check
const pyth = { ids: null, idsAt: 0, error: '', okAt: 0 }; const pythPx = new Map();
async function pythIds(cfg) {
  const now = _deps.now(); if (pyth.ids && now - pyth.idsAt < 86_400_000) return pyth.ids;
  const list = await _deps.fetchJson(`${cfg.pythUrl}/v2/price_feeds?asset_type=equity`, { headers: { authorization: `Bearer ${cfg.pythKey}` }, timeoutMs: 9000 }); const ids = new Map();
  for (const f of Array.isArray(list) ? list : []) { const m = /^Equity\.US\.([A-Z0-9.]+)\/USD$/.exec(String(f?.attributes?.symbol || '')); if (m && f.id) ids.set(m[1], String(f.id).replace(/^0x/, '')); }
  pyth.ids = ids; pyth.idsAt = now; return ids;
}
/** The share's price by Pyth for each symbol it carries: { usd, confUsd, at }. Never throws: a failure is a note in the status. */
export async function pythPrices(symbols) {
  const cfg = parityConfig(); const out = new Map(); if (!cfg.pythKey) return out; const now = _deps.now();
  try {
    const ids = await pythIds(cfg); const want = [...new Set(symbols)].filter(s => ids.has(s)); const need = want.filter(s => { const h = pythPx.get(s); return !h || now - h.gotAt > 15_000; });
    for (let i = 0; i < need.length; i += 40) {
      const chunk = need.slice(i, i + 40); const byId = new Map(chunk.map(s => [ids.get(s), s]));
      const r = await _deps.fetchJson(`${cfg.pythUrl}/v2/updates/price/latest?${chunk.map(s => `ids%5B%5D=${ids.get(s)}`).join('&')}&parsed=true&ignore_invalid_price_ids=true`, { headers: { authorization: `Bearer ${cfg.pythKey}` }, timeoutMs: 6000 });
      for (const p of r?.parsed || []) { const sym = byId.get(String(p.id).replace(/^0x/, '')); const e = Number(p.price?.expo); const px = Number(p.price?.price) * 10 ** e; if (sym && pos(px)) pythPx.set(sym, { usd: px, confUsd: Number(p.price?.conf) * 10 ** e, at: Number(p.price?.publish_time) || null, gotAt: now }); }
    }
    for (const s of want) { const h = pythPx.get(s); if (h) out.set(s, { usd: h.usd, confUsd: h.confUsd, at: h.at }); } pyth.okAt = now; pyth.error = '';
  } catch (e) { pyth.error = String(e?.message || e).slice(0, 120); }
  return out;
}

// ---------------------------------------------------------------- Coingecko's real-world-asset map
const rwa = { at: 0, bySymbol: null, error: '' };
/** Every tokenized stock, ETF and commodity Coingecko tracks, by the symbol of what it stands for. Half an hour fresh, a day stale. */
export async function rwaIndex() {
  const now = _deps.now(); if (rwa.bySymbol && now - rwa.at < 1_800_000) return rwa.bySymbol; const bySymbol = new Map(); let got = 0;
  for (const type of ['stock', 'etf', 'commodity']) { try { const r = await CG.rwaMarkets({ assetType: type, ttlMs: 1_800_000 }); for (const row of r.rows) { if (row.symbol && !bySymbol.has(row.symbol)) bySymbol.set(row.symbol, row); } got++; } catch (e) { rwa.error = String(e?.message || e).slice(0, 140); } }
  if (got) { rwa.bySymbol = bySymbol; rwa.at = now; if (got === 3) rwa.error = ''; }
  return rwa.bySymbol || bySymbol;
}

// ---------------------------------------------------------------- the pool census: every pool of a token, not only its deepest
// Coingecko describes a token's pools in three places, and each sends a different part (solana/coingecko.mjs lists which):
//   the board's own read (tokens/multi) carries ONE pool per token, the most liquid, with what it holds and when it last traded;
//   a token's page of pools lists them all, with prices, reserves and trade counts, and nothing of what each holds;
//   pools by address carry what each holds and its fee, fifty to a request, whichever token they belong to.
// So the desk keeps a census: for each token the addresses of its deepest pools, read from its page of pools, a few tokens per board
// (the busiest first) and again every few hours. Each refresh then reads every counted pool by address, one request per fifty, and lays
// the deepest pool's own row over it (that row alone carries the time of the last trade). Until a token is counted its row stands on its
// deepest pool and says so (`liquidity.complete: false`, the flag depth-partial): a floor for the depth, never a guess.
const census = new Map(); const censusState = { error: '', errorAt: 0, okAt: 0 }; const tops = new Map(); const CENSUS_RETRY_MS = 600_000;
/** `a` with every field `b` really has: a null, a missing key or an empty string in `b` never wipes what `a` knew, and the windows inside are laid over the same way. Pure. */
export function over(a, b) {
  if (!b) return a; if (!a) return b; const out = { ...a };
  for (const [k, v] of Object.entries(b)) { if (v === null || v === undefined || v === '') continue; out[k] = typeof v === 'object' && !Array.isArray(v) && out[k] && typeof out[k] === 'object' ? over(out[k], v) : v; }
  return out;
}
/** One pool read twice: the later reading over the earlier, and its trade recency read again from the counts that came out. Pure. */
const layPool = (a, b) => { const m = over(a, b); return m && m.tx ? { ...m, ...CG.recencyOf(m.tx) } : m; };
/** A pool row marked `unpaid` when what stands against the token is not a token the desk counts as money (QUOTE_TOKENS). */
const marked = (p, cfg) => (p && !cfg.quotes.has(p.otherMint) ? { ...p, unpaid: true } : p);
/** Keep a token's deepest pools from its page of pools: those with a price, at least $1,000 in them and a paying token on the other side, the deepest first. */
function noteCensus(mint, rows, cfg = parityConfig()) {
  const keep = [...(rows || [])].filter(p => p?.address && pos(p.priceUsd) && (p.reserveUsd || 0) >= 1000 && cfg.quotes.has(p.otherMint)).sort((a, b) => (b.reserveUsd || 0) - (a.reserveUsd || 0)).slice(0, cfg.poolsPerToken).map(p => p.address);
  const now = _deps.now(); census.set(mint, { at: now, triedAt: now, addresses: keep, total: (rows || []).length }); censusState.okAt = now;
}
/** Is this token's list due? Never read, older than PARITY_CENSUS_HOURS, or failed more than ten minutes ago. */
const censusDue = (mint, now, cfg) => { const e = census.get(mint); return !e || (now - e.triedAt > CENSUS_RETRY_MS && (!e.at || now - e.at > cfg.censusMs)); };
/** Read the pool lists of these tokens, one request each. Never throws: a list that cannot be read keeps the last one (or none) and is tried again ten minutes later. Answers how many were read. */
async function countPools(mints) {
  const cfg = parityConfig(); let read = 0;
  await Promise.all(mints.map(async mint => {
    try { const r = await CG.tokenPools(mint, { ttlMs: 60_000 }); noteCensus(mint, r.pools, cfg); read++; }
    catch (e) { const old = census.get(mint); const now = _deps.now(); census.set(mint, { at: old?.at || 0, triedAt: now, addresses: old?.addresses || [], total: old?.total || 0 }); censusState.error = CG.scrub(e?.message || e).slice(0, 140); censusState.errorAt = now; }
  }));
  return read;
}

// ---------------------------------------------------------------- the board
const boardState = { at: 0, value: null, inflight: null }; let basisState = { basis: 'raw', measured: false, evidence: 0, medianZ: null, note: 'not measured yet' };
/** The references for an asset, the first choice first. Pyth's US equity feed publishes in the regular session: there it leads while it is
 *  fresh and the directory is the cross-check. Outside it the directory leads (it keeps moving after the close), and Pyth's last print is
 *  only the fallback when the directory has no price at all. Pure. */
export function refsFor(asset, pythMap, atS, session) {
  const out = []; const p = asset.underlying ? pythMap.get(asset.underlying) : null; const d = asset.ref ? { source: SOURCES.directory, usd: asset.ref.usd, at: asset.ref.at } : null;
  const pythLive = Boolean(p && session?.regular && fin(p.at) && atS - p.at <= C.REF_MAX_AGE_S.regular);
  if (pythLive) out.push({ source: SOURCES.pyth, usd: p.usd, at: p.at, confUsd: p.confUsd }); if (d) out.push(d); if (p && !pythLive && !d) out.push({ source: SOURCES.pyth, usd: p.usd, at: p.at, confUsd: p.confUsd });
  return out;
}
/**
 * The board: one row per token, the busiest first. Throws CgError when Coingecko cannot be asked at all (no key, no answer and no
 * earlier answer to fall back on) and a 503 when the directory has never been read.
 *   need   tokens the caller is about to judge (the Discount Window's basket before a round): the ones the census has not counted
 *          yet are counted first, at most 25 of them, and the board is built again on their pools.
 */
export async function board({ force = false, need = null } = {}) {
  const cfg = parityConfig();
  if (need && cfg.poolsMax > 0 && CG.cgConfigured()) {
    const first = [...new Set([...need].map(String))].filter(m => isMint(m) && censusDue(m, _deps.now(), cfg) && !census.get(m)?.at && (!tops.has(m) || tops.get(m).length)).slice(0, 25);
    if (first.length && await countPools(first)) { if (boardState.inflight) await boardState.inflight.catch(() => null); force = true; }
  }
  const now = _deps.now(); if (!force && boardState.value && now - boardState.at < cfg.boardMs) return boardState.value; if (boardState.inflight) return boardState.inflight;
  boardState.inflight = (async () => {
    try {
      if (!CG.cgConfigured()) throw new CG.CgError('COINGECKO_API_KEY is not set on this server', { status: 503, code: 'NO_KEY' });
      const d = await directory(); const assets = d.assets.slice(0, cfg.maxAssets).map(a => ({ ...a, fromDirectory: true })); const mints = assets.map(a => a.mint);
      const [tok, chain, pythMap, rwaMap] = await Promise.all([CG.tokensMulti(mints, { ttlMs: cfg.priceMs }), chainMultipliers(mints).catch(() => new Map()), pythPrices(assets.map(a => a.underlying).filter(Boolean)), rwaIndex().catch(() => new Map())]);
      // the census moves on by a few tokens a board, the busiest first; the first board of a fresh server shows the others on their deepest pool.
      // Only a token Coingecko has a pool for is asked for its list: one it does not know has none to read, and would be asked again for ever
      const due = cfg.poolsMax > 0 && cfg.censusStep > 0 ? mints.filter(m => tok.tokens.get(m)?.pools?.length && censusDue(m, now, cfg)).slice(0, cfg.censusStep) : [];
      if (due.length) await countPools(due);
      // every counted pool, by address: what each holds and its fee. PARITY_POOLS_MAX bounds the read, and the directory's order (the busiest first) decides who is in
      const want = []; const asked = new Set(); if (cfg.poolsMax > 0) for (const m of mints) { const e = census.get(m); if (!e?.at || want.length + e.addresses.length > cfg.poolsMax) continue; want.push(...e.addresses); asked.add(m); }
      const PR = want.length ? await CG.poolsByAddress(want, { ttlMs: cfg.poolsMs }) : { pools: new Map(), dexNames: new Map(), stale: false, errors: [], requests: 0 };
      const tokenOf = mint => {
        const t = tok.tokens.get(mint); tops.set(mint, t?.pools || []); if (!t) return null; if (t.coingeckoId) coinIds.set(mint, t.coingeckoId); const lead = t.pools || []; const e = census.get(mint); const by = new Map();
        if (asked.has(mint)) for (const address of e.addresses) { const res = PR.pools.get(address); if (!res) continue; const row = CG.poolRow(res, mint); row.dexName = PR.dexNames.get(row.dex) || row.dex; by.set(address, row); }
        for (const p of lead) by.set(p.address, layPool(by.get(p.address), p)); const leads = new Set(lead.map(p => p.address));
        const pools = [...by.values()].map(p => marked(p, cfg)).sort((a, b) => (leads.has(b.address) - leads.has(a.address)) || (b.reserveUsd || 0) - (a.reserveUsd || 0));
        return { ...t, pools, lead: lead[0]?.address || '', complete: asked.has(mint) && e.addresses.every(a => by.has(a)), stale: Boolean(t.stale || (PR.stale && pools.length > lead.length)) };
      };
      const tokens = new Map(mints.map(m => [m, tokenOf(m)]));
      const atS = nowS(); const session = C.nySession(atS, cfg.calendar);
      const mults = new Map(assets.map(a => [a.mint, multiplierFor(a, chain.get(a.mint), atS)]));
      const basis = C.calibrateBasis(assets.map(a => ({ cg: tokens.get(a.mint)?.priceUsd, raw: a.jup.rawUsd, multiplier: mults.get(a.mint).value }))); basisState = basis;
      const rows = assets.map(a => { const r = rwaMap.get(a.underlying); return C.buildRow({ token: tokens.get(a.mint), asset: { ...a, kind: r?.assetType || 'stock', rwaId: r?.id || '' }, multiplier: mults.get(a.mint), refs: refsFor(a, pythMap, atS, session), basis: basis.basis, session, nowS: atS }); });
      rows.sort((x, y) => (y.volume24hUsd || 0) - (x.volume24hUsd || 0));
      const priced = rows.filter(r => fin(r.premiumBps)); const sorted = priced.map(r => r.premiumBps).sort((x, y) => x - y); const median = sorted.length ? sorted[Math.floor(sorted.length / 2)] : null;
      const value = { live: true, at: atS, session, basis, rows,
        summary: { tokens: rows.length, priced: priced.length, medianPremiumBps: median, discounts: priced.filter(r => r.premiumBps < 0).length, premiums: priced.filter(r => r.premiumBps > 0).length, ok: rows.filter(r => r.level === 'ok').length, caution: rows.filter(r => r.level === 'caution').length, avoid: rows.filter(r => r.level === 'avoid').length, liquidityUsd: Math.round(rows.reduce((s, r) => s + (r.liquidity.buySideUsd || 0) + (r.liquidity.sellSideUsd || 0), 0)), volume24hUsd: Math.round(rows.reduce((s, r) => s + (r.volume24hUsd || 0), 0)), counted: [...tokens.values()].filter(t => t && t.complete).length },
        sources: { coingecko: { at: tok.at, stale: Boolean(tok.stale || PR.stale), errors: [...tok.errors, ...PR.errors] }, pools: { counted: asked.size, of: mints.length, read: want.length, requests: PR.requests, error: PR.errors[0] || (censusState.errorAt && now - censusState.errorAt < 900_000 ? censusState.error : '') }, directory: { at: d.at, stale: d.stale, error: d.error }, multipliers: { from: cfg.rpc === null ? SOURCES.directory : multState.okAt ? SOURCES.chain : SOURCES.directory, rpc: cfg.rpcLabel, error: multState.error }, pyth: { on: Boolean(cfg.pythKey), prices: pythMap.size, error: pyth.error } },
        attribution: attribution() };
      boardState.value = value; boardState.at = _deps.now(); recordSamples(rows, atS); return value;
    } finally { boardState.inflight = null; }
  })();
  return boardState.inflight;
}
/**
 * The pictures of the tokens on the desk, as the stocks directory and Coingecko name them (https, a real host name). The server's
 * logo route serves an address only when it knows it, and these were not among the ones it knew: without this a token whose picture
 * is not also a pair's or a basket stock's showed its initials.
 */
export function logoUrls() {
  const ok = u => /^https:\/\/[a-z0-9-]+(\.[a-z0-9-]+)+\//i.test(String(u || '')) && !/^https:\/\/(\d{1,3}\.){3}\d{1,3}[:/]/.test(String(u || ''));
  try { return [...new Set([...(dir.assets || []).map(a => a.icon), ...(boardState.value?.rows || []).map(r => r.icon), ...moverLogos].filter(ok))]; } catch { return []; }
}
/** A token on the board by mint, by its own symbol (NVDAx) or by the share's (NVDA: the deepest token that tracks it). */
export function findRow(rows, q) {
  const s = String(q || '').trim(); if (!s) return null; const exact = rows.find(r => r.mint === s); if (exact) return exact; const up = s.toUpperCase().replace(/^\$/, '');
  return rows.find(r => r.symbol.toUpperCase() === up) || [...rows].filter(r => r.underlying === up).sort((a, b) => (b.liquidity.buySideUsd || 0) - (a.liquidity.buySideUsd || 0))[0] || null;
}

// ---------------------------------------------------------------- the premium's history: what the desk itself saw
const hist = { byMint: new Map(), loaded: false, savedAt: 0 }; const HIST_MAX = 1440; const HIST_GAP_S = 55;
const histFile = () => path.join(_deps.dataDir(), 'history.json');
function loadHist() { if (hist.loaded) return; hist.loaded = true; try { const d = JSON.parse(fs.readFileSync(histFile(), 'utf8')); for (const [m, pts] of Object.entries(d?.byMint || {})) if (Array.isArray(pts)) hist.byMint.set(m, pts.filter(p => Array.isArray(p) && fin(p[0]) && fin(p[1])).slice(-HIST_MAX)); } catch { /* nothing kept yet */ } }
function recordSamples(rows, atS) {
  loadHist();
  for (const r of rows) { if (!fin(r.premiumBps) || !r.reference) continue; const pts = hist.byMint.get(r.mint) || []; const last = pts[pts.length - 1]; if (last && atS - last[0] < HIST_GAP_S) continue; pts.push([atS, r2(r.premiumBps), Math.round(r.price.shareUsd * 1e4) / 1e4, Math.round(r.reference.usd * 1e4) / 1e4, fin(r.multiplier?.value) ? r.multiplier.value : null]); if (pts.length > HIST_MAX) pts.splice(0, pts.length - HIST_MAX); hist.byMint.set(r.mint, pts); }
  if (_deps.now() - hist.savedAt > 600_000) { hist.savedAt = _deps.now(); try { fs.mkdirSync(_deps.dataDir(), { recursive: true }); const tmp = `${histFile()}.tmp`; fs.writeFileSync(tmp, JSON.stringify({ savedAt: atS, byMint: Object.fromEntries(hist.byMint) })); fs.renameSync(tmp, histFile()); } catch { /* history is a convenience */ } }
}
/** The samples kept for a token: [[unix seconds, premium in bps, share price, reference, shares per token]], oldest first. A sample taken before the movers (11 December 2026) has no fifth figure. */
export function historyOf(mint) { loadHist(); return hist.byMint.get(mint) || []; }
let sampler = null;
/** Keep the history growing when nobody has the page open. Costs one board every PARITY_SAMPLE_SEC; does nothing without a key. */
export function startSampler({ log = () => {} } = {}) {
  const cfg = parityConfig(); if (sampler || !cfg.sampleSec || !CG.cgConfigured()) return false;
  sampler = setInterval(() => { board().catch(e => log(`[parity] sample skipped: ${String(e?.message || e).slice(0, 120)}`)); }, cfg.sampleSec * 1000); sampler.unref?.(); return true;
}
export function stopSampler() { if (sampler) clearInterval(sampler); sampler = null; }

// ---------------------------------------------------------------- one token, in full
const part = async (name, errors, fn) => { try { return await fn(); } catch (e) { errors[name] = CG.scrub(e?.message || e); return null; } };
/**
 * Every pool of a token, three readings laid over one another: its page of pools (the list, prices, reserves, trade counts), the deepest
 * twelve asked again by address (what each holds, its fee), and the board's own row of its deepest pool (the time of its last trade).
 * A later reading never wipes a figure an earlier one had. The list also feeds the census, so the board counts this token in full next.
 */
async function allPools(mint) {
  const list = await CG.tokenPools(mint); noteCensus(mint, list.pools); const top = [...list.pools].sort((a, b) => (b.reserveUsd || 0) - (a.reserveUsd || 0)).slice(0, 12).map(p => p.address);
  let comp = new Map(); try { const r = await CG.poolsMulti(top, mint); comp = new Map(r.pools.map(p => [p.address, p])); } catch { /* the page of pools still carries prices and reserves */ }
  const lead = new Map((tops.get(mint) || []).map(p => [p.address, p])); const cfg = parityConfig();
  return { pools: list.pools.map(p => marked(layPool(layPool(p, comp.get(p.address)), lead.get(p.address)), cfg)), at: list.at, stale: list.stale };
}
/** A token's row rebuilt on ALL its pools (the board's row sees the ones the census has counted), with the same references and multiplier. */
async function fullRow(q) {
  const b = await board(); const base = findRow(b.rows, q); if (!base) throw fail(`${String(q).slice(0, 44)} is not on the desk. Ask for a token by its mint, its symbol (NVDAx) or the share it tracks (NVDA).`, 404, 'UNKNOWN');
  const cfg = parityConfig(); const d = await directory(); const asset = d.assets.find(a => a.mint === base.mint); const errors = {}; const atS = nowS();
  const P = await part('pools', errors, () => allPools(base.mint)); if (!P || !asset) return { b, row: base, pools: [], asset, errors, atS };
  const chain = await chainMultipliers([base.mint]).catch(() => new Map()); const pythMap = await pythPrices(asset.underlying ? [asset.underlying] : []);
  const multiplier = multiplierFor({ ...asset, fromDirectory: true }, chain.get(base.mint), atS); const session = C.nySession(atS, cfg.calendar);
  const top = P.pools[0] || null; const token = { mint: base.mint, symbol: base.symbol, name: base.name, decimals: base.decimals, priceUsd: basisState.basis === 'scaled' ? base.price.shareUsd : base.price.rawUsd, reserveUsd: base.liquidity.reserveUsd, volume24hUsd: base.volume24hUsd, lastTradeAt: base.lastTradeAt ?? top?.lastTradeAt ?? null, pools: P.pools, lead: base.topPool?.address || '', complete: true, at: P.at, stale: P.stale };
  const row = C.buildRow({ token, asset: { ...asset, kind: base.kind, rwaId: base.rwaId }, multiplier, refs: refsFor(asset, pythMap, atS, session), basis: basisState.basis, session, nowS: atS });
  if (!fin(row.lastTradeAt) && fin(base.lastTradeAt)) { row.lastTradeAt = base.lastTradeAt; row.quietS = base.quietS; }
  return { b, row, pools: P.pools, asset, errors, atS, session };
}
export async function assetDetail(q) {
  const F = await fullRow(q); const { row, pools, errors, atS } = F; const m = row.multiplier.value; const ref = row.reference?.usd || null; const topPool = pools[0]?.address || '';
  const consensus = C.poolConsensus(pools, { nowS: atS }); const depth = C.depthOf(pools, { nowS: atS });
  const [candles, trades, info, rwaD, tickers] = await Promise.all([
    topPool ? part('candles', errors, () => CG.poolOhlcv(topPool, { timeframe: 'hour', aggregate: 1, limit: 168, mint: row.mint })) : null,
    topPool ? part('trades', errors, () => CG.poolTrades(topPool, row.mint)) : null,
    part('info', errors, () => CG.tokenInfo(row.mint)),
    row.rwaId ? part('rwa', errors, () => CG.rwaDetail(row.rwaId)) : null,
    row.rwaId ? part('venues', errors, () => CG.rwaTickers(row.rwaId)) : null,
  ]);
  const toShare = v => (pos(v) ? C.sharePrice(C.asRawPrice(v, m, basisState.basis), m) : null);
  const siblings = (rwaD?.tokens || []).filter(t => t.solana).map(t => { const on = F.b.rows.find(r => r.mint === t.solana); return { symbol: t.symbol, name: t.name, issuer: t.issuer, mint: t.solana, onBoard: Boolean(on), premiumBps: on ? r2(on.premiumBps) : null, buySideUsd: on ? on.liquidity.buySideUsd : null, self: t.solana === row.mint, chains: Object.keys(t.platforms).length }; });
  return {
    live: true, at: atS, row, session: F.session, basis: basisState,
    pools: pools.map(p => { const share = toShare(p.priceUsd); return { address: p.address, dex: p.dexName || p.dex, name: p.name, shareUsd: share, premiumBps: fin(share) && pos(ref) ? r2(C.premiumBps(share, ref)) : null, offBps: consensus.used.find(u => u.address === p.address)?.offBps ?? null, buySideUsd: p.tokenLiquidityUsd ?? null /* what the pool holds of the token: what a buyer takes */, sellSideUsd: p.otherLiquidityUsd ?? null /* what stands against it: what a seller is paid out of */, reserveUsd: p.reserveUsd, feePct: p.feePct, volume24hUsd: p.volumeUsd?.h24 ?? null, volume1hUsd: p.volumeUsd?.h1 ?? null, buys1h: p.tx?.h1?.buys ?? null, sells1h: p.tx?.h1?.sells ?? null, lastTradeAt: p.lastTradeAt, tradedWithinS: p.tradedWithinS ?? null, idle24h: Boolean(p.idle24h), counted: consensus.used.some(u => u.address === p.address), out: consensus.used.some(u => u.address === p.address) ? '' : C.poolOut(p, atS) || 'small', against: QUOTE_TOKENS[p.otherMint] || p.otherMint || '' }; }),
    consensus: { shareUsd: toShare(consensus.priceUsd), pools: consensus.pools, spreadBps: consensus.spreadBps }, depth: { ...depth, ladder: C.sizeLadder(depth) },
    candles: candles ? candles.candles.map(c => ({ t: c.t, o: toShare(c.o), h: toShare(c.h), l: toShare(c.l), c: toShare(c.c), v: c.v })) : null,
    trades: trades ? trades.trades.slice(0, 40).map(t => ({ tx: t.tx, at: t.at, side: t.side, usd: t.usd, shareUsd: toShare(t.priceUsd), wallet: t.wallet })) : null,
    token: info ? { gtScore: info.gtScore, gtVerified: info.gtVerified, holders: info.holders, distribution: info.distribution, mintAuthority: info.mintAuthority, freezeAuthority: info.freezeAuthority, coingeckoId: info.coingeckoId } : null,
    rwa: rwaD ? { id: rwaD.id, name: rwaD.name, assetType: rwaD.assetType, slug: rwaD.slug, marketPriceUsd: rwaD.priceUsd, marketCapUsd: rwaD.marketCapUsd, volume24hUsd: rwaD.volume24hUsd, perps: rwaD.perps, tokens: rwaD.tokens.length, siblings } : null,
    venues: tickers ? tickers.tickers.slice(0, 14) : null, history: historyOf(row.mint).slice(-720), errors, attribution: attribution(),
  };
}

// ---------------------------------------------------------------- sizing and the guarded buy
const SESSION_IDS = Object.keys(C.SESSIONS);
/** The sessions a caller allows: a list, a comma string, 'any', or nothing (the regular session only). Pure. */
export function sessionsOf(v) { if (v === 'any' || v === 'all') return [...SESSION_IDS]; const list = (Array.isArray(v) ? v : String(v || '').split(',')).map(s => String(s).trim().toLowerCase()).filter(s => SESSION_IDS.includes(s)); return list.length ? [...new Set(list)] : [...C.GATE_DEFAULTS.sessions]; }
const capOf = v => { const n = Number(v); return Number.isFinite(n) && String(v ?? '').trim() !== '' ? Math.max(-2000, Math.min(2000, Math.round(n))) : C.GATE_DEFAULTS.capBps; };
/** A desk without a key answers "not live" before anything else: a size that "cannot be valued" would be the wrong reason to give. */
const requireKey = () => { if (!CG.cgConfigured()) throw new CG.CgError('COINGECKO_API_KEY is not set on this server', { status: 503, code: 'NO_KEY' }); };
/** Coingecko's onchain price of a token someone pays with (SOL, USDC, USDT), in dollars; null when it cannot be read. A dollar stablecoin is priced, not assumed. */
export async function payPriceUsd(mint) { try { const v = (await CG.tokensMulti([String(mint)], { ttlMs: 30_000 })).tokens.get(String(mint))?.priceUsd; return pos(v) ? v : null; } catch { return null; } }
/** The dollar value of an amount of a pay token, at Coingecko's onchain price of that token: { pay, priceUsd, usd } or a 400. */
async function payValue(payWith, amount) {
  const pay = PAY_TOKENS[String(payWith || 'USDC').trim().toUpperCase().replace(/^WSOL$/, 'SOL')]; if (!pay) throw fail('pay_with: USDC, SOL or USDT', 400, 'INPUT'); const amt = Number(amount); if (!pos(amt)) throw fail(`amount: how much ${pay.symbol} to pay (a positive number)`, 400, 'INPUT');
  const priceUsd = await payPriceUsd(pay.mint);
  return { pay, amt, priceUsd, usd: pos(priceUsd) ? amt * priceUsd : null };
}
/**
 * What a buy or a sale would cost on this token's pools right now, and whether the gate would let the buy through. The size is `usd`,
 * or an `amount` of the token paid with (`payWith`: USDC, SOL or USDT), valued at Coingecko's price of that token.
 */
export async function sizeFor({ asset: q, usd, amount, payWith, side = 'buy', capBps, sessions } = {}) {
  requireKey(); let size = Number(usd); let pay = null;
  if (!pos(size) && amount !== undefined && amount !== null && String(amount) !== '') { const v = await payValue(payWith, amount); if (!pos(v.usd)) throw fail(`${v.pay.symbol} could not be valued in dollars just now.`, 503, 'NO_VALUE'); size = v.usd; pay = { symbol: v.pay.symbol, amount: v.amt, priceUsd: v.priceUsd }; }
  if (!pos(size) || size > 50_000_000) throw fail('usd: the size in US dollars (more than 0), or amount and pay_with', 400, 'INPUT'); const sd = String(side).toLowerCase() === 'sell' ? 'sell' : 'buy';
  const F = await fullRow(q); const depth = C.depthOf(F.pools, { nowS: F.atS }); const impact = sd === 'buy' ? C.buyImpactBps(size, depth) : C.sellImpactBps(size, depth); const cap = capOf(capBps); const allowed = sessionsOf(sessions);
  const g = sd === 'buy' ? C.gate(F.row, { sizeUsd: size, capBps: cap, sessions: allowed, session: F.session }) : null;
  const eff = sd === 'buy' ? C.effectivePremiumBps(F.row.premiumBps, impact ?? 0) : fin(F.row.premiumBps) && fin(impact) ? ((1 + F.row.premiumBps / C.BPS) * (1 - impact / C.BPS) - 1) * C.BPS : null;
  return { live: true, at: F.atS, row: F.row, session: F.session, side: sd, usd: Math.round(size * 100) / 100, pay, impactBps: r2(impact), effectiveBps: r2(eff), feeBps: depth.feeBps, depth: { buySideUsd: Math.round(depth.buySideUsd), sellSideUsd: Math.round(depth.sellSideUsd), pools: depth.pools, exact: depth.exact }, ladder: C.sizeLadder(depth), gate: g,
    note: 'Impact is an estimate from what the pools hold: a buy draws on the token in them, a sale on what stands against it (exact for a constant-product pool, same-price pools summed). Liquidity concentrated near the price fills better, liquidity parked far from it fills worse; the pool fee is on top. Jupiter\'s quote is the fill.', attribution: attribution() };
}
/** A decimal amount as raw units, exactly (no float): "12.5" with 6 decimals is "12500000". Null when it is not a positive amount. Pure. */
export function toRawAmount(amount, decimals) {
  const s = String(amount ?? '').trim(); if (!/^\d+(\.\d+)?$/.test(s) || !Number.isInteger(decimals) || decimals < 0 || decimals > 18) return null; const [i, f = ''] = s.split('.');
  const raw = BigInt(i + f.slice(0, decimals).padEnd(decimals, '0')); return raw > 0n ? raw.toString() : null;
}
/**
 * The guarded buy: an unsigned swap into the token that is only built when the gate passes, and whose own minimum output keeps the
 * fill under the cap. Three checks, each against the share's price at this moment:
 *   1. the gate on the token's row and the size (fresh reference, known multiplier, session, depth, pools that agree, cap);
 *   2. Jupiter's quote for exactly this size: what it would really pay over the share, Ember's cut included, must be within the cap;
 *   3. the slippage handed to Jupiter is cut to the room left under the cap, so the chain itself refuses a fill above it.
 * `amount` is in the token paid with: USDC (the default), SOL or USDT, valued in dollars at Coingecko's onchain price of that token.
 * Nothing is signed here: the wallet (or PayBox) signs.
 */
export async function prepareBuy({ sender, asset: q, amount, payWith = 'USDC', capBps, slippageBps = 100, sessions } = {}, { demo = false } = {}) {
  requireKey(); if (!isMint(sender)) throw fail('sender: the Solana address that will sign (base58)', 400, 'INPUT');
  const V = await payValue(payWith, amount); const pay = V.pay; const amt = V.amt; const amountInRaw = toRawAmount(amount, pay.decimals); if (!amountInRaw) throw fail(`amount: how much ${pay.symbol} to pay (a positive number with at most ${pay.decimals} decimals)`, 400, 'INPUT');
  const cap = capOf(capBps); const allowed = sessionsOf(sessions); const want = Math.max(10, Math.min(500, Math.round(Number(slippageBps) || 100))); const F = await fullRow(q); const row = F.row;
  const guard = { capBps: cap, sessions: allowed, session: F.session?.id || '', reference: row.reference, multiplier: row.multiplier.value, boardPremiumBps: r2(row.premiumBps) };
  const refuse = (code, reasons, extra = {}) => Object.assign(fail(`Not built. ${reasons.map(r => r.text).join(' ')}`, 409, code), { guard: { ...guard, ...extra, ok: false, reasons } });
  if (!Number.isInteger(row.decimals)) throw refuse('NO_DECIMALS', [{ code: 'no-decimals', text: `${row.symbol}'s decimals are unknown, so a quote cannot be read.` }]);
  // what is paid, in dollars: Coingecko's onchain price of the pay token (a dollar stablecoin is not assumed to be a dollar)
  const payPrice = V.priceUsd;
  if (!pos(payPrice)) throw refuse('NO_VALUE', [{ code: 'no-value', text: `${pay.symbol} could not be valued in dollars just now, so the fill cannot be compared with the share.` }]);
  const paidUsd = amt * payPrice;
  // 1. the gate. The cap is held against the pool price here and against the real quote below; the size has to stay inside the estimated impact the gate allows
  const g = C.gate(row, { sizeUsd: paidUsd, capBps: cap, sessions: allowed, session: F.session, quoteDecides: true }); if (!g.ok) throw refuse('GATE', g.reasons, { gate: g, paidUsd: Math.round(paidUsd * 100) / 100 });
  if (demo) return { demo: true, guard: { ...guard, ok: true, gate: g, reasons: [], paidUsd: Math.round(paidUsd * 100) / 100 }, row, note: 'This is the demo: the gate passed and nothing was built. A live server answers with the unsigned transaction.', attribution: attribution() };
  // 2. the quote for this size
  const tokensOf = raw => Number(raw) / 10 ** row.decimals; const fillOf = raw => C.fillPremiumBps({ paidUsd, tokens: tokensOf(raw), multiplier: row.multiplier.value, referenceUsd: row.reference?.usd });
  const quote = await _deps.quote({ inputMint: pay.mint, outputMint: row.mint, amountInRaw, slippageBps: want });
  // 3. the cap against that quote, and the room under the cap as the slippage the chain enforces (parity-core quoteGuard: the Discount Window's keeper holds its buys to the same check)
  const qg = C.quoteGuard({ paidUsd, tokens: tokensOf(quote.amountOutRaw), multiplier: row.multiplier.value, referenceUsd: row.reference?.usd, capBps: cap, wantSlippageBps: want }); const fill = qg.fillBps;
  if (!qg.ok) throw refuse({ 'no-quote': 'NO_QUOTE', 'over-cap': 'OVER_CAP', 'no-room': 'NO_ROOM' }[qg.code] || 'GATE', [{ code: qg.code, text: qg.code === 'no-quote' ? 'Jupiter\'s quote could not be read.' : qg.code === 'over-cap' ? `Jupiter's quote for this size fills ${C.bpsText(fill)} against the share: the cap is ${C.bpsText(cap)}.` : qg.text }], fin(fill) ? { quotePremiumBps: r2(fill), gate: g } : {});
  const slip = qg.slippageBps;
  const tx = await _deps.swap({ owner: sender, inputMint: pay.mint, outputMint: row.mint, amountInRaw, slippageBps: slip });
  const fillNow = fillOf(tx.amountOutRaw); const worst = fillOf(tx.minimumAmountOutRaw);
  if (!tx.transaction || !fin(worst) || worst > cap + 1) throw refuse('OVER_CAP', [{ code: 'over-cap', text: `The transaction Jupiter built could fill ${C.bpsText(worst)} against the share at worst: over the cap of ${C.bpsText(cap)}. Nothing to sign.` }], { quotePremiumBps: r2(fillNow), worstPremiumBps: r2(worst), gate: g });
  const tokens = tokensOf(tx.amountOutRaw);
  return { transactionBase64: tx.transaction, versioned: true, venue: 'jupiter', pay: { symbol: pay.symbol, mint: pay.mint, amount: String(amount), priceUsd: payPrice }, row,
    quote: { amountInRaw, amountOutRaw: tx.amountOutRaw, minimumAmountOutRaw: tx.minimumAmountOutRaw, tokens, minimumTokens: tokensOf(tx.minimumAmountOutRaw), shares: tokens * row.multiplier.value, priceImpactPct: tx.priceImpactPct, route: tx.route, slippageBps: tx.slippageBps, platformFeeBps: tx.platformFeeBps },
    guard: { ...guard, ok: true, gate: g, reasons: [], paidUsd: Math.round(paidUsd * 100) / 100, quotePremiumBps: r2(fillNow), worstPremiumBps: r2(worst), slippageBps: tx.slippageBps },
    warnings: [`The cap holds against the share's price when this was built (${row.reference.source}, $${row.reference.usd.toFixed(2)}). The share can move before the swap lands.`, ...(F.session && !F.session.regular ? [`${F.session.label}: the reference moves in steps outside the regular session.`] : [])], attribution: attribution() };
}

// ---------------------------------------------------------------- 🧲 the movers: Coingecko's megafilter for coins, held to the tokenized stocks on Solana
// The board measures where a token stands against its share. The megafilter (GET /coins/megafilter, a paid plan's endpoint, read by
// solana/coingecko.mjs) says where the token itself went: it screens every coin Coingecko lists by category and by chain and orders
// them by the price change over a window, so two requests answer "which tokenized stocks on Solana rose the most, and which fell the
// most", each with its market cap and its volume on every venue. Each mover is then laid over the desk. A token the desk carries
// shows its gap to the share beside its move: one that ran 8% and now stands 60 bps over its share is not the buy that one which ran
// with its share is. A coin the desk does not carry is listed as that, with no gap, and is never left out: the order is Coingecko's.
// The megafilter names a coin by its id and the desk knows a token by its mint, so the two are tied by the coin id the board's own
// read carries for each token, and, for a mover that read does not name, by Coingecko's list of coins (one request, kept half a day).
// What the share did over the same window is the desk's own record: every board samples each token's gap with the share's price
// beside it (the history above), so for a window that record reaches back over (an hour, a day) a mover shows the share's own move and
// the gap it started from. A token that fell 3.8% while its share fell 4.2% did not fall: its gap widened by the difference.
// Most of what Coingecko lists in the category trades on other chains and is not among the desk's tokens, so each side is read on
// (three pages at most) until it holds twenty tokens the desk carries; the page shows those first and the others on request.
export const MOVERS = Object.freeze({ windows: Object.freeze(['1h', '24h', '7d', '30d']), volumes: Object.freeze([0, 10_000, 100_000, 1_000_000]), minVolumeUsd: 10_000, carries: Object.freeze(['1h', '24h', '7d', '30d']), stepPct: 0.01, perSide: 20, pages: 3,
  seconds: Object.freeze({ '1h': 3600, '24h': 86_400, '7d': 604_800, '14d': 1_209_600, '30d': 2_592_000 }) });
const coinIds = new Map(); /* mint → the token's id as a coin on coingecko.com, as tokens/multi names it */
const moverLogos = new Set(); /* the pictures of the movers the desk does not carry, as Coingecko names them: the logo route serves an address only when it is known here */
/** Where a token stood one window ago, from the desk's own samples: the one nearest to that moment, within a tenth of the window (a quarter of an hour at least). Null when the record does not reach back that far. Pure but for the history it reads. */
export function standingThen(mint, windowS, atS) {
  const pts = historyOf(mint); if (!pts.length || !(windowS > 0)) return null; const target = atS - windowS; const tol = Math.max(900, windowS * 0.1); if (pts[0][0] > target + tol) return null;
  let best = null; for (const p of pts) { if (!best || Math.abs(p[0] - target) < Math.abs(best[0] - target)) best = p; if (p[0] > target + tol) break; }
  return best && Math.abs(best[0] - target) <= tol ? { at: best[0], premiumBps: best[1], shareUsd: fin(best[2]) ? best[2] : null, referenceUsd: fin(best[3]) ? best[3] : null, multiplier: pos(best[4]) ? best[4] : null } : null;
}
/**
 * What the share did over the window, in percent, for a token on the desk: the change of what the shares one token stands for were
 * worth then and now (the reference times the multiplier), so a split or a new multiplier inside the window is not read as a move.
 * It is then held against the two other figures of the row, because the three are bound together: a token's move is its share's
 * move and its gap's change. A figure more than three points (and a fifth of the token's own move) away from that is not the share's
 * move (a split in a sample that kept no multiplier, a bad print of the reference) and is withheld: null, never a guess. Pure.
 */
export function shareMove(row, then, tokenMovePct) {
  if (!then || !pos(then.referenceUsd) || !pos(row?.reference?.usd)) return null; const mNow = row.multiplier?.value;
  const per = (pos(mNow) && pos(then.multiplier) ? (row.reference.usd * mNow) / (then.referenceUsd * then.multiplier) - 1 : row.reference.usd / then.referenceUsd - 1) * 100;
  if (!fin(tokenMovePct) || !fin(row.premiumBps) || !fin(then.premiumBps)) return null;
  const implied = ((1 + tokenMovePct / 100) * (1 + then.premiumBps / 1e4) / (1 + row.premiumBps / 1e4) - 1) * 100;
  return Math.abs(per - implied) > 3 + Math.abs(tokenMovePct) * 0.2 ? null : r2(per);
}
const within = (p, ms, what) => { let timer; return Promise.race([p, new Promise((_, no) => { timer = setTimeout(() => no(new Error(`${what} did not answer in ${Math.round(ms / 1000)} s`)), ms); timer.unref?.(); })]).finally(() => clearTimeout(timer)); };
/**
 * The tokenized stocks on Solana that moved the most over a window, both ways, each with the desk's own reading beside it.
 *   window        '1h' | '24h' | '7d' | '14d' | '30d' (24h)
 *   minVolumeUsd  the least a coin traded in 24 hours on every venue to be listed: one of MOVERS.volumes ($10,000; 0 lists everything)
 *   category      one of PARITY_MOVERS_CATEGORIES (the first)
 * Answers { live, available, window, category, minVolumeUsd, up: { total, read, onDesk, rows }, down: { ... }, counts, session, gaps, ... }.
 * `total` is Coingecko's count of every coin that passes (up or down by a hundredth of a percent or more), `rows` the ones that
 * moved the most in Coingecko's order, each with its `rank` there: twenty to sixty a side, read until twenty of them are on the desk. A row: the coin's id, symbol, name, move over the window, changes over the other windows, price, market cap and
 * volume on every venue (all Coingecko's), its mint, and `desk` (the board row's gap, level, depth and Solana volume; and, when the
 * desk's own record reaches back over the window, `then`, `gapChangeBps` and `shareMovePct`: where the gap stood, how far it moved
 * and what the share itself did) or null when the desk does not carry it. On a Demo key, or a key Coingecko refuses for the endpoint, `available: false` with the reason and no
 * request spent. Throws what board() throws when the desk itself is not live.
 */
export async function movers({ window = '24h', minVolumeUsd, category = '' } = {}) {
  const cfg = parityConfig(); const w = String(window || '24h').trim().toLowerCase(); if (!CG.MEGAFILTER.durations.includes(w)) throw fail(`window: one of ${CG.MEGAFILTER.durations.join(', ')}`, 400, 'BAD_WINDOW');
  const cat = String(category || cfg.moversCategories[0]).trim().toLowerCase(); if (!cfg.moversCategories.includes(cat)) throw fail(`category: one of ${cfg.moversCategories.join(', ')}`, 400, 'BAD_CATEGORY');
  const asked = !(minVolumeUsd === undefined || minVolumeUsd === null || String(minVolumeUsd).trim() === ''); const vol = asked ? Number(minVolumeUsd) : MOVERS.minVolumeUsd; if (!MOVERS.volumes.includes(vol)) throw fail(`min_volume: one of ${MOVERS.volumes.join(', ')} (US dollars traded in 24 hours on every venue)`, 400, 'BAD_VOLUME'); /* a fixed set of floors: every choice is a request to Coingecko, and a free number would let one visitor spend the desk's budget */
  if (!CG.cgConfigured()) throw new CG.CgError('COINGECKO_API_KEY is not set on this server', { status: 503, code: 'NO_KEY' });
  const head = { live: true, window: w, category: cat, categories: cfg.moversCategories, minVolumeUsd: vol, windows: MOVERS.windows, volumes: MOVERS.volumes, source: 'Coingecko megafilter (coins)', attribution: attribution() };
  if (cfg.demo) return { ...head, available: false, code: 'PLAN', reason: "The movers read Coingecko's megafilter for coins, which only a paid plan carries (Analyst and above). This server's key is on the Demo plan: the rest of the desk works as it is." };
  const b = await board();
  const base = { platform: CG.NETWORK, category: cat, ...(vol > 0 ? { volumeMin: vol } : {}), changeDuration: w, changes: [...MOVERS.carries] }; const opts = { ttlMs: cfg.moversMs, staleMs: 900_000, timeoutMs: 8000, retries: 1 };
  const ask = (dir, page) => CG.coinsMegafilter({ ...base, ...(dir === 'up' ? { changeMin: MOVERS.stepPct } : { changeMax: -MOVERS.stepPct }), order: `price_change_percentage_${w}_${dir === 'up' ? 'desc' : 'asc'}`, page }, opts);
  let first;
  try { first = await Promise.all([ask('up', 1), ask('down', 1)]); }
  catch (e) {
    if (!(e instanceof CG.CgError)) throw e; const said = CG.scrub(e.message).slice(0, 160);
    if (e.status === 401 || e.status === 403) return { ...head, available: false, code: 'PLAN', reason: `Coingecko refused this server's key for the megafilter (${said}): it is open to the Analyst plan and above. The rest of the desk works as it is.` };
    if (e.status === 400 || e.status === 404 || e.status === 422) return { ...head, available: false, code: 'SCREEN', reason: `Coingecko did not take the screen for the category "${cat}" (${said}). PARITY_MOVERS_CATEGORIES takes category ids as Coingecko lists them.` };
    throw e;
  }
  // tie each mover to the desk: by the coin id the board's own read carries, then by Coingecko's list of coins for the ones it does not name
  const byMint = new Map(b.rows.map(r => [r.mint, r])); const byCoin = new Map(); for (const r of b.rows) { const id = coinIds.get(r.mint); if (id && !byCoin.has(id)) byCoin.set(id, r); }
  let listed = null, listTried = false, listError = ''; const gaps = [];
  const tie = async coins => { if (listTried || !coins.some(c => !byCoin.has(c.id))) return; listTried = true; try { listed = (await within(CG.coinSolanaMints(), 7000, 'Coingecko\'s list of coins')).byId; } catch (e) { listError = CG.scrub(e?.message || e).slice(0, 120); } };
  const mintOf = c => byCoin.get(c.id)?.mint || listed?.get(c.id) || ''; const deskOf = c => byCoin.get(c.id) || byMint.get(mintOf(c)) || null;
  // most of what Coingecko lists in the category trades elsewhere and is not on the desk, so one page each way can hold few tokens the desk can
  // say anything about. Each side is read on, a page at a time, until it holds twenty the desk carries or three pages were read. A page that
  // cannot be read after the first ends the side where it stands, and the answer says so
  const side = async (dir, lead) => {
    const coins = [...lead.coins]; let last = lead, pages = 1; await tie(coins);
    while (last.more && pages < MOVERS.pages && coins.filter(c => deskOf(c)).length < MOVERS.perSide) {
      let next; try { next = await ask(dir, pages + 1); } catch (e) { gaps.push(`Coingecko could not be asked for more than the first ${coins.length} tokens that ${dir === 'up' ? 'rose' : 'fell'} (${CG.scrub(e?.message || e).slice(0, 120)}).`); break; }
      if (!next.coins.length) break; coins.push(...next.coins); last = next; pages++; await tie(next.coins);
    }
    return { coins, total: lead.total, more: last.more, pages, at: Math.min(lead.at, last.at), stale: Boolean(lead.stale || last.stale) };
  };
  const [up, down] = await Promise.all([side('up', first[0]), side('down', first[1])]);
  if (listError) { const loose = [...up.coins, ...down.coins].filter(c => !byCoin.has(c.id)).length; gaps.unshift(`Coingecko's list of coins could not be read just now (${listError}): ${loose} mover${loose === 1 ? '' : 's'} could not be matched to the desk and ${loose === 1 ? 'is' : 'are'} shown without a gap.`); }
  const rowOf = (c, i) => {
    const r = deskOf(c); const mint = r?.mint || mintOf(c); const move = c.changePct[w] ?? null;
    if (!r && c.image) { if (moverLogos.size > 400) moverLogos.clear(); moverLogos.add(c.image); }
    const then = r ? standingThen(r.mint, MOVERS.seconds[w], b.at) : null;
    return { id: c.id, rank: i + 1, symbol: r?.symbol || c.symbol, name: c.name, image: r?.icon || c.image, mint, movePct: move, changePct: c.changePct, priceUsd: c.priceUsd, marketCapUsd: c.marketCapUsd, volume24hUsd: c.volume24hUsd,
      desk: r ? { symbol: r.symbol, underlying: r.underlying, underlyingName: r.underlyingName, issuer: r.issuer, premiumBps: r2(r.premiumBps), level: r.level, flag: r.flags[0]?.code || '', buy50Usd: r.liquidity.buy50Usd, poolsVolume24hUsd: r.volume24hUsd, shareUsd: r.price.shareUsd, referenceUsd: r.reference?.usd ?? null,
        then: then ? { at: then.at, premiumBps: then.premiumBps, referenceUsd: then.referenceUsd } : null, gapChangeBps: then && fin(r.premiumBps) && fin(then.premiumBps) ? r2(r.premiumBps - then.premiumBps) : null, shareMovePct: shareMove(r, then, move) } : null };
  };
  const upRows = up.coins.map(rowOf), downRows = down.coins.map(rowOf); const all = [...upRows, ...downRows];
  return { ...head, available: true, at: Math.min(up.at, down.at), boardAt: b.at, session: b.session, stale: Boolean(up.stale || down.stale), perSide: MOVERS.perSide,
    up: { total: up.total, more: up.more, read: upRows.length, onDesk: upRows.filter(r => r.desk).length, rows: upRows }, down: { total: down.total, more: down.more, read: downRows.length, onDesk: downRows.filter(r => r.desk).length, rows: downRows },
    counts: { onDesk: all.filter(r => r.desk).length, offDesk: all.filter(r => !r.desk).length, desk: b.rows.length }, gaps };
}

// ---------------------------------------------------------------- a wallet's tokenized stocks, at the market and at par
// Any address, read only: nothing is connected and nothing is signed, and the address goes to Coingecko through this server and
// nowhere else. Three of Coingecko's wallet endpoints stand behind the view (solana/coingecko.mjs):
//   balances   what the address holds. The tokens of the desk are kept and laid against the board: the shares they stand for, their
//              value in the pools and at the share's price, and how much of the wallet (by Coingecko's own total) they are
//   pnl        what the address made on each of them, as Coingecko counts it from the swaps it indexed: the average price it bought
//              at, what it took out, what it is sitting on. A token it has sold out of is listed too (`closed`)
//   trades     its swaps of the last seven days in tokens of the desk, the newest first. Each is held against the desk's own record:
//              where a sample stands within two and a half minutes of the trade, the trade's price per share is set against the
//              share's price in that sample, which says what the wallet paid over (or under) the share. The record reaches back one
//              to two days, so an older trade shows its price and no gap; and the share's price is a sample up to that far from
//              the trade, so the figure is good to about ten basis points, not to one
// What Coingecko could not send is a line in `gaps`, never a zero: a wallet whose PnL cannot be read still shows what it holds.
// A reading costs three requests (more for a wallet of over a hundred tokens), is kept PARITY_WALLET_SEC, and counts as one of the
// wallets this server reads fresh in a minute and in a day (CG.walletGate): an address is something anybody may type, and the day's
// count is what keeps typing from spending the key's month.
export const WALLET = Object.freeze({ days: 7, tradesPerPage: 300, pnlPerPage: 300, sampleTolS: 150, gapMaxBps: 5000, shown: 60 });
const walletViews = new Map(); const walletInflight = new Map();
/** The desk's sample nearest a moment, when one stands within `tolS` seconds of it: [unix seconds, gap in bps, a share as the token, the share, shares per token]. Null when the record has nothing that near. */
export function sampleNear(mint, atS, tolS = WALLET.sampleTolS) {
  const pts = historyOf(mint); if (!pts.length || !fin(atS)) return null; let lo = 0, hi = pts.length - 1;
  while (lo < hi) { const mid = (lo + hi) >> 1; if (pts[mid][0] < atS) lo = mid + 1; else hi = mid; }
  const a = pts[lo], b = lo > 0 ? pts[lo - 1] : null; const best = b && Math.abs(b[0] - atS) <= Math.abs(a[0] - atS) ? b : a; return Math.abs(best[0] - atS) <= tolS ? best : null;
}
/**
 * One swap of a wallet in a token of the desk, held against the desk's record. Pure but for the record it reads.
 * `row` is the token's row on the board, `side` whether the wallet got the token or gave it, `tokens` and `priceUsd` Coingecko's.
 * `shareUsd` is what one share cost in the trade; `gapBps` that price against the share's price in the nearest sample (null when the
 * record has none near enough, or when the figure is past half the share's price: a print, not a gap).
 */
export function tradeAgainstDesk(row, { at, tokens, priceUsd, usd }, basis = basisState.basis) {
  const smp = sampleNear(row.mint, at); const m = smp && pos(smp[4]) ? smp[4] : row.multiplier.value;
  const raw = pos(priceUsd) ? C.asRawPrice(priceUsd, m, basis) : pos(usd) && pos(tokens) ? usd / tokens : null; const shareUsd = C.sharePrice(raw, m);
  const gap = smp && pos(smp[3]) ? C.premiumBps(shareUsd, smp[3]) : null; const ok = fin(gap) && Math.abs(gap) <= WALLET.gapMaxBps;
  return { shareUsd, gapBps: ok ? r2(gap) : null, referenceUsd: ok ? smp[3] : null, sampleAt: ok ? smp[0] : null };
}
/** The swaps a list of them paid over the share, by size: how many, their dollars, how many the record covers, and the average gap of those weighted by their dollars. Pure. */
export function paidOver(trades, side) {
  const all = trades.filter(t => t.side === side); const cov = all.filter(t => fin(t.gapBps) && pos(t.usd)); const usd = cov.reduce((a, t) => a + t.usd, 0);
  return { n: all.length, usd: all.reduce((a, t) => a + (t.usd || 0), 0), covered: cov.length, coveredUsd: usd, gapBps: usd > 0 ? r2(cov.reduce((a, t) => a + t.gapBps * t.usd, 0) / usd) : null };
}
/** What a wallet holds of the tokens on the desk, what it made on them and what it did with them this week. Any address; nothing is connected. */
export async function walletView(address) {
  /* base58 of the right length is not yet an address: it has to be the 32 bytes of a key, or it is refused here, before it counts as a wallet read */
  if (!isMint(address) || CG.base58Bytes(address) !== 32) throw fail('a Solana wallet address (base58, the 32 bytes of a key)', 400, 'INPUT');
  /* the wallet endpoints are a paid plan's: a Demo key is not asked at all */
  const cg = CG.cgConfig(_deps.env()); if (cg.configured && cg.plan === 'demo') throw fail('Reading a wallet needs a paid Coingecko plan (Analyst or above): this server runs on a Demo key.', 403, 'PLAN');
  const hit = walletViews.get(address); if (hit && _deps.now() - hit.at < parityConfig().walletMs) return hit.view;
  if (walletInflight.has(address)) return walletInflight.get(address);
  const run = readWallet(address).then(view => { if (walletViews.size >= 400) walletViews.clear(); walletViews.set(address, { at: _deps.now(), view }); return view; }).finally(() => walletInflight.delete(address));
  walletInflight.set(address, run); return run;
}
async function readWallet(address) {
  const b = await board(); const cfg = parityConfig(); const byMint = new Map(b.rows.map(r => [r.mint, r])); CG.walletGate();
  const part = async p => { try { return { ok: true, value: await p }; } catch (e) { return { ok: false, error: CG.scrub(String(e?.message || e)), refused: e?.status === 401 || e?.status === 403 }; } };
  const [w, pn, tr] = await Promise.all([CG.walletBalances(address), part(CG.walletPnl(address, { perPage: WALLET.pnlPerPage })), part(CG.walletTrades(address, { perPage: WALLET.tradesPerPage }))]);
  const gaps = []; const stats = new Map((pn.ok ? pn.value.stats : []).map(x => [x.mint, x])); const rows = []; const held = new Set();
  const pnlOf = st => (st ? { avgBuyUsd: st.avgBuyUsd, avgSellUsd: st.avgSellUsd, buys: st.buys, sells: st.sells, boughtUsd: st.boughtUsd, soldUsd: st.soldUsd, realizedUsd: st.realizedUsd, unrealizedUsd: st.unrealizedUsd } : null);
  for (const h of w.holdings) { const r = byMint.get(h.mint); if (!r || !pos(h.balance)) continue; held.add(h.mint); const shares = h.balance * r.multiplier.value; const market = pos(r.price.rawUsd) ? h.balance * r.price.rawUsd : null; const par = r.reference ? shares * r.reference.usd : null;
    rows.push({ mint: h.mint, symbol: r.symbol, underlying: r.underlying, underlyingName: r.underlyingName, issuer: r.issuer, icon: r.icon, tokens: h.balance, shares, marketUsd: market, parUsd: par, gapUsd: fin(market) && fin(par) ? market - par : null, premiumBps: r2(r.premiumBps), level: r.level, sell50Usd: r.liquidity.sell50Usd,
      change24hPct: r2(h.change24hPct), pnl: pnlOf(stats.get(h.mint)) }); }
  rows.sort((x, y) => (y.marketUsd || 0) - (x.marketUsd || 0)); const sum = (list, k) => list.reduce((a, r) => a + (r[k] || 0), 0); const marketUsd = sum(rows, 'marketUsd'); for (const r of rows) r.sharePct = marketUsd > 0 && fin(r.marketUsd) ? r2(r.marketUsd / marketUsd * 100) : null;
  /* tokens of the desk the wallet traded and no longer holds: what it took out of each */
  const closed = pn.ok ? pn.value.stats.filter(x => byMint.has(x.mint) && !held.has(x.mint)).map(x => ({ mint: x.mint, symbol: byMint.get(x.mint).symbol, underlying: byMint.get(x.mint).underlying, icon: byMint.get(x.mint).icon, ...pnlOf(x) })).sort((x, y) => Math.abs(y.realizedUsd || 0) - Math.abs(x.realizedUsd || 0)).slice(0, 20) : [];
  if (!pn.ok) gaps.push(pn.refused ? `Coingecko refuses the wallet's PnL on this server's key (${pn.error}): what it holds is shown, what it made is not.` : `What the wallet made could not be read just now (${pn.error}): what it holds is shown without it.`);
  else if (!pn.value.complete && rows.some(r => !r.pnl)) gaps.push(`This wallet traded more than ${WALLET.pnlPerPage} tokens: Coingecko's PnL was read for the ${WALLET.pnlPerPage} it made the most on, and a holding outside them shows none.`);
  if (!w.complete) gaps.push(`This wallet holds more than ${w.holdings.length} tokens: the ${w.holdings.length} most valuable were read, and a tokenized stock worth less than all of them would be missing.`);
  /* its swaps of the week in tokens of the desk, the newest first, each against the desk's record */
  const trades = []; if (tr.ok) for (const t of tr.value.trades) { const got = byMint.get(t.gotMint), gave = byMint.get(t.gaveMint); const r = got || gave; if (!r || !fin(t.at)) continue; const side = got ? 'buy' : 'sell'; const tokens = got ? t.gotAmount : t.gaveAmount; const priceUsd = got ? t.gotPriceUsd : t.gavePriceUsd;
    const usd = pos(t.usd) ? t.usd : pos(tokens) && pos(priceUsd) ? tokens * priceUsd : null; const d = tradeAgainstDesk(r, { at: t.at, tokens, priceUsd, usd });
    trades.push({ tx: t.tx, at: t.at, side, mint: r.mint, symbol: r.symbol, tokens, usd: r2(usd), shareUsd: d.shareUsd, gapBps: d.gapBps, referenceUsd: d.referenceUsd, session: C.nySession(t.at, cfg.calendar).id, dex: t.dex, pool: t.pool }); }
  if (!tr.ok) gaps.push(tr.refused ? `Coingecko refuses the wallet's trades on this server's key (${tr.error}).` : `The wallet's trades could not be read just now (${tr.error}).`);
  else if (!tr.value.complete) gaps.push(`This wallet made more than ${tr.value.trades.length} swaps in ${WALLET.days} days: the latest ${tr.value.trades.length} were read.`);
  const oldest = trades.length ? Math.min(...trades.map(t => t.at)) : null; const reach = rows.concat(closed).reduce((a, r) => { const p0 = historyOf(r.mint)[0]; return p0 ? Math.min(a, p0[0]) : a; }, Infinity);
  const pnlSum = k => (pn.ok ? rows.concat(closed).reduce((a, r) => a + ((r.pnl || r)[k] || 0), 0) : null);
  return { live: true, at: nowS(), address, rows, closed, totals: { marketUsd, parUsd: sum(rows, 'parUsd'), gapUsd: marketUsd - sum(rows, 'parUsd'), realizedUsd: pnlSum('realizedUsd'), unrealizedUsd: pnlSum('unrealizedUsd') },
    wallet: { totalUsd: w.totalUsd, holdings: w.totalHoldings ?? w.holdings.length, stocksPct: pos(w.totalUsd) && marketUsd > 0 ? r2(Math.min(100, marketUsd / w.totalUsd * 100)) : null, updatedAt: w.updatedAt },
    pnl: pn.ok ? { read: true, tokens: pn.value.tokens, realizedUsd: pn.value.realizedUsd, unrealizedUsd: pn.value.unrealizedUsd } : { read: false },
    trades: { read: tr.ok, days: WALLET.days, swaps: tr.ok ? tr.value.trades.length : null, rows: trades.slice(0, WALLET.shown), more: Math.max(0, trades.length - WALLET.shown), oldestAt: oldest, recordFrom: Number.isFinite(reach) ? reach : null, toleranceS: WALLET.sampleTolS, bought: paidOver(trades, 'buy'), sold: paidOver(trades, 'sell') },
    gaps, session: b.session, attribution: attribution() };
}

// ---------------------------------------------------------------- status
/** What the desk runs on right now: the key (present or not, never its value), the plan and its budget, each source's age and last error. */
export async function status({ withKey = true } = {}) {
  const cfg = parityConfig(); const cg = CG.cgConfig(); let key = null, keyError = '';
  /* the usage endpoint is for paid plans: a Demo key is not asked (each ask would be one of its 10,000 calls a month, spent on a refusal) */
  if (cg.configured && withKey && cg.plan !== 'demo') { try { key = await CG.keyUsage(); } catch (e) { keyError = CG.scrub(e?.message || e); } } else if (cg.configured && cg.plan === 'demo') keyError = 'A Demo key has no usage endpoint.';
  return { configured: cg.configured, plan: cg.plan, host: (() => { try { return new URL(cg.base).host; } catch { return ''; } })(), key, keyError, usage: CG.cgUsage(), basis: basisState,
    board: boardState.value ? { at: boardState.value.at, tokens: boardState.value.rows.length, session: boardState.value.session.id } : null,
    census: { tokens: [...census.values()].filter(e => e.at).length, pools: [...census.values()].reduce((a, e) => a + e.addresses.length, 0), perBoard: cfg.poolsMax > 0 ? cfg.censusStep : 0, everyHours: cfg.censusMs / 3_600_000, poolsPerToken: cfg.poolsPerToken, poolsMax: cfg.poolsMax, okAt: censusState.okAt ? Math.floor(censusState.okAt / 1000) : null, error: censusState.error, errorAt: censusState.errorAt ? Math.floor(censusState.errorAt / 1000) : null },
    sources: { directory: { url: safeHost(cfg.stocksUrl), at: dir.at ? Math.floor(dir.at / 1000) : null, error: dir.error, fromDisk: dir.fromDisk }, multipliers: { rpc: cfg.rpcLabel, cached: mult.size, okAt: multState.okAt ? Math.floor(multState.okAt / 1000) : null, error: multState.error }, pyth: { on: Boolean(cfg.pythKey), okAt: pyth.okAt ? Math.floor(pyth.okAt / 1000) : null, error: pyth.error }, rwa: { symbols: rwa.bySymbol?.size || 0, at: rwa.at ? Math.floor(rwa.at / 1000) : null, error: rwa.error } },
    movers: { available: cg.configured && cg.plan !== 'demo', categories: cfg.moversCategories, everySec: cfg.moversMs / 1000, tied: coinIds.size },
    wallets: { available: cg.configured && cg.plan !== 'demo', keptSec: cfg.walletMs / 1000, perMin: CG.walletReadsPerMin(_deps.env()), perDay: CG.walletReadsPerDay(_deps.env()), readToday: CG.walletReadsToday(), days: WALLET.days },
    sampler: { on: Boolean(sampler), everySec: cfg.sampleSec, tokensWithHistory: hist.byMint.size }, attribution: attribution() };
}
/** Forget everything this module remembers (tests). */
export function _reset() { dir.at = 0; dir.assets = null; dir.error = ''; dir.inflight = null; dir.fromDisk = false; mult.clear(); multState.error = ''; multState.okAt = 0; pyth.ids = null; pyth.idsAt = 0; pyth.error = ''; pyth.okAt = 0; pythPx.clear(); rwa.at = 0; rwa.bySymbol = null; rwa.error = ''; boardState.at = 0; boardState.value = null; boardState.inflight = null; census.clear(); tops.clear(); coinIds.clear(); moverLogos.clear(); walletViews.clear(); walletInflight.clear(); censusState.error = ''; censusState.errorAt = 0; censusState.okAt = 0; hist.byMint.clear(); hist.loaded = true; hist.savedAt = _deps.now(); basisState = { basis: 'raw', measured: false, evidence: 0, medianZ: null, note: 'not measured yet' }; stopSampler(); }
