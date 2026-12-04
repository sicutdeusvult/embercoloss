/** Run against npm run start:demo. All write probes require a loopback DEMO server. */
import assert from 'node:assert/strict';
const base = new URL(process.env.SMOKE_BASE_URL || 'http://127.0.0.1:4173');
if (base.protocol !== 'http:' || !['localhost', '127.0.0.1', '[::1]'].includes(base.hostname) || base.username || base.password) {
  throw new Error('Safety stop: SMOKE_BASE_URL must be a plain HTTP loopback address, never a live deployment.');
}
let count = 0;
async function get(path, json = true) {
  const r = await fetch(new URL(path, base), { signal: AbortSignal.timeout(10000), redirect: 'error' });
  assert.equal(r.status, 200, `${path}: expected HTTP 200`);
  return json ? r.json() : r.text();
}
function pass(name) { count++; console.log(`PASS ${name}`); }
try {
  const health = await get('/healthz');
  assert.equal(health.ok, true); assert.equal(health.demo, true); assert.equal(health.keeper, false);
  pass('explicit read-only demo, keeper OFF');
  const { quotes, economics } = await get('/api/solana/quotes');
  assert.ok(Array.isArray(quotes) && quotes.length > 0); assert.ok(economics?.feeSplit); pass('pairing registry and configured fee split');
  const { markets } = await get('/api/solana/markets');
  assert.ok(Array.isArray(markets) && markets.length > 0); pass('market discovery');
  const coin = markets[0];
  { /* ui.184 Gift: the demo carries one waiting and one sent; the economics list the sizes; the studio preview reserves the gift's share */
    const keyed = markets.find(m => m.symbol === 'KEYED'), nine = markets.find(m => m.symbol === 'NINE'); assert.ok(keyed && keyed.giftPct === 75 && keyed.gift && keyed.gift.paid === false && keyed.gift.wallet, 'KEYED: 75% waiting'); assert.ok(nine && nine.giftPct === 90 && nine.gift.paid && nine.gift.signature && nine.gift.amount === 900_000_000, 'NINE: 90% sent'); pass('gift coins on the market list (waiting + sent)');
    const q = await get('/api/solana/quotes'); assert.deepEqual(q.economics.giftPcts, [50, 75, 90]); pass('economics lists the gift sizes');
    const gs = await get('/api/solana/ghost/status/11111111111111111111111111111111'); assert.equal(gs.ghost, false); assert.ok(gs.ghosts > 0); const gl = await get('/api/solana/ghost/log?limit=10'); assert.ok(Array.isArray(gl.rows) && gl.rows.length === 24 && gl.rows.every(r => r.R && r.to && !('wallet' in r)), 'the public log never carries a wallet'); assert.ok(gl.ghosts > 0, 'the public log carries the ghost count'); pass('👻 ghost status + public log'); /* ui.187 */
    const ghostCoin = markets.find(m => m.mode === 'ghost'), veilCoin = markets.find(m => m.mode === 'veil'); assert.ok(ghostCoin && veilCoin && veilCoin.veilNoteUsd === 10); const vf = await get(`/api/solana/fees/pool/${veilCoin.pool}`); assert.equal(vf.modeStats.veil.queued, 46); assert.ok(vf.modeStats.ghost.ghosts > 0); pass('🕶️ veil coin exposes its queue and the ghost count');
    assert.ok(markets.every(m => !('hook' in m)), 'no market row carries a hook field'); const eco = (await get('/api/solana/quotes')).economics; assert.ok(!('hooks' in eco) && !('orca' in eco) && !('pump' in eco), 'the economics carry no removed venue'); const gpucat = markets.find(m => m.symbol === 'GPUCAT'); assert.ok(gpucat, 'the demo flagship is listed'); pass('the market list and the economics are Solana-only');
    /* 🪝 ui.193: the Blink on the demo server */
    { const aj = await get('/actions.json'); assert.ok(Array.isArray(aj.rules) && aj.rules[0].pathPattern === '/t/*', 'actions.json maps the coin page'); const r0 = await fetch(new URL('/actions.json', base), { method: 'OPTIONS' }); assert.equal(r0.status, 204); assert.equal(r0.headers.get('access-control-allow-origin'), '*'); assert.ok(r0.headers.get('x-action-version'), 'the Actions headers');
      const act = await get(`/api/actions/buy/${gpucat.mint}`); assert.ok(act.type === 'action' && act.title === 'Buy $GPUCAT on Ember' && act.links.actions.length === 4 && /^https?:\/\//.test(act.icon), JSON.stringify(act).slice(0, 200)); const r1 = await fetch(new URL(`/api/actions/buy/${gpucat.mint}`, base)); assert.equal(r1.headers.get('access-control-allow-origin'), '*');
      const r2 = await fetch(new URL(`/api/actions/buy/${gpucat.mint}?amount=0.5`, base), { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ account: 'G1ftDemoWa11etxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx' }) }); assert.equal(r2.status, 400); assert.ok((await r2.json()).message.includes('demo'), 'the demo refuses with a message, in the Actions error shape'); const r3 = await fetch(new URL(`/api/actions/buy/${gpucat.mint}`, base), { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' }); assert.equal(r3.status, 400); assert.equal((await fetch(new URL('/api/actions/buy/11111111111111111111111111111111', base))).status, 404); pass('🪝 Blinks'); }
    for (const path of ['/api/solana/hook/nope', '/api/solana/hook/accounts/GPUCAT', '/api/robinhood/markets', '/api/halcyon/markets', '/api/orca/markets', '/api/pump/markets']) { const r = await fetch(new URL(path, base)); assert.equal(r.status, 404, `${path} → ${r.status}`); } pass('the removed venues and the hook routes answer 404');
    const sol = q.quotes.find(x => x.ticker === 'SOL') || q.quotes[0]; const pv = await get(`/api/solana/curve/preview?quoteMint=${encodeURIComponent(sol.mint)}&feeBps=200&graduateUsd=35000&airdropPct=0&giftPct=90&shape=classic&points=16`); assert.equal(pv.leftoverPct, 90, `preview leftover ${pv.leftoverPct}`); const pv0 = await get(`/api/solana/curve/preview?quoteMint=${encodeURIComponent(sol.mint)}&feeBps=200&graduateUsd=35000&airdropPct=0&giftPct=0&shape=classic&points=16`); assert.equal(pv0.leftoverPct, 0); pass('curve preview reserves the gifted share'); }
  for (const path of [`/api/solana/trades/${coin.pool}`, `/api/solana/candles/${coin.pool}`, `/api/solana/fees/pool/${coin.pool}`, `/api/solana/council/${coin.pool}`]) {
    const data = await get(path); assert.ok(data && typeof data === 'object');
    if (path.includes('/council/')) assert.ok(data.rules, 'Council response must include rules');
    pass(path);
  }
  { const r = await fetch(new URL('/?go=markets', base), { redirect: 'manual', signal: AbortSignal.timeout(10000) }); assert.equal(r.status, 302); assert.equal(r.headers.get('location'), '/markets'); pass('/?go=markets opens on Markets (302)'); const home = await fetch(new URL('/', base), { redirect: 'manual', signal: AbortSignal.timeout(10000) }); assert.equal(home.status, 200); pass('/ serves the app (the intro, ui.145)'); }
  for (const path of ['/discover', '/markets', '/pairs', '/launch', '/portfolio', coin.route]) {
    const html = await get(path, false);
    assert.match(html, /id="root"/); assert.doesNotMatch(html, /__EMBER_RUNTIME_JSON__/); assert.match(html, /"demo":true/);
    assert.match(html, /\/assets\/[^"']+\.js/); pass(`built SPA deep link ${path}`);
  }
  for (const name of ['apple','nvidia','tesla','microsoft','google','amazon','meta','coinbase','robinhood','spy','bitcoin','ethereum']) {
    assert.match(await get(`/quote-logos/stocks/${name}.svg`, false), /<svg[\s>]/);
  }
  pass('all 12 stock / crypto identity SVGs');
  // Re-check immediately before writes. These empty requests cannot sign anything.
  const beforeWrites = await get('/healthz');
  assert.equal(beforeWrites.demo, true); assert.equal(beforeWrites.keeper, false);
  for (const action of ['launch','swap','buy','entry']) {
    const r = await fetch(new URL(`/api/solana/${action}`, base), { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}', signal: AbortSignal.timeout(10000), redirect: 'error' });
    assert.equal(r.status, 503, `${action}: demo must block transactions`);
    const body = await r.json(); assert.match(body.error, /demo|disabled/i); pass(`${action} blocked in demo`);
  }
  /* ui.175: CORS is per request, not per "whatever request came last": 40 answers for a side origin interleaved with 40 origin-less ones, every one of the first set carries its own origin (the demo allows every origin) */
  const pairs = []; for (let i = 0; i < 40; i++) { pairs.push(fetch(new URL(i % 2 ? '/api/solana/markets' : '/api/solana/gacha/machines?all=1', base), { headers: { origin: 'https://thepull.fun' }, signal: AbortSignal.timeout(15000) }).then(r => r.headers.get('access-control-allow-origin'))); pairs.push(fetch(new URL('/api/solana/quotes', base), { signal: AbortSignal.timeout(15000) }).then(r => r.headers.get('access-control-allow-origin'))); }
  const got = await Promise.all(pairs); const mine = got.filter((_, i) => i % 2 === 0); const theirs = got.filter((_, i) => i % 2 === 1);
  assert.ok(mine.every(v => v === 'https://thepull.fun'), `every cross-origin answer carries the caller's origin (${mine.filter(v => v !== 'https://thepull.fun').length} missed)`); assert.ok(theirs.every(v => v === null), 'an answer to a request without an Origin header carries none'); pass('CORS header follows each request through 80 interleaved calls');
  const sse = await fetch(new URL('/api/solana/feed', base), { headers: { origin: 'https://thepull.fun' }, signal: AbortSignal.timeout(5000) }).catch(() => null); if (sse) { assert.equal(sse.headers.get('access-control-allow-origin'), 'https://thepull.fun'); assert.match(sse.headers.get('content-type') || '', /event-stream/); pass('the SSE feed carries it too'); try { await sse.body?.cancel(); } catch {} }
  console.log(`\n${count} local API, static asset, deep-link and safety checks passed.`);
} catch (error) {
  console.error(`\nFAIL: ${error.message}\nStart a BUILT demo in another terminal with npm run start:demo, then run npm run test:local.`);
  process.exitCode = 1;
}
