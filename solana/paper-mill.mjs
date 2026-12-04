// 🏭 ui.259 · The Paper Mill: the module's share trades on Papertrade (1000x synthetic perps on HyperEVM), every loss mints $PAPER, all of it is
// staked, and the staking dividends (USDC) pay the coin's holders every hour. SOL or USDC pairs only: USDC bridges as it is, SOL is swapped to
// USDC first (Jupiter), nothing else is accepted. Every coin owns its Papertrade account (solana/paper-wallet.mjs). The lane is one hourly tick per
// coin, every outside call behind `io` so the suite and `npm run mill -- smoke` run it against a deterministic fake exchange, and
// `npm run mill -- rehearse` runs the same steps against the real one with a small deposit before PAPER_ENABLED is honoured.
// ui.260: the money route follows the venue as it really runs (solana/papertrade.mjs). In: one Solana burn with Circle's `cctp-forward` hook lands
// the pot on the coin's HyperCore deposit address and the relayer sweeps it; nothing to sign on EVM. Out: Papertrade's `hyperevm` withdrawal route
// leaves USDC on the coin's own HyperEVM address, the coin bridges it home (HYPE for that one leg comes from the platform gas wallet). Every coin
// claims its leaderboard name, `ember.SYMBOL`, so the venue's board shows whose account it is; the coin page shows the address for anyone to check.
import fs from 'node:fs';
import path from 'node:path';
import { readModeState, writeModeState } from './modes.mjs';
import { emit } from './events.mjs';
import { recordPayout, payoutsForPool } from './ledger.mjs';

const env = k => String(process.env[k] || '').trim(); const on = v => /^(1|true|yes|on)$/i.test(v);
export const USDC_MINT = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v'; export const SOL_MINT = 'So11111111111111111111111111111111111111112';
export const PAPER = {
  enabled: on(env('PAPER_ENABLED')),
  /* 🏭 ui.313: the tap. Off (the default): every $PAPER is staked and the staking rewards are left to ACCUMULATE on the venue: nothing is claimed,
     withdrawn, bridged home or paid out. PAPER_CLAIM_USDC=1 opens it: claim, withdraw, bridge home, pay the holders (the ui.259 life). Read live. */
  get claimUsdc() { return on(env('PAPER_CLAIM_USDC')); },
  get accumulate() { return !this.claimUsdc; },
  intervalMin: Math.max(5, Number(env('PAPER_INTERVAL_MIN') || 60)),
  replay: !/^(0|false|no|off)$/i.test(env('PAPER_REPLAY') || '1'),         // between rounds: as soon as every open position is gone (busted) a new round opens; an idle account with balance tries again after replayMin
  replayMin: Math.max(1, Number(env('PAPER_REPLAY_MIN') || 5)),
  takeProfitPct: /^\d+$/.test(env('PAPER_TAKE_PROFIT_PCT')) ? Number(env('PAPER_TAKE_PROFIT_PCT')) : 100, // the default take-profit (% of margin, before the venue's haircut) for coins launched without the dial; unset = 100, 0 = hold to the hour
  takeProfits: [0, 50, 100, 200, 400],                                      // the dial's ladder
  watchSec: Math.max(10, Number(env('PAPER_WATCH_SEC') || 30)),             // how often the keeper's watch lane reads the marks for open rounds
  bridgeMinUsd: Number(env('PAPER_BRIDGE_MIN_USD') || 25),          // the pot waits below this before a bridge (Circle's fee, the 10 USDC sweep minimum, the 1 USDC activation)
  bridgeFeeUsd: Number(env('PAPER_BRIDGE_FEE_USD') || 0.35),        // Circle's maxFee on the hooked burn (its forwarding fee, ~0.25 USDC, plus the fast fee); Circle keeps all of it
  activationUsd: 1,                                                 // Papertrade's one-time fee on the first deposit; HyperCore's on the first withdrawal of a new account
  withdrawMinUsd: Number(env('PAPER_WITHDRAW_MIN_USD') || 10),      // Papertrade's own minimum, after the activation fee
  gasAllowanceUsd: 0.1,                                             // what the relayer keeps on the hyperevm withdrawal route
  claimMinUsd: Number(env('PAPER_CLAIM_MIN_USD') || 1),
  payMinUsd: Number(env('PAPER_PAY_MIN_USD') || 5),                 // USDC back on Solana waits below this before a holder round
  gasFloorHype: Number(env('PAPER_GAS_FLOOR_HYPE') || 0.002),       // a coin's account needs this much HYPE before the leg home
  gasTopUpHype: Number(env('PAPER_GAS_TOPUP_HYPE') || 0.01),        // what the platform gas wallet sends when it is short
  rehearsalMaxAgeDays: Number(env('PAPER_REHEARSAL_MAX_AGE_DAYS') || 7),
  inFlightTicks: 6, outFlightTicks: 4, nameRetryTicks: 3, sessionKeyDays: 30,
  markets: ['BTC', 'ETH'], stances: ['coinflip', 'momentum', 'hedge'], leverages: [100, 500, 1000], deploys: [2500, 5000, 10_000], dividends: ['holders', 'compound'], wins: ['keep', 'payout'],
  minMarginUsd: 10, minNotionalUsd: 10_000, minStakePaper: 1000,
  pairs: { [SOL_MINT]: 'SOL', [USDC_MINT]: 'USDC' },
  explorer: 'https://hyperevmscan.io', venue: 'https://exchange.papertrade.xyz',
};
export const isPaperPair = quoteMint => Object.prototype.hasOwnProperty.call(PAPER.pairs, String(quoteMint || ''));
/** Why a pair cannot run the Paper Mill ('' when it can). Pure. */
export const paperPairRule = quoteMint => (isPaperPair(quoteMint) ? '' : 'The Paper Mill runs on a SOL or USDC pair only: the fees have to become USDC on Solana before they can bridge to Papertrade, and those two are the pairs with a route that never fails');
/** The dials, normalised to the ladder; wrong values fall to the default. Pure. */
export function normalizePaper(input = {}) {
  const errors = [];
  const market = PAPER.markets.includes(String(input.paperMarket || '').toUpperCase()) ? String(input.paperMarket).toUpperCase() : 'BTC';
  const stance = PAPER.stances.includes(String(input.paperStance || '')) ? String(input.paperStance) : 'coinflip';
  const lev = PAPER.leverages.includes(Number(input.paperLev)) ? Number(input.paperLev) : 500;
  const deploy = PAPER.deploys.includes(Number(input.paperDeploy)) ? Number(input.paperDeploy) : 5000;
  const dividends = PAPER.dividends.includes(String(input.paperDividends || '')) ? String(input.paperDividends) : 'holders';
  const wins = PAPER.wins.includes(String(input.paperWins || '')) ? String(input.paperWins) : 'keep';
  const tp = input.paperTakeProfit !== undefined && PAPER.takeProfits.includes(Number(input.paperTakeProfit)) ? Number(input.paperTakeProfit) : PAPER.takeProfitPct;
  if (input.quoteMint !== undefined) { const why = paperPairRule(input.quoteMint); if (why) errors.push(why); }
  return { paperMarket: market, paperStance: stance, paperLev: lev, paperDeploy: deploy, paperDividends: dividends, paperWins: wins, paperTakeProfit: tp, errors };
}
/** The leaderboard name a coin claims on the venue (`ember.SYMBOL`, PAPER_NAME_PATTERN to change it; the venue allows letters, numbers, dot, underscore and dash, 24 at most). Pure. */
export const paperNameFor = symbol => `${env('PAPER_NAME_PATTERN') || 'ember.{symbol}'}`.replace(/\{symbol\}/g, String(symbol || '').replace(/[^A-Za-z0-9_]/g, '').slice(0, 16) || 'coin').replace(/[^A-Za-z0-9._-]/g, '').slice(0, 24);

/** The take-profit a coin runs with: the operator's override in its state, else the launch dial, else the default. 0 = hold to the hour. Pure. */
export const takeProfitFor = (l, s) => { const o = s?.takeProfitPct; if (o !== undefined && o !== null && o !== '') return Number(o); const d = l?.paperTakeProfit; return d !== undefined && d !== null ? Number(d) : PAPER.takeProfitPct; };
const PRICE_SCALE = { BTC: 10, ETH: 100 };
export const entryOf = q => (q?.entryRaw ? (PRICE_SCALE[String(q.market || '').toUpperCase()] ? Number(q.entryRaw) / PRICE_SCALE[String(q.market || '').toUpperCase()] : 0) : Number(q?.entry || 0)); /* an unknown market has no scale: no entry, and the watch leaves it to the hour */
/** A position's raw PnL in % of its margin at `mark` (before the venue's deadband, haircut and win fee). Pure. */
export const pnlPct = (p, mark) => (!p?.entry || !mark ? 0 : (p.isLong ? mark / p.entry - 1 : 1 - mark / p.entry) * Number(p.leverage || 1) * 100);

/* ───────────────────────────── the rehearsal record (the readiness switch) ───────────────────────────── */
const rehearsalFile = () => path.resolve(env('PAPER_REHEARSAL_FILE') || path.join(path.dirname(path.resolve(env('SOLANA_LAUNCHES_FILE') || '.data/solana-launches.json')), 'paper-rehearsal.json'));
export function rehearsalStatus(now = Math.floor(Date.now() / 1000)) {
  let r = null; try { r = JSON.parse(fs.readFileSync(rehearsalFile(), 'utf8')); } catch {}
  if (!r?.at) return { at: 0, ok: false, fresh: false, ageDays: null, steps: [] };
  const ageDays = (now - Number(r.at)) / 86400; return { at: Number(r.at), ok: Boolean(r.ok), fresh: Boolean(r.ok) && ageDays <= PAPER.rehearsalMaxAgeDays, ageDays: Math.round(ageDays * 10) / 10, steps: r.steps || [], note: r.note || '' };
}
export function recordRehearsal({ ok, steps = [], note = '' }, now = Math.floor(Date.now() / 1000)) { fs.mkdirSync(path.dirname(rehearsalFile()), { recursive: true }); fs.writeFileSync(rehearsalFile(), JSON.stringify({ at: now, ok, steps, note }, null, 2) + '\n'); return rehearsalStatus(now); }
/** The module opens for launches only when PAPER_ENABLED is on AND a live rehearsal passed in the last 7 days. */
export function paperReady(now) { const r = rehearsalStatus(now); return { ready: PAPER.enabled && r.fresh, enabled: PAPER.enabled, rehearsal: r }; }

