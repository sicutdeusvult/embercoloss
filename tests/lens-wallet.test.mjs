// 👛 Lens, a wallet, offline: what a scan turns into, how Coingecko's four wallet endpoints are read into holdings, a way out, what the
// wallet made and what it did, where each finding's level turns, and that a reading with a hole in it says so. The upstream is
// tests/helpers/lens-fixtures.mjs (hand-written answers in Coingecko's shapes; nothing here is market data, and every wallet is a key
// derived from a label), and no request leaves the process.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as CG from '../solana/coingecko.mjs';
import * as L from '../solana/lens.mjs';
import * as LW from '../solana/lens-wallet.mjs';
import { fakeFetch, KEY, MINTS, NOW, UNIVERSE, USDC, WSOL, WALLETS, SOL_PRICE, addr } from './helpers/lens-fixtures.mjs';

const calls = []; let clock = NOW * 1000; let env = {};
function setup({ fail = null, e = {}, universe = UNIVERSE } = {}) {
  calls.length = 0; clock = NOW * 1000; env = { COINGECKO_API_KEY: KEY, COINGECKO_API_BASE: 'https://fixture.test/api/v3', ...e }; CG.cgReset(); L.lensReset(); LW.lensWalletReset();
  CG._deps.env = () => env; CG._deps.now = () => clock; CG._deps.sleep = async ms => { clock += ms; }; CG._deps.fetch = fakeFetch({ calls, fail, universe, now: () => Math.floor(clock / 1000) }); L._deps.env = () => env; L._deps.now = () => clock;
}
const near = (a, b, tol, msg = '') => assert.ok(Math.abs(a - b) <= tol, `${msg} expected ${b}, got ${a}`);
const finding = (v, id) => v.findings.find(f => f.id === id); const asked = () => calls.filter(c => c.path.includes('/wallets/')).map(c => c.path.split('/').pop()).sort().join();
const refused = part => p => (p.endsWith(`/${part}`) && p.includes('/wallets/') ? { status: 403, body: { status: { error_code: 10005, error_message: 'This request is limited to paid plans' } } } : null);

test('what a camera, a clipboard or a share hands over becomes a wallet to read', () => {
  const W = WALLETS.dev; const k = s => { const r = LW.parseWallet(s); return [r.kind, r.address || '', r.from || '']; };
  assert.deepEqual(k(W), ['wallet', W, 'an address']); assert.deepEqual(k(`  ${W}\n`), ['wallet', W, 'an address']);
  assert.deepEqual(k(`https://solscan.io/account/${W}`), ['wallet', W, 'solscan.io']); assert.deepEqual(k(`https://explorer.solana.com/address/${W}?cluster=mainnet-beta`), ['wallet', W, 'explorer.solana.com']); assert.deepEqual(k(`https://solana.fm/address/${W}/tokens`), ['wallet', W, 'solana.fm']);
  assert.deepEqual(k(`https://jup.ag/portfolio/${W}`), ['wallet', W, 'jup.ag']); assert.deepEqual(k(`birdeye.so/profile/${W}?chain=solana`), ['wallet', W, 'birdeye.so'], 'a link without its scheme'); assert.deepEqual(k(`https://example.app/view?wallet=${W}&tab=1`), ['wallet', W, 'example.app'], 'the address in the query');
  assert.deepEqual(k(`https://embercurve.fun/parity/wallet/${W}`), ['wallet', W, 'embercurve.fun']);
  assert.deepEqual(k(`solana:${W}?amount=5&spl-token=${MINTS.RUGGY}&label=Shop`), ['wallet', W, 'a Solana Pay request'], 'Solana Pay: the wallet it pays, not the token it asks for'); assert.equal(LW.parseWallet('solana:not-an-address?amount=1').kind, 'none');
  assert.deepEqual(k(`send it to ${W} please`), ['wallet', W, 'text']); const sig = '5'.repeat(88); assert.equal(LW.parseWallet(sig).kind, 'none', 'a transaction signature is not an address cut short');
  for (const s of ['', '   ', 'hello', 'https://solscan.io/', '$BONK']) { const r = LW.parseWallet(s); assert.equal(r.kind, 'none', s); assert.ok(r.reason.length > 10); }
  assert.match(LW.parseWallet('https://solscan.io/').reason, /solscan\.io.*carries no wallet address/);
});

