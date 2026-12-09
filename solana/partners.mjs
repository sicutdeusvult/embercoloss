// 🤝 ui.283 · The collaboration guide's facts, read from the running server so the page never drifts from the code: the programs and wallets behind every
// Ember launch, the fee split, the curve and its graduation, the routed trades, the pair tokens (the Tessera and PreStocks rows with their transfer-fee state),
// the token metadata, every DBC config key with the modules launched on it, the module catalogue, and the endpoints a partner reads. Served by
// GET /api/solana/partners; the launches list by GET /api/solana/launches; one address by GET /api/solana/lookup?q=; the wallets paid in a token by
// GET /api/solana/partners/recipients?ticker=. The page is /partners (no nav entry). Everything here is also on chain or in the public API: the guide is
// private in the sense of unlisted, not secret.
import { listLaunches, knownConfigs, configsForIndexers, loadQuoteRegistry, SOLANA_ECON, GRADUATE_OPTIONS, MIGRATION_FEE_PCT, CONFIG_PER_MODULE, configKeyedByModule, platformPubkey, launchSignerKeypair } from './dbc.mjs';
import { DBC_PROGRAM, DAMM_V2_PROGRAM, DBC_POOL_AUTHORITY, DAMM_V2_POOL_AUTHORITY, JUPITER_PROGRAM, DLMM_PRO_PROGRAM, DLMM_PRO_POOL_AUTHORITY } from './authorities.mjs';
import { FEE_SPLIT, HOLDER_MODULE_SHARE_BPS, BASKET_HOLDERS_BPS } from './policy.mjs';
import { MODES, modesOffered } from './modes.mjs';
import { TOLL } from './toll.mjs';
import { KNOWN_TESSERA, KNOWN_PRESTOCKS, isTessera, isPreStock } from './prestocks.mjs';
import { walletsPaidIn } from './ledger.mjs';

export const TOKEN_2022_PROGRAM = 'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb'; export const TOKEN_PROGRAM = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA'; export const METAPLEX_PROGRAM = 'metaqbxxUerdq28cj1RbAWkYQm3ybzjb6a8bt518x1s'; export const MEMO_PROGRAM = 'MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr';
const SITE = () => (process.env.SITE_URL || process.env.PUBLIC_URL || 'https://embercurve.fun').replace(/\/$/, '');

