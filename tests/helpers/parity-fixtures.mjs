// TEST FIXTURES for Parity. Nothing here is market data and nothing here is shown by a server that has a Coingecko key: these are
// hand-written answers in the shapes Coingecko's API and Jupiter's stocks directory use, so the desk can be run end to end without a
// network (tests/parity.test.mjs, tests/coingecko.test.mjs, scripts/parity-smoke.mjs). The shapes follow Coingecko's TypeScript SDK
// (@coingecko/coingecko-typescript 9.1.0) field for field, and each endpoint sends only what its reference page says it sends
// (docs.coingecko.com, read on 2 December 2026): tokens/multi hands over ONE pool per token (the most liquid) with its composition and
// the time of its last trade and no fee; a token's page of pools has prices, reserves and trade counts and nothing else; pools by
// address have the composition and the fee and no trade time. One row, NVDAx, carries the figures Jupiter's directory really published
// on 1 December 2026 at 23:20 UTC, because the multiplier arithmetic is checked against them; every other figure is invented and round.
// The megafilter for coins (GET /coins/megafilter, read on 11 December 2026) is answered by the function the Lens fixtures use
// (tests/helpers/megafilter-fixture.mjs, which imports nothing), from each token's `coin` block: what Coingecko holds for it as a
// coin (market cap, the volume on every venue, the change by window).
// The four wallet endpoints (balances, PnL, trades, transfers; read on 14 December 2026) are answered by tests/helpers/wallet-fixture.mjs
// (which imports nothing either) from one hand-written wallet, walletBook() below: every address holds it, except EMPTY_WALLET, and
// TRADER (the wallet behind the newest trade of every pool here) holds it with those swaps among its own.
import { megafilterAnswer, megafilterCoinOf } from './megafilter-fixture.mjs';
import { walletAnswer, walletRoute } from './wallet-fixture.mjs';
export const NOW = 1_796_155_200; // 2026-12-01T20:00:00Z: Tuesday 15:00 in New York, the regular session
export const KEY = 'CG-testkeytestkeytestkey0000';
// NVDAx, TSLAx and SPYx carry the mint addresses the demo's own stock list uses (solana/demo.mjs), so the demo's Discount Window coin ($PARV) finds its basket on the fixture desk as it does on a live one.
// SPLTx and QUIETx do not exist: their addresses are made up too, so no real token is ever shown with an invented figure.
export const MINTS = { NVDAx: 'Xsc9qvGR1efVDFGLrVsmkzv3qi45LTBjeUKSPmx9qEhx', TSLAx: 'XsDoVfqeBukxuZHWhdvWHBhgnNdY8B4Y7ZJ5MgPQ9ZL', SPYx: 'XsoCS1TfEyfFhfvj8EtZ6ahqgHqqpJv4uxFpU5Z4Q1J', ANT: 'ANTBTZQ1EUuTxUs3tfeampxdqTWPHmwyJmcWj4xoAyNe', SPLTx: 'SPLTxFixtureToken111111111111111111111111111', QUIETx: 'QxFixtureQuietCoToken11111111111111111111111', TSLAon: 'KeGv7bsfR4MheC1CkmnAVceoApjrkvBhHYjWb67ondo' };
export const USDC = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v'; export const WSOL = 'So11111111111111111111111111111111111111112';
const iso = s => new Date(s * 1000).toISOString();

/** The fixture universe. `stock` is the share's price, `premiumBps` where the token's share price stands against it, `m` the multiplier
 *  (null: the mint carries none), `pools` each pool as [dex, dollars of the token in the pool (what a buyer takes), dollars of what stands against it (what a seller is paid from), off the token's
 *  price in bps, seconds since its last trade, fee %, the mint on the other side (USDC when left out)]. */
