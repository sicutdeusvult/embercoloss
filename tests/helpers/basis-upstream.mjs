// TEST FIXTURES over HTTP: the fake Phoenix of tests/helpers/basis-fixtures.mjs behind a loopback port, so a whole server can be
// pointed at it (EMBER_PERP_API=<url>, EMBER_BASIS_JUPITER_URL=<url>/jupiter.json). Used by scripts/basis-smoke.mjs.
// Nothing here is market data, and a server that reads it says so on every answer.
import { createServer } from 'node:http';
import { upstream, JUPITER, WALLET, traderView } from './basis-fixtures.mjs';

export async function startUpstream({ port = 0, ...opts } = {}) {
  /* the fixture wallet has an account with $5,000 of collateral; its address is derived the way the server derives it */
  const R = await import('@ellipsis-labs/rise'); const account = String(await R.getPhoenixTraderSubaccountAddress({ authority: WALLET, traderPdaIndex: 0, subaccountIndex: 0 }));
  const calls = []; const now = () => Math.floor(Date.now() / 1000); const answer = upstream({ traders: { [account]: traderView() }, ...opts, now, calls });
  const server = createServer((req, res) => {
    const url = new URL(req.url, 'http://fixture.local'); const send = (status, body, headers = {}) => { res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...headers }); res.end(typeof body === 'string' ? body : JSON.stringify(body)); };
    if (url.pathname === '/jupiter.json') return send(200, JUPITER.map(m => ({ ...m, at: now() })));
    let body = ''; req.on('data', d => { body += d; }); req.on('end', () => { const a = answer(url.toString(), { method: req.method, body, headers: req.headers }); send(a.status, a.body, a.headers); });
  });
  await new Promise(r => server.listen(port, '127.0.0.1', r)); const at = `http://127.0.0.1:${server.address().port}`;
  return { url: at, calls, account, env: { EMBER_PERP_API: at, EMBER_BASIS_JUPITER_URL: `${at}/jupiter.json`, EMBER_BASIS_SWEEP_GAP_MS: '0' }, close: () => new Promise(r => server.close(r)) };
}