/** The family a module belongs to, for a partner's categories. Pure. */
export const FAMILY_OF = {
  keep: 'creator', split: 'creator', xmoney: 'creator',
  holders: 'holders', ghost: 'holders', veil: 'holders', diamond: 'holders', sister: 'holders', lp: 'holders', vault: 'holders', deep: 'holders',
  redpacket: 'holders', blackout: 'holders', /* 🧧🌑 holder modules paid through Solana Privacy Rings */
  burn: 'burn', dip: 'burn', booster: 'burn', dividend: 'burn' /* 🅧 ui.329 */, wall: 'burn', citadel: 'burn', /* ⛏ DLMM Pro: bids under the price, what they buy is burned */
  bedrock: 'holders', farm: 'holders', /* ⛏ DLMM Pro: the module side as locked liquidity, or as a reward stream for whoever provides it */
  lotto: 'games', bounty: 'games', fomo: 'games', gacha: 'games',
  perp: 'trading', predict: 'trading', yolo: 'trading', paper: 'trading', basket: 'trading', window: 'trading' /* 🪟 */, reserve: 'trading' /* 🅧 ui.329 */,
  tollgate: 'toll', reflection: 'toll', turnstile: 'toll', friends: 'toll', /* 👾 ui.314: a 4% toll coin paired with a pixel collection */
  ipobell: 'preipo', earnings: 'preipo', roadshow: 'preipo', target: 'preipo', billboard: 'preipo',
  mosaic: 'tessera', relay: 'tessera', pulse: 'tessera',
};
export const FAMILIES = {
  creator: { label: 'Creator side', note: 'The module side goes to a person: the creator, up to five wallets, or an X handle.' },
  holders: { label: 'Holder rewards', note: 'The module side goes to the holders of the coin (by balance, by tenure, privately, escrowed, as liquidity, or to another coin’s holders).' },
  burn: { label: 'Buyback and burn', note: 'The module side buys the coin (or $EMBER) and burns it.' },
  games: { label: 'Games and races', note: 'The module side is a pot that a draw, a leaderboard or a price event pays out; the market-cap and volume races live here.' },
  trading: { label: 'Fees that trade', note: 'The module side takes a position on another venue (Jupiter Perps, Papertrade, YOLO, prediction markets, a stock basket, Gacha packs) and the results come back to the holders.' },
  toll: { label: 'The toll', note: 'A Token-2022 transfer fee on the coin itself (1 to 10%), withheld on every transfer on every venue; the keeper collects it and burns it, reflects it to holders, or draws one winner. Friends pairs a 4% toll coin with a pixel collection drawn on chain.' },
  preipo: { label: 'Pre-IPO, New York close', note: 'Pre-IPO pairs only (PreStocks, and Tessera for IPO Bell): every fee of the day waits in the pre-IPO share and is paid at the 4 pm New York close, Monday to Friday.' },
  tessera: { label: 'Tessera', note: 'Tessera pairs only (T-SpaceX, T-Kalshi, T-OpenAI): the day’s fees paid in the pre-IPO share at the New York close, to holders and traders (Mosaic), to the runners of Campfire reply chains (Relay), or by posting streak (Pulse).' },
};
/** Which pairs a module launches on. Pure over the MODES row. */
export function pairsOf(key, row = MODES[key] || {}) {
  if (row.tessera) return 'tessera';
  if (row.preIpo) return 'pre-ipo';
  if (row.floor || row.preStocks) return 'prestocks';
  if (row.quotes) return row.quotes.map(String).join('/').toLowerCase();
  if (key === 'paper' || key === 'yolo') return 'sol/usdc';
  return 'any';
}
/** The module catalogue a partner reads: key, label, family, cadence, floor, pairs, base token program, external venue, whether it is open. Pure over MODES. */
export function moduleCatalogue(modes = MODES) {
  return Object.entries(modes).filter(([k]) => FAMILY_OF[k]).map(([key, r]) => ({ key, label: String(r.label || key), family: FAMILY_OF[key], intervalMin: Number(r.intervalMin || 0), minUsd: Number(r.minUsd || 0), pairs: pairsOf(key, r), tokenProgram: r.toll ? 'token-2022' : 'spl',
    chain: 'solana', open: r.enabled === undefined ? true : Boolean(r.enabled), soon: Boolean(r.soon), launchOnly: Boolean(r.toll || r.tessera || r.floor || r.preIpo), twin: r.twin || null, blurb: String(r.blurb || '') }));
}
/** Every DBC config key with the modules and the pairs launched on it. The chain sees one config per parameter set; the module is Ember’s (and, on a
 *  Tessera pair, part of the key since ui.283). Pure over the launches and the known configs. */