/* ───────────────────────────── state ───────────────────────────── */
const key = pool => `${pool}#paper`;
const EMPTY = { potRaw: '0', inFlight: null, outFlight: null, depositedUsd: 0, balanceUsd: 0, availableUsd: 0, queuedUsd: 0, evmUsd: 0, hype: 0, paperUnstaked: 0, paperStaked: 0, pendingRewardUsd: 0, dividendsUsd: 0, cashRaw: '0', paidUsd: 0, withdrawnUsd: 0, open: [], lastSide: 'short', rounds: 0, wins: 0, losses: 0, winUsd: 0, lossUsd: 0, paperMinted: 0, opens: 0, volumeUsd: 0, busts: 0, countersAt: 0 /* 📊 ui.281: positions opened, their notional (margin × leverage) and the liquidations, all-time; countersAt is when the tape was read back into them */, lastRunAt: 0, lastAction: '', lastError: '', lastErrorAt: 0, sessionKey: null, depositAddress: '', mainAddress: '', sessionAddress: '', leaderboardName: '', nameTries: 0, nameNextAt: 0, nameError: '', preferSide: '', nonces: {}, history: [] };
export function paperStateOf(pool, state = readModeState()) { const x = state[key(pool)] || {}; return { ...EMPTY, ...x, open: (x.open || []).map(p => ({ ...p })), history: [...(x.history || [])], nonces: { ...(x.nonces || {}) }, inFlight: x.inFlight ? { ...x.inFlight } : null, outFlight: x.outFlight ? { ...x.outFlight } : null, sessionKey: x.sessionKey ? { ...x.sessionKey } : null }; /* copies: EMPTY's arrays must never be shared (a pushed position once leaked between pools) */ }
/** The public block of a Paper Mill coin (the coin page, /markets). Pure over the state. */
/** 📊 ui.281: the all-time counters (opens, notional, busts) started with ui.281; a coin that traded before reads them back from its own ledger tape, where every
 *  tick wrote what it opened (`long $12.5 at 500x`, `hedged $6 × 2 at 500x`). The tape is append-only (archived, never dropped), so the read-back is the whole life of
 *  the coin; busts have no tape line, the history buffer (last 24 actions) is their floor. Pure: returns the seeded copy. */
export function seedPaperCounters(s, rows = [], now = Math.floor(Date.now() / 1000)) {
  let opens = 0, vol = 0;
  for (const r of rows) { const n = String(r?.note || ''); for (const m of n.matchAll(/\b(long|short) \$([\d.]+) at (\d+)x/g)) { opens++; vol += Number(m[2]) * Number(m[3]); } for (const m of n.matchAll(/hedged \$([\d.]+) \u00d7 2 at (\d+)x/g)) { opens += 2; vol += 2 * Number(m[1]) * Number(m[2]); } }
  const seen = s.rounds + s.open.length; /* every booked round and every position riding was an open, whatever the tape says */
  return { ...s, opens: Math.max(opens, seen, s.opens || 0), volumeUsd: Math.max(vol, s.volumeUsd || 0), busts: Math.max(s.busts || 0, s.history.filter(h => h.action === 'busted').length), countersAt: now };
}
export const paperViewOf = (l, s, now = Math.floor(Date.now() / 1000)) => paperView(l, { [key(l.pool)]: s }, now);
export function paperView(l, state = readModeState(), now = Math.floor(Date.now() / 1000)) {
  if (l?.mode !== 'paper') return null; const s = paperStateOf(l.pool, state); const intervalS = PAPER.intervalMin * 60; const slot = Math.floor(now / intervalS);
  return { market: String(l.paperMarket || 'BTC'), stance: String(l.paperStance || 'coinflip'), leverage: Number(l.paperLev || 500), deployBps: Number(l.paperDeploy || 5000), dividends: String(l.paperDividends || 'holders'), winsMode: String(l.paperWins || 'keep'),
    takeProfitPct: takeProfitFor(l, s), account: s.mainAddress, sessionAddress: s.sessionAddress, depositAddress: s.depositAddress, leaderboardName: s.leaderboardName, wantedName: paperNameFor(l.symbol), nameStatus: s.leaderboardName ? 'set' : s.depositedUsd > 0 ? (s.nameError ? 'retrying' : 'pending') : 'after-first-deposit',
    explorerUrl: s.mainAddress ? `${PAPER.explorer}/address/${s.mainAddress}` : '', venueUrl: PAPER.venue,
    potUsd: Number(s.potRaw) / 1e6, inFlightUsd: s.inFlight ? Number(s.inFlight.amountUsd) : 0, outFlightUsd: s.outFlight ? Number(s.outFlight.amountUsd) : 0, balanceUsd: s.balanceUsd, availableUsd: s.availableUsd, queuedUsd: s.queuedUsd, evmUsd: s.evmUsd, depositedUsd: s.depositedUsd,
    open: s.open, paperMinted: s.paperMinted, paperStaked: s.paperStaked, paperUnstaked: s.paperUnstaked, pendingRewardUsd: s.pendingRewardUsd, dividendsUsd: s.dividendsUsd, cashUsd: Number(s.cashRaw) / 1e6, paidUsd: s.paidUsd, withdrawnUsd: s.withdrawnUsd,
    rounds: s.rounds, wins: s.wins, losses: s.losses, winUsd: s.winUsd, lossUsd: s.lossUsd, opens: s.opens, volumeUsd: s.volumeUsd, busts: s.busts, countersAt: s.countersAt, intervalMin: PAPER.intervalMin, accumulate: PAPER.accumulate /* 🏭 ui.313: the tap is closed: rewards stay on the venue */, nextRunAt: !s.lastRunAt || Math.floor(s.lastRunAt / intervalS) === slot ? (slot + 1) * intervalS : now, lastRunAt: s.lastRunAt, lastAction: s.lastAction, lastError: s.lastError, history: s.history.slice(-12) };
}
/** routeShare credits the pot here (USDC in the platform wallet, 6 decimals). */
export function creditPot(pool, usdcRaw) { if (usdcRaw <= 0n) return; const st = readModeState(); const s = paperStateOf(pool, st); s.potRaw = (BigInt(s.potRaw) + BigInt(usdcRaw)).toString(); st[key(pool)] = s; writeModeState(st); }