test('the way out: what a sale of all of one holding would fetch, and where the levels turn', () => {
  const x = (valueUsd, poolsUsd, type = 'spl') => LW.exitOf({ valueUsd, poolsUsd, type });
  // a thousand dollars of a token whose pools hold a hundred thousand: half of that pays, and 1000 * 50000 / 51000 comes out
  near(x(1000, 100_000).usd, 980.39, 0.005); near(x(1000, 100_000).lossPct, 1.96, 0.005); assert.equal(x(1000, 100_000).level, 'liquid');
  assert.equal(x(1100, 100_000).level, 'heavy', '2% given up or more is heavy'); assert.equal(x(12_400, 100_000).level, 'heavy'); assert.equal(x(12_600, 100_000).level, 'stuck', 'a fifth or more is stuck');
  assert.deepEqual(x(14_880, 48_000), { usd: 9185.19, lossPct: 38.27, level: 'stuck' }); assert.deepEqual(x(500, 0), { usd: 0, lossPct: 100, level: 'stuck' }, 'priced, and nothing in a pool');
  assert.deepEqual(x(2655, null, 'native'), { usd: 2655, lossPct: 0, level: 'liquid' }, 'the native coin is taken as liquid'); assert.deepEqual(x(700, null), { usd: null, lossPct: null, level: 'unknown' }, 'priced with no pool figure: not counted either way');
  assert.deepEqual(x(null, 5000), { usd: null, lossPct: null, level: 'unpriced' }); assert.deepEqual(x(0, 5000), { usd: 0, lossPct: null, level: 'liquid' });
});