export const UNIVERSE = [
  { sym: 'NVDAx', name: 'NVIDIA xStock', issuer: 'xstocks', under: 'NVDA', underName: 'Nvidia Corp', decimals: 8, stock: 156.194, raw: 156.29147859090816, m: 1.001701196801074, m2: 1.0028200945446666, m2At: NOW + 19_800, vol: 18_128_783, coin: { mc: 210_000_000, vol: 41_000_000, ch: { '1h': 0.3, '24h': 2.4, '7d': 5.1, '14d': 3, '30d': 11.5 } }, pools: [['raydium-clmm', 1_100_000, 900_000, 0, 20, 0.04], ['orca', 400_000, 400_000, 4, 200, 0.05], ['meteora-dlmm', 160_000, 150_000, -6, 900, 0.1]] },
  { sym: 'TSLAx', name: 'Tesla xStock', issuer: 'xstocks', under: 'TSLA', underName: 'Tesla Inc', decimals: 8, stock: 400, premiumBps: 35, m: 1, vol: 9_000_000, coin: { mc: 95_000_000, vol: 22_000_000, ch: { '1h': -0.6, '24h': -3.8, '7d': -9.2, '14d': -4, '30d': 6 } }, pools: [['raydium-clmm', 800_000, 700_000, 0, 15, 0.04], ['orca', 300_000, 300_000, 10, 60, 0.05]] },
  { sym: 'SPYx', name: 'SP500 xStock', issuer: 'xstocks', under: 'SPY', underName: 'SPDR S&P 500 ETF Trust', decimals: 8, stock: 680, premiumBps: -40, m: 1.0105, vol: 6_000_000, multiId: false, coin: { mc: 60_000_000, vol: 12_000_000, ch: { '1h': 0.05, '24h': 0.4, '7d': 1.2, '14d': 1.9, '30d': 2.8 } }, pools: [['raydium-clmm', 2_000_000, 2_000_000, 0, 30, 0.01]] },
  { sym: 'ANT', name: 'Anthropic - Backpack Securities', issuer: 'backpack', under: 'ANT', underName: 'Anthropic, PBC Class A Common Stock', decimals: 6, stock: 108.873, premiumBps: -8, m: null, vol: 800_000, coin: { mc: 4_000_000, vol: 900_000, ch: { '1h': 1.1, '24h': 7.5, '7d': 14, '14d': 20, '30d': null } }, pools: [['meteora-dlmm', 12_000, 9000, 0, 45, 0.25]] },
  { sym: 'SPLTx', name: 'Split Co xStock', issuer: 'xstocks', under: 'SPLT', underName: 'Split Co (a 10-for-1 split)', decimals: 8, stock: 150, premiumBps: 12, m: 10, vol: 400_000, coin: { mc: 2_000_000, vol: 420_000, ch: { '1h': 0, '24h': -1.1, '7d': 0.6, '14d': -2, '30d': -7.5 } }, pools: [['orca', 300_000, 300_000, 0, 120, 0.05]] },
  { sym: 'QUIETx', name: 'Quiet Co xStock', issuer: 'xstocks', under: 'QUIET', underName: 'Quiet Co', decimals: 8, stock: 50, premiumBps: 90, m: 1.002, vol: 0, coin: { mc: 300_000, vol: 0, ch: { '1h': 0, '24h': 0, '7d': 0, '14d': 0, '30d': -1 } }, pools: [['orca', 60_000, 60_000, 0, 3 * 86_400, 0.3]] },
];
/** A token's id as a coin on coingecko.com, in these fixtures (the same id its token info and its real-world-asset entry carry). */
export const coinId = u => `${u.under.toLowerCase()}-xstock`;
/** Coins the megafilter knows that are no token of the desk: Tesla from another issuer, on Solana and in the category (the mover the desk does not carry); a tokenized
 *  stock on another chain (the chain's filter keeps it out); a coin on Solana in another category (the category's filter keeps it out). */
export const OTHER_STOCKS = [
  { cg: 'tesla-ondo', sym: 'TSLAon', name: 'Tesla (Ondo Tokenized Stock)', price: 400.9, platform: 'solana', mint: MINTS.TSLAon, cats: ['tokenized-stock'], coin: { mc: 30_000_000, vol: 5_000_000, ch: { '1h': -0.5, '24h': -3.5, '7d': -9, '14d': -4.2, '30d': 6.3 } } },
  { cg: 'apple-elsewhere', sym: 'AAPLb', name: 'Apple elsewhere', price: 250, platform: 'base', mint: '0x0000000000000000000000000000000000000004', cats: ['tokenized-stock'], coin: { mc: 50_000_000, vol: 8_000_000, ch: { '1h': 2, '24h': 9, '7d': 12, '14d': 13, '30d': 15 } } },
  { cg: 'dog-thing', sym: 'DOGT', name: 'Dog Thing', price: 0.01, platform: 'solana', mint: 'DogThingFixtureToken11111111111111111111111', cats: ['solana-meme-coins'], coin: { mc: 9_000_000, vol: 3_000_000, ch: { '1h': 12, '24h': 80, '7d': 150, '14d': 90, '30d': 300 } } },
];
export const CATEGORIES = [['tokenized-stock', 'Tokenized Stock'], ['xstocks-ecosystem', 'xStocks Ecosystem'], ['solana-meme-coins', 'Solana Meme']];
/** Every coin of these fixtures in the megafilter's shape: the desk's tokens are tokenized stocks on Solana (the xStocks ones in that category too). */
const megafilterCoins = (universe, t, basis) => [...universe.filter(u => u.coin).map(u => megafilterCoinOf({ id: coinId(u), symbol: u.sym, name: u.name, image: `https://static.example/${u.sym}.png`, price: basis === 'scaled' ? rawOf(u) / (u.m ?? 1) : rawOf(u), supply: u.coin.mc / rawOf(u), platform: 'solana', coin: { fdv: u.coin.mc, rank: null, cats: ['tokenized-stock', ...(u.issuer === 'xstocks' ? ['xstocks-ecosystem'] : [])], ...u.coin } }, t)),
  ...OTHER_STOCKS.map(c => megafilterCoinOf({ id: c.cg, symbol: c.sym, name: c.name, image: `https://static.example/${c.cg}.png`, price: c.price, supply: c.coin.mc / c.price, platform: c.platform, coin: { fdv: c.coin.mc, rank: null, cats: c.cats, ...c.coin } }, t))];
