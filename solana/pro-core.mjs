// ⛏ DLMM PRO modules, the pure part: policy numbers, tick arithmetic, what a round places where, and the book a coin keeps. No chain, no SDK,
// no clock of its own: everything here is a function of its arguments, so the tests can walk every branch and a browser could re-run it.
//
// Meteora DLMM Pro (program dPro1D5wiqnGMH8vMDG23jh35btTHoWdyqXjqkqxe8n, its SDK in public beta since November 2026) is a tick-based concentrated
// liquidity AMM with on-chain limit orders. A tick is 0.01% in price (P = 1.0001^tick, in atoms of token Y per atom of token X); a pool only
// uses the ticks that are multiples of its tick spacing. Every Ember Pro pool is the coin (X) against wrapped SOL (Y), so a price here is
// always LAMPORTS PER COIN ATOM and "under the price" always means a lower tick.
//
//   🧱 The Wall   the creator side becomes limit BIDS laddered under the price. A seller who reaches a rung is filled at that rung's exact
//                 price, in their own transaction, no keeper involved. A BID NEVER MOVES UP: when the wall bought, the keeper burns what it
//                 bought and puts what is left back on the same ticks, and new fees add bids under the price of the round they arrive in.
//                 The SOL never leaves the wall except by buying the coin.
//   ⛰ Bedrock    the creator side becomes concentrated LIQUIDITY in the band just under the price, locked permanently. It buys every dip
//                 that reaches it and sells again on the way back up, and the fees it earns go back into the band under the price.
//   🌾 Farm       the creator side is streamed, one day at a time, to whoever provides liquidity in range on the coin's Pro pool (the pool's
//                 creator reward slot). What a day emits while nobody is in range comes back and joins the next day.
//   🏰 Citadel    all three on one coin: half to the wall, three tenths to the bedrock, a fifth to the farm.
export const PRO_MODES = ['wall', 'bedrock', 'farm', 'citadel'];
export const isProMode = m => PRO_MODES.includes(String(m || ''));
/** The engines a module runs, in the order a round runs them. Pure. */
export const enginesOf = mode => (mode === 'citadel' ? ['wall', 'bedrock', 'farm'] : isProMode(mode) ? [mode] : []);
export const PRO_LABELS = { wall: 'The Wall', bedrock: 'Bedrock', farm: 'Farm', citadel: 'Citadel' };
export const PRO_EMOJI = { wall: '🧱', bedrock: '⛰', farm: '🌾', citadel: '🏰' };
/** 🟣 Why a module cannot run on a coin that lives in a Meteora DLMM Pro launch pool ('' when it can, and for every coin on a curve). Said at the
 *  launch (dbc.mjs prepareDlmmLaunch) and asked again wherever a coin's module can change afterwards: the Council's vote, an admin's override,
 *  set-mode. Pure. */
export function dlmmModeRule(l, mode) {
  if (l?.engine !== 'dlmm') return ''; const m = String(mode || '');
  if (m === 'deep' || m === 'lp') return `${m === 'deep' ? 'Deep Pool' : 'LP rewards'} is built on the DAMM v2 pool a curve graduated into, which a coin launched on Meteora DLMM Pro never has (it graduates inside its own pool): pick another module.`;
  if (isProMode(m) && String(l.quoteMint || '') === 'So11111111111111111111111111111111111111112') return `${PRO_LABELS[m] || m} keeps its own DLMM Pro book of the coin against SOL, and this coin's launch pool already is that pool: pick another module.`;
  return '';
}

const int = (v, d) => { const n = Math.round(Number(v)); return v === undefined || v === null || v === '' || !Number.isFinite(n) ? d : n; };
const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n));
const sol = v => BigInt(Math.round(Number(v) * 1e9));
const envSol = (name, d, lo, hi) => { const n = Number(process.env[name]); return sol(clamp(Number.isFinite(n) && n > 0 ? n : d, lo, hi)); };

