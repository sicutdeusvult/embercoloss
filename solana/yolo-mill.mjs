// 🎰 ui.271 · The YOLO lane: the module's share trades SOL, BTC or ETH at 500x–1,000x against Jupiter's House (jup.ag/yolo), on Solana, from the
// coin's own wallet (derived from the platform key: `npm run yolo -- keys <coin> --reveal` prints it), with JupUSD as collateral and payout.
// Every hour a round opens from the coin's bank by its stance (coin flip, momentum, or a hedge of both sides); a bust ends it and the next visit
// replaces it; a take-profit and a stop-loss watch (every 20 s) close it early, because the venue has neither. A win's profit (paid by the House in
// JupUSD, or queued when the House is short) goes to the holders in JupUSD, or compounds into the bank; a loss stays with the House. Every outside
// call sits behind `io`, so the suite and `npm run yolo -- smoke` run the lane against a deterministic fake venue (same math as the real one), and
// `npm run yolo -- rehearse` runs the same steps for real with a few dollars before YOLO_ENABLED is honoured.
// ui.272: a round's result is booked from the money, not from a history row: the lane knows what the wallet should hold after its own moves (funding,
// collateral out, sweeps), so when a position is gone from /users/{wallet} the wallet's growth since the last visit is the House's payout (collateral back
// plus profit, or nothing for a bust) and the venue's `queued` says what was queued instead of paid. A trade row from the feed, when the venue gives one
// for the wallet, is used first because it is exact.
import fs from 'node:fs';
import path from 'node:path';
import { readModeState, writeModeState } from './modes.mjs';
import { emit } from './events.mjs';
import * as V from './yolo-venue.mjs';

const env = k => String(process.env[k] || '').trim(); const on = v => /^(1|true|yes|on)$/i.test(v);
export const USDC_MINT = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v'; export const SOL_MINT = 'So11111111111111111111111111111111111111112'; export const JUPUSD_MINT = V.JUPUSD_MINT;
export const LANE = {
  enabled: on(env('YOLO_ENABLED')),
  intervalMin: Math.max(5, Number(env('YOLO_INTERVAL_MIN') || 60)),
  replay: !/^(0|false|no|off)$/i.test(env('YOLO_REPLAY') || '1'), replayMin: Math.max(1, Number(env('YOLO_REPLAY_MIN') || 5)),
  watchSec: Math.max(10, Number(env('YOLO_WATCH_SEC') || 20)),
  takeProfitPct: /^\d+$/.test(env('YOLO_TAKE_PROFIT_PCT')) ? Number(env('YOLO_TAKE_PROFIT_PCT')) : 100, takeProfits: [0, 50, 100, 200, 400], /* % of collateral, raw (before the House's adjustment); 0 = hold */
  stopPct: /^\d+$/.test(env('YOLO_STOP_PCT')) ? Number(env('YOLO_STOP_PCT')) : 0, stops: [0, 50], /* close at -50% of collateral before the bust takes it all; 0 = ride to the bust */
  fundMinUsd: Number(env('YOLO_FUND_MIN_USD') || 5),                      /* the pot waits below this before it moves to the coin's wallet */
  payMinUsd: Number(env('YOLO_PAY_MIN_USD') || 5),                        /* profit for the holders waits below this */
  gasFloorSol: Number(env('YOLO_GAS_FLOOR_SOL') || 0.01), gasTopUpSol: Number(env('YOLO_GAS_TOPUP_SOL') || 0.02), /* the coin's wallet needs SOL for fees and the claim account's rent */
  rehearsalMaxAgeDays: Number(env('YOLO_REHEARSAL_MAX_AGE_DAYS') || 7),
  openWaitTries: 10, finalizeTicks: 3,
  markets: ['SOL', 'BTC', 'ETH'], stances: ['coinflip', 'momentum', 'hedge'], leverages: V.YOLO.leverages, deploys: [2500, 5000, 10_000], wins: ['payout', 'compound'],
  minCollateralUsd: V.YOLO.minCollateralUsd,
  pairs: { [SOL_MINT]: 'SOL', [USDC_MINT]: 'USDC', [JUPUSD_MINT]: 'JupUSD' },
};
export const isYoloPair = quoteMint => Object.prototype.hasOwnProperty.call(LANE.pairs, String(quoteMint || ''));
/** Why a pair cannot run YOLO ('' when it can). Pure. */
export const yoloPairRule = quoteMint => (isYoloPair(quoteMint) ? '' : 'YOLO runs on a SOL, USDC or JupUSD pair only: the fees become JupUSD on Jupiter before they trade, and those are the pairs with a route that never fails');
/** The dials, normalised to the ladder; wrong values fall to the default. Pure. */
export function normalizeYolo(input = {}) {
  const errors = [];
  const market = V.marketOf(input.yoloMarket) || 'SOL';
  const stance = LANE.stances.includes(String(input.yoloStance || '')) ? String(input.yoloStance) : 'coinflip';
  const lev = LANE.leverages.includes(Number(input.yoloLev)) ? Number(input.yoloLev) : 1000;
  const deploy = LANE.deploys.includes(Number(input.yoloDeploy)) ? Number(input.yoloDeploy) : 5000;
  const wins = LANE.wins.includes(String(input.yoloWins || '')) ? String(input.yoloWins) : 'payout';
  const tp = input.yoloTakeProfit !== undefined && LANE.takeProfits.includes(Number(input.yoloTakeProfit)) ? Number(input.yoloTakeProfit) : LANE.takeProfitPct;
  const stop = input.yoloStop !== undefined && LANE.stops.includes(Number(input.yoloStop)) ? Number(input.yoloStop) : LANE.stopPct;
  if (input.quoteMint !== undefined) { const why = yoloPairRule(input.quoteMint); if (why) errors.push(why); }
  return { yoloMarket: market, yoloStance: stance, yoloLev: lev, yoloDeploy: deploy, yoloWins: wins, yoloTakeProfit: tp, yoloStop: stop, errors };
}
/** The take-profit and the stop a coin runs with: the operator's override in its state, else the launch dial, else the default. Pure. */
export const takeProfitFor = (l, s) => { const o = s?.takeProfitPct; if (o !== undefined && o !== null && o !== '') return Number(o); const d = l?.yoloTakeProfit; return d !== undefined && d !== null ? Number(d) : LANE.takeProfitPct; };
export const stopFor = (l, s) => { const o = s?.stopPct; if (o !== undefined && o !== null && o !== '') return Number(o); const d = l?.yoloStop; return d !== undefined && d !== null ? Number(d) : LANE.stopPct; };