const DEX_NAMES = { 'raydium-clmm': 'Raydium (CLMM)', orca: 'Orca', 'meteora-dlmm': 'Meteora DLMM' };
export const rawOf = u => u.raw ?? u.stock * (1 + u.premiumBps / 1e4) * (u.m ?? 1);
export const poolAddr = (u, i) => `Pool${u.sym}${i}`.padEnd(44, '1').slice(0, 44);
const win = v => ({ m5: String(v / 288), m15: String(v / 96), m30: String(v / 48), h1: String(v / 24), h6: String(v / 4), h24: String(v) });
/** Trade counts by window for a pool whose last trade was `ago` seconds back: a window shorter than that holds none. */
const SPANS = [['m5', 300], ['m15', 900], ['m30', 1800], ['h1', 3600], ['h6', 21_600], ['h24', 86_400]];
const txs = (n, ago = 0) => Object.fromEntries(SPANS.map(([k, span], i) => [k, ago > span ? { buys: 0, sells: 0, buyers: 0, sellers: 0 } : { buys: Math.max(1, Math.round(n / (6 - i) / 4)), sells: Math.round(n / (6 - i) / 5), buyers: Math.max(1, Math.round(n / (6 - i) / 8)), sellers: Math.round(n / (6 - i) / 9) }]));

/** A fixture pool as Coingecko's JSON:API resource. `basis`: 'raw' (a pool's own price) or 'scaled' (already divided by the multiplier).
 *  `from` is the endpoint that answers, and decides what the resource carries: 'token' (tokens/multi's included pool: composition when
 *  asked, the time of the last trade, no fee), 'page' (a token's page of pools: token_price_usd, no composition, no fee, no trade time),
 *  'pools' (pools by address: composition when asked, the fee, no trade time). */
function poolResource(u, i, { now, basis, composition, from = 'token', quoteSide = false }) {
  const [dex, tokenUsd, otherUsd, offBps, ago, fee, other = USDC] = u.pools[i]; const raw = rawOf(u) * (1 + offBps / 1e4); const px = basis === 'scaled' ? raw / (u.m ?? 1) : raw; const tokens = tokenUsd / px;
  const mint = MINTS[u.sym]; const otherName = other === USDC ? 'USDC' : other === WSOL ? 'SOL' : 'ODD'; const a = { address: poolAddr(u, i), name: quoteSide ? `${otherName} / ${u.sym}` : `${u.sym} / ${otherName}`, pool_name: quoteSide ? `${otherName} / ${u.sym}` : `${u.sym} / ${otherName}`, pool_created_at: iso(now - 150 * 86_400), fdv_usd: null, market_cap_usd: null,
    base_token_price_usd: String(quoteSide ? 1.0001 : px), quote_token_price_usd: String(quoteSide ? px : 1.0001), base_token_price_native_currency: '0.7', quote_token_price_native_currency: '0.0045', base_token_price_quote_token: String(quoteSide ? 1 / px : px), quote_token_price_base_token: String(quoteSide ? px : 1 / px),
    reserve_in_usd: String(tokenUsd + otherUsd), price_change_percentage: win(0.4), transactions: txs(1200 - i * 300, ago), volume_usd: win(ago > 86_400 ? 0 : u.vol / (i + 1) / 2) };
  if (from !== 'pools') delete a.pool_name;
  if (from === 'token') a.last_trade_timestamp = String(now - ago);
  if (from === 'page') a.token_price_usd = String(px);
  if (composition && from !== 'page') { const t = { balance: String(tokens), usd: String(tokenUsd) }, o = { balance: String(otherUsd / 1.0001), usd: String(otherUsd) }; Object.assign(a, quoteSide ? { base_token_balance: o.balance, base_token_liquidity_usd: o.usd, quote_token_balance: t.balance, quote_token_liquidity_usd: t.usd } : { base_token_balance: t.balance, base_token_liquidity_usd: t.usd, quote_token_balance: o.balance, quote_token_liquidity_usd: o.usd }); }
  if (from === 'pools') { a.pool_fee_percentage = String(fee); a.locked_liquidity_percentage = null; }
  return { id: `solana_${a.address}`, type: 'pool', attributes: a, relationships: { base_token: { data: { id: `solana_${quoteSide ? other : mint}`, type: 'token' } }, quote_token: { data: { id: `solana_${quoteSide ? mint : other}`, type: 'token' } }, dex: { data: { id: dex, type: 'dex' } } } };
}
const dexIncluded = us => [...new Set(us.flatMap(u => u.pools.map(p => p[0])))].map(id => ({ id, type: 'dex', attributes: { name: DEX_NAMES[id] || id } }));
const bySym = (sym, universe) => universe.find(u => u.sym === sym); const byMint = (mint, universe) => universe.find(u => MINTS[u.sym] === mint);

