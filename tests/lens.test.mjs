// 🔎 Lens, offline: what a scan turns into, how Coingecko's holders, first trades and liquidity events are read, where each finding's
// level turns, and that a reading with a hole in it is never called clean. The upstream is tests/helpers/lens-fixtures.mjs (hand-written
// answers in Coingecko's shapes; nothing here is market data), the chain is a stand-in, and no request leaves the process.
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import * as CG from '../solana/coingecko.mjs';
import * as L from '../solana/lens.mjs';
import { fakeFetch, KEY, MINTS, POOLS, NOW, UNIVERSE, OTHER_COINS, CATEGORIES, USDC, WSOL, addr, pda, byId, chainOf, tradesOf } from './helpers/lens-fixtures.mjs';

const calls = []; let clock = NOW * 1000; let env = {};
function setup({ fail = null, rpc = true, e = {}, universe = UNIVERSE } = {}) {
  calls.length = 0; clock = NOW * 1000; env = { COINGECKO_API_KEY: KEY, COINGECKO_API_BASE: 'https://fixture.test/api/v3', ...e }; CG.cgReset(); L.lensReset();
  CG._deps.env = () => env; CG._deps.now = () => clock; CG._deps.sleep = async ms => { clock += ms; }; CG._deps.fetch = fakeFetch({ calls, fail, universe, now: () => Math.floor(clock / 1000) });
  L._deps.env = () => env; L._deps.now = () => clock; L._deps.hasRpc = async () => rpc; L._deps.chain = async mint => { const u = universe.find(x => x.mint === mint); if (!u) throw new Error('no mint account'); return chainOf(u); }; L._deps.owners = async list => new Map(list.map(a => [a, { program: '', tokenOwner: '' }]));
}
const paths = () => calls.map(c => c.path.replace(/[1-9A-HJ-NP-Za-km-z]{32,44}/g, 'A'));
/* Two tests hold this code against Ember's own modules (the addresses the SDKs derive, the demo's coins). Here they always run. A copy
   of these files that stands without Ember (the Seeker app's backend/, see scripts/lens-mirror.mjs) has nothing to hold them against. */
const withoutEmber = !existsSync(new URL('../solana/authorities.mjs', import.meta.url)) && 'held against Ember\'s own modules: it runs in the Ember repository';
const finding = (v, id) => v.findings.find(f => f.id === id);

test('what a camera, a clipboard or a share hands over becomes something to look up', () => {
  const M = MINTS.RUGGY, P = POOLS['RUGGY-pool']; const k = s => { const r = L.parseScan(s); return [r.kind, r.address || r.id || r.query || '', r.hint || '']; };
  assert.deepEqual(k(M), ['address', M, '']); assert.deepEqual(k(`  ${M}\n`), ['address', M, '']);
  assert.deepEqual(k(`https://pump.fun/coin/${M}`), ['address', M, 'mint']); assert.deepEqual(k(`https://birdeye.so/solana/token/${M}?chain=solana`), ['address', M, 'mint']); assert.deepEqual(k(`https://solscan.io/token/${M}`), ['address', M, 'mint']); assert.deepEqual(k(`https://embercurve.fun/t/${M}`), ['address', M, 'mint']);
  assert.deepEqual(k(`https://www.geckoterminal.com/solana/pools/${P}?utm_source=x`), ['address', P, 'pool']); assert.deepEqual(k(`https://photon-sol.tinyastro.io/en/lp/${P}`), ['address', P, 'pool']); assert.deepEqual(k(`https://dexscreener.com/solana/${P}`), ['address', P, ''], 'a DEX Screener address is a pair or a token: both are tried');
  assert.deepEqual(k(`https://jup.ag/swap/SOL-${M}`), ['address', M, 'mint']); assert.deepEqual(k(`https://jup.ag/swap/${WSOL}-${M}`), ['address', M, 'mint'], 'of a pair in one link, the side that is not what coins are priced in'); assert.deepEqual(k(`https://jup.ag/swap/${M}-${USDC}`), ['address', M, 'mint']);
  assert.deepEqual(k(`raydium.io/swap/?inputMint=sol&outputMint=${M}`), ['address', M, 'mint'], 'a link without its scheme, the token in the query');
  assert.deepEqual(k(`solana:${addr('shop')}?amount=5&spl-token=${M}&label=Shop`), ['address', M, 'mint'], 'Solana Pay: the token asked for'); assert.equal(L.parseScan(`solana:${addr('shop')}?amount=1`).kind, 'none');
  assert.deepEqual(k(`gm, CA: ${M} send it`), ['address', M, '']); assert.deepEqual(k('https://www.coingecko.com/en/coins/solid-coin'), ['coin', 'solid-coin', '']); assert.deepEqual(k('$RUGGY'), ['search', 'RUGGY', '']); assert.deepEqual(k('Ruggy Dog'), ['search', 'Ruggy Dog', '']);
  // a transaction signature is 87 or 88 characters of the same alphabet: no address is cut out of the middle of one
  const sig = '5VERv8NMvzbJMEkV8xnrLkEaWRtSz9CosKDYjCJjBRnbJLgp8uirBgmQpjKhoR4tjF3ZpRzrFmBV6UjKdiSZkQUW'; assert.equal(L.parseScan(`https://solscan.io/tx/${sig}`).kind, 'none'); assert.equal(L.parseScan(sig).kind, 'none');
  for (const s of ['', '   ', 'https://x.com/someone/status/1', 'hello!!', 'x'.repeat(41)]) { const r = L.parseScan(s); assert.equal(r.kind, 'none', s); assert.ok(r.reason.length > 20); }
  assert.equal(L.isAddress(M), true); assert.equal(L.isAddress('DemoMint000000000000000000000000000000000092'), false); assert.equal(L.isAddress(M.slice(0, 30)), false);
});

test('Coingecko\'s holders, pool and search come out as flat rows; a token on the quote side of its pool reads its buys and sells the right way round', async () => {
  setup(); const h = await CG.topHolders(MINTS.RUGGY, { holders: 40, pnl: true }); assert.equal(h.holders.length, 12); assert.deepEqual([h.holders[0].rank, h.holders[0].address, h.holders[0].pct, h.holders[0].label, h.holders[0].realizedUsd], [1, POOLS['RUGGY-pool'], 18, '', null], 'a figure Coingecko did not send is null, not zero');
  assert.deepEqual([h.holders[1].address, h.holders[1].pct, h.holders[1].realizedUsd, h.holders[1].unrealizedUsd, h.holders[1].buys], [addr('RUGGY-dev'), 12.4, 900, 14_000, 4]); assert.equal(h.updatedAt, NOW - 300); assert.match(calls[0].query, /holders=40/); assert.match(calls[0].query, /include_pnl_details=true/);
  assert.match((await CG.topHolders(MINTS.RUGGY, { holders: 500 }), calls[1].query), /holders=50/, 'never more than Coingecko serves');
  const d = await CG.poolDetail(POOLS['RUGGY-pool'], '', { quotes: L.QUOTES }); assert.deepEqual([d.pool.token.symbol, d.pool.other.symbol, d.pool.dexName, d.pool.lockedPct, d.pool.feePct, d.pool.buyUsd.h1, d.pool.sellUsd.h1, d.pool.side], ['RUGGY', 'SOL', 'PumpSwap', 0, 0.3, 4000, 13_000, 'base']);
  // the same pool resource seen from its quote: what was bought of the base was sold of the quote
  const res = { id: 'solana_P', type: 'pool', attributes: { address: 'P', base_token_price_usd: '2', quote_token_price_usd: '5', reserve_in_usd: '10', buy_volume_usd: { h1: '70' }, sell_volume_usd: { h1: '30' }, transactions: { h1: { buys: 7, sells: 3, buyers: 6, sellers: 2 } } }, relationships: { base_token: { data: { id: 'solana_B' } }, quote_token: { data: { id: 'solana_Q' } } } };
  const asQuote = CG.poolRow(res, 'Q'), asBase = CG.poolRow(res, 'B'); assert.deepEqual([asBase.buyUsd.h1, asBase.sellUsd.h1, asQuote.buyUsd.h1, asQuote.sellUsd.h1, asQuote.priceUsd], [70, 30, 30, 70, 5]); assert.deepEqual(CG.txForToken(asQuote).h1, { buys: 3, sells: 7, buyers: 2, sellers: 6 }); assert.deepEqual(CG.txForToken(asBase).h1, { buys: 7, sells: 3, buyers: 6, sellers: 2 });
  assert.equal(CG.poolRow({ attributes: {} }).buyUsd, null, 'no breakdown sent: null, not a row of nulls'); assert.deepEqual(CG.launchpadOf({ graduation_percentage: 62.5, completed: false, completed_at: null }), { graduationPct: 62.5, completed: false, completedAt: null, migratedPool: '' }); assert.equal(CG.launchpadOf(undefined), null);
  const s = await CG.searchPools('twin', { quotes: L.QUOTES }); assert.deepEqual(s.pools.map(p => [p.token.name, p.other.symbol, p.dexName]), [['Twin One', 'SOL', 'PumpSwap'], ['Twin Two', 'USDC', 'Orca']]);
  assert.deepEqual(await CG.coinSolanaMint('Solid-Coin').then(c => [c.mint, c.symbol]), [MINTS.SOLID, 'SOLID']); assert.equal((await CG.coinSolanaMint('bitcoin')).mint, '');
  const info = await CG.tokenInfo(MINTS.CURVY); assert.deepEqual([info.developer, info.developerPct, info.launchpad.graduationPct, info.launchpad.completed, info.honeypot], [addr('CURVY-dev'), 0, 62.5, false, false]);
});

