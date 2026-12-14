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
  // what a holding carries beside its amount: the coin it is on coingecko.com, its day, the dollars in its pools; and the wallet's own count and whether all of it is here
  setup({ fetch: async () => json({ data: { id: W, type: 'wallet_balance', attributes: { wallet_address: W, total_value_usd: '10', total_holdings: 2, networks: [{ network: 'eth', last_updated_at: '2026-12-01T00:00:00Z' }, { network: 'solana', value_usd: '10', holdings: 2, last_updated_at: '2026-12-01T19:59:20Z' }], balances: [hold(0, { coingecko_coin_id: 'usd-coin', h24_price_change_percentage: '-1.25', total_reserve_in_usd: '900000.5' }), hold(1, { token_type: 'native' })] } } }) });
  const full = await CG.walletBalances(W, { tokenType: 'non_native', valueUsdMin: 1, reserveUsdMin: 5000 }); assert.deepEqual([full.holdings[0].coinId, full.holdings[0].change24hPct, full.holdings[0].reserveUsd, full.holdings[1].coinId, full.holdings[1].change24hPct, full.holdings[1].reserveUsd, full.holdings[1].type], ['usd-coin', -1.25, 900_000.5, '', null, null, 'native']);
  assert.deepEqual([full.totalHoldings, full.complete, full.updatedAt, full.stale], [2, true, NOW - 40, false], 'the time is the one of the network that was asked for');
  await assert.rejects(CG.walletBalances('not an address'), e => e.code === 'BAD_ADDRESS' && e.status === 400, 'an address is checked before it is put in a path');
  // base58 of the right length is not yet an address: it has to be the 32 bytes of a key, or it is refused before it costs a request
  const asked = []; setup({ fetch: async url => { asked.push(String(url)); return json(body([])); } });
  for (const no of [`x${'a'.repeat(40)}`, 'z'.repeat(44), 'z'.repeat(32), 'JEKNVnkbo3jma5nREBBJCDoXFVeKkD56V3xKrvRmWxFH', `0x${'ab'.repeat(20)}`, '', null]) await assert.rejects(CG.walletBalances(no), e => e.code === 'BAD_ADDRESS', String(no));
  assert.equal(asked.length, 0, 'an Ethereum address that happens to be base58 is not sent to Coingecko as a Solana wallet');
  for (const yes of [W, '11111111111111111111111111111111', 'So11111111111111111111111111111111111111112', 'JEKNVnkbo3jma5nREBBJCDoXFVeKkD56V3xKrvRmWxFG']) { CG.cgReset(); await CG.walletBalances(yes); } assert.equal(asked.length, 4);
  assert.deepEqual([CG.base58Bytes(W), CG.base58Bytes('11111111111111111111111111111111'), CG.base58Bytes('JEKNVnkbo3jma5nREBBJCDoXFVeKkD56V3xKrvRmWxFG'), CG.base58Bytes('JEKNVnkbo3jma5nREBBJCDoXFVeKkD56V3xKrvRmWxFH'), CG.base58Bytes(`x${'a'.repeat(40)}`), CG.base58Bytes('0x12'), CG.base58Bytes(''), CG.base58Bytes('2')], [32, 32, 32, 33, 31, -1, 0, 1], 'the largest 32-byte key and the one after it');
});