/* ───────────────────────────── the round ───────────────────────────── */
/** The margin one round risks: Deploy% of the balance, never under $10, and enough notional for the venue's $10,000 floor; null when the balance cannot. Pure. */
export function roundMargin(balanceUsd, deployBps, leverage, { minMarginUsd = PAPER.minMarginUsd, minNotionalUsd = PAPER.minNotionalUsd } = {}) {
  let m = Math.floor(balanceUsd * deployBps / 10_000 * 100) / 100; if (m < minMarginUsd) m = minMarginUsd; const floor = Math.ceil(minNotionalUsd / leverage * 100) / 100; if (m < floor) m = floor;
  return m <= balanceUsd ? m : null;
}
/** Which way a round opens. Pure. */
export function sideFor(stance, lastSide, trend = 0) {
  if (stance === 'hedge') return 'both'; if (stance === 'momentum' && trend) return trend > 0 ? 'long' : 'short'; return lastSide === 'long' ? 'short' : 'long';
}
/** The two fees a withdrawal carries: HyperCore's activation on a first withdrawal of an account the venue has never seen, and the relayer's gas allowance. Pure. */
export const withdrawFees = ({ withdrawnUsd = 0, coreAccount = false } = {}) => ({ activationUsd: withdrawnUsd === 0 && !coreAccount ? PAPER.activationUsd : 0, gasUsd: PAPER.gasAllowanceUsd });
const clip = (s, n = 160) => String(s?.message || s).slice(0, n);
/** Seconds from a timestamp in seconds, milliseconds or ISO text. Pure. */
export const tsOf = v => { if (!v) return 0; if (typeof v === 'string' && !/^\d+$/.test(v)) { const t = Date.parse(v); return Number.isFinite(t) ? Math.floor(t / 1000) : 0; } const n = Number(v); return n > 1e12 ? Math.floor(n / 1000) : Math.floor(n); };
const DEFAULT_LIMITS = { paused: false, minMarginUsd: PAPER.minMarginUsd, minNotionalUsd: PAPER.minNotionalUsd, minStakePaper: PAPER.minStakePaper, pausedActions: [], instruments: { BTC: { id: 0, openable: true, maxLeverage: 1000 }, ETH: { id: 1, openable: true, maxLeverage: 1000 } } };
/** One tick for one coin. Never throws into the keeper: the result carries the error. */
export async function paperTick(l, { dry = false, log = () => {}, kick = false, io, now = Math.floor(Date.now() / 1000) } = {}) {
  if (l?.mode !== 'paper') return { action: 'not-a-paper-coin' }; if (!io) throw new Error('paperTick needs io');
  const intervalS = PAPER.intervalMin * 60; const st0 = readModeState(); const s = paperStateOf(l.pool, st0);
  const sameSlot = Boolean(s.lastRunAt) && Math.floor(s.lastRunAt / intervalS) === Math.floor(now / intervalS); let early = null;
  if (!kick && sameSlot) {
    /* inside the slot: the keeper still visits (ui.267). A round whose positions are all gone (busted) is booked and replaced at once, and an idle account with a
       balance tries to open again after replayMin; everything else waits for the slot boundary. One account read decides; it is reused below. */
    if (!PAPER.replay || dry) return { action: 'waiting-interval', nextRunAt: (Math.floor(now / intervalS) + 1) * intervalS };
    let peek = null; try { peek = await io.account(s.mainAddress || (await io.addresses(l.pool)).main); } catch { return { action: 'waiting-interval', nextRunAt: (Math.floor(now / intervalS) + 1) * intervalS }; }
    const gone = s.open.length > 0 && !s.open.some(p => (peek.positions || []).some(q => (p.id && String(q.id) === String(p.id)) || (p.intentId && q.intentId === p.intentId))) && !(peek.pending || []).some(o => s.open.some(p => p.intentId && o.intentId === p.intentId));
    const idle = s.open.length === 0 && (peek.availableUsd ?? peek.balanceUsd) >= PAPER.minMarginUsd && now - (s.lastOpenTryAt || s.lastRunAt) >= PAPER.replayMin * 60;
    if (!gone && !idle) return { action: 'waiting-interval', nextRunAt: (Math.floor(now / intervalS) + 1) * intervalS };
    early = { peek, peekAcct: peek, why: gone ? 'all positions gone' : 'idle with balance' };
  }
  if (!s.countersAt) { let tape = []; try { tape = payoutsForPool(l.pool, { limit: Infinity, kinds: ['paper'] }); } catch {} Object.assign(s, seedPaperCounters(s, tape, now)); } /* 📊 ui.281: first tick on this build reads the counters back from the tape */
  const save = () => { if (dry) return; const st = readModeState(); st[key(l.pool)] = s; writeModeState(st); };
  const note = (action, extra = {}) => { s.history = [...s.history.slice(-23), { at: now, action, ...extra }]; s.lastAction = action; };
  const fail = (where, e) => { s.lastError = `${where}: ${clip(e)}`; s.lastErrorAt = now; log(`  🏭 ${l.symbol}: ${s.lastError}`); };
  const ev = (action, usd, extra = {}) => emit({ kind: 'paper', pool: l.pool, mint: l.mint, symbol: l.symbol, usd, extra: { action, ...extra } });
  const cfg = { market: String(l.paperMarket || 'BTC'), stance: String(l.paperStance || 'coinflip'), lev: Number(l.paperLev || 500), deploy: Number(l.paperDeploy || 5000), dividends: String(l.paperDividends || 'holders'), wins: String(l.paperWins || 'keep') };
  const did = []; s.lastError = ''; let acct = null;
  const sync = async a => { acct = early?.peek && early.peek !== 'used' ? (early.peek = 'used', early.peekAcct) : await io.account(a.main); s.balanceUsd = acct.balanceUsd; s.availableUsd = acct.availableUsd ?? acct.balanceUsd; s.queuedUsd = acct.queuedUsd || 0; s.paperUnstaked = acct.paperUnstaked || 0; s.paperStaked = acct.paperStaked || 0; s.pendingRewardUsd = acct.pendingRewardUsd || 0; s.evmUsd = acct.evmUsd || 0; s.hype = acct.hype || 0; if (acct.lifetime) { s.depositedUsd = acct.lifetime.depositedUsd; s.withdrawnUsd = Math.max(s.withdrawnUsd, acct.lifetime.withdrawnUsd || 0); } return acct; };
  try {
    // 0. the coin's account, its session key and its deposit address on HyperCore (the relayer registers it the first time it is asked)
    const a = await io.addresses(l.pool); s.mainAddress = a.main; s.sessionAddress = a.session;
    if (!s.depositAddress || s.inFlight) { try { const d = await io.depositAddress(a.main); if (d) s.depositAddress = d; } catch (e) { if (!s.depositAddress) fail('deposit address', e); } }
    const limits = { ...DEFAULT_LIMITS, ...((await io.limits?.().catch(() => null)) || {}) }; const inst = limits.instruments?.[cfg.market] || DEFAULT_LIMITS.instruments[cfg.market];
    // 1. what the account holds now
    try { await sync(a); } catch (e) { fail('account read', e); }
    // 2. a deposit in flight has landed when the venue's lifetime deposits grew by about what was sent (Circle's fee and the activation fee come off)
    if (s.inFlight && acct) {
      const f = s.inFlight; const landed = acct.lifetime ? acct.lifetime.depositedUsd >= f.depositedBefore + f.expectUsd * 0.9 : acct.balanceUsd >= f.balanceBefore + f.expectUsd * 0.9;
      if (landed) { did.push(`deposit landed $${f.expectUsd.toFixed(2)}`); note('deposit-landed', { usd: f.expectUsd }); s.inFlight = null; }
      else if (now - f.at > PAPER.inFlightTicks * intervalS) fail('bridge', `$${f.amountUsd} burned at ${f.at} has not been swept (tx ${f.txHash})`);
    }
    // 3. the leaderboard name: once the account exists on the venue, claim ember.SYMBOL; the venue's own answer wins
    if (acct && s.depositedUsd > 0 && !s.leaderboardName && !dry) {
      let have = null; try { have = await io.getName?.(a.main); } catch {}
      if (have) { s.leaderboardName = have; s.nameError = ''; did.push(`name ${have}`); }
      else if (now >= (s.nameNextAt || 0)) {
        const PTn = await import('./papertrade.mjs'); const cands = PTn.nameCandidates(l.symbol); const name = cands[s.nameTries % cands.length];
        try { const r = await io.setName(l.pool, name); s.leaderboardName = r?.leaderboardName || name; s.nameError = ''; s.nameNextAt = tsOf(r?.nextNameChangeAtMs) || now; did.push(`named ${s.leaderboardName}`); note('named', { name: s.leaderboardName }); ev('named', 0, { name: s.leaderboardName, account: a.main }); }
        catch (e) { if (e?.status && e.status < 500) s.nameTries++; /* refused as a name: the next spelling; anything else: the same name, later */ s.nameError = clip(e); s.nameNextAt = now + PAPER.nameRetryTicks * intervalS; fail(`name ${name}`, e); }
      }
    }
    // 4. close what the last round opened, learn the result
    if (s.open.length && acct) {
      for (const p of s.open) { const q = (acct.positions || []).find(x => (p.id && String(x.id) === String(p.id)) || (x.intentId && p.intentId && x.intentId === p.intentId)); if (q) { if (!p.id) p.id = q.id; if (!p.entry) p.entry = entryOf(q); } }
      const stillOpen = s.open.filter(p => p.id && (acct.positions || []).some(q => String(q.id) === String(p.id)));
      if (stillOpen.length && !dry) { try { await io.close(l.pool, stillOpen.map(p => p.id), s.nonces); did.push(`closed ${stillOpen.length}`); } catch (e) { fail('close', e); } }
      let trades = []; try { trades = await io.trades(a.main, Math.min(...s.open.map(p => p.at)) - 60); } catch (e) { fail('trades', e); }
      const left = [];
      for (const p of s.open) {
        const t = trades.find(x => (p.id && String(x.id) === String(p.id)) || (!p.id && x.isLong === p.isLong && Math.abs(x.marginUsd - p.marginUsd) < 0.011 && x.leverage === p.leverage && x.openedAt >= p.at - 60));
        if (!t) { const pending = (acct.pending || []).some(o => o.intentId === p.intentId); if (!pending && !p.id && now - p.at > 2 * intervalS) { note('open-lost', { intentId: p.intentId }); s.opens = Math.max(0, s.opens - 1); s.volumeUsd = Math.max(0, s.volumeUsd - p.marginUsd * p.leverage); /* 📊 ui.281: never became a position */ continue; } left.push(p); continue; }
        s.rounds++; if (t.pnlUsd >= 0) { s.wins++; s.winUsd += t.pnlUsd; if (cfg.wins === 'payout') s.dividendsUsd += t.pnlUsd; } else { s.losses++; s.lossUsd += -t.pnlUsd; if (t.liquidated) s.busts++; /* 📊 ui.281 */ }
        s.paperMinted += Number(t.paperMinted || 0); note(t.pnlUsd >= 0 ? (p.closing ? 'take-profit' : 'win') : t.liquidated ? 'busted' : 'loss', { side: p.isLong ? 'long' : 'short', marginUsd: p.marginUsd, pnlUsd: Math.round(t.pnlUsd * 100) / 100, paper: Number(t.paperMinted || 0), ...(p.closing ? { pct: p.closingPct } : {}) });
        ev(t.pnlUsd >= 0 ? 'win' : 'loss', Math.abs(t.pnlUsd), { side: p.isLong ? 'long' : 'short', market: cfg.market, leverage: p.leverage, marginUsd: p.marginUsd, pnlUsd: t.pnlUsd, paper: Number(t.paperMinted || 0), liquidated: Boolean(t.liquidated) });
      }
      s.open = left; if (left.length < trades.length || !left.length) { try { await sync(a); } catch {} }
    }
    // 5. stake every $PAPER the losses minted (the venue wants at least its minimum per Stake)
    if (s.paperUnstaked >= Math.max(1, limits.minStakePaper || 0) && !dry) { try { await io.stake(l.pool, s.paperUnstaked, s.nonces); s.paperStaked += s.paperUnstaked; did.push(`staked ${Math.round(s.paperUnstaked)} PAPER`); ev('staked', 0, { paper: s.paperUnstaked, staked: s.paperStaked }); s.paperUnstaked = 0; } catch (e) { fail('stake', e); } }
    // 6. claim the dividends, then move them home (or keep them trading). 🏭 ui.313: only with the tap open (PAPER_CLAIM_USDC=1); by default the rewards
    //    stay on the venue and accumulate, the stash keeps growing, and a withdrawal already on its way home (outFlight) is still seen through.
    let claimedNow = 0; /* ui.269: a claim is credited by the venue a few seconds after the intent; an open (or a withdrawal) sized with it in the same visit was refused (409 admission_rejected (funding), seen live on QING) */
    const spendable = async () => { const a2 = await io.account(a.main); const v = Number(a2?.availableUsd ?? a2?.balanceUsd ?? 0); if (Number.isFinite(v) && v >= 0) s.availableUsd = v; claimedNow = 0; return s.availableUsd; }; /* what the venue will admit right now; the claim joins it when it lands */
    const tap = PAPER.claimUsdc;
    if (tap && s.pendingRewardUsd >= PAPER.claimMinUsd && !dry) { try { const c = await io.claim(l.pool, s.nonces); const got = Number(c?.claimedUsd ?? s.pendingRewardUsd); s.dividendsUsd += got; s.balanceUsd += got; s.availableUsd += got; s.pendingRewardUsd = 0; claimedNow = got; did.push(`claimed $${got.toFixed(2)}`); } catch (e) { fail('claim', e); } }
    if (s.outFlight && !dry) {
      const f = s.outFlight;
      if (f.stage === 'withdraw') {
        if (s.evmUsd >= f.receiveUsd * 0.95) f.stage = 'bridge';
        else if (now - f.at > PAPER.outFlightTicks * intervalS && !f.retried) { f.retried = true; try { await io.retryOnward?.(f.intentId); did.push('onward retried'); } catch (e) { fail('onward', e); } }
        else if (now - f.at > 2 * PAPER.outFlightTicks * intervalS) { fail('withdraw', `$${f.amountUsd} withdrawn at ${f.at} never reached HyperEVM (intent ${f.intentId}); check the account`); s.outFlight = null; }
      }
      if (s.outFlight && f.stage === 'bridge') {
        try {
          if (s.hype < PAPER.gasFloorHype) { const g = await io.fundGas(a.main); s.hype = Number(g?.hype ?? s.hype); did.push(`gas ${PAPER.gasTopUpHype} HYPE`); }
          const usd = Math.floor(s.evmUsd * 100) / 100; const b = await io.bridgeOut({ pool: l.pool, amountUsd: usd }); if (b.state === 'error') throw new Error(b.error || 'bridge home failed');
          if (b.done) { s.cashRaw = (BigInt(s.cashRaw) + BigInt(Math.round(Number(b.amountUsd ?? usd) * 1e6))).toString(); s.evmUsd = 0; s.outFlight = null; did.push(`home $${usd}`); note('home', { usd, tx: b.txHash || '' }); }
          else { f.stage = 'landing'; f.txHash = b.txHash || ''; }
        } catch (e) { fail('bridge home', e); }
      } else if (s.outFlight && f.stage === 'landing') { try { const r = await io.bridgeStatus(f); if (r.done) { s.cashRaw = (BigInt(s.cashRaw) + BigInt(Math.round(Number(r.amountUsd ?? f.amountUsd) * 1e6))).toString(); s.evmUsd = 0; s.outFlight = null; } else if (r.state === 'error') { fail('bridge home', r.error || 'failed'); s.outFlight = null; } } catch (e) { fail('bridge home status', e); } }
    }
    if (tap && cfg.dividends === 'holders' && !s.outFlight && !dry) {
      const fees = withdrawFees({ withdrawnUsd: s.withdrawnUsd, coreAccount: acct?.coreAccount }); const need = PAPER.withdrawMinUsd + fees.activationUsd + fees.gasUsd;
      if (s.dividendsUsd >= need) {
        if (claimedNow) { try { await spendable(); } catch {} } /* the dividends just claimed are sent home next visit, once the venue has credited them */
        const usd = Math.min(Math.floor(s.dividendsUsd * 100) / 100, Math.floor(s.availableUsd * 100) / 100);
        if (usd >= need) { try { const w = await io.withdraw(l.pool, { amountUsd: usd, activationFeeUsd: fees.activationUsd }, s.nonces); s.outFlight = { stage: 'withdraw', amountUsd: usd, receiveUsd: Number(w?.receiveUsd ?? usd - fees.activationUsd - fees.gasUsd), intentId: w?.intentId || '', at: now }; s.dividendsUsd -= usd; s.balanceUsd = Math.max(0, s.balanceUsd - usd); s.availableUsd = Math.max(0, s.availableUsd - usd); s.withdrawnUsd += usd; did.push(`withdrew $${usd}`); note('withdraw', { usd }); } catch (e) { fail('withdraw', e); } }
      }
    }
    // 7. the USDC that came home pays the holders
    if (BigInt(s.cashRaw) >= BigInt(Math.round(PAPER.payMinUsd * 1e6)) && !dry) {
      const raw = BigInt(s.cashRaw); try { const r = await io.payHolders(l, raw); const paid = BigInt(r.paidRaw || 0); s.cashRaw = (raw - paid).toString(); if (paid > 0n) { s.paidUsd += Number(paid) / 1e6; did.push(`paid $${(Number(paid) / 1e6).toFixed(2)} to ${r.recipients} holders`); note('dividends', { usd: Number(paid) / 1e6, recipients: r.recipients }); ev('dividends', Number(paid) / 1e6, { recipients: r.recipients }); } } catch (e) { fail('pay holders', e); }
    }
    // 8. bridge the pot in when it is worth it and nothing is in flight: one Solana burn, straight to the deposit address on HyperCore
    const potUsd = Number(s.potRaw) / 1e6;
    if (potUsd >= PAPER.bridgeMinUsd && !s.inFlight && s.depositAddress && !dry) {
      try { const b = await io.bridgeIn({ pool: l.pool, amountUsd: potUsd, recipient: s.depositAddress }); const feeUsd = Number(b.feeUsd ?? PAPER.bridgeFeeUsd); const expectUsd = Math.round((potUsd - feeUsd - (s.depositedUsd > 0 ? 0 : PAPER.activationUsd)) * 100) / 100;
        s.inFlight = { amountUsd: potUsd, feeUsd, expectUsd, txHash: b.txHash || '', at: now, balanceBefore: s.balanceUsd, depositedBefore: s.depositedUsd }; s.potRaw = '0'; did.push(`bridged $${potUsd}`); note('bridge', { usd: potUsd, tx: b.txHash || '' }); ev('bridge', potUsd, { tx: b.txHash || '', to: s.depositAddress }); }
      catch (e) { fail('bridge in', e); }
    }
    // 9. the session key, then a new round
    if (acct && s.availableUsd >= limits.minMarginUsd && !s.open.length && !limits.paused && inst?.openable !== false && !dry) {
      const sessAddr = String(a.session).toLowerCase(); let registered = acct.sessionKeys?.[sessAddr] || 0; let fresh = registered - now > 2 * 86400;
      if (!fresh) {
        try {
          const exp = now + PAPER.sessionKeyDays * 86400; const r = await io.registerSessionKey(l.pool, exp, s.nonces); s.sessionKey = { address: a.session, expiresAt: exp, registeredAt: now, intentId: r?.intentId || '' }; did.push('session key');
          /* the relayer executes the registration a few blocks later; an open signed before that is refused (403 unauthorized_intent, seen live). Wait for the key to show in the wallet state, up to a minute; otherwise the round waits for the next tick. */
          const waitMs = io.waitMs ?? 5000; for (let i = 0; i < 12 && !fresh; i++) { if (waitMs) await new Promise(r => setTimeout(r, waitMs)); const a2 = await io.account(a.main).catch(() => null); if (a2?.sessionKeys?.[sessAddr]) { registered = a2.sessionKeys[sessAddr]; fresh = true; } }
          if (!fresh) note('session-key-pending', { intentId: s.sessionKey.intentId });
        } catch (e) { fail('session key', e); }
      }
      if (fresh) {
        s.lastOpenTryAt = now;
        if (claimedNow) { try { await spendable(); } catch {} } /* the claim lands in a moment; this round is sized without it and the next one has it */
        const lev = Math.min(cfg.lev, inst?.maxLeverage || cfg.lev); const margin = roundMargin(s.availableUsd, cfg.deploy, lev, { minMarginUsd: limits.minMarginUsd, minNotionalUsd: limits.minNotionalUsd }); let trend = 0; if (cfg.stance === 'momentum') { try { trend = await io.trend(cfg.market); } catch {} }
        const side = sideFor(cfg.stance, s.lastSide, trend);
        const refused = []; /* a side the venue's open-interest cap refused this tick */
        const why = e => (e?.reason === 'openInterest' ? `the venue's ${e.side} side is at its open-interest cap` : clip(e));
        const openOne = async (isLong, m, resize = null, retried = false) => { try { const r = await io.open(l.pool, { market: cfg.market, isLong, marginUsd: m, leverage: lev }, s.nonces); s.open.push({ intentId: r?.intentId || '', id: r?.id ?? null, isLong, marginUsd: m, leverage: lev, market: cfg.market, at: now }); s.opens++; s.volumeUsd += m * lev; /* 📊 ui.281 */ return m; } catch (e) { e.side = isLong ? 'long' : 'short'; if (e?.reason === 'openInterest') { refused.push(e.side); note('side-full', { side: e.side }); log(`  🏭 ${l.symbol}: ${why(e)}`); } else if (e?.reason === 'funding' && resize && !retried) { /* the venue has less spendable than the lane thought: ask it, size to that (1% under when it agrees with us and refuses anyway), one more try */ let m2 = null; try { const avail = await spendable(); m2 = resize(avail); if (m2 !== null && m2 >= m) m2 = resize(avail * 0.99); } catch {} if (m2 !== null && m2 > 0 && m2 < m) { log(`  🏭 ${l.symbol}: the venue admits less than $${m}: trying $${m2}`); return openOne(isLong, m2, null, true); } note('funding-short', { side: e.side, marginUsd: m, availableUsd: s.availableUsd }); log(`  🏭 ${l.symbol}: open ${e.side} $${m}: ${clip(e)} (spendable $${s.availableUsd.toFixed(2)}): next visit`); } else fail(`open ${e.side}`, why(e)); return 0; } };
        if (margin === null) note('balance-too-small', { balanceUsd: s.availableUsd, needUsd: Math.max(limits.minMarginUsd, limits.minNotionalUsd / lev) });
        else if (side === 'both') {
          const half = roundMargin(s.availableUsd / 2, 10_000, lev, { minMarginUsd: limits.minMarginUsd, minNotionalUsd: limits.minNotionalUsd }); if (half === null) note('balance-too-small', { balanceUsd: s.availableUsd, needUsd: 2 * Math.max(limits.minMarginUsd, limits.minNotionalUsd / lev) });
          else {
            const order = s.preferSide === 'short' ? [false, true] : [true, false]; /* the side the cap refused last time goes first next time */ for (const isLong of order) await openOne(isLong, half, avail => roundMargin(s.open.length ? avail : avail / 2, 10_000, lev, { minMarginUsd: limits.minMarginUsd, minNotionalUsd: limits.minNotionalUsd }));
            if (s.open.length) { const m = s.open.reduce((x, p) => x + p.marginUsd, 0); s.availableUsd = Math.max(0, s.availableUsd - m); const both = s.open.length === 2; const only = both ? 'both' : s.open[0].isLong ? 'long' : 'short'; s.preferSide = refused[0] || ''; if (both) { did.push(`hedged $${half} × 2 at ${lev}x`); note('open', { side: 'both', marginUsd: m }); } else { did.push(`${only} $${half} at ${lev}x (the ${refused[0] || 'other'} half was refused: the venue's side is full)`); note('open', { side: only, marginUsd: m, half: true }); } ev('open', m, { side: only, market: cfg.market, leverage: lev, marginUsd: m, half: !both }); }
          }
        } else {
          const sizeOf = avail => roundMargin(avail, cfg.deploy, lev, { minMarginUsd: limits.minMarginUsd, minNotionalUsd: limits.minNotionalUsd });
          let used = await openOne(side === 'long', margin, sizeOf); let opened = side;
          if (!used && refused.length) { opened = side === 'long' ? 'short' : 'long'; used = await openOne(opened === 'long', margin, sizeOf); } /* the cap refused the side: the other side is still a coin flip */
          if (used) { s.lastSide = opened; s.availableUsd = Math.max(0, s.availableUsd - used); did.push(`${opened} $${used} at ${lev}x`); note('open', { side: opened, marginUsd: used }); ev('open', used, { side: opened, market: cfg.market, leverage: lev, marginUsd: used }); }
        }
      }
    }
  } catch (e) { fail('tick', e); }
  if (early && did.length) did.unshift(`replay (${early.why})`);
  s.lastRunAt = early ? s.lastRunAt : now; /* a replay tick does not move the slot clock: the hourly boundary still closes survivors on time */ if (!s.lastAction && !did.length) s.lastAction = 'idle'; save();
  if (!dry && did.length) recordPayout({ kind: 'paper', pool: l.pool, symbol: l.symbol, quoteMint: l.quoteMint, quoteTicker: l.quoteTicker, amount: 0, claimed: 0, at: now, note: did.join(' · ') });
  return { action: did.length ? did.join(' · ') : 'nothing', error: s.lastError || undefined, view: paperView(l, { [key(l.pool)]: s }, now) };
}