/* ───────────────────────────── the rehearsal record (the readiness switch) ───────────────────────────── */
const rehearsalFile = () => path.resolve(env('YOLO_REHEARSAL_FILE') || path.join(path.dirname(path.resolve(env('SOLANA_LAUNCHES_FILE') || '.data/solana-launches.json')), 'yolo-rehearsal.json'));
export function rehearsalStatus(now = Math.floor(Date.now() / 1000)) {
  let r = null; try { r = JSON.parse(fs.readFileSync(rehearsalFile(), 'utf8')); } catch {}
  if (!r?.at) return { at: 0, ok: false, fresh: false, ageDays: null, steps: [] };
  const ageDays = (now - Number(r.at)) / 86400; return { at: Number(r.at), ok: Boolean(r.ok), fresh: Boolean(r.ok) && ageDays <= LANE.rehearsalMaxAgeDays, ageDays: Math.round(ageDays * 10) / 10, steps: r.steps || [], note: r.note || '' };
}
export function recordRehearsal({ ok, steps = [], note = '' }, now = Math.floor(Date.now() / 1000)) { fs.mkdirSync(path.dirname(rehearsalFile()), { recursive: true }); fs.writeFileSync(rehearsalFile(), JSON.stringify({ at: now, ok, steps, note }, null, 2) + '\n'); return rehearsalStatus(now); }
/** The module opens for launches only when YOLO_ENABLED is on AND a live rehearsal passed in the last 7 days. */
export function yoloReady(now) { const r = rehearsalStatus(now); return { ready: LANE.enabled && r.fresh, enabled: LANE.enabled, rehearsal: r }; }

/* ───────────────────────────── state ───────────────────────────── */
const key = pool => `${pool}#yolo`;
const EMPTY = { potRaw: '0', account: '', bankUsd: 0, sol: 0, open: [], queued: [], venueQueuedUsd: 0, sweptUnpaidUsd: 0, lastSide: 'short', preferSide: '', rounds: 0, wins: 0, losses: 0, busts: 0, winUsd: 0, lossUsd: 0, fundedUsd: 0, dividendsUsd: 0, paidUsd: 0, queuedUsd: 0, lastMark: {}, house: null, lastRunAt: 0, lastOpenTryAt: 0, lastAction: '', lastError: '', lastErrorAt: 0, history: [] };
export function yoloStateOf(pool, state = readModeState()) { const x = state[key(pool)] || {}; return { ...EMPTY, ...x, open: (x.open || []).map(p => ({ ...p })), queued: (x.queued || []).map(q => ({ ...q })), history: [...(x.history || [])], lastMark: { ...(x.lastMark || {}) }, house: x.house ? { ...x.house } : null }; }
/** The public block of a YOLO coin (the coin page, /markets). Pure over the state. */
export function yoloView(l, state = readModeState(), now = Math.floor(Date.now() / 1000)) {
  if (l?.mode !== 'yolo') return null; const s = yoloStateOf(l.pool, state); const intervalS = LANE.intervalMin * 60; const slot = Math.floor(now / intervalS);
  const open = s.open.map(p => ({ ...p, bust: p.bust || (p.entry && p.leverage ? V.bustPrice(p.entry, p.leverage, p.isLong) : 0), moveToBustPct: p.leverage ? 100 / p.leverage : 0 }));
  return { market: String(l.yoloMarket || 'SOL'), stance: String(l.yoloStance || 'coinflip'), leverage: Number(l.yoloLev || 1000), deployBps: Number(l.yoloDeploy || 5000), winsMode: String(l.yoloWins || 'payout'), takeProfitPct: takeProfitFor(l, s), stopPct: stopFor(l, s),
    account: s.account, explorerUrl: s.account ? `${V.YOLO.explorer}/account/${s.account}` : '', appUrl: `${V.YOLO.app}/?market=${String(l.yoloMarket || 'SOL')}`, leaderboardUrl: V.YOLO.leaderboard, pyth: V.YOLO.markets[String(l.yoloMarket || 'SOL')]?.pyth || '',
    potUsd: Number(s.potRaw) / 1e6, bankUsd: s.bankUsd, sol: s.sol, fundedUsd: s.fundedUsd, dividendsUsd: s.dividendsUsd, paidUsd: s.paidUsd, queuedUsd: s.queuedUsd, queued: s.queued,
    open, rounds: s.rounds, wins: s.wins, losses: s.losses, busts: s.busts, winUsd: s.winUsd, lossUsd: s.lossUsd, lastMark: s.lastMark, house: s.house,
    intervalMin: LANE.intervalMin, nextRunAt: !s.lastRunAt || Math.floor(s.lastRunAt / intervalS) === slot ? (slot + 1) * intervalS : now, lastRunAt: s.lastRunAt, lastAction: s.lastAction, lastError: s.lastError, history: s.history.slice(-14) };
}
/** routeShare credits the pot here (JupUSD in the platform wallet, 6 decimals). */
export function creditPot(pool, raw) { if (raw <= 0n) return; const st = readModeState(); const s = yoloStateOf(pool, st); s.potRaw = (BigInt(s.potRaw) + BigInt(raw)).toString(); st[key(pool)] = s; writeModeState(st); }

