// 🔎🔔 Lens and Watch smoke: starts a throwaway DEMO server whose Coingecko is the TEST FIXTURES of tests/helpers (hand-written answers
// in Coingecko's shapes on a loopback port; nothing here is market data) and walks both features over HTTP as the Seeker app does:
// a token read from an address, a link, a pool and a name; the verdicts; who got in first; an Ember coin beside Ember's own record; the
// screener (Coingecko's megafilter held to Solana: a screen on offer, bounds of one's own, what is not a filter); a wallet read from an
// address and from a link (Coingecko's four wallet endpoints: what it holds, the way out, what it made, what it did); a sign-in, a
// watchlist, a market that moves, the alert and its push; and a second server without a key, which must read nothing.
// No network, no RPC, no wallet. Part of `npm run check`.
//   node scripts/lens-smoke.mjs                    run and exit
//   node scripts/lens-smoke.mjs --serve [--port N] keep the fixture server up, to look at the app against it:
//                                                  EXPO_PUBLIC_EMBER_API=http://localhost:N npx expo start --web   (in the app's folder)
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { cleanEnvironment } from './demo-env.mjs';
import { startUpstream } from '../tests/helpers/lens-upstream.mjs';
import { MINTS, POOLS, KEY, WALLETS, addr } from '../tests/helpers/lens-fixtures.mjs';

