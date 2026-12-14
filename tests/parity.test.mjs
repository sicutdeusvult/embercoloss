// ⚖️ The desk, end to end on fixtures: the directory, Coingecko, the mint accounts and Jupiter are all the fake upstream of
// tests/helpers/parity-fixtures.mjs, so every number below is checked against the fixture's own definition (a token whose share price
// was written 35 bps over its stock must come out at +35.0, whatever the multiplier and whichever price basis Coingecko reports).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as CG from '../solana/coingecko.mjs';
import * as P from '../solana/parity.mjs';
import * as C from '../solana/parity-core.mjs';
import { fakeFetch, upstream, mintAccount, KEY, MINTS, NOW, UNIVERSE, OTHER_STOCKS, rawOf, USDC, WSOL, EMPTY_WALLET } from './helpers/parity-fixtures.mjs';

const near = (a, b, tol, msg = '') => assert.ok(Math.abs(a - b) <= tol, `${msg} expected ${b}, got ${a}`);
const WALLET = '7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU'; let clock = NOW * 1000; let tmp = '';
/** Wire the desk to the fake world. `impactBps`: what the fake Jupiter charges over the pool price for any size. */
function world({ basis = 'raw', env = {}, chain = true, fail = null, calls = [], impactBps = 3, jupDown = false, accountsFail = false, universe = UNIVERSE, listed = null } = {}) {
  CG.cgReset(); clock = NOW * 1000; tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'parity-test-')); const e = { COINGECKO_API_KEY: KEY, PARITY_SAMPLE_SEC: '0', ...env };
  const f = fakeFetch({ now: () => Math.floor(clock / 1000), basis, fail, calls, universe }); const up = upstream({ now: () => Math.floor(clock / 1000), basis, fail, calls, universe: listed || universe }); /* `listed`: what the stocks directory lists, when that is more than Coingecko knows */
  CG._deps.env = () => e; CG._deps.now = () => clock; CG._deps.sleep = async ms => { clock += ms; }; CG._deps.fetch = f;
  P._deps.env = () => e; P._deps.now = () => clock; P._deps.dataDir = () => tmp;
  P._deps.fetchJson = async url => { const r = up(String(url)); if (r.status !== 200) throw new Error(`${new URL(url).host} answered ${r.status}`); return r.body; };
  P._deps.accounts = async mints => { if (accountsFail) throw new Error('429 from https://rpc.example/?api-key=SECRET'); return mints.map(m => { const u = UNIVERSE.find(x => MINTS[x.sym] === m); return u && chain ? mintAccount(u) : null; }); };
  const swaps = []; const out = ({ inputMint, outputMint, amountInRaw }) => { const u = UNIVERSE.find(x => MINTS[x.sym] === outputMint); const payUsd = inputMint === USDC ? Number(amountInRaw) / 1e6 * 1.0001 : Number(amountInRaw) / 1e9 * 220.5; return BigInt(Math.floor(payUsd / (rawOf(u) * (1 + impactBps / 1e4)) * 10 ** u.decimals)); };
  P._deps.quote = async a => { if (jupDown) throw new Error('Jupiter quote failed: no route'); const o = out(a); return { amountOutRaw: o.toString(), minimumAmountOutRaw: (o * BigInt(10_000 - a.slippageBps) / 10_000n).toString(), priceImpactPct: impactBps / 100, route: ['Raydium CLMM'], platformFeeBps: 0 }; };
  P._deps.swap = async a => { swaps.push(a); const o = out(a); return { transaction: 'AQAB-fixture-transaction', amountOutRaw: o.toString(), minimumAmountOutRaw: (o * BigInt(10_000 - a.slippageBps) / 10_000n).toString(), priceImpactPct: impactBps / 100, route: ['Raydium CLMM'], slippageBps: a.slippageBps, platformFeeBps: 0 }; };
  P._reset(); return { calls, swaps };
}
const rowOf = (b, sym) => b.rows.find(r => r.symbol === sym);