export const PRO_POLICY = {
  /** Every Ember Pro pool: one usable tick per 1% of price, a 0.5% base fee with Meteora's volatility surcharge on top (at most a fifth of the
   *  base), fees always taken in SOL. Fixed when the pool is created and for good: a pool cannot be re-configured. */
  tickSpacing: 100, feeBps: 50,
  wall: {
    /** Rungs of the ladder, one per tick spacing (1%): 12 rungs reach about 12% under the price. A limit order holds 25 ticks at most. */
    get rungs() { return clamp(int(process.env.SOLANA_PRO_WALL_RUNGS, 12), 1, 25); },
    /** Usable ticks left free between the price and the top rung. 1 keeps the top bid 1 to 2% under the price, so a price read a few seconds
     *  late cannot put a bid above the market; 0 puts it within 1%. */
    get gap() { return clamp(int(process.env.SOLANA_PRO_WALL_GAP, 1), 0, 10); },
    /** A wall is not stood up for less than this (order rent, network fees and a rung worth filling). */
    get minLamports() { return envSol('SOLANA_PRO_WALL_MIN_SOL', 0.03, 0.01, 10); },
    minRungLamports: 2_000_000n,
    /** A BID NEVER MOVES UP. A wall that follows the price is a wall that can be lifted: whoever pushes the coin's own market up for as long as the
     *  price guard needs is followed by the bids, sells into them above the fair price, and is followed again by whatever is put back. So SOL that
     *  stands as a bid at a tick stays at that tick until somebody sells into it. New fees add bids under the price of the round they arrive in
     *  (and, when they had to wait, not above the lowest price a round acted on since). As a coin climbs, its older bids become a floor beneath it;
     *  when it falls, they buy. A pump can then only ever reach the fees that arrive while it lasts. One order holds 25 ticks: when the bids need
     *  more, the two closest rungs are merged into the lower one, the deepest pair first, so money only ever moves down.
     *  AND IT IS NOT PUT BACK LOWER EITHER. A wall comes down for a moment whenever it bought or takes new fees in, and a pool with no bids in it
     *  can be moved by anyone for a network fee (an order of one's own far below, a sale into it). The program takes no bid above the pool's own
     *  price, so a wall put back "where the program allows" would be put back wherever somebody had just moved that price to, for good. So what
     *  stood goes back on its own ticks or it waits: the keeper brings the pool's price back up to the highest bid that stood, what is offered on
     *  the way at or under a bid's own price is bought by that bid's money (it would have been, had the bid been standing), and nothing is ever
     *  moved down to a price somebody else chose.
     *  NEW MONEY BUYS WHAT IS CHEAPER FIRST. When the pool's own price is under the price the round acts on because somebody's offers or liquidity
     *  stand in between, the new money does not stand under that stale price (it would stay there for good): it buys those offers, a usable tick
     *  or more under the price the round acts on, and what it buys is burned. Only what is left stands as bids. */
    minTopUpLamports: 8_000_000n, /* new fees join the wall once they are worth two transactions */
    /** A wall that bought is taken down, its coins burned and what is left put back: three or four transactions, paid out of its lowest bid. A sale
     *  of a few atoms into the top bid every round would make it pay that every round. So what a wall bought is collected once it is worth this,
     *  with the next new fees, or after `collectAfterS` at the latest: a seller who wants the wall worked has to sell it something. */
    minCollectLamports: 2_000_000n, collectAfterS: 21_600,
  },
  bedrock: {
    /** A band is ten usable ticks wide (about 10.5% in price). The round deposits into the band that lies entirely under the price. */
    bandTicks: 1000, maxSlots: 45,
    get minLamports() { return envSol('SOLANA_PRO_BEDROCK_MIN_SOL', 0.02, 0.005, 10); },
  },
  farm: {
    /** One emission is one day, the shortest the program allows. It starts two minutes after it is funded so that the day is not cut short by
     *  the time the transaction takes to land. */
    seconds: 86_400, startDelayS: 120,
    get minLamports() { return envSol('SOLANA_PRO_FARM_MIN_SOL', 0.01, 0.005, 100); },
    /** THE SIZE OF A DAY. The program pays a day's stream to whatever liquidity is in range, second by second, pro rata: with nobody else there, a
     *  position of a few lamports takes all of it. So a day never pays more than this share of what the liquidity in range holds in the price's own
     *  usable tick (10%: about 1% a day for a position 10% wide each side). And the liquidity that counts is the one the CHAIN says was there: the
     *  pool's own reward counter gives the time-weighted liquidity of the day that just ended, which nobody can fake by showing up for a moment. */
    get dayCapPct() { const n = Number(process.env.SOLANA_PRO_FARM_DAY_CAP_PCT); return clamp(Number.isFinite(n) && n > 0 ? n : 10, 0.5, 100); },
    /** With no finished day to go by (the first day, or after a pause), a day is a small one: the most a liquidity that leaves again can take. */
    get probeLamports() { return envSol('SOLANA_PRO_FARM_PROBE_SOL', 0.05, 0.005, 5); },
    /** A finished day counts as "what was really there" for the next one when it ended at most this long ago. */
    truthMaxAgeS: 129_600,
  },
  citadel: { wallBps: 5000, bedrockBps: 3000, farmBps: 2000 },
  guard: {
    /** THE PRICE GUARD. A round never acts on the price of the moment: it acts on the LOWEST price the keeper has seen over this window, the
     *  price of the moment included. A bid placed under a price that was pumped for one block is a gift to whoever pumped it; a price has to
     *  stay up for the whole window before NEW bids or a new band stand under it. Down, the round's price follows at once. What already stands
     *  does not follow it anywhere. */
    get windowS() { return clamp(int(process.env.SOLANA_PRO_GUARD_MINUTES, 45), 5, 720) * 60; },
    /** One price is written down per coin at most this often, however often the keeper visits. */
    everyS: 120,
    /** The watch counts as unbroken when no two prices on record are further apart than this (a quiet coin is visited once a slot, a traded one every
     *  tick). After a longer silence (a restart, a parked coin) a round follows the price down and not up until a whole window is on record again. */
    get gapS() { return Math.max(1500, int(process.env.SOLANA_PRO_MINUTES || process.env.SOLANA_MODULE_MINUTES, 15) * 60 + 600); },
    /** However long a price has stayed up, a round follows it up by this much at most (25% by default): a price source that is wrong for an
     *  hour puts a round's new money one step too high, not all the way. */
    get maxRiseTicks() { const n = Number(process.env.SOLANA_PRO_GUARD_MAX_RISE_PCT); return Math.floor(Math.log(1 + clamp(Number.isFinite(n) && n > 0 ? n : 25, 1, 400) / 100) / Math.log(1.0001)); },
  },
  /** The coin the keeper buys once per pool, in USD: a launch pool can only be created by a wallet that holds both tokens, and moving an
   *  empty pool's price up to the market takes a few atoms of the coin. */
  get dustUsd() { const n = Number(process.env.SOLANA_PRO_DUST_USD); return clamp(Number.isFinite(n) && n > 0 ? n : 0.25, 0.05, 5); },
  dustAtoms: 1000n,
  /** Moving the pool's price to the price a round acts on is done with an order of the keeper's own at that price and a trade into it. The trade never
   *  spends more than this, and never more than the keeper's own order can take: it ends inside that order, whatever else stands in the book. */
  syncMaxLamports: 2_000_000n,
  /** Orders use a small ring of NFT addresses per pool (a closed order frees its address), so every order this key ever opened on a pool is found
   *  again by reading the ring, whatever the book remembers. Positions are never closed: they are numbered on and the first few are read. */
  ring: { wall: 8, sync: 4 }, positionsScan: 16,
  /** The pool's price is brought up to the market when it lags by more than this many usable ticks. */
  syncTicks: 1,
  logKeep: 32,
};

// ---- ticks and prices -------------------------------------------------------------------------------------------------------------------
export const MIN_TICK = -443636, MAX_TICK = 443636;
const LOG_TICK = Math.log(1.0001);
/** The tick whose price is at or just under `price` (lamports per coin atom). Pure. */
export function tickOfPrice(price) { const p = Number(price); if (!(p > 0) || !Number.isFinite(p)) throw new Error(`not a price: ${price}`); return clamp(Math.floor(Math.log(p) / LOG_TICK + 1e-9), MIN_TICK, MAX_TICK); }
export const priceOfTick = tick => Math.exp(Number(tick) * LOG_TICK);
/** SOL per whole coin at a tick. */
export const solPerCoin = (tick, coinDecimals = 6) => priceOfTick(tick) * 10 ** coinDecimals / 1e9;
/** The tick of a price given in SOL per whole coin. */
export const tickOfSolPrice = (solPrice, coinDecimals = 6) => tickOfPrice(Number(solPrice) * 1e9 / 10 ** coinDecimals);
export const alignDown = (tick, spacing = PRO_POLICY.tickSpacing) => Math.floor(Number(tick) / spacing) * spacing;
/** How far a tick is from another, in percent of price (negative: under). */
export const pctBetween = (tick, from) => (Math.exp((Number(tick) - Number(from)) * LOG_TICK) - 1) * 100;

// ---- the price guard -------------------------------------------------------------------------------------------------------------------
/** Write down a price the keeper saw: `samples` is the coin's list of { t, k } (unix seconds, tick), newest last. Inside `everyS` of the last one
 *  only a LOWER price replaces it, so a dip between two samples is never lost and a spike never raises one. Returns the new list (pure) and
 *  whether it changed. */
