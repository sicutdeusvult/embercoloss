// ⛏ Routes of the four DLMM Pro modules (The Wall, Bedrock, Farm, Citadel), mounted by server.mjs under /api/solana in the live and the demo handler:
//
//   GET  /pro/status                      is the family switched on, the program, the SDK, the policy numbers
//   GET  /pro/<pool|mint>                 a coin's Pro card: its pool, the wall's rungs, the bedrock's bands, the farm's day, the last steps
//   GET  /pro/<pool|mint>/lp?wallet=…     that wallet's liquidity positions on the coin's Pro pool, with what each can collect
//   POST /pro/<pool|mint>/lp/quote        { wallet, sol, widthPct }     what a position of that size needs
//   POST /pro/<pool|mint>/lp/open         { wallet, sol, widthPct }     → { transactions, position }   unsigned, for the wallet
//   POST /pro/<pool|mint>/lp/claim        { wallet, position }          → { transactions }
//   POST /pro/<pool|mint>/lp/close        { wallet, position }          → { transactions }
//   POST /pro/<pool|mint>/sell            { action: 'quote' | 'prepare', wallet, amount }   sell the coin into the pool (the Wall's bids)
//   POST /pro/<pool|mint>/submit          { signedTransaction }         broadcast what the wallet signed
//
// Every POST builds a transaction for the caller's own wallet and nothing else: the platform key signs none of them (a new position's NFT mint,
// derived on the server, signs its own creation as the program requires). The demo serves the cards from a book drawn by the real planning
// code over the demo coin's price, and builds no transaction.
import * as C from './pro-core.mjs';

const SOL_MINT = 'So11111111111111111111111111111111111111112';
const fail = (message, statusCode = 400) => Object.assign(new Error(message), { statusCode });
const ui = raw => Number(raw) / 1e9; const coinUi = raw => Number(raw) / 1e6;
const toLamports = v => { const s = String(v ?? '').trim(); if (!/^\d+(\.\d{1,9})?$/.test(s)) throw fail('sol must be a plain decimal number'); const [i, f = ''] = s.split('.'); return BigInt(i + (f + '000000000').slice(0, 9)); };
const toCoinRaw = v => { const s = String(v ?? '').trim(); if (!/^\d+(\.\d{1,6})?$/.test(s)) throw fail('amount must be a plain decimal number of the coin'); const [i, f = ''] = s.split('.'); return BigInt(i + (f + '000000').slice(0, 6)); };

