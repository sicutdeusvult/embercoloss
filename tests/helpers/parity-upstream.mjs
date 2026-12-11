// TEST FIXTURES over HTTP: the fake upstream of tests/helpers/parity-fixtures.mjs behind a loopback port, so a whole server can be
// pointed at it (COINGECKO_API_BASE=<url>/api/v3, PARITY_STOCKS_URL=<url>/v2/assets/stocks/24h). Used by scripts/parity-smoke.mjs.
// Nothing here is market data. A request for an /api/v3 path without the fixture key in its header is refused, as Coingecko would.
import { createServer } from 'node:http';
import { upstream, UNIVERSE, KEY } from './parity-fixtures.mjs';

export async function startUpstream({ port = 0, basis = 'raw', universe = null } = {}) {
  const calls = []; const now = () => Math.floor(Date.now() / 1000); const started = now();
  /* the fixtures' one scheduled multiplier change stays five and a half hours ahead of the moment the server started */
  const uni = universe || UNIVERSE.map(u => (u.m2At ? { ...u, m2At: started + 19_800 } : u)); const answer = upstream({ now, basis, universe: uni, calls });
  const server = createServer((req, res) => {
    const url = new URL(req.url, 'http://fixture.local'); const send = (status, body, headers = {}) => { const text = typeof body === 'string' ? body : JSON.stringify(body); res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...headers }); res.end(text); };
    if (url.pathname.startsWith('/api/v3') && req.headers['x-cg-pro-api-key'] !== KEY && req.headers['x-cg-demo-api-key'] !== KEY) return send(401, { status: { error_code: 10002, error_message: 'API Key Missing' } });
    const r = answer(url.toString(), { headers: req.headers }); send(r.status, r.body, r.headers); /* the megafilter's count of matching coins travels in a header */
  });
  await new Promise(r => server.listen(port, '127.0.0.1', r)); const at = `http://127.0.0.1:${server.address().port}`;
  return { url: at, key: KEY, calls, universe: uni, env: { COINGECKO_API_KEY: KEY, COINGECKO_API_BASE: `${at}/api/v3`, PARITY_STOCKS_URL: `${at}/v2/assets/stocks/24h`, PARITY_RPC_URL: 'off', PARITY_SAMPLE_SEC: '0' }, close: () => new Promise(r => server.close(r)) };
}
