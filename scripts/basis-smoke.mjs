// 📐 Basis smoke: starts a throwaway DEMO server whose Phoenix is the TEST FIXTURES of tests/helpers (hand-written answers in
// Phoenix's shapes, served on a loopback port; nothing here is market data) and walks the perps desk over HTTP: the board and the
// books arriving behind it, one market, the ticket and its refusals, the guarded open, a wallet, the Carry module's simulator, the
// status, and a second server whose Phoenix cannot be reached, which must show nothing. No network, no RPC, no wallet. Part of `npm run check`.
//   node scripts/basis-smoke.mjs            run and exit
//   node scripts/basis-smoke.mjs --serve    keep the fixture server up for a look at /basis (every page says it shows test fixtures)
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { cleanEnvironment } from './demo-env.mjs';
import { mkdtempSync, rmSync, existsSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { startUpstream } from '../tests/helpers/basis-upstream.mjs';
import { WALLET } from '../tests/helpers/basis-fixtures.mjs';

const root = fileURLToPath(new URL('../', import.meta.url)); const serve = process.argv.includes('--serve'); const portArg = process.argv.indexOf('--port');
const freePort = () => new Promise(r => { const s = createServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => r(p)); }); });
const up = await startUpstream(); const data = mkdtempSync(join(tmpdir(), 'ember-basis-smoke-')); const children = [];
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
  const port = portArg >= 0 ? Number(process.argv[portArg + 1]) : await freePort(); const S = await start({ ...up.env }, port); const get = p => call(S.base, 'GET', `/api/solana${p}`);
  assert.ok(S.logs.join('').includes('[basis] the perps desk reads Phoenix at 127.0.0.1'), `the server announces the desk\n${S.logs.join('').slice(-600)}`); assert.ok(S.logs.join('').includes('TEST FIXTURES, not market data')); pass('the server announces the desk at start, and that it reads test fixtures');

  let b = (await get('/basis')).body; assert.equal(b.live, true); assert.equal(b.count, 9); assert.deepEqual(b.rows.map(r => r.symbol), ['BTC', 'SOL', 'ETH', 'EURUSD', 'NVDA', 'XAU', 'BONK', 'JUP', 'WIF']); assert.deepEqual(b.source, { text: 'Test fixtures, not market data', url: '', fixture: true });
  const row = s => b.rows.find(r => r.symbol === s); assert.equal(row('SOL').basisBps, 3.2); assert.equal(row('SOL').funding.avg24hBpsH, 0.1875); assert.deepEqual(row('SOL').carryBpsDay, { long: -4.5, short: 4.5 }); assert.equal(row('JUP').funding.sign, -1); assert.deepEqual(row('XAU').flags.map(f => f.code), ['hours']); assert.deepEqual(b.venues.phoenix.units, { fee: 'decimal', fundingNow: 'decimal' });
  pass('the board: nine fixture markets, busiest first, at the basis and funding they were written with');
  for (let i = 0; i < 60 && !b.rows.every(r => r.cost && (r.sigmaDayPct !== null || r.symbol === 'OLD')); i++) { await new Promise(r => setTimeout(r, 250)); b = (await get('/basis')).body; }
  assert.ok(b.rows.every(r => r.cost), 'every book arrived'); assert.equal(row('SOL').cost.buyBps, 4.03); assert.equal(row('SOL').sigmaDayPct, 3.92); assert.equal(row('SOL').jupiter.costBps, 7); assert.equal(row('NVDA').jupiter, null); assert.equal(row('WIF').cost.buyBps, null);
  pass('the books and a week of candles arrive behind the board: the cost of $10,000 and a day of movement, market by market');

  const d = (await get('/basis/market/sol')).body; assert.equal(d.live, true); assert.equal(d.book.mid, 187.42); assert.equal(d.sizes.length, 6); assert.equal(d.funding.points.length, 168); assert.equal(d.market.tiers[0].maxLeverage, 25); assert.equal(d.jupiter.openBps, 6); assert.equal((await get('/basis/market/DOGE')).status, 404);
  pass('one market in full: its book, the cost of six sizes on both venues, a week of funding, its tiers');

  const t = (await get('/basis/quote?market=SOL&side=long&usd=10000&leverage=4&days=7')).body; assert.equal(t.phoenix.ok, true); assert.deepEqual([t.phoenix.order.lots, t.phoenix.order.limitTicks, t.phoenix.order.minLots], [5335, 18_763, 5335]); assert.equal(t.compare.best, 'jupiter'); assert.equal(t.compare.saveUsd, 11.79); assert.ok(t.bookAgeS < 3);
  const no = (await get('/basis/quote?market=SOL&side=long&usd=10000&leverage=20&days=7&cap=3')).body; assert.deepEqual(no.phoenix.reasons.map(r => r.code), ['entry', 'liq']); assert.equal(no.phoenix.order, undefined); assert.equal((await get('/basis/quote?market=SOL&usd=nope')).status, 400); assert.deepEqual((await get('/basis/quote?market=XAU&usd=5000&leverage=2&days=1')).body.phoenix.reasons.map(r => r.code), ['hours']);
  pass('the ticket: a position on the book of this moment with its limit in ticks, the same position on Jupiter Perps, and every reason when the guard says no');
  const w = (await get(`/basis/wallet/${WALLET}`)).body; assert.deepEqual([w.exists, w.canOpen, w.freeUsd, w.account, w.walletUsdc], [true, true, 5000, up.account, null]); const none = (await get('/basis/wallet/4Nd1mBQtrMJVYVfKf2PJy9NZUZdTAsp7D4xWLs4gDB4T')).body; assert.equal(none.exists, false); assert.match(none.note, /no Phoenix account yet/);
  pass('a wallet: its Phoenix account at the address the SDK derives, and a wallet that has none');
  const open = await call(S.base, 'POST', '/api/solana/basis/open', { sender: WALLET, market: 'SOL', side: 'long', usd: 10_000, leverage: 4, days: 7 }); assert.equal(open.status, 200); assert.equal(open.body.demo, true); assert.equal(open.body.transactionBase64, undefined); assert.deepEqual([open.body.promise.lots, open.body.promise.limitTicks, open.body.promise.minLots], [5335, 18_763, 5335]); assert.equal(open.body.deposit.usd, 0);
  const refused = await call(S.base, 'POST', '/api/solana/basis/open', { sender: WALLET, market: 'SOL', side: 'long', usd: 10_000, leverage: 20, days: 7, cap_bps: 3 }); assert.equal(refused.status, 409); assert.equal(refused.body.code, 'GUARD'); assert.deepEqual(refused.body.reasons.map(r => r.code), ['entry', 'liq']);
  const stranger = await call(S.base, 'POST', '/api/solana/basis/open', { sender: '4Nd1mBQtrMJVYVfKf2PJy9NZUZdTAsp7D4xWLs4gDB4T', market: 'SOL', usd: 10_000, leverage: 4 }); assert.equal(stranger.status, 409); assert.equal(stranger.body.code, 'ACCOUNT');
  pass('the guarded open: the guard passes and the demo builds nothing; over the limits it is 409 with every reason; a wallet without an account is told where to open one');
  const ck = (await get('/basis/carry?market=SOL&pot=3000&leverage=2')).body; assert.equal(ck.live, true); assert.deepEqual([ck.plan.spotUsd, ck.plan.shortUsd, ck.plan.collateralUsd], [2000, 2000, 1000]); assert.equal(ck.week.hoursIn, 156); assert.equal(ck.now.action, 'hold'); assert.equal(ck.costs.spotAssumed, true);
  const rank = (await get('/basis/carry')).body; assert.deepEqual(rank.rows.slice(0, 3).map(r => r.symbol), ['BONK', 'SOL', 'BTC']); assert.equal((await get('/basis/carry?market=JUP&pot=3000')).body.now.code, 'against'); assert.equal((await get('/basis/carry?market=SOL&pot=1')).status, 400);
  pass('Carry: the policy replayed on a settled week (legs on for 156 of 168 hours), what it says now, and where carry pays, best first');
  const st = (await get('/basis/status')).body; assert.equal(st.demo, true); assert.equal(st.building, false); assert.equal(st.live, true); assert.equal(st.source.fixture, true); assert.equal(st.phoenix.errors, 0); assert.ok(st.phoenix.calls >= 21 && st.phoenix.cacheHits > 0); assert.equal(st.jupiter.markets, 3);
  const asked = up.calls.map(c => c.path); assert.equal(asked.filter(p => p === '/v1/view/exchange/markets').length, 1, 'the terms are read once a minute, not once a look'); assert.ok(asked.filter(p => p === '/v1/markets/stats/latest').length <= 30);
  pass(`the status: what the desk read and how often (${st.phoenix.calls} requests reached the fixture venue, ${st.phoenix.cacheHits} looks were answered from memory)`);
  if (existsSync(join(root, 'dist', 'index.html'))) { for (const path of ['/basis', '/basis/SOL']) { const r = await fetch(S.base + path); assert.equal(r.status, 200, `${path}: ${r.status}`); assert.match(await r.text(), /<div id="root">/); } pass('the pages are served'); }

  // a server whose Phoenix cannot be reached: the desk is off, says why, and invents nothing
  const S2 = await start({ EMBER_PERP_API: 'http://127.0.0.1:9', EMBER_BASIS_JUPITER: '0' }, await freePort()); const off = await call(S2.base, 'GET', '/api/solana/basis'); assert.equal(off.status, 200); assert.equal(off.body.live, false); assert.equal(off.body.rows, undefined); assert.match(off.body.reason, /Phoenix could not be read just now/); assert.ok(!/127\.0\.0\.1/.test(JSON.stringify(off.body)), 'the reason carries no address');
  assert.equal((await call(S2.base, 'GET', '/api/solana/basis/market/SOL')).body.live, false); assert.equal((await call(S2.base, 'GET', '/api/solana/basis/quote?market=SOL&usd=1000')).status, 502);
  pass('when Phoenix cannot be reached the desk is off: live false, the reason, and not one number');

  console.log(`\n${n} checks passed.`);
  if (serve) { console.log(`\nFixture desk (TEST FIXTURES, not market data): ${S.base}/basis\nCtrl+C stops it.`); await new Promise(r => process.on('SIGINT', r)); }
} finally { await stopAll(); try { rmSync(data, { recursive: true, force: true }); } catch {} }
