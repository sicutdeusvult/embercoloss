// 🧺 STOCK BASKET - a launch module for SOL- or USDC-paired coins. Nothing goes to the creator: of what Ember claims, 95% is the
// holders' pot and 5% is the platform's (half the usual platform cut; policy.mjs). Every hour the pot buys a basket the creator picked at launch (up to 25 tokenized
// stocks plus up to 5 extras such as ZEC, MET, JUP, HYPE, INJ: 30 at most), one equal slice per asset, and the bought assets
// are divided among every wallet holding at least 100,000 of the coin, pro-rata by balance.
//
// Delivery. Thirty Token-2022 stocks × hundreds of holders is far too many transfers (and too much token-account rent) to push
// blindly every hour, and paying rent for arbitrary wallets is a rent-farming hole, so each holder's share is BOOKED first
// (owed[wallet][asset], in a per-coin ledger file) and then delivered in whichever of three ways applies:
//   • pushed automatically in the round when the wallet already has a token account for that asset and the amount is worth
//     BASKET.pushMinUsd or more (no rent, just a transfer);
//   • pushed automatically, creating the token account, once the amount is worth BASKET.ataMinUsd or more (rent is a small
//     fraction of what is delivered, so it cannot be farmed);
//   • claimed from the coin page at any time: the server builds the transfers, the holder pays the token-account rent and signs,
//     the platform signs the transfers and pays the network fee. After one claim the accounts exist, so later rounds push.
// The bought assets sit in the platform wallet until delivered; their totals are obligations the treasury sweep never touches.
import fs from 'node:fs';
import path from 'node:path';
import { PublicKey, Transaction, Connection } from '@solana/web3.js';
import { getAssociatedTokenAddressSync, createAssociatedTokenAccountIdempotentInstruction, createTransferCheckedInstruction, getAccount, getMint, TOKEN_PROGRAM_ID, TOKEN_2022_PROGRAM_ID } from '@solana/spl-token';
import { solanaConnection, platformKeypair, platformPubkey, jupiterUsdPrice, jupiterUsdPrices, jupiterToken, loadQuoteRegistry, quoteHasTransferHook, jupFetch, listLaunches, listLaunchesAll, saveLaunches, invalidateMarkets, SOL_MINT_ADDRESS, USDC_MINT, withPriorityFee, sendRaw, SOLANA_ECON } from './dbc.mjs';
import { recordPayout, recordWalletPayouts, walletEntries, walletPayouts } from './ledger.mjs';
import { atomicWrite, readJsonSafe } from './fsutil.mjs';
import { BASKET_HOLDERS_BPS } from './policy.mjs';

export const BASKET = {
  holdersBps: BASKET_HOLDERS_BPS,                                        // of what Ember claims: 95% holders' pot, 5% platform. No creator share (policy.mjs).
  intervalMin: Number(process.env.SOLANA_BASKET_MINUTES || 60),          // one buy-and-distribute round per hour, on the wall clock
  minUsd: Number(process.env.SOLANA_BASKET_MIN_USD || 10),               // a round needs at least this in the pot ...
  minPerAssetUsd: Number(process.env.SOLANA_BASKET_MIN_PER_ASSET_USD || 1), // ... and at least this per asset, so a 30-asset basket waits for $30
  minHoldTokens: Number(process.env.SOLANA_BASKET_MIN_HOLD || 100_000),  // eligibility: 100,000 tokens or more. 99,999 is not eligible.
  maxStocks: 25, maxExtras: 5, maxAssets: 30,
  maxRecipients: Number(process.env.SOLANA_BASKET_MAX_RECIPIENTS || 2000), // largest eligible wallets first
  pushMinUsd: Number(process.env.SOLANA_BASKET_PUSH_MIN_USD || 1),       // push to an EXISTING token account from this value
  ataMinUsd: Number(process.env.SOLANA_BASKET_ATA_MIN_USD || 5),         // create the holder's token account (platform pays the rent) from this value
  perTx: 5,                                                              // Token-2022 transfers per transaction (each may carry an account creation)
  manualWalletMinUsd: Number(process.env.SOLANA_BASKET_MANUAL_WALLET_MIN_USD || 2), // basket:push: a wallet is delivered to only if everything it is owed adds up to this much
  pushRetryHours: Number(process.env.SOLANA_BASKET_PUSH_RETRY_HOURS || 24), // a delivery that failed on its own (frozen account, hook refusal) is left for the holder to claim and retried after this long
  claimMinUsd: Number(process.env.SOLANA_BASKET_CLAIM_MIN_USD || 2),           // ui.117: a claim needs this much of shares in total (the rent and the fee are not worth less); smaller piles keep stacking
  claimTtlSec: 300,                                                      // a prepared claim reserves the amounts this long; unlanded after that, they are owed again
  slippageBps: Number(process.env.SOLANA_BASKET_SLIPPAGE_BPS || 300),
  maxImpactPct: Number(process.env.SOLANA_BASKET_MAX_IMPACT_PCT || 3),       // a buy whose Jupiter quote shows more price impact than this is refused (nothing sent); the asset is paused until its next probe
  probeMaxImpactPct: Number(process.env.SOLANA_BASKET_PROBE_MAX_IMPACT_PCT || 5), // the $50 probe: above this the asset is "thin", hidden from the picker and refused at launch
  // ui.101: the platform tops up every round. Holders receive this much MORE than the pot buys, paid from the platform wallet's own free
  // balance (never from a pot, never from what a holder is owed). Capped per round and per UTC day; skipped when the wallet has nothing free.
  get bonusPct() { return Number(process.env.SOLANA_BASKET_BONUS_PCT ?? 25) || 0; },        // read at every round, so an operator can change it without a restart
  get bonusMaxUsd() { return Number(process.env.SOLANA_BASKET_BONUS_MAX_USD || 250); },
  get bonusDailyUsd() { return Number(process.env.SOLANA_BASKET_BONUS_DAILY_USD || 2000); },
  get bonusReserveUsd() { return Number(process.env.SOLANA_BASKET_BONUS_RESERVE_USD || 50); }, // stays free in the wallet after a top-up (SOL: plus the treasury fee buffer)
};
export const BASKET_QUOTES = [SOL_MINT_ADDRESS, USDC_MINT];
export const EXTRA_TICKERS = ['ZEC', 'MET', 'JUP', 'HYPE', 'INJ'];
/** Extras with a known Solana mint. HYPE and INJ have no canonical Solana mint here: register one with `npm run solana:pair -- --mint <mint>
 *  --ticker HYPE --group crypto` or set SOLANA_BASKET_EXTRAS=HYPE:<mint>,INJ:<mint> and they appear in the picker. */
const KNOWN_EXTRAS = { ZEC: { mint: 'A7bdiYdS5GjqGFtxf17ppRHtDKPkkRqbKtR27dxvQXaS', name: 'Zcash' }, MET: { mint: 'METvsvVRapdj9cFLzq4Tr43xK4tAjQfwX76z3n6mWQL', name: 'Meteora' }, JUP: { mint: 'JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN', name: 'Jupiter' } };
const isStockGroup = q => q.group === 'stock' || q.group === 'stocks';
/** Issuers whose stocks a basket may hold. Only xStocks (Backed) by default: Ondo's tokenized stocks are permissioned and Jupiter reports
 *  them "not tradable", PreStocks and the smaller issuers rarely route. SOLANA_BASKET_PROVIDERS=xStocks,Sunrise widens it; "*" allows all. */
export const BASKET_PROVIDERS = String(process.env.SOLANA_BASKET_PROVIDERS || 'xStocks').split(',').map(s => s.trim().toLowerCase()).filter(Boolean);
export const providerAllowed = p => BASKET_PROVIDERS.includes('*') || BASKET_PROVIDERS.includes(String(p || '').trim().toLowerCase());
/** The logo shown for a basket asset: the registry's override or icon, else the issuer's own CDN for xStocks (every xStock has one at
 *  xstocks-metadata.backed.fi by ticker). The site proxies these through /api/logo, which allows exactly the urls basketLogoUrls() lists. */