const root = fileURLToPath(new URL('../', import.meta.url)); const serve = process.argv.includes('--serve'); const portArg = process.argv.indexOf('--port');
const freePort = () => new Promise(r => { const s = createServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => r(p)); }); });
const up = await startUpstream(); const data = mkdtempSync(join(tmpdir(), 'ember-lens-smoke-')); const children = [];
const demoEnv = dir => ({ EMBER_NO_ENV_FILE: '1', SOLANA_DEMO: '1', SOLANA_DEMO_FALLBACK: '0', SOLANA_READ_ONLY: '1', SOLANA_KEEPER_ENABLED: '0', SOLANA_PLATFORM_KEYPAIR: '', SOLANA_PLATFORM_PUBKEY: '', SOLANA_RPC_URL: '', SOLANA_RPC_URLS: '', SOLANA_RPC_WS_URL: '', EMERGENCY_FEES_ENABLED: '0', EMERGENCY_FEES_AUTO_EXECUTE: '0', EMERGENCY_FEES_DIR: join(dir, 'emergency'), DATA_DIR: dir, IMAGE_DIR: join(dir, 'images'), SOLANA_LAUNCHES_FILE: join(dir, 'launches.json'), EMBER_RINGS_SIM: '1', EMBER_RINGS_LIVE: '0', EMBER_RINGS_SEED: '', PINATA_JWT: '', PUBLIC_BASE_URL: '', SITE_URL: '', PUBLIC_URL: '', HOST: '127.0.0.1', POLY_AGENT_KEY: '', COINGECKO_API_KEY: '', COINGECKO_API_BASE: '', PYTH_API_KEY: '', PARITY_SAMPLE_SEC: '0', PARITY_RPC_URL: 'off', SOLANA_WATCH: '1', WATCH_PUSH: '1', EXPO_ACCESS_TOKEN: '', SOLANA_CORS_ORIGINS: '*' });
async function start(extra, port) {
  const logs = []; const child = spawn(process.execPath, ['server.mjs'], { cwd: root, env: { ...cleanEnvironment(), ...demoEnv(join(data, String(port))), PORT: String(port), ...extra }, stdio: ['ignore', 'pipe', 'pipe'] }); children.push(child);
  child.stdout.on('data', d => logs.push(String(d))); child.stderr.on('data', d => logs.push(String(d))); let gone = null; child.once('exit', code => { gone = code ?? 1; });
  for (let i = 0; i < 150; i++) { if (gone !== null) throw new Error(`the server exited (${gone}) before it answered; is port ${port} taken?\n${logs.join('').slice(-800)}`); try { const r = await fetch(`http://127.0.0.1:${port}/healthz`, { signal: AbortSignal.timeout(1000) }); if (r.ok) return { base: `http://127.0.0.1:${port}`, logs, child }; } catch {} await new Promise(r => setTimeout(r, 100)); }
  throw new Error(`server did not start\n${logs.join('')}`);
}
const stopOne = c => new Promise(r => { if (c.exitCode !== null || c.signalCode !== null) { r(); return; } c.once('exit', r); c.kill('SIGTERM'); setTimeout(() => { try { c.kill('SIGKILL'); } catch {} }, 8000).unref(); });
const stopAll = async () => { await Promise.all(children.map(stopOne)); await up.close(); };
let n = 0; const pass = s => { n++; console.log(`PASS ${s}`); };
const call = async (base, method, path, body) => { const r = await fetch(base + path, { method, headers: { accept: 'application/json', ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(20_000) }); const text = await r.text(); let j = {}; try { j = JSON.parse(text); } catch {} return { status: r.status, body: j, text }; };

try {
  const port = portArg >= 0 ? Number(process.argv[portArg + 1]) : await freePort(); const S = await start(up.env, port); const get = p => call(S.base, 'GET', `/api/solana${p}`); const post = (p, b) => call(S.base, 'POST', `/api/solana${p}`, b); const lens = q => get(`/lens?q=${encodeURIComponent(q)}`);
  const boot = S.logs.join(''); assert.ok(boot.includes('[lens] live: Coingecko pro plan'), `the server announces Lens\n${boot.slice(-600)}`); assert.ok(boot.includes('[watch] rounds every 60 s'), 'and the watch rounds'); assert.ok(!boot.includes(KEY)); pass('the server announces Lens and the watch rounds at start, without the key in either line');

  const st = (await get('/lens/status')).body; assert.equal(st.live, true); assert.equal(st.demo, true); assert.deepEqual([st.attribution.text, st.attribution.fixture, st.attribution.url], ['Test fixtures, not market data', true, ''], 'a server that reads the fixture upstream does not put Coingecko\'s name on what it shows'); assert.ok(!JSON.stringify(st).includes(KEY));
  pass('the status: live, on a demo server, reading fixtures and saying so');

  const r = (await lens(MINTS.RUGGY)).body; assert.equal(r.token.symbol, 'RUGGY'); assert.equal(r.verdict.level, 'bad'); assert.equal(r.verdict.headline, 'One red flag'); assert.equal(r.findings[0].id, 'first'); assert.equal(r.findings[0].source, 'Coingecko'); assert.match(r.findings[0].text, /5 wallets bought 24% of the supply in the first block that traded/);
  assert.deepEqual([r.first.status, r.first.unit, r.first.rings.block.wallets, r.first.rings.block.pctSupply, r.first.firstBlockWallets, r.first.stillHolding.ofFirstBlock, r.first.devInFirstBlock], ['ok', 'block', 5, 24, 5, 4, true]);
  assert.deepEqual(r.holders.top.slice(0, 3).map(h => h.kind), ['pool', 'dev', 'wallet']); assert.equal(r.holders.top10WalletPct, 41.3); assert.equal(r.liquidity.removed24hUsd, 21_000); assert.deepEqual(r.gaps, ['This server has no Solana RPC: the authorities are Coingecko\'s reading, and the Token-2022 extensions are not checked.']);
  assert.equal(r.findings.find(f => f.id === 'mint').source, 'Coingecko', 'with no RPC the authorities are Coingecko\'s reading, and say so'); assert.equal(r.attribution.fixture, true); assert.equal(r.demo, true); assert.equal(r.trade.tradable, true);
  pass('a bundled token read from its address: one red flag (five wallets, one block, 24% of the supply), four of them still holding, liquidity leaving');

  const viaLink = (await lens(`https://pump.fun/coin/${MINTS.RUGGY}`)).body; assert.equal(viaLink.token.mint, MINTS.RUGGY); assert.equal(viaLink.cached, true); const viaPool = (await lens(`https://www.geckoterminal.com/solana/pools/${POOLS['SOLID-orca']}`)).body; assert.equal(viaPool.token.symbol, 'SOLID');
  assert.equal(viaPool.verdict.level, 'good'); assert.equal(viaPool.verdict.headline, 'No red flags found'); assert.equal(viaPool.mainPool.address, POOLS['SOLID-clmm'], 'the main pool is the deepest, not the one that was scanned'); assert.equal(viaPool.holders.top.find(h => h.label === 'Binance 2').kind, 'named'); assert.equal(viaPool.liquidity.covered, false);
  pass('the same token from a pump.fun link (served from memory), and a clean one from a GeckoTerminal pool link');

  const trap = (await lens(MINTS.TRAP)).body; assert.equal(trap.verdict.level, 'bad'); assert.ok(trap.verdict.counts.bad >= 6); assert.equal(trap.findings[0].id, 'honeypot'); const twins = (await lens('twin')).body; assert.equal(twins.candidates.length, 2); assert.deepEqual(twins.candidates.map(c => c.name), ['Twin One', 'Twin Two']);
  const named = (await lens('$RUGGY')).body; assert.equal(named.token.mint, MINTS.RUGGY); const coin = (await lens('https://www.coingecko.com/en/coins/solid-coin')).body; assert.equal(coin.token.symbol, 'SOLID');
  pass('a honeypot reads as one; a ticker two tokens share asks which; a ticker one token owns and a Coingecko page are read straight');

  for (const [q, status, re] of [['', 400, /Nothing was scanned/], ['https://x.com/someone/status/1', 400, /carries no token address/], [addr('nobody'), 404, /Nothing answers to that address/], ['solana:' + addr('nobody') + '?amount=1', 400, /Solana Pay request for SOL/], ['https://www.coingecko.com/en/coins/bitcoin', 404, /no token on Solana/]]) { const x = await lens(q); assert.equal(x.status, status, `${q}: ${x.text.slice(0, 200)}`); assert.match(x.body.error, re); }
  pass('what cannot be read says why: nothing scanned, a link with no token in it, an address nobody answers to, a payment request, a coin that is not on Solana');

  const zero = (await lens('DemoMint000000000000000000000000000000000092')).body; assert.equal(zero.token.symbol, 'ZERO'); assert.equal(zero.ember.module.label, 'Holder rewards'); assert.equal(zero.first.source, 'Ember'); assert.equal(zero.first.taxed, true); assert.equal(zero.first.rings.block.wallets, 4);
  const zf = zero.findings.find(f => f.id === 'first'); assert.deepEqual([zf.source, zf.level, zf.title], ['Ember', 'info', 'Block 0 buyers paid 90%']); assert.ok(zero.findings.some(f => f.id === 'ember' && f.source === 'Ember')); assert.ok(zero.findings.some(f => f.id === 'curve')); assert.equal(zero.trade.ember, true); assert.equal(zero.trade.pool, 'DemoPool000000000000000000000000000000000092');
  assert.deepEqual(zero.sources.map(s => s.name), ['Coingecko', 'Ember']); const byLink = (await lens('https://embercurve.fun/t/DemoMint000000000000000000000000000000000092')).body; assert.equal(byLink.token.symbol, 'ZERO');
  pass('an Ember coin: Coingecko\'s market and holders beside Ember\'s own record of its creation block (four wallets, taxed 90%)');

  // ---- the screener: Coingecko's megafilter for coins, held to Solana, as the app's Screens tab asks for it
  const sc = (await get('/lens/screens?categories=1')).body; assert.deepEqual([sc.ok, sc.available, sc.demo, sc.presets.length, sc.perPage], [true, true, true, 7, 20]); assert.equal(sc.presets[0].id, 'runners'); assert.ok(sc.categories.length >= 8 && sc.categories[0].suggested === true); assert.equal(st.screens.available, true);
  const run = await get('/lens/feed?kind=screen&preset=runners'); assert.equal(run.status, 200, run.text.slice(0, 300)); const rv = run.body; assert.deepEqual([rv.kind, rv.preset, rv.title, rv.total, rv.page, rv.pages, rv.more, rv.demo, rv.attribution.fixture], ['screen', 'runners', 'Running today', 3, 1, 1, false, true, true]);
  assert.deepEqual(rv.rows.map(x => [x.symbol, x.mint, x.change24hPct, x.volume24hUsd, x.liquidityUsd]), [['RUNR', MINTS.RUNR, 41, 2_100_000, 290_000], ['NEWL', MINTS.NEWL, 22, 650_000, 185_000]]); assert.deepEqual(rv.leftOut, { noMint: 0, noPool: 1, thin: 0 }); assert.ok(!run.text.includes(KEY));
  const read = (await lens(rv.rows[0].mint)).body; assert.equal(read.token.symbol, 'RUNR', 'a row of a screen opens in Lens like any other token'); assert.ok(read.verdict.headline);
  const mine = (await get('/lens/feed?kind=screen&mc_min=1m&mc_max=100m&vol_min=250k&change=7d&change_max=-5&order=price_change_percentage_7d_asc')).body; assert.deepEqual([mine.title, mine.rows.map(x => x.symbol)], ['Your screen', ['DIPY', 'LOCK']]); assert.deepEqual(mine.words, ['market cap $1.00M to $100.00M', '$250.0K or more traded in 24 hours', '$5,000 or more in its pools on Solana', 'down 5% or more over 7 days', 'the biggest fall over 7 days first']);
  const deep = (await get('/lens/feed?kind=screen&preset=small&liq_min=200k')).body; assert.deepEqual([deep.rows.map(x => x.symbol), deep.leftOut, deep.liqMinUsd], [['RUNR', 'DIPY'], { noMint: 0, noPool: 0, thin: 1 }, 200_000], 'a token whose pools on Solana hold less than the floor is left out and counted');
  const cat = (await get('/lens/feed?kind=screen&category=depin')).body; assert.deepEqual(cat.rows.map(x => x.symbol), ['LOCK', 'TINY']);
  const badScreen = await get('/lens/feed?kind=screen&preset=nope&mc_min=lots'); assert.equal(badScreen.status, 400); assert.equal(badScreen.body.code, 'BAD_SCREEN'); assert.match(badScreen.body.error, /there is no screen called "nope".*mc_min: "lots" is not an amount in US dollars/);
  assert.equal((await get('/lens/feed?kind=trending')).body.kind, 'trending', 'the other feeds answer as before');
  pass('the screener: seven screens on offer, one run (three coins pass, two can be read, one is counted as left out), a row opened in Lens, bounds of one\'s own, a category, and a screen that is not one said in words');

  // ---- 👛 a wallet, read: any address, nothing connected (Coingecko's four wallet endpoints)
  const wal = await get(`/lens/wallet?q=${WALLETS.dev}`); assert.equal(wal.status, 200, wal.text.slice(0, 300)); const wv = wal.body; assert.deepEqual([wv.kind, wv.address, wv.demo, wv.attribution.fixture, wv.scanned.from], ['wallet', WALLETS.dev, true, true, 'an address']);
  assert.deepEqual(wv.holdings.map(h => h.symbol), ['RUGGY', 'SOL', 'USDC', 'SOLID', 'TRAP', 'NOPRC', '']); assert.deepEqual([wv.totals.valueUsd, wv.totals.priced, wv.totals.unpriced, wv.holdings[0].exit.level, wv.holdings[1].exit.level], [21_367, 5, 2, 'stuck', 'liquid']); assert.ok(wv.totals.exitPct > 70 && wv.totals.exitPct < 74);
  assert.deepEqual([wv.verdict.level, wv.verdict.headline, wv.pnl.tokens, wv.activity.swaps, wv.came.map(x => x.symbol), wv.gaps], ['warn', '4 things to weigh', 3, 4, ['TRAP'], []]); assert.ok(wv.findings.every(f => f.title && f.text && f.source));
  const wlink = (await get(`/lens/wallet?q=${encodeURIComponent(`https://solscan.io/account/${WALLETS.dev}`)}`)).body; assert.deepEqual([wlink.cached, wlink.scanned.from, wlink.totals.valueUsd], [true, 'solscan.io', 21_367]);
  const steady = (await get(`/lens/wallet?q=${WALLETS.steady}`)).body; assert.deepEqual([steady.verdict.level, steady.verdict.headline], ['good', 'What it says it is worth, it could sell']); const nobody = (await get(`/lens/wallet?q=${WALLETS.nobody}`)).body; assert.deepEqual([nobody.verdict.headline, nobody.holdings], ['Nothing to read', []]);
  const noWallet = await get('/lens/wallet?q=hello'); assert.equal(noWallet.status, 400); assert.equal(noWallet.body.code, 'NOTHING'); assert.match(noWallet.body.error, /No wallet address in that/);
  const asToken = await lens(WALLETS.steady); assert.equal(asToken.status, 404); assert.equal(asToken.body.readAs, 'wallet'); assert.match(asToken.body.error, /If it is a wallet, it can be read as one/);
  const wst = (await get('/lens/status')).body.wallets; assert.deepEqual([wst.available, wst.keptSec, wst.perMin, wst.perDay, wst.rules.stuckPct], [true, 60, 30, 1000, 20]); assert.ok(wst.readToday >= 1 && wst.readToday <= 20, 'the wallets this walk read are counted for the day'); assert.ok(!wal.text.includes(KEY));
  pass('a wallet read from its address and from an explorer link: seven holdings, 72% of it could come out, four things to weigh; one that could sell all of it; one that holds nothing; an address read as a token says where a wallet is read');

  // ---- Watch: a wallet signs in (the demo asks for no signature), follows a token, the market moves, the alert is raised and pushed
  const WALLET = addr('watcher'); const ch = (await post('/watch/challenge', { wallet: WALLET })).body; assert.match(ch.message, /wants you to sign in with your Solana account:\n/); assert.ok(ch.message.includes(WALLET)); assert.match(ch.message, /This is free/);
  assert.equal((await post('/watch/list', { session: 'nope' })).status, 401); assert.equal((await post('/watch/session', { wallet: WALLET, message: ch.message, signature: 'AAAA' })).status, 401, 'a signature that is not one');
  const sess = (await post('/watch/session', { wallet: WALLET, message: ch.message, signature: 'demo' })).body; assert.ok(sess.session.length > 30); assert.equal((await post('/watch/session', { wallet: WALLET, message: ch.message, signature: 'demo' })).status, 401, 'a challenge opens one session, once'); const session = sess.session;
  pass('signing in: a Sign in with Solana message, one session per challenge, nothing without one');

  const added = (await post('/watch/add', { session, mint: MINTS.RUGGY, rules: { up: 20, down: 10, liq: 30, holder: false } })).body; assert.equal(added.added, true); assert.equal(added.items.length, 1); assert.deepEqual([added.items[0].symbol, added.items[0].rules.up, added.items[0].base.priceUsd, added.items[0].base.liquidityUsd], ['RUGGY', 20, 0.00012, 48_000]); assert.equal(added.limits.items, 8);
  assert.equal((await post('/watch/add', { session, mint: addr('nobody') })).status, 404); assert.equal((await post('/watch/add', { session, mint: MINTS.SOLID, rules: { up: 5000 } })).status, 400);
  const TOKEN = 'ExponentPushToken[smokeDeviceAAAAAAAAAAAA]'; assert.equal((await post('/watch/device', { session, token: 'not-a-token' })).status, 400); assert.equal((await post('/watch/device', { session, token: TOKEN, platform: 'android' })).body.devices, 1);
  const quiet = (await post('/watch/round', {})).body; assert.deepEqual([quiet.tokens, quiet.alerts], [1, 0]);
  up.move('RUGGY', { price: 0.00009, usd: [15_000, 15_000] }); const round = (await post('/watch/round', {})).body; assert.deepEqual([round.alerts, round.sent, round.failed], [2, 2, 0], JSON.stringify(round));
  const list = (await post('/watch/list', { session })).body; assert.deepEqual(list.alerts.map(a => a.kind).sort(), ['down', 'liq']); assert.equal(list.unseen, 2); assert.equal(list.alerts.find(a => a.kind === 'down').title, 'RUGGY is down 25%'); assert.match(list.alerts.find(a => a.kind === 'liq').body, /\$48\.0K to \$30\.0K in its pools/); assert.equal(list.items[0].base.priceUsd, 0.00009, 'the baseline moved to where the market is');
  assert.equal(up.pushes.length, 2); assert.deepEqual([up.pushes[0].to, up.pushes[0].channelId, up.pushes[0].data.type, up.pushes[0].data.mint], [TOKEN, 'alerts', 'watch', MINTS.RUGGY]);
  assert.equal((await post('/watch/round', {})).body.alerts, 0, 'the same market is not announced twice'); assert.equal((await post('/watch/seen', { session })).body.unseen, 0);
  pass('watching: a token followed at the market, the price falls 25% and the pools lose three eighths, two alerts are raised and pushed to the phone, once');

  const test = (await post('/watch/test', { session })).body; assert.equal(test.alert.kind, 'test'); assert.equal(test.sent, 1); assert.equal((await post('/watch/test', { session })).status, 429);
  assert.equal((await post('/watch/device', { session, token: 'ExponentPushToken[GoneDeviceAAAAAAAAAAAAA]' })).body.devices, 2); up.move('RUGGY', { price: 0.00006 }); const r2 = (await post('/watch/round', {})).body; assert.deepEqual([r2.alerts, r2.sent, r2.failed, r2.dropped], [0, 0, 0, 0], 'a rule speaks once in fifteen minutes');
  const rules = (await post('/watch/rules', { session, mint: MINTS.RUGGY, rules: { down: 5 } })).body; assert.equal(rules.item.rules.down, 5); up.move('RUGGY', { price: 0.00005 }); const r3 = (await post('/watch/round', {})).body; assert.deepEqual([r3.alerts, r3.sent, r3.failed, r3.dropped], [1, 1, 1, 1], JSON.stringify(r3)); assert.equal((await post('/watch/list', { session })).body.devices, 1, 'a device Expo no longer knows is taken off the list');
  assert.equal((await post('/watch/remove', { session, mint: MINTS.RUGGY })).body.items.length, 0); const ws = (await get('/watch/status')).body; assert.equal(ws.demo, true); assert.equal(ws.devices, 1); assert.ok(!JSON.stringify(ws).includes(WALLET) && !JSON.stringify(ws).includes('PushToken'), 'the status names no wallet and no device');
  assert.equal((await post('/watch/signout', { session })).body.ok, true); assert.equal((await post('/watch/list', { session })).status, 401);
  pass('a test alert arrives; new rules count from now; a device Expo no longer knows is dropped; the status names nobody; signing out closes the session');

  // ---- a server without a key reads nothing, and says why
  const S2 = await start({}, await freePort()); const off = await call(S2.base, 'GET', `/api/solana/lens?q=${MINTS.RUGGY}`); assert.equal(off.status, 503); assert.equal(off.body.code, 'NO_KEY'); assert.match(off.body.error, /COINGECKO_API_KEY/); assert.equal(off.body.token, undefined);
  assert.equal((await call(S2.base, 'GET', '/api/solana/lens/status')).body.live, false); const offScreen = await call(S2.base, 'GET', '/api/solana/lens/feed?kind=screen&preset=small'); assert.equal(offScreen.status, 503); assert.equal(offScreen.body.code, 'NO_KEY'); assert.equal(offScreen.body.rows, undefined); assert.equal((await call(S2.base, 'GET', '/api/solana/lens/screens')).body.available, false); const offWallet = await call(S2.base, 'GET', `/api/solana/lens/wallet?q=${WALLETS.dev}`); assert.equal(offWallet.status, 503); assert.equal(offWallet.body.code, 'NO_KEY'); assert.equal(offWallet.body.holdings, undefined); assert.ok(S2.logs.join('').includes('[lens] off: COINGECKO_API_KEY is not set'));
  pass('without a key Lens is off: a 503 with the reason, and not one number'); await stopOne(S2.child); /* with --serve only the fixture server stays up */

  // ---- a server that reads two wallets a day: the third is refused in the server's own words (a 429, not "Coingecko could not be read"), and a wallet it holds is still answered
  const S3 = await start({ ...up.env, COINGECKO_WALLET_DAILY: '2' }, await freePort()); const w3 = a => call(S3.base, 'GET', `/api/solana/lens/wallet?q=${a}`);
  assert.equal((await w3(WALLETS.dev)).status, 200); assert.equal((await w3(WALLETS.steady)).status, 200); const spent = await w3(WALLETS.nobody);
  assert.equal(spent.status, 429); assert.equal(spent.body.code, 'WALLET_BUSY'); assert.match(spent.body.error, /^This server reads 2 wallets a day and today's are spent: try again after midnight UTC\.$/); assert.ok(spent.body.retryAfterS >= 1 && spent.body.retryAfterS <= 86_400); assert.equal(spent.body.holdings, undefined);
  assert.equal((await w3(WALLETS.dev)).body.cached, true); const st3 = (await call(S3.base, 'GET', '/api/solana/lens/status')).body.wallets; assert.deepEqual([st3.perDay, st3.readToday], [2, 2]);
  pass('a server that reads two wallets a day refuses the third in its own words, and still answers one it holds'); await stopOne(S3.child);

  console.log(`\n${n} checks passed.`);
  up.move('RUGGY', { price: 0.00012, usd: [24_000, 24_000] }); /* the market the checks moved, put back for whoever looks next */
  if (serve) { console.log(`\nLens and Watch on TEST FIXTURES (not market data): ${S.base}\n  fixture tokens: ${Object.entries(MINTS).map(([k, v]) => `${k} ${v}`).join('\n                  ')}\n  the app:        EXPO_PUBLIC_EMBER_API=${S.base} npx expo start --web   (in the app's folder)\n  move a market:  curl -X POST ${up.url}/__move -H 'content-type: application/json' -d '{"id":"RUGGY","price":0.00008}'\n  then a round:   curl -X POST ${S.base}/api/solana/watch/round -H 'content-type: application/json' -d '{}'\nCtrl+C stops it.`); await new Promise(r => { process.on('SIGINT', r); process.on('SIGTERM', r); }); }
} finally { await stopAll(); try { rmSync(data, { recursive: true, force: true }); } catch {} }