/* ───────────────────────────── the watch (take profit between ticks) ───────────────────────────── */
/** Every PAPER.watchSec the keeper calls this for every Paper Mill coin with a round open and a take-profit set: one marks read (Hyperliquid's own,
 *  what the venue settles against) for all of them, a Close for every position whose raw PnL is at or above the target. The next lane visit books the
 *  closed trade (the venue's net of haircut and fee) and opens the next round. `skip(pool)` keeps it off a coin the main tick is visiting. */
/* ui.275: Hyperliquid answers 429 to a shared egress address now and then. A 429 (or any failure) puts Hyperliquid on a back-off (2 minutes, doubling to 10) during which
   the watch reads Jupiter's perps oracle for BTC and ETH (the same assets, a tick apart from the venue's mark; the close itself settles at the venue's price). One log line per back-off, not one every 30 s. */
const HL = { backoffUntil: 0, backoffS: 0, said: 0 };
export async function watchMarks(io, { now = Math.floor(Date.now() / 1000), log = () => {} } = {}) {
  if (now >= HL.backoffUntil) { try { const m = await io.marks(); HL.backoffS = 0; return m; } catch (e) { HL.backoffS = Math.min(600, HL.backoffS ? HL.backoffS * 2 : 120); HL.backoffUntil = now + HL.backoffS; log(`  🏭 watch: Hyperliquid marks unreadable (${clip(e, 90)}): Jupiter's perps oracle for ${HL.backoffS / 60} min`); } }
  try { const fb = io.fallbackMarks || (async ms => (await (await import('./yolo-venue.mjs')).anyMarks(ms, { chain: null })).marks); const m = await fb(['BTC', 'ETH']); if (!m?.BTC && !m?.ETH) throw new Error('no BTC or ETH'); return m; } catch (e) { if (now - HL.said > 300) { HL.said = now; log(`  🏭 watch: no marks from the fallback either: ${clip(e)}`); } return null; }
}
export const _resetWatchMarks = () => { HL.backoffUntil = 0; HL.backoffS = 0; HL.said = 0; };
export async function paperWatch({ io, log = () => {}, now = Math.floor(Date.now() / 1000), launches = null, skip = () => false, dry = false } = {}) {
  if (!io) throw new Error('paperWatch needs io');
  const coins = (launches || (await import('./dbc.mjs')).listLaunches()).filter(l => l?.mode === 'paper' && !l.hidden && !l.stopped);
  const st = readModeState(); const closed = []; let marks = null; let checked = 0;
  for (const l of coins) {
    if (skip(l.pool)) continue; const s = paperStateOf(l.pool, st); const tp = takeProfitFor(l, s); if (!s.open.length || !(tp > 0)) continue;
    const market = String(l.paperMarket || 'BTC');
    if (!marks) { marks = await watchMarks(io, { now, log }); if (!marks) return { closed, checked, error: 'no marks' }; }
    const mark = Number(marks?.[market] || 0); if (!mark) continue;
    if (s.open.some(p => !p.entry && !p.closing)) { /* the entry price arrives with the first account read after the open; learned once, kept in the state */
      let learned = 0;
      try { const acct = await io.account(s.mainAddress || (await io.addresses(l.pool)).main); for (const p of s.open) { const q = (acct.positions || []).find(x => (p.id && String(x.id) === String(p.id)) || (x.intentId && p.intentId && x.intentId === p.intentId)); if (q) { if (!p.id) { p.id = q.id; learned++; } if (!p.entry && entryOf(q) > 0) { p.entry = entryOf(q); learned++; } } } } catch (e) { log(`  🏭 ${l.symbol}: watch read: ${clip(e)}`); continue; }
      if (learned) { const cur = readModeState(); cur[key(l.pool)] = { ...paperStateOf(l.pool, cur), open: s.open }; writeModeState(cur); }
    }
    const sane = p => Math.abs(mark / p.entry - 1) < 0.05; /* a BTC or ETH round busts long before a 5% move: a larger gap means a mis-read entry, and the watch leaves that position to the hour */
    for (const p of s.open) if (p.id && p.entry && !p.closing && !sane(p)) log(`  🏭 ${l.symbol}: watch: entry ${p.entry} vs ${market} mark ${mark} does not look right, left alone`);
    const due = s.open.filter(p => p.id && p.entry && !p.closing && sane(p) && pnlPct(p, mark) >= tp); checked++;
    if (!due.length) continue;
    if (dry) { closed.push(...due.map(p => ({ pool: l.pool, symbol: l.symbol, side: p.isLong ? 'long' : 'short', pct: Math.round(pnlPct(p, mark)), dry: true }))); continue; }
    try {
      await io.close(l.pool, due.map(p => p.id), s.nonces);
      for (const p of due) { p.closing = now; p.closingPct = Math.round(pnlPct(p, mark)); closed.push({ pool: l.pool, symbol: l.symbol, side: p.isLong ? 'long' : 'short', pct: p.closingPct, marginUsd: p.marginUsd }); }
      s.history = [...s.history.slice(-23), ...due.map(p => ({ at: now, action: 'take-profit-sent', side: p.isLong ? 'long' : 'short', pct: p.closingPct, marginUsd: p.marginUsd }))]; s.lastAction = `take profit +${due[0].closingPct}%`;
      const cur = readModeState(); cur[key(l.pool)] = { ...paperStateOf(l.pool, cur), open: s.open, history: s.history, lastAction: s.lastAction, nonces: s.nonces }; writeModeState(cur);
      log(`  🏭 ${l.symbol}: take profit: closed ${due.map(p => `${p.isLong ? 'long' : 'short'} +${p.closingPct}%`).join(', ')} at ${market} ${mark} (target +${tp}%)`);
      emit({ kind: 'paper', pool: l.pool, mint: l.mint, symbol: l.symbol, usd: due.reduce((x, p) => x + p.marginUsd * p.closingPct / 100, 0), extra: { action: 'take-profit', side: due.length > 1 ? 'both' : due[0].isLong ? 'long' : 'short', market, leverage: due[0].leverage, pct: due[0].closingPct, marginUsd: due.reduce((x, p) => x + p.marginUsd, 0) } });
    } catch (e) { log(`  🏭 ${l.symbol}: take profit close failed: ${clip(e)}`); }
  }
  return { closed, checked, marks };
}