export function noteTick(samples, { now, tick, everyS = PRO_POLICY.guard.everyS, windowS = PRO_POLICY.guard.windowS }) {
  const k = Math.round(Number(tick)); const t = Math.floor(Number(now)); const list = (Array.isArray(samples) ? samples : []).filter(s => Number.isFinite(Number(s?.t)) && Number.isFinite(Number(s?.k)) && Number(s.t) > t - 2 * windowS && Number(s.t) <= t);
  if (!Number.isFinite(k) || !Number.isFinite(t)) return { samples: list, changed: list.length !== (samples || []).length };
  const last = list[list.length - 1];
  if (last && t - Number(last.t) < everyS) { if (k < Number(last.k)) return { samples: [...list.slice(0, -1), { t: Number(last.t), k }], changed: true }; return { samples: list, changed: list.length !== (samples || []).length }; }
  return { samples: [...list, { t, k }].slice(-400), changed: true };
}
/** The tick a round may act on: the lowest of `tick` (the price right now) and every price written down over the last `windowS` seconds, the last
 *  one from before the window included (that was the price when the window began). `covered` says the watch is whole: it began before the window
 *  did and was never silent for longer than `gapS`. A coin's first round waits for a covered window; a later round without one follows the price
 *  down and never up (`last` is the tick its previous round acted on); with one it goes above `last` by one step at most. Pure. */
export function guardedTick(samples, { now, tick, last = null, windowS = PRO_POLICY.guard.windowS, gapS = PRO_POLICY.guard.gapS, maxRiseTicks = PRO_POLICY.guard.maxRiseTicks }) {
  const t = Number(now); const all = (Array.isArray(samples) ? samples : []).filter(s => Number.isFinite(Number(s?.t)) && Number.isFinite(Number(s?.k)) && Number(s.t) <= t).sort((a, b) => Number(a.t) - Number(b.t));
  const inWin = all.filter(s => Number(s.t) >= t - windowS); const anchor = [...all].reverse().find(s => Number(s.t) < t - windowS) || null; /* the price when the window began */
  const chain = [...(anchor ? [anchor] : []), ...inWin]; let gap = 0; for (let i = 1; i < chain.length; i++) gap = Math.max(gap, Number(chain[i].t) - Number(chain[i - 1].t)); if (chain.length) gap = Math.max(gap, t - Number(chain[chain.length - 1].t));
  const covered = Boolean(anchor) && gap <= gapS; const low = Math.min(Number(tick), ...chain.map(s => Number(s.k)));
  const prev = last === null || last === undefined || !Number.isFinite(Number(last)) ? null : Number(last);
  const out = prev === null ? low : Math.min(low, covered ? prev + maxRiseTicks : prev); const oldest = chain.length ? Number(chain[0].t) : t;
  return { tick: out, ok: covered || prev !== null, now: Number(tick), low, seasoned: covered, covered, watchedS: t - oldest, gapS: gap, samples: chain.length, held: out < Number(tick) };
}

// ---- 🧱 the wall -------------------------------------------------------------------------------------------------------------------------
/** What is left on each rung of a wall after `coinRaw` atoms of the coin were sold into it. A seller walks the price down, so the highest rung is
 *  sold into first and each rung in full before the next, at its own price (1.0001^tick lamports per atom): the order's account does not say what
 *  is left on a tick, the coins it bought do. [{ id, lamports }] of the rungs that still hold something, ascending. What a partly sold rung keeps
 *  is rounded down: a lamport too few goes back as new money, never a lamport too many. Pure. */
export function restAfter(ticks, coinRaw) {
  let left = Number(big(coinRaw)); if (!(left > 0)) left = 0; const out = [];
  for (const t of [...(Array.isArray(ticks) ? ticks : [])].sort((a, b) => Number(b.id) - Number(a.id))) { const size = big(t.lamports); if (size <= 0n) continue; const price = priceOfTick(t.id);
    if (left > 0) { const room = Number(size) / price; if (left >= room) { left -= room; continue; } const paid = BigInt(Math.ceil(left * price)); left = 0; if (size > paid) out.push({ id: Number(t.id), lamports: size - paid }); continue; }
    out.push({ id: Number(t.id), lamports: size }); }
  return out.sort((a, b) => a.id - b.id);
}
/** What is left of a wall's rungs after `lamports` of their SOL bought coins some other way than by being sold into (an offer that stood at or
 *  under their own price while the wall was down): taken from the highest rung first, as a seller would have taken it. Ascending. Pure. */
export function spendFromTop(ticks, lamports) {
  let left = big(lamports); if (left < 0n) left = 0n; const out = [];
  for (const t of [...(Array.isArray(ticks) ? ticks : [])].sort((a, b) => Number(b.id) - Number(a.id))) { const size = big(t.lamports); if (size <= 0n) continue; if (left >= size) { left -= size; continue; } out.push({ id: Number(t.id), lamports: size - left }); left = 0n; }
  return out.sort((a, b) => a.id - b.id);
}
/** Bring a set of rungs within what one order holds and the program accepts. No rung above `maxBid` (a bid cannot stand above the pool's own price:
 *  one that would is moved DOWN to it); rungs on the same tick are added up; a rung smaller than `minRung` is folded into the next one down; and
 *  while there are more than `maxTicks`, the two closest rungs are merged into the lower of them, the deepest pair first. Money only ever moves
 *  down here. A lowest rung too small to be an order at all (`spill`) is handed back. Returns { ticks (ascending), spill }. Pure. */
export function mergeTicks(ticks, { maxTicks = 25, maxBid = null, minRung = PRO_POLICY.wall.minRungLamports } = {}) {
  const by = new Map(); const cap = maxBid === null || maxBid === undefined ? null : Number(maxBid);
  for (const t of Array.isArray(ticks) ? ticks : []) { const L = big(t.lamports); if (L <= 0n) continue; let id = Number(t.id); if (cap !== null && id > cap) id = cap; by.set(id, (by.get(id) || 0n) + L); }
  const list = [...by.entries()].map(([id, lamports]) => ({ id, lamports })).sort((a, b) => a.id - b.id); const M = BigInt(minRung); let spill = 0n;
  for (let i = list.length - 1; i >= 1; i--) if (list[i].lamports < M) { list[i - 1].lamports += list[i].lamports; list.splice(i, 1); }
  if (list.length && list[0].lamports < M / 20n) { spill = list[0].lamports; list.shift(); }
  while (list.length > Math.max(1, maxTicks)) { let at = 1, gap = Infinity; for (let i = 1; i < list.length; i++) { const g = list[i].id - list[i - 1].id; if (g < gap) { gap = g; at = i; } } list[at - 1].lamports += list[at].lamports; list.splice(at, 1); }
  return { ticks: list, spill };
}
/** Where a wall's money stands. `rest` is what stood until now ([{ id, lamports }]): it goes back on its own ticks, untouched, and when the pool's
 *  own price is under one of them there is no plan at all (`ok: false`): the engine brings that price back first, it never puts a bid lower
 *  because of where the pool's price happens to be. `fresh` is money
 *  that has not stood yet: it goes on up to `rungs` rungs, one per spacing, equal SOL on each (the top one takes the remainder), the highest `gap`
 *  usable ticks under the LOWEST of the pool's own price, the price the round acts on and `heldTick` (the lowest price a round acted on while this
 *  money waited: money that had to wait is not placed above where it could have stood then). Fewer rungs when the money would make them smaller
 *  than `minRung`. Ticks ascending, as the program wants them.
 *  Returns { ok, ticks, total, rest, fresh, freshRungs, top (the highest rung), bottom, freshTop, spill, why }. Pure. */