/* ───────────────────────────── the round ───────────────────────────── */
/** Which way a round opens. Pure. */
export function sideFor(stance, lastSide, trend = 0) { if (stance === 'hedge') return 'both'; if (stance === 'momentum' && trend) return trend > 0 ? 'long' : 'short'; return lastSide === 'long' ? 'short' : 'long'; }
const clip = (s, n = 160) => String(s?.message || s).slice(0, n);
const r2 = v => Math.round(Number(v) * 100) / 100;
/** The venue's answer to a Close of a position it no longer has (400 position_closed on the build, or the lookup finding none). Pure. */
export const alreadyClosed = e => e?.code === 'position_not_found' || String(e?.body?.error || '') === 'position_closed' || /\bposition_closed\b|\bposition_not_found\b|is not open on the venue/i.test(String(e?.message || e || ''));
/** One tick for one coin. Never throws into the keeper: the result carries the error. */
export async function yoloTick(l, { dry = false, log = () => {}, kick = false, io, now = Math.floor(Date.now() / 1000) } = {}) {
  if (l?.mode !== 'yolo') return { action: 'not-a-yolo-coin' }; if (!io) throw new Error('yoloTick needs io');
  const intervalS = LANE.intervalMin * 60; const st0 = readModeState(); const s = yoloStateOf(l.pool, st0);
  const sameSlot = Boolean(s.lastRunAt) && Math.floor(s.lastRunAt / intervalS) === Math.floor(now / intervalS); let early = null;
  if (!kick && sameSlot) {
    if (!LANE.replay || dry) return { action: 'waiting-interval', nextRunAt: (Math.floor(now / intervalS) + 1) * intervalS };
    let peek = null; try { peek = await io.account(s.account || (await io.addresses(l.pool)).account); } catch { return { action: 'waiting-interval', nextRunAt: (Math.floor(now / intervalS) + 1) * intervalS }; }
    const gone = s.open.length > 0 && !s.open.some(p => (peek.positions || []).some(q => String(q.id) === String(p.id)));
    const idle = s.open.length === 0 && peek.balanceUsd - s.dividendsUsd >= LANE.minCollateralUsd && now - (s.lastOpenTryAt || s.lastRunAt) >= LANE.replayMin * 60;
    const potReady = s.open.length === 0 && Number(s.potRaw) / 1e6 >= LANE.fundMinUsd && now - (s.lastOpenTryAt || s.lastRunAt) >= LANE.replayMin * 60;
    if (!gone && !idle && !potReady) return { action: 'waiting-interval', nextRunAt: (Math.floor(now / intervalS) + 1) * intervalS };
    early = { peek, peekAcct: peek, why: gone ? 'all positions gone' : idle ? 'idle with a bank' : 'the pot is ready' };
  }
  const save = () => { if (dry) return; const st = readModeState(); st[key(l.pool)] = s; writeModeState(st); };
  const note = (action, extra = {}) => { s.history = [...s.history.slice(-29), { at: now, action, ...extra }]; s.lastAction = action; };
  const fail = (where, e) => { s.lastError = `${where}: ${clip(e)}`; s.lastErrorAt = now; log(`  🎰 ${l.symbol}: ${s.lastError}`); };
  const ev = (action, usd, extra = {}) => emit({ kind: 'yolo', pool: l.pool, mint: l.mint, symbol: l.symbol, usd, extra: { action, ...extra } });
  const cfg = { market: V.marketOf(l.yoloMarket) || 'SOL', stance: String(l.yoloStance || 'coinflip'), lev: Number(l.yoloLev || 1000), deploy: Number(l.yoloDeploy || 5000), wins: String(l.yoloWins || 'payout') };
  const did = []; s.lastError = ''; let acct = null;
  const expectedBank = r2(s.bankUsd); const expectedQueued = r2(s.venueQueuedUsd || 0); /* what the wallet should hold after our own moves; the difference is the House's doing */
  const sync = async a => { acct = early?.peek && early.peek !== 'used' ? (early.peek = 'used', early.peekAcct) : await io.account(a.account); s.bankUsd = r2(acct.balanceUsd); s.sol = Number(acct.sol || 0); return acct; };
  try {
    const a = await io.addresses(l.pool); s.account = a.account;
    await sync(a);
    const qNow = acct.queuedUsd === undefined || acct.queuedUsd === null ? null : r2(acct.queuedUsd); const grew = r2(acct.balanceUsd - expectedBank); const qDelta = qNow === null ? 0 : r2(qNow - expectedQueued);
    const paidFromQueue = Math.min(Math.max(0, grew), Math.max(0, -qDelta)); let paidBack = r2(Math.max(0, grew) - paidFromQueue); let newlyQueued = Math.max(0, qDelta);
    if (grew < -0.01) log(`  🎰 ${l.symbol}: the wallet holds $${r2(-grew)} less than expected (${acct.balanceUsd} vs ${expectedBank})`);
    /* the marks first: the trend for a momentum coin, the mark the page shows, and the estimate that splits a payout between two positions closed in the same window */
    let trend = 0; let markNow = 0; try { const marks = await io.marks([cfg.market]); const px = marks?.[cfg.market]; if (px > 0) { markNow = px; const prev = s.lastMark[cfg.market]; if (prev?.price > 0 && now - prev.at >= 600) trend = px > prev.price ? 1 : px < prev.price ? -1 : 0; if (!prev || now - prev.at >= 600) s.lastMark[cfg.market] = { price: px, at: now }; } } catch (e) { log(`  🎰 ${l.symbol}: marks: ${clip(e)}`); }
    /* 1. book what the venue closed since the last visit: a position no longer open is a win (profit paid or queued), a loss, or a bust. The money says which:
          the wallet's growth since our last move is the House's payout; an exact trade row (when the venue lists one for the wallet) is used first */
    if (s.open.length) {
      const live = new Set((acct.positions || []).map(q => String(q.id))); const gone = s.open.filter(p => !live.has(String(p.id)));
      for (const p of s.open) { const q = (acct.positions || []).find(x => String(x.id) === String(p.id)); if (q) { if (!p.entry && q.entry) { p.entry = q.entry; p.bust = q.bust || V.bustPrice(q.entry, p.leverage, p.isLong); } if (q.sizeUsd && !p.sizeUsd) p.sizeUsd = q.sizeUsd; if (q.address && !p.address) p.address = q.address; if (q.marketAccount) V.learnMarketAccount(p.market, q.marketAccount); delete p.pendingSince; } }
      if (gone.length) {
        let trades = []; try { trades = await io.history(a.account, Math.min(...gone.map(p => p.at || now)) - 60); } catch (e) { fail('history', e); }
        const rows = new Map(gone.map(p => [p, trades.find(x => String(x.id) === String(p.id)) || null])); const exact = gone.every(p => rows.get(p));
        /* a position the venue never showed and whose collateral is back in full: the open never landed */
        const never = gone.filter(p => p.pendingSince && !p.entry); if (!exact && never.length && Math.abs(paidBack - never.reduce((x, p) => x + p.collateralUsd, 0)) < 0.01 && !newlyQueued) { for (const p of never) { s.open = s.open.filter(x => x !== p); note('open-failed', { side: p.isLong ? 'long' : 'short', collateralUsd: p.collateralUsd }); log(`  🎰 ${l.symbol}: the ${p.isLong ? 'long' : 'short'} never landed; its $${p.collateralUsd} is back`); } paidBack = 0; }
        const left = gone.filter(p => s.open.includes(p));
        /* the split of one payout between the positions that closed in the same window: by what each would pay at the mark now (a busted one pays nothing) */
        const est = new Map(left.map(p => [p, markNow > 0 && p.entry > 0 ? V.estimateClose(p, markNow) : { payoutUsd: p.collateralUsd, busted: false }]));
        const weight = p => (est.get(p)?.busted ? 0 : Math.max(0, est.get(p)?.payoutUsd || 0)); const totalW = left.reduce((x, p) => x + weight(p), 0);
        for (const p of left) {
          const t = rows.get(p); const side = p.isLong ? 'long' : 'short'; let payout, queued, pnl, liquidated;
          if (exact && t) { liquidated = t.liquidated; pnl = r2(t.pnlUsd); queued = t.queuedUsd !== undefined ? r2(t.queuedUsd) : Boolean(t.queued) ? Math.max(0, pnl) : 0; payout = liquidated ? 0 : r2(p.collateralUsd + pnl - queued); }
          else {
            const share = left.length === 1 ? 1 : totalW > 0 ? weight(p) / totalW : 1 / left.length; payout = r2(paidBack * share); queued = r2(newlyQueued * share);
            if (payout + queued < 0.000001 && !(p.closing && !p.closedElsewhere) && !(est.get(p)?.busted) && (p.missing || 0) + 1 < LANE.finalizeTicks) { p.missing = (p.missing || 0) + 1; continue; /* gone, nothing paid, the mark says alive: still finalizing (about 15 s); the next visit books it */ }
            pnl = r2(payout + queued - p.collateralUsd); liquidated = payout + queued < 0.000001;
          }
          s.open = s.open.filter(x => x !== p); s.rounds += 1; const ours = Boolean(p.closing) && !p.closedElsewhere; /* our own take-profit or stop-loss, or the venue's doing */
          if (liquidated || pnl <= -p.collateralUsd + 1e-9) { s.busts += 1; s.lossUsd = r2(s.lossUsd + p.collateralUsd); note('busted', { side, collateralUsd: p.collateralUsd, pnlUsd: -p.collateralUsd, market: p.market, leverage: p.leverage, ...(exact ? {} : { byBalance: true }) }); ev('bust', p.collateralUsd, { side, market: p.market, leverage: p.leverage, collateralUsd: p.collateralUsd }); log(`  🎰 ${l.symbol}: busted ${side} $${p.collateralUsd} at ${p.leverage}x`); }
          else if (pnl > 0) { s.wins += 1; s.winUsd = r2(s.winUsd + pnl); const isQueued = queued > 0.000001; if (isQueued) { s.queued = [...s.queued, { id: p.id, usd: r2(queued), at: now, closedAt: t?.closedAt || now, number: t?.queueNumber || 0 }]; s.queuedUsd = r2(s.queuedUsd + queued); } if (cfg.wins === 'payout') s.dividendsUsd = r2(s.dividendsUsd + (pnl - queued)); note(ours ? 'take-profit' : 'win', { side, collateralUsd: p.collateralUsd, pnlUsd: pnl, pct: p.closingPct, queued: isQueued, queuedUsd: r2(queued), market: p.market, leverage: p.leverage }); ev('win', pnl, { side, market: p.market, leverage: p.leverage, queued: isQueued, collateralUsd: p.collateralUsd, pct: p.closingPct }); log(`  🎰 ${l.symbol}: ${side} closed +$${pnl}${isQueued ? ` ($${r2(queued)} queued at the House)` : ''}`); }
          else { s.losses += 1; s.lossUsd = r2(s.lossUsd - pnl); note(ours ? 'stop-loss' : 'loss', { side, collateralUsd: p.collateralUsd, pnlUsd: pnl, market: p.market, leverage: p.leverage }); ev('loss', -pnl, { side, market: p.market, leverage: p.leverage, collateralUsd: p.collateralUsd }); log(`  🎰 ${l.symbol}: ${side} closed ${pnl}`); }
        }
      }
    } else if (paidBack > 0.01) { note('credit', { usd: paidBack }); log(`  🎰 ${l.symbol}: the wallet grew by $${paidBack} with nothing open: it stays in the bank`); }
    /* a position the venue lists for the wallet that the lane does not know (an open whose answer was lost): adopted, so the watch and the next visit treat it as a round */
    for (const q of acct.positions || []) { if (s.open.some(p => String(p.id) === String(q.id))) continue; s.open.push({ id: String(q.id), address: q.address || '', sig: '', isLong: q.isLong, collateralUsd: q.collateralUsd, sizeUsd: q.sizeUsd, leverage: q.leverage, market: q.market, at: q.openedAt || now, entry: q.entry || 0, bust: q.bust || 0, adopted: true }); note('adopted', { side: q.isLong ? 'long' : 'short', collateralUsd: q.collateralUsd, market: q.market, leverage: q.leverage }); log(`  🎰 ${l.symbol}: adopted a ${q.isLong ? 'long' : 'short'} $${q.collateralUsd} at ${q.leverage}x the venue lists for the wallet`); }
    /* 2. queued profit the House has since paid (the venue's queued number fell and the wallet grew by it, or a row says so) joins the dividends, oldest first */
    if (s.queued.length && paidFromQueue > 0.000001) { let left = paidFromQueue; for (const q of [...s.queued]) { if (left <= 0.000001) break; const take = r2(Math.min(q.usd, left)); left = r2(left - take); q.usd = r2(q.usd - take); if (q.usd < 0.000001) s.queued = s.queued.filter(x => x !== q); s.queuedUsd = r2(Math.max(0, s.queuedUsd - take)); if (cfg.wins === 'payout') s.dividendsUsd = r2(s.dividendsUsd + take); note('queue-paid', { pnlUsd: take }); did.push(`the House paid $${take} from the queue`); } }
    else if (s.queued.length && qNow === null) { let trades = null; try { trades = await io.history(a.account, Math.max(0, Math.min(...s.queued.map(q => q.closedAt || 0)) - 60)); } catch {} if (trades) { for (const q of [...s.queued]) { const t = trades.find(x => String(x.id) === String(q.id)); if (t && !t.queued) { s.queued = s.queued.filter(x => x !== q); s.queuedUsd = r2(Math.max(0, s.queuedUsd - q.usd)); if (cfg.wins === 'payout') s.dividendsUsd = r2(s.dividendsUsd + q.usd); note('queue-paid', { pnlUsd: q.usd }); did.push(`the House paid $${q.usd} from the queue`); } } } }
    if (qNow !== null) { s.venueQueuedUsd = qNow; if (qNow < s.queuedUsd - 0.01 && !s.queued.length) s.queuedUsd = qNow; }
    /* 3. profit for the holders: swept from the coin's wallet to the platform wallet and paid in JupUSD, from $5. The sweep is booked the moment it lands
          (the bank and the expected balance drop by it); a payout that then fails is retried from the platform wallet on the next visit, never swept twice */
    if (cfg.wins === 'payout' && !dry) {
      const payOut = async (usd, sig) => { const r = await io.payHolders(l, BigInt(Math.round(usd * 1e6)), { now }); const paid = Number(r.paidRaw) / 1e6; s.sweptUnpaidUsd = 0; s.paidUsd = r2(s.paidUsd + paid); did.push(`paid holders $${r2(paid)} (${r.recipients} wallets)`); note('dividends', { usd: r2(paid), recipients: r.recipients }); ev('dividends', paid, { recipients: r.recipients, sig: sig || '' }); };
      if (s.sweptUnpaidUsd > 0) { try { await payOut(s.sweptUnpaidUsd, ''); } catch (e) { fail('dividends', e); } }
      else if (s.dividendsUsd >= LANE.payMinUsd) {
        const usd = Math.min(s.dividendsUsd, s.bankUsd); if (usd >= LANE.payMinUsd) {
          let sw = null; try { sw = await io.sweep(l.pool, usd); s.dividendsUsd = r2(Math.max(0, s.dividendsUsd - usd)); s.bankUsd = r2(s.bankUsd - usd); s.sweptUnpaidUsd = usd; save(); } catch (e) { fail('sweep', e); }
          if (s.sweptUnpaidUsd > 0) { try { await payOut(usd, sw?.sig); } catch (e) { fail('dividends', e); } }
        }
      }
    }
    /* 4. the pot moves to the coin's wallet, and the wallet gets SOL for fees and claim rent */
    const potUsd = Number(s.potRaw) / 1e6;
    if (potUsd >= LANE.fundMinUsd && !dry) { try { const f = await io.fund(l.pool, potUsd); s.potRaw = '0'; s.fundedUsd = r2(s.fundedUsd + potUsd); s.bankUsd = r2(s.bankUsd + potUsd); did.push(`funded $${r2(potUsd)}`); note('funded', { usd: r2(potUsd), sig: f?.sig || '' }); ev('fund', potUsd, {}); } catch (e) { fail('fund', e); } }
    if (s.sol < LANE.gasFloorSol && (s.bankUsd >= LANE.minCollateralUsd || s.open.length) && !dry) { try { const g = await io.fundGas(l.pool); s.sol = Number(g?.sol ?? s.sol + LANE.gasTopUpSol); did.push(`gas ${LANE.gasTopUpSol} SOL`); } catch (e) { fail('gas', e); } }
    /* 5. the House: bankroll, queued payouts, paused, and the room each side has on the market */
    try { const h = await io.house(); s.house = { bankrollUsd: h.bankrollUsd, queuedUsd: h.queuedUsd, paused: Boolean(h.paused), minCollateralUsd: h.minCollateralUsd || LANE.minCollateralUsd, room: { long: V.sideRoomUsd(h, cfg.market, true), short: V.sideRoomUsd(h, cfg.market, false) } }; } catch {}
    /* 6. a round: when nothing is open and the bank (net of the holders' profit) can stake one */
    const bank = r2(s.bankUsd - (cfg.wins === 'payout' ? s.dividendsUsd : 0));
    if (!s.open.length && bank >= LANE.minCollateralUsd && !dry && !s.house?.paused) {
      s.lastOpenTryAt = now; const side = sideFor(cfg.stance, s.lastSide, trend); const refused = [];
      const openOne = async (isLong, collateralUsd) => { try { const room = s.house?.room?.[isLong ? 'long' : 'short']; if (Number.isFinite(room) && collateralUsd * cfg.lev > room) throw new Error(`Position exceeds the available market capacity (${isLong ? 'long' : 'short'} room $${r2(room)})`);
          const r = await io.open(l.pool, { market: cfg.market, isLong, collateralUsd, leverage: cfg.lev }); let q = null; for (let i = 0; i < LANE.openWaitTries && !q; i++) { if (io.waitMs) await new Promise(res => setTimeout(res, io.waitMs)); const a2 = await io.account(a.account).catch(() => null); q = (a2?.positions || []).find(x => (r?.id && String(x.id) === String(r.id)) || (!r?.id && x.market === cfg.market && x.isLong === isLong && !s.open.some(o => String(o.id) === String(x.id)))) || null; }
          if (!q) { note('open-pending', { side: isLong ? 'long' : 'short', collateralUsd, sig: r?.sig || '' }); log(`  🎰 ${l.symbol}: ${isLong ? 'long' : 'short'} sent (${r?.sig || 'no signature'}) but no position yet: the next visit books it`); s.open.push({ id: r?.id || '', sig: r?.sig || '', isLong, collateralUsd, leverage: cfg.lev, market: cfg.market, at: now, entry: 0, bust: 0, pendingSince: now }); return collateralUsd; }
          if (q.marketAccount) V.learnMarketAccount(cfg.market, q.marketAccount);
          s.open.push({ id: String(q.id), address: q.address || '', sig: r?.sig || '', isLong, collateralUsd: q.collateralUsd || collateralUsd, sizeUsd: q.sizeUsd || collateralUsd * cfg.lev, leverage: q.leverage || cfg.lev, market: cfg.market, at: now, entry: q.entry || 0, bust: q.bust || (q.entry ? V.bustPrice(q.entry, cfg.lev, isLong) : 0) }); return collateralUsd; }
        catch (e) { const side = isLong ? 'long' : 'short'; if (/capacity|exceeds|open interest|\boi\b/i.test(clip(e))) { refused.push(side); note('side-full', { side }); log(`  🎰 ${l.symbol}: the venue's ${side} capacity is full`); } else fail(`open ${side}`, e); return 0; } };
      if (side === 'both') { const half = V.roundCollateral(bank / 2, 10_000, cfg.lev); if (half === null) note('bank-too-small', { bankUsd: bank, needUsd: 2 * LANE.minCollateralUsd }); else { const order = s.preferSide === 'short' ? [false, true] : [true, false]; for (const isLong of order) await openOne(isLong, half); if (s.open.length) { const m = s.open.reduce((x, p) => x + p.collateralUsd, 0); s.bankUsd = r2(s.bankUsd - m); s.preferSide = refused[0] || ''; did.push(s.open.length === 2 ? `hedged $${half} × 2 at ${cfg.lev}x` : `${s.open[0].isLong ? 'long' : 'short'} $${half} at ${cfg.lev}x (the other half was refused)`); note('open', { side: s.open.length === 2 ? 'both' : s.open[0].isLong ? 'long' : 'short', collateralUsd: m, market: cfg.market, leverage: cfg.lev, entry: s.open[0].entry }); ev('open', m, { side: s.open.length === 2 ? 'both' : s.open[0].isLong ? 'long' : 'short', market: cfg.market, leverage: cfg.lev, collateralUsd: m }); } } }
      else { const c = V.roundCollateral(bank, cfg.deploy, cfg.lev); if (c === null) note('bank-too-small', { bankUsd: bank, needUsd: LANE.minCollateralUsd }); else { let used = await openOne(side === 'long', c); let opened = side; if (!used && refused.length) { opened = side === 'long' ? 'short' : 'long'; used = await openOne(opened === 'long', c); } if (used) { s.lastSide = opened; s.bankUsd = r2(s.bankUsd - used); const p = s.open[s.open.length - 1]; did.push(`${opened} $${used} at ${cfg.lev}x${p?.entry ? ` from ${p.entry}` : ''}`); note('open', { side: opened, collateralUsd: used, market: cfg.market, leverage: cfg.lev, entry: p?.entry || 0, bust: p?.bust || 0 }); ev('open', used, { side: opened, market: cfg.market, leverage: cfg.lev, collateralUsd: used, entry: p?.entry || 0 }); } } }
    } else if (!s.open.length && !dry && s.house?.paused) note('venue-paused', {});
    if (!early) s.lastRunAt = now; if (!did.length && !s.lastAction) s.lastAction = 'idle';
    save(); const action = did.length ? `${early ? `replay (${early.why}) · ` : ''}${did.join(' · ')}` : early ? `replay (${early.why})` : 'nothing';
    return { action, ...(s.lastError ? { error: s.lastError } : {}), bankUsd: s.bankUsd, potUsd: Number(s.potRaw) / 1e6, open: s.open.length };
  } catch (e) { fail('tick', e); save(); return { action: 'error', error: s.lastError }; }
}