/* ───────────────────────────── the fake exchange (tests, the local smoke) ───────────────────────────── */
/** A deterministic Papertrade: outcomes come from a script (`'loss' | 'win' | 'bust'` per round), $PAPER mints at `paperPerUsd` per lost dollar, staking
 *  pays `rewardRate` of the staked amount per tick in USDC, a hooked burn is swept on the next tick (minus Circle's fee and the activation fee), a
 *  withdrawal reaches HyperEVM on the next tick, a coin's HYPE starts at zero. Everything the lane does leaves a trace in `calls`. */
export function fakeIo({ outcomes = ['loss', 'win', 'bust', 'loss'], paperPerUsd = 100, rewardRate = 0.02, landNextTick = true, trend = 1, payHolders = null, nameRejects = 0, nameRejectStatus = 503, refuseSide = '', refuseTimes = 0, claimLag = false, fundingHaircut = 0 } = {}) {
  const calls = []; const accounts = new Map(); let nextId = 1; let nextIntent = 1; const script = [...outcomes]; let tick = 0; let clock = Math.floor(Date.now() / 1000); let rejects = nameRejects; let refusals = refuseTimes;
  const acct = pool => { if (!accounts.has(pool)) accounts.set(pool, { balanceUsd: 0, queuedUsd: 0, paperUnstaked: 0, paperStaked: 0, pendingRewardUsd: 0, positions: [], trades: [], sessionKeys: {}, pendingDeposit: null, pendingEvm: null, pendingClaim: 0, evmUsd: 0, hype: 0, deposited: 0, withdrawn: 0, coreAccount: false, name: null }); return accounts.get(pool); };
  const addrOf = pool => ({ main: '0x' + Buffer.from(`main:${pool}`).toString('hex').padEnd(40, '0').slice(0, 40), session: '0x' + Buffer.from(`sess:${pool}`).toString('hex').padEnd(40, '0').slice(0, 40) });
  const poolOf = main => [...accounts.keys()].find(p => addrOf(p).main === main) || main;
  const io = {
    calls, accounts, waitMs: 0, now: () => clock * 1000, get clock() { return clock; }, set clock(v) { clock = Number(v); }, mark: { BTC: 81_000, ETH: 2_500 },
    async marks() { calls.push(['marks']); return { ...io.mark }; },
    tick() { tick++; for (const a of accounts.values()) { if (a.pendingDeposit) { a.balanceUsd += a.pendingDeposit; a.deposited += a.pendingDeposit; a.pendingDeposit = null; } if (a.pendingEvm) { a.evmUsd += a.pendingEvm; a.pendingEvm = null; } if (a.pendingClaim) { a.balanceUsd += a.pendingClaim; a.pendingClaim = 0; } if (a.paperStaked > 0) a.pendingRewardUsd += a.paperStaked * rewardRate; } },
    async addresses(pool) { calls.push(['addresses', pool]); acct(pool); return addrOf(pool); },
    /** the venue liquidates every open position of a coin (what 1000x does within minutes): margin gone, $PAPER minted, the trade rows written */
    bust(pool) { const a = acct(pool); for (const p of a.positions.splice(0)) { const paper = p.marginUsd * paperPerUsd; a.paperUnstaked += paper; a.trades.push({ id: p.id, instrument: p.market, market: p.market, isLong: p.isLong, marginUsd: p.marginUsd, leverage: p.leverage, pnlUsd: -p.marginUsd, paperMinted: paper, closedAt: clock, openedAt: p.openedAt, liquidated: true }); } },
    async depositAddress(main) { calls.push(['depositAddress', main]); return '0xd' + main.slice(3); },
    async limits() { return { ...DEFAULT_LIMITS }; },
    async account(main) { const a = acct(poolOf(main)); calls.push(['account', poolOf(main)]); return { balanceUsd: a.balanceUsd, availableUsd: a.balanceUsd, queuedUsd: a.queuedUsd, paperUnstaked: a.paperUnstaked, paperStaked: a.paperStaked, pendingRewardUsd: a.pendingRewardUsd, evmUsd: a.evmUsd, hype: a.hype, coreAccount: a.coreAccount, sessionKeys: { ...a.sessionKeys }, lifetime: { depositedUsd: a.deposited, withdrawnUsd: a.withdrawn }, positions: a.positions.map(p => ({ ...p })), pending: [] }; },
    async trades(main, since) { const a = acct(poolOf(main)); calls.push(['trades', poolOf(main), since]); return a.trades.filter(t => t.closedAt >= since); },
    async trend() { return trend; },
    async getName(main) { return acct(poolOf(main)).name; },
    async setName(pool, name) { calls.push(['setName', pool, name]); if (rejects > 0) { rejects--; const e = new Error(`papertrade POST /query/leaderboard/name: ${nameRejectStatus} ${nameRejectStatus < 500 ? 'invalid_name' : 'unavailable'}`); e.status = nameRejectStatus; throw e; } acct(pool).name = name; return { ok: true, leaderboardName: name, nextNameChangeAtMs: clock * 1000 + 60_000, changed: true }; },
    async registerSessionKey(pool, expiry) { calls.push(['registerSessionKey', pool, expiry]); acct(pool).sessionKeys[addrOf(pool).session] = expiry; return { intentId: `0xreg${nextIntent++}` }; },
    async open(pool, { market, isLong, marginUsd, leverage }) { const a = acct(pool); if (!Object.keys(a.sessionKeys).length) throw new Error('unauthorized_intent: no session key'); if (refusals > 0 && (isLong ? 'long' : 'short') === refuseSide) { refusals--; const e = new Error('papertrade POST /intents: 409 admission_rejected (openInterest): the exchange did not admit it'); e.status = 409; e.code = 'admission_rejected'; e.reason = 'openInterest'; calls.push(['open-refused', pool, isLong]); throw e; } if (marginUsd < PAPER.minMarginUsd) throw new Error('admission_rejected (belowMinimum)'); if (marginUsd * leverage < PAPER.minNotionalUsd) throw new Error('admission_rejected (belowMinimumNotional)'); if (marginUsd > a.balanceUsd * (1 - fundingHaircut) + 1e-9) { const e = new Error('papertrade POST /intents: 409 admission_rejected (funding): the exchange did not admit it'); e.status = 409; e.code = 'admission_rejected'; e.reason = 'funding'; calls.push(['open-funding', pool, marginUsd]); throw e; } a.balanceUsd -= marginUsd; const id = String(nextId++); const intentId = `0xopen${nextIntent++}`; a.positions.push({ id, intentId, instrument: market, market, isLong, marginUsd, leverage, openedAt: clock, entryRaw: String(Math.round((io.mark[market] || 81_000) * (market === 'ETH' ? 100 : 10))) }); calls.push(['open', pool, market, isLong, marginUsd, leverage]); return { intentId }; },
    async close(pool, ids, _nonces, { atMark = false } = {}) { const a = acct(pool); calls.push(['close', pool, ids]); for (const id of ids) { const i = a.positions.findIndex(p => String(p.id) === String(id)); if (i < 0) continue; const p = a.positions.splice(i, 1)[0]; const entry = Number(p.entryRaw) / (p.market === 'ETH' ? 100 : 10); const m = io.mark[p.market] || entry; const raw = (p.isLong ? m / entry - 1 : 1 - m / entry) * p.leverage; const o = atMark || !script.length ? (raw >= 0 ? 'win' : 'loss') : script.shift(); const pnl = o === 'win' ? (atMark || raw > 0 ? Math.max(0, Math.round(p.marginUsd * raw * 0.5 * 100) / 100) : p.marginUsd * 0.4) : -p.marginUsd; const paper = pnl < 0 ? -pnl * paperPerUsd : 0; a.balanceUsd += p.marginUsd + pnl; a.paperUnstaked += paper; a.trades.push({ id: p.id, instrument: p.market, market: p.market, isLong: p.isLong, marginUsd: p.marginUsd, leverage: p.leverage, pnlUsd: pnl, paperMinted: paper, closedAt: clock, openedAt: p.openedAt, liquidated: o === 'bust' }); } return { intentId: `0xclose${nextIntent++}` }; },
    async stake(pool, amount) { const a = acct(pool); if (amount > a.paperUnstaked + 1e-9) throw new Error('admission_rejected (paperBalance)'); if (amount < PAPER.minStakePaper) throw new Error('below_minimum_paper_stake'); a.paperUnstaked -= amount; a.paperStaked += amount; calls.push(['stake', pool, amount]); return { intentId: `0xstake${nextIntent++}` }; },
    async claim(pool) { const a = acct(pool); const got = a.pendingRewardUsd; if (got <= 0) throw new Error('admission_rejected (noRewards)'); a.pendingRewardUsd = 0; if (claimLag) a.pendingClaim += got; else a.balanceUsd += got; calls.push(['claim', pool, got]); return { claimedUsd: got, intentId: `0xclaim${nextIntent++}` }; },
    async withdraw(pool, { amountUsd, activationFeeUsd = 0 }) { const a = acct(pool); if (amountUsd > a.balanceUsd + 1e-9) throw new Error('admission_rejected (funding)'); const sent = amountUsd - activationFeeUsd; if (sent < PAPER.withdrawMinUsd) throw new Error('below_minimum_withdrawal'); a.balanceUsd -= amountUsd; a.withdrawn += amountUsd; a.coreAccount = true; const receive = Math.round((sent - PAPER.gasAllowanceUsd) * 100) / 100; a.pendingEvm = receive; calls.push(['withdraw', pool, amountUsd, activationFeeUsd]); return { intentId: `0xwd${nextIntent++}`, receiveUsd: receive }; },
    async retryOnward(intentId) { calls.push(['retryOnward', intentId]); return { ok: true }; },
    async fundGas(main) { const a = acct(poolOf(main)); a.hype += PAPER.gasTopUpHype; calls.push(['fundGas', poolOf(main)]); return { topped: true, hype: a.hype }; },
    async bridgeIn({ pool, amountUsd, recipient }) { calls.push(['bridgeIn', pool, amountUsd, recipient]); const a = acct(pool); const net = Math.round((amountUsd - PAPER.bridgeFeeUsd - (a.deposited > 0 ? 0 : PAPER.activationUsd)) * 100) / 100; if (landNextTick) a.pendingDeposit = net; else { a.balanceUsd += net; a.deposited += net; } return { txHash: `fake-burn-${pool}-${tick}`, state: 'pending', feeUsd: PAPER.bridgeFeeUsd, receiveUsd: Math.round((amountUsd - PAPER.bridgeFeeUsd) * 100) / 100 }; },
    async bridgeOut({ pool, amountUsd }) { const a = acct(pool); if (a.hype < PAPER.gasFloorHype) throw new Error('insufficient funds for gas'); if (amountUsd > a.evmUsd + 1e-9) throw new Error('insufficient USDC on HyperEVM'); a.evmUsd -= amountUsd; a.hype -= 0.00002; calls.push(['bridgeOut', pool, amountUsd]); return { txHash: `fake-out-${pool}-${tick}`, state: 'success', done: true, amountUsd: Math.round((amountUsd - 0.05) * 100) / 100 }; },
    async bridgeStatus() { return { done: true, state: 'success' }; },
    async payHolders(l, raw) { calls.push(['payHolders', l.pool, raw.toString()]); if (payHolders) return payHolders(l, raw); return { paidRaw: raw, recipients: 7, carriedRaw: 0n }; },
  };
  return io;
}
/** The real io: the coin's keys, Papertrade's relayer and wallet stream, HyperEVM reads, Hyperliquid's info, Circle's bridge, the platform gas wallet, Ember's holder payout. Built lazily. */
export async function makeIo({ log = () => {} } = {}) {
  const [W, PTm, B, D, M] = await Promise.all([import('./paper-wallet.mjs'), import('./papertrade.mjs'), import('./paper-bridge.mjs'), import('./dbc.mjs'), import('./modes.mjs')]);
  const relayer = PTm.makeRelayer({ log }); const chain = PTm.makeChain(); const core = PTm.makeCore(); const tables = relayer.tables;
  const secret = await W.platformSecret32(); const mainOf = pool => W.derivePaperAccount(secret, pool, 'main'); const sessOf = pool => W.derivePaperAccount(secret, pool, 'session'); const keyOf = (pool, kind) => W.derivePaperKey(secret, pool, kind);
  let limitsCache = null; const limits = async () => { if (limitsCache && Date.now() - limitsCache.at < 600_000) return limitsCache.v; const v = await relayer.trading(); limitsCache = { at: Date.now(), v }; return v; };
  const coreSeen = new Map(); const nonce = (store, action) => PTm.nextNonce(store || {}, action, { tables });
  return {
    now: () => Date.now(), tables, relayer, chain, core,
    async addresses(pool) { return { main: mainOf(pool).address, session: sessOf(pool).address }; },
    async depositAddress(main) { const o = env('PAPER_DEPOSIT_OVERRIDE'); if (o) return o; try { return await relayer.depositProxy(main); } catch (e) { log(`  deposit check: ${clip(e)}; reading the factory`); return chain.proxyOf(main); } },
    limits,
    async account(main) {
      const w = await relayer.walletState(main); const lim = await limits().catch(() => null);
      const [pendingRewardUsd, evmUsd, hype] = await Promise.all([chain.pendingReward(main).catch(() => (lim ? PTm.pendingRewardOf(w.paperRaw, lim.accRewardPerShare) : 0)), chain.usdc(main).catch(() => 0), chain.hype(main).catch(() => 0)]);
      let coreAccount = coreSeen.get(main); if (coreAccount === undefined) { try { coreAccount = Boolean((await relayer.funding(main))?.coreAccount); coreSeen.set(main, coreAccount); } catch { coreAccount = false; } }
      return { ...w, pendingRewardUsd, evmUsd, hype, coreAccount };
    },
    async trades(main, since) { const out = []; let cursor; for (let i = 0; i < 3; i++) { const p = await relayer.trades(main, { cursor }); out.push(...p.items); const oldest = p.items[p.items.length - 1]?.closedAt ?? 0; if (!p.nextCursor || oldest < since) break; cursor = p.nextCursor; } return out.filter(t => t.closedAt >= since); },
    async trend(market) { return core.trend(market); },
    async marks() { return core.marks(); },
    async getName(main) { return relayer.getName(main); },
    async setName(pool, name) { return relayer.setName(mainOf(pool), name); },
    async registerSessionKey(pool, expiry, nonces) { const main = mainOf(pool); const sess = sessOf(pool); return relayer.submit(main, 'registerSessionKey', { user: main.address, key: sess.address, expiry: BigInt(expiry), feeAddress: '0x0000000000000000000000000000000000000000', nonce: nonce(nonces, 'registerSessionKey'), deadline: PTm.deadlineIn() }); },
    async open(pool, { market, isLong, marginUsd, leverage }, nonces) { const main = mainOf(pool); const sess = sessOf(pool); const r = await relayer.submit(sess, 'openPosition', { user: main.address, instrumentId: PTm.instrumentOf(market), isLong, size: PTm.toWad(marginUsd), leverage, useDebt: false, nonce: nonce(nonces, 'openPosition'), deadline: PTm.deadlineIn() }); return { intentId: r.intentId, raw: r }; },
    async close(pool, ids, nonces) { const main = mainOf(pool); const sess = sessOf(pool); const out = []; for (let i = 0; i < ids.length; i += PTm.PT.closeBatch) out.push(await relayer.submit(sess, 'closePositions', { user: main.address, positionIds: ids.slice(i, i + PTm.PT.closeBatch).map(x => BigInt(x)), nonce: nonce(nonces, 'closePositions'), deadline: PTm.deadlineIn() })); return out[0]; },
    async stake(pool, amount, nonces) { const main = mainOf(pool); return relayer.submit(main, 'paperStake', { user: main.address, amount: PTm.toWad(amount), nonce: nonce(nonces, 'paperStake'), deadline: PTm.deadlineIn() }); },
    /** 🧹 ui.304: the sweep's unstake (the lane itself never unstakes: every $PAPER it mints stays staked). */
    async unstake(pool, amount, nonces) { const main = mainOf(pool); return relayer.submit(main, 'paperUnstake', { user: main.address, amount: PTm.toWad(amount), nonce: nonce(nonces, 'paperUnstake'), deadline: PTm.deadlineIn() }); },
    async claim(pool, nonces) { const main = mainOf(pool); const before = await chain.pendingReward(main.address).catch(() => 0); const r = await relayer.submit(main, 'paperClaim', { user: main.address, nonce: nonce(nonces, 'paperClaim'), deadline: PTm.deadlineIn() }); return { claimedUsd: before, ...r }; },
    async withdraw(pool, { amountUsd, activationFeeUsd = 0, route = 'hyperevm' }, nonces) { const main = mainOf(pool); const w = await PTm.buildWithdraw(main, { amount6: PTm.toUsdc6(amountUsd), route, activationFee6: PTm.toUsdc6(activationFeeUsd), nonce: nonce(nonces, 'withdrawToCore') }); const r = await relayer.submit(main, 'withdrawToCore', w.message, w.extra); return { ...r, receiveUsd: PTm.fromUsdc6(w.receive6) }; },
    async retryOnward(intentId) { return relayer.retryOnward(intentId); },
    async fundGas(main) { const gas = W.derivePaperAccount(secret, W.GAS_POOL, 'gas'); const have = await chain.hype(gas.address); if (have < PAPER.gasTopUpHype + 0.001) throw new Error(`the platform gas wallet ${gas.address} holds ${have} HYPE; send it some (npm run mill -- gas)`); const tx = await B.sendHype({ fromPrivateKey: W.derivePaperKey(secret, W.GAS_POOL, 'gas'), to: main, hype: PAPER.gasTopUpHype }); log(`  gas → ${main} ${PAPER.gasTopUpHype} HYPE (${tx})`); return { topped: true, hype: await chain.hype(main).catch(() => PAPER.gasTopUpHype), tx }; },
    async bridgeIn({ pool, amountUsd, recipient }) { return B.solanaToHyperCore({ solanaKeypair: D.platformKeypair(), recipient, amountUsd, maxFeeUsd: PAPER.bridgeFeeUsd, connection: D.solanaConnection(), log }); },
    async bridgeOut({ pool, amountUsd }) { const r = await B.hyperEvmToSolana({ evmPrivateKey: keyOf(pool, 'main'), solanaKeypair: D.platformKeypair(), amountUsd: amountUsd.toFixed(2), connection: D.solanaConnection(), log }); if (r.state === 'error') throw new Error(`bridge home failed: ${r.steps.map(s => `${s.name}:${s.state}`).join(' ')}`); return { ...r, amountUsd }; },
    async bridgeStatus(f) { return { done: f.state === 'success', state: f.state }; },
    async payHolders(l, raw) { return M.payHoldersUsdc(l, raw, { kind: 'paper' }); },
  };
}

