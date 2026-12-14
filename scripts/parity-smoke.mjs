// ⚖️ Parity smoke: starts a throwaway DEMO server whose Coingecko and stocks directory are the TEST FIXTURES of tests/helpers
// (hand-written answers in Coingecko's shapes, served on a loopback port; nothing here is market data) and walks the desk over HTTP:
// the board, the movers (Coingecko's megafilter laid over the board), one token, sizing, the guarded buy's refusals, the Discount Window's simulator,
// module and coin, a wallet, the status, and a second server without a key, which must show nothing. No network, no RPC, no wallet. Part of `npm run check`.
//   node scripts/parity-smoke.mjs            run and exit
//   node scripts/parity-smoke.mjs --serve    keep the fixture server up for a look at /parity (the page says the host it reads)
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { cleanEnvironment } from './demo-env.mjs';
import { mkdtempSync, rmSync, existsSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { startUpstream } from '../tests/helpers/parity-upstream.mjs';
import { MINTS, KEY, EMPTY_WALLET, TRADER } from '../tests/helpers/parity-fixtures.mjs';

const root = fileURLToPath(new URL('../', import.meta.url)); const serve = process.argv.includes('--serve'); const portArg = process.argv.indexOf('--port');
const freePort = () => new Promise(r => { const s = createServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => r(p)); }); });
const up = await startUpstream(); const data = mkdtempSync(join(tmpdir(), 'ember-parity-smoke-')); const children = [];
const demoEnv = dir => ({ EMBER_NO_ENV_FILE: '1', SOLANA_DEMO: '1', SOLANA_DEMO_FALLBACK: '0', SOLANA_READ_ONLY: '1', SOLANA_KEEPER_ENABLED: '0', SOLANA_PLATFORM_KEYPAIR: '', SOLANA_PLATFORM_PUBKEY: '', SOLANA_RPC_URL: '', SOLANA_RPC_URLS: '', SOLANA_RPC_WS_URL: '', EMERGENCY_FEES_ENABLED: '0', EMERGENCY_FEES_AUTO_EXECUTE: '0', EMERGENCY_FEES_DIR: join(dir, 'emergency'), DATA_DIR: dir, IMAGE_DIR: join(dir, 'images'), SOLANA_LAUNCHES_FILE: join(dir, 'launches.json'), EMBER_RINGS_SIM: '1', EMBER_RINGS_LIVE: '0', EMBER_RINGS_SEED: '', PINATA_JWT: '', PUBLIC_BASE_URL: '', HOST: '127.0.0.1', POLY_AGENT_KEY: '', COINGECKO_API_KEY: '', PYTH_API_KEY: '' });
async function start(extra, port) {
  const logs = []; const child = spawn(process.execPath, ['server.mjs'], { cwd: root, env: { ...cleanEnvironment(), ...demoEnv(join(data, String(port))), PORT: String(port), ...extra }, stdio: ['ignore', 'pipe', 'pipe'] }); children.push(child);
  child.stdout.on('data', d => logs.push(String(d))); child.stderr.on('data', d => logs.push(String(d))); let gone = null; child.once('exit', code => { gone = code ?? 1; });
  for (let i = 0; i < 150; i++) { if (gone !== null) throw new Error(`the server exited (${gone}) before it answered; is port ${port} taken?\n${logs.join('').slice(-800)}`); /* another server answering on the port must not be mistaken for this one */ try { const r = await fetch(`http://127.0.0.1:${port}/healthz`, { signal: AbortSignal.timeout(1000) }); if (r.ok) return { base: `http://127.0.0.1:${port}`, logs }; } catch {} await new Promise(r => setTimeout(r, 100)); }
  throw new Error(`server did not start\n${logs.join('')}`);
}
const stopAll = async () => { await Promise.all(children.map(c => new Promise(r => { c.once('exit', r); c.kill('SIGTERM'); setTimeout(() => { try { c.kill('SIGKILL'); } catch {} }, 8000).unref(); }))); await up.close(); };
let n = 0; const pass = s => { n++; console.log(`PASS ${s}`); };
const call = async (base, method, path, body) => { const r = await fetch(base + path, { method, headers: { accept: 'application/json', ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(20_000) }); const text = await r.text(); let j = {}; try { j = JSON.parse(text); } catch { j = { raw: text }; } return { status: r.status, body: j, text }; };

try {
  const port = portArg >= 0 ? Number(process.argv[portArg + 1]) : await freePort(); const S = await start({ ...up.env, EMBER_WINDOW: '1' }, port); const get = p => call(S.base, 'GET', `/api/solana${p}`); const WALLET = '7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU';
  assert.ok(S.logs.join('').includes('[parity] live: Coingecko pro plan'), `the server announces the desk\n${S.logs.join('').slice(-600)}`); pass('the server announces the desk at start, without the key in the line'); assert.ok(!S.logs.join('').includes(KEY));

  const b = (await get('/parity')).body; assert.equal(b.live, true); assert.equal(b.rows.length, 6); assert.deepEqual(b.rows.map(r => r.symbol), ['NVDAx', 'TSLAx', 'SPYx', 'ANT', 'SPLTx', 'QUIETx']);
  const row = s => b.rows.find(r => r.symbol === s); assert.equal(row('TSLAx').premiumBps, 35); assert.equal(row('SPYx').premiumBps, -40); assert.equal(row('SPLTx').premiumBps, 12); assert.ok(Math.abs(row('NVDAx').premiumBps + 10.7528) < 0.001); assert.equal(row('SPLTx').multiplier.value, 10); assert.equal(row('QUIETx').level, 'avoid');
  assert.equal(b.basis.basis, 'raw'); assert.deepEqual([b.attribution.text, b.attribution.fixture, b.attribution.url], ['Test fixtures, not market data', true, ''], 'a server that reads the fixture upstream does not put Coingecko\'s name on what it shows'); assert.ok(['regular', 'pre', 'post', 'overnight', 'closed'].includes(b.session.id)); assert.equal(b.sources.multipliers.from, 'Jupiter stocks directory', 'PARITY_RPC_URL=off: the directory\'s multipliers');
  pass(`the board: six fixture tokens at the premiums they were written with (session now: ${b.session.id})`);
  // the fixture upstream answers as the real endpoints do (one pool per token on the board's read), so NVDAx's three pools are there only because the census counted them
  assert.deepEqual([row('NVDAx').liquidity.pools, row('NVDAx').liquidity.buySideUsd, row('NVDAx').liquidity.complete], [3, 1_660_000, true]); assert.deepEqual([b.summary.counted, b.sources.pools.counted, b.sources.pools.of, b.sources.pools.read], [6, 6, 6, 9]); assert.ok(b.rows.every(r => !r.flags.some(f => f.code === 'depth-partial')));
  const lists = up.calls.filter(c => /\/tokens\/[^/]+\/pools$/.test(c.path)).length; const byAddress = up.calls.filter(c => c.path.includes('/pools/multi/')).length; assert.ok(lists >= 6 && byAddress >= 1);
  pass(`the pool census: every pool of every token, from ${lists} pool lists and ${byAddress} read(s) by address; the board's own read carries one pool a token`);
  // the picture of a token on the desk goes through the server's logo route, which serves an address only when it knows it: the desk's own are known
  // (the fixture host does not exist, so the route then fails to fetch it: any answer but "unknown" proves the address was let through)
  const pic = await fetch(`${S.base}/api/logo?u=${encodeURIComponent(row('NVDAx').icon)}`).then(r => r.status).catch(() => 0); const stranger = await fetch(`${S.base}/api/logo?u=${encodeURIComponent('https://not-on-the-desk.example/a.png')}`).then(r => r.status).catch(() => 0);
  assert.notEqual(pic, 403, 'a desk token\'s picture is a known address'); assert.equal(stranger, 403, 'and an address nobody vouches for is still refused');
  pass('the logo route knows the pictures of the tokens on the desk, and still refuses a stranger\'s address');

  // 🧲 the movers: Coingecko's megafilter orders the tokenized stocks on Solana by their move, both ways, and the desk lays its gap over each
  const mv = await get('/parity/movers'); assert.equal(mv.status, 200, mv.text.slice(0, 300)); const M = mv.body; assert.deepEqual([M.live, M.available, M.window, M.category, M.minVolumeUsd, M.up.total, M.down.total, M.attribution.fixture], [true, true, '24h', 'tokenized-stock', 10_000, 3, 3, true]);
  assert.deepEqual(M.up.rows.map(r => [r.symbol, r.movePct, r.desk?.premiumBps ?? null]), [['ANT', 7.5, -8], ['NVDAx', 2.4, -10.75], ['SPYx', 0.4, -40]]); assert.deepEqual(M.down.rows.map(r => [r.symbol, r.movePct, r.desk?.premiumBps ?? null]), [['TSLAx', -3.8, 35], ['TSLAON', -3.5, null], ['SPLTx', -1.1, 12]]);
  assert.deepEqual(M.counts, { onDesk: 5, offDesk: 1, desk: 6 }); assert.deepEqual([M.perSide, M.up.read, M.up.onDesk, M.down.read, M.down.onDesk, M.up.more, M.down.rows.map(r => r.rank)], [20, 3, 3, 3, 2, false, [1, 2, 3]], 'each side says how many it read, how many of those the desk carries, and every mover its place in the order');
  assert.deepEqual([M.down.rows[1].mint, M.down.rows[1].marketCapUsd], [MINTS.TSLAon, 30_000_000], 'the mover the desk does not carry keeps its place in the order, with its mint and no gap'); assert.ok(!mv.text.includes(KEY));
  const mega = up.calls.filter(c => c.path === '/coins/megafilter'); assert.equal(mega.length, 2); assert.ok(mega.every(c => c.headers['x-cg-pro-api-key'] === KEY && /asset_platform_id=solana/.test(c.query) && /category=tokenized-stock/.test(c.query)));
  const week = (await get('/parity/movers?window=7d&min_volume=0')).body; assert.deepEqual([week.window, week.minVolumeUsd, week.up.rows.map(r => r.symbol), week.down.rows.map(r => r.symbol)], ['7d', 0, ['ANT', 'NVDAx', 'SPYx', 'SPLTx'], ['TSLAx', 'TSLAON']]);
  for (const [q, code] of [['window=2d', 'BAD_WINDOW'], ['category=solana-meme-coins', 'BAD_CATEGORY'], ['min_volume=lots', 'BAD_VOLUME']]) { const x = await get(`/parity/movers?${q}`); assert.equal(x.status, 400, `${q}: ${x.text.slice(0, 200)}`); assert.equal(x.body.code, code); }
  const offPic = await fetch(`${S.base}/api/logo?u=${encodeURIComponent(M.down.rows[1].image)}`).then(r => r.status).catch(() => 0); assert.notEqual(offPic, 403, 'the picture of a mover the desk does not carry is a known address too');
  pass('the movers: three tokenized stocks rose and three fell over 24 hours, each on the desk with its gap beside its move, the one the desk does not carry in its place without one');

  const d = (await get('/parity/asset/NVDA')).body; assert.equal(d.row.symbol, 'NVDAx'); assert.equal(d.pools.length, 3); assert.equal(d.depth.buySideUsd, 1_660_000); assert.equal(d.candles.length, 48); assert.equal(d.trades.length, 6); assert.equal(d.rwa.id, 'nvda'); assert.equal(d.venues[0].venue, 'Kraken'); assert.deepEqual(d.errors, {});
  const t = (await get(`/parity/asset/${MINTS.TSLAx}`)).body; assert.deepEqual(t.rwa.siblings.map(s => [s.issuer, s.onBoard]), [['xStocks', true], ['Ondo', false]]); assert.equal((await get('/parity/asset/DOGE')).status, 404);
  pass('one token in full: pools, depth, candles, trades, the real-world-asset siblings, the venues; an unknown token is a 404');

  const s1 = (await get('/parity/size?asset=NVDAx&usd=8300&sessions=any')).body; assert.equal(s1.impactBps, 50); assert.equal(s1.gate.ok, false); assert.ok(s1.gate.reasons.some(r => r.code === 'over-cap'));
  const s2 = (await get('/parity/size?asset=SPYx&usd=1000&sessions=any&cap=0')).body; assert.equal(s2.gate.ok, true, JSON.stringify(s2.gate.reasons)); assert.equal(s2.impactBps, 5); assert.equal((await get('/parity/size?asset=NVDAx&usd=0')).status, 400);
  pass('sizing: $8,300 of NVDAx is 50 bps of impact and over a +25 cap; $1,000 of SPYx at −40 passes a cap of 0');

  const buy = body => call(S.base, 'POST', '/api/solana/parity/buy', body);
  const ok = await buy({ sender: WALLET, asset: 'SPYx', amount: '250', cap_bps: 0, sessions: 'any' }); assert.equal(ok.status, 200, ok.text.slice(0, 300)); assert.equal(ok.body.demo, true); assert.equal(ok.body.guard.ok, true); assert.equal(ok.body.transactionBase64, undefined); assert.equal(ok.body.guard.paidUsd, 250.03);
  const no = await buy({ sender: WALLET, asset: 'TSLAx', amount: '250', cap_bps: 25, sessions: 'any' }); assert.equal(no.status, 409); assert.equal(no.body.code, 'GATE'); assert.deepEqual(no.body.guard.reasons.map(r => r.code), ['over-cap']); assert.match(no.body.error, /\+35 bps over the share before any size: the cap is \+25 bps/);
  const dead = await buy({ sender: WALLET, asset: 'QUIETx', amount: '10', cap_bps: 100, sessions: 'any' }); assert.equal(dead.status, 409); assert.ok(dead.body.guard.reasons.some(r => r.code === 'no-trades'));
  assert.equal((await buy({ sender: 'nope', asset: 'SPYx', amount: '1' })).status, 400); assert.equal((await buy({ sender: WALLET, asset: 'SPYx', amount: '1', pay_with: 'BONK' })).status, 400);
  pass('the guarded buy: the gate passes SPYx under par (the demo builds nothing), refuses TSLAx at +35 over a +25 cap and QUIETx for having no trades');

  const w = (await get('/parity/window?assets=NVDAx,TSLAx,SPYx,QUIETx,DOGE&pot=400&cap=0&sessions=any')).body; assert.equal(w.simulated, true); assert.deepEqual(w.unknown, ['DOGE']); assert.equal(w.plan.assets, 4); assert.equal(w.plan.sliceUsd, 100);
  assert.deepEqual(w.plan.decisions.map(x => [x.ticker, x.ok]), [['NVDAx', true], ['TSLAx', false], ['SPYx', true], ['QUIETx', false]]); assert.deepEqual([w.plan.open, w.plan.spendUsd, w.plan.carryUsd], [2, 200, 200]); assert.equal(w.ready.ready, true);
  assert.equal((await get('/parity/window?assets=NVDAx&pot=100&cap=7')).status, 400); assert.equal((await get('/parity/window/NoSuchPool')).status, 404);
  pass('the Discount Window, simulated: at a cap of 0 the pot buys NVDAx and SPYx, and the slices of TSLAx and QUIETx stay in the pot');

  // the module in the studio's list, and the demo's Discount Window coin ($PARV: NVDAx, TSLAx, SPYx at a cap of +25 bps, regular session). No round has run on a demo, so its
  // page shows what a round would decide on the desk this server reads, and that depends on the hour: outside the regular session every window is shut for the session too.
  const mod = (await get('/quotes')).body.economics.modes.list.window; assert.equal(mod.label, 'Discount Window'); assert.equal(mod.soon, false); assert.equal(mod.why, ''); assert.deepEqual(mod.caps, [-50, -25, 0, 25, 50, 100]); assert.deepEqual(mod.sessions, ['regular', 'extended', 'any']);
  const PARV = `DemoPool${'88'.padStart(36, '0')}`; const coin = (await get(`/parity/window/${PARV}?pot=600`)).body; assert.equal(coin.symbol, 'PARV'); assert.deepEqual([coin.capBps, coin.capText, coin.sessions, coin.assets], [25, '+25 bps', 'regular', 3]); assert.equal(coin.last, null); assert.deepEqual(coin.rounds, []); assert.deepEqual(coin.totals, { rounds: 0, bought: 0, waited: 0 });
  const now = Object.fromEntries(coin.now.decisions.map(x => [x.ticker, x])); assert.equal(coin.now.sliceUsd, 200); assert.ok(now.TSLAx.codes.includes('over-cap'), 'TSLAx is +35 against a +25 cap at any hour'); assert.equal(now.TSLAx.ok, false);
  const regular = b.session.id === 'regular'; assert.equal(now.NVDAx.ok, regular); assert.equal(now.SPYx.ok, regular); if (!regular) assert.ok(now.NVDAx.codes.includes('session')); assert.equal(coin.attribution.fixture, true);
  const row88 = (await get('/markets')).body; const listed = (row88.markets || row88.launches || row88 || []).find?.(x => x.symbol === 'PARV'); if (listed) { assert.equal(listed.mode, 'basket'); assert.deepEqual(listed.window, { capBps: 25, sessions: 'regular' }); }
  pass(`the module is open in the studio's list, and the demo's Discount Window coin reads the desk: TSLAx shut by the cap${regular ? ', NVDAx and SPYx open' : `, the others by the session (${b.session.id})`}`);

  const wal = (await get(`/parity/wallet/${WALLET}`)).body; assert.deepEqual(wal.rows.map(r => r.symbol), ['SPYx', 'NVDAx']); assert.ok(wal.totals.gapUsd < 0); pass('a wallet: its tokenized stocks at the market and at par');
  // any address, nothing connected: what it made on each (Coingecko's PnL), the one it sold out of, and its swaps of the week against the desk's record
  assert.deepEqual([wal.wallet.holdings, wal.rows[1].pnl.realizedUsd, wal.rows[1].pnl.avgBuyUsd, wal.closed.map(c => [c.symbol, c.realizedUsd]), wal.pnl.read, wal.gaps], [4, 17.6, 150.2, [['TSLAx', -45]], true, []]); assert.ok(wal.wallet.stocksPct > 30 && wal.wallet.stocksPct < 40);
  assert.deepEqual(wal.trades.rows.map(t => [t.side, t.symbol]), [['buy', 'NVDAx'], ['sell', 'TSLAx'], ['buy', 'SPYx']]); assert.ok(Math.abs(wal.trades.rows[0].gapBps - 19.2) < 0.5, `the buy of a minute and a half ago, against the desk's sample: ${wal.trades.rows[0].gapBps}`); assert.deepEqual(wal.trades.rows.slice(1).map(t => t.gapBps), [null, null], 'older than the record: a price and no gap'); assert.deepEqual([wal.trades.bought.n, wal.trades.bought.covered, wal.trades.sold.n], [2, 1, 1]);
  const none = (await get(`/parity/wallet/${EMPTY_WALLET}`)).body; assert.deepEqual([none.live, none.rows, none.trades.rows, none.wallet.holdings], [true, [], [], 0]); const badW = await get('/parity/wallet/nope'); assert.equal(badW.status, 400); assert.match(badW.body.error, /wallet address/);
  pass('any wallet, read only: what it made on each token and the one it sold out of (PnL), its three swaps of the week, the newest 19 bps over the share by the desk\'s own sample; a wallet with nothing; an address that is not one');
  const st = (await get('/parity/status')).body; assert.deepEqual(st.movers, { available: true, categories: ['tokenized-stock'], everySec: 120, tied: 5 }); assert.deepEqual({ ...st.wallets, readToday: 0 }, { available: true, keptSec: 30, perMin: 30, perDay: 1000, readToday: 0, days: 7 }); assert.ok(st.wallets.readToday >= 1 && st.wallets.readToday <= 20, 'the wallets this walk read are counted for the day'); assert.equal(st.configured, true); assert.equal(st.demo, true); assert.equal(st.key.plan, 'Analyst'); assert.ok(st.usage.calls > 0); assert.equal(st.window.ready, true); assert.deepEqual([st.census.tokens, st.census.pools], [6, 9]);
  for (const path of ['/parity', '/parity/status', '/parity/movers', '/parity/asset/NVDAx', `/parity/wallet/${WALLET}`]) assert.ok(!(await get(path)).text.includes(KEY), `${path} carries the key`); pass('the status names the plan and the budget, and no answer carries the key');
  const cg = up.calls.filter(c => c.path.startsWith('/onchain') || c.path.startsWith('/rwas') || c.path.startsWith('/coins/') || c.path === '/key'); assert.ok(cg.length > 0 && cg.every(c => c.headers['x-cg-pro-api-key'] === KEY && !c.query.includes(KEY))); pass(`${cg.length} requests reached the fixture upstream, every one with the key in its header and none with it in the URL`);
  if (existsSync(join(root, 'dist', 'index.html'))) { for (const path of ['/parity', '/parity/movers', '/markets']) { const r = await fetch(S.base + path); assert.equal(r.status, 200, `${path}: ${r.status}`); assert.match(await r.text(), /<div id="root">/); } pass('the page is served at /parity'); } else console.log('NOTE the app is not built (npm run build): the page itself was not fetched');

  // a server without a key: the desk is off, says why, and invents nothing
  const S2 = await start({ PARITY_STOCKS_URL: up.env.PARITY_STOCKS_URL }, await freePort()); assert.ok(S2.logs.join('').includes('[parity] off: COINGECKO_API_KEY is not set'));
  const off = await call(S2.base, 'GET', '/api/solana/parity'); assert.equal(off.status, 200); assert.equal(off.body.live, false); assert.equal(off.body.code, 'NO_KEY'); assert.equal(off.body.rows, undefined); assert.match(off.body.reason, /COINGECKO_API_KEY/);
  assert.equal((await call(S2.base, 'GET', '/api/solana/parity/asset/NVDAx')).body.live, false); const mvOff = (await call(S2.base, 'GET', '/api/solana/parity/movers')).body; assert.deepEqual([mvOff.live, mvOff.code, mvOff.up], [false, 'NO_KEY', undefined]); assert.equal((await call(S2.base, 'GET', '/api/solana/parity/status')).body.configured, false);
  const mod2 = (await call(S2.base, 'GET', '/api/solana/quotes')).body.economics.modes.list.window; assert.equal(mod2.soon, true); assert.match(mod2.why, /switched off on this server/); const coin2 = (await call(S2.base, 'GET', `/api/solana/parity/window/${PARV}`)).body; assert.equal(coin2.now, null); assert.match(coin2.nowError, /COINGECKO_API_KEY/); assert.equal(coin2.ready.ready, false);
  pass('without a key the desk is off: live false, the reason, and not one number; the Discount Window is locked in the studio and the page of its coin says why');

  // a server that reads two wallets a minute: the third is refused in the server's own words with the seconds to wait (a 429, not "the desk could not be read"), a wallet it holds is still answered, and what is no address is refused before it counts
  const S3 = await start({ ...up.env, COINGECKO_WALLET_READS: '2' }, await freePort()); const w3 = a => call(S3.base, 'GET', `/api/solana/parity/wallet/${a}`);
  assert.equal((await w3(WALLET)).body.live, true); const notOne = await w3(`x${'a'.repeat(40)}`); assert.equal(notOne.status, 400); assert.match(notOne.body.error, /a Solana wallet address/); assert.equal((await w3(EMPTY_WALLET)).body.live, true, 'an Ethereum address in base58 did not take the second wallet of the minute');
  const busy = await w3(TRADER); assert.equal(busy.status, 429); assert.equal(busy.body.code, 'WALLET_BUSY'); assert.match(busy.body.error, /^This server reads 2 wallets a minute and they are spent: try again in \d+ s\.$/); assert.ok(busy.body.retryAfterS >= 1 && busy.body.retryAfterS <= 60); assert.equal(busy.body.rows, undefined);
  assert.equal((await w3(WALLET)).body.live, true); const st3 = (await call(S3.base, 'GET', '/api/solana/parity/status')).body.wallets; assert.deepEqual([st3.perMin, st3.readToday], [2, 2]);
  pass('a server that reads two wallets a minute refuses the third in its own words with the seconds to wait, still answers one it holds, and does not count what is no address');

  console.log(`\n${n} checks passed.`);
  if (serve) { console.log(`\nFixture desk (TEST FIXTURES, not market data): ${S.base}/parity\nCtrl+C stops it.`); await new Promise(r => process.on('SIGINT', r)); }
} finally { await stopAll(); try { rmSync(data, { recursive: true, force: true }); } catch {} }