/* ───────────────────────────── the watch: take-profit and stop-loss, which the venue does not have ───────────────────────────── */
/** Every LANE.watchSec: one read of the marks, a Close for every position at or beyond its target (or its stop). The coin's next visit books it. */
export async function yoloWatch({ io, log = () => {}, now = Math.floor(Date.now() / 1000), launches = null, skip = () => false, dry = false } = {}) {
  if (!io) throw new Error('yoloWatch needs io');
  const coins = (launches || (await import('./dbc.mjs')).listLaunches()).filter(l => l?.mode === 'yolo' && !l.hidden && !l.stopped);
  const st = readModeState(); const closed = []; let checked = 0; let marks = null;
  for (const l of coins) {
    if (skip(l.pool)) continue; const s = yoloStateOf(l.pool, st); const tp = takeProfitFor(l, s); const stop = stopFor(l, s); if (!s.open.length || (!(tp > 0) && !(stop > 0))) continue;
    const market = V.marketOf(l.yoloMarket) || 'SOL';
    if (!marks) { try { marks = await io.marks(Object.keys(V.YOLO.markets)); } catch (e) { log(`  🎰 watch: marks unreadable: ${clip(e)}`); return { closed, checked, error: clip(e) }; } }
    const mark = Number(marks?.[market] || 0); if (!mark) continue;
    if (s.open.some(p => !p.entry && !p.closing)) { let learned = 0; try { const acct = await io.account(s.account || (await io.addresses(l.pool)).account); for (const p of s.open) { const q = (acct.positions || []).find(x => String(x.id) === String(p.id)); if (q?.entry && !p.entry) { p.entry = q.entry; p.bust = q.bust || V.bustPrice(q.entry, p.leverage, p.isLong); learned++; } if (q?.address && !p.address) { p.address = q.address; learned++; } } } catch (e) { log(`  🎰 ${l.symbol}: watch read: ${clip(e)}`); continue; } if (learned) { const cur = readModeState(); cur[key(l.pool)] = { ...yoloStateOf(l.pool, cur), open: s.open }; writeModeState(cur); } }
    const sane = p => Math.abs(mark / p.entry - 1) < 0.05;
    const due = s.open.filter(p => p.id && p.entry && !p.closing && sane(p)).map(p => ({ p, pct: V.rawPnlPct(p, mark) })).filter(({ pct }) => (tp > 0 && pct >= tp) || (stop > 0 && pct <= -stop)); checked++;
    if (!due.length) continue;
    if (dry) { closed.push(...due.map(({ p, pct }) => ({ pool: l.pool, symbol: l.symbol, side: p.isLong ? 'long' : 'short', pct: Math.round(pct), why: pct >= 0 ? 'take-profit' : 'stop-loss', dry: true }))); continue; }
    for (const { p, pct } of due) {
      try { await io.close(l.pool, p.id, p.address || '', p.market || market); p.closing = now; p.closingPct = Math.round(pct); p.closingWhy = pct >= 0 ? 'take-profit' : 'stop-loss'; closed.push({ pool: l.pool, symbol: l.symbol, side: p.isLong ? 'long' : 'short', pct: p.closingPct, why: p.closingWhy, collateralUsd: p.collateralUsd }); s.history = [...s.history.slice(-29), { at: now, action: `${p.closingWhy}-sent`, side: p.isLong ? 'long' : 'short', pct: p.closingPct, collateralUsd: p.collateralUsd }]; s.lastAction = `${p.closingWhy} ${pct >= 0 ? '+' : ''}${p.closingPct}%`; log(`  🎰 ${l.symbol}: ${p.closingWhy}: closing ${p.isLong ? 'long' : 'short'} at ${pct >= 0 ? '+' : ''}${p.closingPct}% (${market} ${mark})`); emit({ kind: 'yolo', pool: l.pool, mint: l.mint, symbol: l.symbol, usd: p.collateralUsd * pct / 100, extra: { action: p.closingWhy, side: p.isLong ? 'long' : 'short', market, leverage: p.leverage, pct: p.closingPct, collateralUsd: p.collateralUsd } }); }
      catch (e) {
        /* ui.277: "position_closed" (or no such position on the venue) is not a failure to retry every 20 s: the venue closed it first (a bust at 1000x
           lands before the stop does, or a hand closed it from jup.ag). Marked once; the next visit books the result from the money, as any round */
        if (alreadyClosed(e)) { p.closing = now; p.closingPct = Math.round(pct); p.closingWhy = pct >= 0 ? 'take-profit' : 'stop-loss'; p.closedElsewhere = true; log(`  🎰 ${l.symbol}: the ${p.isLong ? 'long' : 'short'} is already closed at the venue (${pct >= 0 ? '+' : ''}${Math.round(pct)}% at the mark): the next visit books it`); }
        else log(`  🎰 ${l.symbol}: close failed: ${clip(e)}`);
      }
    }
    const cur = readModeState(); cur[key(l.pool)] = { ...yoloStateOf(l.pool, cur), open: s.open, history: s.history, lastAction: s.lastAction }; writeModeState(cur);
  }
  return { closed, checked, marks };
}