export function planWall({ rest = [], fresh = 0n, poolTick, marketTick, heldTick = null, spacing = PRO_POLICY.tickSpacing, rungs = PRO_POLICY.wall.rungs, gap = PRO_POLICY.wall.gap, minRung = PRO_POLICY.wall.minRungLamports, maxTicks = 25 }) {
  if (!Number.isFinite(Number(poolTick)) || !Number.isFinite(Number(marketTick))) throw new Error('planWall needs the pool tick and the market tick');
  const held = heldTick === null || heldTick === undefined || !Number.isFinite(Number(heldTick)) ? Infinity : Number(heldTick); const ref = Math.min(Number(poolTick), Number(marketTick), held);
  const maxBid = alignDown(Number(poolTick), spacing); const freshTop = alignDown(ref, spacing) - gap * spacing; const floor = Math.ceil(MIN_TICK / spacing) * spacing; const M = BigInt(minRung);
  const F = BigInt(fresh) > 0n ? BigInt(fresh) : 0n; const n = Math.max(0, Math.min(clamp(int(rungs, 12), 1, maxTicks), Number(F / M), Math.floor((freshTop - floor) / spacing) + 1)); const near = [];
  if (n >= 1) { const each = F / BigInt(n), rem = F - each * BigInt(n); for (let i = n - 1; i >= 0; i--) near.push({ id: freshTop - i * spacing, lamports: each + (i === 0 ? rem : 0n) }); }
  const old = (Array.isArray(rest) ? rest : []).map(t => ({ id: Number(t.id), lamports: big(t.lamports) })).filter(t => t.lamports > 0n); const R = old.reduce((a, t) => a + t.lamports, 0n);
  if (old.some(t => t.id > maxBid)) return { ok: false, why: 'the pool\'s own price is under a bid that stood: it is brought back up first, the bid is not put back lower', ticks: [], total: 0n, rest: 0n, fresh: 0n, freshRungs: 0, top: freshTop, bottom: freshTop, freshTop, spill: 0n, under: true };
  const m = mergeTicks([...old, ...near], { maxTicks, maxBid, minRung: M }); const total = m.ticks.reduce((a, t) => a + t.lamports, 0n);
  if (!m.ticks.length) return { ok: false, why: F < M && R <= 0n ? 'the money is smaller than one rung' : 'no usable tick under the price', ticks: [], total: 0n, rest: 0n, fresh: 0n, freshRungs: 0, top: freshTop, bottom: freshTop, freshTop, spill: m.spill };
  return { ok: true, ticks: m.ticks, total, rest: R, fresh: n >= 1 ? F : 0n, freshRungs: n, top: m.ticks[m.ticks.length - 1].id, bottom: m.ticks[0].id, freshTop, spill: m.spill, why: '' };
}
/** A wall out of `have` lamports of budget: what stood (`rest`) goes back, the order's rent (it grows with the ticks, `rentOf(n)`; all of it comes
 *  back when the order is closed) and `extra` (the rent of tick arrays new rungs may be the first to use) come off the new money, and the new
 *  money stands on as many new rungs as its rent allows: the rent of the rungs it adds may take a quarter of it at most, so small money stands on
 *  few rungs and a very small top-up waits. When the budget does not even cover what stood plus its rent (network fees were paid in between),
 *  the LOWEST rung gives way by that much. `maxFresh` caps the new money (0: none
 *  of it stands this round). Returns planWall's result plus { rent, waits } (`waits`: new money that was not placed). Pure. */
export function sizeWall({ have, rest = [], rentOf, extra = 0n, rungs = PRO_POLICY.wall.rungs, maxTicks = 25, minRung = PRO_POLICY.wall.minRungLamports, maxFresh = null, ...where }) {
  const H = BigInt(have); let old = (Array.isArray(rest) ? rest : []).map(t => ({ id: Number(t.id), lamports: big(t.lamports) })).filter(t => t.lamports > 0n).sort((a, b) => a.id - b.id);
  const sum = list => list.reduce((a, t) => a + t.lamports, 0n); const base = n => (n > 0 ? BigInt(rentOf(n)) : 0n); const X = BigInt(extra); const want = clamp(int(rungs, 12), 1, 25);
  let short = sum(old) + base(old.length) - H; /* what stood no longer fits: the lowest rungs give way first. `extra` is not asked of it: the ticks it stood on are paid for */
  while (short > 0n && old.length) { if (old[0].lamports > short) { old[0] = { ...old[0], lamports: old[0].lamports - short }; short = 0n; } else { short -= old[0].lamports; old = old.slice(1); short = sum(old) + base(old.length) - H; } }
  const R = sum(old); const room = H - R - base(old.length) - X; const avail = maxFresh !== null && maxFresh !== undefined && BigInt(maxFresh) < room ? (BigInt(maxFresh) > 0n ? BigInt(maxFresh) : 0n) : room; /* `maxFresh` 0: new money stays out (the pool's price is not where it could stand) */ let n = 0, bids = 0n;
  for (let k = Math.min(want, Math.max(1, maxTicks)); k >= 1; k--) { const add = BigInt(rentOf(old.length + k)) - base(old.length); if (add * 4n <= avail || (k === 1 && !old.length)) { const b = avail - add; if (b >= BigInt(minRung)) { n = k; bids = b; } break; } }
  let plan = planWall({ ...where, rest: old, fresh: bids, rungs: Math.max(1, n), maxTicks, minRung });
  /* rungs that fell on ticks that already stood, or were merged, lock no rent of their own: that money stands too */
  if (plan.ok && plan.freshRungs >= 1) { const exact = BigInt(rentOf(plan.ticks.length)); const assumed = BigInt(rentOf(old.length + n)); if (exact < assumed) plan = planWall({ ...where, rest: old, fresh: bids + (assumed - exact), rungs: plan.freshRungs /* the same rungs: the count cannot grow */, maxTicks, minRung }); }
  const rent = plan.ok ? BigInt(rentOf(plan.ticks.length)) : 0n; const waits = room > 0n && !(plan.ok && plan.fresh > 0n) ? room : 0n;
  return { ...plan, rent, waits };
}
/** Whether a standing wall is taken down and stood up again this round: it bought something worth collecting (the coins are burned; a sale of
 *  less than `minCollect` waits for the next one, for new fees, or `collectAfterS`), or enough new money arrived to be worth two transactions.
 *  Never because the price moved: a bid stays where it is. Pure. */
export function wallMoves({ wall, filledRaw = 0n, fresh = 0n, now = 0, minTopUp = PRO_POLICY.wall.minTopUpLamports, minCollect = PRO_POLICY.wall.minCollectLamports, collectAfterS = PRO_POLICY.wall.collectAfterS }) {
  if (!wall) return { move: true, why: 'no wall standing' };
  if (BigInt(filledRaw) > 0n && (fillCost(wall.ticks, filledRaw) >= BigInt(minCollect) || Number(now) - Number(wall.at || 0) >= Number(collectAfterS))) return { move: true, why: 'the wall bought' };
  if (BigInt(fresh) >= BigInt(minTopUp)) return { move: true, why: 'new fees' };
  return { move: false, why: 'standing' };
}