export function assetLogo(q, ticker = q?.ticker) { if (q?.iconOverride) return q.iconOverride; if (q?.icon) return q.icon; const t = String(ticker || '').trim(); if (/xstocks/i.test(String(q?.provider || '')) || /x$/.test(t) && /^[A-Z]{1,6}x$/.test(t)) return `https://xstocks-metadata.backed.fi/logos/tokens/${t}.png`; return ''; }
export function basketLogoUrls() { try { return basketCatalogAll().map(a => a.icon).filter(u => /^https:\/\//.test(u)); } catch { return []; } }

// ---------- the admin catalog (ui.77): tokens Ember adds to the basket menu beyond xStocks and the five extras ----------
// `.data/basket/_catalog.json`: { custom: { [mint]: { ticker, name, icon, decimals, tokenProgram, group, addedAt, by } } }. A token added
// with group "stock" joins the stocks column (and its 25 cap); anything else is an "Ember pick": it counts against the 30 total only, never
// against the 5 extras, so a full 25 + 5 basket can still swap one stock for WBTC. Re-read whenever the file changes on disk, so a token
// added from the admin page or from `npm run basket:catalog` in another process shows in the picker at once. Built-in names never move here.
const catalogFile = () => path.join(dir(), '_catalog.json'); let catMem = { at: -1, data: null };
export function basketCustomCatalog() {
  let mt = 0; try { mt = fs.statSync(catalogFile()).mtimeMs; } catch {}
  if (!catMem.data || catMem.at !== mt) { const d = readJsonSafe(catalogFile(), null); const data = d && typeof d === 'object' ? { ...d } : {}; data.custom = data.custom && typeof data.custom === 'object' ? data.custom : {}; catMem = { at: mt, data }; }
  return catMem.data;
}
function writeCustomCatalog(data) { fs.mkdirSync(dir(), { recursive: true }); atomicWrite(catalogFile(), JSON.stringify(data, null, 2) + '\n'); catMem = { at: -1, data: null }; }
export const basketCatalogFile = () => catalogFile();
/** Every asset a basket may hold, flat: stocks, the extras, and the Ember picks. */
export function basketCatalogAll(cat = basketCatalog()) { return [...cat.stocks, ...cat.extras, ...(cat.custom || [])]; }
// ---------- the allowlist (ui.100): the only assets a basket may hold from now on ----------
// Too many thin xStocks in the menu meant baskets full of slices nobody wanted and a round that spent its hour on refused buys. From now on a
// basket may hold exactly these: ten stocks and six crypto names. Everything else is gone from the picker, and every basket coin is trimmed to
// the list once per keeper tick (`trimBasketsToAllowlist`; `npm run basket:trim` previews it). A trimmed coin's slices go to what it keeps: a
// round buys one equal slice per asset it holds, so the money the dropped names would have taken now buys the kept ones. Assets already
// bought stay in the vault and stay claimable; nothing is sold. SOLANA_BASKET_ALLOWLIST=A,B,C overrides the list; "*" allows everything as
// before. A token the admin adds to the catalog joins the list (that add is the decision); removing it takes it off again.
export const BASKET_ALLOWLIST_DEFAULT = ['NVDAx', 'AAPLx', 'TSLAx', 'MSFTx', 'AMZNx', 'GOOGLx', 'BRK.Bx', 'UNHx', 'LLYx', 'GLDx', 'WBTC', 'MET', 'JUP', 'ZEC', 'HYPE', 'INJ'];
export const normTicker = t => String(t || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
/** Normalised tickers a basket may hold, or null when everything is allowed. */
export function basketAllowlist() { const env = String(process.env.SOLANA_BASKET_ALLOWLIST || '').trim(); if (env === '*') return null; const base = env ? env.split(',') : BASKET_ALLOWLIST_DEFAULT; let extra = []; try { extra = basketCustomCatalog().allow || []; } catch {} return new Set([...base, ...extra].map(normTicker).filter(Boolean)); }
export const assetAllowed = (ticker, allow = basketAllowlist()) => !allow || allow.has(normTicker(ticker));
/** Which of a coin's assets stay and which go, against a set of allowed mints. Pure. */
export function trimBasketAssets(assets, allowedMints) { const list = [...new Set((assets || []).map(String))]; const keep = list.filter(m => allowedMints.has(m)); const dropped = list.filter(m => !allowedMints.has(m)); return { keep, dropped }; }
/** Every basket coin: drop what the allowlist does not carry. A coin left with nothing gets the whole list (it must hold something to pay
 *  with). Writes only when something changes; the hourly round then slices the pot over what is left. Returns one row per changed coin. */
export function trimBasketsToAllowlist({ dry = false, by = 'policy', log = () => {}, now = Math.floor(Date.now() / 1000) } = {}) {
  if (!basketAllowlist()) return { rows: [], changed: 0, allowAll: true }; const allowed = new Set(basketCatalogAll().map(a => a.mint)); if (!allowed.size) return { rows: [], changed: 0, empty: true }; /* no catalog at all (registry missing): never empty every basket on that */
  const all = listLaunchesAll(); const rows = []; let changed = 0;
  for (const l of all) { if (l.mode !== 'basket') continue; const { keep, dropped } = trimBasketAssets(l.basketAssets, allowed); if (!dropped.length) continue; const next = keep.length ? keep : [...allowed]; rows.push({ pool: l.pool, mint: l.mint, symbol: l.symbol, before: (l.basketAssets || []).length, after: next.length, kept: keep.map(tickerOf), dropped: dropped.map(tickerOf), refilled: !keep.length });
    if (dry) continue; l.basketAssets = next; l.basketTrimmedAt = now; l.basketTrimmedBy = by; l.basketTrimmed = [...new Set([...(l.basketTrimmed || []), ...dropped])]; changed++;
    log(`  🧺 ${l.symbol}: basket trimmed to the allowlist · kept ${keep.length ? keep.map(tickerOf).join(', ') : 'nothing, so it now holds the whole list'} · dropped ${dropped.map(tickerOf).join(', ')}`); }
  if (changed) { saveLaunches(all); invalidateMarkets(); }
  return { rows, changed, allowAll: false };
}
const validIcon = u => !u || /^(https?:\/\/|ipfs:\/\/|\/)/i.test(u);
/** Admin: add ONE token to the basket catalog. Reads the mint on chain (decimals, token program), refuses transfer-hook tokens (they cannot be
 *  delivered), takes symbol, name and logo from the call, else the quote registry, else Jupiter's token list, and asks Jupiter for a $50 route
 *  right now: with no route the token is refused unless `allowUntradable` (it then sits paused until it routes). `deps` are injectable for tests. */
export async function addBasketCatalogToken({ mint, ticker = '', name = '', icon = '', group = 'crypto', by = '', allowUntradable = false } = {}, deps = {}) {
  const D = { meta: m => assetMeta(m), hook: m => quoteHasTransferHook(m), probe: m => probeTradable(m, { force: true }), token: m => jupiterToken(m), ...deps };
  let pk; try { pk = new PublicKey(String(mint || '').trim()).toBase58(); } catch { throw new Error('a valid mint address is required'); }
  if (BASKET_QUOTES.includes(pk)) throw new Error('SOL and USDC are pair tokens, not basket assets');
  const grp = String(group || 'crypto').toLowerCase() === 'stock' ? 'stock' : 'crypto';
  const cat = basketCatalog(); const builtIn = [...cat.stocks, ...cat.extras].find(a => a.mint === pk && !a.custom); if (builtIn) return { added: false, already: true, mint: pk, ticker: builtIn.ticker, name: builtIn.name, group: grp, probe: tradableInfo(pk) };
  const iconUrl = String(icon || '').trim().slice(0, 400); if (!validIcon(iconUrl)) throw new Error('logo must be an https, ipfs, or /path URL');
  metaCache.delete(pk); const meta = await D.meta(pk); /* throws when the mint cannot be read */
  let hook = false; try { hook = await D.hook(pk); } catch {} if (hook) throw new Error(`${meta.ticker || pk.slice(0, 6)}: this is a Token-2022 token with a transfer hook, so it cannot be delivered to holders and cannot be in a basket`);
  const q = loadQuoteRegistry().quotes.find(x => x.mint === pk); let jt = null; if (!(ticker && name && iconUrl) && !(q?.ticker && q?.name && (q.iconOverride || q.icon))) { try { jt = await D.token(pk); } catch {} }
  const tick = String(ticker || '').trim().toUpperCase().slice(0, 12) || q?.ticker || jt?.symbol || pk.slice(0, 5); const nm = String(name || '').trim().slice(0, 60) || q?.name || jt?.name || tick;
  const logo = iconUrl || q?.iconOverride || q?.icon || jt?.icon || '';
  const probe = await D.probe(pk); if (!probe?.ok && !allowUntradable) throw new Error(`${tick}: no Jupiter route right now (${probe?.error || 'no route'}). The basket buys through Jupiter, so it needs one; try again later or add it paused with allowUntradable.`);
  const data = basketCustomCatalog(); const existing = data.custom[pk]; const now = Math.floor(Date.now() / 1000);
  data.custom[pk] = { ticker: tick, name: nm, icon: logo, decimals: meta.decimals, tokenProgram: meta.programId === TOKEN_2022_PROGRAM_ID.toBase58() ? 'token-2022' : 'spl', group: grp, addedAt: existing?.addedAt || now, updatedAt: now, by: String(by || existing?.by || '') };
  data.allow = [...new Set([...(Array.isArray(data.allow) ? data.allow : []), tick])]; /* an admin add is the decision: the token may be picked (ui.100) */ writeCustomCatalog(data); metaCache.delete(pk);
  return { added: !existing, already: false, mint: pk, ticker: tick, name: nm, icon: logo, decimals: meta.decimals, tokenProgram: data.custom[pk].tokenProgram, group: grp, probe };
}
/** Admin: take a token out of the catalog again. Coins that hold it keep it (their basket is changed with basket:set / the admin page); it just cannot be picked any more. */
export function removeBasketCatalogToken(mintOrTicker) {
  const data = basketCustomCatalog(); const key = String(mintOrTicker || '').trim(); const mint = data.custom[key] ? key : Object.keys(data.custom).find(m => data.custom[m].ticker.toUpperCase() === key.toUpperCase());
  if (!mint) return { removed: false, mint: '', ticker: key, coins: [] };
  const e = data.custom[mint]; delete data.custom[mint]; if (Array.isArray(data.allow)) data.allow = data.allow.filter(t => normTicker(t) !== normTicker(e.ticker)); writeCustomCatalog(data); metaCache.delete(mint);
  let coins = []; try { coins = listLaunchesAll().filter(l => l.mode === 'basket' && (l.basketAssets || []).includes(mint)).map(l => l.symbol); } catch {}
  return { removed: true, mint, ticker: e.ticker, coins };
}

/** A dedicated RPC for this module's heavy reads (holder scans, account checks): SOLANA_BASKET_RPC_URL. Falls back to the pool. */
let basketConn = null;
export function basketConnection() { const url = String(process.env.SOLANA_BASKET_RPC_URL || '').trim(); if (!url) return solanaConnection(); if (!basketConn) basketConn = new Connection(url, 'confirmed'); return basketConn; }

/** What a launcher can put in a basket: tokenized stocks from the quote registry (up to 25) and the extras (up to 5). */
export function basketCatalog({ tradableOnly = false } = {}) {
  const quotes = loadQuoteRegistry().quotes; const byTicker = new Map(quotes.map(q => [String(q.ticker).toUpperCase(), q]));
  const flag = a => { const e = tradableInfo(a.mint); return { ...a, tradable: e ? e.ok : null, impactPct: e?.ok ? Number(e.impactPct || 0) : null, tradableError: e && !e.ok ? e.error : '' }; };
  const order = (x, y) => (Number(y.tradable === true) - Number(x.tradable === true)) || (Number(x.tradable === false) - Number(y.tradable === false)) || ((x.impactPct ?? 99) - (y.impactPct ?? 99)) || String(x.ticker).localeCompare(String(y.ticker)); // routable and deep first, unknown next, untradable last
  const stocks = quotes.filter(q => isStockGroup(q) && providerAllowed(q.provider)).map(q => ({ mint: q.mint, ticker: q.ticker, name: q.name || q.ticker, provider: q.provider || '', icon: assetLogo(q), decimals: q.decimals, tokenProgram: q.tokenProgram || 'spl' })).sort((a, b) => String(a.ticker).localeCompare(String(b.ticker)));
  const env = new Map(String(process.env.SOLANA_BASKET_EXTRAS || '').split(',').map(s => s.trim()).filter(Boolean).map(s => { const [t, m] = s.split(':'); return [String(t || '').toUpperCase(), String(m || '').trim()]; }).filter(([t, m]) => t && m));
  const extras = [];
  for (const t of EXTRA_TICKERS) { const reg = byTicker.get(t); const mint = env.get(t) || reg?.mint || KNOWN_EXTRAS[t]?.mint || ''; if (!mint) continue; const q = quotes.find(x => x.mint === mint) || reg; extras.push({ mint, ticker: t, name: q?.name || KNOWN_EXTRAS[t]?.name || t, provider: q?.provider || 'Crypto', icon: assetLogo(q || {}, t), decimals: q?.decimals, tokenProgram: q?.tokenProgram || 'spl' }); }
  // the admin catalog: "stock" entries join the stocks column, everything else is an Ember pick (a built-in mint is never duplicated)
  const custom = []; const have = new Set([...stocks, ...extras].map(a => a.mint));
  for (const [mint, e] of Object.entries(basketCustomCatalog().custom)) { if (have.has(mint) || !e || typeof e !== 'object') continue; const q = quotes.find(x => x.mint === mint); const row = { mint, ticker: String(e.ticker || q?.ticker || mint.slice(0, 5)), name: String(e.name || q?.name || e.ticker || ''), provider: e.group === 'stock' ? String(e.provider || q?.provider || 'Stocks') : 'Ember', icon: String(e.icon || '') || assetLogo(q || {}, e.ticker), decimals: Number.isFinite(Number(e.decimals)) ? Number(e.decimals) : q?.decimals, tokenProgram: e.tokenProgram || q?.tokenProgram || 'spl', custom: true, group: e.group === 'stock' ? 'stock' : 'crypto', addedAt: Number(e.addedAt || 0), by: String(e.by || '') }; have.add(mint); (row.group === 'stock' ? stocks : custom).push(row); }
  const allow = basketAllowlist(); const keep = a => (!tradableOnly || a.tradable !== false) && assetAllowed(a.ticker, allow);
  return { stocks: stocks.map(flag).filter(keep).sort(order), extras: extras.map(flag).filter(keep).sort(order), custom: custom.map(flag).filter(keep).sort(order), allowlist: allow ? [...allow] : null, limits: { stocks: BASKET.maxStocks, extras: BASKET.maxExtras, custom: BASKET.maxAssets, total: BASKET.maxAssets }, minHoldTokens: BASKET.minHoldTokens, quotes: BASKET_QUOTES, holdersBps: BASKET.holdersBps, intervalMin: BASKET.intervalMin };
}

// ---------- tradability: can Jupiter actually route into this asset? ----------
// Seen live on the first real round: 21 of 24 picked stocks came back "not tradable" / "No routes found" (thin xStocks, permissioned
// Ondo tokens) and their slices were held back every hour. So every asset is probed with a $50 USDC quote, the answer is cached
// (6 h when routable, 1 h when not), the picker hides what cannot be bought, a launch refuses it, and a round slices the pot only
// over assets that can be bought right now. A buy that fails with a routing error marks the asset untradable until the next probe.
const TRADABLE_TTL = { ok: 6 * 3600, bad: 3600 }; const PROBE_USDC = 50_000_000n; // $50: enough to show depth, small enough to route anywhere
const tradFile = () => path.join(dir(), '_tradable.json'); let tradMem = null;
const readTrad = () => { if (!tradMem) tradMem = readJsonSafe(tradFile(), {}) || {}; return tradMem; };
const writeTrad = () => { try { fs.mkdirSync(dir(), { recursive: true }); atomicWrite(tradFile(), JSON.stringify(tradMem)); } catch {} };
const routingError = e => /not tradable|no route|TOKEN_NOT_TRADABLE|COULD_NOT_FIND_ANY_ROUTE|not found|price impact/i.test(String(e || '')); // a refused-for-impact buy pauses the asset like a missing route does
export function tradableInfo(mint) { return readTrad()[mint] || null; }
export const tradableStale = mint => { const e = tradableInfo(mint); return !e || Math.floor(Date.now() / 1000) - Number(e.at || 0) >= (e.ok ? TRADABLE_TTL.ok : TRADABLE_TTL.bad); };
/** Ask Jupiter for a $50 quote into the asset. Cached; `force` re-asks. Returns { ok, impactPct?, error?, at }. */
export async function probeTradable(mint, { force = false, quote } = {}) {
  if (mint === USDC_MINT) return { ok: true, impactPct: 0, at: Math.floor(Date.now() / 1000) };
  if (!force && !tradableStale(mint)) return tradableInfo(mint);
  const now = Math.floor(Date.now() / 1000); let r;
  try { const q = quote ? await quote(mint) : await jupFetch(`/swap/v1/quote?inputMint=${USDC_MINT}&outputMint=${mint}&amount=${PROBE_USDC}&slippageBps=300&restrictIntermediateTokens=true`);
    const impact = Number(q?.priceImpactPct || 0) * 100;
    r = q && !q.error && q.outAmount ? (impact > BASKET.probeMaxImpactPct ? { ok: false, thin: true, impactPct: impact, error: `thin: ${impact.toFixed(1)}% price impact on a $50 buy (limit ${BASKET.probeMaxImpactPct}%)`, at: now } : { ok: true, impactPct: impact, at: now }) : { ok: false, error: String(q?.error || 'no route').slice(0, 140), at: now }; }
  catch (e) { const msg = String(e?.message || e); r = routingError(msg) ? { ok: false, error: msg.slice(0, 140), at: now } : { ok: false, error: msg.slice(0, 140), at: now, transient: true }; }
  if (r.transient) { const prev = tradableInfo(mint); if (prev) return prev; } /* a network blip never flips a known answer */
  readTrad()[mint] = r; writeTrad(); return r;
}
export function markUntradable(mint, error) { readTrad()[mint] = { ok: false, error: String(error || 'routing failed').slice(0, 140), at: Math.floor(Date.now() / 1000) }; writeTrad(); }
/** Probe every asset a launcher could pick, plus every asset already in a basket, a few at a time (called from the keeper tick and the catalog route). */
let refreshing = false;
export async function refreshBasketTradable({ max = 40, gapMs = 250, log = () => {} } = {}) {
  if (refreshing) return { probed: 0, busy: true }; refreshing = true;
  try { const mints = new Set(basketCatalogAll().map(a => a.mint)); try { for (const l of listLaunchesAll()) if (l.mode === 'basket') for (const m of l.basketAssets || []) mints.add(m); } catch {}
    const stale = [...mints].filter(tradableStale).slice(0, max); let bad = 0; for (const m of stale) { const r = await probeTradable(m, { force: true }); if (!r.ok) bad++; await new Promise(res => setTimeout(res, gapMs)); }
    if (stale.length) log(`  🧺 tradability: probed ${stale.length} assets, ${bad} not routable on Jupiter right now`); return { probed: stale.length, bad, remaining: [...mints].filter(tradableStale).length }; }
  finally { refreshing = false; }
}
/** Launch time: every picked asset must be routable now. Unknown ones are probed on the spot. */
export async function assertBasketAssetsTradable(assets) {
  const bad = []; for (const m of assets) { const r = await probeTradable(m); if (!r.ok) bad.push(`${tickerOf(m)} (${r.error || 'no route'})`); }
  if (bad.length) throw new Error(`these basket assets cannot be bought on Jupiter right now: ${bad.join(', ')}. Pick others.`);
}

/** Validate a basket config from the client (launch form or admin). Pure apart from reading the registry. Ember picks (the admin catalog)
 *  count against the 30 total only. `keep` lists mints the coin already holds: an asset that is paused (no route right now) is refused as
 *  a NEW pick but may stay in a basket it is already in (it takes no slice until it routes again, and rejoins on its own). */
export function normalizeBasket(input, { keep = [] } = {}) {
  const errors = []; const cat = basketCatalog(); const stockSet = new Set(cat.stocks.map(s => s.mint)); const extraSet = new Set(cat.extras.map(s => s.mint)); const customSet = new Set((cat.custom || []).map(s => s.mint));
  const quote = String(input?.quoteMint || ''); if (quote && !BASKET_QUOTES.includes(quote)) errors.push('a Stock Basket coin must be paired with SOL or USDC');
  const raw = Array.isArray(input?.basketAssets) ? input.basketAssets : String(input?.basketAssets || '').split(',');
  const assets = [...new Set(raw.map(s => String(s || '').trim()).filter(Boolean))];
  const unknown = assets.filter(m => !stockSet.has(m) && !extraSet.has(m) && !customSet.has(m)); if (unknown.length) errors.push(`${unknown.length} asset${unknown.length === 1 ? ' is' : 's are'} not in the basket catalog: ${unknown.map(m => m.slice(0, 6)).join(', ')}`);
  const stocks = assets.filter(m => stockSet.has(m)), extras = assets.filter(m => extraSet.has(m)), custom = assets.filter(m => customSet.has(m));
  if (!assets.length) errors.push('pick at least 1 asset for the basket');
  if (stocks.length > BASKET.maxStocks) errors.push(`at most ${BASKET.maxStocks} stocks (you picked ${stocks.length})`);
  if (extras.length > BASKET.maxExtras) errors.push(`at most ${BASKET.maxExtras} extras (you picked ${extras.length})`);
  if (assets.length > BASKET.maxAssets) errors.push(`at most ${BASKET.maxAssets} assets in total (you picked ${assets.length})`);
  if (quote && assets.includes(quote)) errors.push('the basket cannot contain the pair token');
  const held = new Set(keep); const dead = assets.filter(m => !held.has(m) && tradableInfo(m)?.ok === false); if (dead.length) errors.push(`${dead.length === 1 ? 'this asset has' : 'these assets have'} no Jupiter route right now: ${dead.map(tickerOf).join(', ')}`);
  return { basketAssets: assets, stocks: stocks.length, extras: extras.length, custom: custom.length, errors };
}
/** Admin and basket:set: work out a coin's new basket. Returns the diff and every reason it cannot be applied; nothing is written. New
 *  assets are probed on Jupiter right now (a $50 quote) and checked for a transfer hook; assets the coin already holds are kept even
 *  while paused. `deps` are injectable for tests. */
export async function planBasketChange(l, wantedInput, deps = {}) {
  const D = { probe: m => probeTradable(m, { force: true }), transferable: mints => assertBasketAssetsTransferable(mints), ...deps };
  const before = [...new Set((l?.basketAssets || []).map(String))]; const cfg = normalizeBasket({ quoteMint: l?.quoteMint, basketAssets: wantedInput }, { keep: before });
  const errors = [...cfg.errors]; const wanted = cfg.basketAssets; const added = wanted.filter(m => !before.includes(m)), dropped = before.filter(m => !wanted.includes(m)), keep = wanted.filter(m => before.includes(m));
  if (l?.mode && l.mode !== 'basket') errors.unshift(`${l.symbol || 'this coin'} runs ${l.mode}, not Stock Basket`);
  const probes = {}; const bad = [];
  for (const m of added) { let r; try { r = await D.probe(m); } catch (e) { r = { ok: false, error: String(e?.message || e).slice(0, 140) }; } probes[m] = { ok: Boolean(r?.ok), impactPct: r?.ok ? Number(r.impactPct || 0) : null, error: r?.ok ? '' : String(r?.error || 'no route') }; if (!r?.ok) bad.push(`${tickerOf(m)} (${probes[m].error})`); }
  if (bad.length) errors.push(`${bad.length === 1 ? 'this asset has' : 'these assets have'} no Jupiter route right now: ${bad.join(', ')}`);
  if (added.length && !bad.length) { try { await D.transferable(added); } catch (e) { errors.push(String(e?.message || e)); } }
  if (l?.window && added.length) { try { await (D.windowAssets || (async mints => (await import('./window.mjs')).assertWindowAssets(mints)))(added); } catch (e) { errors.push(String(e?.message || e)); } } /* 🪟 a Discount Window's basket only takes stocks Parity carries: a token without a share has no par, and its slice would wait forever */
  if (!added.length && !dropped.length && !errors.length) errors.push('nothing changes: that is already the basket');
  return { before, wanted, keep, added, dropped, probes, errors, ok: errors.length === 0 };
}
/** Write a planned basket change onto the launch row (the caller saves the launches file) and leave a note in the ledger. Shares already
 *  booked for dropped assets stay booked and claimable; only future rounds change. */
export function applyBasketChange(l, plan, { by = '', now = Math.floor(Date.now() / 1000) } = {}) {
  if (!plan?.ok) throw new Error(`cannot apply: ${(plan?.errors || ['no plan']).join('; ')}`);
  l.basketAssets = [...plan.wanted]; l.basketChangedAt = now; l.basketHistory = [...(l.basketHistory || []).slice(-9), { at: now, from: plan.before, to: plan.wanted, ...(by ? { by } : {}) }];
  try { recordPayout({ kind: 'note', mode: 'basket', pool: l.pool, symbol: l.symbol, quoteMint: l.quoteMint, quoteTicker: l.quoteTicker, amount: 0, claimed: 0, note: `basket changed: ${plan.before.length} → ${plan.wanted.length} assets (+${plan.added.length} / -${plan.dropped.length})${by ? ` by ${by.slice(0, 6)}…` : ''}`, at: now }); } catch {}
  return l;
}
/** Token-2022 mints with a transfer hook cannot be moved with a plain transfer, so they cannot be delivered. Checked once per mint, cached. */
const hookCache = new Map();
export async function assertBasketAssetsTransferable(assets) {
  const bad = [];
  for (const m of assets) { if (!hookCache.has(m)) { let h = false; try { h = await quoteHasTransferHook(m); } catch {} hookCache.set(m, h); } if (hookCache.get(m)) bad.push(m); }
  if (bad.length) throw new Error(`these basket assets have a transfer hook and cannot be delivered to holders: ${bad.map(m => tickerOf(m)).join(', ')}`);
}

// ---------- per-coin ledger file: owed[wallet][asset], vault totals, rounds, claims in flight ----------
const dir = () => path.resolve(process.env.SOLANA_BASKET_DIR || path.join(path.dirname(path.resolve(process.env.SOLANA_LAUNCHES_FILE || '.data/solana-launches.json')), 'basket'));
const fileOf = pool => path.join(dir(), `${pool}.json`);
const emptyState = () => ({ owed: {}, vault: {}, dust: {}, bought: {}, pushed: {}, spentRaw: '0', rounds: [], claims: {}, meta: {}, boost: {}, boostUsd: 0, boostAt: 0 }); // boost = stock earmarked from the vault for the next round: { [mint]: { raw, usd, price, ticker, decimals } }
// ui.83: the ledger file of a busy coin is megabytes (a thousand wallets × thirty assets), and the coin page, the wallet box and the keeper all read it
// several times a minute. Parsed once and kept until the file changes on disk (another process wrote it) or this process writes it.
const stateMem = new Map(); /* pool → { mtime, state } */
const stateMtime = pool => { try { return fs.statSync(fileOf(pool)).mtimeMs; } catch { return 0; } };
export function readBasketState(pool) { const mt = stateMtime(pool); const hit = stateMem.get(pool); if (hit && hit.mtime === mt && mt) return hit.state; const s = readJsonSafe(fileOf(pool), null); const state = s && typeof s === 'object' ? { ...emptyState(), ...s } : emptyState(); if (mt) stateMem.set(pool, { mtime: mt, state }); return state; }
export function writeBasketState(pool, s) { fs.mkdirSync(dir(), { recursive: true }); atomicWrite(fileOf(pool), JSON.stringify(s)); stateMem.set(pool, { mtime: stateMtime(pool), state: s }); }
export function listBasketPools() { try { return fs.readdirSync(dir()).filter(f => f.endsWith('.json')).map(f => f.slice(0, -5)); } catch { return []; } }
/** One writer per coin at a time inside this process (the keeper round and a claim from the site can overlap). */
const locks = new Map();
export async function withBasket(pool, fn) { const prev = locks.get(pool) || Promise.resolve(); let release; const next = new Promise(r => { release = r; }); locks.set(pool, prev.then(() => next)); await prev; try { return await fn(); } finally { release(); if (locks.get(pool) === next) locks.delete(pool); } }
const add = (obj, k, raw) => { obj[k] = (BigInt(obj[k] || '0') + raw).toString(); };
const sub = (obj, k, raw) => { const v = BigInt(obj[k] || '0') - raw; if (v > 0n) obj[k] = v.toString(); else delete obj[k]; };

// ---------- asset metadata (decimals, token program, ticker) ----------
const metaCache = new Map();
export function tickerOf(mint) { const q = loadQuoteRegistry().quotes.find(x => x.mint === mint); if (q?.ticker) return q.ticker; for (const [t, v] of Object.entries(KNOWN_EXTRAS)) if (v.mint === mint) return t; const c = basketCustomCatalog().custom[mint]; if (c?.ticker) return String(c.ticker); return mint.slice(0, 4) + '…'; }
export async function assetMeta(mint) {
  if (metaCache.has(mint)) return metaCache.get(mint);
  const q = loadQuoteRegistry().quotes.find(x => x.mint === mint) || basketCustomCatalog().custom[mint] || null; /* the registry first, then the admin catalog (ui.77) */
  let decimals = q?.decimals, program = q?.tokenProgram === 'token-2022' || q?.tokenProgram === 'token2022' ? TOKEN_2022_PROGRAM_ID : q?.tokenProgram === 'spl' ? TOKEN_PROGRAM_ID : null;
  if (!(decimals >= 0) || !program) { const conn = basketConnection(); const pk = new PublicKey(mint); const info = await conn.getAccountInfo(pk); if (!info) throw new Error('mint account not found'); program = info.owner.equals(TOKEN_2022_PROGRAM_ID) ? TOKEN_2022_PROGRAM_ID : TOKEN_PROGRAM_ID; const m = await getMint(conn, pk, 'confirmed', program); decimals = m.decimals; }
  const meta = { mint, decimals: Number(decimals), program, programId: program.toBase58(), ticker: q?.ticker || tickerOf(mint), name: q?.name || '', icon: q?.iconOverride || q?.icon || '' }; metaCache.set(mint, meta); return meta;
}
async function balanceOf(conn, mint, owner, program) { try { return (await getAccount(conn, getAssociatedTokenAddressSync(new PublicKey(mint), owner, false, program), 'confirmed', program)).amount; } catch { return 0n; } }

/** Every holder of the coin (owner + raw balance). With SOLANA_BASKET_RPC_URL set, the scan runs on that RPC first (getProgramAccounts
 *  on the token program, the heaviest call this module makes); otherwise, or if it fails, the shared holdersOf (Helius DAS, then the pool). */
export async function basketHolders(mint, exclude) {
  const url = String(process.env.SOLANA_BASKET_RPC_URL || '').trim();
  if (url) { try { const conn = basketConnection(); const mintInfo = await conn.getAccountInfo(new PublicKey(mint)); const program = mintInfo?.owner?.equals(TOKEN_2022_PROGRAM_ID) ? TOKEN_2022_PROGRAM_ID : TOKEN_PROGRAM_ID;
      const accounts = await conn.getParsedProgramAccounts(program, { filters: [...(program.equals(TOKEN_2022_PROGRAM_ID) ? [] : [{ dataSize: 165 }]), { memcmp: { offset: 0, bytes: mint } }] }); /* ui.257: a Token-2022 account's size depends on its extensions */ if (!accounts.length) throw new Error('0 accounts');
      const { aggregateHolders } = await import('./authorities.mjs'); // ui.70: excluded owners and every off-curve owner (pool and DEX vaults) dropped, same rule as holdersOf
      return aggregateHolders(accounts.map(a => ({ owner: a.account.data.parsed?.info?.owner, amount: a.account.data.parsed?.info?.tokenAmount?.amount || '0' })), exclude); } catch {} }
  const { holdersOf } = await import('./modes.mjs'); return holdersOf(mint, exclude);
}

// ---------- pure math ----------
/** Eligible wallets: at least `minHoldRaw`, largest first, capped. Pure. */
export function eligibleHolders(holders, minHoldRaw, cap = BASKET.maxRecipients) { return [...holders].filter(h => BigInt(h.amount) >= minHoldRaw).sort((a, b) => (BigInt(b.amount) > BigInt(a.amount) ? 1 : BigInt(b.amount) < BigInt(a.amount) ? -1 : 0)).slice(0, cap); }
export const minHoldRawOf = (decimals = SOLANA_ECON.baseDecimals) => BigInt(BASKET.minHoldTokens) * 10n ** BigInt(decimals);
/** Divide `boughtRaw` of one asset among holders pro-rata by balance (integer floor); what the floors leave is dust. Pure. */
export function allocate(boughtRaw, holders, totalEligible) {
  const shares = new Map(); let given = 0n; const total = totalEligible ?? holders.reduce((a, h) => a + BigInt(h.amount), 0n); if (total <= 0n || boughtRaw <= 0n) return { shares, dust: boughtRaw };
  for (const h of holders) { const s = boughtRaw * BigInt(h.amount) / total; if (s > 0n) { shares.set(h.owner, s); given += s; } }
  return { shares, dust: boughtRaw - given };
}
/** Which owed amounts get pushed this round. Pure: `hasAta(owner)` says whether the wallet already has a token account for the asset. */
export function pushPlan(entries, { priceUsd, decimals, hasAta, pushMinUsd = BASKET.pushMinUsd, ataMinUsd = BASKET.ataMinUsd }) {
  const out = []; for (const e of entries) { const raw = BigInt(e.raw); if (raw <= 0n) continue; const usd = Number(raw) / 10 ** decimals * priceUsd; const ata = hasAta(e.owner); if (ata ? usd >= pushMinUsd : usd >= ataMinUsd) out.push({ owner: e.owner, raw, usd, createAta: !ata }); } return out;
}

// ---------- chain touch points, injectable so the whole round can run offline (scripts/basket-sim.mjs) ----------
/** Every place the module touches the chain or the network. The defaults are the real ones; a simulation replaces them all. */
export function realDeps() {
  return {
    platform: () => platformKeypair(),
    holders: (mint, exclude) => basketHolders(mint, exclude),
    excluded: async (l, platform) => (await import('./modes.mjs')).excludedFor(l, platform),
    quotePrice: mint => jupiterUsdPrice(mint),
    prices: mints => jupiterUsdPrices(mints),
    meta: mint => assetMeta(mint),
    transferable: mints => assertBasketAssetsTransferable(mints),
    probe: mint => probeTradable(mint),
    markUntradable: (mint, error) => markUntradable(mint, error),
    obligations: async (mint, decimals) => (await import('./keeper.mjs')).obligationsRaw(mint, decimals), // module pots + treasury reserves + every basket ledger, so a boost never earmarks a holder-round pot that happens to sit in the same token account
    balanceOf: (mint, owner, program) => balanceOf(basketConnection(), mint, owner, program),
    vaultBalance: async (mint, owner, program) => { try { return (await getAccount(basketConnection(), getAssociatedTokenAddressSync(new PublicKey(mint), owner, false, program), 'confirmed', program)).amount; } catch (e) { if (/TokenAccountNotFound|could not find account|Invalid param: could not find/i.test(`${e?.name} ${e?.message}`)) return 0n; throw e; } }, // ui.115: strict: a missing account is 0, an RPC failure THROWS (balanceOf answers 0 to both, and 0 must never read as "the vault is empty")
    solBalance: async owner => BigInt(await basketConnection().getBalance(owner)), // ui.101: the top-up reads what the platform wallet holds free
    recordBonus: (usd, meta) => recordBonus(usd, meta),
    swap: async args => (await import('./modes.mjs')).swapResilient(args),
    accountInfos: keys => basketConnection().getMultipleAccountsInfo(keys),
    send: async (tx, signers) => (await import('./modes.mjs')).send(tx, signers),
    sendRaw: bytes => sendRaw(bytes),
    isBlocked: async owner => (await import('./blacklist.mjs')).isBlocked(owner),
    blockhash: () => solanaConnection().getLatestBlockhash('confirmed'),
    blockHeight: () => solanaConnection().getBlockHeight('confirmed'),
    statuses: async sigs => { const conn = solanaConnection(); const r = await conn.getSignatureStatuses(sigs); const missing = (r.value || []).map((v, i) => (v ? -1 : i)).filter(i => i >= 0); if (missing.length) { try { const r2 = await conn.getSignatureStatuses(missing.map(i => sigs[i]), { searchTransactionHistory: true }); missing.forEach((i, k) => { r.value[i] = r2.value?.[k] ?? null; }); } catch {} } return r; }, // the recent-status cache forgets a signature after a few minutes; a landed claim or push must never be called expired because of that
    recordPayout: row => recordPayout(row),
    recordWalletPayouts: rows => recordWalletPayouts(rows),
    recentTransfers: (pubkey, sinceSec) => recentTokenTransfers(pubkey, sinceSec),                   // reconcile: what the platform wallet sent, from the chain
    walletHasSig: (owner, sig) => walletEntries(walletPayouts(owner)).some(r => r.signature === sig), // reconcile: is this signature already in the wallet's payout index?
    now: () => Math.floor(Date.now() / 1000),
  };
}
/** Token transfers the platform wallet SIGNED, from its own transaction history since `sinceSec` (newest first): [{ sig, at, transfers: [{ source, destination,
 *  mint, amountRaw, authority }] }]. Walks outer and inner instructions of every confirmed transaction (spl-token / token-2022 transfer and transferChecked;
 *  `mint` is '' for a plain transfer, the log does not carry it). Failed transactions are skipped. `pageOf` / `parse` are injectable for tests. */
export async function recentTokenTransfers(pubkey, sinceSec, { conn = null, maxSigs = 6000, batch = 40, concurrency = 4, log = () => {}, pageOf = null, parse = null } = {}) {
  const c = conn || solanaConnection(); const pk = new PublicKey(pubkey); const me = pk.toBase58(); const since = Number(sinceSec) || 0;
  const page = pageOf || (opts => c.getSignaturesForAddress(pk, { limit: 1000, ...opts }, 'confirmed'));
  const one = async sig => { for (let i = 0; i < 3; i++) { try { return await c.getParsedTransaction(sig, { maxSupportedTransactionVersion: 255, commitment: 'confirmed' }); } catch (e) { if (i === 2) { log(`  🧺 reconcile: ${sig.slice(0, 8)}… could not be read (${String(e?.message || e).slice(0, 60)}), skipped`); return null; } await new Promise(r => setTimeout(r, 800 * (i + 1))); } } return null; };
  const parser = parse || (async sigs => { try { const r = await c.getParsedTransactions(sigs, { maxSupportedTransactionVersion: 255, commitment: 'confirmed' }); if (Array.isArray(r) && r.length === sigs.length) return r; } catch {} /* a node that refuses the batch: one by one */ const out = []; for (const sg of sigs) out.push(await one(sg)); return out; });
  const sigs = []; let before = undefined; let pages = 0;
  while (sigs.length < maxSigs && pages < 20) { pages++; const rows = await page(before ? { before } : {}); if (!rows?.length) break; for (const r of rows) { if (Number(r.blockTime || 0) && Number(r.blockTime) < since) { before = null; break; } if (!r.err) sigs.push({ sig: r.signature, at: Number(r.blockTime || 0) }); } if (before === null || rows.length < 1000) break; before = rows[rows.length - 1].signature; }
  log(`  🧺 reconcile: ${sigs.length} transactions by the platform wallet since ${new Date(since * 1000).toISOString().slice(0, 16).replace('T', ' ')} UTC, reading them`);
  const out = []; const chunks = []; for (let i = 0; i < sigs.length; i += batch) chunks.push(sigs.slice(i, i + batch)); let k = 0;
  const worker = async () => { while (k < chunks.length) { const ch = chunks[k++]; const txs = await parser(ch.map(x => x.sig)); (txs || []).forEach((tx, i) => { if (!tx?.meta || tx.meta.err) return; const transfers = parsedTokenTransfers(tx, me); if (transfers.length) out.push({ sig: ch[i].sig, at: ch[i].at || Number(tx.blockTime || 0), transfers }); }); } };
  await Promise.all(Array.from({ length: Math.min(concurrency, chunks.length || 1) }, worker));
  return out.sort((a, b) => b.at - a.at);
}
/** The token transfers `authority` signed inside one parsed transaction (outer + inner instructions). Pure. */
export function parsedTokenTransfers(tx, authority) {
  const list = []; const outer = tx?.transaction?.message?.instructions || []; const inner = (tx?.meta?.innerInstructions || []).flatMap(x => x.instructions || []);
  for (const ix of [...outer, ...inner]) { const p = ix?.parsed; if (!p || typeof p !== 'object') continue; if (!['spl-token', 'spl-token-2022'].includes(String(ix.program || '')) && !/^Token/.test(String(ix.programId || ''))) continue; if (p.type !== 'transfer' && p.type !== 'transferChecked') continue;
    const info = p.info || {}; const auth = String(info.authority || info.multisigAuthority || ''); if (authority && auth !== authority) continue;
    list.push({ source: String(info.source || ''), destination: String(info.destination || ''), mint: String(info.mint || ''), amountRaw: String(info.tokenAmount?.amount ?? info.amount ?? '0'), authority: auth }); }
  return list;
}
const withDeps = d => { const base = { ...realDeps(), ...(d || {}) }; if (d?.balanceOf && !d?.vaultBalance) base.vaultBalance = d.balanceOf; /* a test or a simulator that fakes the chain fakes the vault the same way */ return base; };

// ---------- the round ----------
/** Buy the basket with the pot and book every eligible holder's share; then push what can be pushed. Called by routeShare with the
 *  holders' pot (pair token, raw) already in the platform wallet. Returns what was spent so the caller can carry the rest. */
// ---- ui.101: the platform's top-up ("bonus") on basket rounds. A small ledger per UTC day lives beside the basket files (not .json, so it is never read as a pool).
const bonusFile = () => path.join(dir(), 'bonus.ledger');
export function bonusLedger() { try { const j = JSON.parse(fs.readFileSync(bonusFile(), 'utf8')); return j && typeof j === 'object' ? j : { days: {}, totalUsd: 0 }; } catch { return { days: {}, totalUsd: 0 }; } }
const dayKey = t => new Date(t * 1000).toISOString().slice(0, 10);
export function bonusSpentToday(now = Math.floor(Date.now() / 1000)) { return Number(bonusLedger().days?.[dayKey(now)] || 0); }
export function recordBonus(usd, { pool = '', symbol = '', now = Math.floor(Date.now() / 1000) } = {}) {
  if (!(usd > 0)) return; const L = bonusLedger(); L.days ||= {}; const k = dayKey(now); L.days[k] = Number(L.days[k] || 0) + usd; L.totalUsd = Number(L.totalUsd || 0) + usd; L.rounds = Number(L.rounds || 0) + 1; L.last = { at: now, pool, symbol, usd };
  for (const d of Object.keys(L.days)) if (Object.keys(L.days).length > 60 && d < dayKey(now - 60 * 86400)) delete L.days[d];
  fs.mkdirSync(dir(), { recursive: true }); atomicWrite(bonusFile(), JSON.stringify(L));
}
/** How much the platform adds to this round, in quote raw: the pot × bonusPct, capped per round, per day, and by what the platform wallet
 *  holds FREE in the pair token beyond every pot, obligation and reserve. Pure given the deps; never throws (a failed read means no bonus). */
export async function bonusFor(l, pending, { quoteUsd, dec, D, platform, log = () => {} }) {
  const pct = Number(BASKET.bonusPct) || 0; if (!(pct > 0) || pending <= 0n || !(quoteUsd > 0)) return { raw: 0n, usd: 0, pct, why: pct > 0 ? 'no pot or no price' : 'off' };
  const toRaw = u => BigInt(Math.floor(u / quoteUsd * 10 ** dec)); const toUsd = r => Number(r) / 10 ** dec * quoteUsd;
  let raw = pending * BigInt(Math.round(pct * 100)) / 10_000n; let why = '';
  if (toUsd(raw) > BASKET.bonusMaxUsd) { raw = toRaw(BASKET.bonusMaxUsd); why = `capped at $${BASKET.bonusMaxUsd} per round`; }
  const left = BASKET.bonusDailyUsd - bonusSpentToday(D.now()); if (left <= 0) return { raw: 0n, usd: 0, pct, why: `daily top-up budget ($${BASKET.bonusDailyUsd}) used` }; if (toUsd(raw) > left) { raw = toRaw(left); why = `capped by the daily budget ($${left.toFixed(2)} left)`; }
  try {
    const isSol = l.quoteMint === SOL_MINT_ADDRESS; const balance = isSol ? BigInt(await D.solBalance(platform.publicKey)) : await D.balanceOf(l.quoteMint, platform.publicKey, (await D.meta(l.quoteMint)).program);
    const oblig = await D.obligations(l.quoteMint, dec); const reserve = toRaw(BASKET.bonusReserveUsd) + (isSol ? BigInt(Math.floor(Number(process.env.SOLANA_TREASURY_SOL_BUFFER || 1) * 1e9)) : 0n);
    const free = balance - oblig - reserve;
    if (free <= 0n) { log(`  🧺 ${l.symbol}: no top-up this round, the platform wallet has nothing free in ${l.quoteTicker} beyond pots and reserves`); return { raw: 0n, usd: 0, pct, why: 'nothing free in the platform wallet' }; }
    if (raw > free) { raw = free; why = `capped by what is free in the platform wallet ($${toUsd(free).toFixed(2)})`; }
  } catch (e) { log(`  🧺 ${l.symbol}: no top-up this round, could not read the platform wallet · ${String(e?.message || e).slice(0, 100)}`); return { raw: 0n, usd: 0, pct, why: 'wallet unreadable' }; }
  return { raw, usd: toUsd(raw), pct, why };
}
export async function runBasketRound(l, pendingRaw, { dry = false, log = () => {}, deps } = {}) {
  const D = withDeps(deps); const platform = D.platform(); const dec = l.quoteDecimals || 9; const usd = await D.quotePrice(l.quoteMint).catch(() => 0); const pending = BigInt(pendingRaw); const potUsd = Number(pending) / 10 ** dec * usd;
  const allow = basketAllowlist(); const assets = [...new Set((l.basketAssets || []).map(String))].filter(m => { const ok = assetAllowed(tickerOf(m), allow); if (!ok) log(`  🧺 ${l.symbol}: ${tickerOf(m)} is off the allowlist, takes no slice (its share goes to the kept assets)`); return ok; }); /* ui.100: the allowlist holds even before the record is trimmed */ if (!assets.length) return { action: 'no-assets', reason: 'this coin has no basket', spentRaw: 0n, eligible: 0 };
  const minHoldRaw = minHoldRawOf(); const all = await D.holders(l.mint, await D.excluded(l, platform)); const holders = eligibleHolders(all, minHoldRaw); const totalEligible = holders.reduce((a, h) => a + BigInt(h.amount), 0n);
  if (!holders.length) return { action: 'no-eligible-holders', reason: `no wallet holds ${BASKET.minHoldTokens.toLocaleString('en-US')} ${l.symbol} yet (${all.length} holders)`, spentRaw: 0n, eligible: 0, potUsd };
  const perAssetUsd = potUsd / assets.length;
  if (dry) { const em = basketEarmark(l.pool); const bonus = await bonusFor(l, pending, { quoteUsd: usd, dec, D, platform, log }); return { action: 'dry', eligible: holders.length, potUsd, assets: assets.length, perAssetUsd: (potUsd + bonus.usd) / assets.length, bonusUsd: bonus.usd, bonusPct: bonus.pct, spentRaw: 0n, vaultUsd: em.usd, vaultAssets: em.assets }; }
  const S = readBasketState(l.pool); const now = D.now();
  await settleClaims(l, S, D).catch(() => {}); // a claim that landed or expired since the last round is booked before shares move
  const metas = {}; for (const a of assets) { try { metas[a] = await D.meta(a); } catch (e) { log(`  🧺 ${l.symbol}: ${a.slice(0, 6)}… unreadable mint, skipped this round · ${String(e?.message || e).slice(0, 80)}`); } }
  let prices = new Map(); try { prices = await D.prices(Object.keys(metas)); } catch {}
  await D.transferable(Object.keys(metas)).catch(e => { log(`  🧺 ${l.symbol}: ${String(e?.message || e).slice(0, 160)}`); for (const m of Object.keys(metas)) if (hookCache.get(m)) delete metas[m]; });
  // 1. BUY: one equal slice per asset that can be bought RIGHT NOW (priced, and Jupiter routes into it). An asset with no price or no route
  //    sits out this round and takes no slice, so the others get the whole pot; it is re-probed within the hour and rejoins when it routes.
  const failed = []; const buyable = []; const earmark = Object.fromEntries(Object.entries(S.boost || {}).filter(([, e]) => BigInt(e?.raw || '0') > 0n)); const hasEarmark = Object.keys(earmark).length > 0;
  const floor = Math.max(BASKET.minUsd, assets.length * BASKET.minPerAssetUsd); const potOk = pending > 0n && potUsd >= floor; // a boost can bring the round in under the pot floor: then only the earmark is booked and the pot is carried untouched
  if (potOk) for (const a of Object.keys(metas)) { const m = metas[a]; if (!(prices.get(a) > 0)) { failed.push({ mint: a, ticker: m.ticker, error: 'no price' }); continue; } let t = null; try { t = await D.probe(a); } catch {} if (t && t.ok === false) { failed.push({ mint: a, ticker: m.ticker, error: `no Jupiter route (${t.error || 'not tradable'})` }); continue; } buyable.push(a); }
  else if (pending > 0n) log(`  🧺 ${l.symbol}: pot $${potUsd.toFixed(2)} is under the $${floor} floor, carried; only the vault earmark is booked this round`);
  if (!buyable.length && !hasEarmark) { log(`  🧺 ${l.symbol}: none of the ${assets.length} assets is routable on Jupiter right now, pot carried`); return { action: 'nothing-buyable', reason: failed.map(f => `${f.ticker}: ${f.error}`).join(' · ').slice(0, 200), spentRaw: 0n, leftRaw: pending, eligible: holders.length, assets: 0, pushed: 0, failed, potUsd, buyable: 0, vaultUsd: 0 }; }
  // ui.101: the platform's top-up joins the pot before it is sliced. Holders get pot + bonus worth of stock; the bonus never touches the pot.
  const bonus = buyable.length ? await bonusFor(l, pending, { quoteUsd: usd, dec, D, platform, log }) : { raw: 0n, usd: 0, pct: BASKET.bonusPct, why: '' };
  if (bonus.raw > 0n) log(`  🧺 ${l.symbol}: Ember adds ${Number(bonus.raw) / 10 ** dec} ${l.quoteTicker} (≈ $${bonus.usd.toFixed(2)}, +${bonus.pct}%${bonus.why ? `, ${bonus.why}` : ''}) on top of the $${potUsd.toFixed(2)} pot this round`);
  const budget = pending + bonus.raw; const slice = buyable.length ? budget / BigInt(buyable.length) : 0n; const bought = {}; let spent = 0n;
  // 🪟 Discount Window (solana/window.mjs): every routable stock keeps its slice of the budget, and only the stocks whose window is open (at or under the coin's cap against the
  //    share, the slice's own price impact counted) are bought this round. A closed window's slice stays in the pot. The gate never throws and never opens on a doubt. An open
  //    window is bought through windowSwap, not the basket's swap: one attempt, Jupiter's quote held to the same cap, the room under the cap as the slippage (the basket's
  //    own swap allows 3% and widens on a retry, which a cap of a quarter of a percent cannot live with). What each buy came to is written onto the round's public log.
  let open = buyable; let W = null, gate = null; const fills = [];
  if (l.window && buyable.length) { W = { ...(await import('./window.mjs')), ...(D.window || {}) }; gate = await W.windowRound(l, buyable.map(a => ({ mint: a, ticker: metas[a].ticker })), { potUsd: Number(budget) / 10 ** dec * usd, log }); open = buyable.filter(a => gate.allow.has(a)); for (const d of gate.plan.decisions) if (!d.ok) failed.push({ mint: d.mint, ticker: d.ticker, error: `window closed (${d.codes.join(', ') || 'gate'})` }); }
  for (const a of open) { const m = metas[a];
    const before = await D.balanceOf(a, platform.publicKey, m.program);
    try { const r = gate ? await W.windowSwap({ inputMint: l.quoteMint, inputDecimals: dec, outputMint: a, outputDecimals: m.decimals, amountRaw: slice, platform, row: gate.rows.get(a), capBps: gate.plan.capBps }) : await D.swap({ inputMint: l.quoteMint, outputMint: a, amountRaw: slice, platform, slippageBps: BASKET.slippageBps, maxImpactPct: BASKET.maxImpactPct }); const after = await D.balanceOf(a, platform.publicKey, m.program); const got = after > before ? after - before : 0n;
      if (r.spentRaw > 0n) { spent += r.spentRaw; bought[a] = { raw: got, spentRaw: r.spentRaw, sig: r.sig }; if (gate) fills.push({ mint: a, ok: true, sig: r.sig, gotRaw: got.toString(), decimals: m.decimals, ...(r.window || {}) }); log(`  🧺 ${l.symbol}: bought ${Number(got) / 10 ** m.decimals} ${m.ticker} for ${Number(r.spentRaw) / 10 ** dec} ${l.quoteTicker} · ${r.sig}`); } else failed.push({ mint: a, ticker: m.ticker, error: 'nothing spent' }); }
    catch (e) { const msg = String(e?.message || e); failed.push({ mint: a, ticker: m.ticker, error: msg.slice(0, 100) }); if (gate) fills.push({ mint: a, ok: false, code: e?.window?.code || 'swap', error: e?.window?.text || msg }); if (routingError(msg)) { try { D.markUntradable(a, msg); } catch {} } log(`  🧺 ${l.symbol}: ${m.ticker} buy failed, slice carried${routingError(msg) ? ', asset paused until it routes again' : ''} · ${msg.slice(0, 100)}`); } }
  if (gate && fills.length) { try { W.settleWindowRound(l.pool, gate.plan.at, fills); } catch (e) { log(`  🪟 ${l.symbol}: the fills could not be written onto the round's log · ${String(e?.message || e).slice(0, 80)}`); } }
  // 1b. EARMARK: what a boost set aside from the vault joins this round's booking, capped at what the wallet still holds beyond every other obligation.
  //     Nothing is bought for it: a boost only ever hands out stock the platform already holds.
  let vaultUsd = 0; const fromVault = {};
  if (hasEarmark) {
    for (const [a, e] of Object.entries(earmark)) { const want = BigInt(e.raw); if (!metas[a]) { try { metas[a] = await D.meta(a); } catch { failed.push({ mint: a, ticker: e.ticker || a.slice(0, 6), error: 'earmarked mint unreadable' }); continue; } } const m = metas[a];
      const bal = await D.balanceOf(a, platform.publicKey, m.program); const others = (await D.obligations(a, m.decimals)) - want; const avail = bal > others ? bal - others : 0n; const take = want < avail ? want : avail;
      if (take <= 0n) { failed.push({ mint: a, ticker: m.ticker, error: 'earmarked stock is no longer in the wallet' }); continue; }
      fromVault[a] = take; const cur = bought[a] || { raw: 0n, spentRaw: 0n, sig: '' }; bought[a] = { ...cur, raw: cur.raw + take, vaultRaw: take }; vaultUsd += Number(take) / 10 ** m.decimals * (prices.get(a) || Number(e.price || 0));
      if (take < want) log(`  🧺 ${l.symbol}: only ${Number(take) / 10 ** m.decimals} of the ${Number(want) / 10 ** m.decimals} ${m.ticker} earmarked is still free in the wallet, booking that`); }
    S.boost = {}; S.boostUsd = 0; S.boostAt = 0; if (vaultUsd > 0) log(`  🧺 ${l.symbol}: ≈ $${vaultUsd.toFixed(2)} of ${Object.keys(fromVault).length} assets from the vault joins this round`); }
  // the pot pays its share of what was actually swapped, the platform the rest, in the ratio the slices were cut
  const bonusSpent = budget > 0n && bonus.raw > 0n ? spent * bonus.raw / budget : 0n; const potSpent = spent - bonusSpent; const bonusUsd = Number(bonusSpent) / 10 ** dec * usd;
  if (bonusSpent > 0n) D.recordBonus(bonusUsd, { pool: l.pool, symbol: l.symbol, now });
  // 2. BOOK: every eligible wallet's share of every asset bought (or earmarked), pro-rata by balance. Floors leave dust in the vault.
  const roundAssets = {}; const hadOwed = new Set(Object.keys(S.owed)); const bookedOwners = new Set();
  for (const [a, b] of Object.entries(bought)) { if (b.raw <= 0n) continue; const carry = BigInt(S.dust[a] || '0'); const { shares, dust } = allocate(b.raw + carry, holders, totalEligible); /* last round's dust rides along */ for (const [owner, s] of shares) { S.owed[owner] ||= {}; add(S.owed[owner], a, s); bookedOwners.add(owner); } S.dust[a] = dust.toString(); add(S.vault, a, b.raw); add(S.bought, a, b.raw); if (b.vaultRaw) { S.boosted ||= {}; add(S.boosted, a, b.vaultRaw); } S.meta[a] = { ticker: metas[a].ticker, decimals: metas[a].decimals, program: metas[a].programId }; roundAssets[a] = { raw: b.raw.toString(), spentRaw: b.spentRaw.toString(), sig: b.sig, ticker: metas[a].ticker, ...(b.vaultRaw ? { vaultRaw: b.vaultRaw.toString() } : {}) }; }
  S.spentRaw = (BigInt(S.spentRaw || '0') + spent).toString(); S.bonusRaw = (BigInt(S.bonusRaw || '0') + bonusSpent).toString(); S.bonusUsd = Number(S.bonusUsd || 0) + bonusUsd;
  // how long each wallet's shares have been stacking: rounds booked since it last had nothing owed (the card shows "stacked over N rounds since …")
  S.stack ||= {}; for (const o of bookedOwners) { const prev = hadOwed.has(o) ? S.stack[o] : null; S.stack[o] = { since: prev?.since || now, rounds: (prev?.rounds || 0) + 1, at: now }; } for (const o of Object.keys(S.stack)) if (!S.owed[o]) delete S.stack[o];
  // 3. PUSH what can be pushed without rent (or with rent once it is worth it); the rest stays owed and claimable.
  let push = { count: 0, usd: 0, sigs: [] }; try { push = await pushOwed(l, S, { platform, prices, metas, log, now, deps: D }); } catch (e) { log(`  🧺 ${l.symbol}: push failed, everything stays claimable · ${String(e?.message || e).slice(0, 120)}`); }
  S.rounds = [...(S.rounds || []).slice(-47), { at: now, potRaw: pending.toString(), spentRaw: spent.toString(), potSpentRaw: potSpent.toString(), bonusRaw: bonusSpent.toString(), bonusUsd, bonusPct: bonus.pct, potUsd, quoteUsd: usd, eligible: holders.length, totalEligibleRaw: totalEligible.toString(), assets: roundAssets, buyable: buyable.length, pushed: push.count, pushedUsd: push.usd, pushSigs: push.sigs.slice(0, 12), vaultUsd, vaultAssets: Object.keys(fromVault).length, failed: failed.map(f => `${f.ticker}: ${f.error}`) }];
  S.lastEligible = holders.length; S.lastRoundAt = now; writeBasketState(l.pool, S);
  if (spent > 0n || vaultUsd > 0) D.recordPayout({ mode: 'basket', pool: l.pool, symbol: l.symbol, quoteMint: l.quoteMint, quoteTicker: l.quoteTicker, quoteDecimals: dec, quoteUsd: usd, kind: 'basket', amount: Number(spent) / 10 ** dec, paidQuote: Number(spent) / 10 ** dec, potQuote: Number(potSpent) / 10 ** dec, bonusQuote: Number(bonusSpent) / 10 ** dec, bonusUsd, recipients: holders.length, assets: Object.keys(bought).length, pushed: push.count, claimed: 0, vaultUsd, signature: Object.values(bought).find(b => b.sig)?.sig || '', at: now, note: `${spent > 0n ? `bought ${Object.values(bought).filter(b => b.spentRaw > 0n).length} of ${assets.length} assets (${buyable.length} routable)` : potOk ? 'nothing bought' : 'pot under the floor, carried'}${bonusSpent > 0n ? ` · Ember added ≈ $${bonusUsd.toFixed(2)} (+${bonus.pct}% top-up)` : ''}${vaultUsd > 0 ? ` · ≈ $${vaultUsd.toFixed(2)} of ${Object.keys(fromVault).length} assets from the vault (boost)` : ''} for ${holders.length} wallets holding ≥ ${BASKET.minHoldTokens.toLocaleString('en-US')}${failed.length ? ` · skipped ${failed.map(f => f.ticker).join(', ')}` : ''}` });
  const did = spent > 0n || vaultUsd > 0;
  return { action: did ? 'basket-round' : 'nothing-bought', reason: did ? '' : failed.map(f => `${f.ticker}: ${f.error}`).join(' · ').slice(0, 200), spentRaw: potSpent, bonusRaw: bonusSpent, bonusUsd, bonusPct: bonus.pct, boughtRaw: spent, leftRaw: pending - potSpent, eligible: holders.length, assets: Object.keys(bought).length, buyable: buyable.length, pushed: push.count, pushedUsd: push.usd, failed, potUsd, vaultUsd, vaultAssets: Object.keys(fromVault).length };
}

/** Deliver owed amounts that qualify (see pushPlan). Never to a wallet with a claim in flight, never to a blacklisted wallet. Transfers of
 *  every asset are pooled and sent BASKET.perTx per transaction (a transaction can carry several mints), so a round with one push per
 *  asset costs a handful of transactions, not thirty. Mutates S. */
/** ui.115: what the vault holds of one asset against the whole ledger's owed. A transfer of more than the wallet holds is refused by the token program
 *  with 0x1, which every wallet shows as "insufficient balance" as if it were the holder's; so a short asset is held back and named instead. null = unknown (RPC). */
export async function vaultHave(D, S, mint, platformPk, program) { let have = null; try { have = BigInt(await D.vaultBalance(mint, platformPk, program)); } catch { return null; } try { const held = (D.reserveHeld || (async m => (await import('./reserve.mjs')).reserveHeldRaw(m)))(mint); const r = BigInt(await held); have = have > r ? have - r : 0n; } catch {} /* 🅧 ui.329: a Reserve coin's holdings sit in the same wallet and belong to its redeemers: never a basket's to push */ const owedAll = Object.values(S.owed || {}).reduce((a, o) => a + BigInt(o?.[mint] || '0'), 0n); S.vaultShort ||= {}; if (have < owedAll) S.vaultShort[mint] = { at: D.now(), haveRaw: have.toString(), owedRaw: owedAll.toString() }; else delete S.vaultShort[mint]; return have; }
/** What a push would deliver right now: every owed entry that clears the thresholds, with whether its token account exists. `wallets` narrows it. */
export async function buildPushPlan(S, { platform, prices, metas, deps, pushMinUsd = BASKET.pushMinUsd, ataMinUsd = BASKET.ataMinUsd, wallets = null, retryFailed = false, walletMinUsd = 0 }) {
  const D = withDeps(deps); const plan = []; const skipped = { small: 0, smallUsd: 0, inFlight: new Set(), blocked: 0, failed: 0, unpriced: [], underWalletFloor: 0, underWalletFloorUsd: 0 }; let only = wallets && wallets.size ? wallets : null;
  if (walletMinUsd > 0) { // a wallet is worth delivering to as a whole or not at all: total up everything it is owed, in USD, and drop the wallets under the floor
    const keep = new Set(); for (const [owner, o] of Object.entries(S.owed)) { if (only && !only.has(owner)) continue; let usd = 0; for (const [a, raw] of Object.entries(o)) { const m = metas[a]; const price = prices.get(a) || 0; if (m && price > 0) usd += Number(raw) / 10 ** m.decimals * price; } if (usd >= walletMinUsd) keep.add(owner); else { skipped.underWalletFloor++; skipped.underWalletFloorUsd += usd; } }
    only = keep; }
  for (const a of Object.keys(metas)) { const m = metas[a]; const price = prices.get(a) || 0; if (!(price > 0)) { skipped.unpriced.push(m.ticker || a); continue; }
    const entries = []; for (const [owner, o] of Object.entries(S.owed)) { if (!o[a] || (only && !only.has(owner))) continue; if (S.claims[owner]) { skipped.inFlight.add(owner); continue; } if (await D.isBlocked(owner)) { skipped.blocked++; continue; } const f = S.pushFailed?.[owner]?.[a]; if (f && !retryFailed && (D.now() - Number(f.at || 0)) < BASKET.pushRetryHours * 3600) { skipped.failed = (skipped.failed || 0) + 1; continue; } entries.push({ owner, raw: o[a] }); } if (!entries.length) continue;
    const mintPk = new PublicKey(a); const atas = entries.map(e => getAssociatedTokenAddressSync(mintPk, new PublicKey(e.owner), true, m.program)); const infos = []; for (let i = 0; i < atas.length; i += 100) infos.push(...await D.accountInfos(atas.slice(i, i + 100)));
    const has = new Map(entries.map((e, i) => [e.owner, Boolean(infos[i])])); let rows = pushPlan(entries, { priceUsd: price, decimals: m.decimals, hasAta: o => has.get(o) === true, pushMinUsd, ataMinUsd }); const took = new Set(rows.map(r => r.owner));
    for (const e of entries) if (!took.has(e.owner)) { skipped.small++; skipped.smallUsd += Number(e.raw) / 10 ** m.decimals * price; }
    const have = await vaultHave(D, S, a, platform.publicKey, m.program); if (have != null) { let left = have; const fit = []; for (const r of rows) { if (BigInt(r.raw) <= left) { left -= BigInt(r.raw); fit.push(r); } else { skipped.vaultShort = (skipped.vaultShort || 0) + 1; skipped.vaultShortUsd = (skipped.vaultShortUsd || 0) + Number(r.raw) / 10 ** m.decimals * price; (skipped.vaultShortAssets ||= new Set()).add(m.ticker || a); } } rows = fit; } /* ui.115: a delivery the wallet cannot cover is not sent (it would be refused with 0x1 and marked as a failed delivery for 24 h); it waits for the vault */
    for (const r of rows) plan.push({ ...r, mint: a, m, mintPk, fromAta: getAssociatedTokenAddressSync(mintPk, platform.publicKey, false, m.program) }); }
  return { plan, skipped: { ...skipped, inFlight: skipped.inFlight.size, vaultShortAssets: [...(skipped.vaultShortAssets || [])] } };
}
/** What went wrong, in one line: the program error code and the log line that names it, never the whole simulation dump. */
export function pushErrorText(e) { const msg = String(e?.message || e || '').replace(/\s+/g, ' '); const code = msg.match(/custom program error: (0x[0-9a-f]+)/i)?.[1] || ''; const ix = msg.match(/Instruction (\d+)/)?.[1]; const logs = Array.isArray(e?.logs) ? e.logs : (Array.isArray(e?.transactionLogs) ? e.transactionLogs : []); const said = x => /Error|failed|frozen|hook|not allowed|denied|blocked/i.test(x) && !/^Program .* consumed/.test(x); const why = logs.filter(x => /^Program log: /.test(x) && said(x)).slice(-1)[0] || logs.filter(said).slice(-1)[0] || ''; const known = { '0x11': 'token account is frozen', '0x1': 'insufficient funds', '0x3': 'owner mismatch', '0x8': 'account not initialised', '0xd': 'mint mismatch', '0x26': 'transfer hook refused' }[code] || ''; return [code ? `${code}${known ? ` (${known})` : ''}` : '', ix ? `instruction ${ix}` : '', why.replace(/^Program log: /, '').slice(0, 120), !code && !why ? msg.slice(0, 160) : ''].filter(Boolean).join(' · ').slice(0, 240); }
export async function pushOwed(l, S, { platform, prices, metas, log = () => {}, now = Math.floor(Date.now() / 1000), deps, pushMinUsd, ataMinUsd, wallets, retryFailed = false, walletMinUsd = 0, onProgress = null, shouldStop = null }) {
  const D = withDeps(deps); let count = 0, usdTotal = 0, unconfirmed = 0, failed = 0, stopped = false; const sigs = []; const rows = []; const { plan, skipped: planSkipped } = await buildPushPlan(S, { platform, prices, metas, deps: D, pushMinUsd, ataMinUsd, wallets, retryFailed, walletMinUsd });
  if (planSkipped.vaultShort) log(`  🧺 ${l.symbol}: VAULT SHORT · ${planSkipped.vaultShort} deliver${planSkipped.vaultShort === 1 ? 'y' : 'ies'} (≈ $${Number(planSkipped.vaultShortUsd || 0).toFixed(2)}) of ${planSkipped.vaultShortAssets.join(', ')} wait: the wallet holds less than holders are owed · npm run basket:refill`);
  const progress = chunkRows => { if (chunkRows.length) { try { D.recordWalletPayouts(chunkRows); } catch {} } try { onProgress?.(); } catch {} }; /* every landed or parked transaction is booked on disk at once (ui.94): a restart mid-push loses nothing and can never deliver twice */
  const tickers = chunk => [...new Set(chunk.map(r => r.m.ticker))].join(', ');
  const book = (chunk, sig) => { const mine = []; for (const r of chunk) { sub(S.owed[r.owner], r.mint, r.raw); if (!Object.keys(S.owed[r.owner]).length) delete S.owed[r.owner]; sub(S.vault, r.mint, r.raw); add(S.pushed, r.mint, r.raw); count++; usdTotal += r.usd; if (S.pushFailed?.[r.owner]?.[r.mint]) { delete S.pushFailed[r.owner][r.mint]; if (!Object.keys(S.pushFailed[r.owner]).length) delete S.pushFailed[r.owner]; } mine.push({ wallet: r.owner, amount: Number(r.raw) / 10 ** r.m.decimals, usd: r.usd, unit: r.m.ticker, kind: 'basket', pool: l.pool, symbol: l.symbol, quoteTicker: r.m.ticker, signature: sig, at: now }); } rows.push(...mine); progress(mine); };
  const park = (chunk, sig) => { unconfirmed++; for (const r of chunk) { sub(S.owed[r.owner], r.mint, r.raw); if (!Object.keys(S.owed[r.owner] || {}).length) delete S.owed[r.owner]; const c = S.claims[r.owner] ||= { at: now, lastValidBlockHeight: 0, txs: [], push: true }; let t = c.txs.find(x => x.sig === sig); if (!t) { t = { sig, assets: {}, push: true }; c.txs.push(t); } t.assets[r.mint] = (BigInt(t.assets[r.mint] || '0') + r.raw).toString(); } progress([]); log(`  🧺 ${l.symbol}: push of ${chunk.length} (${tickers(chunk)}) sent but not confirmed in time · ${sig.slice(0, 12)}… · parked as in flight, booked when it lands or handed back if it never does`); };
  /** One transaction for a chunk, up to `tries` attempts. Returns 'ok' | 'parked' | the error (nothing landed). */
  const attempt = async (chunk, tries) => { let last = null; for (let a = 0; a < tries; a++) { try { const tx = new Transaction(); for (const r of chunk) { const ata = getAssociatedTokenAddressSync(r.mintPk, new PublicKey(r.owner), true, r.m.program); if (r.createAta) tx.add(createAssociatedTokenAccountIdempotentInstruction(platform.publicKey, ata, new PublicKey(r.owner), r.mintPk, r.m.program)); tx.add(createTransferCheckedInstruction(r.fromAta, r.mintPk, ata, platform.publicKey, r.raw, r.m.decimals, [], r.m.program)); }
      const sig = await D.send(tx, [platform]); sigs.push(sig); book(chunk, sig); return 'ok'; }
    catch (e) { const sig = e?.sig || e?.signature || ''; if (sig && e?.landed !== false) { park(chunk, sig); return 'parked'; } /* sent, not confirmed: NEVER resend (that paid holders twice and left the vault short) */ last = e; if (/custom program error|Instruction \d+|simulation|Simulation/i.test(String(e?.message || ''))) break; /* a deterministic refusal: retrying the same bytes changes nothing */ if (a < tries - 1) await new Promise(r => setTimeout(r, 1500)); } } return last; };
  for (let i = 0; i < plan.length; i += BASKET.perTx) { if (shouldStop?.()) { stopped = true; log(`  🧺 ${l.symbol}: push stopped on request after ${count} deliveries · ${plan.length - i} left owed and claimable`); break; } const chunk = plan.slice(i, i + BASKET.perTx); const r = await attempt(chunk, 3); if (r === 'ok' || r === 'parked') continue;
    if (chunk.length > 1) { // one bad delivery must not hold four good ones hostage every round: send each on its own, keep the ones that pass, remember the ones that do not
      log(`  🧺 ${l.symbol}: push of ${chunk.length} (${tickers(chunk)}) refused · ${pushErrorText(r)} · retrying one by one`);
      for (const one of chunk) { const r1 = await attempt([one], 2); if (r1 === 'ok' || r1 === 'parked') continue; failed++; S.pushFailed ||= {}; (S.pushFailed[one.owner] ||= {})[one.mint] = { error: pushErrorText(r1), at: now, n: Number(S.pushFailed[one.owner]?.[one.mint]?.n || 0) + 1 }; log(`  🧺 ${l.symbol}: ${one.m.ticker} → ${one.owner.slice(0, 4)}…${one.owner.slice(-4)} cannot be delivered (${pushErrorText(r1)}) · stays claimable, auto-delivery retried in ${BASKET.pushRetryHours} h`); } }
    else { const one = chunk[0]; failed++; S.pushFailed ||= {}; (S.pushFailed[one.owner] ||= {})[one.mint] = { error: pushErrorText(r), at: now, n: Number(S.pushFailed[one.owner]?.[one.mint]?.n || 0) + 1 }; log(`  🧺 ${l.symbol}: ${one.m.ticker} → ${one.owner.slice(0, 4)}…${one.owner.slice(-4)} cannot be delivered (${pushErrorText(r)}) · stays claimable, auto-delivery retried in ${BASKET.pushRetryHours} h`); } }
  if (count) log(`  🧺 ${l.symbol}: pushed ${count} deliveries ≈ $${usdTotal.toFixed(2)} in ${sigs.length} tx${failed ? ` · ${failed} left claimable` : ''}`);
  return { count, usd: usdTotal, sigs, unconfirmed, failed, stopped, planned: plan.length };
}

// ---------- manual delivery (ui.90): push what holders are still owed, below the automatic thresholds ----------
export const ATA_RENT_SOL = 0.00203928; // rent for one token account, paid by the platform when it creates it
/** Deliver waiting claims by hand. Dry by default: the plan says how many wallets and deliveries, the value, how many token accounts must be
 *  created and what that rent costs, and what stays behind (below the thresholds, in flight, blocked, unpriced). With `dry: false` it runs the
 *  same push the hourly round runs (pooled transfers, never resent), under the coin's lock, after settling anything in flight, and books every
 *  delivery on the ledger as a basket payout with the note "manual push". `minUsd` is the floor for wallets that already have the account,
 *  `ataMinUsd` for wallets that need one; both default to 0 here: "send everything". `wallets` limits the run to those holders. */
export async function pushWaiting(l, { minUsd = 0, ataMinUsd = 0, walletMinUsd = BASKET.manualWalletMinUsd, wallets = [], dry = true, by = '', retryFailed = false, shouldStop = null, log = () => {}, deps } = {}) {
  const D = withDeps(deps); const only = new Set((wallets || []).map(String).filter(Boolean));
  return withBasket(l.pool, async () => {
    const S = readBasketState(l.pool); try { await settleClaims(l, S, D); } catch {} const platform = D.platform(); const now = D.now();
    const mints = [...new Set(Object.entries(S.owed).filter(([w]) => !only.size || only.has(w)).flatMap(([, o]) => Object.entries(o).filter(([, raw]) => BigInt(raw || '0') > 0n).map(([a]) => a)))];
    const metas = {}; for (const a of mints) { try { metas[a] = await D.meta(a); } catch (e) { log(`  🧺 ${l.symbol}: ${tickerOf(a)}: no metadata (${String(e?.message || e).slice(0, 60)}), skipped`); } }
    let prices = new Map(); try { prices = await D.prices(mints); } catch {}
    const floors = { pushMinUsd: Math.max(0, Number(minUsd) || 0), ataMinUsd: Math.max(0, Number(ataMinUsd) || 0), walletMinUsd: Math.max(0, Number(walletMinUsd) || 0) }; const { plan, skipped } = await buildPushPlan(S, { platform, prices, metas, deps: D, ...floors, wallets: only, retryFailed });
    const owners = new Set(plan.map(r => r.owner)); const atas = plan.filter(r => r.createAta).length; const usd = plan.reduce((a, r) => a + r.usd, 0);
    const summary = { floors, pool: l.pool, symbol: l.symbol, owedWallets: Object.keys(S.owed).filter(w => !only.size || only.has(w)).length, wallets: owners.size, deliveries: plan.length, usd, assets: new Set(plan.map(r => r.mint)).size, atas, rentSol: atas * ATA_RENT_SOL, txs: Math.ceil(plan.length / BASKET.perTx), skipped, rows: plan.slice(0, 400).map(r => ({ wallet: r.owner, ticker: r.m.ticker, mint: r.mint, amount: Number(r.raw) / 10 ** r.m.decimals, usd: r.usd, createAta: r.createAta })) };
    if (dry || !plan.length) return { dry: true, ...summary };
    const push = await pushOwed(l, S, { platform, prices, metas, log, now, deps: D, ...floors, wallets: only, retryFailed, shouldStop, onProgress: () => writeBasketState(l.pool, S) });
    S.manualPushes = [...(S.manualPushes || []).slice(-23), { at: now, by, wallets: owners.size, deliveries: push.count, usd: push.usd, atas, sigs: push.sigs.slice(0, 12), unconfirmed: push.unconfirmed, stopped: push.stopped, planned: push.planned }]; writeBasketState(l.pool, S);
    if (push.count || push.unconfirmed) { try { D.recordPayout({ mode: 'basket', pool: l.pool, symbol: l.symbol, quoteMint: l.quoteMint, quoteTicker: l.quoteTicker, quoteDecimals: l.quoteDecimals || 9, quoteUsd: 0, kind: 'basket', amount: 0, paidQuote: 0, recipients: owners.size, assets: summary.assets, pushed: push.count, claimed: 0, vaultUsd: 0, signature: push.sigs[0] || '', at: now, note: `manual push${by ? ` by ${by.slice(0, 4)}…${by.slice(-4)}` : ''}: ${push.count} deliveries ≈ $${push.usd.toFixed(2)} to ${owners.size} wallets${atas ? `, ${atas} token accounts created` : ''}${push.unconfirmed ? `, ${push.unconfirmed} tx parked unconfirmed` : ''}` }); } catch {} }
    return { dry: false, ...summary, pushed: push.count, pushedUsd: push.usd, sigs: push.sigs, unconfirmed: push.unconfirmed, failed: push.failed || 0, stopped: Boolean(push.stopped) };
  });
}

/** Reconcile deliveries the platform SENT but never booked (ui.94): a push cut off by a restart left holders marked owed for assets that already reached
 *  them. Scans the platform wallet's transactions since `sinceSec`, finds every transfer of a basket asset from the platform into an owed wallet's token
 *  account whose signature that wallet's payout index does not know, and books it exactly like a landed push (owed down, vault down, pushed up, payout
 *  row with the real signature and time). Dry by default. Never books more than the wallet is still owed of that asset. */
export async function reconcilePushes(l, { sinceSec, dry = true, by = '', log = () => {}, deps } = {}) {
  const D = withDeps(deps); const since = Number(sinceSec) || (D.now() - 6 * 3600);
  return withBasket(l.pool, async () => {
    const S = readBasketState(l.pool); const platform = D.platform(); const now = D.now();
    const mints = [...new Set(Object.values(S.owed).flatMap(o => Object.keys(o)))]; const metas = {}; for (const a of mints) { try { metas[a] = await D.meta(a); } catch {} }
    const ataIndex = new Map(); for (const [owner, o] of Object.entries(S.owed)) for (const a of Object.keys(o)) { const m = metas[a]; if (m) ataIndex.set(getAssociatedTokenAddressSync(new PublicKey(a), new PublicKey(owner), true, m.program).toBase58(), { owner, mint: a }); }
    const platformAtas = new Map(mints.filter(a => metas[a]).map(a => [getAssociatedTokenAddressSync(new PublicKey(a), platform.publicKey, false, metas[a].program).toBase58(), a]));
    const txs = await D.recentTransfers(platform.publicKey, since); let prices = new Map(); try { prices = await D.prices(mints); } catch {}
    const found = []; let known = 0, other = 0; const seen = new Set();
    for (const tx of txs) for (const t of tx.transfers) { const fromMint = platformAtas.get(t.source); if (!fromMint) continue; const hit = ataIndex.get(t.destination); if (!hit || (t.mint && t.mint !== hit.mint) || hit.mint !== fromMint) { other++; continue; }
      if (D.walletHasSig(hit.owner, tx.sig)) { known++; continue; } const key = `${tx.sig}:${hit.owner}:${hit.mint}`; if (seen.has(key)) continue; seen.add(key);
      const already = found.filter(f => f.owner === hit.owner && f.mint === hit.mint).reduce((a, f) => a + f.raw, 0n); const owed = BigInt(S.owed[hit.owner]?.[hit.mint] || '0') - already; const raw = BigInt(t.amountRaw || '0'); if (owed <= 0n || raw <= 0n) continue; found.push({ owner: hit.owner, mint: hit.mint, m: metas[hit.mint], raw: raw < owed ? raw : owed, sig: tx.sig, at: tx.at }); }
    const usdOf = f => Number(f.raw) / 10 ** f.m.decimals * (prices.get(f.mint) || 0); const usd = found.reduce((a, f) => a + usdOf(f), 0);
    const summary = { pool: l.pool, symbol: l.symbol, since, txsScanned: txs.length, alreadyBooked: known, otherTransfers: other, deliveries: found.length, wallets: new Set(found.map(f => f.owner)).size, usd, sigs: [...new Set(found.map(f => f.sig))].slice(0, 12), rows: found.slice(0, 400).map(f => ({ wallet: f.owner, ticker: f.m.ticker, mint: f.mint, amount: Number(f.raw) / 10 ** f.m.decimals, usd: usdOf(f), sig: f.sig, at: f.at })) };
    log(`  🧺 ${l.symbol}: ${txs.length} transactions since ${new Date(since * 1000).toISOString().slice(0, 16).replace('T', ' ')} UTC · ${known} deliveries already booked · ${found.length} sent but never booked (≈ $${usd.toFixed(2)} to ${summary.wallets} wallets)`);
    if (dry || !found.length) return { dry: true, ...summary };
    const rows = []; for (const f of found) { if (!S.owed[f.owner]) continue; sub(S.owed[f.owner], f.mint, f.raw); if (!Object.keys(S.owed[f.owner]).length) delete S.owed[f.owner]; sub(S.vault, f.mint, f.raw); add(S.pushed, f.mint, f.raw); rows.push({ wallet: f.owner, amount: Number(f.raw) / 10 ** f.m.decimals, usd: usdOf(f), unit: f.m.ticker, kind: 'basket', pool: l.pool, symbol: l.symbol, quoteTicker: f.m.ticker, signature: f.sig, at: f.at || now }); }
    try { D.recordWalletPayouts(rows); } catch {} S.manualPushes = [...(S.manualPushes || []).slice(-23), { at: now, by, reconciled: true, wallets: summary.wallets, deliveries: rows.length, usd, sigs: summary.sigs }]; writeBasketState(l.pool, S);
    try { D.recordPayout({ mode: 'basket', pool: l.pool, symbol: l.symbol, quoteMint: l.quoteMint, quoteTicker: l.quoteTicker, quoteDecimals: l.quoteDecimals || 9, quoteUsd: 0, kind: 'basket', amount: 0, paidQuote: 0, recipients: summary.wallets, assets: new Set(found.map(f => f.mint)).size, pushed: rows.length, claimed: 0, vaultUsd: 0, signature: summary.sigs[0] || '', at: now, note: `reconciled ${rows.length} deliveries (≈ $${usd.toFixed(2)} to ${summary.wallets} wallets) that an interrupted push had sent but not booked` }); } catch {}
    return { dry: false, ...summary, booked: rows.length };
  });
}

// ---------- boost: earmark an extra $N of every asset FROM THE VAULT for the next round ----------
/** Set aside an extra `usdPerAsset` of EVERY asset in the coin's basket for its next hourly round, taken only from the platform wallet's
 *  FREE stock (its balance minus what every basket coin already owes its holders and has already earmarked). Nothing is bought: an asset
 *  with less free stock than asked gives what is free and the shortfall is reported, an asset with none is skipped. The earmark is an
 *  obligation from this moment (sweeps and other coins' boosts cannot touch it), shows on the coin page as part of the pot, and the next
 *  round books it to the eligible holders pro-rata together with whatever the pot buys, then pushes as usual. Returns the plan when `dry`. */
export async function boostBasket(l, { usdPerAsset, dry = false, log = () => {}, deps } = {}) {
  const D = withDeps(deps); const platform = D.platform(); const usdEach = Number(usdPerAsset); if (!(usdEach > 0)) throw new Error('usdPerAsset must be > 0');
  const assets = [...new Set((l.basketAssets || []).map(String))]; if (!assets.length) return { action: 'no-assets', reason: 'this coin has no basket' };
  const metas = {}; const skipped = []; for (const a of assets) { try { metas[a] = await D.meta(a); } catch (e) { skipped.push(`${tickerOf(a)}: unreadable mint (${String(e?.message || e).slice(0, 60)})`); } } let prices = new Map(); try { prices = await D.prices(Object.keys(metas)); } catch {}
  const S = readBasketState(l.pool); const now = D.now(); // obligations per asset = every module's pots in that mint + treasury reserves + every basket ledger (incl. this coin's earlier earmark), so a second boost only takes what is still free
  const plan = []; let invUsd = 0, shortUsd = 0;
  for (const a of Object.keys(metas)) { const m = metas[a]; const price = prices.get(a) || 0; if (!(price > 0)) { skipped.push(`${m.ticker}: no price`); continue; }
    const needRaw = BigInt(Math.floor(usdEach / price * 10 ** m.decimals)); if (needRaw <= 0n) { skipped.push(`${m.ticker}: rounds to zero`); continue; }
    const bal = await D.balanceOf(a, platform.publicKey, m.program); const owed = await D.obligations(a, m.decimals); const free = bal > owed ? bal - owed : 0n; const take = free < needRaw ? free : needRaw; const short = needRaw - take;
    const takeUsd = Number(take) / 10 ** m.decimals * price, shortU = Number(short) / 10 ** m.decimals * price; invUsd += takeUsd; shortUsd += shortU;
    if (take <= 0n) { skipped.push(`${m.ticker}: nothing free in the vault (holds ${Number(bal) / 10 ** m.decimals}, owed ${Number(owed) / 10 ** m.decimals})`); continue; }
    plan.push({ mint: a, m, price, needRaw, take, short, takeUsd, shortUsd: shortU }); }
  const summary = { action: 'boost-plan', assets: plan.length, skipped, usdEach, invUsd, shortUsd, plan: plan.map(p => ({ ticker: p.m.ticker, needUi: Number(p.needRaw) / 10 ** p.m.decimals, takeUi: Number(p.take) / 10 ** p.m.decimals, takeUsd: p.takeUsd, shortUsd: p.shortUsd })) };
  if (!plan.length) return { ...summary, action: 'nothing-free', reason: 'no asset in this basket has free stock in the platform wallet beyond what holders are already owed' };
  if (dry) return summary;
  S.boost ||= {}; for (const p of plan) { const cur = S.boost[p.mint] || { raw: '0', usd: 0 }; S.boost[p.mint] = { raw: (BigInt(cur.raw || '0') + p.take).toString(), usd: Number(cur.usd || 0) + p.takeUsd, price: p.price, ticker: p.m.ticker, decimals: p.m.decimals }; }
  S.boostUsd = Object.values(S.boost).reduce((a, e) => a + Number(e.usd || 0), 0); S.boostAt = now; writeBasketState(l.pool, S);
  D.recordPayout({ mode: 'basket', pool: l.pool, symbol: l.symbol, quoteMint: l.quoteMint, quoteTicker: l.quoteTicker, kind: 'note', amount: 0, claimed: 0, at: now, note: `boost: ≈ $${invUsd.toFixed(2)} of ${plan.length} assets ($${usdEach} each) earmarked from the vault for the next round${shortUsd > 0 ? ` · $${shortUsd.toFixed(2)} short (boosts never buy)` : ''}${skipped.length ? ` · skipped ${skipped.length}` : ''}` });
  log(`  🧺 ${l.symbol} boost: ≈ $${invUsd.toFixed(2)} of ${plan.length} assets earmarked from the vault, booked to holders with the next round`);
  return { ...summary, action: 'earmarked', boostUsd: S.boostUsd, boostAssets: Object.keys(S.boost).length };
}

// ---------- claims from the coin page ----------
/** Build the holder's claim: one or more transactions moving every owed asset to the holder. The holder pays token-account rent and signs;
 *  the platform is fee payer and signs the transfers, so the transaction id is known here and the amounts can be reserved until it lands. */
/** `minUsd` (optional): only shares worth at least that much are claimed; the rest stay booked and keep stacking (a claim of a stock never held costs the holder account rent, so cents are not worth it). */
export async function prepareBasketClaim(l, ownerStr, deps, { minUsd = 0 } = {}) {
  const D = withDeps(deps); const owner = new PublicKey(ownerStr); const platform = D.platform(); const floor = Math.max(0, Number(minUsd) || 0);
  return withBasket(l.pool, async () => {
    const S = readBasketState(l.pool); const settled = await settleClaims(l, S, D).catch(() => null); if (settled && (settled.landed || settled.expired)) writeBasketState(l.pool, S); /* ui.83: what settled is on disk even if this claim is then refused */
    if (S.claims[ownerStr]) throw new Error('a claim is already in flight for this wallet; it settles within a few minutes');
    const all = Object.entries(S.owed[ownerStr] || {}).map(([mint, raw]) => ({ mint, raw: BigInt(raw) })).filter(x => x.raw > 0n); if (!all.length) throw new Error('nothing to claim yet');
    const skipped = []; let owed = all; if (floor > 0) { let prices = new Map(); try { prices = await D.prices(all.map(x => x.mint)); } catch {} owed = []; for (const x of all) { const meta = S.meta[x.mint] || {}; const p = prices.get(x.mint) || 0; const usd = Number(x.raw) / 10 ** Number(meta.decimals ?? 0) * p; if (p > 0 && usd < floor) skipped.push({ mint: x.mint, ticker: meta.ticker || tickerOf(x.mint), usd }); else owed.push(x); } if (!owed.length) throw new Error(`nothing worth $${floor} yet: your shares keep stacking every round (${all.length} asset${all.length === 1 ? '' : 's'} booked)`); }
    const short = []; { const keep = []; for (const x of owed) { const m = await D.meta(x.mint); const have = await vaultHave(D, S, x.mint, platform.publicKey, m.program); if (have != null && have < x.raw) short.push({ mint: x.mint, ticker: m.ticker || tickerOf(x.mint), owed: Number(x.raw) / 10 ** m.decimals, vault: Number(have) / 10 ** m.decimals }); else keep.push(x); } owed = keep; } /* ui.115: an asset the vault cannot cover is not put in the claim: the transfer would be refused (0x1) and the wallet would blame the holder's balance */
    if (!owed.length) { writeBasketState(l.pool, S); throw new Error(`${short.length} asset${short.length === 1 ? '' : 's'} (${short.map(x => x.ticker).join(', ')}) wait for Ember's vault to be topped up; your shares are booked and safe, nothing is lost. Try again after the next round.`); }
    if (BASKET.claimMinUsd > 0) { let prices = null; try { prices = await D.prices(owed.map(x => x.mint)); } catch {} if (prices) { let usd = 0; for (const x of owed) { const meta = S.meta[x.mint] || {}; usd += Number(x.raw) / 10 ** Number(meta.decimals ?? 0) * (prices.get(x.mint) || 0); } if (usd < BASKET.claimMinUsd) { writeBasketState(l.pool, S); throw new Error(`a claim needs at least $${BASKET.claimMinUsd.toFixed(2)} of shares the vault can hand over; yours come to $${usd.toFixed(2)} and keep stacking`); } } } /* ui.117: under the minimum the rent and the fee are not worth it; a price outage never blocks a claim */
    const txs = []; const bh = await D.blockhash(); const claim = { at: D.now(), lastValidBlockHeight: bh.lastValidBlockHeight, txs: [] }; const assets = [];
    for (let i = 0; i < owed.length; i += BASKET.perTx) { const chunk = owed.slice(i, i + BASKET.perTx); const tx = new Transaction(); const part = {};
      for (const x of chunk) { const m = await D.meta(x.mint); const mintPk = new PublicKey(x.mint); const ata = getAssociatedTokenAddressSync(mintPk, owner, true, m.program); const from = getAssociatedTokenAddressSync(mintPk, platform.publicKey, false, m.program);
        tx.add(createAssociatedTokenAccountIdempotentInstruction(owner, ata, owner, mintPk, m.program)); tx.add(createTransferCheckedInstruction(from, mintPk, ata, platform.publicKey, x.raw, m.decimals, [], m.program)); part[x.mint] = x.raw.toString(); assets.push({ mint: x.mint, ticker: m.ticker, amount: Number(x.raw) / 10 ** m.decimals }); }
      withPriorityFee(tx); tx.feePayer = platform.publicKey; tx.recentBlockhash = bh.blockhash; tx.partialSign(platform); const sig = (await import('bs58')).default.encode(tx.signature);
      claim.txs.push({ sig, assets: part }); txs.push(tx.serialize({ requireAllSignatures: false, verifySignatures: false }).toString('base64')); }
    for (const t of claim.txs) for (const [mint, raw] of Object.entries(t.assets)) sub(S.owed[ownerStr], mint, BigInt(raw)); if (!Object.keys(S.owed[ownerStr] || {}).length) delete S.owed[ownerStr];
    S.claims[ownerStr] = claim; writeBasketState(l.pool, S);
    return { transactions: txs, signatures: claim.txs.map(t => t.sig), assets, skipped, short };
  });
}
/** Send a signed claim transaction and, once it is confirmed, book the delivery. */
export async function submitBasketClaim(l, ownerStr, signedTransaction, deps) {
  const D = withDeps(deps); const tx = Transaction.from(Buffer.from(signedTransaction, 'base64')); const sig = await D.sendRaw(tx.serialize());
  await withBasket(l.pool, async () => { const S = readBasketState(l.pool); const c = S.claims[ownerStr]; const t = c?.txs?.find(x => x.sig === sig); if (t && !t.landed) { t.landed = true; await bookLanded(l, S, ownerStr, t, D); } if (c && c.txs.every(x => x.landed)) delete S.claims[ownerStr]; writeBasketState(l.pool, S); });
  return { signature: sig };
}
async function bookLanded(l, S, ownerStr, t, deps) { const D = withDeps(deps); const now = D.now(); const rows = []; let prices = new Map(); try { prices = await D.prices(Object.keys(t.assets)); } catch {} for (const [mint, raw] of Object.entries(t.assets)) { const r = BigInt(raw); sub(S.vault, mint, r); add(S.pushed, mint, r); const m = S.meta[mint] || {}; const amount = Number(r) / 10 ** Number(m.decimals ?? 0); rows.push({ wallet: ownerStr, amount, usd: amount * (prices.get(mint) || 0), unit: m.ticker || tickerOf(mint), kind: 'basket', pool: l.pool, symbol: l.symbol, quoteTicker: m.ticker || tickerOf(mint), signature: t.sig, at: now, note: t.push ? 'pushed (confirmed late)' : 'claimed' }); } try { D.recordWalletPayouts(rows); } catch {} }
/** Claims in flight: a transaction that confirmed is booked; one whose blockhash expired without landing gives its amounts back to `owed`. Mutates S. */
export async function settleClaims(l, S, deps) {
  const D = withDeps(deps); const owners = Object.keys(S.claims || {}); if (!owners.length) return { landed: 0, expired: 0 }; let landed = 0, expired = 0; const height = await D.blockHeight().catch(() => 0);
  for (const owner of owners) { const c = S.claims[owner]; const open = c.txs.filter(t => !t.landed && !t.expired); if (open.length) { const st = await D.statuses(open.map(t => t.sig)).catch(() => null);
      for (let i = 0; i < open.length; i++) { const t = open[i]; const s = st?.value?.[i]; if (s && !s.err && (s.confirmationStatus === 'confirmed' || s.confirmationStatus === 'finalized')) { t.landed = true; await bookLanded(l, S, owner, t, D); landed++; } else if ((height > 0 && Number(c.lastValidBlockHeight || 0) > 0 && height > Number(c.lastValidBlockHeight) + 5) || D.now() - Number(c.at || 0) > BASKET.claimTtlSec) { /* a parked push has no block height on record: it expires by age only, after the history lookup found nothing */ t.expired = true; S.owed[owner] ||= {}; for (const [mint, raw] of Object.entries(t.assets)) add(S.owed[owner], mint, BigInt(raw)); expired++; } } }
    if (c.txs.every(t => t.landed || t.expired)) delete S.claims[owner]; }
  return { landed, expired };
}

/** Settle every basket coin's claims in flight and parked pushes: called by the keeper each tick so a transaction that confirmed late is booked within a minute, not at the next round. */
export async function settleAllBasketClaims({ log = () => {}, deps } = {}) {
  let landed = 0, expired = 0; const launches = listLaunchesAll();
  for (const pool of listBasketPools()) { const S0 = readBasketState(pool); if (!Object.keys(S0.claims || {}).length) continue; const l = launches.find(x => x.pool === pool); if (!l) continue;
    try { await withBasket(pool, async () => { const S = readBasketState(pool); const r = await settleClaims(l, S, deps); if (r.landed || r.expired) { writeBasketState(pool, S); landed += r.landed; expired += r.expired; log(`  🧺 ${l.symbol}: ${r.landed ? `${r.landed} in-flight transfer${r.landed === 1 ? '' : 's'} confirmed late and booked` : ''}${r.landed && r.expired ? ', ' : ''}${r.expired ? `${r.expired} expired, handed back to owed` : ''}`); } }); } catch (e) { log(`  🧺 ${l.symbol}: settle failed · ${String(e?.message || e).slice(0, 80)}`); } }
  return { landed, expired };
}

// ---------- views ----------
/** Public view for the coin page. `ps` is the coin's mode row (pendingRaw is the pot). */
export async function basketView(l, ps = {}) {
  const S = readBasketState(l.pool); const dec = l.quoteDecimals || 9; const assets = [...new Set((l.basketAssets || []).map(String))]; const cat = basketCatalog(); const known = new Map(basketCatalogAll(cat).map(a => [a.mint, a]));
  let prices = new Map(); try { prices = await jupiterUsdPrices(assets); } catch {}
  const quoteUsd = Number(ps.lastUsd || 0) || await jupiterUsdPrice(l.quoteMint).catch(() => 0);
  const rows = assets.map(m => { const k = known.get(m) || {}; const meta = S.meta[m] || {}; const d = Number(meta.decimals ?? k.decimals ?? 0); const p = prices.get(m) || 0; const ui = raw => Number(raw || '0') / 10 ** d; const tr = tradableInfo(m); return { mint: m, ticker: meta.ticker || k.ticker || tickerOf(m), name: k.name || '', icon: k.icon || '', priceUsd: p, extra: cat.extras.some(e => e.mint === m), custom: Boolean(k.custom), tradable: tr ? tr.ok : null, tradableError: tr && !tr.ok ? tr.error : '', bought: ui(S.bought[m]), boughtUsd: ui(S.bought[m]) * p, vault: ui(S.vault[m]), vaultUsd: ui(S.vault[m]) * p, delivered: ui(S.pushed[m]), deliveredUsd: ui(S.pushed[m]) * p }; });
  const owedWallets = Object.keys(S.owed).length; const potUsd = Number(ps.pendingRaw || '0') / 10 ** dec * quoteUsd;
  const boostRows = Object.entries(S.boost || {}).filter(([, e]) => BigInt(e?.raw || '0') > 0n); let boostPrices = new Map(); try { boostPrices = await jupiterUsdPrices(boostRows.map(([m]) => m)); } catch {}
  const boostUsd = boostRows.reduce((a, [m, e]) => a + Number(e.raw) / 10 ** Number(e.decimals ?? S.meta[m]?.decimals ?? known.get(m)?.decimals ?? 0) * (boostPrices.get(m) || prices.get(m) || Number(e.price || 0)), 0);
  // a round's buys for the card: one row per asset with the swap signature (empty for inventory-backed boost rows), biggest slice first
  function roundBuys(r) { const q = Number(r.quoteUsd || 0); return Object.entries(r.assets || {}).map(([mint, a]) => { const d = Number((S.meta[mint] || known.get(mint) || {}).decimals ?? 0); return { mint, ticker: a?.ticker || tickerOf(mint), sig: a?.sig || '', amount: Number(a?.raw || '0') / 10 ** d, spentUsd: r.boost ? 0 : Number(a?.spentRaw || '0') / 10 ** dec * q, vaultAmount: Number(a?.vaultRaw || '0') / 10 ** d }; }).sort((x, y) => y.spentUsd - x.spentUsd || x.ticker.localeCompare(y.ticker)); }
  return { assets: rows, assetCount: assets.length, routable: rows.filter(r => r.tradable !== false).length, bonusPct: Number(BASKET.bonusPct) || 0, bonusUsdAll: Number(S.bonusUsd || 0), holdersBps: BASKET.holdersBps, minHoldTokens: BASKET.minHoldTokens, minUsd: Math.max(BASKET.minUsd, assets.length * BASKET.minPerAssetUsd), intervalMin: BASKET.intervalMin, potRaw: ps.pendingRaw || '0', potUsd, boostUsd, boostAssets: boostRows.length, boostAt: Number(S.boostAt || 0), potTotalUsd: potUsd + boostUsd, quoteTicker: l.quoteTicker, spentUsd: rows.reduce((a, r) => a + r.boughtUsd, 0), heldUsd: rows.reduce((a, r) => a + r.vaultUsd, 0), deliveredUsd: rows.reduce((a, r) => a + r.deliveredUsd, 0), owedWallets, lastEligible: Number(S.lastEligible || 0), lastRoundAt: Number(S.lastRoundAt || 0), rounds: (S.rounds || []).slice(-12).reverse().map(r => ({ at: r.at, boost: Boolean(r.boost), potUsd: r.potUsd, bonusUsd: Number(r.bonusUsd || 0), spentUsd: r.boost ? Number(r.boostUsd || 0) : Number(r.spentRaw) / 10 ** dec * Number(r.quoteUsd || 0), eligible: r.eligible, assets: Object.keys(r.assets || {}).length, buyable: Number(r.buyable ?? Object.keys(r.assets || {}).length), pushed: r.pushed, failed: r.failed || [], buys: roundBuys(r), pushSigs: (r.pushSigs || []).slice(0, 12), sig: Object.values(r.assets || {}).find(a => a?.sig)?.sig || '', vaultUsd: Number(r.vaultUsd || 0), vaultAssets: Number(r.vaultAssets || 0) })), pushMinUsd: BASKET.pushMinUsd, ataMinUsd: BASKET.ataMinUsd };
}
/** Every wallet with something booked on this coin, biggest first (admin page, basket:status --owed). Prices from the 60 s cache; no RPC. ui.83. */
export async function basketOwedView(l, { limit = 200, prices: priceFn = jupiterUsdPrices } = {}) {
  const S = readBasketState(l.pool); const mints = [...new Set(Object.values(S.owed).flatMap(o => Object.keys(o)))]; let prices = new Map(); try { prices = await priceFn(mints); } catch {}
  const ui = (m, raw) => Number(raw || '0') / 10 ** Number(S.meta[m]?.decimals ?? 0);
  const rows = Object.entries(S.owed).map(([wallet, o]) => { const assets = Object.entries(o).filter(([, raw]) => BigInt(raw || '0') > 0n); const usd = assets.reduce((a, [m, raw]) => a + ui(m, raw) * (prices.get(m) || 0), 0); const st = S.stack?.[wallet]; return { wallet, usd, assets: assets.length, top: assets.map(([m, raw]) => ({ ticker: S.meta[m]?.ticker || tickerOf(m), usd: ui(m, raw) * (prices.get(m) || 0) })).sort((a, b) => b.usd - a.usd).slice(0, 3), since: Number(st?.since || 0), rounds: Number(st?.rounds || 0), claimInFlight: Boolean(S.claims[wallet]) }; }).filter(r => r.assets > 0).sort((a, b) => b.usd - a.usd);
  return { wallets: rows.length, totalUsd: rows.reduce((a, r) => a + r.usd, 0), claimsInFlight: Object.keys(S.claims || {}).length, rows: rows.slice(0, limit) };
}
/** One wallet's booked shares, with delivery status. */
export async function basketWalletView(l, ownerStr) {
  const S = readBasketState(l.pool); const owed = S.owed[ownerStr] || {}; const mints = Object.keys(owed); let prices = new Map(); try { prices = await jupiterUsdPrices(mints); } catch {}
  const conn = basketConnection(); let hasAta = new Map(); if (mints.length) { try { const owner = new PublicKey(ownerStr); const atas = await Promise.all(mints.map(async m => getAssociatedTokenAddressSync(new PublicKey(m), owner, true, (await assetMeta(m)).program))); const infos = await conn.getMultipleAccountsInfo(atas); hasAta = new Map(mints.map((m, i) => [m, Boolean(infos[i])])); } catch {} }
  let vault = new Map(); if (mints.length) { try { const platform = platformPubkey(); const atas = await Promise.all(mints.map(async m => getAssociatedTokenAddressSync(new PublicKey(m), platform, false, (await assetMeta(m)).program))); const infos = await conn.getMultipleAccountsInfo(atas); vault = new Map(mints.map((m, i) => [m, infos[i] ? BigInt(infos[i].data.readBigUInt64LE(64)) : 0n])); } catch { vault = new Map(); } } /* ui.117: a token account's amount sits at byte 64 for both token programs; unreadable = unknown, never "short" */
  const rows = mints.map(m => { const meta = S.meta[m] || {}; const d = Number(meta.decimals ?? 0); const amount = Number(owed[m]) / 10 ** d; const p = prices.get(m) || 0; const f = S.pushFailed?.[ownerStr]?.[m]; const have = vault.get(m); return { mint: m, ticker: meta.ticker || tickerOf(m), amount, usd: amount * p, autoDelivery: hasAta.get(m) === true && !f, deliveryError: f ? String(f.error || '') : '', deliveryFailedAt: f ? Number(f.at || 0) : 0, vaultShort: have != null && have < BigInt(owed[m] || '0'), vaultHas: have == null ? null : Number(have) / 10 ** d }; }).sort((a, b) => b.usd - a.usd);
  let balance = 0; try { const owner = new PublicKey(ownerStr); const info = await conn.getAccountInfo(new PublicKey(l.mint)); const program = info?.owner?.equals(TOKEN_2022_PROGRAM_ID) ? TOKEN_2022_PROGRAM_ID : TOKEN_PROGRAM_ID; balance = Number(await balanceOf(conn, l.mint, owner, program)) / 10 ** SOLANA_ECON.baseDecimals; } catch {}
  const claim = S.claims[ownerStr] || null; const stack = rows.length && S.stack?.[ownerStr] ? { since: Number(S.stack[ownerStr].since || 0), rounds: Number(S.stack[ownerStr].rounds || 0) } : null;
  return { owed: rows, totalUsd: rows.reduce((a, r) => a + r.usd, 0), coveredUsd: rows.reduce((a, r) => a + (r.vaultShort ? 0 : r.usd), 0), stack, claimInFlight: Boolean(claim), claimSignatures: claim ? claim.txs.map(t => t.sig) : [], balance, eligible: balance >= BASKET.minHoldTokens, minHoldTokens: BASKET.minHoldTokens, pushMinUsd: BASKET.pushMinUsd, ataMinUsd: BASKET.ataMinUsd, claimMinUsd: BASKET.claimMinUsd };
}
/** Assets held for basket holders across every coin: an obligation the treasury sweep must leave in the wallet. mint → raw. */
export function basketObligations() { const out = new Map(); for (const pool of listBasketPools()) { const S = readBasketState(pool); for (const [m, raw] of Object.entries(S.vault || {})) out.set(m, (out.get(m) || 0n) + BigInt(raw || '0')); for (const [m, e] of Object.entries(S.boost || {})) out.set(m, (out.get(m) || 0n) + BigInt(e?.raw || '0')); } return out; } // vault = owed + dust + claims in flight (a claim leaves the vault only when it lands) + what a boost earmarked for the next round
/** What a coin has earmarked from the vault for its next round, as booked at earmark time (sync, for the keeper gate and modeStats). */
export function basketEarmark(pool) { const S = readBasketState(pool); const rows = Object.entries(S.boost || {}).filter(([, e]) => BigInt(e?.raw || '0') > 0n); return { usd: rows.reduce((a, [, e]) => a + Number(e.usd || 0), 0), assets: rows.length, at: Number(S.boostAt || 0) }; }