/** Jupiter's stocks directory for the fixture universe, one page. */
export function directoryBody({ now = NOW, universe = UNIVERSE, refAgeS = 36 } = {}) {
  return { total: universe.length, assets: universe.map(u => { const raw = rawOf(u); const share = raw / (u.m ?? 1);
    return { id: MINTS[u.sym], name: u.name, symbol: u.sym, icon: u.icon ?? `https://static.example/${u.sym}.webp`, decimals: u.decimals, tokenProgram: 'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb', mintAuthority: '7pt9tkctJPK7PPNQJ77GKg8ZffSF6QxoMiCFYHxrtaCj', freezeAuthority: 'JDq14BWvqCRFNu1krb12bcRpbGtJZ1FLEakMw6FdxJNs', holderCount: 1000, audit: { permanentControlEnabled: true }, isVerified: true, tags: ['stocks', 'rwa', u.issuer],
      stockData: { id: u.issuer, price: u.stock, underlyingName: u.underName, underlyingSymbol: u.under, updatedAt: iso(now - refAgeS), ...(u.issuer === 'xstocks' ? { issuerTradingHours: '24/7' } : {}) },
      ...(u.m ? { scaledUiConfig: { multiplier: u.m, newMultiplier: u.m2 ?? u.m, newMultiplierEffectiveAt: iso(u.m2At ?? 0), usdPricePrescaled: raw } } : {}), usdPrice: share, liquidity: u.pools.reduce((a, p) => a + p[1] + p[2], 0), stats24h: { buyVolume: u.vol / 2, sellVolume: u.vol / 2 } }; }) };
}

/**
 * The fake upstream: every URL the desk asks, answered from the fixture universe. Returns { status, body, headers? }.
 *   basis        which price "Coingecko" reports in this run: 'raw' or 'scaled'
 *   fail         a function (pathname) → { status, body } to make one endpoint fail
 */
