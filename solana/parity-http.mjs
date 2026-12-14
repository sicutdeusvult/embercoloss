// ⚖️ Routes of Parity, mounted by server.mjs under /api/solana for the live server and the demo alike. The desk reads Coingecko with
// this server's key, so it works wherever the key is set: a demo server with COINGECKO_API_KEY shows the live desk (and builds no
// transaction), a server without one answers `live: false` with the reason and shows nothing invented.
//
//   GET  /parity                          the board: every tokenized stock on Solana against its share
//   GET  /parity/status                   the plan and its budget, each source's age and last error (never the key)
//   GET  /parity/asset/<mint|symbol>      one token in full: every pool, depth, candles, trades, its siblings, its venues
//   GET  /parity/size?asset=&usd=&side=&cap=&sessions=    what a size costs right now, and whether the gate lets the buy through
//                                         (or amount= and pay_with=USDC|SOL|USDT in place of usd=)
//   POST /parity/buy                      { sender, asset, amount, pay_with, cap_bps, slippage_bps, sessions } → the guarded buy:
//                                         an unsigned swap, or 409 with every reason it was not built
//   GET  /parity/movers?window=&min_volume=&category=     the tokenized stocks on Solana that moved the most over a window, both ways
//                                         (Coingecko's megafilter for coins), each with the desk's gap to the share beside its move.
//                                         window: 1h | 24h | 7d | 14d | 30d; min_volume: 0 | 10000 | 100000 | 1000000 (US dollars traded
//                                         in 24 hours on every venue)
//   GET  /parity/wallet/<address>         any wallet's tokenized stocks, read only: at the market and at par, what it made on each (Coingecko's
//                                         PnL), and its swaps of the last seven days with the gap to the share each one paid where the desk's
//                                         record reaches
//   GET  /parity/window?assets=&pot=&cap=&sessions=       the Discount Window, simulated on the live board (nothing is bought)
//   GET  /parity/window/<pool|mint>?pot=  a Discount Window coin: its cap, its sessions, what every round decided and filled at, and what a round
//                                         would decide this minute (`now`, simulated on the live board for a pot of `pot` dollars; $100 a stock by default)
import * as P from './parity.mjs';
import * as W from './window.mjs';
import { CgError, scrub } from './coingecko.mjs';