/* ───────────────────────────── the fake venue (the suite, the smoke) ───────────────────────────── */
/** A deterministic venue with the real math: `mark` per market; `open` fills at the mark; `close` settles with the House's formula; `tick()` busts what the mark crossed;
 *  `queueWins` makes the House queue the next N wins (paid by `payQueue()`); `refuseSide`/`refuseTimes` answer "capacity" on one side. */
export function fakeIo({ marks = { SOL: 105.85, BTC: 82_315, ETH: 2451.31 }, queueWins = 0, refuseSide = '', refuseTimes = 0, paused = false, payHolders = null, landGas = true, history = true, room = Infinity } = {}) {
  const calls = []; const wallets = new Map(); let nextId = 1; let clock = Math.floor(Date.now() / 1000); let toQueue = queueWins; let refusals = refuseTimes;
  const w = pool => { if (!wallets.has(pool)) wallets.set(pool, { balanceUsd: 0, sol: landGas ? 0.02 : 0, positions: [], trades: [], funded: 0, swept: 0, queuedUsd: 0 }); return wallets.get(pool); };
  const addr = pool => `Yolo${String(pool).replace(/[^1-9A-HJ-NP-Za-km-z]/g, '').padEnd(40, '1').slice(0, 40)}`; const poolOf = account => [...wallets.keys()].find(p => addr(p) === account) || account;
  const settle = (a, p, mark, why) => { const e = V.estimateClose(p, mark); const pnl = e.busted ? -p.collateralUsd : e.pnlUsd; const queued = !e.busted && pnl > 0 && toQueue > 0; if (queued) toQueue--; a.balanceUsd = r2(a.balanceUsd + (e.busted ? 0 : p.collateralUsd + (queued ? 0 : Math.max(0, pnl)) - Math.max(0, -pnl))); if (queued) a.queuedUsd = r2(a.queuedUsd + Math.max(0, pnl)); a.positions = a.positions.filter(x => x !== p); a.trades.unshift({ ...p, pnlUsd: r2(pnl), liquidated: e.busted, queued, queueNumber: queued ? 1 : 0, paidUsd: queued ? 0 : Math.max(0, pnl), closedAt: clock, exit: mark, why }); };
  const io = {
    calls, wallets, waitMs: 0, mark: { ...marks }, get clock() { return clock; }, set clock(v) { clock = Number(v); },
    tick() { for (const a of wallets.values()) for (const p of [...a.positions]) { const m = io.mark[p.market]; if (V.bustedAt(p, m)) settle(a, p, m, 'bust'); } },
    bust(pool) { const a = w(pool); for (const p of [...a.positions]) settle(a, p, p.bust, 'bust'); },
    payQueue() { for (const a of wallets.values()) for (const t of a.trades) if (t.queued) { t.queued = false; t.paidUsd = Math.max(0, t.pnlUsd); a.balanceUsd = r2(a.balanceUsd + t.paidUsd); a.queuedUsd = r2(Math.max(0, a.queuedUsd - t.paidUsd)); } },
    async addresses(pool) { calls.push(['addresses', pool]); return { account: addr(pool) }; },
    async account(account) { const a = w(poolOf(account)); calls.push(['account', poolOf(account)]); return { balanceUsd: a.balanceUsd, sol: a.sol, positions: a.positions.map(p => ({ ...p })), queuedUsd: a.queuedUsd, claims: [] }; },
    async history(account, since) { const a = w(poolOf(account)); calls.push(['history', poolOf(account)]); if (!history) return []; return a.trades.filter(t => t.closedAt >= (since || 0)).map(t => ({ ...t })); },
    async marks(ms) { calls.push(['marks']); return Object.fromEntries((ms || Object.keys(io.mark)).map(m => [m, io.mark[m]])); },
    async house() { const a = [...wallets.values()]; return { bankrollUsd: 61_892.87, queuedUsd: r2(a.reduce((x, y) => x + y.queuedUsd, 0)), paused, minCollateralUsd: LANE.minCollateralUsd, markets: Object.fromEntries(Object.keys(io.mark).map(m => [m, { longOiUsd: 0, shortOiUsd: 0, maxPositionUsd: 1_000_000, maxMarketUsd: room }])) }; },
    async fund(pool, usd) { const a = w(pool); a.balanceUsd = r2(a.balanceUsd + usd); a.funded += usd; calls.push(['fund', pool, usd]); return { sig: `fund${nextId++}` }; },
    async fundGas(pool) { const a = w(pool); a.sol = r2(a.sol + LANE.gasTopUpSol); calls.push(['gas', pool]); return { sig: `gas${nextId++}`, sol: a.sol }; },
    async sweep(pool, usd) { const a = w(pool); if (usd > a.balanceUsd + 1e-9) throw new Error('sweep: more than the wallet holds'); a.balanceUsd = r2(a.balanceUsd - usd); a.swept += usd; calls.push(['sweep', pool, usd]); return { sig: `sweep${nextId++}` }; },
    async payHolders(l, raw, { now } = {}) { calls.push(['payHolders', l.pool, raw.toString()]); if (payHolders) return payHolders(l, raw, { now }); return { paidRaw: raw, recipients: 7, carriedRaw: 0n }; },
    async open(pool, { market, isLong, collateralUsd, leverage }) {
      const a = w(pool); if (paused) throw new Error('Trading is paused'); if (a.sol < 0.001) throw new Error('insufficient SOL for fees'); if (collateralUsd < LANE.minCollateralUsd) throw new Error('Amount is below the market minimum'); if (collateralUsd > a.balanceUsd + 1e-9) throw new Error('insufficient JupUSD');
      if (refusals > 0 && (isLong ? 'long' : 'short') === refuseSide) { refusals--; calls.push(['open-refused', pool, isLong]); throw new Error('Position exceeds the available market capacity. Reduce the amount.'); }
      const entry = io.mark[market]; const p = { id: String(nextId++), address: `Pos${nextId}`, market, isLong, collateralUsd, sizeUsd: collateralUsd * leverage, leverage, entry, bust: V.bustPrice(entry, leverage, isLong), openedAt: clock }; a.balanceUsd = r2(a.balanceUsd - collateralUsd); a.positions.push(p); calls.push(['open', pool, market, isLong, collateralUsd, leverage]); return { sig: `open${p.id}`, id: p.id };
    },
    async close(pool, id, address = '') { const a = w(pool); const p = a.positions.find(x => String(x.id) === String(id) || (address && x.address === address)); if (!p) { calls.push(['close-closed', pool, id]); throw Object.assign(new Error('yolo POST /transactions/build: 400 position_closed'), { status: 400, body: { error: 'position_closed' } }); } /* the venue's answer for a position it no longer has */ calls.push(['close', pool, id]); settle(a, p, io.mark[p.market], 'close'); return { sig: `close${id}` }; },
  };
  return io;
}