export function upstream({ now = () => NOW, universe = UNIVERSE, basis = 'raw', fail = null, calls = [] } = {}) {
  return function answer(url, init = {}) {
    const u = new URL(url); const p = u.pathname.replace(/^\/api\/v3/, ''); const q = u.searchParams; const t = now(); calls.push({ path: p, query: u.search, headers: init.headers || {} });
    const f = fail?.(p, u); if (f) return f; const ok = body => ({ status: 200, body });
    if (u.hostname === 'datapi.jup.ag' || p.endsWith('/assets/stocks/24h')) { const off = Number(q.get('offset') || 0); return ok(off > 0 ? { total: universe.length, assets: [] } : directoryBody({ now: t, universe })); }
    if (p === '/ping') return ok({ gecko_says: '(V3) To the Moon!' });
    if (p === '/key') return ok({ plan: 'Analyst', rate_limit_request_per_minute: 500, monthly_call_credit: 500_000, current_total_monthly_calls: 1234, current_remaining_monthly_calls: 498_766, api_key_rate_limit_request_per_minute: 500, api_key_monthly_call_credit: 500_000, api_key_current_total_monthly_calls: 1234 });
    let m;
    if ((m = /^\/onchain\/networks\/solana\/tokens\/multi\/(.+)$/.exec(p))) {
      const mints = decodeURIComponent(m[1]).split(','); const data = [], included = [];
      for (const mint of mints) {
        if (mint === USDC || mint === WSOL) { data.push({ id: `solana_${mint}`, type: 'token', attributes: { address: mint, name: mint === USDC ? 'USD Coin' : 'Wrapped SOL', symbol: mint === USDC ? 'USDC' : 'SOL', decimals: mint === USDC ? 6 : 9, image_url: null, coingecko_coin_id: mint === USDC ? 'usd-coin' : 'wrapped-solana', total_supply: '1', normalized_total_supply: '1', price_usd: mint === USDC ? '1.0001' : '220.5', fdv_usd: null, total_reserve_in_usd: '900000000', volume_usd: { h24: '1000000000' }, market_cap_usd: null }, relationships: { top_pools: { data: [] } } }); continue; }
        const x = byMint(mint, universe); if (!x) continue; const raw = rawOf(x); const px = basis === 'scaled' ? raw / (x.m ?? 1) : raw; const comp = q.get('include_composition') === 'true';
        /* one pool per token, the most liquid (the reference page's own words), not the list */
        const deepest = x.pools.reduce((best, pp, i) => (pp[1] + pp[2] > x.pools[best][1] + x.pools[best][2] ? i : best), 0);
        const pools = q.get('include') === 'top_pools' ? [poolResource(x, deepest, { now: t, basis, composition: comp, from: 'token', quoteSide: x.sym === 'TSLAx' && deepest === 1 })] : []; included.push(...pools);
        data.push({ id: `solana_${mint}`, type: 'token', attributes: { address: mint, name: x.name, symbol: x.sym, decimals: x.decimals, image_url: 'missing.png', coingecko_coin_id: x.coin && x.multiId !== false ? coinId(x) : null, total_supply: '100000000000000', normalized_total_supply: '1000000', price_usd: String(px), fdv_usd: String(px * 1e6), total_reserve_in_usd: String(x.pools.reduce((a, pp) => a + pp[1] + pp[2], 0)), volume_usd: { h24: String(x.vol) }, market_cap_usd: null, last_trade_timestamp: String(t - Math.min(...x.pools.map(pp => pp[4]))) }, relationships: { top_pools: { data: pools.map(pl => ({ id: pl.id, type: 'pool' })) } } });
      }
      return ok({ data, ...(q.get('include') === 'top_pools' ? { included } : {}) });
    }
    if ((m = /^\/onchain\/networks\/solana\/tokens\/([^/]+)\/pools$/.exec(p))) { const x = byMint(m[1], universe); if (!x) return ok({ data: [] }); return ok({ data: x.pools.map((_, i) => poolResource(x, i, { now: t, basis, composition: false, from: 'page', quoteSide: x.sym === 'TSLAx' && i === 1 })), ...(String(q.get('include') || '').split(',').includes('dex') ? { included: dexIncluded([x]) } : {}) }); }
    if ((m = /^\/onchain\/networks\/solana\/pools\/multi\/(.+)$/.exec(p))) { const addrs = decodeURIComponent(m[1]).split(','); const data = []; for (const x of universe) x.pools.forEach((_, i) => { if (addrs.includes(poolAddr(x, i))) data.push(poolResource(x, i, { now: t, basis, composition: q.get('include_composition') === 'true', from: 'pools', quoteSide: x.sym === 'TSLAx' && i === 1 })); }); return ok({ data, ...(String(q.get('include') || '').split(',').includes('dex') ? { included: dexIncluded(universe.filter(x => x.pools.some((_, i) => addrs.includes(poolAddr(x, i))))) } : {}) }); }
    if ((m = /^\/onchain\/networks\/solana\/tokens\/([^/]+)\/info$/.exec(p))) { const x = byMint(m[1], universe); if (!x) return { status: 404, body: { errors: [{ status: '404', title: 'Not Found' }] } }; return ok({ data: { id: `solana_${m[1]}`, type: 'token', attributes: { address: m[1], name: x.name, symbol: x.sym, decimals: x.decimals, image_url: null, image: {}, coingecko_coin_id: `${x.under.toLowerCase()}-xstock`, websites: ['https://example.com'], description: null, gt_score: 86.5, gt_score_details: { pool: 90, transaction: 80, creation: 100, info: 75, holders: 88 }, gt_verified: true, categories: ['Tokenized Stock'], gt_category_ids: ['tokenized-stock'], holders: { count: 234_472, distribution_percentage: { top_10: '59.15', '11_20': '9.10', '21_40': '4.05', rest: '27.70' }, last_updated: iso(t - 300) }, mint_authority: '7pt9tkctJPK7PPNQJ77GKg8ZffSF6QxoMiCFYHxrtaCj', freeze_authority: 'JDq14BWvqCRFNu1krb12bcRpbGtJZ1FLEakMw6FdxJNs', is_honeypot: false, is_nsfw: false, banner_image_url: null, developer_address: null, developer_holding_percentage: null, discord_url: null, farcaster_url: null, telegram_handle: null, twitter_handle: null, zora_url: null } } }); }
    if ((m = /^\/onchain\/networks\/solana\/pools\/([^/]+)\/ohlcv\/(\w+)$/.exec(p))) {
      const x = universe.find(z => z.pools.some((_, i) => poolAddr(z, i) === m[1])); if (!x) return { status: 404, body: { errors: [{ status: '404', title: 'Not Found' }] } }; const raw = rawOf(x); const px = basis === 'scaled' ? raw / (x.m ?? 1) : raw; const limit = Number(q.get('limit') || 100); const step = m[2] === 'day' ? 86_400 : m[2] === 'minute' ? 60 : 3600; const start = Math.floor(t / step) * step;
      const list = Array.from({ length: Math.min(limit, 48) }, (_, i) => { const c = px * (1 - i * 0.0004), o = px * (1 - (i + 1) * 0.0004); return [start - i * step, o, Math.max(o, c) * 1.0006, Math.min(o, c) * 0.9994, c, 25_000 + i * 100]; });
      return ok({ data: { id: 'fixture', type: 'ohlcv_request_response', attributes: { ohlcv_list: list } }, meta: { base: { address: MINTS[x.sym], name: x.name, symbol: x.sym, coingecko_coin_id: null }, quote: { address: USDC, name: 'USD Coin', symbol: 'USDC', coingecko_coin_id: 'usd-coin' } } });
    }
    if ((m = /^\/onchain\/networks\/solana\/pools\/([^/]+)\/trades$/.exec(p))) {
      const x = universe.find(z => z.pools.some((_, i) => poolAddr(z, i) === m[1])); if (!x) return ok({ data: [] }); const raw = rawOf(x); const px = basis === 'scaled' ? raw / (x.m ?? 1) : raw; const mint = MINTS[x.sym];
      return ok({ data: Array.from({ length: 6 }, (_, i) => { const buy = i % 2 === 0; const usd = 500 + i * 250; const tokens = usd / px; return { id: `trade${i}`, type: 'trade', attributes: { block_number: 300_000_000 - i, tx_hash: `Sig${x.sym}${i}`.padEnd(64, 'x'), tx_from_address: i === 0 ? TRADER : `Wallet${i}`.padEnd(44, '1'), from_token_amount: String(buy ? usd : tokens), to_token_amount: String(buy ? tokens : usd), price_from_in_currency_token: '1', price_to_in_currency_token: '1', price_from_in_usd: String(buy ? 1.0001 : px), price_to_in_usd: String(buy ? px : 1.0001), block_timestamp: iso(t - 20 - i * 30), kind: buy ? 'buy' : 'sell', volume_in_usd: String(usd), from_token_address: buy ? USDC : mint, to_token_address: buy ? mint : USDC, is_anomalous: false } }; }) });
    }
    { const wr = walletRoute(p); if (wr) return walletAnswer(wr[1] === EMPTY_WALLET ? { holdings: [], pnl: { tokens: [] }, trades: [], transfers: [] } : wr[1] === TRADER ? traderBook(universe, basis) : walletBook(universe, basis), wr[1], wr[0], q, t); }
    if (p === '/coins/megafilter') return megafilterAnswer(megafilterCoins(universe, t, basis), q);
    if (p === '/coins/list') { const wp = q.get('include_platform') === 'true'; return ok([...universe.filter(x => x.coin && !x.unlisted).map(x => ({ id: coinId(x), symbol: x.sym.toLowerCase(), name: x.name, ...(wp ? { platforms: { solana: MINTS[x.sym] } } : {}) })), ...OTHER_STOCKS.map(c => ({ id: c.cg, symbol: c.sym.toLowerCase(), name: c.name, ...(wp ? { platforms: { [c.platform]: c.mint } } : {}) }))]); }
    if (p === '/coins/categories/list') return ok(CATEGORIES.map(([category_id, name]) => ({ category_id, name })));
    if (p === '/rwas/markets') { const type = q.get('asset_type'); const rows = universe.filter(x => (type === 'etf' ? x.under === 'SPY' : type === 'commodity' ? false : x.under !== 'SPY')).map(x => ({ id: x.under.toLowerCase(), symbol: x.under.toLowerCase(), name: x.underName, asset_type: type || 'stock', image: `https://static.example/${x.under}.png`, tokenized_market_data: { current_price: x.stock * (1 + (x.premiumBps ?? -10.75) / 1e4), market_cap: 50_000_000, total_volume: x.vol * 3, price_change_percentage_24h: 1.1, last_updated: iso(t - 60) } })); return ok(rows); }
    if ((m = /^\/rwas\/([^/]+)\/tickers$/.exec(p))) { const x = universe.find(z => z.under.toLowerCase() === m[1]); if (!x) return { status: 404, body: { error: 'rwa not found' } }; return ok({ name: x.underName, tickers: [
      { base: x.sym.toUpperCase(), target: 'USD', coin_id: `${x.under.toLowerCase()}-xstock`, coin_mcap_usd: 5e7, market: { name: 'Kraken', identifier: 'kraken', has_trading_incentive: false }, last: x.stock * 1.0004, volume: 1000, converted_last: { usd: x.stock * 1.0004 }, converted_volume: { usd: 2_400_000 }, bid_ask_spread_percentage: 0.06, cost_to_move_up_usd: 180_000, cost_to_move_down_usd: 150_000, timestamp: iso(t - 30), last_traded_at: iso(t - 30), last_fetch_at: iso(t - 5), is_anomaly: false, is_stale: false, trade_url: 'https://example.com/trade', token_info_url: null },
      { base: x.sym.toUpperCase(), target: 'USDC', coin_id: `${x.under.toLowerCase()}-xstock`, coin_mcap_usd: 5e7, market: { name: 'Raydium (CLMM)', identifier: 'raydium-clmm', has_trading_incentive: false }, last: rawOf(x), volume: 900, converted_last: { usd: rawOf(x) }, converted_volume: { usd: 1_100_000 }, bid_ask_spread_percentage: 0.6, cost_to_move_up_usd: 22_000, cost_to_move_down_usd: 18_000, timestamp: iso(t - 20), last_traded_at: iso(t - 20), last_fetch_at: iso(t - 5), is_anomaly: false, is_stale: false, trade_url: null, token_info_url: null }] }); }
    if ((m = /^\/rwas\/([^/]+)$/.exec(p))) { const x = universe.find(z => z.under.toLowerCase() === m[1]); if (!x) return { status: 404, body: { error: 'rwa not found' } }; return ok({ id: m[1], symbol: m[1], name: x.underName, asset_type: x.under === 'SPY' ? 'etf' : 'stock', web_slug: m[1], image: {}, last_updated: iso(t - 60), tokenized_market_data: { current_price: x.stock * 1.0002, market_cap: 50_000_000, total_volume: x.vol * 3 }, perps_market_data: { open_interest_24h: 12_000_000, volume_24h: 88_000_000 },
      tokens: [{ id: `${m[1]}-xstock`, symbol: x.sym.toLowerCase(), name: x.name, issuer_details: { id: 'backed-xstocks', name: 'xStocks' }, platforms: { solana: MINTS[x.sym], ethereum: '0x0000000000000000000000000000000000000001' } }, ...(x.under === 'TSLA' ? [{ id: 'tesla-ondo', symbol: 'tslaon', name: 'Tesla (Ondo Tokenized Stock)', issuer_details: { id: 'ondo', name: 'Ondo' }, platforms: { solana: MINTS.TSLAon, ethereum: '0x0000000000000000000000000000000000000002' } }, { id: 'tesla-other', symbol: 'btsla', name: 'Tesla elsewhere', issuer_details: { id: 'other', name: 'Other' }, platforms: { ethereum: '0x0000000000000000000000000000000000000003' } }] : [])] }); }
    return { status: 404, body: { error: `fixture has no ${p}` } };
  };
}
/** A wallet that holds nothing, for the page that has to say so. No key exists for it that anyone holds: it is a label, not a wallet. */
export const EMPTY_WALLET = 'EmptyWa11etFixture11111111111111111111111111';
/** The wallet behind the newest trade of every pool in these fixtures (a label too). Its own trades hold those swaps: see traderBook(). */
export const TRADER = 'DeskTraderFixture'.padEnd(44, '1');
const DOGT = 'DogThingFixtureToken11111111111111111111111'; const SOL_PRICE = 220.5;
/**
 * The one wallet these fixtures know, in tests/helpers/wallet-fixture.mjs's shape. It holds two tokens of the desk, dollars and SOL;
 * it bought NVDAx a minute and a half ago 30 bps above the pool's price, sold all its TSLAx a day ago and bought its SPYx three days
 * ago; one trade is not a token of the desk, one is flagged anomalous, one is older than a week. Its PnL is written to agree with that.
 */