// ---- ⛰ bedrock --------------------------------------------------------------------------------------------------------------------------
/** The band that lies entirely under a tick: [lower, upper) with upper at or under the tick. Liquidity there is SOL only. Pure. */
export function bandUnder(tick, band = PRO_POLICY.bedrock.bandTicks) { const upper = Math.floor(Number(tick) / band) * band; const lower = upper - band; if (lower < Math.ceil(MIN_TICK / band) * band) throw new Error('no band under this price'); return { lower, upper }; }
export const sameBand = (a, b) => Boolean(a && b) && Number(a.lower) === Number(b.lower) && Number(a.upper) === Number(b.upper);

// ---- 🌾 the farm -------------------------------------------------------------------------------------------------------------------------
export const Q64 = 1n << 64n;
/** One day of emission for `lamports`: the Q64.64 rate and the amount the program will take for it (never more than was given). Pure. */
export function planEmission({ lamports, now, seconds = PRO_POLICY.farm.seconds, delay = PRO_POLICY.farm.startDelayS }) {
  const L = BigInt(lamports); if (L <= 0n) throw new Error('nothing to emit'); const s = BigInt(seconds); const rate = L * Q64 / s; if (rate <= 0n) throw new Error('too little to emit over a day');
  const take = (rate * s + Q64 - 1n) / Q64; const openTime = Number(now) + delay;
  return { openTime, endTime: openTime + Number(seconds), emissionPerSecond: rate, maxAmount: take > L ? L : take, perDayLamports: rate * 86_400n / Q64 };
}
/** What `liquidity` holds in the usable tick the price is in, in lamports, as if the price stood at the top of that tick (so all of it is SOL):
 *  L * (sqrt(P_upper) - sqrt(P_lower)). The measure a day's stream is capped against. Pure (floats: it sizes a cap, it moves no money). */
export function tickValue(liquidity, tick, spacing = PRO_POLICY.tickSpacing) {
  const L = Number(big(liquidity)); if (!(L > 0)) return 0n; const a = alignDown(tick, spacing); const v = L * (Math.exp((a + spacing) / 2 * LOG_TICK) - Math.exp(a / 2 * LOG_TICK)); return Number.isFinite(v) && v > 0 ? BigInt(Math.floor(v)) : 0n;
}
/** The time-weighted (harmonic) liquidity that was in range over an emission, read back from the pool's own reward counter: the counter grows by
 *  rate * dt / L, so over the seconds somebody was in range L = rate * seconds / growth. `returnedLamports` is what the day paid to nobody (it came
 *  back): those seconds are not counted. A position that was there all day earned exactly growth * its liquidity; one that showed up for a
 *  moment barely moves the result. 0n when nobody was in range at all. Pure, BigInt. */
export function harmonicLiquidity({ rate, openTime, endTime, growth0, growth1, returnedLamports = 0n }) {
  const r = big(rate); const span = BigInt(Math.max(0, Number(endTime) - Number(openTime))); if (r <= 0n || span <= 0n) return 0n;
  const M = 1n << 128n; const dG = ((big(growth1) - big(growth0)) % M + M) % M; if (dG <= 0n) return 0n;
  let empty = (big(returnedLamports) > 0n ? big(returnedLamports) : 0n) * Q64 / r; if (empty > span) empty = span; return r * (span - empty) / dG;
}
/** How big the next day may be. `budget` what the farm can spend, `liquidity` what is in range right now, `truth` the last finished day
 *  ({ at, liquidity, ref }: when it ended, the harmonic liquidity the chain reports for it, the liquidity it had been sized on), `trust`
 *  ({ strikes, until }). A day is `dayCapPct` of what the counted liquidity holds in the price's tick, at most. The counted liquidity is the
 *  lower of now and the last day's truth; with no recent truth the day is a probe, a small one, and after a day that was taken by liquidity
 *  which did not stay (its truth under a quarter of what it was sized on) probes pause, twice as long each time. Pure.
 *  Returns { ok, lamports, ref, probe, cap, why }. */
export function planFarmDay({ budget, now, liquidity, tick, spacing = PRO_POLICY.tickSpacing, truth = null, trust = null, minLamports = PRO_POLICY.farm.minLamports, dayCapPct = PRO_POLICY.farm.dayCapPct, probeLamports = PRO_POLICY.farm.probeLamports, truthMaxAgeS = PRO_POLICY.farm.truthMaxAgeS }) {
  const B = big(budget); const L = big(liquidity); const recent = Boolean(truth) && big(truth.liquidity) > 0n && Number(now) - Number(truth.at || 0) <= truthMaxAgeS; const probe = !recent; /* a day nobody was in range for says nothing about who will be */
  if (probe && Number(trust?.until || 0) > Number(now)) return { ok: false, lamports: 0n, ref: 0n, probe, cap: 0n, why: `the last day was taken by liquidity that did not stay: the next small day is tried on ${new Date(Number(trust.until) * 1000).toISOString().slice(0, 16)}Z` };
  const ref = recent && big(truth.liquidity) < L ? big(truth.liquidity) : L; let cap = tickValue(ref, tick, spacing) * BigInt(Math.round(dayCapPct * 100)) / 10_000n; if (probe && cap > big(probeLamports)) cap = big(probeLamports);
  const lamports = B < cap ? B : cap;
  if (lamports < big(minLamports)) return { ok: false, lamports, ref, probe, cap, why: B < big(minLamports) ? `the farm budget holds ${(Number(B) / 1e9).toFixed(4)} SOL, a day needs ${(Number(big(minLamports)) / 1e9).toFixed(4)}` : ref <= 0n ? 'nobody provides liquidity in range yet: the stream waits for them' : `the liquidity in range is thin: a day pays ${dayCapPct}% of what it holds in the price's tick at most, and that is under a day's minimum` };
  return { ok: true, lamports, ref, probe, cap, why: '' };
}
/** What a finished day says about the liquidity it was sized on: { strikes, until } for the next probe. Pure. */
export function farmVerdict({ truthLiquidity, ref, trust = null, now }) {
  const strikes = Number(trust?.strikes || 0); const T = big(truthLiquidity); if (T <= 0n) return { strikes, until: Number(trust?.until || 0), betrayed: false }; /* nobody was in range: the day came back, nothing was taken */
  if (big(ref) <= 0n || T * 4n >= big(ref)) return { strikes: 0, until: 0, betrayed: false };
  const n = Math.min(strikes + 1, 6); return { strikes: n, until: Number(now) + 86_400 * 2 ** (n - 1), betrayed: true };
}
/** Whether the creator reward slot can take a new emission: never funded, or its last one is over. Pure. */
export const farmIdle = (farm, now) => !farm || !Number(farm.endTime) || Number(now) > Number(farm.endTime);

