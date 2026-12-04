// 🦎 The Coingecko client, offline: the key stays in a header and out of every word, the minute budget holds, one URL is one request
// however many callers ask, a failure falls back on the last good answer only inside its stale window, and Coingecko's JSON:API
// envelopes come out as flat rows with null (never zero) for what was not sent. The upstream is tests/helpers/parity-fixtures.mjs.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as CG from '../solana/coingecko.mjs';
import { fakeFetch, KEY, MINTS, NOW, USDC, UNIVERSE, poolAddr, rawOf } from './helpers/parity-fixtures.mjs';

const env = { COINGECKO_API_KEY: KEY }; let clock = NOW * 1000; const sleeps = [];
function setup({ fetch, e = env } = {}) { CG.cgReset(); clock = NOW * 1000; sleeps.length = 0; CG._deps.env = () => e; CG._deps.now = () => clock; CG._deps.sleep = async ms => { sleeps.push(ms); clock += ms; }; CG._deps.fetch = fetch || fakeFetch(); }
const reply = (status, body, headers = {}) => ({ ok: status >= 200 && status < 300, status, statusText: String(status), headers: { get: k => headers[String(k).toLowerCase()] ?? null }, text: async () => (typeof body === 'string' ? body : JSON.stringify(body)) });

test('the configuration: plan, host, header and budget', () => {
  assert.deepEqual(CG.cgConfig({}), { key: '', plan: 'pro', base: 'https://pro-api.coingecko.com/api/v3', header: 'x-cg-pro-api-key', rpm: 240, configured: false, multiMax: 50 });
  const demo = CG.cgConfig({ COINGECKO_API_KEY: ' k ', COINGECKO_API_PLAN: 'Demo' }); assert.deepEqual([demo.key, demo.plan, demo.base, demo.header, demo.rpm, demo.multiMax, demo.configured], ['k', 'demo', 'https://api.coingecko.com/api/v3', 'x-cg-demo-api-key', 25, 30, true]);
  assert.equal(CG.cgConfig({ COINGECKO_API_KEY: 'k', COINGECKO_API_BASE: 'http://127.0.0.1:9/api/v3/', COINGECKO_RPM: '90' }).base, 'http://127.0.0.1:9/api/v3'); assert.equal(CG.cgConfig({ COINGECKO_RPM: '90' }).rpm, 90); assert.equal(CG.cgConfig({ COINGECKO_RPM: 'lots' }).rpm, 240);
});

test('the key travels in its header and nowhere else, and one URL is asked once', async () => {
  const calls = []; setup({ fetch: fakeFetch({ calls }) });
  const a = await CG.cgGet('/ping', {}, { ttlMs: 10_000 }); assert.equal(a.body.gecko_says, '(V3) To the Moon!'); assert.equal(a.cached, false);
  assert.equal(calls.length, 1); assert.equal(calls[0].headers['x-cg-pro-api-key'], KEY); assert.ok(!calls[0].query.includes(KEY), 'never in the query string');
  const b = await CG.cgGet('/ping', {}, { ttlMs: 10_000 }); assert.equal(b.cached, true); assert.equal(calls.length, 1, 'fresh: served from memory');
  clock += 10_001; await CG.cgGet('/ping', {}, { ttlMs: 10_000 }); assert.equal(calls.length, 2, 'past its freshness: asked again');
  // five callers at once, one request
  setup({ fetch: fakeFetch({ calls: (calls.length = 0, calls) }) }); const all = await Promise.all(Array.from({ length: 5 }, () => CG.cgGet('/key', {}, { ttlMs: 1000 }))); assert.equal(calls.length, 1); assert.ok(all.every(r => r.body.plan === 'Analyst'));
  // parameters are sorted into the cache key: the same question in another order is the same question
  await CG.cgGet('/rwas/markets', { per_page: 250, asset_type: 'stock' }); await CG.cgGet('/rwas/markets', { asset_type: 'stock', per_page: 250 }); assert.equal(calls.filter(c => c.path === '/rwas/markets').length, 1);
  const u = CG.cgUsage(); assert.equal(u.calls, 2); assert.equal(u.ok, 2); assert.deepEqual(u.byFamily, { key: 1, rwa: 1 }); assert.ok(u.cacheHits >= 1);
});

