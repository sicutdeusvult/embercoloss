// 🔎🔔 Routes of Lens and Watch (the Seeker app), mounted by server.mjs under /api/solana for the live server and the demo alike. Both
// read Coingecko with this server's key, so both work wherever the key is set: the phone never holds it. A server without one answers
// 503 with the reason and shows nothing invented; a demo server signs nothing and keeps its watchlists in memory.
//
//   GET  /lens?q=<address | link | name>      one token, read: the verdict, the findings with their sources, who got in first, the holders,
//                                             the liquidity; or `candidates` when a name fits several tokens
//   GET  /lens/feed?kind=trending|new&duration=5m|1h|6h|24h   what to read when nothing was scanned: the tokens trending on Solana, or the newest pools
//   GET  /lens/feed?kind=screen&preset=<id>   the tokens on Solana that pass a screen (Coingecko's megafilter for coins), twenty a page; or bounds
//                                             of one's own: mc_min, mc_max, vol_min, vol_max, fdv_min, fdv_max, price_min, price_max (US dollars),
//                                             float_min, float_max (percent), change=1h|24h|7d|14d|30d with change_min, change_max (percent),
//                                             category, order, page, and liq_min (the least its pools on Solana hold; $5,000 when not
//                                             sent). A preset's bounds can be laid over the same way
//   GET  /lens/screens[?categories=1]         the screens on offer, the bounds a caller may send, whether this server's key can screen at all
//   GET  /lens/wallet?q=<address | link>      one wallet, read (Coingecko's four wallet endpoints): what it holds and what that is worth, how much
//                                             of it the pools could pay for, what it made, what it did this week. Any address, nothing connected
//   GET  /lens/status                         is Lens live here, whose data stands behind it, where the levels turn (never the key)
//   POST /watch/challenge  { wallet }         the message the wallet signs to sign in (free: a message, not a transaction)
//   POST /watch/session    { wallet, message | messageBase64, signature }   → { session }
//   POST /watch/list       { session }        the wallet's watchlist, its alerts, its limits
//   POST /watch/add        { session, mint, rules? }      follow a token (rules: up, down, liq as percentages or 0 for off; holder true or false)
//   POST /watch/rules      { session, mint, rules }       change them; they count from now
//   POST /watch/remove     { session, mint }
//   POST /watch/device     { session, token, platform }   register the phone: an Expo push token
//   POST /watch/device/remove { session, token }
//   POST /watch/seen       { session, upTo? }             the alerts have been read
//   POST /watch/test       { session }                    a test alert, to see one arrive
//   POST /watch/signout    { session }
//   GET  /watch/status                        how many lists, tokens and devices, and what the last round did (no wallet, no token)
//   POST /watch/round                         DEMO SERVERS ONLY: run one round now, so a test or a rehearsal does not wait a minute for it
// The session travels in the body, never in the address of a request, so it stays out of every access log.
import * as L from './lens.mjs';
import * as LW from './lens-wallet.mjs';
import * as W from './watch.mjs';
import { CgError, scrub, cgConfig } from './coingecko.mjs';