export function configsByModule(launches = listLaunches(), known = knownConfigs()) {
  const by = new Map();
  for (const l of launches) { if (!l.config) continue; let c = by.get(l.config); if (!c) { const k = known.find(x => x.config === l.config); c = { config: l.config, quoteMint: l.quoteMint, quoteTicker: l.quoteTicker, feeBps: Number(l.feeBps || k?.feeBps || 0), pools: 0, modes: {}, keyedByModule: Boolean(k?.mode), mode: k?.mode || '', firstAt: 0, lastAt: 0, via: k?.via || '' }; by.set(l.config, c); } c.pools++; c.modes[l.mode || 'keep'] = (c.modes[l.mode || 'keep'] || 0) + 1; const t = Number(l.createdAt || 0); if (t && (!c.firstAt || t < c.firstAt)) c.firstAt = t; if (t > c.lastAt) c.lastAt = t; }
  for (const k of known) if (!by.has(k.config)) by.set(k.config, { config: k.config, quoteMint: k.quoteMint, quoteTicker: k.quoteTicker, feeBps: Number(k.feeBps || 0), pools: 0, modes: {}, keyedByModule: Boolean(k.mode), mode: k.mode || '', firstAt: Number(k.createdAt || 0), lastAt: 0, via: k.via || '' });
  return [...by.values()].map(c => ({ ...c, families: [...new Set(Object.keys(c.modes).map(m => FAMILY_OF[m] || 'other'))] })).sort((a, b) => b.pools - a.pools || b.lastAt - a.lastAt);
}
const tokenProgramOf = l => (l.addons?.toll || l.addons?.guard || l.toll?.bps > 0 ? 'token-2022' : 'spl');
/** One launch as the partner list shows it. Pure. */
export function launchRow(l, { site = SITE() } = {}) {
  const graduated = Boolean(l.dammPool || l.graduatedAt);
  return { mint: l.mint, symbol: l.symbol, name: l.name, image: l.image || '', pool: l.pool, config: l.config || '', dammPool: l.dammPool || '', creator: l.creatorWallet || '', createdAt: Number(l.createdAt || 0), graduated, graduatedAt: Number(l.graduatedAt || 0), mode: l.mode || 'keep', family: FAMILY_OF[l.mode || 'keep'] || 'other', quoteMint: l.quoteMint, quoteTicker: l.quoteTicker, feeBps: Number(l.feeBps || 0), graduateUsd: Number(l.graduateUsd || 0), tokenProgram: tokenProgramOf(l), tollBps: Number(l.toll?.bps || 0), live: !l.retired && !l.stopped, retired: Boolean(l.retired), page: `${site}/t/${l.mint}`, ...(l.engine === 'dlmm' ? { engine: 'dlmm' } : {}) /* 🟣 `pool` is then a Meteora DLMM Pro launch pool, before and after graduation: there is no config and no DAMM v2 pool */, ...(l.custodial?.via ? { launchedVia: l.custodial.via } : {}) /* 🤖 ui.291 */ };
}
/** The launches a partner lists: filters by pair (mint or ticker), module, family, config, time and graduation. Pure over the launches. */
export function launchesList(q = {}, launches = listLaunches()) {
  const want = (v) => String(v || '').trim(); const quote = want(q.quote), mode = want(q.mode), family = want(q.family), config = want(q.config), creator = want(q.creator); const since = Number(q.since || 0); const grad = want(q.graduated); const via = want(q.via).toLowerCase(); /* 🤖 ui.291: ?via=paybox lists the agents' launches */ const limit = Math.min(5000, Math.max(1, Number(q.limit || 5000)));
  let rows = launches.filter(l => (!quote || l.quoteMint === quote || String(l.quoteTicker || '').toUpperCase() === quote.toUpperCase()) && (!mode || (l.mode || 'keep') === mode) && (!family || FAMILY_OF[l.mode || 'keep'] === family) && (!config || l.config === config) && (!creator || l.creatorWallet === creator) && (!since || Number(l.createdAt || 0) >= since) && (!via || String(l.custodial?.via || '').toLowerCase() === via) && (!grad || (grad === '1' ? Boolean(l.dammPool || l.graduatedAt) : !(l.dammPool || l.graduatedAt))));
  rows = rows.slice().sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0)).slice(0, limit).map(l => launchRow(l));
  return { count: rows.length, total: launches.length, filters: { quote, mode, family, config, creator, since, graduated: grad, via }, launches: rows, updatedAt: Math.floor(Date.now() / 1000) };
}
/** One address or symbol, answered: an Ember launch (by mint, pool, config or DAMM v2 pool) or not. Pure over the launches. */
export function lookup(qRaw, launches = listLaunches()) {
  const q = String(qRaw || '').trim(); if (!q) return { query: q, found: false, reason: 'empty' };
  const byAddr = launches.find(l => l.mint === q || l.pool === q || l.dammPool === q); if (byAddr) return { query: q, found: true, matched: byAddr.mint === q ? 'mint' : byAddr.pool === q ? 'pool' : 'dammPool', launch: launchRow(byAddr) };
  const byCfg = launches.filter(l => l.config === q); if (byCfg.length) return { query: q, found: true, matched: 'config', config: q, pools: byCfg.length, launches: byCfg.slice(0, 50).map(l => launchRow(l)) };
  const bySym = launches.filter(l => String(l.symbol || '').toUpperCase() === q.replace(/^\$/, '').toUpperCase()); if (bySym.length) return { query: q, found: true, matched: 'symbol', launches: bySym.map(l => launchRow(l)) };
  return { query: q, found: false, reason: 'not an Ember launch: no coin on file has this mint, DBC pool, DBC config or DAMM v2 pool. Every Ember launch is also co-signed by the launch signer with a Memo `ember-launchpad:<SYMBOL>` in the create-pool transaction.' };
}
/** The quote rows a partner asks about: the Tessera and PreStocks pairs with their transfer-fee state and whether they are open. */
export function pairRows(reg = loadQuoteRegistry()) {
  const row = q => ({ mint: q.mint, ticker: q.ticker, name: q.name || '', provider: q.provider || '', decimals: q.decimals, tokenProgram: q.tokenProgram || '', transferFeeBps: Number(q.transferFeeBps || 0), transferFeeAuthority: q.transferFeeAuthority || 'none', needsConfig2: Boolean(q.needsConfig2), hasBadge: Boolean(q.hasBadge), enabled: q.enabled !== false && !q.operatorOff, operatorOff: Number(q.operatorOff || 0), open: q.enabled !== false && !q.operatorOff && (!q.needsConfig2 || q.hasBadge), configKeyedByModule: configKeyedByModule(q.mint) });
  const quotes = reg.quotes || [];
  const tessera = quotes.filter(q => isTessera(q)).map(row); const known = new Set(tessera.map(t => t.mint));
  for (const k of KNOWN_TESSERA) if (!known.has(k.mint)) tessera.push({ mint: k.mint, ticker: k.symbol, name: '', provider: 'Tessera', decimals: null, tokenProgram: '', transferFeeBps: 0, transferFeeAuthority: '', needsConfig2: false, hasBadge: false, enabled: false, operatorOff: 0, open: false, registered: false, configKeyedByModule: true });
  const prestocks = quotes.filter(q => isPreStock(q)).map(row); const knownP = new Set(prestocks.map(t => t.mint));
  for (const k of KNOWN_PRESTOCKS) if (!knownP.has(k.mint)) prestocks.push({ mint: k.mint, ticker: k.symbol, name: k.company || '', provider: 'PreStocks', decimals: null, tokenProgram: '', transferFeeBps: 0, transferFeeAuthority: '', needsConfig2: false, hasBadge: false, enabled: false, operatorOff: 0, open: false, registered: false, configKeyedByModule: false });
  const base = quotes.filter(q => !isTessera(q) && !isPreStock(q)).map(row);
  return { tessera, prestocks, base, total: quotes.length };
}
/** The endpoints a partner reads, with what each answers. Pure. */
export const PARTNER_API = [
  { method: 'GET', path: '/api/solana/partners', what: 'This guide’s facts as JSON: programs, wallets, the fee split, the curve, graduation, routing, the pair tokens, metadata, every config key with its modules, the module catalogue.' },
  { method: 'GET', path: '/api/solana/launches?quote=&mode=&family=&config=&creator=&since=&graduated=&limit=', what: 'Every Ember launch (mint, DBC pool, DBC config, DAMM v2 pool, creator, launch time, graduated, module, family, pair, tax, token program), newest first. quote takes a mint or a ticker (TSPX, TKLS, OPAI).' },
  { method: 'GET', path: '/api/solana/lookup?q=', what: 'Was this launched on Ember? A mint, DBC pool, DBC config, DAMM v2 pool or symbol, answered with the launch record.' },
  { method: 'GET', path: '/api/solana/configs', what: 'For indexers: the DBC program, the partner / fee-claimer wallet on every config, the launch signer that co-signs every launch (Memo ember-launchpad:<SYMBOL>), every config key with its pool count.' },
  { method: 'GET', path: '/api/solana/pools.csv?curve=1|graduated=1', what: 'The same launches as CSV (created, name, symbol, mint, dbc_pool, dbc_config, damm_pool, graduated_at, pair, pair_mint, mode, tax_bps, graduate_usd, creator, page).' },
  { method: 'GET', path: '/api/solana/markets', what: 'Every market row: price, market cap, curve progress, 24h and all-time volume and fees, holders, the module state with its next payout, the DAMM v2 pool after graduation. Refreshed every 15 s.' },
  { method: 'GET', path: '/api/solana/market/:pool', what: 'One market row with the module view (the toll, the bell, the Floor and Tessera tickets, the Paper Mill and YOLO accounts).' },
  { method: 'GET', path: '/api/solana/trades/:pool', what: 'The last indexed swaps of a pool: side, base and quote amounts, trader, signature.' },
  { method: 'GET', path: '/api/solana/holders/:pool?page=0&size=10', what: 'Top holders by wallet, the pool vaults excluded, the creator tagged.' },
  { method: 'GET', path: '/api/solana/payouts?pool=&kind=&limit=', what: 'The ledger: every fee claim, holder round, draw, burn, toll collection and payout with its signature, recipients and amounts.' },
  { method: 'GET', path: '/api/solana/partners/recipients?ticker=TSPX', what: 'Every wallet Ember ever paid in that token (a pre-IPO share paid at the New York close, a pair token paid in a holder round): amount, USD at payout time, payments, the coins. New-to-Tessera wallets start here.' },
  { method: 'GET', path: '/api/solana/wallet/:address', what: 'Everything one wallet received from Ember coins, by coin, with USD at payout time, and the Ember coins it holds.' },
  { method: 'GET', path: '/api/solana/fees/pool/:pool', what: 'Accrued and claimed fees of one coin and its module state (pending, next run, recent rounds).' },
  { method: 'GET', path: '/api/solana/quotes · /api/solana/quotes/verify?mint=', what: 'Every pair token with its transfer-fee state (transferFeeBps, transferFeeAuthority, needsConfig2, hasBadge) and the DBC generation the server runs; /verify classifies one mint.' },
  { method: 'GET', path: '/api/solana/history?format=csv', what: 'Since launch, day by day: launches, graduations, volume, fees, payouts by module.' },
  { method: 'GET', path: '/api/solana/stats/modules', what: 'All-time figures per module (the Paper Mill first).' },
  { method: 'GET', path: '/api/solana/feed', what: 'The live event feed (trades, rounds, draws, closes), newest first.' },
  { method: 'POST', path: '/api/solana/launch', what: 'Launch a coin from your own app: action:"prepare" returns the create-pool transaction for the creator to sign (the config is created server-side first), action:"submit" broadcasts it and registers the coin.' },
  { method: 'POST', path: '/api/solana/buy · /api/solana/swap', what: 'Trade from your own app: action:"prepare" returns a base64 transaction (versioned when routed from SOL or USDC), action:"submit" broadcasts it.' },
  { method: 'GET', path: '/api/solana/swap/quote?pool=&amountIn=&side=buy|sell&inputMint=', what: 'An exact-in quote from the curve (Jupiter after graduation); inputMint = SOL or USDC routes through the pair token in the same transaction.' },
];
/** The guide. Everything read from the running server. */
export function partnerFacts({ now = Math.floor(Date.now() / 1000) } = {}) {
  let platform = ''; try { platform = platformPubkey().toBase58(); } catch {} let signer = ''; try { signer = launchSignerKeypair().publicKey.toBase58(); } catch {}
  let cfg = { program: DBC_PROGRAM, partner: platform, feeClaimer: platform, commonSigner: signer, memo: 'ember-launchpad:<SYMBOL>', configs: [], count: 0 }; try { cfg = configsForIndexers(); } catch {}
  const launches = listLaunches(); const pairs = pairRows(); const lk = SOLANA_ECON.lockedLiquidity; const creatorOf = FEE_SPLIT.creatorShareBps / 100;
  const tessera = { mints: pairs.tessera.map(t => t.mint), launches: launches.filter(l => pairs.tessera.some(t => t.mint === l.quoteMint)).length, modules: [...new Set(launches.filter(l => pairs.tessera.some(t => t.mint === l.quoteMint)).map(l => l.mode || 'keep'))] };
  return {
    updatedAt: now, site: SITE(), live: true,
    programs: { dbc: DBC_PROGRAM, dammV2: DAMM_V2_PROGRAM, dbcPoolAuthority: DBC_POOL_AUTHORITY, dammV2PoolAuthority: DAMM_V2_POOL_AUTHORITY, dlmmPro: DLMM_PRO_PROGRAM, dlmmProPoolAuthority: DLMM_PRO_POOL_AUTHORITY /* 🟣 a launch whose row says engine 'dlmm' lives in one Meteora DLMM Pro launch pool for life (docs/dlmm-launch.md) */, jupiter: JUPITER_PROGRAM, token2022: TOKEN_2022_PROGRAM, token: TOKEN_PROGRAM, metaplex: METAPLEX_PROGRAM, memo: MEMO_PROGRAM },
    wallets: {
      platform: { address: platform, roles: ['partner and fee claimer on every DBC config (feeClaimer, leftoverReceiver)', 'pays the rent of every new config (~0.01 SOL, once per parameter set)', 'the keeper: claims every pool’s fees, routes the module side, pays holders, buys back and burns, zaps liquidity, draws winners', 'holds the permanently locked DAMM v2 position of every graduated coin and claims its fees', 'pays for and creates the Meteora DLMM Pro launch pool of every coin launched there (engine dlmm), owns its two liquidity positions (the curve, and the liquidity locked for good), claims their fees and runs the graduation', 'withdraw-withheld authority of every toll coin (the Token-2022 transfer fee)', 'cranks a graduation Meteora’s crank left waiting (pays ~0.05 SOL rent)', 'the Ember treasury: the platform share and any module side held in custody'] },
      launchSigner: { address: signer, sameAsPlatform: signer === platform, roles: ['co-signs every create-pool transaction with a Memo `ember-launchpad:<SYMBOL>`; never pays, never trades'] },
      creator: { roles: ['the person launching: they sign and pay the create-pool transaction (the pool rent) and any first buy, receive the module side when the module pays a person, and trade like anyone else'] },
      derived: { note: 'The YOLO and Conviction modules give each coin a Solana wallet derived from the platform key (HMAC of the pool address); the Paper Mill gives each coin an account on Hyperliquid’s chain. They hold the module’s bank on that venue and never trade an Ember pair. The account of each coin is on its market row.' },
      notTraders: [platform, signer].filter((x, i, a) => x && a.indexOf(x) === i),
      internalVolume: 'A swap on an Ember pair signed by the platform wallet is Ember’s own: a buyback (Buyback & burn, Dip Defender, EMBER Booster, the toll family’s twin), a Deep Pool zap, or the pair token turned into SOL for a holder round paid in SOL. Everything signed by any other wallet is organic. Ember runs no market maker, seeds no liquidity beyond the curve’s own graduation and never trades for price.',
    },
    fees: {
      curve: { options: SOLANA_ECON.feeModes.map(f => ({ bps: f.bps, label: f.label, default: Boolean(f.default) })), collectedIn: 'quote', collectFeeMode: 'QuoteToken', creatorTradingFeePercentage: 0, firstSwapWithMinFee: true,
        split: { meteoraPct: FEE_SPLIT.meteoraPct, creatorPct: FEE_SPLIT.creatorPct, platformPct: FEE_SPLIT.platformPct, ofClaimed: { creatorSharePct: creatorOf, platformSharePct: 100 - creatorOf, holderModulesCreatorSharePct: HOLDER_MODULE_SHARE_BPS / 100, basketHoldersPct: BASKET_HOLDERS_BPS / 100 } },
        how: `Meteora takes its ${FEE_SPLIT.meteoraPct}% of the trading fee on chain. Ember, the partner on every config, claims the rest (${100 - FEE_SPLIT.meteoraPct}% of the fee) and the keeper divides it: the module side (the “creator’s 80%” in the product copy) and the platform share. Keep it and Split give the module side ${creatorOf}% of what Ember claims; the holder, game, burn and trading modules give it ${HOLDER_MODULE_SHARE_BPS / 100}%; Stock Basket ${BASKET_HOLDERS_BPS / 100}%. All of it in the pair token.` },
      antiSniper: { default: 'flat: the tax from the first trade', launchShield: 'optional at launch (Launch Shield): an exponential fee scheduler from a peak (up to 90%) down to the coin’s tax over N minutes, written in the DBC config', volatilityFee: 'optional at launch: Meteora’s dynamic fee on top of the base fee', gravity: 'optional on the DAMM v2 pool after graduation (Gravity Fee): a market-cap fee scheduler from a peak down to the tax' },
      toll: { note: 'The Toll family (Tollgate, Reflection, Turnstile) is a Token-2022 transfer fee on the coin itself, 1 to 10%, withheld in the coin on every transfer on every venue; the keeper harvests it every 15 minutes. It is separate from the trading fee.', harvestEveryMin: TOLL.intervalMin },
      migration: { feePct: MIGRATION_FEE_PCT, to: 'partner (Ember)', note: `${MIGRATION_FEE_PCT}% of the quote raised by the curve goes to the partner at graduation (migrationFeeOption Customizable, creatorFeePercentage 0).` },
      afterGraduation: { feeBps: 'the coin’s tax carried over to the DAMM v2 pool (or Gravity’s scheduler)', collectedIn: 'quote; a toll coin or a fee-charging pair migrates in Compounding mode with compoundingFeeBps 0, so the fee is still collected in the quote', claimedBy: 'the platform’s permanently locked position' },
    },
    graduation: { capOptionsUsd: GRADUATE_OPTIONS, defaultUsd: SOLANA_ECON.graduateUsd, openUsd: SOLANA_ECON.openUsd, supply: SOLANA_ECON.totalSupply, baseDecimals: SOLANA_ECON.baseDecimals,
      threshold: 'The creator picks a market cap in USD at launch; it is converted to the pair token at the launch price and written into the config as migrationMarketCap. Each market row carries migrationThreshold (the quote amount that completes the curve) and progress.',
      migratesTo: 'Meteora DAMM v2 (migrationOption MET_DAMM_V2)', dammPool: 'derived, not chosen: deriveDammV2PoolAddress(DAMM_V2_MIGRATION_FEE_ADDRESS[i], baseMint, quoteMint) from the SDK; the market row and the launches API carry it once the migration landed',
      crank: 'permissionless: Meteora’s crank usually migrates within a minute; the keeper cranks from the platform wallet when a complete curve waits more than two minutes',
      lp: { platformPermanentLockedPct: lk.platformPct, creatorPermanentLockedPct: lk.creatorPct, burned: false, note: 'The graduated liquidity is permanently locked on chain (partnerPermanentLockedLiquidityPercentage), not burned: the platform holds the locked position so the keeper can claim its fees and keep routing them by module.' } },
    routing: { inputs: ['SOL', 'USDC'], how: 'SOL or USDC → the pair token (Jupiter, exact-out) → the curve buy, composed into one versioned transaction the wallet signs once (sells return the pair token). The quote endpoint takes inputMint; the trade endpoint returns the transaction.', router: 'Jupiter (JUP6…) for the pair leg, the DBC program for the curve leg; after graduation Jupiter routes the whole trade through the DAMM v2 pool', endpoints: ['/api/solana/swap/quote?pool=&amountIn=&side=buy&inputMint=So111…', 'POST /api/solana/buy {action:"prepare"}'] },
    quotes: { tessera: pairs.tessera, prestocks: pairs.prestocks, baseCount: pairs.base.length, total: pairs.total,
      rule: 'A pair token that charges a Token-2022 transfer fee (or keeps a live fee authority) pairs through create_config2 with a Meteora token badge (DBC 0.2.2, live since 16 October 2026). A fee is supported; the badge is Meteora’s to create and the pair opens the moment it exists (the badge watch reads it every ten minutes). A 0.2% fee is fine.',
      tesseraOn: tessera },
    metadata: { spl: 'Metaplex Token Metadata (the mint’s metadata PDA), written by the DBC program at create-pool', token2022: 'Token-2022 metadata extension in the mint (MetadataPointer + TokenMetadata), written by the DBC program: the Toll family and Curve Guard coins', uri: 'the JSON (name, symbol, description, image, links) is uploaded through /api/solana/upload/metadata to IPFS and cached by Ember', authority: 'tokenAuthorityOption Immutable: no mint, freeze or update authority after launch' },
    configs: { policy: 'One DBC config per parameter set (pair, tax, graduation cap, migration fee, LP split, Launch Shield, volatility fee, airdrop, curve shape, Gravity, compounding, toll, guard), created by the platform the first time a set is used and reused by every later launch with the same set. The module is not in the set: on a SOL or USDC pair the same config carries every module.', perModule: { tesseraPairs: true, everywhere: CONFIG_PER_MODULE, note: 'On a Tessera pair the module is part of the set since ui.283: one config per module and parameter set, so a config key on a Tessera pair maps to exactly one module. The launches API carries the module of every pool whatever the pair.' }, program: cfg.program, partner: cfg.partner, feeClaimer: cfg.feeClaimer, commonSigner: cfg.commonSigner, memo: cfg.memo, count: cfg.count, byModule: configsByModule(launches) },
    modules: { families: FAMILIES, catalogue: moduleCatalogue(modesOffered()), count: Object.keys(modesOffered()).length } /* 🅧 ui.329: the opt-in modules only where offered */,
    launching: { studio: `${SITE()}/launch`, api: 'POST /api/solana/launch (action prepare, then submit)', steps: ['pick the pair (SOL, USDC, a PreStocks or Tessera share, any registered token), the tax (1 / 2 / 2.5 / 3%), the graduation cap, the module and its dials, the add-ons (Launch Shield, volatility fee, curve shape, airdrop, Gravity)', 'the server creates the DBC config for that parameter set if none exists (platform-paid, simulated clean before anything is sent)', 'the creator signs one transaction: create-pool (+ the first buy if any) with the launch signer’s Memo', 'the keeper starts the module on its cadence (every 5, 10, 15, 30, 60 minutes, or the New York close)'], cost: 'the pool rent paid by the creator (a few hundredths of a SOL) and the first buy if any; no listing fee' },
    tracking: { newToTessera: 'The wallets that first received a Tessera share from Ember are the recipients of Ember’s payouts in that share (IPO Bell, the Floor modules and the Tessera modules pay the day’s fees at the New York close in the pre-IPO share) and the sellers of Ember coins on that pair (a sell returns the pair token). The recipients endpoint lists the first group with amounts and dates; the trades endpoint lists the second per pool.', organicVolume: 'Exclude the platform wallet’s swaps (the notTraders list): everything else on an Ember pair is organic. The pool vaults (the two pool authorities) are never holders.', perCoin: 'Each coin’s mint is in the launches API with its DBC pool and DAMM v2 pool: index the mint for holder drop-off; the holders endpoint gives the top holders live.' },
    api: PARTNER_API,
  };
}
/** The wallets Ember paid in a token, by ticker (TSPX, TKLS, OPAI, SOL, USDC …), from the per-wallet ledger sums. */
export function recipients(ticker, { limit = 5000 } = {}) { const t = String(ticker || '').toUpperCase().trim(); if (!t) return { ticker: t, wallets: [], count: 0 }; const rows = walletsPaidIn(t); return { ticker: t, count: rows.length, totalAmount: rows.reduce((a, r) => a + r.amount, 0), totalUsd: rows.reduce((a, r) => a + r.usd, 0), wallets: rows.slice(0, Math.max(1, Math.min(20_000, Number(limit) || 5000))), updatedAt: Math.floor(Date.now() / 1000) }; }
