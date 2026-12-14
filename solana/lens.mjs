// 🔎 Lens: any Solana token read before a buy, for the Ember Seeker app (Long Tail, the Seeker track). A phone scans a QR code, or is
// handed an address or a link, and one call answers what a ticker cannot: is anything about this token built to trap a buyer, who got
// in first and are they still here, and is there a way out.
//
// Where each part comes from, and it is said on every line of the answer (`source`):
//   Coingecko   the market, the pools, the holders, the token's FIRST trades block by block, the liquidity that went in and out, its own
//               honeypot flag and score (solana/coingecko.mjs: the onchain endpoints, Analyst plan for the holders, ranges and events)
//   Solana      the mint account: who can mint, who can freeze, and the Token-2022 extensions that change what a transfer does
//   Ember       for a coin launched here: its module, the fee a buy pays this minute, and its creation block as Ember recorded it
//
// Three rules the module keeps. Nothing is advice: a finding is a fact with a level beside it, and the verdict counts them. Nothing is
// invented: a figure nobody sent is absent, never zero. And nothing reads as clean by omission: a part that could not be read is a line
// in `gaps`, and too many of them turn the verdict into "too little to go on".
//
//   LENS_FIRST_PAGES     pages of 300 trades read for a token's first minutes (4)
//   LENS_CACHE_SEC       how long one token's reading is kept (45)
import { PublicKey } from '@solana/web3.js';
import * as CG from './coingecko.mjs';

export const WSOL = 'So11111111111111111111111111111111111111112'; export const USDC = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v'; export const USDT = 'Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB';
/** What coins are priced in. A pool's "token" is its other side, and a search never answers with one of these. */
export const QUOTES = Object.freeze([WSOL, USDC, USDT]);
const TOKEN_PROGRAMS = ['TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA', 'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb']; const SYSTEM = '11111111111111111111111111111111';
const BURN = new Set(['1nc1nerator11111111111111111111111111111111', SYSTEM]);
/** Programs whose accounts hold tokens for a pool, a curve or a lock, by name. An account owned by any OTHER program is still read as a program's, just without a name. */
export const PROGRAMS = Object.freeze({
  '675kPX9MHTjS2zt1qfr1NYHuzeLXfQM9H24wFSUt1Mp8': 'Raydium pool', CAMMCzo5YL8w4VFF8KVHrK22GGUsp5VTaW7grrKgrWqK: 'Raydium pool', CPMMoo8L3F4NbTegBCKVNunggL7H1ZpdTHKxQB5qKP1C: 'Raydium pool',
  whirLbMiicVdio4qvUfM5KAg6Ct8VwpYzGff3uctyCc: 'Orca pool', LBUZKhRxPF3XUpBCjp4YzTKgLccjZhTSDM9YuVaPwxo: 'Meteora pool', cpamdpZCGKUy5JxQXB4dcpGPiikHawvSWAd6mEn1sGG: 'Meteora pool', Eo7WjKq67rjJQSZxS6z3YkapzY3eMj6Xy8X5EQVn5UaB: 'Meteora pool',
  dbcij3LWUppWqq96dh6gJWwBifmcGfLSB5D4DuSMaqN: 'Meteora launch curve', '6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P': 'pump.fun curve', pAMMBay6oceH9fJKBRHGP5D4bD4sWpmSwMn52FMfXEA: 'PumpSwap pool',
  LockrWmn6K5twhz3y9w1dQERbmgSaRkfnTeTKbpofwE: 'Jupiter Lock', strmRqUCoQUgGUan5YhzUZa6KqdzwX5L6FpUxfmKg5m: 'Streamflow lock',
});
/** Addresses that hold every pool's tokens for a whole DEX: no key exists for them, and no program owns them either, so only a name tells them apart. Meteora's two are added from the SDKs' own derivation when a token is read (solana/authorities.mjs). */
export const AUTHORITIES = Object.freeze({ '5Q544fKrFoe6tsEbD7S8EmxGTJYAKtTVhAW5Q5pge4j1': 'Raydium pools', GpMZbSM2GgvTKHJirzeGfMFoaZ8UR2X7F4v8vHTvxFbL: 'Raydium pools' });
/** Where the levels turn. Percentages are of the total supply unless a line says otherwise. */
export const RULES = Object.freeze({ liqBadUsd: 1000, liqWarnUsd: 10_000, newS: 3600, youngS: 86_400, top10WarnPct: 30, top10BadPct: 50, oneWarnPct: 10, oneBadPct: 20, devWarnPct: 10, devBadPct: 20, firstWarnPct: 5, firstBadPct: 20, bundleWallets: 3,
  sellRatio: 2, sellMinUsd: 1000, dropPct: -50, pulledWarnPct: 20, pulledBadPct: 50, lockedGoodPct: 90, lockedWarnPct: 50, feeBadBps: 1000 });
/** How a token's first trades are read: the window asked of Coingecko, the rings counted inside it. */
export const FIRST = Object.freeze({ windowS: 120, narrowS: 60, blocks: 10, minuteS: 60, freshS: 180, keepS: 21_600, settledS: 600 });
export const ATTRIBUTION = Object.freeze({ text: 'Powered by Coingecko API', url: 'https://www.coingecko.com/en/api/?utm_source=ember&utm_medium=referral', covers: 'the market, the pools, the holders, the first trades and the liquidity events' });
export const DISCLAIMER = 'A reading of public data, not advice. A token with no red flags can still go to zero.';

export class LensError extends Error { constructor(message, { status = 400, code = 'LENS' } = {}) { super(message); this.name = 'LensError'; this.statusCode = status; this.code = code; } }

/** Everything that reaches outside, swappable for the tests. */
export const _deps = {
  now: () => Date.now(),
  env: () => process.env,
  /** The addresses that hold the tokens of every pool of a DEX, by name: the fixed ones, and Meteora's two as its SDKs derive them. */
  authorities: async () => { try { const A = await import('./authorities.mjs'); return { ...AUTHORITIES, [A.DBC_POOL_AUTHORITY]: 'Meteora launch curve', [A.DAMM_V2_POOL_AUTHORITY]: 'Meteora pools' }; } catch { return AUTHORITIES; } },
  /** Is there a Solana RPC on this server at all? (the demo has none, and must not load the launch engine to find out) */
  hasRpc: async () => Boolean((await import('./rpc.mjs')).rpcPrimary()),
  /** The mint account as the chain holds it (agent-tokens.mjs): program, decimals, supply, authorities, extensions. */
  chain: async mint => (await import('./agent-tokens.mjs')).onChainMint(mint),
  /** Who owns each address: Map address → { program, tokenOwner }. `program` is '' for an address with no account; `tokenOwner` is set when the address is itself a token account. One RPC call. */
  owners: async addresses => {
    const D = await import('./dbc.mjs'); const infos = await D.solanaConnection().getMultipleAccountsInfo(addresses.map(a => new PublicKey(a)));
    return new Map(addresses.map((a, i) => { const x = infos[i]; if (!x) return [a, { program: '', tokenOwner: '' }]; const program = x.owner.toBase58(); const tok = TOKEN_PROGRAMS.includes(program) && x.data.length >= 165; return [a, { program, tokenOwner: tok ? new PublicKey(x.data.subarray(32, 64)).toBase58() : '' }]; }));
  },
};

/** Coingecko's name stands beside what Coingecko sent. A server pointed at anything else (the fixture upstream of scripts/lens-smoke.mjs) says its figures are test fixtures. */
export function attribution() { let host = ''; try { host = new URL(CG.cgConfig(_deps.env()).base).host; } catch {} return /(^|\.)coingecko\.com$/i.test(host) ? ATTRIBUTION : { text: 'Test fixtures, not market data', url: '', covers: 'hand-written test data in the shapes of the Coingecko API', fixture: true, host }; }

// ---------------------------------------------------------------- what was scanned
const B58 = '[1-9A-HJ-NP-Za-km-z]'; const ADDRESS_IN = new RegExp(`(?<!${B58})${B58}{32,44}(?!${B58})`, 'g'); /* a run of 32 to 44 and no longer: a transaction signature (87 or 88) is not an address cut short */
export const isAddress = v => { const x = String(v || ''); if (!new RegExp(`^${B58}{32,44}$`).test(x)) return false; try { return new PublicKey(x).toBytes().length === 32; } catch { return false; } };
const addressesIn = text => [...String(text || '').matchAll(ADDRESS_IN)].map(m => m[0]).filter(isAddress);
/** Of the addresses found in one place, the one that is the token: the last that is not a quote (a swap link reads SOL-<mint>), else the last. */
const pickAddress = list => { const own = list.filter(a => !QUOTES.includes(a)); return own.length ? own[own.length - 1] : list[list.length - 1] || ''; };
const PARAMS = ['outputMint', 'outputCurrency', 'buy', 'mint', 'token', 'tokenAddress', 'address', 'ca', 'spl-token', 'to', 'sell', 'inputMint'];
/**
 * What a camera, a clipboard or a share handed over, as something to look up. Pure.
 *   { kind: 'address', address, hint }   a mint or a pool address ('mint' | 'pool' | '': where it was found says which to try first)
 *   { kind: 'coin', id }                 a coin page on coingecko.com
 *   { kind: 'search', query }            a ticker or a name
 *   { kind: 'none', reason }             nothing to read, and why
 */