test('a wallet, read: what it holds, how much of it could be sold, what it made and what it did', async () => {
  setup(); const v = await LW.lensWallet(WALLETS.dev); assert.equal(v.ok, true); assert.equal(v.kind, 'wallet'); assert.equal(v.address, WALLETS.dev); assert.deepEqual(v.scanned, { kind: 'wallet', from: 'an address' }); assert.equal(v.at, NOW); assert.equal(v.updatedAt, NOW - 40);
  assert.equal(asked(), 'balances,pnl,trades,transfers', 'four requests, one to each wallet endpoint'); assert.equal(v.attribution.fixture, true, 'a server pointed at a fixture says so'); assert.match(v.source, /Coingecko wallet endpoints/);
  // the holdings: the most valuable first, the ones with no price last, each with its part of the wallet
  assert.deepEqual(v.holdings.map(h => h.symbol), ['RUGGY', 'SOL', 'USDC', 'SOLID', 'TRAP', 'NOPRC', '']); const [ruggy, sol, usdc, solid, trap, noprc, lost] = v.holdings;
  assert.deepEqual([v.totals.valueUsd, v.totals.holdings, v.totals.read, v.totals.priced, v.totals.unpriced], [21_367, 7, 7, 5, 2]); near(ruggy.sharePct, 14_880 / 21_367 * 100, 0.006); assert.deepEqual([ruggy.valueUsd, ruggy.balance, ruggy.poolsUsd, ruggy.type, sol.type, sol.valueUsd], [14_880, 124_000_000, 48_000, 'spl', 'native', 12.5 * SOL_PRICE]);
  assert.deepEqual([noprc.priceUsd, noprc.valueUsd, noprc.sharePct, noprc.exit.level], [null, null, null, 'unpriced'], 'no price: worth nothing here, not a guess'); assert.deepEqual([lost.balance, lost.mint.length > 30, lost.exit.level], [null, true, 'unpriced'], 'a token Coingecko cannot resolve is listed by its address with no amount');
  assert.deepEqual(v.rest, { count: 0, valueUsd: 0 }); assert.equal(solid.coingeckoId, 'solid-coin'); assert.equal(solid.change24hPct, 2.1);
  // the way out, holding by holding and for the wallet
  assert.deepEqual([ruggy.exit, trap.exit.level, solid.exit.level, usdc.exit.level, sol.exit], [{ usd: 9185.19, lossPct: 38.27, level: 'stuck' }, 'stuck', 'liquid', 'liquid', { usd: 2655, lossPct: 0, level: 'liquid' }]); near(trap.exit.usd, 462 * 320 / 782, 0.006);
  near(v.totals.exitUsd, 9185.19 + 2655 + 1840 * 450e6 / (450e6 + 1840) + 1530 * 2.1e6 / (2.1e6 + 1530) + 462 * 320 / 782, 0.02); assert.equal(v.totals.exitOfUsd, 21_367); near(v.totals.exitPct, v.totals.exitUsd / 21_367 * 100, 0.006); assert.equal(v.totals.exitUnknownUsd, 0);
  // what it holds now, over a day: each holding's value against what the same balance was worth a day before
  const day = [[14_880, -34], [2655, 1.5], [1840, 0], [1530, 2.1], [462, -71]].reduce((a, [val, ch]) => a + val - val / (1 + ch / 100), 0); near(v.totals.dayUsd, day, 0.006); near(v.totals.dayPct, day / (21_367 - day) * 100, 0.006, 'against what the same balances were worth a day before'); assert.ok(v.totals.dayPct < -28 && v.totals.dayPct > -30);
  assert.deepEqual([v.allocation.top.symbol, v.allocation.solPct, v.allocation.dollarsPct], ['RUGGY', sol.sharePct, usdc.sharePct]); near(v.allocation.top3Pct, (14_880 + 2655 + 1840) / 21_367 * 100, 0.006);
  // what it made: Coingecko's totals over everything it swapped, the best and the worst of them, and each holding's own line
  assert.deepEqual([v.pnl.tokens, v.pnl.complete, v.pnl.realizedUsd, v.pnl.best.map(x => x.symbol), v.pnl.worst.map(x => [x.symbol, x.realizedUsd])], [3, true, -170, ['SOLID'], [['GONE', -480]]]); near(v.pnl.unrealizedUsd, 14_880 - 900 + 9000 * (0.17 - 0.15), 1e-6);
  assert.deepEqual([ruggy.pnl.boughtUsd, ruggy.pnl.buys, ruggy.pnl.realizedUsd, solid.pnl.realizedUsd, trap.pnl, sol.pnl], [900, 2, 0, 310, null, null]); near(ruggy.pnl.unrealizedUsd, 13_980, 1e-6);
  // what it did this week: swaps and transfers in one list, the newest first, and a swap's own leg is not said twice
  assert.deepEqual(v.activity.rows.map(a => [a.kind, NOW - a.at, a.kind === 'swap' ? `${a.gave.symbol}>${a.got.symbol}` : a.symbol]), [['swap', 17_760, 'SOL>RUGGY'], ['swap', 18_000, 'SOL>RUGGY'], ['out', 86_400, 'USDC'], ['swap', 172_800, 'SOLID>USDC'], ['in', 173_400, 'TRAP'], ['swap', 518_400, 'GONE>SOL']]);
  assert.deepEqual([v.activity.swaps, v.activity.in, v.activity.out, v.activity.more, v.activity.lastAt], [4, 1, 1, 0, NOW - 17_760]); assert.deepEqual([v.activity.rows[2].other, v.activity.rows[4].other, v.activity.rows[0].usd, v.activity.rows[0].dex], [addr('a-friend'), addr('TRAP-dev'), 897, 'pumpswap']);
  // its first buy is the first trade of RUGGY's own pool: the same transaction, from the wallet's side (the doctor checks this against Coingecko)
  assert.deepEqual([v.activity.rows[1].tx, v.activity.rows[1].usd, v.activity.rows[1].got.amount], ['SigRUGGY0'.padEnd(64, 'x'), 3, 30_000_000]);
  assert.deepEqual(v.came, [{ mint: MINTS.TRAP, symbol: 'TRAP' }], 'it holds TRAP, TRAP came in by transfer, and no swap of its own bought it'); assert.deepEqual(v.gaps, []); assert.deepEqual(v.read, { pnl: true, trades: true, transfers: true }); assert.deepEqual(v.rules, { okPct: 2, stuckPct: 20, days: 7 });
});