test('without a key nothing is asked', async () => {
  let asked = 0; setup({ e: {}, fetch: async () => { asked++; return reply(200, {}); } });
  await assert.rejects(CG.cgGet('/ping'), e => e instanceof CG.CgError && e.code === 'NO_KEY' && e.status === 503); assert.equal(asked, 0); assert.equal(CG.cgConfigured(), false);
});

test('429 and 5xx are retried with a pause, Retry-After is honoured, a 4xx is not retried', async () => {
  let n = 0; setup({ fetch: async () => (++n < 3 ? reply(429, { status: { error_code: 429, error_message: 'You\'ve exceeded the Rate Limit.' } }, { 'retry-after': '2' }) : reply(200, { ok: 1 })) });
  const r = await CG.cgGet('/x', {}, { ttlMs: 0 }); assert.equal(r.body.ok, 1); assert.equal(n, 3); assert.deepEqual(sleeps, [2000, 2000]); assert.equal(CG.cgUsage().retried, 2);
  n = 0; setup({ fetch: async () => { n++; return reply(503, 'upstream sad'); } }); await assert.rejects(CG.cgGet('/y', {}, { ttlMs: 0 }), /Coingecko answered 503: upstream sad/); assert.equal(n, 3, 'two retries, then the error');
  n = 0; setup({ fetch: async () => { n++; return reply(401, { status: { error_code: 10005, error_message: 'This request is limited to PRO API subscribers.' } }); } });
  await assert.rejects(CG.cgGet('/z', {}, { ttlMs: 0 }), e => e.status === 401 && e.code === '10005' && /limited to PRO API subscribers\. \(code 10005\)/.test(e.message)); assert.equal(n, 1, 'a plan limit is not retried');
  n = 0; setup({ fetch: async () => { n++; const e = new Error('fetch failed'); e.cause = { code: 'ECONNRESET' }; throw e; } }); await assert.rejects(CG.cgGet('/n', {}, { ttlMs: 0 }), /did not answer \(ECONNRESET\)/); assert.equal(n, 3);
  setup({ fetch: async () => reply(200, '<html>maintenance</html>') }); await assert.rejects(CG.cgGet('/h', {}, { ttlMs: 0 }), e => e.code === 'NOT_JSON');
});

test('no error ever carries the key', async () => {
  setup({ fetch: async url => reply(400, { error: `bad request for ${url}?x_cg_pro_api_key=${KEY} with header ${KEY}` }) });
  await assert.rejects(CG.cgGet('/leak', {}, { ttlMs: 0 }), e => !e.message.includes(KEY) && e.message.includes('[key]'));
  assert.ok(!CG.cgUsage().lastError.includes(KEY)); assert.ok(!JSON.stringify(CG.cgUsage()).includes(KEY));
  assert.equal(CG.scrub(`a ${KEY} b`, KEY), 'a [key] b'); assert.equal(CG.scrub('x_cg_demo_api_key=abc123&y=1', ''), 'x_cg_demo_api_key=[key]&y=1'); assert.equal(CG.scrub('CG-abcdefghijklmnop1234 leaked', ''), '[key] leaked');
  assert.equal(CG.upstreamReason({ status: { error_code: 429, error_message: 'slow down' } }), 'slow down (code 429)'); assert.equal(CG.upstreamReason({ error: 'coin not found' }), 'coin not found'); assert.equal(CG.upstreamReason({ errors: [{ title: 'Not Found' }] }), 'Not Found'); assert.equal(CG.upstreamReason(null), '');
});

test('a failure serves the last good answer inside its stale window, and says so', async () => {
  let down = false; const good = fakeFetch(); setup({ fetch: async (u, i) => (down ? reply(500, 'boom') : good(u, i)) });
  const first = await CG.cgGet('/key', {}, { ttlMs: 1000, staleMs: 60_000 }); assert.equal(first.stale, false);
  down = true; clock += 5000; const second = await CG.cgGet('/key', {}, { ttlMs: 1000, staleMs: 60_000 }); assert.equal(second.stale, true); assert.equal(second.body.plan, 'Analyst'); assert.equal(second.at, first.at, 'the age is the age of the good answer'); assert.equal(CG.cgUsage().staleServed, 1);
  clock += 120_000; await assert.rejects(CG.cgGet('/key', {}, { ttlMs: 1000, staleMs: 60_000 }), /answered 500/, 'past the stale window there is no answer');
  await assert.rejects(CG.cgGet('/never-seen', {}, { ttlMs: 1000, staleMs: 60_000 }), /answered 500/);
});