test('the board: every token at the premium its fixture was written with, whatever its multiplier', async () => {
  world(); const b = await P.board(); assert.equal(b.live, true); assert.equal(b.rows.length, 6); assert.equal(b.session.id, 'regular'); assert.equal(b.at, NOW);
  assert.deepEqual(b.rows.map(r => r.symbol), ['NVDAx', 'TSLAx', 'SPYx', 'ANT', 'SPLTx', 'QUIETx'], 'the busiest first');
  const expected = { NVDAx: -10.7528, TSLAx: 35, SPYx: -40, ANT: -8, SPLTx: 12, QUIETx: 90 }; for (const [s, bps] of Object.entries(expected)) assert.equal(rowOf(b, s).premiumBps, bps, s);
  const n = rowOf(b, 'NVDAx'); assert.equal(n.price.rawUsd, 156.29147859090816); assert.equal(n.price.shareUsd, 156.02604757788444); assert.equal(n.multiplier.value, 1.001701196801074); assert.equal(n.multiplier.source, P.SOURCES.chain);
  assert.deepEqual([n.reference.usd, n.reference.source, n.reference.ageS], [156.194, P.SOURCES.directory, 36]); assert.equal(n.level, 'ok'); assert.deepEqual(n.flags.map(f => f.code), ['multiplier-pending']); near(n.multiplier.pending.changeBps, 11.17, 0.005);
  assert.deepEqual([n.liquidity.buySideUsd, n.liquidity.sellSideUsd, n.liquidity.pools, n.liquidity.exact, n.liquidity.buy50Usd], [1_660_000, 1_450_000, 3, true, 8300]); assert.equal(n.issuer, 'xStocks'); assert.equal(n.underlying, 'NVDA'); assert.equal(n.rwaId, 'nvda'); assert.equal(n.kind, 'stock'); assert.equal(rowOf(b, 'SPYx').kind, 'etf');
  // a split token: one raw token is ten shares, and it still reads +12
  const s = rowOf(b, 'SPLTx'); near(s.price.rawUsd, 1501.8, 1e-9); near(s.price.shareUsd, 150.18, 1e-9); assert.equal(s.multiplier.value, 10);
  // a mint without the extension is a known 1, not an assumed one
  const a = rowOf(b, 'ANT'); assert.deepEqual([a.multiplier.value, a.multiplier.known], [1, true]); assert.deepEqual(a.flags.map(f => f.code), ['thin']); assert.equal(a.level, 'caution');
  // nobody has traded QUIETx for three days: it is listed, and it is not buyable
  const q = rowOf(b, 'QUIETx'); assert.equal(q.level, 'avoid'); assert.deepEqual(q.flags.filter(f => f.level === 'block').map(f => f.code).sort(), ['no-depth', 'no-trades']);
  assert.deepEqual(b.basis.basis, 'raw'); assert.equal(b.basis.measured, true); assert.equal(b.basis.medianZ, 0);
  assert.deepEqual([b.summary.tokens, b.summary.priced, b.summary.discounts, b.summary.premiums, b.summary.avoid, b.summary.caution, b.summary.ok], [6, 6, 3, 3, 1, 1, 4]); assert.equal(b.summary.medianPremiumBps, 12);
  assert.equal(b.attribution.text, 'Powered by Coingecko API'); assert.match(b.attribution.url, /^https:\/\/www\.coingecko\.com\/en\/api\//); assert.equal(b.sources.multipliers.from, P.SOURCES.chain); assert.equal(b.sources.pyth.on, false);
  assert.ok(!JSON.stringify(b).includes(KEY));
});

test('the same premiums when Coingecko\'s price is already per share: the basis is measured and undone', async () => {
  world({ basis: 'scaled' }); const b = await P.board(); assert.equal(b.basis.basis, 'scaled'); assert.equal(b.basis.measured, true); assert.equal(b.basis.medianZ, -1);
  for (const [s, bps] of Object.entries({ NVDAx: -10.7528, TSLAx: 35, SPYx: -40, ANT: -8, SPLTx: 12 })) assert.equal(rowOf(b, s).premiumBps, bps, s); near(rowOf(b, 'SPLTx').price.rawUsd, 1501.8, 1e-9); near(rowOf(b, 'NVDAx').price.rawUsd, 156.29147859090816, 1e-9);
});

test('what the board costs: a request per fifty tokens, one per fifty pools, and a token\'s pool list once every few hours', async () => {
  const { calls } = world(); await P.board(); const cg = () => calls.filter(c => c.path.startsWith('/onchain') || c.path.startsWith('/rwas')); const kind = c => (c.path.includes('/tokens/multi/') ? 'tokens' : c.path.includes('/pools/multi/') ? 'pools' : /\/tokens\/[^/]+\/pools$/.test(c.path) ? 'list' : c.path === '/rwas/markets' ? 'rwa' : c.path); const count = k => cg().filter(c => kind(c) === k).length;
  // the first board of a fresh server: the prices, the asset map, the pool list of each token the census reaches (all six here), then every counted pool by address
  assert.deepEqual([count('tokens'), count('rwa'), count('list'), count('pools')], [1, 3, 6, 1]); assert.equal(cg().length, 11); assert.ok(cg().find(c => kind(c) === 'tokens').query.includes('include_composition=true') && cg().find(c => kind(c) === 'pools').query.includes('include_composition=true'));
  assert.equal(decodeURIComponent(cg().find(c => kind(c) === 'pools').path).split('/').pop().split(',').length, 9, 'nine pools: three, two and four tokens with one each');
  const before = calls.length; await P.board(); await P.board(); assert.equal(calls.length, before, 'served from memory for PARITY_BOARD_SEC');
  clock += 31_000; await P.board(); assert.deepEqual([count('tokens'), count('rwa'), count('list'), count('pools')], [2, 3, 6, 1], 'prices asked again after PARITY_PRICE_SEC; the pools are good for PARITY_POOLS_SEC, the asset map for half an hour, the lists for hours');
  clock += 31_000; await P.board(); assert.deepEqual([count('tokens'), count('list'), count('pools')], [3, 6, 2], 'the pools again after a minute');
  clock += 6 * 3_600_000; await P.board(); assert.equal(count('list'), 12, 'and each token\'s list again six hours later');
  const st = await P.status({ withKey: false }); assert.deepEqual([st.census.tokens, st.census.pools, st.census.perBoard, st.census.everyHours], [6, 9, 8, 6]);
});

test('the pool census: a token stands on its deepest pool until its list is read, and its row says so', async () => {
  world({ env: { PARITY_CENSUS_STEP: '1' } }); const b1 = await P.board(); const n = rowOf(b1, 'NVDAx'), t = rowOf(b1, 'TSLAx');
  // the busiest token is counted first: three pools, the depth of all three
  assert.deepEqual([n.liquidity.complete, n.liquidity.pools, n.liquidity.buySideUsd, n.liquidity.sellSideUsd], [true, 3, 1_660_000, 1_450_000]); assert.ok(!n.flags.some(f => f.code === 'depth-partial')); near(n.liquidity.spreadBps, 10, 0.05); assert.equal(n.liquidity.feeBps, 4.9);
  // the next one is on its deepest pool alone: the figure is a floor, the pools are not compared, the fee is not known, and the row says all of it
  assert.deepEqual([t.liquidity.complete, t.liquidity.pools, t.liquidity.buySideUsd, t.liquidity.sellSideUsd, t.liquidity.exact, t.liquidity.spreadBps, t.liquidity.feeBps], [false, 1, 800_000, 700_000, true, 0, null]);
  const flag = t.flags.find(f => f.code === 'depth-partial'); assert.equal(flag.level, 'info'); assert.match(flag.text, /Only its deepest pool is counted/); assert.equal(t.level, 'ok', 'a note, not a warning: the floor errs on the side of no');
  assert.equal(t.premiumBps, 35, 'the premium does not wait for the census'); assert.deepEqual([b1.summary.counted, b1.sources.pools.counted, b1.sources.pools.of, b1.sources.pools.read, b1.sources.pools.requests], [1, 1, 6, 3, 1]);
  // the gate on the floor: a size the full depth would carry is refused here. It never says yes to more than it has seen
  assert.equal(C.gate(t, { sizeUsd: 9000, capBps: 200 }).ok, false); assert.equal(C.gate(t, { sizeUsd: 9000, capBps: 200 }).reasons[0].code, 'impact');
  // each board the census moves on by PARITY_CENSUS_STEP
  clock += 21_000; const b2 = await P.board(); const t2 = rowOf(b2, 'TSLAx'); assert.deepEqual([t2.liquidity.complete, t2.liquidity.pools, t2.liquidity.buySideUsd, t2.liquidity.sellSideUsd], [true, 2, 1_100_000, 1_000_000]); near(t2.liquidity.spreadBps, 10, 0.05); assert.equal(b2.summary.counted, 2); assert.equal(C.gate(t2, { sizeUsd: 9000, capBps: 200 }).ok, true);
  for (let i = 0; i < 4; i++) { clock += 21_000; await P.board(); } const b6 = await P.board(); assert.equal(b6.summary.counted, 6); assert.ok(b6.rows.every(r => r.liquidity.complete && !r.flags.some(f => f.code === 'depth-partial')));
  // QUIETx's only pool has not traded for three days: listed, not counted, as before
  assert.deepEqual(rowOf(b6, 'QUIETx').flags.filter(f => f.level === 'block').map(f => f.code).sort(), ['no-depth', 'no-trades']);
});

test('the pool census: a caller names the tokens it is about to judge and they are counted first', async () => {
  const { calls } = world({ env: { PARITY_CENSUS_STEP: '1' } }); const b1 = await P.board(); assert.equal(rowOf(b1, 'TSLAx').liquidity.complete, false); assert.equal(rowOf(b1, 'SPLTx').liquidity.complete, false);
  const lists = () => calls.filter(c => /\/tokens\/[^/]+\/pools$/.test(c.path)).map(c => c.path.split('/').at(-2));
  const b2 = await P.board({ need: [MINTS.TSLAx, MINTS.SPLTx, MINTS.NVDAx, 'not a mint'] }); assert.deepEqual(lists().slice(1, 3).sort(), [MINTS.SPLTx, MINTS.TSLAx].sort(), 'only the two it had not counted, and nothing for what is not an address'); assert.deepEqual(lists().slice(3), [MINTS.SPYx], 'and the board built on them takes its own step, the next token in line');
  assert.equal(rowOf(b2, 'TSLAx').liquidity.complete, true); assert.equal(rowOf(b2, 'TSLAx').liquidity.pools, 2); assert.equal(rowOf(b2, 'SPLTx').liquidity.complete, true); assert.notEqual(b2, b1, 'the board was built again on their pools, inside PARITY_BOARD_SEC');
  const n = calls.length; const b3 = await P.board({ need: [MINTS.TSLAx, MINTS.SPLTx] }); assert.equal(calls.length, n); assert.equal(b3, b2, 'counted already: the board in memory is the answer');
});

test('the pool census is bounded, can be turned off, and a failure is a floor, never a guess', async () => {
  // PARITY_POOLS_MAX: the busiest tokens first, a token is in with all its counted pools or not at all
  world({ env: { PARITY_POOLS_MAX: '4' } }); const b = await P.board(); assert.deepEqual(b.rows.filter(r => r.liquidity.complete).map(r => r.symbol), ['NVDAx', 'SPYx'], 'three pools, then the next token that still fits'); assert.equal(b.sources.pools.read, 4); assert.equal(rowOf(b, 'TSLAx').liquidity.pools, 1);
  // PARITY_POOLS_MAX=0: the board stands on each token's deepest pool and asks for nothing more; the token's own page still counts every pool
  const off = world({ env: { PARITY_POOLS_MAX: '0' } }); const b0 = await P.board(); assert.ok(b0.rows.every(r => !r.liquidity.complete)); assert.equal(off.calls.filter(c => c.path.includes('/pools')).length, 0); assert.equal(b0.summary.counted, 0);
  const d = await P.assetDetail('TSLAx'); assert.deepEqual([d.row.liquidity.complete, d.row.liquidity.pools, d.pools.length, d.depth.buySideUsd], [true, 2, 2, 1_100_000]); assert.ok(!d.row.flags.some(f => f.code === 'depth-partial'));
  clock += 21_000; assert.ok((await P.board()).rows.every(r => !r.liquidity.complete), 'and the page does not turn the census on');
  // a token whose list cannot be read stays on its deepest pool, the board says why, and the list is asked again ten minutes later, not on every board
  const f = world({ fail: p => (p.endsWith(`/tokens/${MINTS.TSLAx}/pools`) ? { status: 500, body: { error: 'boom' } } : null) }); const bf = await P.board(); const asks = () => f.calls.filter(c => c.path.endsWith(`/tokens/${MINTS.TSLAx}/pools`)).length; const first = asks();
  assert.equal(rowOf(bf, 'TSLAx').liquidity.complete, false); assert.equal(rowOf(bf, 'TSLAx').liquidity.buySideUsd, 800_000); assert.equal(rowOf(bf, 'NVDAx').liquidity.complete, true); assert.match(bf.sources.pools.error, /answered 500/); assert.equal(bf.summary.counted, 5);
  clock += 61_000; await P.board(); assert.equal(asks(), first, 'not again a minute later'); clock += 600_000; await P.board(); assert.ok(asks() > first, 'again after ten minutes');
  // the pools cannot be read by address at all: every row falls back to its deepest pool, and the board still stands
  world({ fail: p => (p.includes('/pools/multi/') ? { status: 500, body: { error: 'boom' } } : null) }); const bp = await P.board(); assert.equal(bp.rows.length, 6); assert.deepEqual(bp.rows.filter(r => !r.liquidity.complete).map(r => r.symbol), ['NVDAx', 'TSLAx'], 'a token whose one pool is the deepest is whole without the read by address'); assert.equal(rowOf(bp, 'NVDAx').liquidity.buySideUsd, 1_100_000); assert.equal(rowOf(bp, 'NVDAx').premiumBps, -10.7528); assert.match(bp.sources.coingecko.errors.join(' '), /answered 500/);
  // read once, then down: the last pools are served inside their stale window, and every row that leans on them says the data is not live
  let down = false; world({ fail: p => (down && p.includes('/pools/multi/') ? { status: 500, body: { error: 'boom' } } : null) }); await P.board(); down = true; clock += 61_000; const bs = await P.board();
  assert.equal(bs.sources.coingecko.stale, true); assert.ok(rowOf(bs, 'NVDAx').flags.some(f => f.code === 'stale-data')); assert.equal(C.gate(rowOf(bs, 'NVDAx'), { sizeUsd: 100, capBps: 200 }).ok, false); assert.ok(!rowOf(bs, 'SPYx').flags.some(f => f.code === 'stale-data'), 'a token with one pool leans on the fresh read alone');
});

test('a token the directory lists and Coingecko has no pool for is shown without a price, and is never asked for its pools', async () => {
  // Ondo's Tesla token is in the directory here and not in what Coingecko answers
  const listed = [...UNIVERSE, { sym: 'TSLAon', name: 'Tesla (Ondo Tokenized Stock)', issuer: 'ondo', under: 'TSLA', underName: 'Tesla Inc', decimals: 9, stock: 400, premiumBps: 5, m: 1.0, vol: 1000, pools: [] }];
  const { calls } = world({ listed }); const b = await P.board(); assert.equal(b.rows.length, 7); const o = rowOf(b, 'TSLAon');
  assert.deepEqual(o.flags.filter(f => f.level === 'block').map(f => f.code).sort(), ['no-depth', 'no-price']); assert.equal(o.premiumBps, null, 'no price, so no gap: nothing is made up'); assert.equal(o.level, 'avoid');
  assert.deepEqual([b.summary.tokens, b.summary.priced, b.summary.counted, b.sources.pools.counted, b.sources.pools.of], [7, 6, 6, 6, 7]);
  for (let i = 0; i < 3; i++) { clock += 700_000; await P.board(); } assert.equal(calls.filter(c => c.path.endsWith(`/tokens/${MINTS.TSLAon}/pools`)).length, 0, 'not on the first board, and not half an hour later');
  await P.board({ need: [MINTS.TSLAon, MINTS.NVDAx] }); assert.equal(calls.filter(c => c.path.endsWith(`/tokens/${MINTS.TSLAon}/pools`)).length, 0, 'nor when a caller names it');
});

test('the pictures of the tokens on the desk are named to the server, so its logo route serves them', async () => {
  world(); assert.deepEqual(P.logoUrls(), [], 'before the directory is read there is nothing to vouch for');
  await P.board(); const urls = P.logoUrls(); assert.equal(urls.length, 6); assert.ok(urls.includes('https://static.example/NVDAx.webp')); assert.ok(urls.every(u => /^https:\/\//.test(u)));
  // only a real host name over https: never an address inside the network, whatever a directory row says
  const odd = [{ ...UNIVERSE[0], icon: 'https://127.0.0.1/secret.png' }, { ...UNIVERSE[1], icon: 'https://localhost/x.png' }, { ...UNIVERSE[2], icon: 'http://plain.example/a.png' }, { ...UNIVERSE[3], icon: '' }, { ...UNIVERSE[4], icon: 'https://cdn.example.org/ok.png' }];
  world({ universe: odd }); await P.board(); assert.deepEqual(P.logoUrls(), ['https://cdn.example.org/ok.png'], 'an IP literal, a bare host, plain http and an empty address are not vouched for');
});

test('on a free Demo key the desk keeps itself small: fewer tokens, slower refreshes, a small census, no sampling', async () => {
  const pick = c => [c.demo, c.maxAssets, c.priceMs / 1000, c.sampleSec, c.poolsMs / 1000, c.poolsPerToken, c.poolsMax, c.censusStep, c.censusMs / 3_600_000];
  assert.deepEqual(pick(P.parityConfig({ COINGECKO_API_KEY: KEY })), [false, 100, 30, 120, 60, 5, 200, 8, 6]);
  assert.deepEqual(pick(P.parityConfig({ COINGECKO_API_KEY: KEY, COINGECKO_API_PLAN: 'demo' })), [true, 30, 60, 0, 120, 3, 30, 2, 24], '10,000 calls a month and about 30 a minute');
  assert.deepEqual(pick(P.parityConfig({ COINGECKO_API_PLAN: 'demo', PARITY_MAX_ASSETS: '80', PARITY_POOLS_MAX: '0', PARITY_SAMPLE_SEC: '300' })).slice(1, 7), [80, 60, 300, 120, 3, 0], 'each is still a setting');
  // the same desk on a Demo key: its own host and header, the first board with two tokens counted, and nine requests in all
  const { calls } = world({ env: { COINGECKO_API_PLAN: 'demo' } }); const b = await P.board(); const cg = calls.filter(c => c.path.startsWith('/onchain') || c.path.startsWith('/rwas'));
  assert.ok(cg.every(c => c.headers['x-cg-demo-api-key'] === KEY && !c.headers['x-cg-pro-api-key'])); assert.equal(b.rows.length, 6); assert.equal(b.summary.counted, 2); assert.equal(rowOf(b, 'NVDAx').liquidity.pools, 3); assert.equal(rowOf(b, 'SPYx').liquidity.complete, false); assert.equal(cg.length, 1 + 3 + 2 + 1);
  clock += 21_000; await P.board(); clock += 21_000; await P.board(); assert.equal(calls.filter(c => c.path.includes('/tokens/multi/')).length, 1, 'prices are good for a minute on Demo');
  // the usage endpoint is for paid plans: the status does not spend a call on being refused
  const st = await P.status(); assert.deepEqual([st.plan, st.key, st.keyError], ['demo', null, 'A Demo key has no usage endpoint.']); assert.equal(calls.filter(c => c.path === '/key').length, 0); assert.deepEqual([st.census.perBoard, st.census.everyHours, st.census.poolsMax], [2, 24, 30]);
});

test('a pool against a token nobody pays with is listed and counted nowhere, and a price that comes from one is not bought against', async () => {
  // SPLTx gets a second pool, deeper than its real one and 2.5% off it, against a made-up token: Coingecko would rank it first
  const JUNK = 'JunkFixtureToken1111111111111111111111111111'; const universe = UNIVERSE.map(u => (u.sym === 'SPLTx' ? { ...u, pools: [...u.pools, ['orca', 500_000, 500_000, 250, 30, 0.3, JUNK]] } : u));
  world({ universe }); const b = await P.board(); const s = rowOf(b, 'SPLTx');
  assert.deepEqual([s.liquidity.pools, s.liquidity.buySideUsd, s.liquidity.sellSideUsd, s.liquidity.spreadBps, s.liquidity.complete], [1, 300_000, 300_000, 0, true], 'the depth is the real pool\'s alone, and the odd pool opens no spread');
  assert.deepEqual(s.flags.filter(f => f.level === 'block').map(f => f.code), ['price-pool']); assert.equal(s.level, 'avoid'); assert.equal(s.premiumBps, 12, 'the gap is still shown: the row says why it is not to be trusted');
  assert.equal(b.sources.pools.read, 9, 'the census does not spend a slot on a pool it will not count'); assert.deepEqual([b.summary.avoid, b.summary.ok], [2, 3]);
  const d = await P.assetDetail('SPLTx'); assert.equal(d.pools.length, 2); const odd = d.pools.find(p => p.against === JUNK), real = d.pools.find(p => p.against === 'USDC');
  assert.deepEqual([odd.counted, odd.out, real.counted, real.out], [false, 'quote', true, '']); assert.deepEqual([d.depth.pools, d.depth.buySideUsd, d.consensus.pools, d.consensus.spreadBps], [1, 300_000, 1, 0]); assert.ok(d.row.flags.some(f => f.code === 'price-pool'));
  const buy = await P.prepareBuy({ sender: WALLET, asset: 'SPLTx', amount: '100', capBps: 2000 }).catch(e => e); assert.equal(buy.code, 'GATE'); assert.ok(buy.guard.reasons.some(r => r.code === 'price-pool'), 'the guarded buy refuses it in words');
  // an operator who knows the token names it: the pool then counts, and what it does to the spread is said
  world({ universe, env: { PARITY_QUOTE_MINTS: `${JUNK}, not-a-mint` } }); const b2 = await P.board(); const s2 = rowOf(b2, 'SPLTx');
  assert.deepEqual([s2.liquidity.pools, s2.liquidity.buySideUsd], [2, 800_000]); assert.ok(!s2.flags.some(f => f.code === 'price-pool')); assert.deepEqual(s2.flags.filter(f => f.level === 'warn').map(f => f.code), ['pools-apart']); assert.equal(b2.sources.pools.read, 10);
  // before the census reaches the token its row stands on that deepest pool alone, which does not count: nothing is sized on it, and the row says the others are still to be read
  world({ universe, env: { PARITY_CENSUS_STEP: '1' } }); const s3 = rowOf(await P.board(), 'SPLTx'); assert.deepEqual([s3.liquidity.pools, s3.liquidity.complete, s3.level], [0, false, 'avoid']); assert.match(s3.flags.find(f => f.code === 'no-depth').text, /still to be read/);
  // the names the desk counts as money
  assert.deepEqual(Object.values(P.QUOTE_TOKENS).sort(), ['JupUSD', 'PYUSD', 'SOL', 'USD1', 'USDC', 'USDG', 'USDS', 'USDT']); assert.ok(Object.keys(P.QUOTE_TOKENS).every(m => /^[1-9A-HJ-NP-Za-km-z]{43,44}$/.test(m)), 'each is a mint address'); assert.equal(P.QUOTE_TOKENS[P.USDT], 'USDT'); assert.equal(P.USDT, 'Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB'); assert.ok(P.parityConfig().quotes.has(JUNK) === false);
});

test('three readings of one pool are laid over one another, and none wipes what another knew', async () => {
  assert.deepEqual(P.over({ a: 1, b: 2, c: 'x', w: { h1: 5, h24: 9 }, list: [1] }, { a: null, b: undefined, c: '', d: 0, w: { h1: null, h24: 12 }, list: [2, 3] }), { a: 1, b: 2, c: 'x', d: 0, w: { h1: 5, h24: 12 }, list: [2, 3] }, 'null, a missing key and an empty string never overwrite; a zero does');
  assert.deepEqual(P.over(null, { a: 1 }), { a: 1 }); assert.deepEqual(P.over({ a: 1 }, null), { a: 1 });
  world(); const d = await P.assetDetail('NVDAx');
  // the time of the last trade comes from the board's read of the deepest pool: no pool endpoint sends one
  assert.deepEqual(d.pools.map(p => p.lastTradeAt), [NOW - 20, null, null]); assert.deepEqual(d.pools.map(p => [p.tradedWithinS, p.idle24h]), [[300, false], [300, false], [900, false]], 'the others are judged by their trade counts');
  // what each holds and its fee come from the read by address, the list and the names from the page of pools
  assert.deepEqual(d.pools.map(p => [p.buySideUsd, p.sellSideUsd, p.feePct, p.dex]), [[1_100_000, 900_000, 0.04, 'Raydium (CLMM)'], [400_000, 400_000, 0.05, 'Orca'], [160_000, 150_000, 0.1, 'Meteora DLMM']]); assert.equal(d.row.lastTradeAt, NOW - 20); assert.equal(d.row.quietS, 20);
  // the read by address fails: the list still stands on prices and reserves, the deepest pool keeps its composition from the board, the rest is half its reserve a side, and the page says the depth is estimated
  world({ fail: p => (p.includes('/pools/multi/') ? { status: 500, body: { error: 'boom' } } : null) }); const e = await P.assetDetail('NVDAx'); assert.equal(e.pools.length, 3);
  assert.deepEqual(e.pools.map(p => [p.buySideUsd, p.sellSideUsd, p.feePct]), [[1_100_000, 900_000, null], [null, null, null], [null, null, null]]); assert.deepEqual([e.depth.buySideUsd, e.depth.sellSideUsd, e.depth.exact, e.depth.pools], [1_100_000 + 400_000 + 155_000, 900_000 + 400_000 + 155_000, false, 3]); assert.ok(e.row.flags.some(f => f.code === 'depth-estimated'));
  // a pool nobody has traded for three days is listed and not counted: the board's read says when it last traded, and its empty trade counts say the same
  world(); const q = await P.assetDetail('QUIETx'); assert.deepEqual([q.pools[0].lastTradeAt === NOW - 3 * 86_400, q.pools[0].idle24h, q.pools[0].tradedWithinS, q.pools[0].counted, q.depth.pools], [true, true, null, false, 0]);
});

test('the multiplier: the chain leads, the directory stands in, and a disagreement is said', async () => {
  // the chain cannot be read: the directory's multiplier is used and the board says where it came from, with no RPC address in the words
  world({ accountsFail: true }); let b = await P.board(); assert.equal(rowOf(b, 'NVDAx').multiplier.source, P.SOURCES.directory); assert.equal(rowOf(b, 'NVDAx').premiumBps, -10.7528); assert.equal(b.sources.multipliers.from, P.SOURCES.directory); assert.match(b.sources.multipliers.error, /429 from \(rpc\)/); assert.ok(!JSON.stringify(b).includes('SECRET'));
  // PARITY_RPC_URL=off: the chain is not asked at all
  world({ env: { PARITY_RPC_URL: 'off' }, accountsFail: true }); b = await P.board(); assert.equal(b.sources.multipliers.error, ''); assert.equal(rowOf(b, 'SPLTx').premiumBps, 12);
  // the directory is a dividend behind the chain: the chain's multiplier is used, and the row says the two differ
  world(); const stale = UNIVERSE.map(u => (u.sym === 'SPYx' ? { ...u, m: 1.0095, raw: rawOf(u) } : u)); const up = upstream({ universe: stale }); P._deps.fetchJson = async url => up(String(url)).body;
  b = await P.board(); const s = rowOf(b, 'SPYx'); assert.equal(s.multiplier.value, 1.0105); assert.equal(s.premiumBps, -40); assert.ok(s.flags.some(f => f.code === 'multiplier-mismatch')); assert.equal(s.level, 'caution');
});

test('a second reference: Pyth leads in the regular session and the directory is the cross-check', async () => {
  world({ env: { PYTH_API_KEY: 'pyth-test-key' } }); const hermes = []; const up = upstream({});
  P._deps.fetchJson = async (url, opts) => { const u = new URL(url); if (u.hostname === 'hermes.pyth.network') { hermes.push({ path: u.pathname, auth: opts?.headers?.authorization });
      if (u.pathname === '/v2/price_feeds') return [{ id: 'aa'.repeat(32), attributes: { symbol: 'Equity.US.NVDA/USD' } }, { id: 'bb'.repeat(32), attributes: { symbol: 'Equity.US.TSLA/USD' } }, { id: 'cc'.repeat(32), attributes: { symbol: 'Equity.Index.TSLA/USD' } }];
      return { parsed: [{ id: 'aa'.repeat(32), price: { price: '15620000', conf: '4000', expo: -5, publish_time: NOW - 3 } }, { id: 'bb'.repeat(32), price: { price: '40400000', conf: '9000', expo: -5, publish_time: NOW - 2 } }] }; }
    return up(String(url)).body; };
  const b = await P.board(); const n = rowOf(b, 'NVDAx'); assert.equal(n.reference.source, 'Pyth'); assert.equal(n.reference.usd, 156.2); assert.equal(n.reference.ageS, 3); near(n.reference.confBps, 2.6, 0.05); assert.equal(n.reference.check.source, P.SOURCES.directory); near(n.reference.check.disagreeBps, -0.4, 0.05);
  near(n.premiumBps, (156.02604757788444 / 156.2 - 1) * 1e4, 0.06); assert.ok(hermes.every(h => h.auth === 'Bearer pyth-test-key')); assert.equal(b.sources.pyth.prices, 2);
  // the two references are 1% apart on TSLA (404 against 400): the row says so and the gate will not buy on it
  const t = rowOf(b, 'TSLAx'); assert.ok(t.flags.some(f => f.code === 'reference-disagree')); assert.equal(C.gate(t, { sizeUsd: 100, capBps: 500, session: b.session }).ok, false);
  // a key that Hermes refuses is a note in the status, not a broken board
  world({ env: { PYTH_API_KEY: 'bad' } }); const up2 = upstream({}); P._deps.fetchJson = async url => { if (new URL(url).hostname === 'hermes.pyth.network') throw new Error('hermes.pyth.network answered 401'); return up2(String(url)).body; };
  const b2 = await P.board(); assert.equal(rowOf(b2, 'NVDAx').reference.source, P.SOURCES.directory); assert.match(b2.sources.pyth.error, /401/);
});

test('one token in full: every pool at its own premium, the depth, the siblings, the venues', async () => {
  world(); const d = await P.assetDetail('NVDA'); assert.equal(d.row.symbol, 'NVDAx', 'asked by the share, answered with the deepest token that tracks it'); assert.equal(d.row.premiumBps, -10.7528);
  assert.equal(d.pools.length, 3); assert.deepEqual(d.pools.map(p => p.dex), ['Raydium (CLMM)', 'Orca', 'Meteora DLMM']); assert.deepEqual(d.pools.map(p => p.premiumBps), [-10.75, -6.76, -16.75]); // the pool price is the token's, 4 bps over it, 6 bps under it
  assert.deepEqual(d.pools.map(p => [p.buySideUsd, p.sellSideUsd, p.feePct]), [[1_100_000, 900_000, 0.04], [400_000, 400_000, 0.05], [160_000, 150_000, 0.1]]); assert.ok(d.pools.every(p => p.counted));
  assert.equal(d.consensus.pools, 3); near(d.consensus.spreadBps, 10, 0.05); assert.deepEqual([d.depth.buySideUsd, d.depth.sellSideUsd, d.depth.exact], [1_660_000, 1_450_000, true]); assert.deepEqual(d.depth.ladder.find(l => l.budgetBps === 50), { budgetBps: 50, buyUsd: 8300, sellUsd: 7286.43 });
  // candles and trades are per share: divided by the multiplier
  assert.equal(d.candles.length, 48); assert.equal(d.candles.at(-1).c, 156.02604757788444); assert.equal(d.trades.length, 6); assert.equal(d.trades[0].shareUsd, 156.02604757788444); assert.equal(d.trades[0].side, 'buy');
  assert.deepEqual([d.token.gtScore, d.token.holders], [86.5, 234_472]); assert.equal(d.rwa.id, 'nvda'); assert.deepEqual(d.rwa.siblings.map(s => [s.symbol, s.self, s.onBoard]), [['NVDAX', true, true]]); assert.equal(d.venues[0].venue, 'Kraken'); assert.deepEqual(d.errors, {});
  // Tesla has three wrappers: two on Solana, one of them on the board
  const t = await P.assetDetail('TSLAx'); assert.deepEqual(t.rwa.siblings.map(s => [s.symbol, s.issuer, s.onBoard, s.premiumBps]), [['TSLAX', 'xStocks', true, 35], ['TSLAON', 'Ondo', false, null]]); assert.equal(t.rwa.tokens, 3);
  // TSLAx's second pool lists the token as its quote: its premium and depth are still the token's
  assert.equal(t.pools[0].premiumBps, 35); near(t.pools[1].premiumBps, 45.035, 0.0051, 'its second pool is 10 bps dearer: 1.0035 × 1.001 − 1'); assert.deepEqual([t.pools[1].buySideUsd, t.pools[1].sellSideUsd], [300_000, 300_000]);
  await assert.rejects(P.assetDetail('DOGE'), e => e.statusCode === 404 && /not on the desk/.test(e.message));
  // one part failing does not take the page down: it is named, the rest stands
  world({ fail: p => (p.endsWith('/info') ? { status: 500, body: 'boom' } : null) }); const part = await P.assetDetail('NVDAx'); assert.equal(part.token, null); assert.match(part.errors.info, /answered 500/); assert.equal(part.pools.length, 3);
});

test('sizing: what a size costs on the token\'s pools, and whether the gate lets it through', async () => {
  world(); const small = await P.sizeFor({ asset: 'NVDAx', usd: 1000 }); assert.equal(small.impactBps, 6.02); assert.equal(small.effectiveBps, -4.74); /* 0.99892472 × 1.00060241 − 1 = −4.7352 bps */ assert.equal(small.gate.ok, true); assert.equal(small.feeBps, 4.9); // 1000 / 1.66M; the fee is weighted by depth: (0.04 × 2.0M + 0.05 × 0.8M + 0.1 × 0.31M) / 3.11M = 0.0486%
  const big = await P.sizeFor({ asset: 'NVDAx', usd: 8300 }); assert.equal(big.impactBps, 50); assert.equal(big.effectiveBps, 39.19); assert.equal(big.gate.ok, false); assert.deepEqual(big.gate.reasons.map(r => r.code), ['over-cap']);
  const sell = await P.sizeFor({ asset: 'NVDAx', usd: 14_500, side: 'sell' }); assert.equal(sell.impactBps, 99.01); assert.equal(sell.gate, null); assert.equal(sell.effectiveBps, -109.66); // 14,500 / 1,464,500
  await assert.rejects(P.sizeFor({ asset: 'NVDAx', usd: 0 }), /usd/); assert.equal((await P.sizeFor({ asset: 'QUIETx', usd: 100 })).gate.ok, false);
});

test('the guarded buy: built only under the cap, and the chain is told the cap', async () => {
  const { swaps } = world({ impactBps: 3 }); const r = await P.prepareBuy({ sender: WALLET, asset: 'NVDAx', amount: '1000', capBps: 25 });
  assert.equal(r.transactionBase64, 'AQAB-fixture-transaction'); assert.equal(r.guard.ok, true); assert.equal(r.guard.paidUsd, 1000.1, '1,000 USDC at Coingecko\'s 1.0001');
  assert.equal(r.guard.quotePremiumBps, -7.76, '−10.75 at the pool, 3 bps of impact: 0.998925 × 1.0003 − 1'); assert.equal(r.guard.slippageBps, 32, 'the room under +25 bps, not the 100 asked for'); assert.ok(r.guard.worstPremiumBps <= 25 && r.guard.worstPremiumBps > 23, `the worst fill the chain allows is under the cap: ${r.guard.worstPremiumBps}`);
  assert.deepEqual(swaps, [{ owner: WALLET, inputMint: USDC, outputMint: MINTS.NVDAx, amountInRaw: '1000000000', slippageBps: 32 }]); near(r.quote.shares, r.quote.tokens * 1.001701196801074, 1e-9); assert.match(r.warnings[0], /The share can move before the swap lands/);
  // paid with SOL: valued at Coingecko's price of SOL
  const sol = await P.prepareBuy({ sender: WALLET, asset: 'NVDAx', amount: '2', payWith: 'sol', capBps: 25 }); assert.equal(sol.guard.paidUsd, 441); assert.equal(swaps[1].inputMint, WSOL); assert.equal(swaps[1].amountInRaw, '2000000000');
  // Jupiter's own quote is over the cap: nothing is built
  world({ impactBps: 60 }); await assert.rejects(P.prepareBuy({ sender: WALLET, asset: 'NVDAx', amount: '1000', capBps: 25 }), e => e.code === 'OVER_CAP' && e.statusCode === 409 && e.guard.ok === false && e.guard.quotePremiumBps === 49.18 && /fills \+49 bps against the share: the cap is \+25 bps/.test(e.message));
  // a discount is asked for and the quote leaves no room for a swap to land
  const w = world({ impactBps: 3 }); await assert.rejects(P.prepareBuy({ sender: WALLET, asset: 'NVDAx', amount: '1000', capBps: -5 }), e => e.code === 'NO_ROOM' && /2 bps of room/.test(e.message)); assert.equal(w.swaps.length, 0);
  // the gate comes first: a size that moves the price is refused before Jupiter is asked
  await assert.rejects(P.prepareBuy({ sender: WALLET, asset: 'NVDAx', amount: '60000', capBps: 25 }), e => e.code === 'GATE' && e.guard.reasons.some(x => x.code === 'impact'));
  await assert.rejects(P.prepareBuy({ sender: WALLET, asset: 'QUIETx', amount: '10', capBps: 500 }), e => e.code === 'GATE');
  // a thin token ($12,000 on the buy side) may be bought small, and not at a size that moves it: $500 is 4% of that depth
  assert.equal((await P.prepareBuy({ sender: WALLET, asset: 'ANT', amount: '10', capBps: 25 })).guard.ok, true); await assert.rejects(P.prepareBuy({ sender: WALLET, asset: 'ANT', amount: '500', capBps: 500 }), e => e.code === 'GATE' && e.guard.reasons.map(x => x.code).join() === 'impact');
  await assert.rejects(P.prepareBuy({ sender: 'nope', asset: 'NVDAx', amount: '10' }), /sender/); await assert.rejects(P.prepareBuy({ sender: WALLET, asset: 'NVDAx', amount: '10', payWith: 'BONK' }), /USDC, SOL or USDT/); await assert.rejects(P.prepareBuy({ sender: WALLET, asset: 'NVDAx', amount: '-1' }), /amount/);
  // the demo checks the gate and builds nothing
  const demo = await P.prepareBuy({ sender: WALLET, asset: 'NVDAx', amount: '100', capBps: 25 }, { demo: true }); assert.equal(demo.demo, true); assert.equal(demo.transactionBase64, undefined); assert.equal(demo.guard.ok, true); assert.equal(w.swaps.length, 1, 'only the small ANT buy above was built');
});

test('outside the regular session a buy is refused unless the buyer allows the session', async () => {
  world(); clock = (NOW + 2 * 3600) * 1000; // 17:00 in New York: after hours
  await assert.rejects(P.prepareBuy({ sender: WALLET, asset: 'NVDAx', amount: '100', capBps: 25 }), e => e.code === 'GATE' && e.guard.reasons.map(x => x.code).join() === 'session' && /After hours: buying is set to regular session only/.test(e.message));
  const ok = await P.prepareBuy({ sender: WALLET, asset: 'NVDAx', amount: '100', capBps: 25, sessions: 'regular,post' }); assert.equal(ok.guard.ok, true); assert.equal(ok.guard.session, 'post'); assert.match(ok.warnings[1], /After hours/);
  const b = await P.board(); assert.ok(b.rows.find(r => r.symbol === 'NVDAx').flags.some(f => f.code === 'off-hours'));
});

test('a wallet\'s tokenized stocks: tokens, the shares they stand for, the market against par', async () => {
  world(); const w = await P.walletView(WALLET); assert.deepEqual(w.rows.map(r => r.symbol), ['SPYx', 'NVDAx'], 'only what is on the desk, the largest first');
  const n = w.rows[1]; assert.equal(n.tokens, 10); near(n.shares, 10.01701196801074, 1e-9); near(n.marketUsd, 1562.9147859, 1e-6); near(n.parUsd, 10.01701196801074 * 156.194, 1e-6); near(n.gapUsd / n.parUsd * 1e4, -10.7528, 0.001, 'the gap is the premium');
  const s = w.rows[0]; near(s.shares, 2.5 * 1.0105, 1e-9); near(s.gapUsd / s.parUsd * 1e4, -40, 0.001); near(w.totals.gapUsd, n.gapUsd + s.gapUsd, 1e-9); await assert.rejects(P.walletView('nope'), /wallet address/);
  // how much of the wallet they are, by Coingecko's own total of it (the dollars and the SOL count there too), and each one's part of the stocks
  near(w.wallet.totalUsd, 5000.5 + 661.5 + n.marketUsd + s.marketUsd, 1e-6); assert.equal(w.wallet.holdings, 4); near(w.wallet.stocksPct, (n.marketUsd + s.marketUsd) / w.wallet.totalUsd * 100, 0.006); near(n.sharePct + s.sharePct, 100, 0.011); assert.deepEqual([n.change24hPct, s.change24hPct, n.underlyingName, n.issuer], [1.2, 0.3, 'Nvidia Corp', 'xStocks']);
});

test('a wallet: what it made on each token is Coingecko\'s count, and a token it sold out of is listed with what it took', async () => {
  world(); const w = await P.walletView(WALLET); const n = w.rows.find(r => r.symbol === 'NVDAx'), s = w.rows.find(r => r.symbol === 'SPYx');
  assert.deepEqual([n.pnl.avgBuyUsd, n.pnl.avgSellUsd, n.pnl.buys, n.pnl.sells, n.pnl.boughtUsd, n.pnl.soldUsd, n.pnl.realizedUsd], [150.2, 159, 3, 1, 1802.4, 318, 17.6]); near(n.pnl.unrealizedUsd, 10 * (rawOf(UNIVERSE[0]) - 150.2), 1e-9); assert.ok(s.pnl.unrealizedUsd < 0 && s.pnl.realizedUsd === 0);
  assert.deepEqual(w.closed.map(c => [c.symbol, c.underlying, c.realizedUsd, c.unrealizedUsd, c.boughtUsd, c.soldUsd]), [['TSLAx', 'TSLA', -45, null, 1230, 1185]], 'a token of the desk it no longer holds; the memecoin it also traded is nobody\'s business here');
  near(w.totals.realizedUsd, 17.6 - 45, 1e-9); near(w.totals.unrealizedUsd, n.pnl.unrealizedUsd + s.pnl.unrealizedUsd, 1e-9); assert.deepEqual([w.pnl.read, w.pnl.tokens, w.pnl.realizedUsd], [true, 4, 1172.6], 'the wallet\'s own totals are Coingecko\'s, over everything it traded'); assert.deepEqual(w.gaps, []);
  // the PnL refused (a plan that does not carry it): the holdings stand, the figures are absent and a line says why. Never a zero
  world({ fail: p => (p.endsWith('/pnl') ? { status: 403, body: { status: { error_code: 10005, error_message: 'This request is limited to paid plans' } } } : null) }); const no = await P.walletView(WALLET);
  assert.deepEqual(no.rows.map(r => r.pnl), [null, null]); assert.deepEqual([no.closed, no.pnl, no.totals.realizedUsd, no.totals.unrealizedUsd], [[], { read: false }, null, null]); assert.equal(no.gaps.length, 1); assert.match(no.gaps[0], /refuses the wallet's PnL on this server's key .*what it holds is shown, what it made is not/); assert.equal(no.rows.length, 2); assert.equal(no.trades.read, true);
  // the balances are what the view stands on: without them there is no view
  world({ fail: p => (p.endsWith('/balances') ? { status: 403, body: { status: { error_code: 10005, error_message: 'paid plans' } } } : null) }); await assert.rejects(P.walletView(WALLET), e => e.status === 403);
  // a wallet with none of the desk's tokens, and one with nothing at all
  world(); const e = await P.walletView(EMPTY_WALLET); assert.deepEqual([e.rows, e.closed, e.trades.rows, e.totals.marketUsd, e.wallet.holdings, e.wallet.stocksPct], [[], [], [], 0, 0, null]);
});

test('a wallet: its swaps of the week in tokens of the desk, each against the desk\'s own record of that minute', async () => {
  const { calls } = world(); await P.board(); clock += 60_000; await P.board({ force: true }); // the record: a sample at NOW and one a minute later
  const w = await P.walletView(WALLET); const T = w.trades; assert.deepEqual(T.rows.map(t => [t.side, t.symbol, NOW + 60 - t.at]), [['buy', 'NVDAx', 90], ['sell', 'TSLAx', 93_600], ['buy', 'SPYx', 259_200]], 'the newest first; the memecoin, the flagged trade and the one of eight days ago are not in it');
  assert.deepEqual([T.read, T.days, T.swaps, T.more, T.toleranceS], [true, 7, 4, 0, 150]); assert.equal(T.recordFrom, NOW); assert.equal(T.oldestAt, NOW + 60 - 259_200);
  // the buy of a minute and a half ago was made 30 bps above the pool's price, and the pool stood 10.75 bps under the share: about 19 over
  const b = T.rows[0]; near(b.shareUsd, 156.02604757788444 * 1.003, 1e-9); near(b.gapBps, ((1 - 10.7528 / 1e4) * 1.003 - 1) * 1e4, 0.02); assert.equal(b.referenceUsd, 156.194); assert.equal(b.tokens, 4); near(b.usd, 4 * rawOf(UNIVERSE[0]) * 1.003, 0.006); assert.equal(b.session, 'regular'); assert.equal(b.dex, 'raydium-clmm'); assert.equal(b.tx.length, 64);
  // a day ago and three days ago the desk kept no record: the trade shows its price and no gap
  assert.deepEqual(T.rows.slice(1).map(t => [t.gapBps, t.referenceUsd]), [[null, null], [null, null]]); near(T.rows[1].shareUsd, 401.4 * 0.996, 1e-9); near(T.rows[2].shareUsd, 680 * (1 - 0.004) * 1.001, 1e-6, 'a share as the token, whatever the multiplier');
  assert.deepEqual([T.bought.n, T.bought.covered, T.sold.n, T.sold.covered, T.sold.gapBps], [2, 1, 1, 0, null]); near(T.bought.gapBps, b.gapBps, 1e-9); near(T.bought.coveredUsd, b.usd, 0.006); near(T.bought.usd, b.usd + T.rows[2].usd, 0.006);
  // a reading is three requests, kept half a minute, and one wallet of the minute
  const asked = () => calls.filter(c => c.path.includes('/wallets/')).map(c => c.path.split('/').pop()).sort().join(); assert.equal(asked(), 'balances,pnl,trades'); await P.walletView(WALLET); assert.equal(asked(), 'balances,pnl,trades', 'the same wallet again: nothing is asked');
  clock += 31_000; await P.walletView(WALLET); assert.equal(calls.filter(c => c.path.endsWith('/balances')).length, 2, 'and again after PARITY_WALLET_SEC'); assert.deepEqual((await P.status({ withKey: false })).wallets, { available: true, keptSec: 30, perMin: 30, perDay: 1000, readToday: 2, days: 7 }, 'two fresh readings: the one in between was the same wallet inside half a minute');
  // the trades unread: the holdings and the PnL stand, the list is empty and a line says so
  world({ fail: p => (p.endsWith('/trades') && p.includes('/wallets/') ? { status: 500, body: { error: 'boom' } } : null) }); const no = await P.walletView(WALLET); assert.deepEqual([no.trades.read, no.trades.rows, no.trades.swaps, no.rows.length, no.pnl.read], [false, [], null, 2, true]); assert.match(no.gaps[0], /trades could not be read just now/);
});

test('a wallet: the sample nearest a trade, the price a trade paid per share, and the guard on how many wallets are read', async () => {
  world(); await P.board(); clock += 60_000; await P.board({ force: true }); clock += 60_000; await P.board({ force: true });
  assert.equal(P.sampleNear(MINTS.NVDAx, NOW + 20)[0], NOW); assert.equal(P.sampleNear(MINTS.NVDAx, NOW + 45)[0], NOW + 60); assert.equal(P.sampleNear(MINTS.NVDAx, NOW + 200)[0], NOW + 120); assert.equal(P.sampleNear(MINTS.NVDAx, NOW - 150)[0], NOW); assert.equal(P.sampleNear(MINTS.NVDAx, NOW - 151), null, 'two and a half minutes is as far as a sample speaks for a trade');
  assert.equal(P.sampleNear(MINTS.NVDAx, NOW + 271), null); assert.equal(P.sampleNear('NoSuchMint', NOW), null); assert.equal(P.sampleNear(MINTS.NVDAx, NaN), null);
  const b = await P.board(); const sp = b.rows.find(r => r.symbol === 'SPLTx'); // one token is ten shares: a trade at 1,503 dollars a token is 150.30 a share, 20 bps over a share of 150
  const d = P.tradeAgainstDesk(sp, { at: NOW + 60, tokens: 2, priceUsd: 1503, usd: 3006 }); near(d.shareUsd, 150.3, 1e-9); near(d.gapBps, 20, 0.006); assert.equal(d.referenceUsd, 150); assert.equal(d.sampleAt, NOW + 60);
  assert.deepEqual(P.tradeAgainstDesk(sp, { at: NOW + 60, tokens: 2, priceUsd: 150.3, usd: 300.6 }).gapBps, null, 'a price a tenth of the share is a print (or a token counted as a share), not a gap of -90%'); near(P.tradeAgainstDesk(sp, { at: NOW + 60, tokens: 2, priceUsd: null, usd: 3006 }).shareUsd, 150.3, 1e-9, 'without a price, the dollars over the tokens');
  near(P.tradeAgainstDesk(sp, { at: NOW + 60, tokens: 2, priceUsd: 150.3, usd: 3006 }, 'scaled').gapBps, 20, 0.006, 'where Coingecko prices the token per share already, the price is the share\'s as it stands');
  assert.deepEqual(P.paidOver([{ side: 'buy', usd: 100, gapBps: 10 }, { side: 'buy', usd: 300, gapBps: 30 }, { side: 'buy', usd: 50, gapBps: null }, { side: 'sell', usd: 70, gapBps: -5 }], 'buy'), { n: 3, usd: 450, covered: 2, coveredUsd: 400, gapBps: 25 });
  // the server reads so many wallets fresh in a minute and says so past that; a wallet it already read is still answered
  world({ env: { COINGECKO_WALLET_READS: '2' } }); const A = 'So11111111111111111111111111111111111111112', B = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v'; await P.walletView(WALLET); await P.walletView(A);
  await assert.rejects(P.walletView(B), e => e.code === 'WALLET_BUSY' && e.status === 429); assert.equal((await P.walletView(WALLET)).live, true); clock += 61_000; assert.equal((await P.walletView(B)).live, true);
  // what is base58 and no address (an Ethereum address with no 0 in it, a string a byte too long) is refused before it counts as a wallet read
  world({ env: { COINGECKO_WALLET_READS: '1' } }); for (const no of [`x${'a'.repeat(40)}`, 'z'.repeat(44), 'JEKNVnkbo3jma5nREBBJCDoXFVeKkD56V3xKrvRmWxFH']) await assert.rejects(P.walletView(no), e => e.code === 'INPUT' && e.statusCode === 400, no);
  assert.equal(CG.walletGate({ peek: true }).used, 0, 'none of them took the one wallet a minute this server reads'); assert.equal((await P.walletView(WALLET)).live, true);
});

test('when a source is down the desk says so and never invents: stale is labelled, nothing is nothing', async () => {
  // no key: nothing is asked, nothing is shown
  world({ env: { COINGECKO_API_KEY: '' } }); await assert.rejects(P.board(), e => e instanceof CG.CgError && e.code === 'NO_KEY'); const st0 = await P.status(); assert.equal(st0.configured, false); assert.equal(st0.key, null);
  // the directory never answered: there is no universe to show
  world(); P._deps.fetchJson = async () => { throw new Error('datapi.jup.ag did not answer (timeout)'); }; await assert.rejects(P.board(), e => e.code === 'NO_DIRECTORY' && e.statusCode === 503);
  // the directory answered once, then went down: the last list is kept, the references age, and the regular session calls them stale
  world(); let b = await P.board(); assert.equal(b.sources.directory.stale, false); const up = P._deps.fetchJson; P._deps.fetchJson = async () => { throw new Error('datapi.jup.ag answered 502'); };
  clock += 400_000; b = await P.board({ force: true }); assert.equal(b.sources.directory.stale, true); assert.match(b.sources.directory.error, /502/); const n = rowOf(b, 'NVDAx'); assert.equal(n.reference.ageS, 436); assert.ok(n.flags.some(f => f.code === 'stale-reference')); assert.equal(C.gate(n, { sizeUsd: 10, capBps: 500, session: b.session }).ok, false);
  P._deps.fetchJson = up;
  // Coingecko went down after a good answer: the last figures are shown as stale and are not buyable; with no earlier answer there is no board
  world(); await P.board(); CG._deps.fetch = async () => ({ ok: false, status: 500, statusText: '500', headers: { get: () => null }, text: async () => 'boom' }); clock += 60_000; b = await P.board({ force: true });
  assert.equal(b.sources.coingecko.stale, true); assert.ok(rowOf(b, 'NVDAx').flags.some(f => f.code === 'stale-data')); assert.equal(C.gate(rowOf(b, 'NVDAx'), { sizeUsd: 10, capBps: 500, session: b.session }).ok, false);
  world({ fail: p => (p.includes('/tokens/multi/') ? { status: 500, body: 'boom' } : null) }); await assert.rejects(P.board(), /Coingecko answered 500/);
  // a restart while the directory is down: the copy on disk is the universe
  world(); await P.board(); const dir = tmp; P._reset(); P._deps.dataDir = () => dir; P._deps.fetchJson = async () => { throw new Error('datapi.jup.ag answered 502'); }; b = await P.board(); assert.equal(b.rows.length, 6); assert.equal(b.sources.directory.stale, true); assert.equal((await P.status()).sources.directory.fromDisk, true);
});

test('the history is what the desk itself saw, and the status never carries the key', async () => {
  world(); await P.board(); clock += 30_000; await P.board({ force: true }); clock += 30_000; await P.board({ force: true }); clock += 60_000; await P.board({ force: true });
  const h = P.historyOf(MINTS.NVDAx); assert.equal(h.length, 3, 'one sample a minute at most'); assert.deepEqual(h[0], [NOW, -10.75, 156.026, 156.194, 1.001701196801074], 'the gap, a share as the token, the share, and the shares one token stood for'); assert.equal(h[2][0], NOW + 120);
  const st = await P.status(); assert.equal(st.configured, true); assert.equal(st.plan, 'pro'); assert.equal(st.host, 'pro-api.coingecko.com'); assert.equal(st.key.plan, 'Analyst'); assert.equal(st.key.remainingThisMonth, 498_766); assert.equal(st.board.tokens, 6); assert.equal(st.basis.basis, 'raw'); assert.equal(st.sampler.tokensWithHistory, 6); assert.ok(st.usage.calls > 0);
  assert.ok(!JSON.stringify(st).includes(KEY)); assert.ok(!JSON.stringify(await P.assetDetail('NVDAx')).includes(KEY));
  // the configuration is read strictly
  const c = P.parityConfig({ PARITY_MAX_ASSETS: '9999', PARITY_BOARD_SEC: '1', PARITY_HOLIDAYS: '2027-09-06, nonsense', PARITY_RPC_URL: 'off', SOLANA_RPC_URL: 'https://rpc.example' }); assert.deepEqual([c.maxAssets, c.boardMs, c.rpc, c.calendar.closed], [400, 5000, null, ['2027-09-06']]);
  assert.equal(P.parityConfig({ SOLANA_RPC_URL: 'https://rpc.example' }).rpc, ''); assert.equal(P.parityConfig({}).rpc, 'https://api.mainnet-beta.solana.com'); assert.equal(P.parityConfig({}).calendar.closed.length, 10);
  assert.equal(P.findRow((await P.board()).rows, '$nvdax').symbol, 'NVDAx'); assert.equal(P.findRow((await P.board()).rows, ''), null);
});

test('without a key, sizing and the guarded buy say the desk is not live, not that a token "cannot be valued"', async () => {
  world({ env: { COINGECKO_API_KEY: '' } });
  await assert.rejects(P.sizeFor({ asset: 'NVDAx', amount: '100', payWith: 'USDC' }), e => e instanceof CG.CgError && e.code === 'NO_KEY'); await assert.rejects(P.sizeFor({ asset: 'NVDAx', usd: 100 }), e => e.code === 'NO_KEY');
  await assert.rejects(P.prepareBuy({ sender: WALLET, asset: 'NVDAx', amount: '100' }), e => e.code === 'NO_KEY' && !e.guard); assert.equal(await P.payPriceUsd(USDC), null, 'a price that cannot be read is null, never a guess');
});

// ---------------------------------------------------------------- 🧲 the movers (Coingecko's megafilter for coins, laid over the desk)
const megaCalls = calls => calls.filter(c => c.path === '/coins/megafilter').map(c => Object.fromEntries(new URLSearchParams(c.query)));
test('the movers: the megafilter orders the tokenized stocks on Solana by their move, both ways, and each is laid over the desk', async () => {
  const { calls } = world(); const v = await P.movers();
  // two requests to the megafilter, one each way: the category, the chain, the least volume, the window as the filter and as the order
  const common = { vs_currency: 'usd', asset_platform_id: 'solana', category: 'tokenized-stock', volume_usd_min: '10000', price_change_percentage_duration: '24h', price_change_percentage: '1h,24h,7d,30d' };
  assert.deepEqual(megaCalls(calls), [{ ...common, price_change_percentage_min: '0.01', order: 'price_change_percentage_24h_desc' }, { ...common, price_change_percentage_max: '-0.01', order: 'price_change_percentage_24h_asc' }]);
  assert.deepEqual([v.live, v.available, v.window, v.category, v.categories, v.minVolumeUsd, v.windows, v.volumes, v.source, v.stale, v.at, v.boardAt, v.session.id], [true, true, '24h', 'tokenized-stock', ['tokenized-stock'], 10_000, ['1h', '24h', '7d', '30d'], [0, 10_000, 100_000, 1_000_000], 'Coingecko megafilter (coins)', false, NOW, NOW, 'regular']);
  assert.deepEqual([v.up.total, v.down.total, v.up.more, v.down.more, v.up.read, v.down.read, v.up.onDesk, v.down.onDesk, v.perSide], [3, 3, false, false, 3, 3, 3, 2, 20]); assert.deepEqual(v.down.rows.map(r => r.rank), [1, 2, 3]); assert.deepEqual(v.up.rows.map(r => [r.symbol, r.movePct]), [['ANT', 7.5], ['NVDAx', 2.4], ['SPYx', 0.4]], 'the biggest rise first'); assert.deepEqual(v.down.rows.map(r => [r.symbol, r.movePct]), [['TSLAx', -3.8], ['TSLAON', -3.5], ['SPLTx', -1.1]], 'the biggest fall first');
  // a mover the desk carries: Coingecko's move, market cap and volume on every venue, and the desk's own gap, level, depth and Solana volume beside them
  const n = v.up.rows[1]; assert.deepEqual(n, { id: 'nvda-xstock', rank: 2, symbol: 'NVDAx', name: 'NVIDIA xStock', image: 'https://static.example/NVDAx.webp', mint: MINTS.NVDAx, movePct: 2.4, changePct: { '1h': 0.3, '24h': 2.4, '7d': 5.1, '30d': 11.5 }, priceUsd: 156.29147859090816, marketCapUsd: 210_000_000, volume24hUsd: 41_000_000,
    desk: { symbol: 'NVDAx', underlying: 'NVDA', underlyingName: 'Nvidia Corp', issuer: 'xStocks', premiumBps: -10.75, level: 'ok', flag: 'multiplier-pending', buy50Usd: 8300, poolsVolume24hUsd: 18_128_783, shareUsd: 156.02604757788444, referenceUsd: 156.194, then: null, gapChangeBps: null, shareMovePct: null } });
  assert.deepEqual(v.up.rows[0].changePct, { '1h': 1.1, '24h': 7.5, '7d': 14 }, 'a window Coingecko has no figure for is absent, never zero'); assert.deepEqual([v.up.rows[0].desk.level, v.up.rows[0].desk.flag, v.up.rows[0].desk.premiumBps], ['caution', 'thin', -8]);
  // tokens/multi names no coin for SPYx, so it is tied to the desk through Coingecko's list of coins: one request
  assert.equal(calls.filter(c => c.path === '/coins/list').length, 1); assert.deepEqual([v.up.rows[2].mint, v.up.rows[2].desk.symbol, v.up.rows[2].desk.premiumBps], [MINTS.SPYx, 'SPYx', -40]);
  // a coin Coingecko lists in the category on Solana that the desk does not carry: in its place in the order, with its mint, and no gap
  const off = v.down.rows[1]; assert.deepEqual([off.id, off.symbol, off.name, off.mint, off.desk, off.marketCapUsd, off.volume24hUsd, off.image], ['tesla-ondo', 'TSLAON', 'Tesla (Ondo Tokenized Stock)', MINTS.TSLAon, null, 30_000_000, 5_000_000, 'https://static.example/tesla-ondo.png']);
  assert.deepEqual(v.counts, { onDesk: 5, offDesk: 1, desk: 6 }); assert.deepEqual(v.gaps, []); assert.ok(P.logoUrls().includes('https://static.example/tesla-ondo.png'), 'its picture is named to the logo route');
  assert.ok(![...v.up.rows, ...v.down.rows].some(r => r.id === OTHER_STOCKS[1].cg || r.id === OTHER_STOCKS[2].cg || r.symbol === 'QUIETx'), 'not a stock on another chain, not a coin of another category, not a token nobody traded');
  assert.ok(!JSON.stringify(v).includes(KEY)); assert.equal(v.attribution.text, 'Powered by Coingecko API');
  // the same page again inside two minutes costs nothing at Coingecko
  const before = calls.length; await P.movers({ window: '24h', minVolumeUsd: 10_000, category: 'tokenized-stock' }); assert.equal(calls.length, before);
  // another window, and no floor on the volume: the token nobody traded did not move over 7 days, so it is still not listed; one that moved by less than a hundredth of a percent is on neither side
  const w = await P.movers({ window: '7d', minVolumeUsd: 0 }); assert.deepEqual([w.up.rows.map(r => r.symbol), w.down.rows.map(r => r.symbol), w.up.total, w.down.total], [['ANT', 'NVDAx', 'SPYx', 'SPLTx'], ['TSLAx', 'TSLAON'], 4, 2]); assert.equal(megaCalls(calls).at(-1).volume_usd_min, undefined); assert.equal(megaCalls(calls).at(-1).order, 'price_change_percentage_7d_asc');
  const m = await P.movers({ window: '30d', minVolumeUsd: '1000000' }); assert.deepEqual([m.up.rows.map(r => [r.symbol, r.movePct]), m.down.rows, m.down.total, m.counts], [[['NVDAx', 11.5], ['TSLAON', 6.3], ['TSLAx', 6], ['SPYx', 2.8]], [], 0, { onDesk: 3, offDesk: 1, desk: 6 }]);
  const f = await P.movers({ window: '14d' }); assert.equal(megaCalls(calls).at(-1).price_change_percentage, '1h,24h,7d,14d,30d', 'the window asked for comes back even when it is not one the page carries by default'); assert.deepEqual(f.up.rows.map(r => [r.symbol, r.movePct]), [['ANT', 20], ['NVDAx', 3], ['SPYx', 1.9]]);
  assert.deepEqual((await P.status({ withKey: false })).movers, { available: true, categories: ['tokenized-stock'], everySec: 120, tied: 5 });
});

test('the movers beside the desk\'s own record: what the share did over the window, and the gap the token started from', async () => {
  const uni = UNIVERSE.map(u => ({ ...u })); world({ universe: uni }); await P.board(); // the desk samples every token: TSLAx stands 35 bps over a share at $400
  clock += 86_400_000; const tsla = uni.find(u => u.sym === 'TSLAx'); tsla.stock = 383.2; tsla.premiumBps = 76.9; // a day on, the share is 4.2% lower and the token 3.8% lower: the gap took the difference
  const v = await P.movers({ window: '24h' }); const row = v.down.rows.find(r => r.symbol === 'TSLAx'); assert.equal(v.boardAt, NOW + 86_400); assert.equal(row.movePct, -3.8, 'the token\'s move is Coingecko\'s');
  assert.deepEqual([row.desk.premiumBps, row.desk.then, row.desk.gapChangeBps, row.desk.shareMovePct, row.desk.referenceUsd], [76.9, { at: NOW, premiumBps: 35, referenceUsd: 400 }, 41.9, -4.2, 383.2], 'the share\'s move and the gap\'s are the desk\'s own record');
  const spy = v.up.rows.find(r => r.symbol === 'SPYx'); assert.deepEqual([spy.desk.then.premiumBps, spy.desk.gapChangeBps, spy.desk.shareMovePct], [-40, 0, 0], 'a share that did not move, and a gap that stayed');
  assert.equal(v.down.rows.find(r => r.symbol === 'TSLAON').desk, null);
  // the record holds two moments a day apart: it says nothing about the last hour, and nothing about a week
  for (const w of ['1h', '7d', '30d']) { const x = await P.movers({ window: w, minVolumeUsd: 0 }); for (const r of [...x.up.rows, ...x.down.rows]) if (r.desk) assert.deepEqual([r.desk.then, r.desk.gapChangeBps, r.desk.shareMovePct], [null, null, null], `${w} ${r.symbol}`); }
  // the sample nearest to one window ago, and only within a tenth of the window
  assert.deepEqual(P.standingThen(MINTS.TSLAx, 86_400, NOW + 86_400), { at: NOW, premiumBps: 35, shareUsd: 401.4, referenceUsd: 400, multiplier: 1 }); assert.equal(P.standingThen(MINTS.TSLAx, 86_400, NOW + 86_400 + 9000), null, 'two and a half hours off a day is too far'); assert.ok(P.standingThen(MINTS.TSLAx, 86_400, NOW + 86_400 + 8000));
  assert.equal(P.standingThen(MINTS.TSLAx, 3600, NOW + 86_400), null); assert.equal(P.standingThen('NoSuchMint', 86_400, NOW + 86_400), null); assert.equal(P.standingThen(MINTS.TSLAx, 0, NOW), null);
});

test('the movers say what they cannot do: a Demo key, a key or a category Coingecko refuses, the list of coins down, what is not a window', async () => {
  // a Demo key: the megafilter is a paid plan's endpoint. Nothing is asked, not even the board, and the answer says which plan
  let w = world({ env: { COINGECKO_API_PLAN: 'demo' } }); let v = await P.movers(); assert.deepEqual([v.live, v.available, v.code, v.window, v.up], [true, false, 'PLAN', '24h', undefined]); assert.match(v.reason, /megafilter for coins, which only a paid plan carries \(Analyst and above\)/); assert.equal(w.calls.length, 0); assert.deepEqual((await P.status({ withKey: false })).movers.available, false);
  // a paid key Coingecko still refuses for it: the same answer with Coingecko's words, never the key
  w = world({ fail: p => (p === '/coins/megafilter' ? { status: 403, body: { status: { error_code: 10005, error_message: `not for this plan ${KEY}` } } } : null) }); v = await P.movers(); assert.deepEqual([v.available, v.code], [false, 'PLAN']); assert.match(v.reason, /Coingecko refused this server's key for the megafilter/); assert.ok(!v.reason.includes(KEY));
  // a category Coingecko does not take: said as that, with the setting that names the categories
  w = world({ fail: p => (p === '/coins/megafilter' ? { status: 400, body: { error: 'invalid category' } } : null) }); v = await P.movers(); assert.deepEqual([v.available, v.code], [false, 'SCREEN']); assert.match(v.reason, /did not take the screen for the category "tokenized-stock".*PARITY_MOVERS_CATEGORIES/);
  // Coingecko down for the megafilter: an error (the route answers "not live" with it), never two empty lists
  world({ fail: p => (p === '/coins/megafilter' ? { status: 500, body: { error: 'boom' } } : null) }); await assert.rejects(() => P.movers(), e => e instanceof CG.CgError && e.status === 500);
  // the list of coins cannot be read: the movers the board's own read names are still tied; the others are shown without a gap, and the answer says how many
  w = world({ fail: p => (p === '/coins/list' ? { status: 503, body: { error: 'down' } } : null) }); v = await P.movers(); assert.equal(v.available, true); assert.deepEqual(v.up.rows.map(r => [r.symbol, Boolean(r.desk), r.mint]), [['ANT', true, MINTS.ANT], ['NVDAx', true, MINTS.NVDAx], ['SPYX', false, '']]); assert.deepEqual(v.counts, { onDesk: 4, offDesk: 2, desk: 6 });
  assert.equal(v.gaps.length, 1); assert.match(v.gaps[0], /^Coingecko's list of coins could not be read just now \(.+\): 2 movers could not be matched to the desk and are shown without a gap\.$/); assert.ok(!v.gaps[0].includes(KEY));
  // more than one category is a setting, and only a category of the setting is asked for
  w = world({ env: { PARITY_MOVERS_CATEGORIES: ' Tokenized-Stock, xstocks-ecosystem ,bad id,, xstocks-ecosystem' } }); assert.deepEqual(P.parityConfig().moversCategories, ['tokenized-stock', 'xstocks-ecosystem']); v = await P.movers({ category: 'xstocks-ecosystem' });
  assert.deepEqual([v.category, v.categories, v.up.rows.map(r => r.symbol), v.down.rows.map(r => r.symbol), v.counts.offDesk], ['xstocks-ecosystem', ['tokenized-stock', 'xstocks-ecosystem'], ['NVDAx', 'SPYx'], ['TSLAx', 'SPLTx'], 0]); assert.equal(megaCalls(w.calls)[0].category, 'xstocks-ecosystem');
  await assert.rejects(() => P.movers({ category: 'solana-meme-coins' }), e => e.statusCode === 400 && e.code === 'BAD_CATEGORY' && /category: one of tokenized-stock, xstocks-ecosystem/.test(e.message));
  await assert.rejects(() => P.movers({ window: '2d' }), e => e.statusCode === 400 && e.code === 'BAD_WINDOW' && /window: one of 1h, 24h, 7d, 14d, 30d/.test(e.message)); for (const bad of ['lots', '-5', 'NaN', '5000', 12_345]) await assert.rejects(() => P.movers({ minVolumeUsd: bad }), e => e.statusCode === 400 && e.code === 'BAD_VOLUME' && /min_volume: one of 0, 10000, 100000, 1000000/.test(e.message), String(bad)); /* a floor is one of four: a free number would be a request to Coingecko for every value a visitor types */
  assert.equal(megaCalls(w.calls).length, 2, 'what is not a window, a category or an amount is refused before a request is spent');
  world({ env: { COINGECKO_API_KEY: '' } }); await assert.rejects(() => P.movers(), e => e instanceof CG.CgError && e.code === 'NO_KEY');
  assert.equal(P.parityConfig({}).moversMs, 120_000); assert.equal(P.parityConfig({ PARITY_MOVERS_SEC: '5' }).moversMs, 30_000); assert.deepEqual(P.parityConfig({}).moversCategories, ['tokenized-stock']);
});

test('the movers and a split: the share\'s move is what the shares one token stands for did, and a figure that does not fit the row is withheld', async () => {
  // SPLTx is 10 shares a token at $150 a share. A day on the company has split one for two: the share reads $74.25 (down 1% in truth), the token stands for 20 shares,
  // and the token itself is down 1.1% as Coingecko says. Read off the reference alone the share "fell 50.5%"
  const uni = UNIVERSE.map(u => ({ ...u })); world({ universe: uni }); await P.board(); clock += 86_400_000; const x = uni.find(u => u.sym === 'SPLTx'); x.stock = 74.25; x.m = 20; x.premiumBps = 2;
  const accounts = P._deps.accounts; P._deps.accounts = async mints => mints.map(m => { const u = uni.find(z => MINTS[z.sym] === m); return u ? mintAccount(u) : null; }); // the chain now says 20
  const v = await P.movers({ window: '24h' }); P._deps.accounts = accounts; const row = v.down.rows.find(r => r.symbol === 'SPLTx'); assert.equal(row.movePct, -1.1);
  assert.deepEqual([row.desk.premiumBps, row.desk.then.premiumBps, row.desk.gapChangeBps, row.desk.referenceUsd, row.desk.then.referenceUsd], [2, 12, -10, 74.25, 150]); assert.equal(row.desk.shareMovePct, -1, 'twenty shares at $74.25 against ten at $150: down 1%, not down 50.5%');
  // the same day, read from a sample that kept no multiplier (one taken before the desk kept them): the reference alone says -50.5%, which the token's move and the gap's change cannot add up to, so nothing is said
  const pts = P.historyOf(MINTS.SPLTx); pts[0].length = 4; const again = await P.movers({ window: '24h' }); const old = again.down.rows.find(r => r.symbol === 'SPLTx'); assert.deepEqual([old.desk.shareMovePct, old.desk.then.premiumBps, old.desk.gapChangeBps], [null, 12, -10], 'withheld, and the gap it started from still stands');
  // the rule by itself: a share's move is kept when the token's move and the gap's change add up to it, within three points and a fifth of the token's move
  const r = (ref, bps, m = 1) => ({ reference: { usd: ref }, premiumBps: bps, multiplier: { value: m } }); const t = (ref, bps, m = 1) => ({ referenceUsd: ref, premiumBps: bps, multiplier: m });
  assert.equal(P.shareMove(r(383.2, 76.9), t(400, 35), -3.8), -4.2); assert.equal(P.shareMove(r(102, 0), t(100, 0), 2), 2); assert.equal(P.shareMove(r(8.5645, 75.31), t(1, -67.97, null), -11.63711), null, 'a reference that reads eight and a half times itself beside a token that fell 12%');
  assert.equal(P.shareMove(r(0.85645, 75.31, 1), t(1, -67.97, 10), -11.63711), null, 'and with a multiplier that says the opposite of what happened'); assert.equal(P.shareMove(r(8.5645, 75.31, 0.1), t(1, -67.97, 1), -11.63711), -14.35, 'one for ten, known from the mint: the shares a token stands for fell 14.4%');
  assert.equal(P.shareMove(r(104, 0), t(100, 0), -1), null, 'four points up beside a token that fell one, at an unchanged gap: a bad print, not a move'); assert.equal(P.shareMove(r(70, 300), t(100, 0), -30), -30, 'a large move keeps its own room');
  for (const [row, then, move] of [[r(100, 0), null, 1], [r(100, 0), t(0, 0), 1], [{ reference: null, premiumBps: null, multiplier: { value: 1 } }, t(100, 0), 1], [r(100, null), t(100, 0), 1], [r(100, 0), t(100, 0), null]]) assert.equal(P.shareMove(row, then, move), null);
});

test('the movers are read on until the desk has something to say: three pages a side at most, the desk\'s tokens counted, a page that fails said', async () => {
  // Coingecko lists far more tokenized stocks than the desk carries: here 45 that rose more than anything on the desk, none of them in the directory
  const extra = n => Array.from({ length: n }, (_, i) => ({ sym: `XTR${String(i + 1).padStart(2, '0')}on`, name: `Extra ${i + 1} (another issuer)`, issuer: 'ondo', under: `XTR${String(i + 1).padStart(2, '0')}`, underName: `Extra ${i + 1}`, decimals: 8, stock: 10, premiumBps: 0, m: 1, vol: 0, pools: [], coin: { mc: 1_000_000, vol: 200_000, ch: { '1h': 0.1, '24h': 50 - i * 0.5, '7d': 1, '14d': 1, '30d': 1 } } }));
  let w = world({ universe: [...UNIVERSE, ...extra(45)], listed: UNIVERSE }); let v = await P.movers();
  assert.deepEqual([v.up.total, v.up.read, v.up.onDesk, v.up.more, v.down.read, v.down.onDesk], [48, 48, 3, false, 3, 2], 'all three pages of the risers were read, and the fallers needed one');
  assert.deepEqual(megaCalls(w.calls).map(c => [/_desc$/.test(c.order) ? 'up' : 'down', c.page || '1']).sort(), [['down', '1'], ['up', '1'], ['up', '2'], ['up', '3']]);
  assert.deepEqual(v.up.rows.filter(r => r.desk).map(r => [r.symbol, r.rank]), [['ANT', 46], ['NVDAx', 47], ['SPYx', 48]], 'each keeps its place in Coingecko\'s order'); assert.deepEqual([v.up.rows[0].symbol, v.up.rows[0].rank, v.up.rows[0].desk, v.up.rows[0].mint], ['XTR01ON', 1, null, '']);
  assert.deepEqual(v.counts, { onDesk: 5, offDesk: 46, desk: 6 }); assert.deepEqual(v.gaps, []);
  // a side that already holds twenty of the desk's tokens is not read on, and no side is read past three pages
  w = world({ universe: [...UNIVERSE, ...extra(70)], listed: UNIVERSE }); v = await P.movers(); assert.deepEqual([v.up.total, v.up.read, v.up.onDesk, v.up.more], [73, 60, 0, true]); assert.equal(megaCalls(w.calls).filter(c => /_desc$/.test(c.order)).length, 3);
  const many = extra(30).map(u => ({ ...u, sym: u.sym.replace('on', 'x'), vol: 50_000, pools: [['orca', 50_000, 50_000, 0, 60, 0.3]] })); const listedToo = [...UNIVERSE, ...many]; many.forEach((u, i) => { MINTS[u.sym] = `Many${'ABCDEFGHJKLMNPQRSTUVWXYZabcdefgh'[i]}`.padEnd(44, '1'); }); try { /* made-up mints, in the alphabet a mint is written in */
    w = world({ universe: listedToo }); v = await P.movers(); assert.deepEqual([v.up.total, v.up.read, v.up.onDesk], [33, 20, 20], 'twenty of the desk\'s own on the first page: nothing more is asked'); assert.equal(megaCalls(w.calls).filter(c => /_desc$/.test(c.order)).length, 1);
  } finally { for (const u of many) delete MINTS[u.sym]; }
  // the second page cannot be read: the side ends where it stands, and the answer says so
  w = world({ universe: [...UNIVERSE, ...extra(45)], listed: UNIVERSE, fail: (p, u) => (p === '/coins/megafilter' && u.searchParams.get('page') === '2' ? { status: 500, body: { error: 'boom' } } : null) }); v = await P.movers();
  assert.deepEqual([v.available, v.up.read, v.up.onDesk, v.up.more], [true, 20, 0, true]); assert.equal(v.gaps.length, 1); assert.match(v.gaps[0], /^Coingecko could not be asked for more than the first 20 tokens that rose \(.+\)\.$/); assert.ok(!v.gaps[0].includes(KEY));
});