/** The policy a visitor can read: nothing here is a secret, and the coin page prints most of it. */
export async function proStatus({ demo = false } = {}) {
  const P = C.PRO_POLICY; let live = false, why = '', program = 'dPro1D5wiqnGMH8vMDG23jh35btTHoWdyqXjqkqxe8n', sdk = '', intervalMin = 15, minUsd = 10;
  if (!demo) { try { const { PRO } = await import('./pro.mjs'); live = PRO.enabled; why = PRO.why(); program = PRO.program; sdk = PRO.sdk; intervalMin = PRO.intervalMin; minUsd = PRO.minUsd; } catch (e) { why = String(e?.message || e).slice(0, 120); } }
  return { ok: true, demo, live: demo ? true : live, why: demo ? '' : why, venue: 'Meteora DLMM Pro', program, sdk, modes: C.PRO_MODES.map(id => ({ id, label: C.PRO_LABELS[id], emoji: C.PRO_EMOJI[id], engines: C.enginesOf(id) })), intervalMin, minUsd,
    pool: { pair: 'coin / SOL', tickSpacing: P.tickSpacing, feeBps: P.feeBps, feesIn: 'SOL' }, wall: { rungs: P.wall.rungs, gap: P.wall.gap, minSol: ui(P.wall.minLamports), maxTicks: 25, neverMovesUp: true }, sync: { maxSol: ui(P.syncMaxLamports) }, bedrock: { bandPct: Number(((Math.exp(P.bedrock.bandTicks * Math.log(1.0001)) - 1) * 100).toFixed(1)), minSol: ui(P.bedrock.minLamports) },
    farm: { hours: P.farm.seconds / 3600, minSol: ui(P.farm.minLamports), dayCapPct: P.farm.dayCapPct, firstDaySol: ui(P.farm.probeLamports) }, citadel: P.citadel, guard: { windowMin: P.guard.windowS / 60, maxRisePct: Number(((Math.exp(P.guard.maxRiseTicks * Math.log(1.0001)) - 1) * 100).toFixed(0)) }, lp: { widths: [5, 10, 25], maxPositions: 8, maxOffPct: 2 } };
}
/** The demo's card for a coin: a book the real planning code draws around the demo coin's price. Deterministic per coin, no chain. */
export function demoView(m, { solUsd = 150, now = Math.floor(Date.now() / 1000) } = {}) {
  const mode = C.isProMode(m.mode) ? m.mode : 'wall'; const price = Number(m.priceUsd || 0) > 0 ? Number(m.priceUsd) / solUsd : 4e-7; const tick = C.tickOfSolPrice(price); const seed = [...String(m.pool || m.symbol || 'x')].reduce((a, c) => (a * 31 + c.charCodeAt(0)) >>> 0, 7);
  const size = BigInt(Math.round((0.6 + (seed % 900) / 300) * 1e9)); const book = C.emptyBook(); book.pool = `Pro${String(m.pool || '').slice(0, 8)}demo`; book.poolAt = now - 86_400 * 3; book.spacing = 100; const share = C.splitBudget(mode, size * 3n); const eng = C.enginesOf(mode);
  if (eng.includes('wall')) { /* a wall the way a coin that climbed has it: bids that never moved up. A third of the money stood when the coin was 30% lower, a third 12% lower, the rest stands under today's price */
    const third = share.wall / 3n; const older = C.planWall({ fresh: third, poolTick: tick - 3000, marketTick: tick - 3000, spacing: 100, rungs: 6 }); const old = C.planWall({ rest: older.ticks, fresh: third, poolTick: tick - 1200, marketTick: tick - 1200, spacing: 100, rungs: 6 });
    const plan = C.planWall({ rest: old.ticks, fresh: share.wall - 2n * third, poolTick: tick, marketTick: tick, spacing: 100, rungs: C.PRO_POLICY.wall.rungs }); if (plan.ok) book.wall = { nft: '', order: '', seq: 3, ticks: plan.ticks.map(t => ({ id: t.id, lamports: t.lamports.toString() })), top: plan.top, at: now - 420, costLamports: plan.total.toString(), returnedLamports: '0', leftLamports: '0' };
    Object.assign(book.stats.wall, { stood: 9 + seed % 20, fills: 4 + seed % 9, boughtRaw: String(BigInt(2_000_000 + seed % 7_000_000) * 1_000_000n), burnedRaw: String(BigInt(2_000_000 + seed % 7_000_000) * 1_000_000n), spentLamports: (share.wall * 2n).toString(), lastFillAt: now - 2400 }); }
  if (eng.includes('bedrock')) { const band = C.bandUnder(C.alignDown(tick, 100), 1000); book.bedrock = { nft: `Bed${String(m.pool || '').slice(0, 8)}demo`, position: '', seq: 1, bands: [band, { lower: band.lower - 1000, upper: band.lower }], at: now - 86_400 * 2 }; Object.assign(book.stats.bedrock, { lockedLamports: (share.bedrock * 4n).toString(), feesLamports: (share.bedrock / 9n).toString(), deposits: 11 + seed % 30 }); }
  if (eng.includes('farm')) { const open = now - 3600 * (2 + seed % 15); book.farm = { init: true, openTime: open, endTime: open + 86_400, lamports: share.farm.toString(), returned: false }; Object.assign(book.stats.farm, { fundedLamports: (share.farm * 5n).toString(), returnedLamports: (share.farm / 3n).toString(), days: 5 }); }
  for (const e of eng) book.budget[e] = String(4_000_000 + seed % 9_000_000);
  book.log = [['wall', 'wall-open', -Number(share.wall)], ['wall', 'wall-burn', -5000], ['bedrock', 'bed-add', -Number(share.bedrock)], ['farm', 'farm-fund', -Number(share.farm)]].filter(([e]) => eng.includes(e)).map(([engine, kind, lamports], i) => ({ at: now - 420 - i * 900, engine, kind, sig: '', lamports: String(lamports) }));
  const sum = C.bookSummary(book, mode, { now, solUsd }); const bands = (book.bedrock?.bands || []).map((b, i) => ({ lower: b.lower, upper: b.upper, priceLow: C.solPerCoin(b.lower), priceHigh: C.solPerCoin(b.upper), sol: ui(share.bedrock) * (i ? 1.4 : 2.6), coin: 0, locked: true }));
  return { mode, label: C.PRO_LABELS[mode], enabled: true, demo: true, program: 'dPro1D5wiqnGMH8vMDG23jh35btTHoWdyqXjqkqxe8n', policy: { tickSpacing: 100, feeBps: 50, rungs: C.PRO_POLICY.wall.rungs, split: C.PRO_POLICY.citadel }, ...sum, ...(sum.wall ? { wall: { ...sum.wall, levels: C.wallLevels(book.wall, { tick }) } } : {}), journal: null,
    log: book.log.map(x => ({ at: x.at, engine: x.engine, kind: x.kind, sig: '', sol: Number(x.lamports) / 1e9 })), live: { tick, price: C.solPerCoin(tick), spacing: 100, feeBps: 50, liquidity: '0', bands, farm: book.farm ? { initialized: true, opensAt: book.farm.openTime, endsAt: book.farm.endTime, daySol: ui(share.farm), running: true } : null, at: now } };
}
const findCoin = (rows, key) => rows.find(x => x.pool === key || x.mint === key) || null;
/** An error in words a visitor may read: never an address of this server's RPC (a provider's URL carries its key, and a failed fetch names it). Pure. */
export const publicError = e => String(e?.message || e).replace(/\b(?:https?|wss?):\/\/[^\s'"<>)]+/gi, '(an address of this server)').slice(0, 300);

/* A wallet's positions on a pool cost the RPC nine account reads and their decoding. The same wallet asking again within a few seconds gets the
   answer it just got (a page that polls, a page left open in three tabs, somebody with a loop); a transaction relayed for the pool empties it. */
const lpSeen = new Map(); const LP_TTL_MS = 8000;
const lpCached = async (key, fn) => { const hit = lpSeen.get(key); const t = Date.now(); if (hit && t - hit.at < LP_TTL_MS) return hit.v; const v = await fn(); if (lpSeen.size > 2000) lpSeen.clear(); lpSeen.set(key, { at: t, v }); return v; };
const lpForget = pool => { for (const k of lpSeen.keys()) if (k.startsWith(`${pool}:`)) lpSeen.delete(k); };
/** For the tests. */
export const _resetLpCache = () => lpSeen.clear();

/** Returns true when the request was one of this file's. `ctx`: { json, readJson, rate, demo, configured, readOnly, launches() }. */
export async function handlePro(req, res, p, url, ctx) {
  if (p !== '/pro' && !p.startsWith('/pro/')) return false; const { json, readJson, rate, demo } = ctx; const get = req.method === 'GET', post = req.method === 'POST';
  try {
    if (p === '/pro/status' && get) { json(res, 200, await proStatus({ demo }), { 'cache-control': 'public, max-age=30' }); return true; }
    const [, , key, a, b] = p.split('/'); if (!key || !/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(key)) { if (!demo || !key) { json(res, 404, { error: 'unknown route' }); return true; } }
    const l = findCoin(ctx.launches(), key); if (!l) { json(res, 404, { error: 'unknown coin' }); return true; }
    if (demo) { if (!a && get) { json(res, 200, { ...demoView(l), symbol: l.symbol, mint: l.mint, fallback: null, waitingUsd: 0, lp: { widths: [5, 10, 25], maxPositions: 8 } }, { 'cache-control': 'no-store' }); return true; } if (a === 'lp' && !b && get) { json(res, 200, { pool: '', tick: 0, price: 0, positions: [], free: 0, demo: true }); return true; } json(res, 400, { error: 'The demo shows the cards and signs nothing: liquidity and sales are built on a live server.' }); return true; }
    if (!ctx.configured) { json(res, 503, { error: 'Solana is not configured on this server' }); return true; }
    const md = await import('./modes.mjs'); const P = await import('./pro.mjs'); const ps = md.readModeState()[l.pool] || {}; const book = C.normalizeBook(ps.pro); const mode = C.isProMode(l.mode) ? l.mode : 'left';
    if (!a && get) { rate(req, 'read', 120); const dbc = await import('./dbc.mjs'); const solUsd = await dbc.jupiterUsdPrice(SOL_MINT).catch(() => Number(ps.proSolUsd || 0)); const v = await P.proView(l, book, mode, { solUsd });
      const dec = Number(l.quoteDecimals || 9); const quoteUsd = await dbc.jupiterUsdPrice(l.quoteMint).catch(() => 0); let referral = false; try { referral = Boolean(await (await import('./pro-lp.mjs')).referralAccount()); } catch {}
      json(res, 200, { ...v, symbol: l.symbol, mint: l.mint, left: mode === 'left', fallback: ps.proFallback?.why ? { at: Number(ps.proFallback.at || 0), why: String(ps.proFallback.why) } : null, waitingUsd: Number(ps.pendingRaw || 0) / 10 ** dec * quoteUsd, watching: !book.pool && Array.isArray(ps.proTicks) && ps.proTicks.length > 0, guard: { windowMin: C.PRO_POLICY.guard.windowS / 60, lastTick: Number.isFinite(Number(book.lastTick)) ? Number(book.lastTick) : null, samples: Array.isArray(ps.proTicks) ? ps.proTicks.length : 0 }, lastError: ps.lastError || '', lastErrorAt: Number(ps.lastErrorAt || 0), lp: { widths: [5, 10, 25], maxPositions: 8 }, referral }, { 'cache-control': 'no-store' }); return true; }
    if (!book.pool) { json(res, 409, { error: `${l.symbol} has no DLMM Pro pool yet: the keeper creates it on the coin's first round` }); return true; }
    const LPM = await import('./pro-lp.mjs'); const base = { pool: book.pool, coinMint: l.mint };
    if (a === 'lp' && !b && get) { rate(req, 'read', 60); if (ctx.readOnly) { json(res, 200, { pool: book.pool, positions: [], free: 0, readOnly: true }); return true; } const wallet = String(url.searchParams.get('wallet') || ''); if (!/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(wallet)) throw fail('invalid wallet'); const r = await lpCached(`${book.pool}:${wallet}`, () => LPM.lpPositions({ ...base, owner: wallet })); json(res, 200, { ...r, positions: r.positions.map(x => ({ position: x.position, lower: x.lower, upper: x.upper, priceLow: x.priceLow, priceHigh: x.priceHigh, inRange: x.inRange, empty: x.empty, sol: ui(x.lamports), coin: coinUi(x.coinRaw), feeSol: ui(x.feeLamports), feeCoin: coinUi(x.feeCoinRaw), rewardSol: ui(x.rewardLamports) })) }, { 'cache-control': 'no-store' }); return true; }
    if (!post) { json(res, 405, { error: 'method not allowed' }); return true; }
    if (ctx.readOnly) { json(res, 503, { error: 'This server is read-only.' }); return true; }
    const body = await readJson(req);
    if (a === 'submit' && !b) { rate(req, 'swap', 30); if (!body.signedTransaction) throw fail('signedTransaction required'); const dbc = await import('./dbc.mjs'); const sent = await dbc.submitSigned(String(body.signedTransaction)); lpForget(book.pool); json(res, 200, sent); return true; }
    /* the coin's price on its own market, read from the chain now: what a new position's price is checked against (null when it cannot be read, and then no position is built) */
    const marketTick = async () => { try { return (await (await import('./pro-route.mjs')).marketPrice(l, { fresh: true })).tick; } catch { return null; } };
    if (a === 'lp' && b === 'quote') { rate(req, 'read', 60); const q = await LPM.lpQuote({ ...base, owner: body.wallet, lamports: toLamports(body.sol), widthPct: body.widthPct, marketTick: await marketTick() }); json(res, 200, { lower: q.lower, upper: q.upper, widthPct: q.widthPct, price: q.price, market: { ok: q.market.ok, known: q.market.known, price: q.market.price, offPct: q.market.offPct }, priceLow: q.priceLow, priceHigh: q.priceHigh, sol: ui(q.lamports), coin: coinUi(q.coinRaw), have: { sol: ui(q.have.lamports), coin: coinUi(q.have.coinRaw) }, short: { sol: ui(q.short.lamports), coin: coinUi(q.short.coinRaw) }, rentSol: ui(q.rentLamports) }); return true; }
    if (a === 'lp' && b === 'open') { rate(req, 'swap', 20); if (!P.PRO.enabled) throw fail(`New positions are closed: ${P.PRO.why()}`, 503); const r = await LPM.lpPrepareOpen({ ...base, owner: body.wallet, lamports: toLamports(body.sol), widthPct: body.widthPct, marketTick: await marketTick() }); json(res, 200, { transactions: r.transactions, position: r.position, range: r.range, sol: ui(r.lamports), coin: coinUi(r.coinRaw) }); return true; }
    if (a === 'lp' && (b === 'claim' || b === 'close')) { rate(req, 'swap', 30); const r = await (b === 'claim' ? LPM.lpPrepareClaim : LPM.lpPrepareClose)({ ...base, owner: body.wallet, position: body.position }); json(res, 200, { transactions: r.transactions, sol: ui(r.lamports), coin: coinUi(r.coinRaw) }); return true; }
    if (a === 'sell' && !b) { rate(req, 'swap', 60); const coinRaw = toCoinRaw(body.amount);
      if (body.action === 'quote') { const q = await LPM.sellQuote({ pool: book.pool, owner: body.wallet, coinRaw }); json(res, 200, { amount: coinUi(q.coinRaw), sold: coinUi(q.soldRaw), left: coinUi(q.leftRaw), sol: ui(q.lamports), price: q.price, full: q.full }); return true; }
      if (body.action === 'prepare') { const r = await LPM.sellPrepare({ ...base, owner: body.wallet, coinRaw, slippageBps: body.slippageBps }); json(res, 200, { transactions: r.transactions, sold: coinUi(r.soldRaw), left: coinUi(r.leftRaw), sol: ui(r.lamports), minSol: ui(r.minLamports) }); return true; }
      throw fail('action must be quote|prepare'); }
    json(res, 404, { error: 'unknown route' }); return true;
  } catch (e) { const code = Number(e?.statusCode) || (e?.code === 'SIMULATION' ? 400 : 500); json(res, code >= 400 && code < 600 ? code : 500, { error: publicError(e) }); return true; }
}