// ---- 🏰 the split -----------------------------------------------------------------------------------------------------------------------
/** How a module shares new lamports among its engines. Citadel's farm takes what the two floors leave, so nothing is lost to rounding. Pure. */
export function splitBudget(mode, lamports) {
  const L = BigInt(lamports); const none = { wall: 0n, bedrock: 0n, farm: 0n }; if (L <= 0n || !isProMode(mode)) return none;
  if (mode !== 'citadel') return { ...none, [mode]: L };
  const wall = L * BigInt(PRO_POLICY.citadel.wallBps) / 10_000n, bedrock = L * BigInt(PRO_POLICY.citadel.bedrockBps) / 10_000n; return { wall, bedrock, farm: L - wall - bedrock };
}

// ---- the book ---------------------------------------------------------------------------------------------------------------------------
// One per coin, kept in the coin's module state. `budget` is SOL in the platform wallet that belongs to this coin's engines and is not placed
// yet; what stands in orders, bands and the reward vault is on chain, at addresses the book names. `journal` is the one transaction in flight:
// its signature is written down BEFORE it is broadcast, so a restart can ask the chain what became of it instead of guessing.
export const ENGINES = ['wall', 'bedrock', 'farm'];
export function emptyBook() {
  return { v: 2, pool: '', poolAt: 0, ns: '', seqs: { wall: 0, bedrock: 0, sync: 0 }, dustRaw: '0', budget: { wall: '0', bedrock: '0', farm: '0' }, wall: null, wallRest: null /* what a wall that came down still held, tick by tick: it goes back on the same ticks */, held: { wall: null, bedrock: null } /* the lowest price a round acted on while an engine's money waited */, bedrock: null, farm: null, unburnedRaw: '0', journal: null, log: [],
    stats: { inLamports: '0', outLamports: '0', setupLamports: '0', otherLamports: '0', unexplainedLamports: '0', wall: { stood: 0, fills: 0, boughtRaw: '0', burnedRaw: '0', spentLamports: '0', lastFillAt: 0 }, bedrock: { lockedLamports: '0', feesLamports: '0', deposits: 0 }, farm: { fundedLamports: '0', returnedLamports: '0', days: 0 } } };
}
/** A book read back from the state file: missing fields filled in, nothing else touched. Pure. */
export function normalizeBook(b) { const e = emptyBook(); if (!b || typeof b !== 'object') return e; const old = Number.isInteger(b.seq) ? { wall: b.seq, bedrock: b.seq, sync: b.seq } : {}; /* v1 kept one counter for every kind */ return { ...e, ...b, seqs: { ...e.seqs, ...old, ...(b.seqs || {}) }, budget: { ...e.budget, ...(b.budget || {}) }, stats: { ...e.stats, ...(b.stats || {}), wall: { ...e.stats.wall, ...(b.stats?.wall || {}) }, bedrock: { ...e.stats.bedrock, ...(b.stats?.bedrock || {}) }, farm: { ...e.stats.farm, ...(b.stats?.farm || {}) } }, log: Array.isArray(b.log) ? b.log : [] }; }
const big = v => { try { return BigInt(v ?? 0); } catch { return 0n; } };
/** SOL the platform wallet holds for this coin's engines (not placed yet). Pure. */
export const budgetOf = book => ENGINES.reduce((a, e) => a + big(book?.budget?.[e]), 0n);
/** Add lamports (negative: spend) to one engine's budget. Returns the new value; throws when a spend would leave it under zero by more than
 *  `slack` (a transaction never costs more than it was simulated to, give or take the network fee). */
export function moveBudget(book, engine, delta, { slack = 20_000n } = {}) {
  if (!ENGINES.includes(engine)) throw new Error(`no such engine: ${engine}`); const next = big(book.budget[engine]) + BigInt(delta);
  if (next < -BigInt(slack)) throw new Error(`${engine} budget would go to ${next} lamports`); book.budget[engine] = next.toString(); return next;
}
/** The kinds of NFT a book mints, and the number its next one of a kind takes. An order's number walks a ring (PRO_POLICY.ring); a position's counts on. */
export const SEQ_KIND = { 'wall-open': 'wall', 'sync-ask': 'sync', 'bed-open': 'bedrock' };
export const seqOf = (book, kind) => { const n = Math.max(0, Math.floor(Number(book?.seqs?.[kind] ?? 0)) || 0); const ring = PRO_POLICY.ring[kind]; return ring ? n % ring : n; };
export const seqAfter = (kind, seq) => { const ring = PRO_POLICY.ring[kind]; return ring ? (Number(seq) + 1) % ring : Number(seq) + 1; };
export const addStat = (book, engine, key, delta) => { const s = engine ? book.stats[engine] : book.stats; s[key] = (big(s[key]) + BigInt(delta)).toString(); return s[key]; };
export function logLine(book, entry) { book.log = [...(book.log || []), entry].slice(-PRO_POLICY.logKeep); return book; }

// ---- what the site shows ------------------------------------------------------------------------------------------------------------------
const ui = (lamports, digits = 6) => Number((Number(big(lamports)) / 1e9).toFixed(digits));
/** The rungs of a standing wall for the coin page, the highest first: price in SOL per coin, how far under `tick` (the price), SOL on the rung
 *  (what was placed there: what a rung has bought since is known when the keeper next collects it). Pure. */
export function wallLevels(wall, { tick, coinDecimals = 6 } = {}) {
  if (!wall?.ticks?.length) return []; const ref = Number.isFinite(Number(tick)) ? Number(tick) : Number(wall.top);
  return [...wall.ticks].sort((a, b) => b.id - a.id).map(t => ({ tick: t.id, price: solPerCoin(t.id, coinDecimals), underPct: Number(pctBetween(t.id, ref).toFixed(2)), sol: ui(t.lamports) }));
}
/** The short summary a market row carries (no chain read): what each engine holds and has done. Pure. */
export function bookSummary(book0, mode, { now = 0, solUsd = 0 } = {}) {
  const book = normalizeBook(book0); const engines = enginesOf(mode); const has = e => engines.includes(e) || Boolean(book[e]); const w = book.stats.wall, f = book.stats.farm, r = book.stats.bedrock;
  const standing = book.wall ? book.wall.ticks.reduce((a, t) => a + big(t.lamports), 0n) : 0n; const down = !book.wall && Array.isArray(book.wallRest) ? book.wallRest.filter(t => big(t.lamports) > 0n) : []; /* a wall that is down for the moment: what goes back, and on how many ticks */
  return { pool: book.pool, ready: Boolean(book.pool), waitingSol: ui(budgetOf(book)), solUsd: Number(solUsd) || 0,
    ...(has('wall') ? { wall: { standingSol: ui(standing), rungs: book.wall?.ticks?.length || 0, ...(down.length ? { restSol: ui(down.reduce((a, t) => a + big(t.lamports), 0n)), restRungs: down.length } : {}), top: book.wall ? book.wall.top : null, bottom: book.wall ? book.wall.ticks[0]?.id ?? null : null, placedAt: Number(book.wall?.at || 0), burned: Number(big(w.burnedRaw)) / 1e6, bought: Number(big(w.boughtRaw)) / 1e6, spentSol: ui(w.spentLamports), fills: Number(w.fills || 0), stood: Number(w.stood || 0), lastFillAt: Number(w.lastFillAt || 0) } } : {}),
    ...(has('bedrock') ? { bedrock: { lockedSol: ui(r.lockedLamports), feesSol: ui(r.feesLamports), deposits: Number(r.deposits || 0), bands: book.bedrock?.bands?.length || 0, position: book.bedrock?.nft || '' } } : {}),
    ...(has('farm') ? { farm: { live: Boolean(book.farm && Number(book.farm.endTime) > Number(now) && Number(book.farm.openTime) <= Number(now)), probe: Boolean(book.farm?.probe), opensAt: Number(book.farm?.openTime || 0), endsAt: Number(book.farm?.endTime || 0), daySol: ui(book.farm?.lamports || 0), fundedSol: ui(f.fundedLamports), returnedSol: ui(f.returnedLamports), days: Number(f.days || 0) } } : {}) };
}