const publicError = e => scrub(String(e?.message || e).replace(/\b(?:https?|wss?):\/\/[^\s'"<>)]+/gi, '(an address)'));
/** Why the desk is not live, in a shape the page can show without guessing. */
function notLive(e) {
  const code = e instanceof CgError ? e.code || 'UPSTREAM' : e?.code || 'ERROR';
  const reason = code === 'NO_KEY' ? 'This server has no Coingecko API key, so the desk has nothing to show. Set COINGECKO_API_KEY and restart: the board is live at once.' : code === 'NO_DIRECTORY' ? publicError(e) : `The desk could not be read just now: ${publicError(e)}`;
  return { live: false, code, reason, attribution: P.attribution() };
}
const statusOf = e => (Number.isInteger(e?.statusCode) ? e.statusCode : e instanceof CgError ? (e.status === 404 ? 404 : 502) : 400);

export async function handleParity(req, res, p, url, ctx) {
  const { json, readJson, rate } = ctx; const get = req.method === 'GET'; const post = req.method === 'POST'; const q = k => String(url.searchParams.get(k) ?? '');
  if (p !== '/parity' && !p.startsWith('/parity/')) return false;
  try {
    if (p === '/parity' && get) { rate(req, 'parity-read', 120); try { json(res, 200, await P.board(), { 'cache-control': 'public, max-age=5' }); } catch (e) { json(res, 200, notLive(e), { 'cache-control': 'no-store' }); } return true; }
    if (p === '/parity/status' && get) { rate(req, 'parity-read', 120); json(res, 200, { ...(await P.status()), demo: Boolean(ctx.demo), window: W.windowReady() }, { 'cache-control': 'no-store' }); return true; }
    if (p.startsWith('/parity/asset/') && get) { rate(req, 'parity-read', 120); const id = decodeURIComponent(p.slice('/parity/asset/'.length)); try { json(res, 200, await P.assetDetail(id), { 'cache-control': 'public, max-age=5' }); } catch (e) { if (e?.statusCode === 404) json(res, 404, { error: publicError(e) }); else json(res, 200, notLive(e), { 'cache-control': 'no-store' }); } return true; }
    if (p === '/parity/size' && get) { rate(req, 'parity-read', 120); json(res, 200, await P.sizeFor({ asset: q('asset'), usd: q('usd'), amount: q('amount'), payWith: q('pay_with') || undefined, side: q('side') || 'buy', capBps: q('cap'), sessions: q('sessions') }), { 'cache-control': 'no-store' }); return true; }
    if (p === '/parity/buy' && post) {
      rate(req, 'swap', 30); const body = await readJson(req); const args = { sender: String(body.sender || ''), asset: String(body.asset || body.token || ''), amount: String(body.amount ?? ''), payWith: String(body.pay_with || body.payWith || 'USDC'), capBps: body.cap_bps ?? body.capBps, slippageBps: body.slippage_bps ?? body.slippageBps ?? 100, sessions: body.sessions };
      const building = !ctx.demo && ctx.configured && !ctx.readOnly;
      try { const r = await P.prepareBuy(args, { demo: !building }); if (r.demo && !ctx.demo) r.note = 'This server reads the chain and builds no transaction: the gate passed and nothing was built.'; json(res, 200, r, { 'cache-control': 'no-store' }); }
      catch (e) { if (e?.guard) json(res, 409, { error: publicError(e), code: e.code || 'REFUSED', guard: e.guard, attribution: P.attribution() }, { 'cache-control': 'no-store' }); else throw e; }
      return true;
    }
    if (p === '/parity/movers' && get) { rate(req, 'parity-read', 120); const v = await P.movers({ window: q('window') || undefined, minVolumeUsd: url.searchParams.has('min_volume') ? q('min_volume') : undefined, category: q('category') }); json(res, 200, v, { 'cache-control': v.available ? 'public, max-age=20' : 'no-store' }); return true; }
    /* any address, read only. Its own budget: an address is something anybody may type, and a new one costs three requests to Coingecko (the server counts the wallets it reads fresh as well: CG.walletGate) */
    if (p.startsWith('/parity/wallet/') && get) { rate(req, 'parity-wallet', 20); json(res, 200, await P.walletView(decodeURIComponent(p.slice('/parity/wallet/'.length)).trim()), { 'cache-control': 'no-store' }); return true; }
    if (p === '/parity/window' && get) {
      rate(req, 'parity-read', 120); let b = await P.board(); const names = q('assets').split(',').map(s => s.trim()).filter(Boolean).slice(0, 30); const pot = Number(q('pot')); if (!names.length) { json(res, 400, { error: 'assets: the stocks of the basket, comma separated (NVDAx,TSLAx,SPYx)' }); return true; } if (!(pot > 0) || pot > 10_000_000) { json(res, 400, { error: 'pot: what the round would spend, in US dollars' }); return true; }
      const cfg = W.normalizeWindow({ windowCapBps: q('cap') || undefined, windowSessions: q('sessions') || undefined }); if (cfg.errors.length) { json(res, 400, { error: cfg.errors.join('; ') }); return true; }
      const unknown = []; const assets = names.map(n => { const r = P.findRow(b.rows, n); if (!r) unknown.push(n); return r ? { mint: r.mint, ticker: r.symbol } : null; }).filter(Boolean);
      // a round is judged on every pool of its basket, so the simulation is too: the stocks the census has not counted yet are counted now (once; the board keeps them)
      if (assets.some(a => b.rows.find(r => r.mint === a.mint)?.liquidity?.complete === false)) b = await P.board({ need: assets.map(a => a.mint) });
      json(res, 200, { live: true, simulated: true, plan: W.planWindow(b.rows, b.session, { assets, potUsd: pot, ...cfg.window, at: b.at }), unknown, options: { caps: W.WINDOW.caps, sessions: Object.keys(W.WINDOW.sessions) }, ready: W.windowReady(), attribution: P.attribution() }, { 'cache-control': 'no-store' }); return true;
    }
    if (p.startsWith('/parity/window/') && get) {
      rate(req, 'parity-read', 120); const id = decodeURIComponent(p.slice('/parity/window/'.length)); const l = (ctx.launches?.() || []).find(x => x.pool === id || x.mint === id); const v = l ? W.windowView(l, { limit: Number(q('limit')) || 24 }) : null; if (!v) { json(res, 404, { error: 'This coin does not run the Discount Window.' }); return true; }
      // what a round would decide this minute, on the live board, for this coin's basket and cap. Nothing is bought and nothing is written: the rounds that ran are `last` and `rounds`.
      const mints = [...new Set((l.basketAssets || []).map(String))].slice(0, 30); const pot = Number(q('pot')); let now = null, nowError = '';
      if (mints.length) { try { const b = await P.board({ need: mints }); const assets = mints.map(m => ({ mint: m, ticker: b.rows.find(r => r.mint === m)?.symbol || m.slice(0, 6) })); now = W.planWindow(b.rows, b.session, { assets, potUsd: pot > 0 && pot <= 10_000_000 ? pot : 100 * assets.length, capBps: v.capBps, sessions: v.sessions, at: b.at }); } catch (e) { nowError = notLive(e).reason; } }
      json(res, 200, { pool: l.pool, mint: l.mint, symbol: l.symbol, ...v, assets: mints.length, now, nowError, attribution: P.attribution() }, { 'cache-control': 'public, max-age=15' }); return true;
    }
    json(res, 404, { error: 'route not found' }); return true;
  } catch (e) {
    /* the wallets of the minute, or of the day, are spent: this server's own bound, said in its own words with the seconds to wait (not "the desk could not be read") */
    if (e instanceof CgError && e.code === 'WALLET_BUSY') { json(res, 429, { error: e.message, code: e.code, ...(e.retryAfterS ? { retryAfterS: e.retryAfterS } : {}) }, { 'cache-control': 'no-store', ...(e.retryAfterS ? { 'retry-after': String(e.retryAfterS) } : {}) }); return true; }
    if (e instanceof CgError && (e.code === 'NO_KEY' || e.status === 0 || e.status >= 500 || e.status === 429)) { json(res, 200, notLive(e), { 'cache-control': 'no-store' }); return true; }
    json(res, statusOf(e), { error: publicError(e), ...(e?.code ? { code: e.code } : {}) }, { 'cache-control': 'no-store' }); return true;
  }
}
/** One line when the server starts: is the desk live, on which plan, and is the sampler running. */
export async function announceParity({ log = console.log, demo = false } = {}) {
  const st = await P.status({ withKey: false }); if (!st.configured) { log('[parity] off: COINGECKO_API_KEY is not set (the page says so and shows nothing)'); return { live: false }; }
  const sampling = P.startSampler({ log }); const w = W.windowReady();
  log(`[parity] live: Coingecko ${st.plan} plan at ${st.host}, multipliers from ${st.sources.multipliers.rpc}${st.sources.pyth.on ? ', Pyth as the cross-check' : ''}${sampling ? `, sampling every ${st.sampler.everySec} s` : ''}${demo ? ' (demo: no transaction is built)' : ''} · Discount Window ${w.ready ? 'open' : `closed (${w.why})`}`);
  return { live: true, sampling };
}