test('the findings of a wallet: each a fact with its level and its source, and a verdict that counts them', async () => {
  setup(); const v = await LW.lensWallet(WALLETS.dev); assert.deepEqual(v.findings.map(f => [f.id.replace(/:.*/, ''), f.level]), [['exit', 'warn'], ['out', 'warn'], ['out', 'warn'], ['one', 'warn'], ['worth', 'info'], ['unpriced', 'info'], ['pnl', 'info'], ['came', 'info'], ['activity', 'info']], 'what to weigh first, then the plain facts');
  assert.match(finding(v, 'exit').title, /^About \$15\.4K of \$21\.4K could come out$/); assert.match(finding(v, 'exit').text, /about \$15\.4K of the \$21\.4K would come out \(72\.1%\)\. An estimate from the dollars in each token's pools\.$/); assert.equal(finding(v, 'exit').source, 'Lens, from Coingecko\'s pool figures');
  assert.match(finding(v, `out:${MINTS.RUGGY}`).text, /^\$14\.9K of RUGGY at the last price, and \$48\.0K in all its pools: selling it all would give up about 38\.3%\.$/); assert.match(finding(v, `out:${MINTS.TRAP}`).title, /^TRAP: larger than its pools can pay$/);
  assert.match(finding(v, 'one').text, /^One token, RUGGY, is 69\.6% of what this wallet holds/); assert.match(finding(v, 'worth').title, /^\$21\.4K at the last prices$/); assert.match(finding(v, 'worth').text, /^7 tokens, 5 with a price; what it holds now is down/);
  assert.match(finding(v, 'unpriced').text, /no price for 2 tokens here: they count as nothing, not as a guess/); assert.match(finding(v, 'pnl').title, /^-\$170 taken out, \+\$14\.2K on paper$/); assert.match(finding(v, 'pnl').text, /the 3 tokens this wallet swapped\. A token that came in by transfer has no buying price in it\.$/);
  assert.match(finding(v, 'came').text, /^TRAP arrived this week by transfer, and Coingecko has no swap in which this wallet bought it\.$/); assert.match(finding(v, 'activity').text, /^4 swaps, 1 in and 1 out by transfer; the last 5 hours ago\.$/);
  assert.ok(v.findings.every(f => f.title && f.text && /Coingecko|Lens/.test(f.source)), 'every line names where it came from');
  assert.deepEqual([v.verdict.level, v.verdict.headline, v.verdict.counts, v.verdict.incomplete], ['warn', '4 things to weigh', { bad: 0, warn: 4, good: 0, info: 5, gaps: 0 }, false]); assert.match(v.verdict.summary, /^About \$15\.4K of \$21\.4K could come out\. RUGGY: larger than its pools can pay\.$/); assert.equal(v.verdict.note, LW.WALLET_NOTE);
  // a wallet of SOL, dollars and a token whose pools are far larger than what it holds: what it says it is worth, it could sell
  const s = await LW.lensWallet(WALLETS.steady); assert.deepEqual(s.findings.map(f => [f.id, f.level]), [['exit', 'good'], ['worth', 'info'], ['one', 'info'], ['pnl', 'info'], ['activity', 'info']]); assert.deepEqual([s.verdict.level, s.verdict.headline], ['good', 'What it says it is worth, it could sell']);
  assert.match(finding(s, 'one').text, /^USDC is 50\.\d+% of what this wallet holds\.$/, 'half of it in dollars is a fact, not a warning'); assert.match(finding(s, 'activity').title, /^Nothing moved in 7 days$/); assert.match(finding(s, 'pnl').title, /^Nothing taken out yet, \+\$1,000 on paper$/); assert.ok(s.totals.exitPct > 99.9);
  // most of what a wallet says it is worth could not be sold for it: the one red level a wallet has
  const thin = UNIVERSE.map(u => (u.id === 'RUGGY' ? { ...u, pools: u.pools.map(p => ({ ...p, usd: [1500, 1500] })) } : u)); setup({ universe: thin }); const b = await LW.lensWallet(WALLETS.dev);
  assert.deepEqual([b.verdict.level, b.verdict.headline, finding(b, 'exit').level], ['bad', 'Worth less than it says', 'bad']); assert.ok(b.totals.exitPct < 50); assert.match(b.verdict.summary, /^About \$7,\d{3} of \$21\.4K could come out\.$/);
  // an address that holds nothing (a wallet nobody uses, or a token's mint read as a wallet)
  setup(); const e = await LW.lensWallet(WALLETS.nobody); assert.deepEqual(e.findings.map(f => f.id), ['empty']); assert.deepEqual([e.verdict.level, e.verdict.headline, e.holdings, e.totals.valueUsd, e.totals.exitPct, e.pnl.tokens, e.activity.rows], ['unknown', 'Nothing to read', [], 0, null, 0, []]); assert.match(e.verdict.summary, /holds nothing Coingecko can see/);
});