export function parseScan(input) {
  const text = String(input ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, 600); if (!text) return { kind: 'none', text, reason: 'Nothing was scanned. Point the camera at a QR code, or paste a token address or a link.' };
  if (isAddress(text)) return { kind: 'address', text, address: text, hint: '', from: 'an address' };
  let u = null; try { u = new URL(/^[a-z][a-z0-9+.-]*:/i.test(text) ? text : /^[\w-]+(\.[\w-]+)+\//.test(text) ? `https://${text}` : ''); } catch { u = null; }
  if (u && u.protocol === 'solana:') { /* Solana Pay: solana:<recipient>?spl-token=<mint>. The token asked for is the one to read; a request for plain SOL names none */
    const mint = u.searchParams.get('spl-token') || ''; if (isAddress(mint)) return { kind: 'address', text, address: mint, hint: 'mint', from: 'a Solana Pay request' };
    return { kind: 'none', text, reason: 'That is a Solana Pay request for SOL: there is no token in it to read.' };
  }
  if (u && /^https?:$/.test(u.protocol)) {
    const host = u.hostname.toLowerCase().replace(/^www\./, ''); const path = u.pathname;
    if (/(^|\.)coingecko\.com$/.test(host)) { const m = /\/coins\/([a-z0-9-]{1,80})(?:\/|$)/i.exec(path); if (m) return { kind: 'coin', text, id: m[1].toLowerCase(), from: 'a Coingecko page' }; }
    for (const k of PARAMS) { const v = u.searchParams.get(k) || ''; const a = pickAddress(addressesIn(v)); if (a) return { kind: 'address', text, address: a, hint: /mint|token|buy|sell|currency|^ca$/i.test(k) ? 'mint' : '', from: host }; }
    const segs = path.split('/').filter(Boolean);
    for (let i = segs.length - 1; i >= 0; i--) { const a = pickAddress(addressesIn(segs[i])); if (!a) continue; const before = segs.slice(0, i).join('/').toLowerCase(); return { kind: 'address', text, address: a, hint: /(^|\/)(pools?|lp|pair|pairs|meme)$/.test(before) ? 'pool' : /(^|\/)(tokens?|coin|coins|t|swap)$/.test(before) ? 'mint' : '', from: host }; }
    const any = pickAddress(addressesIn(`${u.search}${u.hash}`)); if (any) return { kind: 'address', text, address: any, hint: '', from: host };
    return { kind: 'none', text, reason: `That link (${host}) carries no token address. Open the token's page and share that, or paste its address.` };
  }
  const found = pickAddress(addressesIn(text)); if (found) return { kind: 'address', text, address: found, hint: '', from: 'text' }; /* "CA: <address>" in a post or a message */
  const word = text.replace(/^\$/, '').trim(); if (word.length >= 2 && word.length <= 40 && /^[\p{L}\p{N} ._-]+$/u.test(word)) return { kind: 'search', text, query: word, from: 'a name' };
  return { kind: 'none', text, reason: 'No token address in that. Paste a mint address, a pool address or a link to a token.' };
}

// ---------------------------------------------------------------- small helpers
const nowS = () => Math.floor(_deps.now() / 1000);
const round = (v, d = 2) => (Number.isFinite(v) ? Math.round(v * 10 ** d) / 10 ** d : null);
const cut = a => `${String(a).slice(0, 4)}…${String(a).slice(-4)}`;
export const money = v => { const n = Number(v); if (!Number.isFinite(n)) return '$?'; const a = Math.abs(n); return `${n < 0 ? '-' : ''}$${a >= 1e9 ? `${(a / 1e9).toFixed(2)}B` : a >= 1e6 ? `${(a / 1e6).toFixed(2)}M` : a >= 10_000 ? `${(a / 1e3).toFixed(1)}K` : a >= 100 ? Math.round(a).toLocaleString('en-US') : a.toFixed(2)}`; };
export const pctText = v => { const n = Number(v); if (!Number.isFinite(n)) return '?%'; const a = Math.abs(n); return `${parseFloat(n.toFixed(a >= 10 ? 1 : a >= 0.1 ? 2 : 3))}%`; };
export const span = sec => { const x = Math.max(0, Math.floor(Number(sec) || 0)); const one = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`; return x < 90 ? one(x, 'second') : x < 5400 ? one(Math.round(x / 60), 'minute') : x < 129_600 ? one(Math.round(x / 3600), 'hour') : x < 5_184_000 ? one(Math.round(x / 86_400), 'day') : x < 63_072_000 ? one(Math.round(x / 2_592_000), 'month') : one(Math.round(x / 31_536_000), 'year'); };
const publicError = e => CG.scrub(String(e?.message || e).replace(/\b(?:https?|wss?):\/\/[^\s'"<>)]+/gi, '(an address)'));
/** A promise with a deadline: a slow source is a gap in the reading, never a reading that hangs. The request itself goes on and fills the cache for the next read. */
function bounded(p, ms, what) { let t; return Promise.race([Promise.resolve(p).finally(() => clearTimeout(t)), new Promise((_, rej) => { t = setTimeout(() => rej(new LensError(`${what} did not answer within ${ms / 1000} s`, { status: 504, code: 'SLOW' })), ms); t.unref?.(); })]); }
const settle = async (what, p, ms = 7000) => { try { return { ok: true, value: await bounded(p, ms, what) }; } catch (e) { return { ok: false, what, error: publicError(e), code: String(e?.code || ''), status: Number(e?.status || e?.statusCode || 0) }; } };
const isOnCurve = a => { try { return PublicKey.isOnCurve(new PublicKey(a).toBytes()); } catch { return true; } }; /* an address that does not parse is not shown to be a program's */
const authorityLive = v => { const x = String(v ?? '').trim().toLowerCase(); return Boolean(x) && !['no', 'none', 'null', 'false', 'disabled', 'renounced', 'revoked'].includes(x); };

// ---------------------------------------------------------------- the holders
/**
 * Coingecko's largest holders with each one named for what it is. Pure.
 *   burn      an address nobody holds the key of
 *   pool      one of the token's own pools, or an account one of the known pool, curve and lock programs holds tokens through
 *   program   any other address that is not a wallet: owned by a program, or off the ed25519 curve (no private key can exist for it)
 *   dev       the wallet Coingecko reads as the token's developer
 *   named     a wallet Coingecko has a name for (an exchange, a market maker, a treasury): shown under that name and not counted as one holder's stake
 *   wallet    everything else: an address somebody holds the key of
 * `owners` (from the chain, optional) sharpens the reading: an address owned by a program is that program's, and one that turns out to be a token account is read as its owner.
 */
export function classifyHolders(list, { pools = [], developer = '', owners = null, early = new Map(), authorities = AUTHORITIES } = {}) {
  const poolOf = new Map(pools.filter(p => p?.address).map(p => [p.address, p.dexName || p.dex || 'pool']));
  return (list || []).map(h => {
    const o = owners?.get?.(h.address) || null; const address = o?.tokenOwner || h.address; const oo = o?.tokenOwner ? null : o; const generic = !h.label || /^wallet\s*#?\d*$/i.test(h.label);
    let kind = 'wallet', label = generic ? '' : h.label;
    if (BURN.has(address)) { kind = 'burn'; label = 'Burn address'; }
    else if (poolOf.has(address)) { kind = 'pool'; label = `${poolOf.get(address)} pool`.replace(/ pool pool$/i, ' pool'); }
    else if (authorities[address]) { kind = 'pool'; label = authorities[address]; }
    else if (oo?.program && PROGRAMS[oo.program]) { kind = 'pool'; label = PROGRAMS[oo.program]; }
    else if (oo?.program && oo.program !== SYSTEM) { kind = 'program'; label ||= 'A program account'; }
    else if (!isOnCurve(address)) { kind = 'program'; label ||= 'A program address'; }
    else if (developer && address === developer) { kind = 'dev'; label = 'Developer'; }
    else if (label) kind = 'named';
    const e = early.get(address);
    return { rank: h.rank, wallet: address, pct: h.pct, usd: h.usd, amount: h.amount, kind, label, early: Boolean(e), ...(e ? { earlyBlock: e.block } : {}), ...(h.realizedUsd !== null || h.unrealizedUsd !== null ? { realizedUsd: h.realizedUsd, unrealizedUsd: h.unrealizedUsd, buys: h.buys, sells: h.sells } : {}) };
  });
}
/** What the wallets among them hold: the ten largest together, and the largest alone. Pure. */
export function concentration(rows) {
  const wallets = (rows || []).filter(r => (r.kind === 'wallet' || r.kind === 'dev') && Number.isFinite(r.pct)).sort((a, b) => b.pct - a.pct); const top = wallets.slice(0, 10);
  return { wallets: wallets.length, top10WalletPct: round(top.reduce((s, r) => s + r.pct, 0), 2), largest: top[0] ? { wallet: top[0].wallet, pct: top[0].pct, kind: top[0].kind } : null, leftOutPct: round((rows || []).filter(r => r.kind !== 'wallet' && r.kind !== 'dev').reduce((s, r) => s + (Number(r.pct) || 0), 0), 2) };
}

// ---------------------------------------------------------------- who got in first
/**
 * A token's first trades, read ring by ring. Pure. `trades` are oldest first (coingecko.mjs hands them over so) and carry their block,
 * which on Solana is the slot. The rings, each inside the next:
 *   block      the first block that traded at all (a bundle lands here: several wallets, one block)
 *   blocks10   that block and the nine after it (a few seconds: the snipers)
 *   minute     the first sixty seconds
 * A source that sent no block numbers is read by the second instead (`unit: 'second'`), and says so.
 */
export function sliceFirst(trades, { openedAt = 0 } = {}) {
  const list = (trades || []).filter(t => t && (t.side === 'buy' || t.side === 'sell') && Number.isFinite(t.at)); if (!list.length) return null;
  const byBlock = list.every(t => Number.isFinite(t.block)); const t0 = list[0]; const off = t => (byBlock ? t.block - t0.block : t.at - t0.at); const near = byBlock ? FIRST.blocks : 4;
  const ringOf = pred => { const rows = list.filter(pred); const buys = rows.filter(t => t.side === 'buy'); return { trades: rows.length, buys: buys.length, sells: rows.length - buys.length, wallets: new Set(buys.map(t => t.wallet).filter(Boolean)).size, tokens: buys.reduce((s, t) => s + (t.tokens || 0), 0), usd: round(buys.reduce((s, t) => s + (t.usd || 0), 0), 2) }; };
  const by = new Map();
  for (const t of list) { if (!t.wallet) continue; const inRing = off(t) < near; let w = by.get(t.wallet); if (!w) { if (!inRing || t.side !== 'buy') continue; w = { wallet: t.wallet, block: off(t), buys: 0, tokens: 0, usd: 0, sold: 0 }; by.set(t.wallet, w); }
    if (t.side === 'sell') w.sold += t.tokens || 0; else if (inRing) { w.buys++; w.tokens += t.tokens || 0; w.usd += t.usd || 0; } }
  const wallets = [...by.values()].sort((a, b) => a.block - b.block || b.tokens - a.tokens);
  return { unit: byBlock ? 'block' : 'second', block: byBlock ? t0.block : null, firstTradeAt: t0.at, openedAt: openedAt > 0 ? Math.min(openedAt, t0.at) : t0.at, secondsAfterOpen: openedAt > 0 ? Math.max(0, t0.at - openedAt) : null,
    rings: { block: ringOf(t => off(t) === 0), blocks10: ringOf(t => off(t) < near), minute: ringOf(t => t.at - t0.at <= FIRST.minuteS) }, wallets: wallets.slice(0, 60), walletCount: wallets.length, firstBlockWallets: wallets.filter(w => w.block === 0).length };
}
/** The slice against today: each ring as a share of the supply, and which of the first wallets are among the largest holders now. Pure. `all` keeps every wallet of the slice (the holders' list marks them). */
export function crossFirst(slice, { supply = 0, holders = [], developer = '' } = {}) {
  if (!slice) return null; const share = v => (supply > 0 ? round(v / supply * 100, 3) : null); const holds = new Map((holders || []).map(h => [h.wallet || h.address, h]));
  const wallets = slice.wallets.map(w => { const h = holds.get(w.wallet); return { wallet: w.wallet, block: w.block, buys: w.buys, tokens: w.tokens, pctSupply: share(w.tokens), usd: round(w.usd, 2), soldPct: w.tokens > 0 ? round(Math.min(1, w.sold / w.tokens) * 100, 1) : 0, holdsPct: h && Number.isFinite(h.pct) ? h.pct : null, dev: Boolean(developer && w.wallet === developer) }; });
  const still = wallets.filter(w => w.holdsPct !== null); const firstBlock = wallets.filter(w => w.block === 0);
  return { ...slice, rings: Object.fromEntries(Object.entries(slice.rings).map(([k, r]) => [k, { ...r, pctSupply: share(r.tokens) }])), wallets: wallets.slice(0, 12), all: wallets, devInFirstBlock: firstBlock.some(w => w.dev),
    stillHolding: { wallets: still.length, pctSupply: round(still.reduce((s, w) => s + w.holdsPct, 0), 2), ofFirstBlock: firstBlock.filter(w => w.holdsPct !== null).length } };
}
export const readFirst = (trades, opts = {}) => crossFirst(sliceFirst(trades, opts), opts);
const firstCache = new Map();
/** Fetch a token's first trades and slice them. Never throws: what could not be read is a `status` with a `note`. The slice of a settled token never changes, so it is kept for hours; who still holds is crossed in on every read. */
async function firstTrades(mint, openedAt) {
  const now = nowS(); const pages = Math.max(1, Math.min(10, Number(_deps.env().LENS_FIRST_PAGES) || 4)); const hit = firstCache.get(mint); if (hit && now - hit.at < hit.ttl) return hit.value;
  if (!(openedAt > 0)) return { status: 'unknown', source: 'Coingecko', note: 'Coingecko lists no pool with an opening time for this token, so its first trades cannot be found.' };
  let r, covered; const age = now - openedAt; const quick = { timeoutMs: 6000, retries: 1 };
  try {
    if (age < FIRST.freshS) { r = await CG.tokenTrades(mint, { pages, ...quick }); covered = { from: openedAt, to: now }; } /* a token this young has its whole life in the latest trades, and a range window may not end ahead of the clock */
    else {
      r = await CG.tokenTradesRange(mint, { from: openedAt, to: openedAt + FIRST.windowS, pages, ...quick }); covered = { from: r.from, to: r.to };
      if (!r.complete && r.order !== 'asc') { const n = await CG.tokenTradesRange(mint, { from: openedAt, to: openedAt + FIRST.narrowS, pages, ...quick }); if (n.complete || n.order === 'asc') { r = n; covered = { from: n.from, to: n.to }; } } /* more trades than the pages hold, newest first: the first seconds are not in hand. One narrower try */
    }
  } catch (e) { return { status: 'unavailable', source: 'Coingecko', note: `The first trades could not be read: ${publicError(e)}` }; }
  let value;
  if (!r.complete && r.order !== 'asc') value = { status: 'busy', source: 'Coingecko', covered: { ...covered, trades: r.trades.length, complete: false }, note: `Its first minute holds more than ${r.trades.length.toLocaleString('en-US')} trades: too many to single out the first block from here.` };
  else { const slice = sliceFirst(r.trades, { openedAt });
    value = slice ? { status: 'ok', source: 'Coingecko', slice, covered: { ...covered, trades: r.trades.length, complete: r.complete } } : { status: 'none', source: 'Coingecko', covered: { ...covered, trades: 0, complete: true }, note: age < FIRST.freshS ? 'No trade yet.' : `Coingecko holds no trade from this token's first ${span(covered.to - covered.from)}: its history may start later than the token did.` }; }
  if (firstCache.size > 400) firstCache.clear(); firstCache.set(mint, { at: now, value, ttl: value.status === 'ok' && r.complete && age > FIRST.settledS ? FIRST.keepS : 60 }); return value;
}
/** The same reading for an Ember coin, from the record Ember itself took of the coin's creation block (solana/block0.mjs). Pure. */
export function firstFromBlock0(b, { holders = [] } = {}) {
  if (!b || b.state !== 'ready') return { status: b?.state === 'pending' ? 'pending' : 'unknown', source: 'Ember', note: b?.state === 'pending' ? 'Ember is still reading this coin\'s creation block.' : 'Ember holds no record of this coin\'s creation block.' };
  const holds = new Map((holders || []).map(h => [h.wallet || h.address, h])); const ring = { trades: b.swaps, buys: b.buys, sells: b.sells, wallets: b.buyers, tokens: b.base, pctSupply: round(b.supplyPct, 3), usd: round(b.quoteUsd, 2) };
  const wallets = (b.wallets || []).filter(w => w.buys > 0).map(w => { const h = holds.get(w.wallet); return { wallet: w.wallet, block: 0, buys: w.buys, tokens: w.base, pctSupply: round(w.supplyPct, 3), usd: null, soldPct: 0, holdsPct: h && Number.isFinite(h.pct) ? h.pct : null, dev: Boolean(w.creator), paid: w.fee }; });
  const still = wallets.filter(w => w.holdsPct !== null);
  return { status: 'ok', source: 'Ember', unit: 'block', block: b.slot, firstTradeAt: b.at, openedAt: b.at, secondsAfterOpen: 0, rings: { block: ring }, wallets: wallets.slice(0, 12), all: wallets, walletCount: wallets.length, firstBlockWallets: wallets.length, devInFirstBlock: wallets.some(w => w.dev),
    stillHolding: { wallets: still.length, pctSupply: round(still.reduce((s, w) => s + w.holdsPct, 0), 2), ofFirstBlock: still.length }, taxed: Boolean(b.on), taxPct: b.on ? b.feeBps / 100 : null, feesPaid: b.fees?.total ?? null, feesPaidUsd: round(b.fees?.totalUsd, 2), quoteTicker: b.quoteTicker || '', final: Boolean(b.final),
    covered: { from: b.at, to: b.at, trades: b.swaps, complete: Boolean(b.complete) } };
}

// ---------------------------------------------------------------- the liquidity that went in and out
/** Coingecko's liquidity events for the main pool, summed over the last day. Pure. */
export function readLiquidity(ev, { reserveUsd = null, now = nowS() } = {}) {
  if (!ev) return null; if (!ev.covered) return { covered: false, events: [], note: 'Coingecko keeps liquidity events for PumpSwap and Meteora DAMM v2 pools only: this token\'s main pool is on neither.' };
  const day = ev.events.filter(e => now - e.at <= 86_400); const sum = k => round(day.filter(e => e.kind === k).reduce((s, e) => s + (e.usd || 0), 0), 2); const removed = sum('remove'), added = sum('add');
  return { covered: true, removed24hUsd: removed, added24hUsd: added, removedVsNowPct: reserveUsd > 0 ? round(removed / reserveUsd * 100, 1) : null, events: [...ev.events].sort((a, b) => b.at - a.at).slice(0, 8).map(e => ({ kind: e.kind, at: e.at, usd: e.usd, wallet: e.wallet, tx: e.tx })) };
}

// ---------------------------------------------------------------- the findings and the verdict
const ORDER = { bad: 0, warn: 1, good: 2, info: 3 };
/**
 * Every fact worth a line, with its level and its source. Pure: `f` is what the sources sent, each part null when it was not read.
 *   bad    a red flag: something that can take the money, or already did
 *   warn   something to weigh before a buy
 *   good   a check that came back clean
 *   info   a fact with no judgement in it
 */
export function buildFindings(f) {
  const out = []; const add = (id, level, title, text, source) => out.push({ id, level, title, text, source }); const { token = {}, market = {}, chain, info, main, holders, conc, first, liquidity, ember } = f; const now = f.now ?? nowS();
  const listed = Boolean(token.coingeckoId); const soft = listed ? 'warn' : 'bad'; /* an issuer that can mint or freeze is how a stablecoin or a tokenized share works, and a trap on a coin nobody vouches for */
  if (info && (info.honeypot === true || /^(true|yes)$/i.test(String(info.honeypot)))) add('honeypot', 'bad', 'Flagged as a honeypot', 'Coingecko flags this token as a honeypot: a buyer may not be able to sell.', 'Coingecko');
  else if (info && info.honeypot === false) add('honeypot', 'good', 'Not flagged as a honeypot', 'Coingecko\'s honeypot check found nothing.', 'Coingecko');
  if (chain) {
    if (chain.nonTransferable) add('nontransferable', 'bad', 'Cannot be sold', 'The token is non-transferable: it cannot be sent or sold.', 'Solana');
    if (chain.frozenByDefault) add('frozen', 'bad', 'New holders start frozen', 'A new token account starts frozen: the issuer must thaw yours before you can sell.', 'Solana');
    if (chain.permanentDelegate) add('delegate', 'bad', 'Someone can move your tokens', `A permanent delegate (${cut(chain.permanentDelegate)}) can move or burn this token from any wallet.`, 'Solana');
    if (chain.hook) add('hook', 'bad', 'Transfers run extra code', `Every transfer runs a hook program (${cut(chain.hook)}) that can refuse it. Ember does not trade hook tokens.`, 'Solana');
    const fee = Number(chain.transferFee?.bps || 0); if (fee > 0) add('transferfee', fee >= RULES.feeBadBps ? 'bad' : 'warn', `${fee / 100}% fee on every transfer`, `The token takes ${fee / 100}% of every transfer and of every leg of a swap.`, 'Solana');
    if (chain.mintAuthority) add('mint', soft, 'More supply can be minted', `A mint authority is live (${cut(chain.mintAuthority)}): new tokens can be created at any time.`, 'Solana'); else add('mint', 'good', 'Supply is fixed', 'No mint authority: nobody can create more.', 'Solana');
    if (chain.freezeAuthority) add('freeze', soft, 'Holders can be frozen', `A freeze authority is live (${cut(chain.freezeAuthority)}): the issuer can freeze any wallet's balance.`, 'Solana'); else add('freeze', 'good', 'Nobody can freeze a holder', 'No freeze authority.', 'Solana');
  } else if (info) { /* no RPC on this server: Coingecko's own reading of the two authorities stands in, and says it is Coingecko's */
    if (info.mintAuthority !== null) { if (authorityLive(info.mintAuthority)) add('mint', soft, 'More supply can be minted', 'Coingecko reads a live mint authority: new tokens can be created.', 'Coingecko'); else add('mint', 'good', 'Supply is fixed', 'Coingecko reads no mint authority.', 'Coingecko'); }
    if (info.freezeAuthority !== null) { if (authorityLive(info.freezeAuthority)) add('freeze', soft, 'Holders can be frozen', 'Coingecko reads a live freeze authority: the issuer can freeze a balance.', 'Coingecko'); else add('freeze', 'good', 'Nobody can freeze a holder', 'Coingecko reads no freeze authority.', 'Coingecko'); }
  }
  const curve = ember && !ember.graduated ? { pct: ember.progressPct, where: 'Ember' } : market.launchpad && !market.launchpad.completed ? { pct: market.launchpad.graduationPct, where: 'its launchpad' } : null;
  if (curve) add('curve', 'info', 'Still on its launch curve', `It trades against a bonding curve on ${curve.where}${Number.isFinite(curve.pct) ? `, ${pctText(curve.pct)} of the way to graduating into a pool` : ''}.`, curve.where === 'Ember' ? 'Ember' : 'Coingecko');
  else if (Number.isFinite(market.liquidityUsd)) { const L = market.liquidityUsd; const where = market.poolCount > 1 ? `across ${market.poolCount} pools${main?.dexName ? `, the deepest on ${main.dexName}` : ''}` : `in its pool${main?.dexName ? ` on ${main.dexName}` : ''}`;
    if (L < RULES.liqBadUsd) add('liquidity', 'bad', 'Almost no liquidity', `Only ${money(L)} sits ${where}: a sale of any size will crash the price or fail.`, 'Coingecko');
    else if (L < RULES.liqWarnUsd) add('liquidity', 'warn', 'Thin liquidity', `${money(L)} sits ${where}: expect the price to move against you, and keep sizes small.`, 'Coingecko');
    else add('liquidity', 'good', `${money(L)} of liquidity`, `${money(L)} sits ${where}.`, 'Coingecko'); }
  if (main && Number.isFinite(main.lockedPct) && !curve) {
    if (main.lockedPct >= RULES.lockedGoodPct) add('locked', 'good', 'Liquidity is locked', `${pctText(main.lockedPct)} of the main pool's liquidity is locked or burned.`, 'Coingecko');
    else if (main.lockedPct < RULES.lockedWarnPct) add('locked', 'warn', 'Liquidity can be withdrawn', main.lockedPct > 0 ? `Only ${pctText(main.lockedPct)} of the main pool's liquidity is locked: whoever provided the rest can take it out.` : 'None of the main pool\'s liquidity is locked: whoever provided it can take it out.', 'Coingecko');
    else add('locked', 'info', `${pctText(main.lockedPct)} of liquidity locked`, `${pctText(main.lockedPct)} of the main pool's liquidity is locked.`, 'Coingecko'); }
  if (liquidity?.covered && Number.isFinite(liquidity.removedVsNowPct) && liquidity.removed24hUsd > 0) {
    if (liquidity.removedVsNowPct >= RULES.pulledBadPct) add('pulled', 'bad', 'Liquidity was pulled', `${money(liquidity.removed24hUsd)} left the main pool in the last 24 hours, against ${money(market.mainReserveUsd)} in it now.`, 'Coingecko');
    else if (liquidity.removedVsNowPct >= RULES.pulledWarnPct) add('pulled', 'warn', 'Liquidity is leaving', `${money(liquidity.removed24hUsd)} left the main pool in the last 24 hours (${pctText(liquidity.removedVsNowPct)} of what is in it now).`, 'Coingecko'); }
  if (market.openedAt > 0) { const age = Math.max(0, now - market.openedAt);
    if (age < RULES.newS) add('age', 'warn', 'Brand new', `Its first pool opened ${span(age)} ago: there is almost no history to judge it by.`, ember ? 'Ember' : 'Coingecko');
    else if (age < RULES.youngS) add('age', 'warn', 'Less than a day old', `Its first pool opened ${span(age)} ago.`, ember ? 'Ember' : 'Coingecko');
    else add('age', 'info', `Trading for ${span(age)}`, `Its first pool opened ${span(age)} ago.`, ember ? 'Ember' : 'Coingecko'); }
  if (conc && holders?.length) { const t = conc.top10WalletPct; const tail = `${conc.leftOutPct > 0 ? ` Pools, program accounts and named addresses (${pctText(conc.leftOutPct)}) are left out.` : ''}${Number.isFinite(market.holders) ? ` ${Math.round(market.holders).toLocaleString('en-US')} holders in all.` : ''}`;
    if (t >= RULES.top10BadPct) add('holders', 'bad', `Ten wallets hold ${pctText(t)}`, `The ten largest wallets hold ${pctText(t)} of the supply: any one of them selling moves the price.${tail}`, 'Coingecko');
    else if (t >= RULES.top10WarnPct) add('holders', 'warn', `Ten wallets hold ${pctText(t)}`, `The ten largest wallets hold ${pctText(t)} of the supply.${tail}`, 'Coingecko');
    else add('holders', 'good', 'Holders are spread out', `The ten largest wallets hold ${pctText(t)} of the supply.${tail}`, 'Coingecko');
    const one = conc.largest; if (one && one.kind !== 'dev' && one.pct >= RULES.oneWarnPct) add('whale', one.pct >= RULES.oneBadPct ? 'bad' : 'warn', `One wallet holds ${pctText(one.pct)}`, `The largest wallet (${cut(one.wallet)}) holds ${pctText(one.pct)} of the supply on its own.`, 'Coingecko'); }
  if (info?.developer && Number.isFinite(info.developerPct)) { const d = info.developerPct;
    if (d >= RULES.devWarnPct) add('dev', d >= RULES.devBadPct ? 'bad' : 'warn', `The developer holds ${pctText(d)}`, `The wallet Coingecko reads as the developer (${cut(info.developer)}) still holds ${pctText(d)} of the supply.`, 'Coingecko');
    else add('dev', 'info', d > 0 ? `The developer holds ${pctText(d)}` : 'The developer holds none', d > 0 ? `The developer's wallet (${cut(info.developer)}) holds ${pctText(d)} of the supply.` : `The developer's wallet (${cut(info.developer)}) holds none of the supply now.`, 'Coingecko'); }
  if (first?.status === 'ok') { const r = first.rings.block; const p = r.pctSupply; const unit = first.unit === 'second' ? 'second' : 'block'; const who = `${r.wallets} wallet${r.wallets === 1 ? '' : 's'}`; const share = Number.isFinite(p) ? `${pctText(p)} of the supply` : `${money(r.usd)} of the token`;
    const k = first.stillHolding.ofFirstBlock, of = first.firstBlockWallets; const still = !holders?.length || !of ? '' : of === 1 ? (k ? ' It is still among the largest holders.' : ' It is not among the largest holders now.') : k === of ? ' All of them are still among the largest holders.' : k ? ` ${k} of them ${k === 1 ? 'is' : 'are'} still among the largest holders.` : ' None of them is among the largest holders now.';
    if (first.source === 'Ember') {
      if (!r.buys) add('first', 'good', 'Nobody bought in block 0', 'Ember recorded the coin\'s creation block: not one buy in it.', 'Ember');
      else if (first.taxed) add('first', Number.isFinite(p) && p >= RULES.firstBadPct ? 'warn' : 'info', `Block 0 buyers paid ${first.taxPct}%`, `${who} bought ${share} in the creation block, and ${first.taxPct}% of what they spent went to the coin as a fee.${still}`, 'Ember');
      else add('first', Number.isFinite(p) && p >= RULES.firstBadPct ? 'bad' : Number.isFinite(p) && p >= RULES.firstWarnPct || r.wallets >= RULES.bundleWallets ? 'warn' : 'info', `${who} bought in block 0`, `${who} bought ${share} in the creation block.${still}`, 'Ember');
    } else if (!r.buys) add('first', 'good', `No buy in the first ${unit}`, `The first ${unit} that traded holds no buy.`, 'Coingecko');
    else { const dev = !first.devInFirstBlock ? '' : r.wallets === 1 ? ' It is the developer\'s wallet.' : ' The developer\'s wallet is one of them.'; const head = r.wallets >= RULES.bundleWallets ? `A bundle got in first: ${who}, one ${unit}` : `${Number.isFinite(p) ? pctText(p) : money(r.usd)} bought in the first ${unit}`;
      const level = Number.isFinite(p) && p >= RULES.firstBadPct ? 'bad' : (Number.isFinite(p) && p >= RULES.firstWarnPct) || r.wallets >= RULES.bundleWallets ? 'warn' : 'good';
      add('first', level, level === 'good' ? `Small first ${unit}` : head, `${who} bought ${share} in the first ${unit} that traded${Number.isFinite(first.secondsAfterOpen) ? `, ${first.secondsAfterOpen <= 1 ? 'the moment the pool opened' : `${span(first.secondsAfterOpen)} after the pool opened`}` : ''}.${dev}${still}`, 'Coingecko'); }
  }
  if (main?.buyUsd && main?.sellUsd && Number.isFinite(main.buyUsd.h1) && Number.isFinite(main.sellUsd.h1) && main.buyUsd.h1 + main.sellUsd.h1 >= RULES.sellMinUsd && main.sellUsd.h1 >= RULES.sellRatio * Math.max(1, main.buyUsd.h1))
    add('pressure', 'warn', 'Sellers are ahead', `${money(main.sellUsd.h1)} sold against ${money(main.buyUsd.h1)} bought in the main pool over the last hour.`, 'Coingecko');
  if (Number.isFinite(market.change?.h24) && market.change.h24 <= RULES.dropPct) add('drop', 'warn', `Down ${pctText(Math.abs(market.change.h24))} in a day`, `The price fell ${pctText(Math.abs(market.change.h24))} over the last 24 hours.`, 'Coingecko');
  if (!curve && main && main.idle24h) add('idle', 'warn', 'No trade in 24 hours', 'Nobody traded this token in its main pool over the last day: a sale may find no buyer.', 'Coingecko');
  if (ember) { add('ember', 'info', 'An Ember coin', `Launched on Ember${ember.module?.label ? `: every trade pays ${ember.feePct}% into ${ember.module.label}` : ''}.`, 'Ember');
    const sh = ember.shieldNow; if (sh?.active && Number(sh.feeBps) > Number(ember.feePct) * 100) add('shield', 'warn', `A buy now pays ${Number(sh.feeBps) / 100}%`, `The coin's Sniper Shield is on: the fee is ${Number(sh.feeBps) / 100}% this minute and falls to ${ember.feePct}%${sh.endsAt > now ? ` in ${span(sh.endsAt - now)}` : ''}.`, 'Ember'); }
  if (listed) add('listed', 'good', 'Listed on Coingecko', `Coingecko tracks this token (${token.coingeckoId}).`, 'Coingecko');
  if (info && Number.isFinite(info.gtScore)) add('score', 'info', `GeckoTerminal score ${Math.round(info.gtScore)}`, `GeckoTerminal scores the token ${round(info.gtScore, 1)}${info.gtScoreDetails && ['pool', 'transaction', 'holders'].every(k => Number.isFinite(info.gtScoreDetails[k])) ? ` (pool ${Math.round(info.gtScoreDetails.pool)}, trades ${Math.round(info.gtScoreDetails.transaction)}, holders ${Math.round(info.gtScoreDetails.holders)})` : ''}.`, 'Coingecko');
  return out.map((x, i) => ({ ...x, i })).sort((a, b) => ORDER[a.level] - ORDER[b.level] || a.i - b.i).map(({ i, ...x }) => x);
}
/** The findings counted. A reading with too little in it is not called clean. Pure. */
export function verdictOf(findings, gaps = []) {
  const n = l => findings.filter(x => x.level === l).length; const bad = n('bad'), warn = n('warn'), good = n('good'); const has = id => findings.some(x => x.id === id);
  const blind = !(has('mint') && (has('liquidity') || has('curve')) && has('holders')); /* the three a reading stands on: the authorities, the way out, who holds it */
  const level = bad ? 'bad' : warn ? 'warn' : blind ? 'unknown' : 'good'; const plural = (k, one, many) => (k === 1 ? one : many.replace('#', String(k)));
  const headline = level === 'bad' ? plural(bad, 'One red flag', '# red flags') : level === 'warn' ? plural(warn, 'One thing to weigh', '# things to weigh') : level === 'good' ? 'No red flags found' : 'Too little to go on';
  const lead = findings.filter(x => x.level === (bad ? 'bad' : 'warn')).slice(0, 2).map(x => x.title);
  const summary = level === 'unknown' ? `Parts of this token could not be read${gaps.length ? ` (${gaps.length} missing)` : ''}: no verdict without them.` : level === 'good' ? `${good} checks came back clean${gaps.length ? `, ${gaps.length} could not be read` : ''}.` : `${lead.join('. ')}.${bad && warn ? ` ${plural(warn, 'One more thing', '# more things')} to weigh.` : ''}`;
  return { level, headline, summary, counts: { bad, warn, good, info: n('info'), gaps: gaps.length }, incomplete: blind || gaps.length > 0, note: DISCLAIMER };
}

// ---------------------------------------------------------------- one token, read
const views = new Map(); const inflight = new Map();
/** Forget every reading (tests). */
export function lensReset() { views.clear(); inflight.clear(); firstCache.clear(); }
const gapOf = (r, what, known = '') => (r.ok ? '' : r.status === 404 ? known || `Coingecko has no ${what} for this token.` : `${what[0].toUpperCase()}${what.slice(1)} could not be read: ${r.error}`);
/**
 * Read one token by its mint. `ctx.ember(q)` answers { coin, block0 } for a coin launched on Ember (or null), `ctx.demo` marks a demo server.
 * `pre` carries what resolving the scan already read, so nothing is asked twice.
 */
export async function lensFor(mint, ctx = {}, pre = {}) {
  const ttl = Math.max(5, Math.min(600, Number(_deps.env().LENS_CACHE_SEC) || 45)) * 1000; const hit = views.get(mint); if (hit && _deps.now() - hit.at < ttl) return { ...hit.view, cached: true };
  if (inflight.has(mint)) return inflight.get(mint);
  const run = readToken(mint, ctx, pre).then(view => { if (views.size > 600) views.clear(); views.set(mint, { at: _deps.now(), view }); return view; }).finally(() => inflight.delete(mint));
  inflight.set(mint, run); return run;
}
async function readToken(mint, ctx, pre) {
  if (!CG.cgConfig(_deps.env()).configured) throw new CG.CgError('COINGECKO_API_KEY is not set on this server', { status: 503, code: 'NO_KEY' });
  const rpc = await _deps.hasRpc().catch(() => false); const quick = { timeoutMs: 6000, retries: 1 };
  const [multiR, infoR, poolsR, holdersR, chainR, emberR] = await Promise.all([
    settle('the token', pre.multi ? Promise.resolve(pre.multi) : CG.tokensMulti([mint], quick)), settle('token info', CG.tokenInfo(mint, quick)), settle('the pools', CG.tokenPools(mint, quick)),
    settle('the holders', CG.topHolders(mint, { holders: 40, pnl: true, ...quick })), rpc ? settle('the mint account', pre.chain ? Promise.resolve(pre.chain) : _deps.chain(mint), 4000) : Promise.resolve({ ok: false, skipped: true }), settle('the Ember record', (async () => (ctx.ember ? ctx.ember(mint) : null))(), 4000)]);
  for (const r of [multiR, infoR, poolsR, holdersR]) if (!r.ok && (r.code === 'NO_KEY' || r.status === 401 || r.status === 403)) throw new CG.CgError(r.error, { status: r.status || 503, code: r.code || 'UPSTREAM' }); /* no key, or a key the plan refuses: nothing to read at all */
  const tok = multiR.ok ? multiR.value.tokens.get(mint) || null : null; const info = infoR.ok ? infoR.value : null; const chain = chainR.ok ? chainR.value : null; const em = emberR.ok ? emberR.value : null; const ember = em?.coin || null;
  const pools = (poolsR.ok ? poolsR.value.pools : []).concat((tok?.pools || []).filter(p => !(poolsR.ok ? poolsR.value.pools : []).some(x => x.address === p.address)));
  if (!tok && !info && !pools.length && !chain && !ember) throw new LensError('Nothing answers to that address as a token: Coingecko does not list it and this server could not read it on chain.', { status: 404, code: 'UNKNOWN_TOKEN' });
  const deepest = [...pools].sort((a, b) => (b.reserveUsd || 0) - (a.reserveUsd || 0))[0] || null; const mainAddr = deepest?.address || pre.pool || '';
  const opened = pools.map(p => p.createdAt).filter(x => x > 0); const openedAt = ember?.createdAt > 0 ? ember.createdAt : opened.length ? Math.min(...opened) : 0;
  const decimals = chain?.decimals ?? tok?.decimals ?? info?.decimals ?? null; const topList = holdersR.ok ? holdersR.value.holders : [];
  const supply = (() => { if (chain && Number.isFinite(decimals)) { const v = Number(chain.supply) / 10 ** decimals; if (v > 0) return v; } const h = topList.find(x => x.amount > 0 && x.pct > 0); if (h) return h.amount / (h.pct / 100); return tok?.fdvUsd > 0 && tok?.priceUsd > 0 ? tok.fdvUsd / tok.priceUsd : 0; })();
  const block0 = em?.block0 || null; const useRecord = Boolean(ember && block0 && block0.state !== 'none'); const holderFacts = { supply, holders: topList.map(h => ({ wallet: h.address, pct: h.pct })), developer: info?.developer || ember?.creator || '' };
  const [detailR, liqR, firstV, ownersR] = await Promise.all([
    mainAddr ? settle('the main pool', CG.poolDetail(mainAddr, mint, { quotes: QUOTES, ...quick })) : Promise.resolve({ ok: false, skipped: true }), mainAddr ? settle('the liquidity events', CG.poolLiquidityEvents(mainAddr, quick)) : Promise.resolve({ ok: false, skipped: true }),
    useRecord ? Promise.resolve(firstFromBlock0(block0, holderFacts)) : tok || pools.length ? bounded(firstTrades(mint, openedAt), 14_000, 'the first trades').then(v => (v.slice ? (({ slice, ...rest }) => ({ ...rest, ...crossFirst(slice, holderFacts) }))(v) : v)).catch(e => ({ status: 'unavailable', source: 'Coingecko', note: publicError(e) })) : Promise.resolve({ status: 'unknown', source: 'Coingecko', note: 'Coingecko lists no trade for this token.' }),
    rpc && topList.length ? settle('the holders\' accounts', _deps.owners(topList.slice(0, 40).map(h => h.address)), 3500) : Promise.resolve({ ok: false, skipped: true })]);
  const main = detailR.ok ? detailR.value.pool : pools.find(p => p.address === mainAddr) || null; const { all: everyFirst = [], ...first } = firstV; const early = new Map(everyFirst.map(w => [w.wallet, w]));
  const holderRows = classifyHolders(topList, { pools, developer: holderFacts.developer, owners: ownersR.ok ? ownersR.value : null, early, authorities: await _deps.authorities() }); const conc = holderRows.length ? concentration(holderRows) : null;
  const liquidityUsd = tok?.reserveUsd ?? (pools.length ? pools.reduce((s, p) => s + (p.reserveUsd || 0), 0) : null); const liquidity = liqR.ok ? readLiquidity(liqR.value, { reserveUsd: main?.reserveUsd ?? null }) : null;
  const token = { mint, symbol: tok?.symbol || info?.symbol || ember?.symbol || main?.token?.symbol || '', name: tok?.name || info?.name || ember?.name || main?.token?.name || '', decimals, image: info?.image || tok?.image || ember?.image || main?.token?.image || '', coingeckoId: tok?.coingeckoId || info?.coingeckoId || '', verified: Boolean(info?.gtVerified), program: chain?.program || '',
    description: info?.description || ember?.description || '', websites: (info?.websites || []).slice(0, 3), twitter: info?.twitter || '', telegram: info?.telegram || '', categories: (info?.categories || []).slice(0, 4) };
  const market = { priceUsd: tok?.priceUsd ?? main?.priceUsd ?? ember?.priceUsd ?? null, marketCapUsd: tok?.marketCapUsd ?? tok?.fdvUsd ?? ember?.marketCapUsd ?? null, fdvUsd: tok?.fdvUsd ?? null, liquidityUsd, mainReserveUsd: main?.reserveUsd ?? null, volume24hUsd: tok?.volume24hUsd ?? main?.volumeUsd?.h24 ?? ember?.volume24hUsd ?? null,
    change: main?.priceChangePct || null, holders: info?.holders ?? ember?.holders ?? null, poolCount: pools.length, openedAt, launchpad: info?.launchpad || main?.launchpad || null, score: info?.gtScore ?? null, supply: supply > 0 ? supply : null,
    tx: main ? CG.txForToken(main) : null, buyUsd: main?.buyUsd || null, sellUsd: main?.sellUsd || null };
  const gaps = [];
  if (!tok && !pools.length) gaps.push(ember ? 'Coingecko has not indexed this coin yet: the market figures are Ember\'s own, and its holders and trades are not read.' : 'Coingecko lists no market for this token: there may be nowhere to sell it.');
  else { const g = [gapOf(infoR, 'token info'), gapOf(holdersR, 'the holders', 'Coingecko has no holders list for this token yet.'), mainAddr && !detailR.ok && !detailR.skipped ? gapOf(detailR, 'the main pool') : '', mainAddr && !liqR.ok && !liqR.skipped ? gapOf(liqR, 'the liquidity events') : ''].filter(Boolean); gaps.push(...g); }
  if (!chain) gaps.push(rpc ? `The mint account could not be read on chain: ${chainR.error || 'no answer'}` : 'This server has no Solana RPC: the authorities are Coingecko\'s reading, and the Token-2022 extensions are not checked.');
  if (['unavailable', 'busy', 'unknown', 'pending'].includes(first.status) && first.note) gaps.push(first.note);
  const findings = buildFindings({ token, market, chain, info, main, holders: holderRows, conc, first, liquidity, ember, now: nowS() }); const verdict = verdictOf(findings, gaps);
  const tradable = !(chain?.hook || chain?.nonTransferable);
  return { ok: true, ...(ctx.demo ? { demo: true } : {}), token, market,
    pools: [...pools].sort((a, b) => (b.reserveUsd || 0) - (a.reserveUsd || 0)).slice(0, 6).map(p => ({ address: p.address, name: p.name, dex: p.dexName || p.dex, reserveUsd: p.reserveUsd, volume24hUsd: p.volumeUsd?.h24 ?? null, createdAt: p.createdAt, main: p.address === mainAddr })),
    mainPool: main ? { address: main.address, name: main.name, dex: main.dexName || main.dex, reserveUsd: main.reserveUsd, lockedPct: main.lockedPct, feePct: main.feePct, createdAt: main.createdAt } : null,
    chain: chain ? { program: chain.program, supply: supply > 0 ? supply : null, mintAuthority: chain.mintAuthority || null, freezeAuthority: chain.freezeAuthority || null, extensions: chain.extensions || [], transferFeeBps: chain.transferFee?.bps || 0, transferHook: chain.hook || null, permanentDelegate: chain.permanentDelegate || null, nonTransferable: Boolean(chain.nonTransferable), frozenByDefault: Boolean(chain.frozenByDefault) } : null,
    verdict, findings, first,
    holders: holderRows.length ? { count: info?.holders ?? null, updatedAt: holdersR.value.updatedAt, ...conc, distribution: info?.distribution || null, top: holderRows.slice(0, 15) } : null,
    liquidity,
    ember: ember ? { pool: ember.pool, page: ember.page, symbol: ember.symbol, module: ember.module, feePct: ember.feePct, graduated: ember.graduated, progressPct: ember.progressPct, graduateUsd: ember.graduateUsd, pair: ember.pair, shieldNow: ember.shieldNow || null, block0: block0 ? { state: block0.state, on: Boolean(block0.on), slot: block0.slot || 0, buys: block0.buys || 0, buyers: block0.buyers || 0, supplyPct: block0.supplyPct ?? null, final: Boolean(block0.final) } : null } : null,
    trade: { mint, ember: Boolean(ember), pool: ember?.pool || '', tradable, why: tradable ? '' : chain?.hook ? 'Ember does not trade tokens that carry a transfer hook.' : 'This token cannot be transferred.' },
    gaps, sources: [...(tok || info || pools.length ? [{ name: 'Coingecko', what: ATTRIBUTION.covers }] : []), ...(chain ? [{ name: 'Solana', what: 'the mint account: authorities and Token-2022 extensions' }] : []), ...(ember ? [{ name: 'Ember', what: 'the coin\'s module, its fee this minute and its creation block' }] : [])],
    attribution: attribution(), links: { geckoterminal: `https://www.geckoterminal.com/solana/tokens/${mint}`, solscan: `https://solscan.io/token/${mint}`, ...(token.coingeckoId ? { coingecko: `https://www.coingecko.com/en/coins/${token.coingeckoId}` } : {}) },
    at: nowS(), stale: Boolean(multiR.ok && multiR.value.stale) };
}

// ---------------------------------------------------------------- from a scan to a token
/** Tokens a search found, the deepest first, one row a token. Pure over Coingecko's pool rows. */
export function candidatesOf(pools, { limit = 6 } = {}) {
  const by = new Map();
  for (const p of pools || []) { const t = p.token; if (!t?.mint || QUOTES.includes(t.mint)) continue; const c = by.get(t.mint) || { mint: t.mint, symbol: t.symbol, name: t.name, image: t.image, liquidityUsd: 0, volume24hUsd: 0, pools: 0, priceUsd: p.priceUsd, pool: p.address, dex: p.dexName || p.dex, createdAt: p.createdAt, top: 0 };
    c.liquidityUsd += p.reserveUsd || 0; c.volume24hUsd += p.volumeUsd?.h24 || 0; c.pools++; if ((p.reserveUsd || 0) > c.top) { c.top = p.reserveUsd || 0; c.pool = p.address; c.dex = p.dexName || p.dex; c.priceUsd = p.priceUsd; } if (p.createdAt > 0 && (!c.createdAt || p.createdAt < c.createdAt)) c.createdAt = p.createdAt; by.set(t.mint, c); }
  return [...by.values()].sort((a, b) => b.liquidityUsd - a.liquidityUsd).slice(0, limit).map(({ top, ...c }) => ({ ...c, liquidityUsd: round(c.liquidityUsd, 2), volume24hUsd: round(c.volume24hUsd, 2) }));
}
/** Turn a scan into one mint, or into the candidates a search found. Throws a LensError that says what to do next. */
export async function resolveScan(scan, ctx = {}) {
  const quick = { timeoutMs: 6000, retries: 1 };
  if (scan.kind === 'none') throw new LensError(scan.reason, { status: 400, code: 'NOTHING' });
  if (scan.kind === 'coin') { let c; try { c = await CG.coinSolanaMint(scan.id, quick); } catch (e) { if (e instanceof CG.CgError && e.status === 404) throw new LensError(`Coingecko has no coin called "${scan.id}".`, { status: 404, code: 'UNKNOWN_COIN' }); throw e; } if (!c.mint) throw new LensError(`${c.name || scan.id} has no token on Solana, so there is nothing here to read.`, { status: 404, code: 'NOT_ON_SOLANA' }); return { mint: c.mint, pre: {} }; }
  if (scan.kind === 'search') {
    const em = ctx.ember ? await Promise.resolve(ctx.ember(scan.query)).catch(() => null) : null; const r = await CG.searchPools(scan.query, { quotes: QUOTES, ...quick }); const found = candidatesOf(r.pools);
    const exact = found.filter(c => c.symbol.toLowerCase() === scan.query.toLowerCase()); const list = em?.coin && !found.some(c => c.mint === em.coin.mint) ? [{ mint: em.coin.mint, symbol: em.coin.symbol, name: em.coin.name, image: em.coin.image, liquidityUsd: null, volume24hUsd: em.coin.volume24hUsd, pools: 1, priceUsd: em.coin.priceUsd, pool: em.coin.pool, dex: 'Ember', createdAt: em.coin.createdAt, ember: true }, ...found] : found;
    if (!list.length) throw new LensError(`Coingecko finds no Solana token for "${scan.query}". Paste its address instead.`, { status: 404, code: 'NO_MATCH' });
    if (list.length === 1) return { mint: list[0].mint, pre: {} };
    if (exact.length && !em?.coin && exact[0].liquidityUsd > 0 && (!exact[1] || exact[0].liquidityUsd >= 10 * exact[1].liquidityUsd) && found[0].mint === exact[0].mint) return { mint: exact[0].mint, pre: {} }; /* one ticker, one token that is ten times deeper than its namesakes: no need to ask */
    return { candidates: list };
  }
  const a = scan.address; if (QUOTES.includes(a)) return { mint: a, pre: {} };
  const em = ctx.ember ? await Promise.resolve(ctx.ember(a)).catch(() => null) : null; if (em?.coin) return { mint: em.coin.mint, pre: {} };
  const asPool = async () => { try { const d = await CG.poolDetail(a, '', { quotes: QUOTES, ...quick }); return d.pool.token?.mint ? { mint: d.pool.token.mint, pre: { pool: a } } : null; } catch (e) { if (e instanceof CG.CgError && (e.status === 404 || e.status === 400)) return null; throw e; } };
  const asToken = async () => { const multi = await CG.tokensMulti([a], quick); return multi.tokens.has(a) ? { mint: a, pre: { multi } } : null; };
  const order = scan.hint === 'pool' ? [asPool, asToken] : [asToken, asPool]; for (const f of order) { const r = await f(); if (r) return r; }
  if (await _deps.hasRpc().catch(() => false)) { const chain = await bounded(_deps.chain(a), 4000, 'the mint account').catch(() => null); if (chain) return { mint: a, pre: { chain } }; } /* a mint Coingecko does not list: read it from the chain alone */
  throw new LensError('Nothing answers to that address: it is not a token or a pool Coingecko lists on Solana.', { status: 404, code: 'UNKNOWN' });
}
/** The whole thing: whatever was scanned, read. Answers the reading, or `{ candidates }` when a name fits several tokens. */
export async function lens(input, ctx = {}) {
  const scan = parseScan(input);
  if (scan.kind !== 'address' && scan.kind !== 'coin' && ctx.ember) { /* an Ember coin by its own mint or pool, whatever the address looks like (the demo's are not base58, so no parser finds them) */
    const text = String(input ?? '').trim(); let tail = /\s/.test(text) ? '' : text; try { if (/^https?:\/\//i.test(text)) tail = new URL(text).pathname.split('/').filter(Boolean).pop() || ''; } catch { tail = ''; }
    const em = tail && tail.length <= 64 ? await Promise.resolve(ctx.ember(tail)).catch(() => null) : null; if (em?.coin && (em.coin.mint === tail || em.coin.pool === tail)) return { ...(await lensFor(em.coin.mint, ctx, {})), scanned: { kind: 'address', from: 'Ember' } };
  }
  const r = await resolveScan(scan, ctx);
  if (r.candidates) return { ok: true, ...(ctx.demo ? { demo: true } : {}), query: scan.query, candidates: r.candidates, attribution: attribution(), at: nowS() };
  return { ...(await lensFor(r.mint, ctx, r.pre)), scanned: { kind: scan.kind, from: scan.from || '' } };
}
/**
 * Something to point Lens at when nothing was scanned: the tokens trending on Solana, or the pools that opened last (Coingecko's own
 * lists). One row a token, never what coins are priced in. The rows carry no verdict: a token is read when it is opened.
 */
export async function lensFeed(kind = 'trending', { duration = '1h', limit = 20, screen = null } = {}, ctx = {}) {
  if (kind === 'screen') return lensScreen(screen || {}, ctx); /* the tokens that pass a screen (the megafilter): further down */
  const quick = { timeoutMs: 6000, retries: 1 }; const fresh = kind === 'new'; const r = fresh ? await CG.newPools({ quotes: QUOTES, ...quick }) : await CG.trendingPools({ quotes: QUOTES, duration, ...quick }); const seen = new Set(); const rows = [];
  for (const p of r.pools) { const t = p.token; if (!t?.mint || QUOTES.includes(t.mint) || seen.has(t.mint)) continue; seen.add(t.mint); const tx = CG.txForToken(p).h1;
    rows.push({ mint: t.mint, symbol: t.symbol, name: t.name, image: t.image, pool: p.address, dex: p.dexName || p.dex, priceUsd: p.priceUsd, liquidityUsd: p.reserveUsd, volume24hUsd: p.volumeUsd?.h24 ?? null, change1hPct: p.priceChangePct?.h1 ?? null, change24hPct: p.priceChangePct?.h24 ?? null, createdAt: p.createdAt, buys1h: tx?.buys ?? null, sells1h: tx?.sells ?? null }); if (rows.length >= Math.max(1, Math.min(40, limit))) break; }
  return { ok: true, ...(ctx.demo ? { demo: true } : {}), kind: fresh ? 'new' : 'trending', ...(fresh ? {} : { duration }), rows, attribution: attribution(), at: r.at, stale: r.stale };
}

// ---------------------------------------------------------------- 🧲 the screener: Coingecko's megafilter for coins, held to Solana
// A third thing to read when nothing was scanned: not what trends and not what just opened, but the tokens that pass a screen one
// chooses. Coingecko's megafilter (GET /coins/megafilter, a paid plan's endpoint: Analyst and above) screens every coin it lists by
// market cap, 24-hour volume on every venue, FDV, the share of the supply that circulates and the price change over a window; here it
// is always held to coins with a token on Solana. It names coins by id, so each is tied to its mint by Coingecko's list of coins,
// and the dollars in its pools are read from the onchain side in one request for the page. A row carries no verdict, as in the other
// feeds: a token is read when it is opened.
// "On Solana" is Coingecko's word for a coin that has a token there, and many coins that trade elsewhere have a bridged token on
// Solana that hardly anybody trades. The megafilter cannot see that (its volume and its market cap are the coin's, on every venue), so
// a screen has one bound of its own on top: the dollars in the token's pools on Solana, $5,000 unless `liq_min` says otherwise. A token
// under it is left out of the page and counted, like one with no pool at all.
export const SCREEN = Object.freeze({ platform: CG.NETWORK, perPage: CG.MEGAFILTER.perPage, windows: CG.MEGAFILTER.durations, carries: Object.freeze(['1h', '24h', '7d', '30d']), liqMin: 5000 });
export const SCREENS = Object.freeze([
  { id: 'runners', title: 'Running today', blurb: 'Up 15% or more in 24 hours, with $250,000 or more traded and a market cap of $1 million or more.', filters: { changeDuration: '24h', changeMin: 15, volumeMin: 250_000, marketCapMin: 1_000_000, order: 'price_change_percentage_24h_desc' } },
  { id: 'hour', title: 'This hour', blurb: 'Up 5% or more in the last hour, with $100,000 or more traded today.', filters: { changeDuration: '1h', changeMin: 5, volumeMin: 100_000, marketCapMin: 500_000, order: 'price_change_percentage_1h_desc' } },
  { id: 'dips', title: 'Dips that still trade', blurb: 'Down 25% or more over 7 days, and $250,000 or more still traded today.', filters: { changeDuration: '7d', changeMax: -25, volumeMin: 250_000, marketCapMin: 2_000_000, order: 'volume_desc' } },
  { id: 'small', title: 'Small caps that trade', blurb: 'A market cap between $1 million and $25 million, with $500,000 or more traded today.', filters: { marketCapMin: 1_000_000, marketCapMax: 25_000_000, volumeMin: 500_000, order: 'volume_desc' } },
  { id: 'micro', title: 'Micro caps', blurb: 'A market cap between $100,000 and $1 million, with $50,000 or more traded today.', filters: { marketCapMin: 100_000, marketCapMax: 1_000_000, volumeMin: 50_000, order: 'volume_desc' } },
  { id: 'float', title: 'Low float', blurb: '30% or less of the fully diluted supply circulates: the rest has yet to come to market.', filters: { floatMax: 0.3, marketCapMin: 5_000_000, order: 'fdv_desc' } },
  { id: 'month', title: 'Up all month', blurb: 'Up 50% or more over 30 days, with $250,000 or more traded today.', filters: { changeDuration: '30d', changeMin: 50, volumeMin: 250_000, marketCapMin: 1_000_000, order: 'price_change_percentage_30d_desc' } },
].map(x => Object.freeze({ ...x, filters: Object.freeze(x.filters) })));
/** The bounds a caller may send, by the name each travels under: dollars, then percentages. */
const SCREEN_AMOUNTS = [['mc_min', 'marketCapMin'], ['mc_max', 'marketCapMax'], ['vol_min', 'volumeMin'], ['vol_max', 'volumeMax'], ['fdv_min', 'fdvMin'], ['fdv_max', 'fdvMax'], ['price_min', 'priceMin'], ['price_max', 'priceMax']];
const ORDER_WORDS = { market_cap: ['the largest first', 'the smallest first'], volume: ['the most traded first', 'the least traded first'], fdv: ['the largest FDV first', 'the smallest FDV first'], market_cap_fdv_ratio: ['the fullest float first', 'the thinnest float first'], price: ['the dearest first', 'the cheapest first'] };
const WINDOW_WORDS = { '1h': 'the last hour', '24h': '24 hours', '7d': '7 days', '14d': '14 days', '30d': '30 days' };
/** "250k", "1.5m", "2b" or a plain number, as a number; null for anything else. Pure. */
export function amountOf(v) { const m = /^(-?\d+(?:\.\d+)?)\s*([kmb])?$/i.exec(String(v ?? '').trim().replace(/[$,_\s]/g, '')); if (!m) return null; const n = Number(m[1]) * ({ k: 1e3, m: 1e6, b: 1e9 }[(m[2] || '').toLowerCase()] || 1); return Number.isFinite(n) ? n : null; }
/** What a screen asks for, in words, a phrase a line: for a caption under the list. Pure. */
export function screenWords(f = {}) {
  const out = []; const span = (lo, hi, unit) => (lo !== undefined && hi !== undefined ? `${unit(lo)} to ${unit(hi)}` : lo !== undefined ? `${unit(lo)} or more` : `up to ${unit(hi)}`); const has = (a, b) => f[a] !== undefined || f[b] !== undefined;
  if (f.category) out.push(`in the category ${f.category}`);
  if (has('marketCapMin', 'marketCapMax')) out.push(`market cap ${span(f.marketCapMin, f.marketCapMax, money)}`);
  if (has('volumeMin', 'volumeMax')) out.push(`${span(f.volumeMin, f.volumeMax, money)} traded in 24 hours`);
  if (has('fdvMin', 'fdvMax')) out.push(`FDV ${span(f.fdvMin, f.fdvMax, money)}`);
  if (has('priceMin', 'priceMax')) out.push(`price ${span(f.priceMin, f.priceMax, money)}`);
  if (has('floatMin', 'floatMax')) out.push(`${span(f.floatMin, f.floatMax, v => pctText(v * 100))} of the fully diluted supply circulating`);
  if (f.liqMin > 0) out.push(`${money(f.liqMin)} or more in its pools on Solana`);
  if (has('changeMin', 'changeMax')) { const w = WINDOW_WORDS[f.changeDuration] || f.changeDuration; const sign = v => `${v > 0 ? '+' : ''}${pctText(v)}`;
    out.push(f.changeMin !== undefined && f.changeMax !== undefined ? `between ${sign(f.changeMin)} and ${sign(f.changeMax)} over ${w}` : f.changeMin !== undefined ? (f.changeMin >= 0 ? `up ${pctText(f.changeMin)} or more over ${w}` : `no more than ${pctText(-f.changeMin)} down over ${w}`) : f.changeMax <= 0 ? `down ${pctText(-f.changeMax)} or more over ${w}` : `up no more than ${pctText(f.changeMax)} over ${w}`); }
  const o = /^(.+)_(asc|desc)$/.exec(String(f.order || 'market_cap_desc')); const ch = o && /^price_change_percentage_(\w+)$/.exec(o[1]);
  if (o) out.push(ch ? `${o[2] === 'desc' ? 'the biggest gain' : 'the biggest fall'} over ${WINDOW_WORDS[ch[1]] || ch[1]} first` : (ORDER_WORDS[o[1]] || ['', ''])[o[2] === 'desc' ? 0 : 1]);
  return out.filter(Boolean);
}
/**
 * What was asked for, as a screen: a preset by its id, bounds of one's own, or a preset with bounds laid over it. Pure.
 *   preset                       one of SCREENS
 *   mc_min, mc_max, vol_min, vol_max, fdv_min, fdv_max, price_min, price_max     US dollars ("250k", "1.5m" and "2b" are read too)
 *   float_min, float_max         percent of the fully diluted supply that circulates (0 to 100)
 *   change, change_min, change_max   the window ('1h', '24h', '7d', '14d', '30d') and the bounds in percent (-25 is 25% down)
 *   liq_min                      the least its pools on Solana hold, in US dollars ($5,000 when not sent; 0 lists every token). Lens's
 *                                own bound, applied to the page after Coingecko answered: the megafilter knows no such figure
 *   category                     a Coingecko category id (GET /lens/screens?categories=1 lists them)
 *   order, page                  one of the megafilter's orders; the page, twenty rows each
 * Answers { preset, filters, errors }: `errors` holds, in words, everything that was not a filter.
 */
export function screenFilters(q = {}) {
  const get = k => { const v = q?.[k]; return v === undefined || v === null ? '' : String(v).trim(); }; const errors = [];
  const preset = get('preset') ? SCREENS.find(x => x.id === get('preset')) || null : null; if (get('preset') && !preset) errors.push(`preset: there is no screen called "${get('preset').slice(0, 24)}" (${SCREENS.map(x => x.id).join(', ')})`);
  const f = { ...(preset?.filters || {}) };
  for (const [name, to] of SCREEN_AMOUNTS) { const v = get(name); if (!v) continue; const n = amountOf(v); if (n === null || n < 0) errors.push(`${name}: "${v.slice(0, 16)}" is not an amount in US dollars`); else f[to] = n; }
  for (const [name, to] of [['float_min', 'floatMin'], ['float_max', 'floatMax']]) { const v = get(name); if (!v) continue; const n = amountOf(v.replace(/%$/, '')); if (n === null || n < 0 || n > 100) errors.push(`${name}: a percentage from 0 to 100`); else f[to] = n / 100; }
  for (const [name, to] of [['change_min', 'changeMin'], ['change_max', 'changeMax']]) { const v = get(name); if (!v) continue; const n = amountOf(v.replace(/%$/, '').replace(/^\+/, '')); if (n === null) errors.push(`${name}: "${v.slice(0, 16)}" is not a percentage`); else f[to] = n; }
  if (get('change')) f.changeDuration = get('change');
  { const v = get('liq_min'); const n = v ? amountOf(v) : SCREEN.liqMin; if (n === null || n < 0) errors.push(`liq_min: "${v.slice(0, 16)}" is not an amount in US dollars`); else f.liqMin = n; }
  if (get('category')) f.category = get('category').toLowerCase(); if (get('order')) f.order = get('order'); if (get('page')) f.page = /^\d+$/.test(get('page')) ? Number(get('page')) : get('page');
  f.platform = SCREEN.platform; f.changes = [...SCREEN.carries]; errors.push(...CG.megafilterParams(f).errors);
  return { preset: preset?.id || '', filters: f, errors };
}
/**
 * The tokens on Solana that pass a screen, twenty a page: Coingecko's megafilter for coins, each coin tied to its mint and to the
 * dollars in its pools. Throws a LensError in words for a screen that is not one (400) and for a key the endpoint is not open to (403).
 * A coin with no mint in Coingecko's records, or with no pool on Solana that traded in the last day, cannot be read here and is left out of the rows,
 * and so is one whose pools on Solana hold less than the screen's floor: `leftOut` counts all three, so the list never looks complete
 * when it is not.
 */
export async function lensScreen(q = {}, ctx = {}) {
  const quick = { timeoutMs: 8000, retries: 1 }; const s = screenFilters(q); if (s.errors.length) throw new LensError(s.errors.join('; '), { status: 400, code: 'BAD_SCREEN' });
  let r; try { r = await CG.coinsMegafilter(s.filters, { ttlMs: 120_000, staleMs: 900_000, ...quick }); }
  catch (e) {
    if (e instanceof CG.CgError && e.code === 'PLAN') throw new LensError("Screens read Coingecko's megafilter, which only a paid plan carries (Analyst and above), and this server's key is on the Demo plan. Trending and New work as they are.", { status: 403, code: 'PLAN' });
    if (e instanceof CG.CgError && (e.status === 401 || e.status === 403)) throw new LensError(`Coingecko refused this server's key for the megafilter (${publicError(e)}): it is open to the Analyst plan and above. Trending and New work as they are.`, { status: 403, code: 'PLAN' });
    throw e;
  }
  const gaps = [];
  // a coin's id to its mint: Coingecko's list of coins (one large answer, kept half a day), and for a coin listed since then, the coin itself
  let known = new Map(); try { known = (await bounded(CG.coinSolanaMints(), 7000, 'Coingecko\'s list of coins')).byId; } catch { /* the request goes on and fills the cache; this page asks coin by coin */ }
  const late = new Map(); await Promise.all(r.coins.filter(c => !known.get(c.id)).slice(0, SCREEN.perPage).map(async c => { try { const one = await CG.coinSolanaMint(c.id, { timeoutMs: 6000, retries: 0 }); if (one.mint) late.set(c.id, one.mint); } catch { /* left out below, and counted */ } }));
  const mintOf = c => known.get(c.id) || late.get(c.id) || ''; const withMint = r.coins.filter(c => isAddress(mintOf(c))); const noMint = r.coins.length - withMint.length;
  // the onchain side of the page: what stands in each token's pools, and its deepest pool
  let multi = null; if (withMint.length) { try { multi = await CG.tokensMulti(withMint.map(mintOf), { ttlMs: 60_000, ...quick }); } catch (e) { gaps.push(`The dollars in these tokens' pools could not be read just now (${publicError(e)}).`); } }
  const rows = []; let noPool = 0, thin = 0; const floor = s.filters.liqMin || 0;
  for (const c of withMint) {
    const mint = mintOf(c); const t = multi?.tokens.get(mint); const top = t?.pools?.[0];
    /* no pool Coingecko's onchain data knows, or pools nobody traded in a day: the coin moves elsewhere, and there is nothing here to read or to buy */
    if (multi && (!t || !top || t.volume24hUsd === 0)) { noPool++; continue; } if (t && floor > 0 && !((t.reserveUsd ?? 0) >= floor)) { thin++; continue; } const tx = top ? CG.txForToken(top).h1 : null;
    rows.push({ mint, symbol: c.symbol || t?.symbol || '', name: c.name || t?.name || '', image: c.image || t?.image || '', coingeckoId: c.id, rank: c.rank, pool: top?.address || '', dex: top?.dex || '', priceUsd: c.priceUsd ?? t?.priceUsd ?? null,
      liquidityUsd: t ? t.reserveUsd : null, volume24hUsd: c.volume24hUsd, onchainVolume24hUsd: t?.volume24hUsd ?? null, marketCapUsd: c.marketCapUsd, fdvUsd: c.fdvUsd, floatPct: c.floatRatio === null ? null : round(c.floatRatio * 100, 1),
      change1hPct: c.changePct['1h'] ?? null, change24hPct: c.changePct['24h'] ?? null, change7dPct: c.changePct['7d'] ?? null, change30dPct: c.changePct['30d'] ?? null, createdAt: top?.createdAt ?? null, buys1h: tx?.buys ?? null, sells1h: tx?.sells ?? null });
  }
  const preset = SCREENS.find(x => x.id === s.preset);
  return { ok: true, ...(ctx.demo ? { demo: true } : {}), kind: 'screen', preset: s.preset, title: preset?.title || 'Your screen', words: screenWords(s.filters), rows, page: r.page, pages: r.pages, total: r.total, more: r.more, perPage: SCREEN.perPage,
    leftOut: { noMint, noPool, thin }, liqMinUsd: floor, gaps, source: 'Coingecko megafilter (coins), held to Solana', attribution: attribution(), at: r.at, stale: r.stale };
}
/**
 * What the app's screener needs before anything is asked: the screens on offer with what each asks for in words, the bounds a caller
 * may send, and whether this server's key can use the megafilter at all. With `categories`, Coingecko's categories by id and name
 * (a few hundred; `suggested` marks the ones that read like Solana's own corners, and a few sectors as a whole), or the reason they could not be read.
 */
export async function lensScreens({ categories = false } = {}, ctx = {}) {
  const cfg = CG.cgConfig(_deps.env()); const available = cfg.configured && cfg.plan !== 'demo';
  const out = { ok: true, live: cfg.configured, ...(ctx.demo ? { demo: true } : {}), available, reason: !cfg.configured ? 'This server has no Coingecko API key.' : available ? '' : "Coingecko's megafilter needs a paid plan (Analyst and above); this server's key is on the Demo plan.",
    presets: SCREENS.map(x => ({ id: x.id, title: x.title, blurb: x.blurb, words: screenWords({ ...x.filters, liqMin: SCREEN.liqMin }) })), liqMinUsd: SCREEN.liqMin,
    params: { amounts: [...SCREEN_AMOUNTS.map(([name]) => name), 'liq_min'], percents: ['float_min', 'float_max', 'change_min', 'change_max'], change: [...SCREEN.windows], orders: [...CG.MEGAFILTER.orders], category: true, page: true }, perPage: SCREEN.perPage, attribution: attribution() };
  if (categories && cfg.configured) { try { const list = (await CG.coinCategories({ timeoutMs: 8000, retries: 1 })).categories; const near = /solana|pump\.?fun|bonk|believe|xstocks/i, sector = /^(meme|ai agents|depin|tokenized stock)$/i; /* Solana's own corners by name, and four sectors as a whole: "Base Meme" is neither */
      out.categories = list.map(c => ({ id: c.id, name: c.name, ...(near.test(c.name) || near.test(c.id) || sector.test(c.name.trim()) ? { suggested: true } : {}) })).sort((a, b) => (Boolean(b.suggested) - Boolean(a.suggested)) || a.name.localeCompare(b.name)); } catch (e) { out.categories = []; out.categoriesError = publicError(e); } }
  return out;
}

/** What the app's Lens screen needs before a scan: is Lens live here, and whose data stands behind it. Never the key. */
export function lensStatus(ctx = {}) { const cfg = CG.cgConfig(_deps.env()); return { ok: true, live: cfg.configured, ...(ctx.demo ? { demo: true } : {}), plan: cfg.configured ? cfg.plan : '', reason: cfg.configured ? '' : 'This server has no Coingecko API key, so Lens has nothing to read. Set COINGECKO_API_KEY and restart.', attribution: attribution(), rules: RULES, screens: { available: cfg.configured && cfg.plan !== 'demo', presets: SCREENS.length }, usage: (() => { const u = CG.cgUsage(); return { calls: u.calls, errors: u.errors, cacheHits: u.cacheHits, lastError: u.lastError }; })() }; }