// ---- what a confirmed transaction does to the book ------------------------------------------------------------------------------------------
/** Write a confirmed step into the book: `j` is the journal entry that was saved before the transaction was broadcast (what it was, and what
 *  it creates), `m` is what the chain says it did to the platform wallet ({ lamports, coinRaw }, signed). The same function runs right after a
 *  transaction confirms and, after a restart, when the chain is asked what became of a signature. Mutates and returns the book. Pure otherwise. */
export function applyStep(book, j, m, { now = 0 } = {}) {
  const lamports = BigInt(m?.lamports || 0), coins = BigInt(m?.coinRaw || 0); const e = j.engine; const w = book.stats.wall;
  if (j.kind === 'fees-in') { /* the coin's pot, swapped into SOL: what arrived is shared the way the module shares it, and the pot is marked spent for the router to take off */
    const got = lamports > 0n ? lamports : 0n; const share = splitBudget(j.mode, got); for (const en of ENGINES) if (share[en] > 0n) moveBudget(book, en, share[en]); addStat(book, null, 'inLamports', got);
    book.potSpentRaw = (big(book.potSpentRaw) + big(j.potRaw)).toString(); if (book.journal && book.journal.sig === j.sig) book.journal = null;
    logLine(book, { at: now, engine: 'in', kind: j.kind, sig: j.sig, lamports: lamports.toString(), potRaw: String(j.potRaw || '0'), ...(m?.estimated ? { estimated: true } : {}) }); return book; }
  moveBudget(book, e, lamports, { slack: 1n << 62n }); /* the chain has already moved: it is written down whatever it says */
  if (Number.isInteger(j.seq) && SEQ_KIND[j.kind]) { const k = SEQ_KIND[j.kind]; book.seqs = { wall: 0, bedrock: 0, sync: 0, ...(book.seqs || {}) }; book.seqs[k] = PRO_POLICY.ring[k] ? seqAfter(k, j.seq) : Math.max(seqOf(book, k), j.seq + 1); }
  const other = v => addStat(book, null, 'otherLamports', v); /* network fees and rent that is not coming back: burns, price syncs, a position's accounts, a wall nobody sold into */
  const bought = raw => { if (raw > 0n) { book.unburnedRaw = (big(book.unburnedRaw) + raw).toString(); w.boughtRaw = (big(w.boughtRaw) + raw).toString(); w.fills = Number(w.fills || 0) + 1; w.lastFillAt = now; if (book.wall) { book.wall.gotRaw = (big(book.wall.gotRaw) + raw).toString(); book.wall.paidLamports = fillCost(book.wall.ticks, big(book.wall.gotRaw)).toString(); } } };
  /* A wall that comes down: what it cost and did not get back is what its bids paid for the coins (`spent`: the rungs that were sold into, at their own
     prices, never more than what is really gone) and, for the rest, network fees and the rent of a tick array it was the first to use (`other`). */
  /* A BID NEVER MOVES UP: what the wall still held when it came down is remembered tick by tick, and goes back on the same ticks (planWall) */
  const rest = raw => { if (book.wall?.ticks?.length) book.wallRest = restAfter(book.wall.ticks, raw > 0n ? raw : 0n).map(t => ({ id: t.id, lamports: t.lamports.toString() })); };
  const wallGone = () => { if (!book.wall) return; const net = big(book.wall.costLamports) - big(book.wall.returnedLamports); const paid = big(book.wall.paidLamports); const spent = net <= 0n ? 0n : paid < net ? paid : net; if (spent > 0n) w.spentLamports = (big(w.spentLamports) + spent).toString(); other(net - spent); book.wall = null; };
  switch (j.kind) {
    case 'pool-create': book.pool = j.pool; book.spacing = Number(j.spacing); book.poolAt = now; addStat(book, null, 'setupLamports', -lamports); break;
    case 'wall-open': book.wall = { nft: j.nft, order: j.order, seq: j.seq, ticks: j.ticks, top: Number(j.top), at: now, costLamports: (-lamports).toString(), returnedLamports: '0', leftLamports: (big(book.budget.wall) - big(j.waits) > 0n ? big(book.budget.wall) - big(j.waits) : 0n).toString() /* what the budget keeps for rent and fees; new money that could not stand yet (`waits`) still counts as new */, sig: j.sig }; book.wallRest = null; w.stood = Number(w.stood || 0) + 1; break;
    case 'wall-cancel': bought(coins); if (book.wall) { rest(coins); book.wall.returnedLamports = (big(book.wall.returnedLamports) + lamports).toString(); book.wall.cancelled = true; book.wall.ticks = []; } break;
    case 'wall-close': if (book.wall) book.wall.returnedLamports = (big(book.wall.returnedLamports) + lamports).toString(); wallGone(); break;
    case 'wall-down': if (book.wall) book.wall.returnedLamports = (big(book.wall.returnedLamports) + lamports).toString(); bought(coins); rest(coins); wallGone(); break;
    case 'wall-sweep': if (coins > 0n) { book.unburnedRaw = (big(book.unburnedRaw) + coins).toString(); w.boughtRaw = (big(w.boughtRaw) + coins).toString(); w.fills = Number(w.fills || 0) + 1; w.lastFillAt = now; } w.spentLamports = (big(w.spentLamports) - lamports).toString(); if (Array.isArray(j.rest)) book.wallRest = j.rest.map(t => ({ id: Number(t.id), lamports: String(t.lamports) })); break; /* money that was going to stand bought what was offered under the price: burned like what a bid buys (`rest`: it was the money of rungs that stood, and this is what they still hold) */
    case 'wall-burn': { const raw = big(j.raw); const left = big(book.unburnedRaw) - raw; book.unburnedRaw = (left > 0n ? left : 0n).toString(); w.burnedRaw = (big(w.burnedRaw) + raw).toString(); other(-lamports); break; }
    case 'sync-ask': book.sync = { nft: j.nft, seq: j.seq, tick: Number(j.tick) }; book.dustRaw = (big(book.dustRaw) + coins).toString(); other(-lamports); break;
    case 'sync-buy': book.dustRaw = (big(book.dustRaw) + coins).toString(); other(-lamports); break;
    case 'sync-down': book.sync = null; book.dustRaw = (big(book.dustRaw) + coins).toString(); other(-lamports); break;
    case 'bed-open': if (book.bedrock) book.bedrockOld = [...(book.bedrockOld || []), book.bedrock]; book.bedrock = { nft: j.nft, position: j.position, seq: j.seq, bands: (j.bands || []).map(b => ({ liq: '0', ...b })), at: now }; other(-lamports); break;
    case 'bed-expand': if (book.bedrock) book.bedrock.bands = [...book.bedrock.bands, { liq: '0', ...j.band }]; other(-lamports); break;
    case 'bed-add': addStat(book, 'bedrock', 'lockedLamports', big(j.lamports)); other(-lamports - big(j.lamports)); book.stats.bedrock.deposits = Number(book.stats.bedrock.deposits || 0) + 1;
      if (book.bedrock) { book.bedrock.lastAt = now; const b = book.bedrock.bands.find(x => sameBand(x, j.band)); if (b && j.liq) b.liq = (big(b.liq) + big(j.liq)).toString(); /* the liquidity this deposit minted: what the chain is compared with before the next one */ } break;
    case 'bed-claim': if (lamports > 0n) addStat(book, 'bedrock', 'feesLamports', lamports); else other(-lamports); if (coins > 0n) book.dustRaw = (big(book.dustRaw) + coins).toString(); break;
    case 'bed-reward': if (lamports > 0n) addStat(book, 'farm', 'returnedLamports', lamports); else other(-lamports); break; /* the farm's stream that the coin's own locked bedrock earned while the price was inside it: back in the farm's budget (the step runs on the farm engine) */
    case 'farm-init': book.farm = { ...(book.farm || {}), init: true }; other(-lamports); break;
    case 'farm-fund': book.farm = { init: true, openTime: Number(j.openTime), endTime: Number(j.endTime), lamports: String(j.lamports), returned: false, rate: String(j.rate || '0'), growth0: j.growth0 === undefined ? null : String(j.growth0), ref: String(j.ref || '0'), probe: Boolean(j.probe) }; addStat(book, 'farm', 'fundedLamports', big(j.lamports)); other(-lamports - big(j.lamports)); book.stats.farm.days = Number(book.stats.farm.days || 0) + 1; break;
    case 'farm-return': if (book.farm) { book.farm.returned = true; book.farm.backLamports = (lamports > 0n ? lamports : 0n).toString(); } if (lamports > 0n) addStat(book, 'farm', 'returnedLamports', lamports); else other(-lamports); break;
    case 'failed': other(-lamports); break; /* refused on chain after its simulation had passed: nothing moved but its network fee (`j.was` is the step it would have been) */
    default: break;
  }
  if (book.journal && book.journal.sig === j.sig) book.journal = null;
  logLine(book, { at: now, engine: e, kind: j.kind === 'failed' && j.was ? `${j.was}:failed` : j.kind, sig: j.sig, lamports: lamports.toString(), ...(coins !== 0n ? { coinRaw: coins.toString() } : {}), ...(m?.estimated ? { estimated: true } : {}) });
  return book;
}
/** What a wall's bids paid for `coinRaw` atoms of the coin: a seller walks the price down, so the highest rung is sold into first and each rung in full before
 *  the next, at its own price (1.0001^tick lamports per atom). Lamports, never more than the rungs hold. Pure. */