test('a token\'s first trades: whole minutes, never ahead of the clock, every page of the cursor, oldest first', async () => {
  setup(); const opened = NOW - 5 * 3600; const r = await CG.tokenTradesRange(MINTS.RUGGY, { from: opened + 7, to: opened + 100 });
  assert.match(decodeURIComponent(calls[0].query), /from=2026-12-04T15:00/); assert.match(decodeURIComponent(calls[0].query), /to=2026-12-04T15:02/, 'from is rounded down to its minute, to up'); assert.match(calls[0].query, /per_page=300/);
  assert.deepEqual([r.trades.length, r.complete, r.order, r.from, r.to], [13, true, 'desc', opened, opened + 120]); assert.deepEqual(r.trades.map(t => t.block - 470_000_000), [0, 0, 0, 0, 0, 2, 3, 6, 14, 40, 95, 130, 260], 'oldest first, whatever order they came in');
  assert.deepEqual(r.trades.slice(0, 5).map(t => t.seq), [0, 1, 2, 3, 4], 'inside one block, in the order of the trade ids'); assert.deepEqual([r.trades[0].side, r.trades[0].wallet, r.trades[0].tokens, r.trades[0].usd, r.trades[7].side], ['buy', addr('RUGGY-dev'), 30_000_000, 3, 'sell']);
  // a window that would end ahead of the clock ends at the clock's minute instead (Coingecko refuses the other)
  setup(); clock = (NOW - 5 * 3600 + 75) * 1000; const young = await CG.tokenTradesRange(MINTS.RUGGY, { from: NOW - 5 * 3600, to: NOW - 5 * 3600 + 120 }); assert.equal(young.to, NOW - 5 * 3600 + 60); assert.ok(young.trades.every(t => t.at <= young.to));
  setup(); clock = (NOW - 5 * 3600 + 30) * 1000; const none = await CG.tokenTradesRange(MINTS.RUGGY, { from: NOW - 5 * 3600, to: NOW - 5 * 3600 + 120 }); assert.deepEqual([none.trades.length, none.pages, calls.length], [0, 0, 0], 'a window with no whole minute behind the clock is not asked at all');
  // 700 trades in a minute: one page is the NEWEST 300 and says so; three pages are all of them
  setup(); const b0 = NOW - 2 * 86_400; const one = await CG.tokenTradesRange(MINTS.BUSY, { from: b0, to: b0 + 120, pages: 1 }); assert.deepEqual([one.trades.length, one.complete, one.order, one.pages], [300, false, 'desc', 1]); assert.ok(one.trades[0].block > 470_500_000 + 70, 'its first seconds are not in hand');
  const all = await CG.tokenTradesRange(MINTS.BUSY, { from: b0, to: b0 + 120, pages: 4 }); assert.deepEqual([all.trades.length, all.complete, all.pages, all.trades[0].block], [700, true, 3, 470_500_000]); assert.equal(calls.filter(c => /cursor=/.test(c.query)).length, 2);
  setup(); clock = (NOW - 86_400 * 0) * 1000; const fresh = await CG.tokenTrades(MINTS.FRESH, { pages: 2 }); assert.deepEqual([fresh.trades.length, fresh.complete, fresh.trades[0].wallet], [5, true, addr('FRESH-dev')]); assert.match(calls[0].query, /trading_period=1d/);
  assert.equal(CG.isoMinute(1_796_414_459), '2026-12-04T20:00'); const row = CG.tradeRow({ id: 'solana_477000001_SiG_17_1796414400', attributes: { block_number: 477_000_001, block_timestamp: '2026-12-04T20:00:00Z', from_token_address: 'A', to_token_address: 'B', to_token_amount: '8', volume_in_usd: '4' } }, 'B'); assert.deepEqual([row.block, row.seq, row.side, row.at], [477_000_001, 17, 'buy', NOW]);
});

test('liquidity events: a pool Coingecko keeps none for is "not covered", once, and is not asked again', async () => {
  setup(); const e = await CG.poolLiquidityEvents(POOLS['RUGGY-pool']); assert.equal(e.covered, true); assert.deepEqual(e.events.map(x => [x.kind, x.usd, x.wallet, NOW - x.at]), [['remove', 21_000, addr('RUGGY-dev'), 3000], ['add', 60_000, addr('RUGGY-dev'), 18_000]]);
  const r = L.readLiquidity(e, { reserveUsd: 48_000, now: NOW }); assert.deepEqual([r.removed24hUsd, r.added24hUsd, r.removedVsNowPct, r.events.length], [21_000, 60_000, 43.8, 2]);
  const no = await CG.poolLiquidityEvents(POOLS['SOLID-clmm']); assert.deepEqual([no.covered, no.events.length], [false, 0]); const before = calls.length; await CG.poolLiquidityEvents(POOLS['SOLID-clmm']); assert.equal(calls.length, before, 'remembered for an hour'); assert.equal(L.readLiquidity(no).covered, false);
  clock += 3_600_001; await CG.poolLiquidityEvents(POOLS['SOLID-clmm']); assert.equal(calls.length, before + 1, 'and asked again after it');
  setup({ fail: p => (p.endsWith('/liquidity_events') ? { status: 500, body: { error: 'boom' } } : null) }); await assert.rejects(CG.poolLiquidityEvents(POOLS['RUGGY-pool'], { retries: 0 }), /answered 500/, 'a failure is a failure, not "not covered"');
});

test('the first trades, ring by ring; by the second when a source sends no block', () => {
  const trades = tradesOf(byId('RUGGY'), NOW).map(t => CG.tradeRow(t, MINTS.RUGGY)); const opened = NOW - 5 * 3600; const holders = [{ wallet: addr('RUGGY-b1'), pct: 7.5 }, { wallet: addr('RUGGY-dev'), pct: 12.4 }];
  const f = L.readFirst(trades, { openedAt: opened, supply: 1_000_000_000, holders, developer: addr('RUGGY-dev') });
  assert.deepEqual([f.unit, f.block, f.firstTradeAt, f.secondsAfterOpen, f.walletCount, f.firstBlockWallets, f.devInFirstBlock], ['block', 470_000_000, opened, 0, 7, 5, true]);
  assert.deepEqual(f.rings.block, { trades: 5, buys: 5, sells: 0, wallets: 5, tokens: 240_000_000, usd: 53, pctSupply: 24 }); assert.deepEqual([f.rings.blocks10.wallets, f.rings.blocks10.pctSupply, f.rings.blocks10.sells], [7, 25.6, 1], 'the ten blocks hold the bundle, two snipers and one of the bundle selling');
  assert.deepEqual([f.rings.minute.wallets, f.rings.minute.buys, f.rings.minute.sells], [10, 10, 2]); assert.deepEqual(f.wallets.map(w => w.block), [0, 0, 0, 0, 0, 2, 3], 'the wallets of the first ten blocks, the first block first, the largest first inside it');
  const b4 = f.wallets.find(w => w.wallet === addr('RUGGY-b4')), b1 = f.wallets.find(w => w.wallet === addr('RUGGY-b1')), s1 = f.wallets.find(w => w.wallet === addr('RUGGY-s1'));
  assert.deepEqual([b4.soldPct, b4.holdsPct, b1.soldPct, b1.holdsPct, b1.pctSupply, s1.soldPct], [100, null, 0, 7.5, 6, 100], 'who sold inside the window, and who is still among the largest holders'); assert.deepEqual(f.stillHolding, { wallets: 2, pctSupply: 19.9, ofFirstBlock: 2 });
  assert.equal(L.readFirst(trades, { supply: 0 }).rings.block.pctSupply, null, 'no supply known: no share invented'); assert.equal(L.readFirst([], {}), null);
  // a pool that opened before its first trade, and a source with no block numbers
  const late = L.readFirst(trades, { openedAt: opened - 40, supply: 1e9 }); assert.equal(late.secondsAfterOpen, 40); const bySecond = L.readFirst(trades.map(({ block, ...t }) => ({ ...t, block: null })), { openedAt: opened, supply: 1e9 });
  assert.deepEqual([bySecond.unit, bySecond.block, bySecond.rings.block.wallets, bySecond.rings.blocks10.wallets], ['second', null, 5, 7], 'the first second, then the first four');
  // the slice is what is kept for hours; who still holds is crossed in on every read
  const slice = L.sliceFirst(trades, { openedAt: opened }); assert.equal(slice.rings.block.pctSupply, undefined); assert.equal(L.crossFirst(slice, { supply: 2e9 }).rings.block.pctSupply, 12); assert.equal(L.crossFirst(slice, { supply: 1e9, holders: [] }).stillHolding.wallets, 0);
});

