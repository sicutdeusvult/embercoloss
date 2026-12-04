// 🔥 ui.318 · Rektrade on Ember. rektrade.fun is built by Ember, and embercurve.fun/rekt is the same venue, 1:1: Rektrade's own
// frontend built with base /rekt/ (the Rektrade repo's `npm run build:ember -- --to <this repo>` writes it into public/rekt, so
// Ember's build ships it) and, under /rekt/api/*, a proxy to rektrade.fun's API — config, markets, candles, accounts, the relayer
// (one-click trades), the server-sent ticker — so a trader on Ember trades the same contracts on HyperEVM, served by the same
// keeper, and the two sites can never disagree. No key, no state and no money live here: the proxy only forwards.
import { stat } from 'node:fs/promises';
import { createReadStream } from 'node:fs';
import { join, normalize, sep, extname } from 'node:path';
import { Readable } from 'node:stream';

const env = (k, d) => (process.env[k] === undefined || process.env[k] === '' ? d : String(process.env[k]).trim());
export const REKT = {
  get on() { return !/^(0|false|no|off)$/i.test(env('REKT_ENABLED', '1')); },
  get origin() { return env('REKT_ORIGIN', 'https://rektrade.fun').replace(/\/+$/, ''); }, /* the venue's own server: API and stream */
  get site() { return env('REKT_SITE', 'https://rektrade.fun').replace(/\/+$/, ''); },
  timeoutMs: 30_000, /* a plain API call; the stream has no deadline */
};
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.txt': 'text/plain; charset=utf-8' };
const PASS_REQ = ['content-type', 'accept', 'accept-language', 'last-event-id', 'user-agent', 'if-none-match'];
const PASS_RES = ['content-type', 'cache-control', 'etag', 'content-length'];

/** True when this request belongs to the venue copy (/rekt, /rekt/..., /rekt/api/...). */
export const isRektPath = pathname => pathname === '/rekt' || pathname.startsWith('/rekt/');

/** The /rekt tree: the API prefix is proxied to rektrade.fun, everything else is the copied frontend with its SPA fallback. */
export async function handleRekt(req, res, url, { distDir, json, security, rate }) {
  if (!REKT.on) { json(res, 404, { error: 'The Rektrade copy is switched off here (REKT_ENABLED=0).' }); return; }
  const p = url.pathname;
  if (p === '/rekt/api' || p.startsWith('/rekt/api/')) { await proxy(req, res, url, { json, security, rate }); return; }
  if (!['GET', 'HEAD'].includes(req.method || '')) { json(res, 405, { error: 'Method not allowed.' }); return; }
  const root = join(distDir, 'rekt'); const clean = decodeURIComponent(p).replace(/^\/rekt\/?/, ''); let file = normalize(join(root, clean || 'index.html'));
  if (!(file === root || file.startsWith(root + sep))) { json(res, 400, { error: 'Invalid path.' }); return; }
  let info; try { info = await stat(file); } catch {}
  if (!info?.isFile()) { if (extname(clean)) { json(res, 404, { error: 'Asset not found.' }); return; } file = join(root, 'index.html'); try { info = await stat(file); } catch { json(res, 503, { error: 'The Rektrade copy is not built here: in the Rektrade repo run  npm run build:ember -- --to <this repo>  and deploy.' }); return; } }
  const ext = extname(file).toLowerCase(); security(res);
  res.writeHead(200, { 'content-type': MIME[ext] || 'application/octet-stream', 'content-length': info.size, 'cache-control': p.startsWith('/rekt/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache' });
  if (req.method === 'HEAD') { res.end(); return; }
  createReadStream(file).pipe(res);
}

/** /rekt/api/* → <origin>/api/*: method, query, JSON body and the few headers that matter go up; status, type and body come back, streamed
 *  (the ticker is a server-sent stream that stays open as long as the page does; closing the page closes the upstream). */
async function proxy(req, res, url, { json, security, rate }) {
  const method = req.method || 'GET'; if (!['GET', 'HEAD', 'POST'].includes(method)) { json(res, 405, { error: 'Method not allowed.' }); return; }
  try { rate?.(req, 'rekt', method === 'POST' ? 60 : 600); } catch (e) { json(res, 429, { error: String(e?.message || 'Too many requests.') }); return; }
  const target = `${REKT.origin}${url.pathname.slice('/rekt'.length)}${url.search}`; const stream = url.pathname === '/rekt/api/stream';
  const headers = {}; for (const h of PASS_REQ) if (req.headers[h]) headers[h] = String(req.headers[h]); headers['x-forwarded-host'] = String(req.headers.host || ''); headers['x-ember-rekt'] = '1'; const ip = String(req.headers['x-forwarded-for'] || req.socket?.remoteAddress || '').split(',')[0].trim(); if (ip) headers['x-forwarded-for'] = ip; /* the venue rate-limits its relayer per client IP: every Ember trader must not look like one */
  let body; if (method === 'POST') { const chunks = []; let size = 0; for await (const c of req) { size += c.length; if (size > 64 * 1024) { json(res, 413, { error: 'Body too large.' }); return; } chunks.push(c); } body = Buffer.concat(chunks); }
  const ac = new AbortController(); const timer = stream ? null : setTimeout(() => ac.abort(), REKT.timeoutMs); timer?.unref?.();
  req.on('close', () => ac.abort()); /* the page went away: the upstream call (above all the stream) goes with it */
  let up; try { up = await fetch(target, { method, headers, body, signal: ac.signal, redirect: 'manual' }); }
  catch (e) { if (timer) clearTimeout(timer); if (res.writableEnded || res.destroyed) return; json(res, 502, { error: `rektrade.fun did not answer (${String(e?.cause?.code || e?.name || e?.message || e).slice(0, 80)})` }); return; }
  const out = {}; for (const h of PASS_RES) { const v = up.headers.get(h); if (v) out[h] = v; } if (stream) { Object.assign(out, { 'content-type': 'text/event-stream', 'cache-control': 'no-store', connection: 'keep-alive', 'x-accel-buffering': 'no' }); delete out['content-length']; }
  security(res); res.writeHead(up.status, out);
  if (method === 'HEAD' || !up.body) { if (timer) clearTimeout(timer); res.end(); return; }
  const body$ = Readable.fromWeb(up.body); body$.on('error', () => { try { res.end(); } catch {} }); res.on('close', () => body$.destroy()); body$.pipe(res); body$.on('end', () => { if (timer) clearTimeout(timer); });
}