test('a part that cannot be read is a line in the gaps, and the holdings are what the reading stands on', async () => {
  setup({ fail: refused('pnl') }); const a = await LW.lensWallet(WALLETS.dev); assert.equal(a.pnl, null); assert.deepEqual(a.read, { pnl: false, trades: true, transfers: true }); assert.equal(finding(a, 'pnl'), undefined); assert.equal(finding(a, 'came'), undefined, 'without the PnL nobody can say a token was never bought'); assert.ok(a.holdings.every(h => h.pnl === null));
  assert.equal(a.gaps.length, 1); assert.match(a.gaps[0], /^Coingecko refuses this server's key for the wallet's PnL \(Coingecko answered 403/); assert.deepEqual([a.verdict.incomplete, a.verdict.counts.gaps, a.verdict.level], [true, 1, 'warn']); assert.equal(a.holdings.length, 7);
  setup({ fail: p => (/\/(trades|transfers)$/.test(p) && p.includes('/wallets/') ? { status: 500, body: { error: 'boom' } } : null) }); const b = await LW.lensWallet(WALLETS.dev); assert.equal(b.activity, null); assert.deepEqual(b.read, { pnl: true, trades: false, transfers: false }, 'not read is said apart from nothing happened'); assert.equal(finding(b, 'activity'), undefined); assert.equal(b.gaps.length, 2); assert.match(b.gaps.join(' '), /wallet's trades could not be read just now.*wallet's transfers could not be read just now/); assert.ok(!JSON.stringify(b).includes(KEY));
  setup({ fail: p => (p.endsWith('/transfers') ? { status: 400, body: { errors: [{ status: '400', title: 'network not supported' }] } } : null) }); const c = await LW.lensWallet(WALLETS.dev); assert.equal(c.activity.rows.length, 4, 'the swaps alone'); assert.equal(c.read.transfers, false); assert.deepEqual([c.activity.in, c.activity.out], [0, 0]); assert.equal(c.gaps.length, 1);
  // the holdings refused: there is no reading, and the error is Coingecko's own
  setup({ fail: refused('balances') }); await assert.rejects(LW.lensWallet(WALLETS.dev), e => e instanceof CG.CgError && e.status === 403);
  // nothing scanned, and a Demo key (the wallet endpoints are a paid plan's): said before a request is spent
  setup(); await assert.rejects(LW.lensWallet('hello'), e => e instanceof L.LensError && e.code === 'NOTHING' && e.statusCode === 400); assert.equal(calls.length, 0);
  setup({ e: { COINGECKO_API_PLAN: 'demo' } }); await assert.rejects(LW.lensWallet(WALLETS.dev), e => e.code === 'PLAN' && e.statusCode === 403 && /paid Coingecko plan/.test(e.message)); assert.equal(calls.length, 0); assert.equal(LW.walletStatus().available, false);
});

test('a reading is kept a minute, a long wallet says what was left out, and the server counts the wallets it reads', async () => {
  setup(); await LW.lensWallet(WALLETS.dev); const n = calls.length; const again = await LW.lensWallet(`https://solscan.io/account/${WALLETS.dev}`); assert.equal(calls.length, n, 'the same wallet from a link: nothing is asked'); assert.deepEqual([again.cached, again.scanned.from], [true, 'solscan.io']);
  const both = await Promise.all([LW.lensWallet(WALLETS.steady), LW.lensWallet(WALLETS.steady)]); assert.equal(calls.length, n + 4, 'two callers at once, one reading'); assert.equal(both[0].address, both[1].address); clock += 61_000; await LW.lensWallet(WALLETS.dev); assert.equal(calls.length, n + 7, 'and again after LENS_WALLET_SEC: the holdings, the swaps and the transfers are asked anew, what it made is good for two minutes');
  assert.deepEqual(LW.walletStatus(), { available: true, keptSec: 60, perMin: 30, perDay: 1000, readToday: 3, rules: LW.WALLET_RULES, note: LW.WALLET_NOTE }, 'three wallets were read fresh: the one from a link and the second caller cost nothing'); setup({ e: { LENS_WALLET_SEC: '5' } }); assert.equal(LW.walletStatus().keptSec, 10, 'never less than ten seconds');
  // 240 tokens: two pages of a hundred are read, forty are shown, and the rest is counted from Coingecko's own total
  const many = Array.from({ length: 240 }, (_, i) => ({ network: 'solana', address: addr(`many-${i}`), token_type: 'spl', name: `T${i}`, symbol: `T${i}`, decimals: 6, coingecko_coin_id: null, balance_raw: '1000000', balance: '1', price_usd: String(240 - i), value_usd: String(240 - i), h24_price_change_percentage: '0', total_reserve_in_usd: '50000000' }));
  setup({ fail: (p, u) => (p.endsWith('/balances') ? { status: 200, body: { data: { id: 'w', type: 'wallet_balance', attributes: { wallet_address: WALLETS.dev, total_value_usd: String(240 * 241 / 2), total_holdings: 240, networks: [], balances: many.slice((Number(u.searchParams.get('page') || 1) - 1) * 100, Number(u.searchParams.get('page') || 1) * 100) } } } } : null) });
  const big = await LW.lensWallet(WALLETS.dev); assert.deepEqual([big.holdings.length, big.totals.holdings, big.totals.read, big.rest.count, big.totals.valueUsd], [40, 240, 200, 200, 28_920]); assert.equal(big.rest.valueUsd, 28_920 - Array.from({ length: 40 }, (_, i) => 240 - i).reduce((a, b) => a + b, 0));
  assert.match(big.gaps[0], /^This wallet holds more than 200 tokens: the 200 most valuable were read, and Coingecko's total still counts the rest\.$/); assert.equal(calls.filter(c => c.path.endsWith('/balances')).length, 2);
  // the wallets read fresh in a minute are the whole server's: past them the answer says when to come back, and a wallet already read is still served
  setup({ e: { COINGECKO_WALLET_READS: '2' } }); await LW.lensWallet(WALLETS.dev); await LW.lensWallet(WALLETS.steady); await assert.rejects(LW.lensWallet(WALLETS.nobody), e => e.code === 'WALLET_BUSY' && e.status === 429 && /reads 2 wallets a minute/.test(e.message));
  assert.equal((await LW.lensWallet(WALLETS.dev)).cached, true); clock += 60_000; assert.equal((await LW.lensWallet(WALLETS.nobody)).ok, true);
});

test('the week\'s swaps and transfers as one list', () => {
  const names = new Map([['A', 'AAA']]); const t = (at, tx, gave, got) => ({ at, tx, gaveMint: gave, gaveAmount: 1, gotMint: got, gotAmount: 2, usd: 10.004, dex: 'orca' }); const x = (at, tx, direction, mint, symbol = '') => ({ at, tx, direction, mint, symbol, amount: 5, from: 'F', to: 'T' });
  const a = LW.readActivity([t(100, 's1', WSOL, 'A'), t(300, 's2', 'A', USDC)], [x(100, 's1', 'in', 'A'), x(200, 't1', 'out', 'B', 'BBB'), x(50, 't2', 'in', 'C')], names);
  assert.deepEqual(a.rows.map(r => [r.kind, r.at, r.kind === 'swap' ? `${r.gave.symbol}>${r.got.symbol}` : `${r.symbol}:${r.other}`]), [['swap', 300, 'AAA>USDC'], ['out', 200, 'BBB:T'], ['swap', 100, 'SOL>AAA'], ['in', 50, ':F']], 'a transfer in a swap\'s own transaction is that swap; a mint nobody named has no symbol, never a made-up one');
  assert.deepEqual([a.swaps, a.in, a.out, a.more, a.lastAt, a.rows[0].usd], [2, 1, 1, 0, 300, 10]); const long = LW.readActivity(Array.from({ length: 45 }, (_, i) => t(i, `s${i}`, 'A', USDC)), [], names); assert.deepEqual([long.rows.length, long.more, long.swaps], [30, 15, 45]);
  assert.deepEqual(LW.readActivity([], [], names), { rows: [], more: 0, swaps: 0, in: 0, out: 0, lastAt: null });
});