test('a wallet\'s other three reads: what it made, its swaps and its transfers, flat, newest first, by the reference pages\' rules', async () => {
  const W = '7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU'; const calls = []; setup({ fetch: fakeFetch({ calls }) }); const paths = () => calls.map(c => c.path.replace(W, 'W'));
  // PnL: the totals and each token, a number that was not sent is null
  const pnl = await CG.walletPnl(W); assert.deepEqual([pnl.tokens, pnl.complete, pnl.stats.map(x => x.symbol).join()], [4, true, 'DOGT,NVDAx,SPYx,TSLAx']); assert.equal(pnl.realizedUsd, 1200 + 17.6 - 45);
  const nv = pnl.stats.find(x => x.symbol === 'NVDAx'); assert.deepEqual([nv.mint, nv.avgBuyUsd, nv.avgSellUsd, nv.buys, nv.sells, nv.boughtTokens, nv.soldTokens, nv.boughtUsd, nv.soldUsd, nv.realizedUsd], [MINTS.NVDAx, 150.2, 159, 3, 1, 12, 2, 1802.4, 318, 17.6]);
  assert.equal(pnl.stats.find(x => x.symbol === 'TSLAx').unrealizedUsd, null, 'Coingecko\'s null stays null'); const q0 = new URLSearchParams(calls[0].query); assert.deepEqual([q0.get('networks'), q0.get('sort'), q0.get('per_page'), q0.get('page')], ['solana', 'realized_pnl_usd_desc', '300', null]);
  await CG.walletPnl(W, { sort: 'bought', perPage: 2, pages: 2 }); assert.deepEqual(calls.slice(-2).map(c => new URLSearchParams(c.query).get('page')), [null, '2']); assert.equal(new URLSearchParams(calls.at(-1).query).get('sort'), 'total_buy_usd_desc');
  // swaps: as the wallet made them (what it gave, what it got), the last 7 days when no window is sent, the flagged ones left out
  const tr = await CG.walletTrades(W); assert.deepEqual(tr.trades.map(t => [t.kind, NOW - t.at]), [['buy', 90], ['buy', 3600], ['sell', 93_600], ['buy', 259_200]], 'newest first; the one of eight days ago and the anomalous one are not here'); assert.deepEqual([tr.complete, tr.pages, tr.from, tr.to], [true, 1, null, null]);
  const t0 = tr.trades[0]; assert.deepEqual([t0.gaveMint, t0.gotMint, t0.gotAmount, t0.gotPriceUsd, t0.wallet, t0.dex, t0.anomalous], [USDC, MINTS.NVDAx, 4, rawOf(UNIVERSE[0]) * 1.003, W, 'raydium-clmm', false]); assert.ok(Math.abs(t0.usd - 4 * rawOf(UNIVERSE[0]) * 1.003) < 1e-9); assert.equal(t0.tx.length, 64);
  assert.equal((await CG.walletTrades(W, { includeAnomalous: true })).trades.length, 5); assert.deepEqual((await CG.walletTrades(W, { token: MINTS.TSLAx })).trades.map(t => t.gaveMint), [MINTS.TSLAx]);
  // a window: both ends are sent, whole minutes, never ahead of the clock and never over thirty days
  const wide = await CG.walletTrades(W, { from: NOW - 9 * 86_400 }); assert.equal(wide.trades.length, 5, 'the one of eight days ago is inside it'); const qw = new URLSearchParams(calls.at(-1).query); assert.deepEqual([qw.get('from'), qw.get('to')], [CG.isoMinute(NOW - 9 * 86_400), CG.isoMinute(NOW)]);
  assert.deepEqual(CG.walletWindow(NOW - 90 * 86_400, 0, NOW).to - CG.walletWindow(NOW - 90 * 86_400, 0, NOW).from, 30 * 86_400); assert.deepEqual(CG.walletWindow(0, 0, NOW), { params: {}, from: null, to: null }); assert.deepEqual(CG.walletWindow(NOW + 600, 0, NOW).params, {}, 'a window that starts ahead of the clock asks for none');
  // by cursor: two a page, and the pages add up to the list
  calls.length = 0; const paged = await CG.walletTrades(W, { perPage: 2, pages: 5, ttlMs: 0 }); assert.equal(paged.trades.length, 4); assert.deepEqual([paged.complete, paged.pages], [true, 2]); assert.deepEqual(calls.map(c => new URLSearchParams(c.query).get('cursor')), [null, 'fx_2_end']);
  const cutShort = await CG.walletTrades(W, { perPage: 2, pages: 1, ttlMs: 0 }); assert.deepEqual([cutShort.trades.length, cutShort.complete], [2, false], 'one page of a longer list says it is not all of it');
  // transfers: what came in and what went out, with the wallet on the other end
  const tf = await CG.walletTransfers(W); assert.deepEqual(tf.transfers.map(x => [x.direction, x.symbol, x.amount, NOW - x.at]), [['in', 'USDC', 2500, 7200], ['out', 'NVDAx', 2, 172_800]]); assert.deepEqual([tf.transfers[0].to, tf.transfers[1].from, tf.transfers[0].amountRaw, tf.complete], [W, W, '2500000000', true]);
  assert.deepEqual((await CG.walletTransfers(W, { direction: 'out' })).transfers.map(x => x.symbol), ['NVDAx']); assert.equal((await CG.walletTransfers(W, { token: USDC })).transfers.length, 1);
  assert.ok(paths().every(x => /^\/onchain\/(wallets\/W\/(pnl|balances)|networks\/solana\/wallets\/W\/(trades|transfers))$/.test(x)), paths().join(' ')); assert.equal(CG.cgUsage().byFamily['onchain wallets'], CG.cgUsage().calls, 'all four are counted as wallet reads');
  for (const f of [CG.walletPnl, CG.walletTrades, CG.walletTransfers]) await assert.rejects(f('0xnotbase58'), e => e.code === 'BAD_ADDRESS'); await assert.rejects(CG.walletTrades(W, { token: 'nope' }), e => e.code === 'BAD_ADDRESS');
});