/* ───────────────────────────── the live io (the keeper, the CLI) ───────────────────────────── */
let LIVE = null;
export async function makeIo({ log = () => {}, fetchImpl = fetch } = {}) {
  const W = await import('./yolo-wallet.mjs'); const D = await import('./dbc.mjs'); const M = await import('./modes.mjs'); const venue = V.makeVenue({ fetchImpl, log });
  const kpOf = pool => W.coinKeypair(pool);
  return {
    venue, waitMs: 3000,
    async addresses(pool) { const kp = await kpOf(pool); return { account: kp.publicKey.toBase58() }; },
    async account(account) { const [balanceUsd, sol, u] = await Promise.all([W.jupUsdBalance(account), W.solBalance(account), venue.user(account).catch(e => { log(`positions: ${clip(e)}`); return null; })]); return { balanceUsd, sol, positions: u?.positions || [], queuedUsd: u ? u.queuedUsd : null, claims: u?.claims || [] }; },
    async history(account, since) { const rows = await venue.history(account); return rows.filter(t => !since || !t.closedAt || t.closedAt >= since); },
    async marks(ms) { const m = await venue.marks(); if (!m) throw new Error('no marks'); return ms ? Object.fromEntries(ms.filter(k => m[k]).map(k => [k, m[k]])) : m; },
    marksSource() { return venue.marksSource(); },
    async house() { return venue.house(); },
    async fund(pool, usd) { const kp = await kpOf(pool); return W.moveJupUsd(D.platformKeypair(), kp.publicKey, usd); },
    async fundGas(pool) { const kp = await kpOf(pool); return W.ensureGas(kp, { floor: LANE.gasFloorSol, topUp: LANE.gasTopUpSol }); },
    async sweep(pool, usd) { const kp = await kpOf(pool); return W.moveJupUsd(kp, D.platformKeypair().publicKey, usd); },
    async payHolders(l, raw, { now } = {}) { return M.payHoldersToken(l, raw, { mint: JUPUSD_MINT, decimals: 6, ticker: 'JupUSD', usd: 1, kind: 'yolo', now }); },
    /** Open: the service builds, we check the transaction says exactly what we asked (our wallet signs, the YOLO program, our margin, leverage and side, nothing else), sign, and finish the way the flow says. */
    async open(pool, { market, isLong, collateralUsd, leverage }) { const kp = await kpOf(pool); const owner = kp.publicKey.toBase58(); const b = await venue.openTx({ wallet: owner, market, isLong, collateralUsd, leverage }); const t = V.checkOpenTx(Buffer.from(b.tx, 'base64'), { owner, collateralUsd, leverage, isLong, marks: await venue.marks(), blockhash: b.meta?.blockhash || '' }); log(`open ${market} ${isLong ? 'long' : 'short'} $${collateralUsd} ${leverage}x: tx v${t.version}, position ${b.positionId || t.open?.positionId || '?'}, DOVES ${t.dovesPrice || '?'}`); const sig = await venue.signAndSend(b, kp, { sendRaw: W.sendRaw, confirm: W.confirmSig }); return { sig, id: b.positionId || t.open?.positionId || '' }; },
    async close(pool, id, address = '', market = '') { const kp = await kpOf(pool); const owner = kp.publicKey.toBase58(); const b = await venue.closeTx({ wallet: owner, positionId: id, address, market }); const t = V.inspectTx(Buffer.from(b.tx, 'base64')); if (t.signers[0] !== owner || !t.yoloProgram || t.numSigners !== 2) throw new Error(`the close transaction is not ours (signers ${t.signers.join(', ')}; programs ${t.programs.join(', ')})`); const sig = await venue.signAndSend(b, kp, { sendRaw: W.sendRaw, confirm: W.confirmSig }); return { sig }; },
  };
}
export async function liveIo(opts) { if (!LIVE) LIVE = await makeIo(opts); return LIVE; }