export function walletBook(universe = UNIVERSE, basis = 'raw') {
  const px = sym => { const z = bySym(sym, universe); return basis === 'scaled' ? rawOf(z) / (z.m ?? 1) : rawOf(z); }; const nv = px('NVDAx'), sp = px('SPYx'), ts = px('TSLAx');
  return {
    holdings: [
      { mint: MINTS.NVDAx, symbol: 'NVDAx', name: 'NVIDIA xStock', decimals: 8, type: 'spl', balance: 10, price: nv, change: 1.2, reserve: 1_450_000, cg: null },
      { mint: MINTS.SPYx, symbol: 'SPYx', name: 'SP500 xStock', decimals: 8, type: 'spl', balance: 2.5, price: sp, change: 0.3, reserve: 2_000_000, cg: null },
      { mint: USDC, symbol: 'USDC', name: 'USD Coin', decimals: 6, type: 'spl', balance: 5000, price: 1.0001, change: 0, reserve: 900_000_000, cg: 'usd-coin' },
      { mint: WSOL, symbol: 'SOL', name: 'Solana', decimals: 9, type: 'native', balance: 3, price: SOL_PRICE, change: -1.4, reserve: null, cg: 'solana' }],
    pnl: { tokens: [
      { mint: MINTS.NVDAx, symbol: 'NVDAx', name: 'NVIDIA xStock', decimals: 8, realized: 17.6, unrealized: 10 * (nv - 150.2), avgBuy: 150.2, avgSell: 159, buys: 3, sells: 1, bought: 12, sold: 2, boughtUsd: 1802.4, soldUsd: 318 },
      { mint: MINTS.SPYx, symbol: 'SPYx', name: 'SP500 xStock', decimals: 8, realized: 0, unrealized: 2.5 * (sp - 690.1), avgBuy: 690.1, avgSell: 0, buys: 1, sells: 0, bought: 2.5, sold: 0, boughtUsd: 1725.25, soldUsd: 0 },
      { mint: MINTS.TSLAx, symbol: 'TSLAx', name: 'Tesla xStock', decimals: 8, realized: -45, unrealized: null, avgBuy: 410, avgSell: 395, buys: 1, sells: 1, bought: 3, sold: 3, boughtUsd: 1230, soldUsd: 1185 },
      { mint: DOGT, symbol: 'DOGT', name: 'Dog Thing', decimals: 6, realized: 1200, unrealized: 0, avgBuy: 0.004, avgSell: 0.012, buys: 4, sells: 4, bought: 150_000, sold: 150_000, boughtUsd: 600, soldUsd: 1800 }] },
    trades: [
      { ago: 90, kind: 'buy', gave: [USDC, 4 * nv * 1.003 / 1.0001, 1.0001], got: [MINTS.NVDAx, 4, nv * 1.003], usd: 4 * nv * 1.003, dex: 'raydium-clmm', tx: 'FxBuyNvda'.padEnd(64, 'w') },
      { ago: 500, kind: 'buy', gave: [USDC, 900, 1.0001], got: [MINTS.NVDAx, 1, 900], usd: 900, dex: 'orca', anomalous: true, tx: 'FxOddNvda'.padEnd(64, 'w') },
      { ago: 3600, kind: 'buy', gave: [WSOL, 1, SOL_PRICE], got: [DOGT, 22_050, 0.01], usd: SOL_PRICE, dex: 'pumpswap', tx: 'FxBuyDogt'.padEnd(64, 'w') },
      { ago: 93_600, kind: 'sell', gave: [MINTS.TSLAx, 3, ts * 0.996], got: [USDC, 3 * ts * 0.996 / 1.0001, 1.0001], usd: 3 * ts * 0.996, dex: 'raydium-clmm', tx: 'FxSellTsla'.padEnd(64, 'w') },
      { ago: 3 * 86_400, kind: 'buy', gave: [USDC, 2.5 * sp * 1.001 / 1.0001, 1.0001], got: [MINTS.SPYx, 2.5, sp * 1.001], usd: 2.5 * sp * 1.001, dex: 'raydium-clmm', tx: 'FxBuySpy'.padEnd(64, 'w') },
      { ago: 8 * 86_400, kind: 'buy', gave: [USDC, 6 * 150, 1.0001], got: [MINTS.NVDAx, 6, 150], usd: 900, dex: 'orca', tx: 'FxOldNvda'.padEnd(64, 'w') }],
    transfers: [
      { ago: 7200, dir: 'in', mint: USDC, symbol: 'USDC', name: 'USD Coin', decimals: 6, amount: 2500, other: 'FriendFixtureWa11et1111111111111111111111111' },
      { ago: 2 * 86_400, dir: 'out', mint: MINTS.NVDAx, symbol: 'NVDAx', name: 'NVIDIA xStock', decimals: 8, amount: 2, other: 'FriendFixtureWa11et1111111111111111111111111' }],
  };
}
/**
 * TRADER's wallet: the book above, and the newest trade of every pool's token as its own swap (the transaction the pool's trades
 * carry, its amounts and its second), so a swap seen from the token's side can be looked for from the wallet's side.
 */