test('the minute budget: a burst waits its turn, and a wait that is too long is refused', async () => {
  let n = 0; setup({ e: { COINGECKO_API_KEY: KEY, COINGECKO_RPM: '60' }, fetch: async () => { n++; return reply(200, { n }); } });
  for (let i = 0; i < 20; i++) await CG.cgGet(`/b${i}`, {}, { ttlMs: 0 }); assert.equal(sleeps.length, 0, 'the first twenty pass at once');
  await CG.cgGet('/b20', {}, { ttlMs: 0 }); assert.deepEqual(sleeps, [1000], 'the twenty-first waits a second at 60 a minute'); assert.equal(CG.cgUsage().throttled, 1);
  await assert.rejects(CG.cgGet('/b21', {}, { ttlMs: 0, maxWaitMs: 200 }), e => e.code === 'LOCAL_BUDGET' && /60 requests a minute are spent/.test(e.message)); assert.equal(n, 21, 'the refused one never left');
});

test('a pool is read from the token\'s side, whichever side of the pair the token is', async () => {
  setup(); const r = await CG.tokensMulti([MINTS.NVDAx, MINTS.TSLAx, 'UnknownMint1111111111111111111111111111111111']);
  assert.equal(r.tokens.size, 2, 'a mint Coingecko does not know is simply absent'); const n = r.tokens.get(MINTS.NVDAx); const nv = UNIVERSE[0];
  assert.equal(n.priceUsd, rawOf(nv)); assert.equal(n.symbol, 'NVDAx'); assert.equal(n.decimals, 8); assert.equal(n.image, '', '"missing.png" is not an image'); assert.equal(n.reserveUsd, 3_110_000); assert.equal(n.volume24hUsd, nv.vol); assert.equal(n.marketCapUsd, null, 'not sent is null, not zero'); assert.equal(n.lastTradeAt, NOW - 20);
  // tokens/multi hands over ONE pool per token, the most liquid: what it holds, when it last traded, and no fee (the reference page's own list)
  assert.equal(n.pools.length, 1, 'one pool per token, not the list'); const p = n.pools[0]; assert.deepEqual([p.address, p.dex, p.side, p.mint, p.otherMint], [poolAddr(nv, 0), 'raydium-clmm', 'base', MINTS.NVDAx, USDC]);
  assert.deepEqual([p.priceUsd, p.tokenLiquidityUsd, p.otherLiquidityUsd, p.reserveUsd, p.feePct, p.lastTradeAt], [rawOf(nv), 1_100_000, 900_000, 2_000_000, null, NOW - 20]); assert.ok(Math.abs(p.tokenBalance - 1_100_000 / rawOf(nv)) < 1e-6);
  assert.equal(p.volumeUsd.h24, nv.vol / 2); assert.deepEqual(p.tx.h1, { buys: 100, sells: 80, buyers: 50, sellers: 44 }); assert.deepEqual([p.tradedWithinS, p.idle24h], [300, false]);
  // TSLAx's second pool lists USDC as the base and TSLAx as the quote: the token's price and depth still come out on the token's side (read by address, with the token named)
  const q = (await CG.poolsMulti([poolAddr(UNIVERSE[1], 1)], MINTS.TSLAx)).pools[0]; assert.equal(q.side, 'quote'); assert.equal(q.mint, MINTS.TSLAx); assert.equal(q.otherMint, USDC); assert.ok(Math.abs(q.priceUsd - 400 * 1.0035 * 1.001) < 1e-9); assert.equal(q.tokenLiquidityUsd, 300_000); assert.equal(q.otherLiquidityUsd, 300_000); assert.equal(q.otherPriceUsd, 1.0001);
  // the same pool read without naming the token is laid out from its base: USDC. The census therefore always names the token
  const blind = (await CG.poolsMulti([poolAddr(UNIVERSE[1], 1)], '')).pools[0]; assert.equal(blind.mint, USDC); assert.equal(blind.otherMint, MINTS.TSLAx);
  assert.equal(CG.addressOfId('solana_abc_def'), 'abc_def'); assert.equal(CG.num(''), null); assert.equal(CG.num('1.5'), 1.5); assert.equal(CG.num('x'), null); assert.equal(CG.num(0), 0);
});