/** 🏭 ui.313: every Paper Mill account, read, and every $PAPER sitting unstaked in one staked NOW (the hourly lane does the same at its next visit;
 *  this is the hand, `npm run mill -- stake-all --go`). Reads first; nothing moves without `go`. The venue's minimum per Stake is honoured: a wallet
 *  under it is reported and waits for more. The rewards are read too, so the operator sees what is accumulating. Never throws: each row carries its error. */
export async function paperStakeAll({ io, go = false, log = () => {}, launches = null, now = Math.floor(Date.now() / 1000) } = {}) {
  if (!io) throw new Error('paperStakeAll needs io');
  const rows = launches || (await import('./dbc.mjs')).listLaunchesAll().filter(l => l.mode === 'paper');
  const limits = { ...DEFAULT_LIMITS, ...((await io.limits?.().catch(() => null)) || {}) }; const min = Math.max(1, limits.minStakePaper || 0);
  const out = { go, min, paused: Boolean(limits.pausedActions?.includes('paperStake')), coins: [], unstaked: 0, staked: 0, stakedTotal: 0, pendingUsd: 0, accumulate: PAPER.accumulate };
  for (const l of rows) {
    const row = { pool: l.pool, symbol: l.symbol, account: '', unstaked: 0, stakedBefore: 0, staked: 0, pendingUsd: 0, did: '', error: '' };
    try {
      const a = await io.addresses(l.pool); row.account = a.main; const acct = await io.account(a.main);
      row.unstaked = Number(acct?.paperUnstaked || 0); row.stakedBefore = Number(acct?.paperStaked || 0); row.pendingUsd = Number(acct?.pendingRewardUsd || 0);
      if (row.unstaked >= min) {
        if (go) {
          const st = readModeState(); const s = paperStateOf(l.pool, st);
          await io.stake(l.pool, row.unstaked, s.nonces);
          s.paperStaked = row.stakedBefore + row.unstaked; s.paperUnstaked = 0; s.history = [...s.history.slice(-23), { at: now, action: 'staked', paper: row.unstaked, staked: s.paperStaked }]; s.lastAction = 'staked'; st[key(l.pool)] = s; writeModeState(st);
          emit({ kind: 'paper', pool: l.pool, mint: l.mint, symbol: l.symbol, usd: 0, extra: { action: 'staked', paper: row.unstaked, staked: s.paperStaked, by: 'stake-all' } });
          recordPayout({ kind: 'paper', pool: l.pool, symbol: l.symbol, quoteMint: l.quoteMint, quoteTicker: l.quoteTicker, amount: 0, claimed: 0, at: now, note: `staked ${Math.round(row.unstaked)} PAPER (stake-all)` });
          row.staked = row.unstaked; row.did = `staked ${Math.round(row.unstaked)} PAPER`;
        } else row.did = `would stake ${Math.round(row.unstaked)} PAPER`;
      } else if (row.unstaked > 0) row.did = `${Math.round(row.unstaked)} PAPER in the wallet, under the venue's ${min} minimum per Stake: waits for more`;
      else row.did = 'nothing unstaked';
    } catch (e) { row.error = clip(e); }
    out.unstaked += row.unstaked; out.staked += row.staked; out.stakedTotal += row.stakedBefore + row.staked; out.pendingUsd += row.pendingUsd; out.coins.push(row);
    log(`  ${l.symbol}${row.account ? ` ${row.account.slice(0, 10)}` : ''}: ${Math.round(row.stakedBefore + row.staked)} PAPER staked · $${(Math.round(row.pendingUsd * 100) / 100).toFixed(2)} of rewards accumulating · ${row.error ? `✗ ${row.error}` : row.did}`);
  }
  return out;
}