test('the holders, each named for what it is; only wallets count as a holder\'s stake', () => {
  const pool = { address: pda('p1'), dexName: 'Orca' }; const rows = [{ rank: 1, address: pool.address, pct: 30, label: '' }, { rank: 2, address: pda('vault'), pct: 9, label: '' }, { rank: 3, address: addr('cex'), pct: 8, label: 'Binance 2' }, { rank: 4, address: addr('dev'), pct: 7, label: 'Wallet 4' }, { rank: 5, address: '1nc1nerator11111111111111111111111111111111', pct: 5, label: '' },
    { rank: 6, address: addr('a'), pct: 4, label: null }, { rank: 7, address: addr('b'), pct: 3, label: 'Wallet #7' }, { rank: 8, address: addr('tokacct'), pct: 2, label: '' }, { rank: 9, address: addr('lock'), pct: 1, label: '' }, { rank: 10, address: 'Bund1eDemoWa11etAxxxxxxxxxxxxxxxxxxxxxxxxxxxx', pct: 0.5, label: '' }];
  const plain = L.classifyHolders(rows, { pools: [pool], developer: addr('dev') }); assert.deepEqual(plain.map(h => h.kind), ['pool', 'program', 'named', 'dev', 'burn', 'wallet', 'wallet', 'wallet', 'wallet', 'wallet']);
  assert.deepEqual([plain[0].label, plain[1].label, plain[2].label, plain[3].label, plain[6].label, plain[9].kind], ['Orca pool', 'A program address', 'Binance 2', 'Developer', '', 'wallet'], 'a generic "Wallet 7" is no name; an address that does not parse is not called a program\'s');
  const c = L.concentration(plain); assert.deepEqual([c.wallets, c.top10WalletPct, c.largest.kind, c.largest.pct, c.leftOutPct], [6, 17.5, 'dev', 7, 52]);
  // the chain sharpens it: a token account is read as its owner, a known program's account by the program's name
  const owners = new Map([[addr('tokacct'), { program: 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA', tokenOwner: addr('a') }], [addr('lock'), { program: 'LockrWmn6K5twhz3y9w1dQERbmgSaRkfnTeTKbpofwE', tokenOwner: '' }], [addr('b'), { program: 'SomeUnknownProgram1111111111111111111111111', tokenOwner: '' }], [addr('a'), { program: '11111111111111111111111111111111', tokenOwner: '' }]]);
  const sharp = L.classifyHolders(rows, { pools: [pool], developer: addr('dev'), owners }); assert.deepEqual([sharp[7].wallet, sharp[7].kind, sharp[8].kind, sharp[8].label, sharp[6].kind, sharp[6].label, sharp[5].kind], [addr('a'), 'wallet', 'pool', 'Jupiter Lock', 'program', 'A program account', 'wallet']);
  const early = new Map([[addr('a'), { block: 0 }]]); assert.deepEqual(L.classifyHolders(rows, { early }).filter(h => h.early).map(h => [h.wallet, h.earlyBlock]), [[addr('a'), 0]]);
  assert.deepEqual(Object.keys(L.PROGRAMS).filter(k => !L.isAddress(k)), [], 'every program in the table is an address');
  // an address that holds a whole DEX's pools has no key and no owner program: only its name tells it from an unknown program's
  const ray = '5Q544fKrFoe6tsEbD7S8EmxGTJYAKtTVhAW5Q5pge4j1'; assert.deepEqual(L.classifyHolders([{ rank: 1, address: ray, pct: 40, label: '' }]).map(h => [h.kind, h.label]), [['pool', 'Raydium pools']]); assert.deepEqual(Object.keys(L.AUTHORITIES).filter(k => !L.isAddress(k)), []);
});

test('the two Meteora programs in the table are the ones the SDKs derive, and so are the two addresses that hold their pools', { skip: withoutEmber }, async () => {
  const A = await import('../solana/authorities.mjs'); assert.equal(L.PROGRAMS[A.DBC_PROGRAM], 'Meteora launch curve'); assert.equal(L.PROGRAMS[A.DAMM_V2_PROGRAM], 'Meteora pool');
  const names = await L._deps.authorities(); assert.deepEqual([names[A.DBC_POOL_AUTHORITY], names[A.DAMM_V2_POOL_AUTHORITY], names['5Q544fKrFoe6tsEbD7S8EmxGTJYAKtTVhAW5Q5pge4j1']], ['Meteora launch curve', 'Meteora pools', 'Raydium pools']);
  assert.deepEqual(L.classifyHolders([{ rank: 1, address: A.DBC_POOL_AUTHORITY, pct: 61, label: '' }], { authorities: names }).map(h => [h.kind, h.label]), [['pool', 'Meteora launch curve']]);
});

test('a bundled token: one red flag, and every line says where it came from', async () => {
  setup(); const v = await L.lens(MINTS.RUGGY, {}); assert.deepEqual([v.token.symbol, v.token.decimals, v.market.priceUsd, v.market.liquidityUsd, v.market.poolCount, v.market.supply, v.market.openedAt], ['RUGGY', 6, 0.00012, 48_000, 1, 1_000_000_000, NOW - 5 * 3600]);
  assert.deepEqual(v.verdict, { level: 'bad', headline: 'One red flag', summary: 'A bundle got in first: 5 wallets, one block. 6 more things to weigh.', counts: { bad: 1, warn: 6, good: 4, info: 1, gaps: 0 }, incomplete: false, note: L.DISCLAIMER });
  assert.deepEqual(v.findings.map(f => [f.level, f.id, f.source]), [['bad', 'first', 'Coingecko'], ['warn', 'locked', 'Coingecko'], ['warn', 'pulled', 'Coingecko'], ['warn', 'age', 'Coingecko'], ['warn', 'holders', 'Coingecko'], ['warn', 'dev', 'Coingecko'], ['warn', 'pressure', 'Coingecko'], ['good', 'honeypot', 'Coingecko'], ['good', 'mint', 'Solana'], ['good', 'freeze', 'Solana'], ['good', 'liquidity', 'Coingecko'], ['info', 'score', 'Coingecko']]);
  assert.equal(finding(v, 'first').text, '5 wallets bought 24% of the supply in the first block that traded, the moment the pool opened. The developer\'s wallet is one of them. 4 of them are still among the largest holders.');
  assert.equal(finding(v, 'locked').text, 'None of the main pool\'s liquidity is locked: whoever provided it can take it out.'); assert.equal(finding(v, 'pulled').text, '$21.0K left the main pool in the last 24 hours (43.8% of what is in it now).'); assert.equal(finding(v, 'pressure').text, '$13.0K sold against $4,000 bought in the main pool over the last hour.');
  assert.equal(finding(v, 'holders').text, 'The ten largest wallets hold 41.3% of the supply. Pools, program accounts and named addresses (18%) are left out. 1,840 holders in all.');
  assert.deepEqual(v.holders.top.slice(0, 4).map(h => [h.kind, h.label, h.early]), [['pool', 'PumpSwap pool', false], ['dev', 'Developer', true], ['wallet', '', true], ['wallet', '', true]]); assert.equal(v.holders.top[1].unrealizedUsd, 14_000); assert.equal(v.first.all, undefined, 'the long list of first wallets is not sent');
  assert.deepEqual(v.sources.map(s => s.name), ['Coingecko', 'Solana']); assert.deepEqual([v.attribution.fixture, v.attribution.text], [true, 'Test fixtures, not market data']); assert.deepEqual(v.trade, { mint: MINTS.RUGGY, ember: false, pool: '', tradable: true, why: '' }); assert.deepEqual(v.gaps, []); assert.ok(!JSON.stringify(v).includes(KEY));
  assert.deepEqual(paths(), ['/onchain/networks/solana/tokens/multi/A', '/onchain/networks/solana/tokens/A/info', '/onchain/networks/solana/tokens/A/pools', '/onchain/networks/solana/tokens/A/top_holders', '/onchain/networks/solana/pools/A', '/onchain/networks/solana/pools/A/liquidity_events', '/onchain/networks/solana/tokens/A/trades/range'], 'seven requests, none of them twice');
  // read again inside the minute: from memory. Read after it: the market again, but the first trades of a settled token are not asked twice
  const again = await L.lens(MINTS.RUGGY, {}); assert.equal(again.cached, true); assert.equal(calls.length, 7, 'nothing is asked again: the reading is served from memory'); clock += 46_000; calls.length = 0; const later = await L.lens(`https://pump.fun/coin/${MINTS.RUGGY}`, {}); assert.equal(later.cached, undefined); assert.ok(!paths().some(p => p.endsWith('/trades/range'))); assert.equal(later.first.rings.block.pctSupply, 24);
});

test('a clean token, a trap, a token minutes old, a token on a curve', async () => {
  setup(); const solid = await L.lens(`https://www.geckoterminal.com/solana/pools/${POOLS['SOLID-dlmm']}`, {}); assert.deepEqual([solid.token.symbol, solid.verdict.level, solid.verdict.headline, solid.verdict.summary, solid.verdict.incomplete], ['SOLID', 'good', 'No red flags found', '6 checks came back clean.', false]);
  assert.equal(solid.mainPool.address, POOLS['SOLID-clmm']); assert.deepEqual(solid.pools.map(p => [p.dex, p.main]), [['Raydium (CLMM)', true], ['Orca', false], ['Meteora DLMM', false]]); assert.equal(finding(solid, 'liquidity').text, '$4.20M sits across 3 pools, the deepest on Raydium (CLMM).');
  assert.deepEqual([solid.first.status, solid.liquidity.covered, solid.holders.top10WalletPct, solid.holders.leftOutPct], ['none', false, 11.5, 23.1]); assert.match(solid.first.note, /holds no trade from this token's first 2 minutes/); assert.equal(finding(solid, 'listed').level, 'good'); assert.equal(finding(solid, 'age').title, 'Trading for 13 months'); assert.equal(solid.links.coingecko, 'https://www.coingecko.com/en/coins/solid-coin');
  assert.deepEqual(solid.holders.top.slice(0, 4).map(h => [h.kind, h.label]), [['pool', 'Raydium (CLMM) pool'], ['named', 'Binance 2'], ['pool', 'Orca pool'], ['program', 'Team vesting (Streamflow)']]);

  const trap = await L.lens(MINTS.TRAP, {}); assert.deepEqual([trap.verdict.level, trap.verdict.headline, trap.verdict.counts.bad], ['bad', '9 red flags', 9]); assert.deepEqual(trap.findings.filter(f => f.level === 'bad').map(f => f.id), ['honeypot', 'delegate', 'mint', 'freeze', 'liquidity', 'pulled', 'holders', 'dev', 'first']);
  assert.deepEqual(trap.findings.filter(f => f.level === 'warn').map(f => f.id), ['transferfee', 'locked', 'drop']); assert.equal(finding(trap, 'transferfee').title, '5% fee on every transfer'); assert.equal(finding(trap, 'first').text, '1 wallet bought 41% of the supply in the first block that traded, the moment the pool opened. It is the developer\'s wallet. It is still among the largest holders.');
  assert.deepEqual([trap.chain.program, trap.chain.transferFeeBps, trap.chain.permanentDelegate, trap.chain.mintAuthority], ['token2022', 500, addr('TRAP-dev'), addr('TRAP-dev')]); assert.equal(finding(trap, 'pulled').text, '$5,200 left the main pool in the last 24 hours, against $640 in it now.');

  calls.length = 0; const fresh = await L.lens(MINTS.FRESH, {}); assert.deepEqual([fresh.verdict.level, fresh.verdict.headline, fresh.verdict.summary], ['warn', '2 things to weigh', 'Thin liquidity. Brand new.']); assert.ok(paths().includes('/onchain/networks/solana/tokens/A/trades') && !paths().some(p => p.endsWith('/range')), 'a token under three minutes old is read from its latest trades: a range may not end ahead of the clock');
  assert.deepEqual([fresh.first.status, fresh.first.rings.block.wallets, fresh.first.rings.blocks10.wallets, fresh.first.covered.complete], ['ok', 1, 3, true]); assert.equal(finding(fresh, 'honeypot'), undefined, '"unknown" is not a finding'); assert.equal(finding(fresh, 'first').title, 'Small first block'); assert.equal(finding(fresh, 'age').text, 'Its first pool opened 2 minutes ago: there is almost no history to judge it by.');

  const curvy = await L.lens(MINTS.CURVY, {}); assert.equal(finding(curvy, 'curve').text, 'It trades against a bonding curve on its launchpad, 62.5% of the way to graduating into a pool.'); assert.equal(finding(curvy, 'liquidity'), undefined, 'a curve is not judged as a pool'); assert.equal(finding(curvy, 'dev').title, 'The developer holds none'); assert.equal(curvy.verdict.level, 'warn');
  assert.equal(curvy.holders.top[0].kind, 'pool', 'the curve\'s own account is the pool Coingecko lists');
});

test('a mint or a freeze authority is a red flag on a coin nobody vouches for, and something to weigh on one Coingecko lists', async () => {
  const uni = UNIVERSE.map(u => (u.id === 'SOLID' ? { ...u, chain: { program: 'spl', mintAuthority: addr('issuer'), freezeAuthority: addr('issuer') } } : u)); setup({ universe: uni });
  const v = await L.lens(MINTS.SOLID, {}); assert.deepEqual([finding(v, 'mint').level, finding(v, 'freeze').level, v.verdict.level, v.verdict.headline], ['warn', 'warn', 'warn', '2 things to weigh']); assert.equal(v.verdict.summary, 'More supply can be minted. Holders can be frozen.');
  // without an RPC the two authorities are Coingecko's reading, and the reading says so
  setup({ rpc: false }); const t = await L.lens(MINTS.TRAP, {}); assert.deepEqual([finding(t, 'mint').source, finding(t, 'mint').level, finding(t, 'freeze').source, t.chain], ['Coingecko', 'bad', 'Coingecko', null]); assert.equal(finding(t, 'delegate'), undefined, 'what only the chain can say is not said'); assert.match(t.gaps.join(' '), /no Solana RPC/);
  const r = await L.lens(MINTS.RUGGY, {}); assert.deepEqual([finding(r, 'mint').source, finding(r, 'mint').level, r.sources.map(s => s.name)], ['Coingecko', 'good', ['Coingecko']]);
});

test('a hole in the reading is a line in it, and a reading with a hole is never called clean', async () => {
  setup({ fail: p => (p.endsWith('/top_holders') ? { status: 500, body: { error: 'holders are down' } } : null) }); const v = await L.lens(MINTS.SOLID, {});
  assert.equal(v.holders, null); assert.equal(finding(v, 'holders'), undefined); assert.deepEqual([v.verdict.level, v.verdict.headline, v.verdict.incomplete], ['unknown', 'Too little to go on', true]); assert.match(v.gaps[0], /^The holders could not be read: Coingecko answered 500/); assert.match(v.verdict.summary, /could not be read \(1 missing\)/);
  setup({ fail: p => (p.endsWith('/top_holders') ? { status: 404, body: { errors: [{ title: 'Not Found' }] } } : null) }); assert.deepEqual((await L.lens(MINTS.SOLID, {})).gaps, ['Coingecko has no holders list for this token yet.']);
  // the first trades too busy to single out a block: said, and the verdict stands on the rest
  setup({ e: { LENS_FIRST_PAGES: '1' } }); const busy = await L.lens(MINTS.BUSY, {}); assert.deepEqual([busy.first.status, busy.first.covered.complete, busy.first.covered.trades], ['busy', false, 300]); assert.match(busy.gaps[0], /more than 300 trades: too many to single out the first block/); assert.equal(finding(busy, 'first'), undefined); assert.equal(busy.verdict.level, 'good'); assert.equal(busy.verdict.incomplete, true); assert.equal(busy.verdict.summary, '6 checks came back clean, 1 could not be read.');
  assert.equal(calls.filter(c => c.path.endsWith('/trades/range')).length, 2, 'two minutes, then one narrower try');
  setup(); const whole = await L.lens(MINTS.BUSY, {}); assert.deepEqual([whole.first.status, whole.first.covered.trades, whole.first.rings.block.trades, whole.first.rings.blocks10.trades], ['ok', 700, 5, 50]);
  // a mint Coingecko does not list at all: the chain alone
  const ghost = { ...byId('RUGGY'), id: 'GHOST', mint: addr('GHOST'), chain: { program: 'spl', mintAuthority: addr('GHOST-dev') } }; setup(); L._deps.chain = async mint => { if (mint !== ghost.mint) throw new Error('no mint account'); return chainOf(ghost); };
  const g = await L.lens(ghost.mint, {}); assert.deepEqual([g.verdict.level, g.token.symbol, g.market.priceUsd, g.first.status, g.holders], ['bad', '', null, 'unknown', null]); assert.match(g.gaps[0], /lists no market for this token: there may be nowhere to sell it/); assert.deepEqual(g.sources.map(s => s.name), ['Solana']);
  await assert.rejects(L.lens(addr('nothing-at-all'), {}), e => e instanceof L.LensError && e.statusCode === 404 && e.code === 'UNKNOWN');
});

test('no key, or a key the plan refuses, reads nothing at all', async () => {
  setup({ e: { COINGECKO_API_KEY: '' } }); await assert.rejects(L.lens(MINTS.RUGGY, {}), e => e instanceof CG.CgError && e.code === 'NO_KEY'); assert.equal(calls.length, 0); assert.deepEqual([L.lensStatus().live, L.lensStatus().plan], [false, '']); assert.match(L.lensStatus().reason, /COINGECKO_API_KEY/);
  setup({ fail: p => (p.endsWith('/top_holders') ? { status: 401, body: { status: { error_code: 10005, error_message: 'This request is limited to PRO API subscribers' } } } : null) }); await assert.rejects(L.lens(MINTS.RUGGY, {}), e => e instanceof CG.CgError && e.status === 401 && /limited to PRO API subscribers/.test(e.message));
  setup({ e: { COINGECKO_API_BASE: '' } }); assert.deepEqual([L.attribution().text, L.attribution().url, L.attribution().fixture], ['Powered by Coingecko API', 'https://www.coingecko.com/en/api/?utm_source=ember&utm_medium=referral', undefined], 'Coingecko\'s name stands beside what Coingecko\'s own host sent, and only there');
  assert.deepEqual([L.lensStatus({ demo: true }).live, L.lensStatus({ demo: true }).demo, L.lensStatus().rules.firstBadPct], [true, true, 20]);
});

test('a name several tokens share asks which; a name one token owns does not', async () => {
  setup(); const twins = await L.lens('TWIN', {}); assert.deepEqual(twins.candidates.map(c => [c.name, c.liquidityUsd, c.dex, c.pools]), [['Twin One', 80_000, 'PumpSwap', 1], ['Twin Two', 60_000, 'Orca', 1]]); assert.equal(twins.query, 'TWIN'); assert.equal(twins.token, undefined);
  assert.equal((await L.lens('$solid', {})).token.symbol, 'SOLID'); assert.equal((await L.lens('Ruggy Dog', {})).token.symbol, 'RUGGY'); await assert.rejects(L.lens('nosuchcoin', {}), e => e.code === 'NO_MATCH' && e.statusCode === 404);
  assert.deepEqual(L.candidatesOf([{ token: { mint: 'A', symbol: 'X', name: 'x' }, reserveUsd: 5, volumeUsd: { h24: 1 }, address: 'p1', dexName: 'Orca', priceUsd: 1, createdAt: 9 }, { token: { mint: 'A', symbol: 'X', name: 'x' }, reserveUsd: 7, volumeUsd: { h24: 2 }, address: 'p2', dexName: 'Raydium', priceUsd: 2, createdAt: 4 }, { token: { mint: USDC, symbol: 'USDC' }, reserveUsd: 1e9 }]).map(c => [c.mint, c.liquidityUsd, c.pools, c.pool, c.dex, c.priceUsd, c.createdAt]), [['A', 12, 2, 'p2', 'Raydium', 2, 4]], 'one row a token: its pools summed, its deepest named, its oldest dated; never what coins are priced in');
  assert.equal((await L.lens('https://www.coingecko.com/en/coins/solid-coin', {})).token.mint, MINTS.SOLID); await assert.rejects(L.lens('https://www.coingecko.com/en/coins/bitcoin', {}), e => e.code === 'NOT_ON_SOLANA'); await assert.rejects(L.lens('https://www.coingecko.com/en/coins/nope', {}), e => e.code === 'UNKNOWN_COIN');
});

test('an Ember coin is read from Ember\'s own record, beside Coingecko or without it', { skip: withoutEmber }, async () => {
  const D = await import('../solana/demo.mjs'); const AG = await import('../solana/agent-launch.mjs'); const ZERO = 'DemoMint000000000000000000000000000000000092'; const row = D.MARKETS.find(m => m.mint === ZERO);
  const ember = async q => { const r = D.MARKETS.find(m => m.mint === q || m.pool === q || String(m.symbol).toUpperCase() === String(q).toUpperCase()); return r ? { coin: { ...AG.agentRow(r), shieldNow: r.shieldNow || null }, block0: D.block0(r.pool) } : null; };
  setup({ rpc: false }); const v = await L.lens(ZERO, { ember, demo: true }); assert.deepEqual([v.token.symbol, v.demo, v.ember.pool, v.ember.module.label, v.ember.feePct, v.ember.block0.state, v.ember.block0.on, v.trade.ember, v.trade.pool], ['ZERO', true, row.pool, 'Holder rewards', 2, 'ready', true, true, row.pool]);
  assert.deepEqual([v.first.source, v.first.status, v.first.block, v.first.taxed, v.first.taxPct, v.first.rings.block.wallets, v.first.rings.block.pctSupply, v.first.feesPaid, v.first.quoteTicker], ['Ember', 'ok', 412_345_678, true, 90, 4, 2.053, 7.38, 'SOL']);
  assert.equal(finding(v, 'first').text, '4 wallets bought 2.05% of the supply in the creation block, and 90% of what they spent went to the coin as a fee. 1 of them is still among the largest holders.'); assert.deepEqual([finding(v, 'first').level, finding(v, 'first').source, finding(v, 'curve').source, finding(v, 'age').source], ['info', 'Ember', 'Ember', 'Ember']);
  assert.equal(finding(v, 'ember').text, 'Launched on Ember: every trade pays 2% into Holder rewards.'); assert.ok(!paths().some(p => /trades/.test(p)), 'the creation block is Ember\'s record: no trade is asked of Coingecko'); assert.deepEqual(v.sources.map(s => s.name), ['Coingecko', 'Ember']);
  assert.equal(v.first.wallets.find(w => w.wallet.startsWith('Bund1eDemoWa11etA')).holdsPct, 0.63); assert.equal((await L.lens(`https://embercurve.fun/t/${ZERO}`, { ember })).token.symbol, 'ZERO'); assert.equal((await L.lens(row.pool, { ember })).token.symbol, 'ZERO');
  // a coin Coingecko has not indexed yet: Ember's own figures, and the reading says what it could not see
  const other = D.MARKETS.find(m => m.shieldNow?.active); L.lensReset(); const o = await L.lens(other.mint, { ember }); assert.deepEqual([o.token.symbol, o.market.priceUsd, o.holders, o.sources.map(s => s.name)], [other.symbol, other.priceUsd, null, ['Ember']]); assert.match(o.gaps[0], /Coingecko has not indexed this coin yet/);
  const sh = finding(o, 'shield'); assert.deepEqual([sh.level, sh.source, sh.title], ['warn', 'Ember', `A buy now pays ${other.shieldNow.feeBps / 100}%`]); assert.equal(o.verdict.level, 'warn');
  // the record itself, in its three states
  assert.deepEqual([L.firstFromBlock0(null).status, L.firstFromBlock0({ state: 'pending' }).status], ['unknown', 'pending']); const empty = L.firstFromBlock0({ ...D.block0(row.pool), buys: 0, buyers: 0, swaps: 0, base: 0, supplyPct: 0, wallets: [] }); assert.equal(empty.rings.block.buys, 0);
  assert.equal(L.buildFindings({ first: empty, ember: { feePct: 2, module: { label: 'Keep it' }, graduated: true } }).find(f => f.id === 'first').title, 'Nobody bought in block 0');
});

test('something to read when nothing was scanned: what trends, and what just opened', async () => {
  setup(); const tr = await L.lensFeed('trending', { duration: '6h', limit: 5 }, { demo: true }); assert.deepEqual([tr.kind, tr.duration, tr.demo, tr.rows.length, tr.attribution.fixture], ['trending', '6h', true, 5, true]); assert.deepEqual(tr.rows.map(r => r.symbol), ['BUSY', 'SOLID', 'RUGGY', 'CURVY', 'TWIN'], 'one row a token (SOLID has three pools), in Coingecko\'s order'); assert.match(calls[0].query, /duration=6h/);
  assert.deepEqual([tr.rows[2].mint, tr.rows[2].pool, tr.rows[2].dex, tr.rows[2].priceUsd, tr.rows[2].liquidityUsd, tr.rows[2].volume24hUsd, tr.rows[2].change24hPct, tr.rows[2].createdAt], [MINTS.RUGGY, POOLS['RUGGY-pool'], 'PumpSwap', 0.00012, 48_000, 310_000, -34, NOW - 5 * 3600]);
  const nw = await L.lensFeed('new'); assert.deepEqual([nw.kind, nw.duration, nw.rows[0].symbol, nw.rows[1].symbol, nw.rows.length], ['new', undefined, 'FRESH', 'CURVY', 14]); assert.ok(nw.rows.every(r => !L.QUOTES.includes(r.mint))); assert.match((await L.lensFeed('trending', { duration: 'forever' }), calls[calls.length - 1].query), /duration=1h/);
});

// ---------------------------------------------------------------- 🧲 the screener (Coingecko's megafilter for coins, held to Solana)
const screenCall = () => calls.find(c => c.path === '/coins/megafilter'); const asked = c => Object.fromEntries(new URLSearchParams(c.query));
test('a screen: the megafilter held to Solana, each coin tied to its mint and to the dollars in its pools', async () => {
  setup(); const v = await L.lensScreen({ preset: 'runners' }, { demo: true });
  // one request screens, one ties ids to mints, one reads the coin the list does not know yet, one reads the pools of the page
  assert.deepEqual(paths(), ['/coins/megafilter', '/coins/list', '/coins/new-listing', '/onchain/networks/solana/tokens/multi/A,A,A']);
  assert.deepEqual(asked(screenCall()), { vs_currency: 'usd', asset_platform_id: 'solana', market_cap_usd_min: '1000000', volume_usd_min: '250000', price_change_percentage_duration: '24h', price_change_percentage_min: '15', order: 'price_change_percentage_24h_desc', price_change_percentage: '1h,24h,7d,30d' });
  assert.equal(screenCall().headers['x-cg-pro-api-key'], KEY); assert.ok(!JSON.stringify(v).includes(KEY));
  assert.deepEqual([v.ok, v.demo, v.kind, v.preset, v.title, v.page, v.pages, v.total, v.more, v.perPage, v.stale, v.attribution.fixture, v.source], [true, true, 'screen', 'runners', 'Running today', 1, 1, 3, false, 20, false, true, 'Coingecko megafilter (coins), held to Solana']);
  assert.deepEqual(v.words, ['market cap $1.00M or more', '$250.0K or more traded in 24 hours', '$5,000 or more in its pools on Solana', 'up 15% or more over 24 hours', 'the biggest gain over 24 hours first']); assert.equal(v.liqMinUsd, 5000);
  // three coins pass; one has a mint and no pool Coingecko's onchain data knows, so it cannot be read here: it is left out, and counted
  assert.deepEqual(v.rows.map(r => r.symbol), ['RUNR', 'NEWL']); assert.deepEqual(v.leftOut, { noMint: 0, noPool: 1, thin: 0 }); assert.deepEqual(v.gaps, []);
  assert.deepEqual(v.rows[0], { mint: MINTS.RUNR, symbol: 'RUNR', name: 'Runner Token', image: 'https://static.example/RUNR.png', coingeckoId: 'runner-token', rank: 1450, pool: POOLS['RUNR-pool'], dex: 'raydium-clmm', priceUsd: 0.0084, liquidityUsd: 290_000,
    volume24hUsd: 2_100_000, onchainVolume24hUsd: 9000, marketCapUsd: 8_400_000, fdvUsd: 8_400_000, floatPct: 100, change1hPct: 6.2, change24hPct: 41, change7dPct: 95, change30dPct: 160, createdAt: NOW - 90 * 86_400, buys1h: v.rows[0].buys1h, sells1h: v.rows[0].sells1h },
    'the volume is Coingecko\'s for the coin on every venue; what its pools on Solana traded stands beside it, and the dollars in them');
  assert.ok(v.rows[0].buys1h >= 1 && v.rows[0].sells1h >= 1, 'the deepest pool\'s trades of the last hour');
  // a coin listed a moment ago: the list of coins does not hold it yet, so its mint came from the coin itself; a window Coingecko has no figure for is null, never zero
  assert.deepEqual([v.rows[1].mint, v.rows[1].coingeckoId, v.rows[1].rank, v.rows[1].change24hPct, v.rows[1].change7dPct, v.rows[1].change30dPct, v.rows[1].liquidityUsd, v.rows[1].dex], [MINTS.NEWL, 'new-listing', null, 22, null, null, 185_000, 'pumpswap']);
  // the same screen again within two minutes asks nothing; the list of coins is not asked again for another screen
  calls.length = 0; const again = await L.lensScreen({ preset: 'runners' }); assert.deepEqual(paths(), []); assert.deepEqual(again.rows.map(r => r.symbol), ['RUNR', 'NEWL']); assert.equal(again.demo, undefined);
  const dips = await L.lensScreen({ preset: 'dips' }); assert.deepEqual(paths(), ['/coins/megafilter', '/onchain/networks/solana/tokens/multi/A']); assert.deepEqual(dips.rows.map(r => [r.symbol, r.change7dPct, r.volume24hUsd]), [['DIPY', -38, 900_000]]);
  // and the feed's own door: kind "screen" is this
  const viaFeed = await L.lensFeed('screen', { screen: { preset: 'dips' } }); assert.deepEqual([viaFeed.kind, viaFeed.rows.length], ['screen', 1]);
});

test('every screen on offer finds what it says it finds, and says what it asked for in words', async () => {
  setup(); const want = { runners: ['RUNR', 'NEWL'], hour: ['NEWL', 'RUNR'], dips: ['DIPY'], small: ['RUNR', 'DIPY', 'NEWL'], micro: ['TINY'], float: ['LOCK'], month: ['RUNR'] };
  assert.deepEqual(L.SCREENS.map(x => x.id), Object.keys(want)); assert.equal(new Set(L.SCREENS.map(x => x.title)).size, L.SCREENS.length);
  for (const x of L.SCREENS) { const v = await L.lensScreen({ preset: x.id }); assert.deepEqual(v.rows.map(r => r.symbol), want[x.id], x.id); assert.equal(v.title, x.title); assert.ok(v.words.length >= 2 && v.words.every(w => w && !/undefined|NaN|null/.test(w)), `${x.id}: ${v.words.join(' | ')}`); assert.ok(x.blurb.endsWith('.') && x.blurb.length < 120);
    assert.deepEqual(CG.megafilterParams({ ...x.filters }).errors, [], `${x.id} is a screen the megafilter takes`); }
  const f = await L.lensScreen({ preset: 'float' }); assert.deepEqual([f.rows[0].floatPct, f.rows[0].marketCapUsd, f.rows[0].fdvUsd], [15, 9_000_000, 60_000_000]); assert.deepEqual(f.words, ['market cap $5.00M or more', 'up to 30% of the fully diluted supply circulating', '$5,000 or more in its pools on Solana', 'the largest FDV first']);
  // the words of every kind of bound
  assert.deepEqual(L.screenWords({ category: 'depin', fdvMax: 2e9, priceMin: 0.5, priceMax: 2, floatMin: 0.5, changeDuration: '1h', changeMin: -5, changeMax: 5, order: 'market_cap_fdv_ratio_asc' }), ['in the category depin', 'FDV up to $2.00B', 'price $0.50 to $2.00', '50% or more of the fully diluted supply circulating', 'between -5% and +5% over the last hour', 'the thinnest float first']);
  assert.deepEqual(L.screenWords({ changeDuration: '14d', changeMin: -10, order: 'price_change_percentage_14d_asc' }), ['no more than 10% down over 14 days', 'the biggest fall over 14 days first']); assert.deepEqual(L.screenWords({ changeDuration: '30d', changeMax: 40 }), ['up no more than 40% over 30 days', 'the largest first']); assert.deepEqual(L.screenWords({}), ['the largest first']);
});

test('bounds of one\'s own, alone or laid over a screen; what is not a filter is said in words and nothing is asked', async () => {
  setup(); const own = await L.lensScreen({ mc_min: '1m', mc_max: '100M', vol_min: '$250,000', change: '7d', change_max: '-5%', order: 'price_change_percentage_7d_asc' });
  assert.deepEqual([own.preset, own.title, own.rows.map(r => r.symbol)], ['', 'Your screen', ['DIPY', 'LOCK']]); assert.deepEqual(asked(screenCall()), { vs_currency: 'usd', asset_platform_id: 'solana', market_cap_usd_min: '1000000', market_cap_usd_max: '100000000', volume_usd_min: '250000', price_change_percentage_duration: '7d', price_change_percentage_max: '-5', order: 'price_change_percentage_7d_asc', price_change_percentage: '1h,24h,7d,30d' });
  assert.deepEqual(own.words, ['market cap $1.00M to $100.00M', '$250.0K or more traded in 24 hours', '$5,000 or more in its pools on Solana', 'down 5% or more over 7 days', 'the biggest fall over 7 days first']);
  // "on Solana" is Coingecko's word for a coin with a token there, traded or not: a screen leaves out a token whose pools on Solana hold less than its floor ($5,000 unless liq_min says otherwise), and counts it
  const deep = await L.lensScreen({ preset: 'small', liq_min: '200k' }); assert.deepEqual([deep.rows.map(r => [r.symbol, r.liquidityUsd]), deep.leftOut, deep.liqMinUsd, deep.total], [[['RUNR', 290_000], ['DIPY', 400_000]], { noMint: 0, noPool: 0, thin: 1 }, 200_000, 3], 'NEWL passes Coingecko\'s screen and holds $185,000 in its pools: left out, and counted'); assert.ok(deep.words.includes('$200.0K or more in its pools on Solana'));
  assert.equal(asked(screenCall()).liq_min, undefined, 'the floor is Lens\'s own bound: the megafilter is never sent it');
  const all = await L.lensScreen({ preset: 'micro', liq_min: '0' }); assert.deepEqual([all.rows.map(r => r.symbol), all.liqMinUsd, all.words.some(w => /pools on Solana/.test(w))], [['TINY'], 0, false]); await assert.rejects(() => L.lensScreen({ liq_min: 'deep' }), /liq_min: "deep" is not an amount in US dollars/);
  // a category is Coingecko's id; the chain is always Solana, whatever is sent
  calls.length = 0; const cat = await L.lensScreen({ category: 'DePIN', platform: 'ethereum', asset_platform_id: 'ethereum' }); assert.deepEqual(cat.rows.map(r => r.symbol), ['LOCK', 'TINY']); assert.deepEqual([asked(screenCall()).category, asked(screenCall()).asset_platform_id], ['depin', 'solana']);
  // a screen with a bound of one's own over it: the small caps, but only those up this week
  const over = await L.lensScreen({ preset: 'small', change: '7d', change_min: '+10' }); assert.deepEqual([over.preset, over.rows.map(r => r.symbol)], ['small', ['RUNR']]); assert.ok(over.words.includes('up 10% or more over 7 days'));
  const pct = await L.lensScreen({ float_max: '20%', fdv_min: '50m' }); assert.deepEqual([pct.rows.map(r => r.symbol), asked(calls[calls.length - 2]).market_cap_fdv_ratio_max], [['LOCK'], '0.2']);
  // nothing passes: an empty list, said as one, and the pools are not asked for
  calls.length = 0; const none = await L.lensScreen({ mc_min: '900b' }); assert.deepEqual([none.rows, none.total, none.pages, none.more, none.leftOut], [[], 0, 1, false, { noMint: 0, noPool: 0, thin: 0 }]); assert.deepEqual(paths(), ['/coins/megafilter']);
  // what is not a filter: every fault in one answer, in words, and not one request
  calls.length = 0; await assert.rejects(() => L.lensScreen({ preset: 'nope', mc_min: 'lots', float_max: '140', change_min: '5', order: 'best', page: '0' }), e => e instanceof L.LensError && e.statusCode === 400 && e.code === 'BAD_SCREEN'
    && e.message === 'preset: there is no screen called "nope" (runners, hour, dips, small, micro, float, month); mc_min: "lots" is not an amount in US dollars; float_max: a percentage from 0 to 100; price change: say over which window (1h, 24h, 7d, 14d, 30d); order: "best" is not one of the megafilter\'s orders; page: a whole number from 1 up');
  await assert.rejects(() => L.lensScreen({ mc_min: '5m', mc_max: '1m' }), /market cap: the lower bound is above the upper one/); await assert.rejects(() => L.lensScreen({ change: '200d', change_min: '5' }), /say over which window/); await assert.rejects(() => L.lensScreen({ category: 'a b' }), /category: "a b" is not a Coingecko id/); assert.equal(calls.length, 0);
  assert.deepEqual([L.amountOf('250k'), L.amountOf('1.5M'), L.amountOf('2b'), L.amountOf('$1,250,000'), L.amountOf('0.5'), L.amountOf('-25'), L.amountOf(''), L.amountOf('1e9'), L.amountOf('12q')], [250_000, 1_500_000, 2_000_000_000, 1_250_000, 0.5, -25, null, null, null]);
});

test('a screen longer than a page: twenty rows each, the count and the pages from Coingecko\'s total header', async () => {
  const base = byId('RUNR'); const many = Array.from({ length: 45 }, (_, i) => { const k = `PG${String(i + 1).padStart(2, '0')}`; return { ...base, sym: k, key: k, id: k, name: `Page Coin ${i + 1}`, cg: `page-coin-${i + 1}`, mint: addr(k), pools: [{ ...base.pools[0], key: `${k}-pool`, address: pda(`${k}-pool`) }], coin: { ...base.coin, mc: 2_000_000 + i * 10_000, vol: 900_000 - i * 1000, cats: ['paged'] } }; });
  setup({ universe: [...UNIVERSE, ...many] }); const p1 = await L.lensScreen({ category: 'paged', order: 'volume_desc' });
  assert.deepEqual([p1.rows.length, p1.page, p1.pages, p1.total, p1.more, p1.rows[0].symbol, p1.rows[19].symbol], [20, 1, 3, 45, true, 'PG01', 'PG20']); assert.equal(asked(screenCall()).page, undefined, 'the first page is the default and is not sent');
  calls.length = 0; const p3 = await L.lensScreen({ category: 'paged', order: 'volume_desc', page: '3' }); assert.deepEqual([p3.rows.length, p3.page, p3.pages, p3.total, p3.more, p3.rows.map(r => r.symbol)], [5, 3, 3, 45, false, ['PG41', 'PG42', 'PG43', 'PG44', 'PG45']]); assert.equal(asked(screenCall()).page, '3');
  assert.deepEqual(paths(), ['/coins/megafilter', '/onchain/networks/solana/tokens/multi/A,A,A,A,A'], 'a page costs two requests: the screen and its pools');
  const past = await L.lensScreen({ category: 'paged', page: 9 }); assert.deepEqual([past.rows.length, past.page, past.total, past.more], [0, 9, 45, false]);
});

test('a screen when part of it cannot be read: the list of coins, the pools, a Demo key, a key Coingecko refuses', async () => {
  // Coingecko's list of coins is down: each coin of the page is read by itself, and the page is whole
  setup({ fail: p => (p === '/coins/list' ? { status: 503, body: { error: 'down' } } : null) }); const a = await L.lensScreen({ preset: 'small' }); assert.deepEqual(a.rows.map(r => r.symbol), ['RUNR', 'DIPY', 'NEWL']); assert.deepEqual(a.leftOut, { noMint: 0, noPool: 0, thin: 0 });
  assert.deepEqual(paths().filter(p => p.startsWith('/coins/') && p !== '/coins/megafilter' && p !== '/coins/list').sort(), ['/coins/dipper', '/coins/new-listing', '/coins/runner-token']);
  // a coin whose mint cannot be had at all is left out and counted, not shown without an address
  setup({ fail: p => (p === '/coins/list' ? { status: 503, body: { error: 'down' } } : p === '/coins/dipper' ? { status: 404, body: { error: 'coin not found' } } : null) }); const b = await L.lensScreen({ preset: 'small' }); assert.deepEqual([b.rows.map(r => r.symbol), b.leftOut, b.total], [['RUNR', 'NEWL'], { noMint: 1, noPool: 0, thin: 0 }, 3]);
  // the pools cannot be read: the rows stand on Coingecko's coin figures, the dollars in the pools are unknown (null, not zero), no token is left out for a floor that could not be measured, and the answer says so
  setup({ fail: p => (p.startsWith('/onchain/networks/solana/tokens/multi/') ? { status: 500, body: { error: 'boom' } } : null) }); const c = await L.lensScreen({ preset: 'dips' });
  assert.deepEqual(c.rows.map(r => [r.symbol, r.mint, r.liquidityUsd, r.onchainVolume24hUsd, r.pool, r.priceUsd, r.marketCapUsd, r.buys1h]), [['DIPY', MINTS.DIPY, null, null, '', 0.012, 12_000_000, null]]); assert.equal(c.gaps.length, 1); assert.match(c.gaps[0], /^The dollars in these tokens' pools could not be read just now \(.+\)\.$/); assert.deepEqual(c.leftOut, { noMint: 0, noPool: 0, thin: 0 }); assert.ok(!c.gaps[0].includes(KEY));
  // a coin that moves on other venues while nobody has traded its token on Solana for a day: Coingecko's screen passes it, and there is nothing here to read or to buy
  setup({ universe: UNIVERSE.map(u => (u.id === 'DIPY' ? { ...u, pools: u.pools.map(p => ({ ...p, vol24: 0 })) } : u)) }); const idle = await L.lensScreen({ preset: 'small' }); assert.deepEqual([idle.rows.map(r => r.symbol), idle.leftOut, idle.total], [['RUNR', 'NEWL'], { noMint: 0, noPool: 1, thin: 0 }, 3]);
  // the megafilter itself is down: an error, never an empty list that reads as "nothing passes"
  setup({ fail: p => (p === '/coins/megafilter' ? { status: 500, body: { error: 'boom' } } : null) }); await assert.rejects(() => L.lensScreen({ preset: 'dips' }), e => e instanceof CG.CgError && e.status === 500);
  // a Demo key: the megafilter is a paid plan's endpoint, so nothing is asked and the answer says which plan
  setup({ e: { COINGECKO_API_PLAN: 'demo' } }); await assert.rejects(() => L.lensScreen({ preset: 'dips' }), e => e instanceof L.LensError && e.statusCode === 403 && e.code === 'PLAN' && /Analyst and above/.test(e.message) && /Trending and New work as they are/.test(e.message)); assert.equal(calls.length, 0);
  const tr = await L.lensFeed('trending'); assert.ok(tr.rows.length > 0, 'and the other feeds are untouched on a Demo key');
  // a paid key Coingecko still refuses (a plan below the endpoint's): the same answer, with Coingecko's words and never the key
  setup({ fail: p => (p === '/coins/megafilter' ? { status: 403, body: { status: { error_code: 10005, error_message: `This request is limited to paid plan subscribers. key ${KEY}` } } } : null) });
  await assert.rejects(() => L.lensScreen({ preset: 'dips' }), e => e instanceof L.LensError && e.statusCode === 403 && e.code === 'PLAN' && /Coingecko refused this server's key for the megafilter/.test(e.message) && !e.message.includes(KEY));
  // no key at all: nothing is read
  setup({ e: { COINGECKO_API_KEY: '' } }); await assert.rejects(() => L.lensScreen({ preset: 'dips' }), e => e instanceof CG.CgError && e.code === 'NO_KEY'); assert.equal(calls.length, 0);
});

test('what the app needs before a screen is asked: the screens, the bounds, whether this key can screen, the categories', async () => {
  setup(); const s = await L.lensScreens({}, { demo: true }); assert.deepEqual([s.ok, s.live, s.demo, s.available, s.reason, s.perPage, s.categories], [true, true, true, true, '', 20, undefined]); assert.equal(calls.length, 0, 'the screens on offer cost no request');
  assert.deepEqual(s.presets.map(x => x.id), L.SCREENS.map(x => x.id)); assert.deepEqual(Object.keys(s.presets[0]), ['id', 'title', 'blurb', 'words']); assert.deepEqual(s.presets[2], { id: 'dips', title: 'Dips that still trade', blurb: 'Down 25% or more over 7 days, and $250,000 or more still traded today.', words: ['market cap $2.00M or more', '$250.0K or more traded in 24 hours', '$5,000 or more in its pools on Solana', 'down 25% or more over 7 days', 'the most traded first'] }); assert.equal(s.liqMinUsd, 5000);
  assert.deepEqual(s.params, { amounts: ['mc_min', 'mc_max', 'vol_min', 'vol_max', 'fdv_min', 'fdv_max', 'price_min', 'price_max', 'liq_min'], percents: ['float_min', 'float_max', 'change_min', 'change_max'], change: ['1h', '24h', '7d', '14d', '30d'], orders: [...CG.MEGAFILTER.orders], category: true, page: true });
  // every bound the app is told it may send is one the screen reads
  for (const k of [...s.params.amounts, ...s.params.percents]) assert.equal(L.screenFilters({ [k]: '5', change: '24h' }).errors.length, 0, k);
  const c = await L.lensScreens({ categories: true }); assert.deepEqual(paths(), ['/coins/categories/list']); assert.equal(c.categories.length, CATEGORIES.length); assert.deepEqual(c.categories.slice(0, 6).map(x => [x.id, x.suggested]), [['ai-agents', true], ['depin', true], ['meme-token', true], ['pump-fun', true], ['solana-meme-coins', true], ['tokenized-stock', true]], 'Solana\'s own corners and four sectors as a whole come first, by name');
  assert.deepEqual(c.categories.slice(6).map(x => [x.name, x.suggested]), [['Base Meme', undefined], ['Decentralized Finance (DeFi)', undefined], ['Layer 1 (L1)', undefined]], 'another chain\'s corner is not suggested for a screen held to Solana'); assert.equal(c.categoriesError, undefined);
  setup({ fail: p => (p === '/coins/categories/list' ? { status: 500, body: { error: 'boom' } } : null) }); const down = await L.lensScreens({ categories: true }); assert.deepEqual(down.categories, []); assert.match(down.categoriesError, /500|boom|Coingecko/i); assert.equal(down.available, true, 'the screens still work without the list of categories');
  setup({ e: { COINGECKO_API_PLAN: 'demo' } }); const demo = await L.lensScreens({}); assert.deepEqual([demo.available, demo.reason], [false, "Coingecko's megafilter needs a paid plan (Analyst and above); this server's key is on the Demo plan."]); assert.deepEqual(L.lensStatus().screens, { available: false, presets: 7 });
  setup({ e: { COINGECKO_API_KEY: '' } }); const off = await L.lensScreens({ categories: true }); assert.deepEqual([off.live, off.available, off.reason, off.categories], [false, false, 'This server has no Coingecko API key.', undefined]); assert.equal(calls.length, 0);
  setup(); assert.deepEqual(L.lensStatus().screens, { available: true, presets: 7 });
  void OTHER_COINS;
});

test('where the levels turn', () => {
  const base = { token: {}, market: { liquidityUsd: 50_000, poolCount: 1, openedAt: NOW - 90 * 86_400 }, chain: { program: 'spl' }, now: NOW }; const lv = (f, id) => L.buildFindings(f).find(x => x.id === id)?.level;
  for (const [usd, want] of [[999, 'bad'], [1000, 'warn'], [9999, 'warn'], [10_000, 'good']]) assert.equal(lv({ ...base, market: { ...base.market, liquidityUsd: usd } }, 'liquidity'), want, `liquidity ${usd}`);
  for (const [age, want] of [[60, 'warn'], [3599, 'warn'], [3600, 'warn'], [86_399, 'warn'], [86_400, 'info']]) assert.equal(lv({ ...base, market: { ...base.market, openedAt: NOW - age } }, 'age'), want, `age ${age}`);
  const conc = t => ({ ...base, holders: [{}], conc: { top10WalletPct: t, leftOutPct: 0, largest: null } }); for (const [t, want] of [[29.9, 'good'], [30, 'warn'], [49.9, 'warn'], [50, 'bad']]) assert.equal(lv(conc(t), 'holders'), want, `top ten ${t}`);
  const one = p => ({ ...conc(10), conc: { top10WalletPct: 10, leftOutPct: 0, largest: { wallet: addr('w'), pct: p, kind: 'wallet' } } }); assert.deepEqual([lv(one(9.9), 'whale'), lv(one(10), 'whale'), lv(one(20), 'whale')], [undefined, 'warn', 'bad']); assert.equal(lv({ ...one(30), conc: { ...one(30).conc, largest: { wallet: addr('w'), pct: 30, kind: 'dev' } } }, 'whale'), undefined, 'the developer has a line of its own');
  const dev = p => ({ ...base, info: { developer: addr('d'), developerPct: p } }); assert.deepEqual([lv(dev(0), 'dev'), lv(dev(9.9), 'dev'), lv(dev(10), 'dev'), lv(dev(20), 'dev')], ['info', 'info', 'warn', 'bad']);
  const first = (pct, wallets) => ({ ...base, first: { status: 'ok', source: 'Coingecko', unit: 'block', secondsAfterOpen: 3, firstBlockWallets: wallets, devInFirstBlock: false, stillHolding: { ofFirstBlock: 0 }, rings: { block: { buys: wallets, wallets, pctSupply: pct, usd: 10 } } } });
  assert.deepEqual([lv(first(4.9, 1), 'first'), lv(first(5, 1), 'first'), lv(first(1, 3), 'first'), lv(first(20, 1), 'first'), lv(first(0, 0), 'first')], ['good', 'warn', 'warn', 'bad', 'good'], 'three wallets in one block are a bundle whatever they bought'); assert.match(L.buildFindings(first(1, 3)).find(f => f.id === 'first').text, /3 seconds after the pool opened/);
  const lock = p => ({ ...base, main: { lockedPct: p } }); assert.deepEqual([lv(lock(0), 'locked'), lv(lock(49.9), 'locked'), lv(lock(50), 'locked'), lv(lock(90), 'locked'), lv({ ...base, main: { lockedPct: null } }, 'locked')], ['warn', 'warn', 'info', 'good', undefined]);
  const pull = (rem, pct) => ({ ...base, liquidity: { covered: true, removed24hUsd: rem, removedVsNowPct: pct } }); assert.deepEqual([lv(pull(100, 19.9), 'pulled'), lv(pull(100, 20), 'pulled'), lv(pull(100, 50), 'pulled'), lv(pull(0, null), 'pulled')], [undefined, 'warn', 'bad', undefined]);
  const press = (buy, sell) => ({ ...base, main: { buyUsd: { h1: buy }, sellUsd: { h1: sell } } }); assert.deepEqual([lv(press(400, 800), 'pressure'), lv(press(100, 150), 'pressure'), lv(press(300, 400), 'pressure'), lv(press(100, 950), 'pressure')], ['warn', undefined, undefined, 'warn'], 'twice as much sold as bought, on at least $1,000 of trading');
  assert.deepEqual([lv({ ...base, market: { ...base.market, change: { h24: -50 } } }, 'drop'), lv({ ...base, market: { ...base.market, change: { h24: -49.9 } } }, 'drop')], ['warn', undefined]);
  const fee = bps => ({ ...base, chain: { transferFee: { bps } } }); assert.deepEqual([lv(fee(0), 'transferfee'), lv(fee(100), 'transferfee'), lv(fee(1000), 'transferfee')], [undefined, 'warn', 'bad']); assert.equal(lv({ ...base, chain: { hook: addr('h') } }, 'hook'), 'bad'); assert.equal(lv({ ...base, chain: { nonTransferable: true } }, 'nontransferable'), 'bad'); assert.equal(lv({ ...base, chain: { frozenByDefault: true } }, 'frozen'), 'bad');
  assert.deepEqual([lv({ ...base, main: { idle24h: true } }, 'idle'), lv({ ...base, info: { honeypot: 'yes' } }, 'honeypot'), lv({ ...base, info: { honeypot: 'unknown' } }, 'honeypot')], ['warn', 'bad', undefined]);
  // the verdict: red flags first, then things to weigh; clean only when the three it stands on were read
  const F = (level, id) => ({ id, level, title: id, text: '', source: 'x' }); const three = [F('good', 'mint'), F('good', 'liquidity'), F('good', 'holders')];
  assert.deepEqual([L.verdictOf(three).level, L.verdictOf(three.slice(0, 2)).level, L.verdictOf([F('good', 'mint'), F('info', 'curve'), F('good', 'holders')]).level, L.verdictOf([...three, F('warn', 'age')]).headline, L.verdictOf([...three, F('bad', 'a'), F('bad', 'b')]).headline, L.verdictOf([]).headline], ['good', 'unknown', 'good', 'One thing to weigh', '2 red flags', 'Too little to go on']);
  assert.equal(L.verdictOf([F('bad', 'x')], ['gap']).incomplete, true); assert.equal(L.verdictOf(three).note, L.DISCLAIMER);
  assert.deepEqual([L.money(4000), L.money(21_000), L.money(4_200_000), L.money(640), L.money(0.5), L.pctText(24), L.pctText(43.75), L.pctText(2.053), L.pctText(0.004), L.span(100), L.span(5 * 3600), L.span(400 * 86_400)], ['$4,000', '$21.0K', '$4.20M', '$640', '$0.50', '24%', '43.8%', '2.05%', '0.004%', '2 minutes', '5 hours', '13 months']);
});