export function fillCost(ticks, coinRaw) {
  let left = Number(big(coinRaw)); if (!(left > 0) || !Array.isArray(ticks)) return 0n; let paid = 0;
  for (const t of [...ticks].sort((a, b) => Number(b.id) - Number(a.id))) { const size = Number(big(t.lamports)); const price = priceOfTick(t.id); if (!(size > 0) || !(price > 0)) continue; const room = size / price; if (left >= room) { paid += size; left -= room; } else { paid += left * price; left = 0; break; } }
  return BigInt(Math.round(paid));
}
/** The book checks itself: every lamport that came in is waiting in a budget, standing in the wall, or written down as spent, locked, streamed,
 *  handed back or paid in fees and rent. 0n when the books balance; anything else is a lamport the book cannot explain. What the book KNOWS it
 *  cannot explain (a wall whose order is gone from the chain and whose last transaction no node shows) is written down as `unexplainedLamports`
 *  and shown by `npm run pro:status`: the audit stays an alarm for what nobody has seen yet. Pure. */
export function audit(book0) {
  const book = normalizeBook(book0); const s = book.stats; const standing = book.wall ? big(book.wall.costLamports) - big(book.wall.returnedLamports) : 0n;
  return big(s.inLamports) - big(s.outLamports) - budgetOf(book) - big(s.setupLamports) - standing - big(s.wall.spentLamports) - big(s.bedrock.lockedLamports) + big(s.bedrock.feesLamports) - big(s.farm.fundedLamports) + big(s.farm.returnedLamports) - big(s.otherLamports) - big(s.unexplainedLamports);
}

/** Whether a coin's book holds anything a round has to look after even when no new fee came in: a transaction in flight, a wall that may have
 *  been sold into, coins to burn, a dust order to take down, a pool whose bands earn fees and whose farm day ends, or a budget big enough to
 *  start with. A book with a few lamports and no pool has nothing to do until more fees arrive. Pure: the keeper's coin selection calls it. */
export const SETUP_MIN = 20_000_000n; /* a first round needs this much: the pool's accounts are about 0.0135 SOL */
export function hasWork(book) {
  if (!book || typeof book !== 'object') return false;
  try { return Boolean(book.journal || book.wall || book.sync || (book.pool && !book.unwoundAt) /* a book that was wound down is quiet until a round works it again: what it left on chain is the upkeep lane's (leftovers) */ || big(book.unburnedRaw) > 0n || big(book.potSpentRaw) > 0n || big(book.handBack) > 0n || budgetOf(book) >= SETUP_MIN); } catch { return false; }
}
/** What a coin that LEFT its Pro module still has to settle: a transaction in flight, a wall or a dust order standing, coins to burn, SOL in a
 *  budget or waiting to be handed back, a farm day that is over and not collected, and (four times a day) the fees its locked bedrock earned.
 *  A locked band is not a leftover: it stays on chain for good. Pure. */
export function leftovers(book, now) {
  if (!book || typeof book !== 'object') return false;
  try { return Boolean(book.journal || book.wall || book.sync || big(book.unburnedRaw) > 0n || big(book.handBack) > 0n || budgetOf(book) > 0n || (book.farm?.endTime && !book.farm.returned && Number(now) > Number(book.farm.endTime)) || (book.bedrock && Number(now) - Number(book.bedCheckedAt || 0) > 21_600)); } catch { return false; }
}