/** The local smoke: a scripted life of one coin against the fake exchange (what `npm run mill -- smoke` and the suite run). */
export async function runSmoke({ log = () => {}, now0 = 1_800_000_000 } = {}) {
  const io = fakeIo({ outcomes: ['loss', 'win', 'bust', 'loss', 'loss'], landNextTick: true, nameRejects: 1 }); const steps = []; const ok = (name, cond) => { steps.push({ name, ok: Boolean(cond) }); log(`${cond ? '✅' : '❌'} ${name}`); if (!cond) throw new Error(`smoke: ${name}`); };
  const l = { pool: 'SmokePool', mint: 'SmokeMint', symbol: 'SMOKE', mode: 'paper', quoteMint: USDC_MINT, quoteTicker: 'USDC', paperMarket: 'BTC', paperStance: 'coinflip', paperLev: 500, paperDeploy: 5000, paperDividends: 'holders', paperWins: 'keep' };
  const saved = process.env.SOLANA_MODES_FILE; const savedL = process.env.SOLANA_PAYOUTS_FILE; const fsP = await import('node:fs'); const os = await import('node:os'); const dir = fsP.mkdtempSync(path.join(os.tmpdir(), 'paper-smoke-')); process.env.SOLANA_MODES_FILE = path.join(dir, 'modes.json');
  const LG = await import('./ledger.mjs'); process.env.SOLANA_PAYOUTS_FILE = path.join(dir, 'payouts.json'); LG.rewritePayouts([]); /* 📊 ui.281: the smoke's tape lives in the temp dir too (the counters read it back; a previous smoke's rows must not seed them) */
  const savedTap = process.env.PAPER_CLAIM_USDC; process.env.PAPER_CLAIM_USDC = '1'; /* 🏭 ui.313: the first life runs with the tap open (the ui.259 promise, claim and pay); the last steps close it */
  try {
    let now = now0; const H = PAPER.intervalMin * 60; io.clock = now;
    creditPot(l.pool, 60_000_000n); ok('routeShare credits the pot in USDC', paperView(l).potUsd === 60);
    let r = await paperTick(l, { io, now, kick: true }); let v = paperView(l);
    ok('tick 1 burns the pot once it is worth it: one Solana transaction with the cctp-forward hook to the deposit address on HyperCore', /bridged \$60/.test(r.action) && v.inFlightUsd === 60 && v.potUsd === 0 && io.calls.some(c => c[0] === 'bridgeIn' && c[3] === v.depositAddress));
    ok('nothing opens before the deposit is swept', v.open.length === 0 && !io.calls.some(c => c[0] === 'open'));
    io.tick(); now += H; io.clock = now; r = await paperTick(l, { io, now }); v = paperView(l);
    ok('tick 2 sees the sweep (minus Circle\'s fee and the activation fee), registers the session key and opens a round', /deposit landed/.test(r.action) && /session key/.test(r.action) && /long \$/.test(r.action) && v.open.length === 1 && Math.abs(v.depositedUsd - (60 - PAPER.bridgeFeeUsd - 1)) < 0.011);
    ok('the venue was down for the first name claim; the lane keeps the account trading and asks again later', !v.leaderboardName && v.nameStatus === 'retrying' && io.calls.filter(c => c[0] === 'setName').length === 1);
    ok('the round risks half the balance at 500x, never under the $10,000 notional', v.open[0].marginUsd * 500 >= 10_000 && v.open[0].marginUsd >= 10 && v.open[0].intentId);
    ok('the all-time counters started with the first open: one position, its notional margin × leverage', v.opens === 1 && Math.abs(v.volumeUsd - v.open[0].marginUsd * 500) < 1e-6 && v.busts === 0 && v.countersAt === now0); /* 📊 ui.281 */
    io.tick(); now += H; io.clock = now; r = await paperTick(l, { io, now }); v = paperView(l);
    ok('tick 3 closes it, books the loss, stakes the minted $PAPER, opens the other way', v.losses === 1 && v.paperMinted > 0 && v.paperStaked === v.paperMinted && v.open[0].isLong === false);
    ok('the loss is 100 $PAPER per dollar in the fake, and the Stake carried the venue\'s 1,000 minimum', Math.abs(v.paperMinted - v.lossUsd * 100) < 1e-6 && v.paperStaked >= 1000);
    io.tick(); now += H; io.clock = now; r = await paperTick(l, { io, now }); v = paperView(l); ok('tick 4 books the win and keeps trading with it', v.wins === 1 && v.winUsd > 0 && v.dividendsUsd === 0);
    io.tick(); now += H; io.clock = now; r = await paperTick(l, { io, now }); v = paperView(l); ok('tick 5 books the bust and, three hours after the refusal, claims the name', v.losses === 2 && v.history.some(h => h.action === 'busted') && /named ember\.SMOKE/.test(r.action));
    ok('the counters follow the rounds: every booked round and the position riding was an open, the bust is counted', v.opens === v.rounds + v.open.length && v.busts === 1 && v.volumeUsd >= v.rounds * 10_000); /* 📊 ui.281 */
    ok(`the account is named on the venue's leaderboard: ${v.leaderboardName}`, v.leaderboardName === 'ember.SMOKE' && v.nameStatus === 'set' && v.wantedName === 'ember.SMOKE' && io.calls.filter(c => c[0] === 'setName').length === 2);
    for (let i = 0; i < 12 && paperView(l).paidUsd === 0; i++) { io.tick(); now += H; io.clock = now; r = await paperTick(l, { io, now }); }
    v = paperView(l); const C = k => io.calls.filter(c => c[0] === k);
    ok('the staking dividends reach the venue\'s minimum plus the fees, are claimed and withdrawn on the hyperevm route (the first withdrawal carries the 1 USDC activation)', v.withdrawnUsd >= 11 && C('withdraw').length >= 1 && C('withdraw')[0][3] === 1);
    ok('the USDC reaches the coin\'s HyperEVM address, the platform gas wallet tops up HYPE once, the coin bridges it home, the holders are paid', v.paidUsd > 0 && C('fundGas').length === 1 && C('bridgeOut').length >= 1 && C('payHolders').length >= 1);
    ok('every intent went out in order: register, open, close, stake, claim, withdraw', ['registerSessionKey', 'open', 'close', 'stake', 'claim', 'withdraw'].every(k => C(k).length));
    ok('the coin page can show the account, the deposit address, the name and the explorer link', v.account && v.depositAddress && v.leaderboardName && v.explorerUrl.includes(v.account));
    ok('the lane never threw into the keeper', !v.lastError);
    /* 🏭 ui.313: the tap closes (PAPER_CLAIM_USDC unset, the default). The rounds go on, every minted $PAPER is still staked, and the rewards stay on the venue. */
    delete process.env.PAPER_CLAIM_USDC; const claims0 = C('claim').length, withdraws0 = C('withdraw').length, paid0 = v.paidUsd, staked0 = v.paperStaked;
    io.tick(); now += H; io.clock = now; r = await paperTick(l, { io, now }); const paid1 = paperView(l).paidUsd; /* the withdrawal already on its way home is seen through, once */
    for (let i = 0; i < 3; i++) { io.tick(); now += H; io.clock = now; r = await paperTick(l, { io, now }); }
    v = paperView(l);
    ok('tap closed: what was already on its way home still lands and pays, then nothing is claimed, withdrawn or paid any more; the stash stays staked', v.accumulate === true && paid1 >= paid0 && v.paidUsd === paid1 && C('claim').length === claims0 && C('withdraw').length === withdraws0 && v.paperStaked >= staked0 && v.paperUnstaked < PAPER.minStakePaper && !v.lastError);
    ok('the rewards accumulate on the venue, uncollected (four ticks of the fake\'s 2% a tick), and the coin page can say so', v.pendingRewardUsd >= v.paperStaked * 0.02 * 4 - 1e-6);
    const hand = await paperStakeAll({ io, go: true, launches: [l], now }); const h = hand.coins[0];
    ok('stake-all reads the account and stakes what sits unstaked at or over the venue minimum, reporting the rest', hand.accumulate === true && h.pendingUsd === v.pendingRewardUsd && (h.unstaked >= PAPER.minStakePaper ? h.staked === h.unstaked && /^staked /.test(h.did) : /nothing unstaked|under the venue/.test(h.did)) && !h.error);
    return { ok: true, steps, view: v, calls: io.calls.length };
  } finally { if (savedTap === undefined) delete process.env.PAPER_CLAIM_USDC; else process.env.PAPER_CLAIM_USDC = savedTap; if (saved === undefined) delete process.env.SOLANA_MODES_FILE; else process.env.SOLANA_MODES_FILE = saved; LG.flushLedger(); if (savedL === undefined) delete process.env.SOLANA_PAYOUTS_FILE; else process.env.SOLANA_PAYOUTS_FILE = savedL; LG._resetLedgerCache(); try { fsP.rmSync(dir, { recursive: true, force: true }); } catch {} }
}
