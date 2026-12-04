#!/usr/bin/env node
// 🔥 ui.318 · The Rektrade copy's door, end to end against a fake origin: static files from dist/rekt with the SPA fallback, the
// /rekt/api/* proxy (query, JSON body, status and type passed through), the server-sent stream kept open and closed with the page,
// and a plain 502 when the origin is down.   node scripts/rekt-smoke.mjs
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';

const dist = mkdtempSync(join(tmpdir(), 'rekt-smoke-')); mkdirSync(join(dist, 'rekt', 'assets'), { recursive: true });
writeFileSync(join(dist, 'rekt', 'index.html'), '<!doctype html><html><head><title>rektrade</title></head><body><div id="root"></div><script type="module" src="/rekt/assets/app.js"></script></body></html>');
writeFileSync(join(dist, 'rekt', 'assets', 'app.js'), 'console.log("rekt")');

// the fake rektrade.fun: config, an echo for POST, a stream that ticks every 50 ms until the client leaves
let streamClosed = 0, lastSeen = null;
const origin = createServer((req, res) => {
  const u = new URL(req.url, 'http://x'); lastSeen = { path: u.pathname, search: u.search, method: req.method, host: req.headers['x-forwarded-host'], mark: req.headers['x-ember-rekt'], ip: req.headers['x-forwarded-for'] };
  if (u.pathname === '/api/config') { res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'public, max-age=10' }); res.end(JSON.stringify({ chainId: 999, site: 'https://rektrade.fun', q: u.searchParams.get('fresh') })); return; }
  if (u.pathname === '/api/relay' && req.method === 'POST') { let b = ''; req.on('data', c => { b += c; }); req.on('end', () => { res.writeHead(202, { 'content-type': 'application/json' }); res.end(JSON.stringify({ got: JSON.parse(b) })); }); return; }
  if (u.pathname === '/api/stream') { res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store' }); res.write('event: hello\ndata: {}\n\n'); let n = 0; const t = setInterval(() => { res.write(`event: tick\ndata: {"n":${++n}}\n\n`); }, 50); req.on('close', () => { clearInterval(t); streamClosed++; }); return; }
  res.writeHead(404, { 'content-type': 'application/json' }); res.end('{"error":"nope"}');
});
origin.listen(0, '127.0.0.1'); await once(origin, 'listening'); const originPort = origin.address().port;
process.env.REKT_ORIGIN = `http://127.0.0.1:${originPort}`; process.env.REKT_ENABLED = '1';
const { handleRekt, isRektPath, REKT } = await import('../integrations/rekt.mjs');

// the Ember side: the same helpers server.mjs hands over
const json = (res, status, value) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(value)); };
const security = res => res.setHeader('x-content-type-options', 'nosniff');
const ember = createServer(async (req, res) => { const url = new URL(req.url, 'http://x'); if (!isRektPath(url.pathname)) { json(res, 404, { error: 'not rekt' }); return; } try { await handleRekt(req, res, url, { distDir: dist, json, security, rate: () => {} }); } catch (e) { json(res, 500, { error: String(e?.message || e) }); } });
ember.listen(0, '127.0.0.1'); await once(ember, 'listening'); const base = `http://127.0.0.1:${ember.address().port}`;
const get = (p, init) => fetch(`${base}${p}`, init);
let n = 0; const step = s => console.log(`  ✅ ${++n}. ${s}`);

try {
  assert.equal(REKT.origin, `http://127.0.0.1:${originPort}`); assert.ok(isRektPath('/rekt') && isRektPath('/rekt/trade/BTC') && !isRektPath('/rektx') && !isRektPath('/'));
  let r = await get('/rekt/'); assert.equal(r.status, 200); assert.match(r.headers.get('content-type'), /text\/html/); assert.match(await r.text(), /\/rekt\/assets\/app\.js/); assert.equal(r.headers.get('cache-control'), 'no-cache');
  r = await get('/rekt'); assert.equal(r.status, 200); assert.match(await r.text(), /rektrade/);
  r = await get('/rekt/trade/BTC'); assert.equal(r.status, 200); assert.match(await r.text(), /id="root"/); step('the copied frontend: /rekt, /rekt/ and any app route serve its index.html (the SPA fallback)');
  r = await get('/rekt/assets/app.js'); assert.equal(r.status, 200); assert.match(r.headers.get('content-type'), /javascript/); assert.match(r.headers.get('cache-control'), /immutable/); assert.equal(await r.text(), 'console.log("rekt")');
  r = await get('/rekt/assets/missing.js'); assert.equal(r.status, 404); r = await get('/rekt/../package.json'); assert.notEqual(r.status, 200); step('assets are served immutable; a missing asset is a 404, not the index; the tree cannot be escaped');
  r = await get('/rekt/api/config?fresh=1'); assert.equal(r.status, 200); const cfg = await r.json(); assert.equal(cfg.chainId, 999); assert.equal(cfg.q, '1'); assert.equal(r.headers.get('cache-control'), 'public, max-age=10'); assert.equal(lastSeen.path, '/api/config'); assert.equal(lastSeen.search, '?fresh=1'); assert.equal(lastSeen.mark, '1'); assert.ok(lastSeen.ip, 'the client IP travels up as x-forwarded-for'); step('/rekt/api/config?fresh=1 reaches the origin as /api/config?fresh=1, with the client IP, and comes back with its status, body and cache header');
  r = await get('/rekt/api/relay', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ hello: 'world' }) }); assert.equal(r.status, 202); assert.deepEqual(await r.json(), { got: { hello: 'world' } }); step('a POST (the relayer) goes up with its JSON body and comes back with the upstream status');
  r = await get('/rekt/api/nothing'); assert.equal(r.status, 404); assert.deepEqual(await r.json(), { error: 'nope' }); step('an upstream 404 is passed through as is');
  const ac = new AbortController(); r = await get('/rekt/api/stream', { signal: ac.signal }); assert.equal(r.status, 200); assert.match(r.headers.get('content-type'), /event-stream/); const reader = r.body.getReader(); let text = ''; while (!/tick.*\n.*tick/s.test(text)) { const { value, done } = await reader.read(); if (done) break; text += Buffer.from(value).toString(); } assert.match(text, /event: hello/); assert.match(text, /"n":2/); ac.abort(); for (let i = 0; i < 40 && !streamClosed; i++) await new Promise(x => setTimeout(x, 50)); assert.equal(streamClosed, 1); step('the server-sent stream flows through live, and closing the page closes the upstream');
  r = await get('/rekt/api/config', { method: 'DELETE' }); assert.equal(r.status, 405); step('only GET, HEAD and POST pass');
  origin.close(); origin.closeAllConnections(); await new Promise(x => setTimeout(x, 100)); r = await get('/rekt/api/config'); assert.equal(r.status, 502); assert.match((await r.json()).error, /did not answer/); step('with the origin down, the proxy answers a plain 502 and the rest of Ember is untouched');
  console.log(`\nrekt-smoke passed · ${n} steps`);
} catch (e) { console.log(`\n✗ ${e.stack || e}`); process.exitCode = 1; }
finally { ember.close(); try { origin.close(); } catch {} rmSync(dist, { recursive: true, force: true }); }