test('fifty mints a request on a paid plan, thirty on Demo', async () => {
  const calls = []; setup({ fetch: fakeFetch({ calls }) }); const many = Array.from({ length: 120 }, (_, i) => `Mint${i}x`.padEnd(44, 'A')); await CG.tokensMulti([...many, MINTS.NVDAx]).catch(() => null);
  assert.equal(calls.filter(c => c.path.includes('/tokens/multi/')).length, 3); assert.ok(calls.every(c => decodeURIComponent(c.path).split('/').pop().split(',').length <= 50));
  calls.length = 0; setup({ e: { COINGECKO_API_KEY: KEY, COINGECKO_API_PLAN: 'demo' }, fetch: fakeFetch({ calls }) }); await CG.tokensMulti([...many, MINTS.NVDAx]);
  assert.equal(calls.length, 5); assert.ok(calls.every(c => c.headers['x-cg-demo-api-key'] === KEY && decodeURIComponent(c.path).split('/').pop().split(',').length <= 30));
});

test('pools by address: fifty a request in a fixed order, whichever token they belong to, and a failed chunk is a line, not a throw', async () => {
  const calls = []; setup({ fetch: fakeFetch({ calls }) }); const nv = UNIVERSE[0], ts = UNIVERSE[1];
  const r = await CG.poolsByAddress([poolAddr(ts, 1), poolAddr(nv, 2), poolAddr(nv, 0), poolAddr(nv, 0), 'PoolNobodyKnows1111111111111111111111111111']);
  assert.equal(calls.length, 1); assert.equal(r.requests, 1); assert.deepEqual([...r.pools.keys()].sort(), [poolAddr(nv, 0), poolAddr(nv, 2), poolAddr(ts, 1)].sort(), 'an address Coingecko does not know is simply absent');
  assert.equal(decodeURIComponent(calls[0].path).split('/').pop(), [poolAddr(ts, 1), poolAddr(nv, 2), poolAddr(nv, 0), 'PoolNobodyKnows1111111111111111111111111111'].sort().join(','), 'sorted and deduplicated: the same set is the same request');
  assert.ok(calls[0].query.includes('include_composition=true') && calls[0].query.includes('include=dex')); assert.equal(r.dexNames.get('orca'), 'Orca'); assert.deepEqual(r.errors, []);
  // the caller names the token each pool is read for
  const a = CG.poolRow(r.pools.get(poolAddr(ts, 1)), MINTS.TSLAx); assert.deepEqual([a.side, a.mint, a.tokenLiquidityUsd, a.feePct], ['quote', MINTS.TSLAx, 300_000, 0.05]);
  // 120 addresses are three requests, and the same list in another order costs nothing more
  calls.length = 0; const many = Array.from({ length: 120 }, (_, i) => `Pool${String(i).padStart(3, '0')}`.padEnd(44, '1')); const big = await CG.poolsByAddress(many); assert.equal(calls.length, 3); assert.equal(big.requests, 3); assert.ok(calls.every(c => decodeURIComponent(c.path).split('/').pop().split(',').length <= 50));
  await CG.poolsByAddress([...many].reverse()); assert.equal(calls.length, 3, 'served from memory');
  // one chunk fails: its pools are absent, the rest is there, and the reason is words without the key
  setup({ fetch: fakeFetch({ fail: p => (p.includes('/pools/multi/Pool000') ? { status: 500, body: { error: `boom ${KEY}` } } : null) }) });
  const part = await CG.poolsByAddress([...many, poolAddr(nv, 0)]); assert.equal(part.pools.size, 1); assert.equal(part.errors.length, 1); assert.match(part.errors[0], /answered 500/); assert.ok(!part.errors[0].includes(KEY));
  assert.deepEqual((await CG.poolsByAddress([])).requests, 0);
});

