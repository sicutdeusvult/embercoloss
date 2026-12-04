// 📐 Routes of Basis, mounted by server.mjs under /api/solana for the live server and the demo alike. The desk reads Phoenix's public
// API, which asks for no key, so it works on any server that can reach it: a demo server shows the live desk (and builds no
// transaction), and a server that cannot reach the venue answers `live: false` with the reason and shows nothing invented.
//
//   GET  /basis                           the board: every Phoenix perp against its index, its funding, the cost of a size
//   GET  /basis/status                    what the desk reads and how fresh it is (there is no key to hide)
//   GET  /basis/market/<asset>            one market in full: its book, the cost of each size, a week of funding and closes, its terms
//   GET  /basis/quote?market=&side=&usd=&leverage=&days=&cap=&risk=&hours=
//                                         the ticket on the book of this moment: way in, way out, carry, liquidation price, the chance
//                                         of touching it, break even, the guard's answer, and the same position on Jupiter Perps
//   POST /basis/open                      { sender, market, side, usd, leverage, days, cap_bps, risk_pct, hours } → the guarded open:
//                                         an unsigned Phoenix order that carries its price limit, or 409 with every reason it was not built
//   GET  /basis/wallet/<address>          the wallet's Phoenix account: whether it exists, its collateral, its positions
//   GET  /basis/carry?market=&pot=        the Carry module, simulated on the live board for a pot of `pot` dollars (nothing is opened)
//   GET  /basis/carry/<pool|mint>         a Carry coin: its legs, what funding has paid, what every round decided
import * as B from './basis.mjs';
import { PhxError } from './phoenix-data.mjs';

const publicError = e => String(e?.message || e).replace(/\b(?:https?|wss?):\/\/[^\s'"<>)]+/gi, '(an address)').slice(0, 300);
/** Why the desk is not live, in a shape the page can show without guessing. */
function notLive(e) { const code = e instanceof PhxError ? e.code : e?.code || 'ERROR'; return { live: false, code, reason: code === 'RATE' ? 'Phoenix asked this server to slow down. The desk is back in a few seconds.' : `Phoenix could not be read just now: ${publicError(e)}`, source: B.source() }; }
const statusOf = e => (Number.isInteger(e?.statusCode) ? e.statusCode : e instanceof PhxError ? (e.code === 'NOT_FOUND' ? 404 : e.code === 'RATE' ? 429 : 502) : 400);

export async function handleBasis(req, res, p, url, ctx) {
  const { json, readJson, rate } = ctx; const get = req.method === 'GET'; const post = req.method === 'POST'; const q = k => { const v = url.searchParams.get(k); return v === null ? undefined : String(v); };
  if (p !== '/basis' && !p.startsWith('/basis/')) return false;
  try {
    if (p === '/basis' && get) { rate(req, 'basis-read', 120); try { json(res, 200, await B.board(), { 'cache-control': 'public, max-age=3' }); } catch (e) { json(res, 200, notLive(e), { 'cache-control': 'no-store' }); } return true; }
    if (p === '/basis/status' && get) { rate(req, 'basis-read', 120); json(res, 200, { ...(await B.status()), demo: Boolean(ctx.demo), building: Boolean(!ctx.demo && ctx.configured && !ctx.readOnly) }, { 'cache-control': 'no-store' }); return true; }
    if (p.startsWith('/basis/market/') && get) { rate(req, 'basis-read', 120); const id = decodeURIComponent(p.slice('/basis/market/'.length)); try { json(res, 200, await B.marketDetail(id), { 'cache-control': 'public, max-age=2' }); } catch (e) { if (Number.isInteger(e?.statusCode)) json(res, e.statusCode, { error: publicError(e), code: e.code || '' }); else json(res, 200, notLive(e), { 'cache-control': 'no-store' }); } return true; }
    if (p === '/basis/quote' && get) { rate(req, 'basis-quote', 90); json(res, 200, await B.quoteFor({ market: q('market') ?? q('asset'), side: q('side'), usd: q('usd'), leverage: q('leverage'), days: q('days'), cap: q('cap'), risk: q('risk'), hours: q('hours'), minFill: q('min_fill') }), { 'cache-control': 'no-store' }); return true; }
    if (p === '/basis/open' && post) {
      rate(req, 'swap', 30); const body = await readJson(req); const O = await import('./basis-order.mjs'); const building = !ctx.demo && ctx.configured && !ctx.readOnly;
      const args = { sender: String(body.sender || ''), market: body.market ?? body.asset, side: body.side, usd: body.usd, leverage: body.leverage, days: body.days, cap: body.cap_bps ?? body.capBps ?? body.cap, risk: body.risk_pct ?? body.riskPct ?? body.risk, hours: body.hours, minFill: body.min_fill ?? body.minFill };
      try { const out = await O.prepareOpen(args, { demo: !building }); if (out.demo && !ctx.demo) out.note = 'This server reads the chain and builds no transaction: the guard passed and nothing was built.'; json(res, 200, out, { 'cache-control': 'no-store' }); }
      catch (e) { if (e?.statusCode === 409) json(res, 409, { error: publicError(e), code: e.code || 'REFUSED', reasons: e.reasons || [], quote: e.quote || null }, { 'cache-control': 'no-store' }); else throw e; }
      return true;
    }
    if (p.startsWith('/basis/wallet/') && get) { rate(req, 'basis-read', 120); const O = await import('./basis-order.mjs'); json(res, 200, await O.walletView(decodeURIComponent(p.slice('/basis/wallet/'.length)), { demo: Boolean(ctx.demo) }), { 'cache-control': 'no-store' }); return true; }
    if (p === '/basis/carry' && get) { rate(req, 'basis-read', 120); const K = await import('./carry.mjs'); json(res, 200, await K.simulate({ market: q('market'), pot: q('pot'), leverage: q('leverage') }), { 'cache-control': 'public, max-age=5' }); return true; }
    if (p.startsWith('/basis/carry/') && get) { rate(req, 'basis-read', 120); const K = await import('./carry.mjs'); const id = decodeURIComponent(p.slice('/basis/carry/'.length)); const row = (ctx.launches?.() || []).find(l => l.pool === id || l.mint === id); if (!row) { json(res, 404, { error: 'No coin with that pool or mint on this server.' }); return true; } json(res, 200, await K.coinView(row, { demo: Boolean(ctx.demo) }), { 'cache-control': 'no-store' }); return true; }
    json(res, 404, { error: 'No such Basis route.' }); return true;
  } catch (e) { json(res, statusOf(e), { error: publicError(e), code: e?.code || '' }, { 'cache-control': 'no-store' }); return true; }
}
/** One line at start. The desk asks for no key and reads nothing until somebody looks, so there is nothing to wait for here. */
export function announceBasis({ demo = false, log = () => {} } = {}) { const s = B.source(); let host = ''; try { host = new URL(process.env.EMBER_PERP_API || 'https://perp-api.phoenix.trade').host; } catch {} log(`[basis] the perps desk reads Phoenix at ${host || 'an address that does not parse'} (no key)${s.fixture ? ': TEST FIXTURES, not market data' : ''}${demo ? '; this server builds no transaction' : ''}`); }
