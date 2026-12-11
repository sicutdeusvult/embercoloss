// TEST FIXTURES over HTTP: the fake upstream of tests/helpers/lens-fixtures.mjs behind a loopback port, so a whole server can be
// pointed at it (COINGECKO_API_BASE=<url>/api/v3) and the Seeker app can be looked at with no key and no network. Used by
// scripts/lens-smoke.mjs. Nothing here is market data: a server that reads this host says "Test fixtures, not market data" where
// Coingecko's name would stand. A request without the fixture key in its header is refused, as Coingecko would. The same port
// stands in for Expo's push service (POST /--/api/v2/push/send): it keeps what it was sent in `pushes` and answers a ticket per
// message, "DeviceNotRegistered" for a token with Gone in it. `move(id, change)` rewrites a fixture token while the server runs
// (its price, its pools' dollars, its holders), which is how a test makes the market move; POST /__move { id, price, usd } does the
// same over HTTP, for a person rehearsing an alert against `npm run lens:fixtures`.
import { createServer } from 'node:http';
import { upstream, UNIVERSE, KEY } from './lens-fixtures.mjs';

export async function startUpstream({ port = 0, universe = UNIVERSE, clock = null } = {}) {
  const calls = []; const pushes = []; const now = clock || (() => Math.floor(Date.now() / 1000)); const uni = universe.map(u => ({ ...u, pools: u.pools.map(p => ({ ...p })) })); const answer = upstream({ now, universe: uni, calls });
  const move = (id, { price, usd, holders } = {}) => { const x = uni.find(u => u.id === id); if (!x) throw new Error(`no fixture token ${id}`); if (price !== undefined) x.price = price; if (usd !== undefined) x.pools[0].usd = usd; if (holders !== undefined) x.holders = holders; return x; };
  const server = createServer((req, res) => {
    const url = new URL(req.url, 'http://fixture.local'); const send = (status, body, headers = {}) => { res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...headers }); res.end(typeof body === 'string' ? body : JSON.stringify(body)); };
    if (req.method === 'POST' && url.pathname === '/--/api/v2/push/send') { const chunks = []; req.on('data', c => chunks.push(c)); req.on('end', () => { let list = []; try { list = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch {} if (!Array.isArray(list)) list = [list]; pushes.push(...list); send(200, { data: list.map(m => (/Gone/.test(String(m?.to)) ? { status: 'error', message: 'the device is not registered', details: { error: 'DeviceNotRegistered' } } : { status: 'ok', id: `ticket-${pushes.length}` })) }); }); return; }
    if (req.method === 'POST' && url.pathname === '/__move') { const chunks = []; req.on('data', c => chunks.push(c)); req.on('end', () => { try { const b = JSON.parse(Buffer.concat(chunks).toString('utf8')); const x = move(String(b.id || ''), { price: b.price, usd: b.usd }); send(200, { ok: true, id: x.id, price: x.price, usd: x.pools[0].usd }); } catch (e) { send(400, { error: String(e?.message || e) }); } }); return; }
    if (url.pathname.startsWith('/api/v3') && req.headers['x-cg-pro-api-key'] !== KEY && req.headers['x-cg-demo-api-key'] !== KEY) return send(401, { status: { error_code: 10002, error_message: 'API Key Missing' } });
    const r = answer(url.toString(), { headers: req.headers }); send(r.status, r.body, r.headers);
  });
  await new Promise(r => server.listen(port, '127.0.0.1', r)); const at = `http://127.0.0.1:${server.address().port}`;
  return { url: at, key: KEY, calls, pushes, move, universe: uni, env: { COINGECKO_API_KEY: KEY, COINGECKO_API_BASE: `${at}/api/v3`, WATCH_PUSH_URL: `${at}/--/api/v2/push/send` }, close: () => new Promise(r => server.close(r)) };
}