test('how recently a pool traded, from its trade counts', () => {
  const w = n => ({ buys: n, sells: 0, buyers: n, sellers: 0 });
  assert.deepEqual(CG.recencyOf({ m5: w(0), m15: w(0), m30: w(2), h1: w(2), h6: w(9), h24: w(40) }), { tradedWithinS: 1800, idle24h: false });
  assert.deepEqual(CG.recencyOf({ m5: w(0), m15: w(0), m30: w(0), h1: w(0), h6: w(0), h24: w(0) }), { tradedWithinS: null, idle24h: true });
  assert.deepEqual(CG.recencyOf({ m5: null, h24: { buys: null, sells: null } }), { tradedWithinS: null, idle24h: false }, 'counts that were not sent say nothing: such a pool is not called dead');
  assert.deepEqual(CG.recencyOf(undefined), { tradedWithinS: null, idle24h: false });
});

test('a wallet: an amount Coingecko could not resolve is read from its raw units, and a long wallet is read page by page', async () => {
  const W = '7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU'; const calls = []; const hold = (i, over = {}) => ({ network: 'solana', address: `Mint${i}`.padEnd(44, 'A'), name: `T${i}`, symbol: `T${i}`, decimals: 6, token_type: 'spl', coingecko_coin_id: null, balance_raw: String(1_000_000 * (i + 1)), balance: String(i + 1), price_usd: '2', value_usd: String(2 * (i + 1)), ...over });
  const body = list => ({ data: { id: W, type: 'wallet_balance', attributes: { wallet_address: W, total_value_usd: '123.45', total_holdings: list.length, networks: [], balances: list } } }); const json = b => ({ ok: true, status: 200, statusText: 'OK', headers: { get: () => null }, text: async () => JSON.stringify(b) });
  // the token could not be resolved: `balance` is null, `balance_raw` is there (their reference page says to fall back to it); no price is null, not zero
  setup({ fetch: async url => { calls.push(String(url)); return json(body([hold(0), hold(1, { balance: null, balance_raw: '2500000', price_usd: null, value_usd: null }), hold(2, { balance: null, balance_raw: '7', decimals: null })])); } });
  const w = await CG.walletBalances(W); assert.equal(calls.length, 1, 'a short page is the last page'); const q0 = new URL(calls[0]).searchParams; assert.deepEqual([q0.get('networks'), q0.get('per_page'), q0.get('page')], ['solana', '100', null]);
  assert.deepEqual(w.holdings.map(h => [h.balance, h.balanceRaw, h.priceUsd, h.valueUsd]), [[1, '1000000', 2, 2], [2.5, '2500000', null, null], [null, '7', 2, 6]], 'without decimals the raw units stay raw: no amount is guessed'); assert.equal(w.totalUsd, 123.45);
  // a hundred holdings on a page means there may be more: up to three pages
  calls.length = 0; setup({ fetch: async url => { calls.push(String(url)); const page = Number(new URL(url).searchParams.get('page') || 1); return json(body(Array.from({ length: page < 3 ? 100 : 40 }, (_, i) => hold((page - 1) * 100 + i)))); } });
  const long = await CG.walletBalances(W); assert.equal(calls.length, 3); assert.equal(long.holdings.length, 240); assert.deepEqual(calls.map(u => new URL(u).searchParams.get('page')), [null, '2', '3']);
  calls.length = 0; setup({ fetch: async url => { calls.push(String(url)); return json(body(Array.from({ length: 100 }, (_, i) => hold(i)))); } }); assert.equal((await CG.walletBalances(W)).holdings.length, 300, 'and no further: three pages is the bound'); assert.equal(calls.length, 3);
  assert.equal(typeof CG.walletTrades, 'undefined', 'the desk reads no endpoint it does not use');
});