test('the wallets read fresh in a minute are counted for the whole server, and an address never reaches the status page', async () => {
  setup({ e: { ...env, COINGECKO_WALLET_READS: '3' } }); assert.equal(CG.walletReadsPerMin({}), 30); assert.equal(CG.walletReadsPerMin({ COINGECKO_WALLET_READS: '0' }), 30); assert.equal(CG.walletReadsPerMin({ COINGECKO_WALLET_READS: '9999' }), 600);
  assert.deepEqual([CG.walletGate(), CG.walletGate(), CG.walletGate()].map(g => g.used), [1, 2, 3]); assert.throws(() => CG.walletGate(), e => e.code === 'WALLET_BUSY' && e.status === 429 && /reads 3 wallets a minute.*try again in 60 s/.test(e.message)); assert.throws(() => CG.walletGate({ peek: true }), /spent/);
  clock += 59_000; assert.throws(() => CG.walletGate(), /try again in 1 s/); clock += 1000; assert.equal(CG.walletGate().used, 1, 'a minute on, the count starts again');
  // and in a day: what keeps addresses typed over and over from spending the key's month. The day is UTC's, and the count starts again with it
  assert.deepEqual([CG.walletReadsPerDay({}), CG.walletReadsPerDay({ COINGECKO_WALLET_DAILY: '0' }), CG.walletReadsPerDay({ COINGECKO_WALLET_DAILY: '250' }), CG.walletReadsPerDay({ COINGECKO_WALLET_DAILY: '9999999' })], [1000, 1000, 250, 100_000]);
  setup({ e: { ...env, COINGECKO_WALLET_READS: '600', COINGECKO_WALLET_DAILY: '5' } }); clock = Date.UTC(2026, 11, 14, 23, 50, 0); assert.equal(CG.walletReadsToday(), 0); const seen = []; for (let i = 0; i < 5; i++) { seen.push(CG.walletGate().dayUsed); clock += 61_000; }
  assert.deepEqual(seen, [1, 2, 3, 4, 5]); assert.equal(CG.walletReadsToday(), 5); assert.throws(() => CG.walletGate({ peek: true }), /today's are spent/);
  assert.throws(() => CG.walletGate(), e => e.code === 'WALLET_BUSY' && e.status === 429 && e.retryable === false && /reads 5 wallets a day and today's are spent: try again after midnight UTC/.test(e.message)); assert.equal(CG.walletReadsToday(), 5, 'a refusal is not counted');
  clock = Date.UTC(2026, 11, 15, 0, 0, 1); assert.equal(CG.walletReadsToday(), 0); assert.deepEqual([CG.walletGate().dayUsed, CG.walletGate().dayLimit], [1, 5], 'a new day by UTC');
  const W = '7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU'; setup({ fetch: async () => reply(403, { status: { error_code: 10005, error_message: 'not on this plan' } }) }); await assert.rejects(CG.walletPnl(W), e => e.status === 403);
  const u = CG.cgUsage(); assert.match(u.lastError, /^\/onchain\/wallets\/\(address\)\/pnl: Coingecko answered 403/); assert.ok(!JSON.stringify(u).includes(W), 'which wallet was looked up stays out of what the status route publishes');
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
  const w = await CG.walletBalances('7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU'); assert.deepEqual(w.holdings.map(h => h.symbol), ['USDC', 'SPYx', 'NVDAx', 'SOL'], 'the most valuable first, as Coingecko sends them'); const wn = w.holdings[2]; assert.deepEqual([wn.balance, wn.balanceRaw, wn.reserveUsd, wn.change24hPct], [10, '1000000000', 1_450_000, 1.2]); assert.deepEqual([w.totalHoldings, w.complete, w.holdings[3].type], [4, true, 'native']);
  const mk = await CG.rwaMarkets({ assetType: 'stock' }); assert.ok(mk.rows.some(x => x.id === 'nvda' && x.symbol === 'NVDA' && x.assetType === 'stock')); assert.ok(mk.rows.every(x => x.updatedAt === NOW - 60));
  const d = await CG.rwaDetail('tsla'); assert.equal(d.tokens.length, 3); assert.equal(d.tokens[0].solana, MINTS.TSLAx); assert.equal(d.tokens[2].solana, '', 'a token that is not on Solana'); assert.deepEqual(d.perps, { openInterestUsd: 12_000_000, volume24hUsd: 88_000_000 });
  const tk = await CG.rwaTickers('nvda'); assert.deepEqual([tk.tickers[0].venue, tk.tickers[0].depthUpUsd, tk.tickers[0].spreadPct, tk.tickers[0].stale], ['Kraken', 180_000, 0.06, false]);
  const k = await CG.keyUsage(); assert.deepEqual([k.plan, k.rateLimitPerMinute, k.remainingThisMonth], ['Analyst', 500, 498_766]); assert.ok(!JSON.stringify(k).includes(KEY));
  assert.equal((await CG.ping()).ok, true);
  assert.equal(CG.tradeRow({ attributes: { from_token_address: 'A', to_token_address: 'B', from_token_amount: '2', to_token_amount: '8', price_from_in_usd: '4', price_to_in_usd: '1', volume_in_usd: '8', block_timestamp: '2026-12-01T20:00:00Z', kind: 'buy' } }, 'B').tokens, 8);
  assert.equal(CG.tradeRow({}, 'B'), null);
});

test('the megafilter: a screen becomes the query Coingecko documents, and what the endpoint would refuse is said before a request is spent', async () => {
  const p = f => CG.megafilterParams(f);
  assert.deepEqual(p(), { params: { vs_currency: 'usd' }, errors: [] });
  assert.deepEqual(p({ platform: 'solana', category: 'Tokenized-Stock', exchange: 'binance', marketCapMin: 1e6, marketCapMax: 25e6, volumeMin: 5e5, priceMax: 1, fdvMin: 0, floatMin: 0.1, floatMax: 0.3, order: 'volume_desc', page: 3, changes: ['7d', '1h'], sparkline: true }),
    { params: { vs_currency: 'usd', category: 'tokenized-stock', exchange_id: 'binance', asset_platform_id: 'solana', market_cap_usd_min: 1e6, market_cap_usd_max: 25e6, volume_usd_min: 5e5, price_usd_max: 1, fdv_usd_min: 0, market_cap_fdv_ratio_min: 0.1, market_cap_fdv_ratio_max: 0.3, order: 'volume_desc', page: 3, price_change_percentage: '1h,7d', sparkline: 'true' }, errors: [] });
  // a change bound travels with its window, and the window it filters by and the one it orders by come back in the answer: the filter alone sends no figure
  assert.deepEqual(p({ changeMax: -25, changeDuration: '7d', order: 'price_change_percentage_30d_desc' }).params, { vs_currency: 'usd', price_change_percentage_duration: '7d', price_change_percentage_max: -25, order: 'price_change_percentage_30d_desc', price_change_percentage: '7d,30d' });
  assert.deepEqual(p({ changeDuration: '7d' }).params, { vs_currency: 'usd' }, 'a window with no bound filters nothing and is not sent');
  assert.deepEqual(p({ page: 1, order: '' }).params, { vs_currency: 'usd' }, 'the first page and the default order are not sent');
  // every order of the reference page, and nothing else
  assert.equal(CG.MEGAFILTER.orders.length, 20); assert.equal(new Set(CG.MEGAFILTER.orders).size, 20); for (const o of CG.MEGAFILTER.orders) assert.deepEqual(p({ order: o }).errors, [], o); assert.equal(CG.MEGAFILTER.perPage, 20);
  const bad = (f, re) => { const e = p(f).errors; assert.equal(e.length, 1, JSON.stringify(e)); assert.match(e[0], re); };
  bad({ platform: 'Sol ana' }, /^chain: "Sol ana" is not a Coingecko id$/); bad({ category: '../x' }, /^category: /); bad({ exchange: 'a b' }, /^exchange: /); bad({ marketCapMin: -1 }, /^market cap: the lower bound is not an amount in US dollars$/); bad({ volumeMax: 'lots' }, /^24-hour volume: the upper bound is not an amount/);
  bad({ marketCapMin: 10, marketCapMax: 5 }, /^market cap: the lower bound is above the upper one$/); bad({ floatMax: 1.2 }, /^float: market cap over FDV runs from 0 to 1$/); bad({ floatMin: 0.6, floatMax: 0.4 }, /^float: the lower bound is above the upper one$/);
  bad({ changeMin: 5 }, /^price change: say over which window \(1h, 24h, 7d, 14d, 30d\)$/); bad({ changeMin: 5, changeDuration: '200d' }, /say over which window/); bad({ changeMin: 20, changeMax: 10, changeDuration: '24h' }, /^price change: the lower bound is above the upper one$/); bad({ changeMax: -250, changeDuration: '24h' }, /the upper bound is not a percentage/);
  bad({ order: 'best_first' }, /^order: "best_first" is not one of the megafilter's orders$/); bad({ page: 0 }, /^page: a whole number from 1 up$/); bad({ page: 2.5 }, /^page: /); bad({ changes: ['2d'] }, /"2d" is not a window the answer can carry/);
  const calls = []; setup({ fetch: fakeFetch({ calls }) }); await assert.rejects(() => CG.coinsMegafilter({ order: 'best_first', floatMax: 3 }), e => e instanceof CG.CgError && e.code === 'BAD_FILTER' && e.status === 400 && /^float: .*; order: /.test(e.message)); assert.equal(calls.length, 0, 'nothing was asked');
});

test('the megafilter: coins come out flat with only the windows that came, the count is the total header, and a page knows whether more follow', async () => {
  const coin = (id, over = {}) => ({ id, symbol: id, name: `Coin ${id}`, image: `https://img.example/${id}.png`, current_price: 0.5, market_cap: 5_000_000, market_cap_rank: 900, fully_diluted_valuation: 10_000_000, total_volume: 750_000, high_24h: 0.55, low_24h: 0.45, price_change_24h: 0.02, price_change_percentage_24h: 4.2, market_cap_change_24h: 1, market_cap_change_percentage_24h: 4.2,
    circulating_supply: 10_000_000, total_supply: 20_000_000, max_supply: null, ath: 2, ath_change_percentage: -75, ath_date: '2026-01-02T03:04:05.000Z', atl: 0.1, atl_change_percentage: 400, atl_date: '2025-06-01T00:00:00.000Z', roi: null, last_updated: new Date((NOW - 30) * 1000).toISOString(), market_cap_fdv_ratio: 0.5, ...over });
  const full = Array.from({ length: 20 }, (_, i) => coin(`c${i}`, i === 0 ? { price_change_percentage_7d_in_currency: -31.5, price_change_percentage_1h_in_currency: null, sparkline_in_7d: { price: [1, 2, null, 3] }, market_cap: null, image: 'missing.png' } : {}));
  const seen = []; let headers = { total: '41' }; let body = null;
  setup({ fetch: async (url, init) => { seen.push({ url: String(url), headers: init.headers }); const page = new URL(url).searchParams.get('page'); return reply(200, body ?? (page === '3' ? [coin('last')] : full), headers); } });
  const f = { platform: 'solana', changeMax: -25, changeDuration: '7d', order: 'volume_desc' }; const r = await CG.coinsMegafilter(f);
  assert.equal(seen.length, 1); const u = new URL(seen[0].url); assert.equal(u.origin + u.pathname, 'https://pro-api.coingecko.com/api/v3/coins/megafilter');
  assert.deepEqual(Object.fromEntries(u.searchParams), { asset_platform_id: 'solana', order: 'volume_desc', price_change_percentage: '7d', price_change_percentage_duration: '7d', price_change_percentage_max: '-25', vs_currency: 'usd' }); assert.equal(seen[0].headers['x-cg-pro-api-key'], KEY); assert.ok(!seen[0].url.includes(KEY), 'the key is in its header, not in the address');
  assert.deepEqual([r.total, r.page, r.pages, r.perPage, r.more, r.coins.length, r.stale], [41, 1, 3, 20, true, 20, false]);
  assert.deepEqual(r.coins[0], { id: 'c0', symbol: 'C0', name: 'Coin c0', image: '', rank: 900, priceUsd: 0.5, marketCapUsd: null, fdvUsd: 10_000_000, volume24hUsd: 750_000, floatRatio: 0.5, high24hUsd: 0.55, low24hUsd: 0.45, circulating: 10_000_000, totalSupply: 20_000_000, maxSupply: null, athUsd: 2, athChangePct: -75, athAt: Math.floor(Date.parse('2026-01-02T03:04:05.000Z') / 1000),
    changePct: { '7d': -31.5, '24h': 4.2 }, sparkline: [1, 2, 3], updatedAt: NOW - 30 }, 'a figure Coingecko did not send is null, a window it did not send is absent, and the 24-hour change falls back on the field every answer carries');
  assert.deepEqual([r.coins[1].image, r.coins[1].marketCapUsd, r.coins[1].changePct, r.coins[1].sparkline], ['https://img.example/c1.png', 5_000_000, { '24h': 4.2 }, null]);
  // the same screen again is the same request: answered from memory, the count with it
  const again = await CG.coinsMegafilter({ ...f }); assert.equal(seen.length, 1); assert.equal(again.total, 41);
  // the last page
  const last = await CG.coinsMegafilter({ ...f, page: 3 }); assert.equal(new URL(seen[1].url).searchParams.get('page'), '3'); assert.deepEqual([last.page, last.pages, last.more, last.coins.map(c => c.id)], [3, 3, false, ['last']]);
  // no total header: the count is unknown, and a full page is what says more may follow
  headers = {}; const blind = await CG.coinsMegafilter({ platform: 'solana' }); assert.deepEqual([blind.total, blind.pages, blind.more], [null, null, true]); body = [coin('only')]; const short = await CG.coinsMegafilter({ platform: 'solana', order: 'fdv_desc' }); assert.deepEqual([short.total, short.more, short.coins.length], [null, false, 1]);
  // an answer that is not a list is an error, not an empty screen
  body = { status: { error_code: 10005, error_message: 'not for this plan' } }; await assert.rejects(() => CG.coinsMegafilter({ platform: 'solana', order: 'price_asc' }), e => e instanceof CG.CgError && e.code === 'SHAPE');
  assert.equal(CG.cgUsage().byFamily.megafilter, 5, 'the megafilter has its own line in the count of what was spent');
});

test('the megafilter is a paid plan\'s endpoint: on a Demo key it is not asked at all', async () => {
  const calls = []; setup({ fetch: fakeFetch({ calls }), e: { COINGECKO_API_KEY: KEY, COINGECKO_API_PLAN: 'demo' } });
  await assert.rejects(() => CG.coinsMegafilter({ platform: 'solana' }), e => e instanceof CG.CgError && e.code === 'PLAN' && e.status === 403 && /paid plans \(Analyst and above\)/.test(e.message) && !e.message.includes(KEY)); assert.equal(calls.length, 0);
  setup({ fetch: fakeFetch({ calls }), e: {} }); await assert.rejects(() => CG.coinsMegafilter({ platform: 'solana' }), e => e.code === 'NO_KEY'); assert.equal(calls.length, 0);
});

test('the list of every coin is kept as its Solana part alone, and asked for twice a day; the categories come out by id and name', async () => {
  const list = [{ id: 'a', symbol: 'a', name: 'A', platforms: { solana: 'MintA', ethereum: '0x1' } }, { id: 'b', symbol: 'b', name: 'B', platforms: { ethereum: '0x2' } }, { id: 'c', symbol: 'c', name: 'C', platforms: {} }, { id: 'd', symbol: 'd', name: 'D', platforms: { solana: '' } }, { id: 'e', symbol: 'e', name: 'E', platforms: { solana: 'MintE' } }, { symbol: 'x' }, null];
  const seen = []; let status = 200;
  setup({ fetch: async url => { seen.push(String(url)); const u = new URL(url); if (u.pathname.endsWith('/coins/categories/list')) return reply(200, [{ category_id: 'tokenized-stock', name: 'Tokenized Stock' }, { category_id: '', name: 'nameless' }, { category_id: 'solana-meme-coins', name: 'Solana Meme' }]); return status === 200 ? reply(200, list) : reply(status, { error: 'down' }); } });
  const m = await CG.coinSolanaMints(); assert.deepEqual([...m.byId], [['a', 'MintA'], ['e', 'MintE']]); assert.equal(seen.length, 1); assert.match(seen[0], /\/coins\/list\?include_platform=true$/); assert.equal(m.stale, false);
  const again = await CG.coinSolanaMints(); assert.equal(seen.length, 1); assert.equal(again.byId, m.byId, 'the same map, not built again');
  const kept = await CG.cgGet('/coins/list', { include_platform: 'true' }, { ttlMs: 43_200_000 }); assert.deepEqual([kept.cached, kept.body], [true, { solana: { a: 'MintA', e: 'MintE' } }], 'what stays in memory is the Solana part, not the whole answer');
  clock += 43_200_001; const later = await CG.coinSolanaMints(); assert.equal(seen.length, 2, 'half a day on it is asked again'); assert.notEqual(later.byId, m.byId); assert.equal(later.byId.get('e'), 'MintE');
  // Coingecko cannot be asked: the last list stands (for a week) and says it is old
  status = 503; clock += 43_200_001; const old = await CG.coinSolanaMints({ retries: 0 }); assert.deepEqual([old.stale, old.byId.get('a')], [true, 'MintA']);
  const c = await CG.coinCategories(); assert.deepEqual(c.categories, [{ id: 'tokenized-stock', name: 'Tokenized Stock' }, { id: 'solana-meme-coins', name: 'Solana Meme' }]); await CG.coinCategories(); assert.equal(seen.filter(u => u.endsWith('/coins/categories/list')).length, 1);
});