export function traderBook(universe = UNIVERSE, basis = 'raw') {
  const book = walletBook(universe, basis); const made = universe.filter(x => MINTS[x.sym] && x.pools?.length).map(x => { const raw = rawOf(x); const px = basis === 'scaled' ? raw / (x.m ?? 1) : raw;
    return { ago: 20, kind: 'buy', gave: [USDC, 500, 1.0001], got: [MINTS[x.sym], 500 / px, px], usd: 500, dex: 'raydium-clmm', pool: poolAddr(x, 0), tx: `Sig${x.sym}0`.padEnd(64, 'x') }; });
  return { ...book, trades: [...made, ...book.trades] };
}
/** A fetch() over the fake upstream, in the shape the desk's clients call it. */
export function fakeFetch(opts = {}) { const answer = upstream(opts); return async (url, init) => { const r = answer(String(url), init || {}); const text = typeof r.body === 'string' ? r.body : JSON.stringify(r.body); return { ok: r.status >= 200 && r.status < 300, status: r.status, statusText: String(r.status), headers: { get: k => (r.headers || {})[String(k).toLowerCase()] ?? null }, text: async () => text, json: async () => JSON.parse(text) }; }; }
/** A Token-2022 mint account carrying a Scaled UI Amount configuration (or none), as the chain would hand it over. */
export function mintAccount(u) {
  const base = Buffer.alloc(82); base[44] = u.decimals; base[45] = 1; if (!u.m) return { owner: 'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb', data: base };
  const v = Buffer.alloc(56); v.writeDoubleLE(u.m, 32); v.writeBigInt64LE(BigInt(u.m2At ?? 0), 40); v.writeDoubleLE(u.m2 ?? u.m, 48); const h = Buffer.alloc(4); h.writeUInt16LE(25, 0); h.writeUInt16LE(56, 2);
  return { owner: 'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb', data: Buffer.concat([base, Buffer.alloc(83), Buffer.from([1]), h, v]) };
}