test('the other endpoints come out flat: pools, candles, trades, the token, the wallet, the real-world assets, the account', async () => {
  setup(); const nv = UNIVERSE[0];
  // a token's page of pools: the list, prices, reserves and trade counts. No composition, no fee, no time of the last trade
  const pools = await CG.tokenPools(MINTS.NVDAx); assert.equal(pools.pools.length, 3); assert.equal(pools.pools[0].dexName, 'Raydium (CLMM)'); assert.equal(pools.pools[0].priceUsd, rawOf(nv)); assert.equal(pools.pools[0].reserveUsd, 2_000_000);
  assert.deepEqual([pools.pools[0].tokenLiquidityUsd, pools.pools[0].feePct, pools.pools[0].lastTradeAt], [null, null, null], 'the page of pools carries none of the three');
  // so how recently a pool traded is read from its counts: NVDAx's pools last traded 20 s, 200 s and 15 min ago
  assert.deepEqual(pools.pools.map(x => x.tradedWithinS), [300, 300, 900]); assert.ok(pools.pools.every(x => x.idle24h === false));
  const quiet = await CG.tokenPools(MINTS.QUIETx); assert.deepEqual([quiet.pools[0].tradedWithinS, quiet.pools[0].idle24h], [null, true], 'three days without a trade: every window is empty');
  // pools by address: what each holds and its fee, and no time of the last trade
  const comp = await CG.poolsMulti([poolAddr(nv, 0), poolAddr(nv, 1)], MINTS.NVDAx); assert.equal(comp.pools.length, 2); assert.equal(comp.pools[1].otherLiquidityUsd, 400_000); assert.equal(comp.pools[1].feePct, 0.05); assert.equal(comp.pools[1].lastTradeAt, null); assert.equal(comp.pools[1].name, 'NVDAx / USDC');
  const c = await CG.poolOhlcv(poolAddr(nv, 0), { mint: MINTS.NVDAx, limit: 24 }); assert.equal(c.candles.length, 24); assert.ok(c.candles[0].t < c.candles[23].t, 'oldest first'); assert.equal(c.candles[23].c, rawOf(nv)); assert.deepEqual(Object.keys(c.candles[0]), ['t', 'o', 'h', 'l', 'c', 'v']);
  const tr = await CG.poolTrades(poolAddr(nv, 0), MINTS.NVDAx); assert.equal(tr.trades.length, 6); assert.deepEqual([tr.trades[0].side, tr.trades[0].usd, tr.trades[0].priceUsd, tr.trades[0].at], ['buy', 500, rawOf(nv), NOW - 20]); assert.equal(tr.trades[1].side, 'sell'); assert.ok(Math.abs(tr.trades[1].tokens - 750 / rawOf(nv)) < 1e-9);
  const info = await CG.tokenInfo(MINTS.NVDAx); assert.deepEqual([info.gtScore, info.gtVerified, info.holders, info.distribution.top_10, info.honeypot], [86.5, true, 234_472, '59.15', false]); assert.ok(info.mintAuthority);
  const w = await CG.walletBalances('7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU'); assert.equal(w.holdings.length, 3); assert.deepEqual([w.holdings[0].symbol, w.holdings[0].balance, w.holdings[0].balanceRaw], ['NVDAx', 10, '1000000000']);
  const mk = await CG.rwaMarkets({ assetType: 'stock' }); assert.ok(mk.rows.some(x => x.id === 'nvda' && x.symbol === 'NVDA' && x.assetType === 'stock')); assert.ok(mk.rows.every(x => x.updatedAt === NOW - 60));
  const d = await CG.rwaDetail('tsla'); assert.equal(d.tokens.length, 3); assert.equal(d.tokens[0].solana, MINTS.TSLAx); assert.equal(d.tokens[2].solana, '', 'a token that is not on Solana'); assert.deepEqual(d.perps, { openInterestUsd: 12_000_000, volume24hUsd: 88_000_000 });
  const tk = await CG.rwaTickers('nvda'); assert.deepEqual([tk.tickers[0].venue, tk.tickers[0].depthUpUsd, tk.tickers[0].spreadPct, tk.tickers[0].stale], ['Kraken', 180_000, 0.06, false]);
  const k = await CG.keyUsage(); assert.deepEqual([k.plan, k.rateLimitPerMinute, k.remainingThisMonth], ['Analyst', 500, 498_766]); assert.ok(!JSON.stringify(k).includes(KEY));
  assert.equal((await CG.ping()).ok, true);
  assert.equal(CG.tradeRow({ attributes: { from_token_address: 'A', to_token_address: 'B', from_token_amount: '2', to_token_amount: '8', price_from_in_usd: '4', price_to_in_usd: '1', volume_in_usd: '8', block_timestamp: '2026-12-01T20:00:00Z', kind: 'buy' } }, 'B').tokens, 8);
  assert.equal(CG.tradeRow({}, 'B'), null);
});