/* ───────────────────────────── the smoke: the whole lane against the fake venue ───────────────────────────── */
export async function runSmoke({ log = console.log, history = true } = {}) {
  const io = fakeIo({ queueWins: 1, history }); { const st = readModeState(); st[key('SmokeYoloPool')] = { ...EMPTY, open: [], queued: [], history: [], lastMark: {} }; writeModeState(st); } /* the smoke starts from nothing every time (the state writer merges, it never drops a key) */ const l = { pool: 'SmokeYoloPool', mint: 'SmokeYoloMint', symbol: 'SMOKE', mode: 'yolo', quoteMint: USDC_MINT, quoteTicker: 'USDC', yoloMarket: 'SOL', yoloStance: 'coinflip', yoloLev: 1000, yoloDeploy: 5000, yoloWins: 'payout', yoloTakeProfit: 100, yoloStop: 50 };
  const steps = []; const ok = (name, cond, extra = '') => { steps.push({ name, ok: Boolean(cond) }); log(`${cond ? '✅' : '❌'} ${name}${extra ? ` · ${extra}` : ''}`); if (!cond) throw new Error(`smoke failed at: ${name}`); };
  const H = LANE.intervalMin * 60; let now = Math.floor(Date.now() / 1000 / H) * H + 10; io.clock = now; let r, v;
  V.selfCheck(); ok('the venue math reproduces the docs (profit table, bust prices)', true);
  creditPot(l.pool, 40_000_000n); r = await yoloTick(l, { io, now, kick: true }); v = yoloView(l); ok('tick 1: the pot moved to the coin wallet and a round opened', v.fundedUsd === 40 && v.open.length === 1 && v.open[0].entry > 0, r.action);
  ok('the first side is long, half the bank, 1000x, the bust one tenth of a percent away', v.open[0].isLong && v.open[0].collateralUsd === 20 && Math.abs(v.open[0].bust / v.open[0].entry - 0.999) < 1e-6);
  io.mark.SOL = v.open[0].entry * 1.0011; now += 30; let wres = await yoloWatch({ io, now, launches: [l] }); ok('the watch closes at +100% (a 0.11% move at 1000x)', wres.closed.length === 1 && wres.closed[0].why === 'take-profit', JSON.stringify(wres.closed[0]));
  now += 300; io.clock = now; r = await yoloTick(l, { io, now }); v = yoloView(l); ok('the replay books the take-profit; the House queued this profit (bankroll short), the next round opened short', v.wins === 1 && v.queuedUsd > 0 && v.open.length === 1 && !v.open[0].isLong, `${r.action} · queued $${v.queuedUsd}`);
  io.payQueue(); now += 300; io.clock = now; r = await yoloTick(l, { io, now, kick: true }); v = yoloView(l); ok('the House paid the queue: the profit joined the dividends and, being over $5, went to the holders in JupUSD the same visit', v.queuedUsd === 0 && v.paidUsd > 0 && v.dividendsUsd === 0, `paid $${v.paidUsd} · ${r.action}`);
  io.mark.SOL = v.open[0].entry * 1.0012; io.tick(); now += 300; io.clock = now; r = await yoloTick(l, { io, now }); v = yoloView(l); ok('the short busted at 0.1% against it: booked, the bank shrank by the collateral, a new round opened', v.busts === 1 && v.open.length === 1, r.action);
  const before = v.paidUsd; io.mark.SOL = v.open[0].entry * (v.open[0].isLong ? 1.004 : 0.996); now += 30; wres = await yoloWatch({ io, now, launches: [l] }); now += 300; io.clock = now; r = await yoloTick(l, { io, now }); v = yoloView(l); ok('a +400% win: profit over $5 paid to the holders in JupUSD', v.wins === 2 && v.paidUsd > before, `paid $${v.paidUsd} · ${r.action}`);
  io.mark.SOL = v.open[0].entry * (v.open[0].isLong ? 0.9994 : 1.0006); now += 30; wres = await yoloWatch({ io, now, launches: [l] }); ok('the stop-loss closes at -60% (before the bust at -100%)', wres.closed.length === 1 && wres.closed[0].why === 'stop-loss', JSON.stringify(wres.closed[0]));
  now += 300; io.clock = now; r = await yoloTick(l, { io, now }); v = yoloView(l); ok('the stop is booked as a loss, not a bust', v.losses === 1 && v.busts === 1, r.action);
  ok('the ledger adds up: funded = bank + collateral out + losses - wins + paid', Math.abs(v.fundedUsd + v.winUsd - v.lossUsd - v.paidUsd - v.dividendsUsd - v.bankUsd - v.open.reduce((a, p) => a + p.collateralUsd, 0)) < 0.05, `funded ${v.fundedUsd} wins ${v.winUsd} losses ${v.lossUsd} paid ${v.paidUsd} dividends ${v.dividendsUsd} bank ${v.bankUsd}`);
  log(`\n${steps.length} steps passed${history ? '' : ' (booked from the wallet balance, no trade rows)'} · ${io.calls.length} venue calls · rounds ${v.rounds} (wins ${v.wins}, losses ${v.losses}, busts ${v.busts}) · paid to holders $${v.paidUsd}`);
  return { ok: true, steps };
}