const publicError = e => scrub(String(e?.message || e).replace(/\b(?:https?|wss?):\/\/[^\s'"<>)]+/gi, '(an address)'));
const same = (row, q) => row.pool === q || row.mint === q || String(row.symbol || '').toUpperCase() === String(q).toUpperCase();
/** What Ember itself knows of a coin, in the shape Lens and Watch read: the agent's coin row with the fee this minute, and the creation block's record. */
export function emberReader(ctx) {
  if (!ctx.coinRow) return null;
  return async q => { const key = String(q || '').trim(); if (!key || key.length > 64) return null; const row = await ctx.coinRow(key); if (!row || !same(row, key)) return null; const AG = await import('./agent-launch.mjs'); const block0 = ctx.block0 ? await Promise.resolve(ctx.block0(row.pool)).catch(() => null) : null; return { coin: { ...AG.agentRow(row), shieldNow: row.shieldNow || null }, block0 }; };
}
function fail(json, res, e) {
  if (e instanceof L.LensError || e instanceof W.WatchError) return json(res, e.statusCode || 400, { error: e.message, code: e.code }, { 'cache-control': 'no-store' });
  /* the wallets of the minute, or of the day, are spent: this server's own bound, said in its own words with the seconds to wait (not "Coingecko could not be read") */
  if (e instanceof CgError && e.code === 'WALLET_BUSY') return json(res, 429, { error: e.message, code: e.code, ...(e.retryAfterS ? { retryAfterS: e.retryAfterS } : {}) }, { 'cache-control': 'no-store', ...(e.retryAfterS ? { 'retry-after': String(e.retryAfterS) } : {}) });
  if (e instanceof CgError) { const noKey = e.code === 'NO_KEY'; const refused = e.status === 401 || e.status === 403;
    return json(res, noKey ? 503 : e.code === 'LOCAL_BUDGET' || e.status === 429 ? 429 : 502, { error: noKey ? 'This server has no Coingecko API key, so there is nothing to read. Set COINGECKO_API_KEY and restart.' : refused ? `Coingecko refused this server's key for that read (${publicError(e)}). The holders, the first trades, the liquidity events and a wallet's four reads need the Analyst plan or above.` : `Coingecko could not be read just now: ${publicError(e)}`, code: e.code || 'UPSTREAM', live: !noKey }, { 'cache-control': 'no-store' }); }
  if (Number.isInteger(e?.statusCode)) return json(res, e.statusCode, { error: publicError(e) }, { 'cache-control': 'no-store' });
  return json(res, 400, { error: publicError(e) }, { 'cache-control': 'no-store' });
}

export async function handleLens(req, res, p, url, ctx) {
  const { json, readJson, rate } = ctx; const get = req.method === 'GET', post = req.method === 'POST'; const lensPath = p === '/lens' || p.startsWith('/lens/'), watchPath = p === '/watch' || p.startsWith('/watch/'); if (!lensPath && !watchPath) return false;
  const ember = emberReader(ctx); const rctx = { demo: Boolean(ctx.demo), ember }; W.watchConfigure({ demo: Boolean(ctx.demo) });
  try {
    if (p === '/lens' && get) { rate(req, 'lens', 30); const q = url.searchParams.get('q') ?? url.searchParams.get('token') ?? ''; let v; try { v = await L.lens(q, rctx); } catch (e) { /* an address that is no token and no pool may be a wallet: the answer says where a wallet is read */
        if (e instanceof L.LensError && e.code === 'UNKNOWN' && LW.parseWallet(q).kind === 'wallet') { json(res, 404, { error: `${e.message} If it is a wallet, it can be read as one.`, code: e.code, readAs: 'wallet' }, { 'cache-control': 'no-store' }); return true; } throw e; }
      json(res, 200, v, { 'cache-control': 'no-store' }); return true; }
    /* a wallet: its own budget, because an address is something anybody may type and a new one costs four requests (the server counts the wallets it reads fresh as well) */
    if (p === '/lens/wallet' && get) { rate(req, 'lens-wallet', 20); json(res, 200, await LW.lensWallet(url.searchParams.get('q') ?? url.searchParams.get('address') ?? '', rctx), { 'cache-control': 'no-store' }); return true; }
    if (p === '/lens/feed' && get && url.searchParams.get('kind') === 'screen') { rate(req, 'lens-screen', 20); json(res, 200, await L.lensScreen(Object.fromEntries(url.searchParams), rctx), { 'cache-control': 'public, max-age=30' }); return true; }
    if (p === '/lens/feed' && get) { rate(req, 'lens', 30); json(res, 200, await L.lensFeed(url.searchParams.get('kind') === 'new' ? 'new' : 'trending', { duration: url.searchParams.get('duration') || '1h', limit: Number(url.searchParams.get('limit')) || 20 }, rctx), { 'cache-control': 'public, max-age=15' }); return true; }
    if (p === '/lens/screens' && get) { rate(req, 'lens-status', 60); json(res, 200, await L.lensScreens({ categories: url.searchParams.get('categories') === '1' }, rctx), { 'cache-control': 'public, max-age=60' }); return true; }
    if (p === '/lens/status' && get) { rate(req, 'lens-status', 60); json(res, 200, { ...L.lensStatus(rctx), wallets: LW.walletStatus(), watch: W.watchStatus() }, { 'cache-control': 'no-store' }); return true; }
    if (p === '/watch/status' && get) { rate(req, 'lens-status', 60); json(res, 200, { ok: true, ...(ctx.demo ? { demo: true } : {}), ...W.watchStatus() }, { 'cache-control': 'no-store' }); return true; }
    if (watchPath && post) {
      if (!W.watchOn()) { json(res, 503, { error: 'Watch is turned off on this server.', code: 'OFF' }); return true; }
      const body = await readJson(req); const s = k => String(body?.[k] ?? '');
      if (p === '/watch/round') { if (!ctx.demo) { json(res, 404, { error: 'route not found' }); return true; } rate(req, 'watch-round', 60); json(res, 200, await W.tick({ ember, fresh: true }), { 'cache-control': 'no-store' }); return true; }
      if (p === '/watch/challenge') { rate(req, 'watch-sign', 20); json(res, 200, W.challenge(s('wallet')), { 'cache-control': 'no-store' }); return true; }
      if (p === '/watch/session') { rate(req, 'watch-sign', 20); json(res, 200, W.openSession({ wallet: s('wallet'), message: s('message'), messageBase64: s('messageBase64'), signature: s('signature') }, { demo: Boolean(ctx.demo) }), { 'cache-control': 'no-store' }); return true; }
      rate(req, 'watch', 90); const wallet = W.walletOf(s('session')); const out = v => json(res, 200, v, { 'cache-control': 'no-store' });
      if (p === '/watch/list') { out(await W.watchView(wallet)); return true; }
      if (p === '/watch/add') { const r = await W.addItem(wallet, s('mint').trim(), body.rules, rctx); out({ ...r, ...(await W.watchView(wallet)) }); return true; }
      if (p === '/watch/rules') { const r = W.setRules(wallet, s('mint').trim(), body.rules || {}); out({ ...r, ...(await W.watchView(wallet)) }); return true; }
      if (p === '/watch/remove') { W.removeItem(wallet, s('mint').trim()); out(await W.watchView(wallet)); return true; }
      if (p === '/watch/device') { out(W.addDevice(wallet, s('token').trim(), s('platform'))); return true; }
      if (p === '/watch/device/remove') { out(W.removeDevice(wallet, s('token').trim())); return true; }
      if (p === '/watch/seen') { out(W.markSeen(wallet, body.upTo)); return true; }
      if (p === '/watch/test') { rate(req, 'watch-test', 6); out(await W.testAlert(wallet)); return true; }
      if (p === '/watch/signout') { out(W.signOut(s('session'))); return true; }
    }
    json(res, 404, { error: 'route not found' }); return true;
  } catch (e) { fail(json, res, e); return true; }
}
/** One line each at start: where Lens reads from, and that the watch rounds run. Never the key. */
export function announceLens({ demo = false, log = console.log, coinRow = null, block0 = null } = {}) {
  const cfg = cgConfig(); let host = ''; try { host = new URL(cfg.base).host; } catch {}
  log(cfg.configured ? `[lens] live: Coingecko ${cfg.plan} plan at ${host}, ${cfg.rpm} requests a minute${demo ? ' (demo server: reads are live, trades are not)' : ''}` : '[lens] off: COINGECKO_API_KEY is not set (the Seeker app\'s Lens and Watch answer 503 until it is)');
  W.watchConfigure({ demo }); if (!W.watchOn()) { log('[watch] off (SOLANA_WATCH=0)'); return; }
  const st = W.watchStatus(); W.startWatchLoop({ log, ember: emberReader({ coinRow, block0 }) });
  log(`[watch] rounds every ${st.everyS} s · ${st.lists} list(s), ${st.tokens} token(s), ${st.devices} device(s) · push ${st.push ? 'through Expo' : 'off (alerts stay in the app)'}${demo ? ' · demo: lists in memory, no signature asked' : ''}`);
}
