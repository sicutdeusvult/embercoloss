// 0️⃣ Block 0: the block a coin is created in, and the buys that land in it.
//
// WHAT IT IS. A launch is one transaction and it lands in one block (on Solana: one slot, 400 ms, one leader). A buy that lands in that
// same block is a block 0 buy: the earliest and cheapest there can be, placed before the coin shows on any site or explorer. It is
// nearly always a bundle: the creation and one or more buys handed to the block builder together (Jito: up to five transactions, run
// in order, all of them or none), so nobody can get in between. Deployers do it to hold a large part of the supply from the first
// instant, often spread over fresh wallets; fast outside bots do it by watching for the creation and landing in the same slot.
//
// THE FEE. A Block 0 coin charges 90% on every swap in its creation block and the coin's own tax from the next block on. Ember's
// site does not apply it: it is the fee schedule written into the coin's Meteora DBC config (dbc.mjs curveFor), so the pool
// program charges it to whoever swaps, through whatever site, bot or bundle. The config, field by field:
//   base fee     linear scheduler, cliff 90%, ONE period, period length ONE, reduction = 90% minus the tax
//   clock        ActivationType.Slot: the scheduler counts slots, and a pool's activation point is the slot it was created in
//                (initialize_pool: activation_point = get_current_point(config.activation_type))
//   the rule     period = (slot of the swap - creation slot) / 1 and fee = cliff - min(period, 1) x reduction (fee_scheduler.rs):
//                the creation slot is period 0 and pays 90%; every later slot is period 1 or more and pays the tax
//   first swap   enableFirstSwapWithMinFee OFF. That flag is the program's one exception (a buy inside the creation transaction pays
//                the floor fee); with it off, the creator's own bundled buy pays 90% like everyone's
// Why slots and not seconds: the cluster clock moves in whole seconds and two or three blocks share one, so a one-second schedule
// would also tax block 1 and block 2. Slots are exact. The graduated DAMM v2 pool is opened on the timestamp clock whatever the
// curve used (migrate_damm_v2_initialize_pool.rs: activation_type 1), so nothing after graduation changes.
//
// THE RULE. Every coin launched through Ember is a Block 0 coin, whatever its module, its pair or its add-ons and whoever launches it
// (the studio, an agent, a side): prepareLaunch is the one door, and block0Rule below is applied there. SOLANA_BLOCK0 moves it: unset
// (or 1, on, all) is the rule; optin makes it the creator's choice, as it first shipped; 0 turns it off. A coin keeps what it was
// launched with: it is on chain.
//
// WITH A SNIPER SHIELD. A pool has ONE base-fee schedule, and what a schedule starts at is what the creation block pays. A Shield coin
// keeps the Shield's schedule (exponential, sixty-second periods on the timestamp clock, down to the tax over 10, 20 or 30 minutes), so
// on a Block 0 coin the Shield starts at 90%: the creation block pays 90%, and so does the rest of the first minute. The first-swap
// exception is closed on it as on every Block 0 coin, and that is the end of the Founder's Buy (the creator's buy inside the creation
// transaction at the floor fee): it was a dev buy in block 0.
//
// WHERE THE 90% GOES. It is a pool fee like any other, split by the program (config.rs get_fee_on_amount): the fee is rounded UP,
// 20% of it is Meteora's protocol fee, the other 80% is the partner's, which Ember claims and routes by the coin's module exactly as
// it routes every fee of that coin. A swapper who names a referral account is paid 20% of the protocol fee by the program (4% of the
// fee), and the program lets that account be the swapper's own: the least a block 0 buyer can pay net is therefore 86.4%.
//
// THE RECORD. Whatever the coin was launched with, the transactions of its creation block are read once from the chain and kept on
// the launch record (l.block0): who bought, with how much, how many tokens, and the fee the program took, from the program's own
// swap events when they decode and from the vaults' balance changes when they do not. A block is closed the moment it is final, so
// the record is read until it is final and never again. The same record keeps the public numbers honest: volume read from fees
// (fees / tax) counts the creation block at what was actually traded there, not at 45 times it. While a record is on its way those
// figures show nothing from fees; a record that never comes (reads switched off, a node that never answers) stops being waited for
// after a day, and the counters are then read as they stand (block0Waiting).
import { PublicKey } from '@solana/web3.js';
import bs58 from 'bs58';
import { deriveDbcTokenVaultAddress, DYNAMIC_BONDING_CURVE_PROGRAM_ID } from '@meteora-ag/dynamic-bonding-curve-sdk';

/** What a swap in the creation block pays on a Block 0 coin: 90%. One number, written into the config; the program's ceiling is 99%. */
export const BLOCK0_FEE_BPS = 9000;
/** Who gets Block 0 on this server, from SOLANA_BLOCK0: 'all' (unset, 1, on, all: every launch, the rule), 'optin' (the creator's choice) or 'off' (0).
 *  A value that reads as none of them is the rule. Pure over its argument. */
export function block0Policy(v = process.env.SOLANA_BLOCK0) {
  const s = String(v ?? '').trim().toLowerCase(); return /^(0|false|off|no)$/.test(s) ? 'off' : /^(optin|opt-in|option|choice)$/.test(s) ? 'optin' : 'all';
}
/** The rule, applied to ONE launch's add-ons (as dbc.mjs normalizeAddons returns them) at the door every launch goes through. `asked` is what the form or
 *  the agent sent and `buy` the first buy sent with it (raw). Returns the add-ons the launch is built with, or throws in words. A Block 0 launch has no
 *  Founder's Buy (a flag sent with no amount is dropped; an amount is refused, so nobody is charged 90% by surprise) and its Sniper Shield starts at 90%. Pure. */
export function block0Rule(ad, asked = {}, { policy = block0Policy(), buy = '' } = {}) {
  if (policy === 'off') { if (asked?.block0) throw new Error('Block 0 is not offered on this server (SOLANA_BLOCK0=0)'); return ad; }
  if (policy !== 'all' && !asked?.block0) return ad;
  const pct = BLOCK0_FEE_BPS / 100; const here = policy === 'all' ? 'every launch here is a Block 0 launch' : 'this launch asks for Block 0';
  let wantsBuy = Boolean(asked?.founderBuy); if (wantsBuy) { try { wantsBuy = BigInt(String(buy ?? '').trim() || '0') > 0n; } catch { wantsBuy = true; } }
  if (wantsBuy) throw new Error(`Founder's Buy is closed: ${here}, and a buy inside the creation transaction is a buy in block 0, which pays ${pct}% like any other. Launch without it and buy once the coin is live.`);
  if (ad?.shield && Number(ad.shield.peakBps) < BLOCK0_FEE_BPS) throw new Error(`The Sniper Shield starts at ${pct}%, not ${ad.shield.peakBps / 100}%: ${here}, and what a Shield starts at is what the creation block pays. Pick the ${pct}% Shield.`);
  return { ...ad, block0: true, founderBuy: false };
}
/** SOLANA_BLOCK0_SCAN=0 stops the reads of creation blocks (the watch after a launch, the hourly pass, the coin page). Pure over the env. */
export const block0ScanOn = () => !/^(0|false|off|no)$/i.test(String(process.env.SOLANA_BLOCK0_SCAN ?? '1').trim());
/** Reads that did not come out final before the watch gives up on a coin (npm run block0:scan reads it on request). */
export const BLOCK0_MAX_TRIES = 12;
/** A creation block is final seconds after the launch. A record still not final this long after it is not coming, and the figures stop waiting for it. */
export const BLOCK0_WAIT_S = 86_400;
/** Is this coin's creation block still on its way into the record? Only a coin that carries the fee, whose record is not final, while reads are on,
 *  tries are left and the launch is under a day old. While this is true the figures that read volume from fees show nothing from fees; once it is not,
 *  they read the counters as they stand (a creation block that was never read is counted at fees / tax, as every coin was before Block 0). Pure over the env. */
export function block0Waiting(l, now = Date.now() / 1000) {
  const b = l?.block0; return Boolean(b?.on) && !b.final && block0ScanOn() && Number(b.tries || 0) < BLOCK0_MAX_TRIES && Number(now) - Number(l.createdAt || 0) < BLOCK0_WAIT_S;
}
const FEE_DENOMINATOR = 1_000_000_000n, PROTOCOL_FEE_PERCENT = 20n, HOST_FEE_PERCENT = 20n; /* constants.rs */
const DBC = DYNAMIC_BONDING_CURVE_PROGRAM_ID.toBase58();
const EVENT_IX_TAG = Buffer.from('e445a52e51cb9a1d', 'hex'); /* anchor's event-cpi marker: an event is a self-CPI whose data starts with these 8 bytes */
const big = v => { try { return BigInt(v?.toString?.() ?? v ?? 0); } catch { return 0n; } };
const keyOf = k => k?.pubkey?.toBase58?.() || k?.toBase58?.() || String(k?.pubkey || k || '');

/** The fee schedule of a Block 0 config in the SDK's own words (dbc.mjs adds the mode enum): 90% for one period of one slot, then the tax. Pure. */
export function block0Schedule(feeBps) {
  const tax = Number(feeBps); if (!(tax >= 25 && tax < BLOCK0_FEE_BPS)) throw new Error(`Block 0 needs a tax between 0.25% and ${BLOCK0_FEE_BPS / 100}% (got ${tax / 100}%)`);
  return { startingFeeBps: BLOCK0_FEE_BPS, endingFeeBps: tax, numberOfPeriod: 1, totalDuration: 1 };
}
/** The fee a swap pays on a Block 0 coin by the slot it lands in: the program's rule, in basis points. A swap cannot land before the pool exists. Pure. */
export function block0FeeBpsAt(feeBps, slot, creationSlot) {
  const s = big(slot), c = big(creationSlot); if (s < c) throw new Error('a swap cannot land before the pool exists');
  return s === c ? BLOCK0_FEE_BPS : Number(feeBps);
}
/** A fee, divided as the program divides it (config.rs get_fee_on_amount): rounded up, 20% protocol, of which 20% to a referral when one is named. BigInt in and out. Pure. */
export function feeParts(amountRaw, feeBps, referral = false) {
  const amount = big(amountRaw), num = BigInt(Math.round(Number(feeBps))) * (FEE_DENOMINATOR / 10_000n);
  const total = (amount * num + FEE_DENOMINATOR - 1n) / FEE_DENOMINATOR; const protocolAll = total * PROTOCOL_FEE_PERCENT / 100n; const referralFee = referral ? protocolAll * HOST_FEE_PERCENT / 100n : 0n;
  return { total, trading: total - protocolAll, protocol: protocolAll - referralFee, referral: referralFee, net: amount - total };
}
/** An on-chain base fee read back as a schedule: { startBps, endBps, periods, every, linear }. Pure. */
export function readSchedule(baseFee) {
  const b = baseFee || {}; const cliff = big(b.cliffFeeNumerator), periods = Number(b.firstFactor ?? b.numberOfPeriod ?? 0), every = big(b.secondFactor ?? b.periodFrequency), reduction = big(b.thirdFactor ?? b.reductionFactor), mode = Number(b.baseFeeMode ?? 0);
  const bps = n => Math.round(Number(n) / 100_000); /* a numerator is over 1e9, a basis point is 1e5 of it; rounded, since an exponential schedule lands a hair off its ending fee */ let end = cliff;
  if (mode === 0) end = cliff - reduction * BigInt(periods); else if (mode === 1) { for (let i = 0; i < periods; i++) end = end - end * reduction / 10_000n; } /* exponential: cliff x (1 - r/10000)^periods, as fee_math does it */
  return { startBps: bps(cliff), endBps: bps(end > 0n ? end : 0n), periods, every: Number(every), linear: mode === 0 };
}
/** Which Block 0 config an on-chain config is: 'slot' (90% for exactly one slot on the slot clock: a coin without a Sniper Shield), 'shield' (a Shield's
 *  own exponential schedule starting at 90%), or '' when it is neither. Either way the first-swap exception is closed: with it open the creator's buy
 *  inside the creation transaction pays the floor, and that is not Block 0. Pure. */
export function block0ConfigKind(cfg) {
  const c = cfg?.poolConfig || cfg; if (!c?.poolFees?.baseFee) return ''; const s = readSchedule(c.poolFees.baseFee);
  if (Number(c.enableFirstSwapWithMinFee ?? 0) !== 0 || s.startBps !== BLOCK0_FEE_BPS || !(s.endBps < s.startBps)) return '';
  if (s.linear) return s.periods === 1 && s.every === 1 && Number(c.activationType) === 0 ? 'slot' : '';
  return Number(c.poolFees.baseFee.baseFeeMode ?? 0) === 1 && s.periods > 0 && s.every > 0 ? 'shield' : '';
}
/** Is this on-chain config a Block 0 config, of either kind? Pure. */
export const isBlock0Config = cfg => Boolean(block0ConfigKind(cfg));
/** What the creation block charged on this coin, in basis points: 90% on a Block 0 coin (with or without a Shield); on a coin from before the rule, the
 *  shield's peak with a Sniper Shield (the tax for the Founder's Buy inside the creation transaction) and the tax otherwise. Used only where the
 *  program's own events could not be read. Pure. */
export function block0RateBps(l, { create = false } = {}) {
  if (l?.block0?.on) return BLOCK0_FEE_BPS; const tax = Number(l?.feeBps || 200);
  if (l?.shield?.peakBps) return create && l.founderBuy ? tax : Number(l.shield.peakBps);
  return tax;
}
/** The pool's two vaults, derived (never typed, never asked from an RPC node). */
export function vaultsOf(l) { if (l?.engine === 'dlmm' && l.dlmm?.reserveX && l.dlmm?.reserveY) return { base: l.dlmm.reserveX, quote: l.dlmm.reserveY }; /* 🟣 a DLMM Pro pool's two reserves, as the launch recorded them */ const pool = new PublicKey(l.pool); return { base: deriveDbcTokenVaultAddress(pool, new PublicKey(l.mint)).toBase58(), quote: deriveDbcTokenVaultAddress(pool, new PublicKey(l.quoteMint)).toBase58() }; }

/** The swaps of ONE pool in a parsed transaction, from the program's own events. One swap emits EvtSwap, EvtSwap2 and EvtSwap3 (ix_swap.rs),
 *  so only the newest family present is read. `decodeEvent(bytes)` is the IDL's event coder, handed in. Each: { buy, input, output, trading, protocol, referral }. */
export function swapEvents(tx, pool, decodeEvent) {
  if (!decodeEvent) return []; const found = [];
  for (const group of tx?.meta?.innerInstructions || []) for (const ix of group.instructions || []) {
    if (keyOf(ix.programId) !== DBC || typeof ix.data !== 'string') continue; let raw; try { raw = Buffer.from(bs58.decode(ix.data)); } catch { continue; }
    if (raw.length < 16 || !raw.subarray(0, 8).equals(EVENT_IX_TAG)) continue; let ev = null; try { ev = decodeEvent(raw.subarray(8)); } catch { ev = null; }
    const m = /^evtSwap(\d?)/i.exec(String(ev?.name || '')); if (!m || keyOf(ev.data?.pool) !== pool) continue; const d = ev.data, r = d.swapResult || {}; const family = Number(m[1] || 1);
    found.push({ family, buy: Number(d.tradeDirection) === 1, input: big(family === 3 ? d.excludedTransferFeeAmountIn : r.includedFeeInputAmount ?? d.amountIn ?? r.actualInputAmount), output: big(family === 3 ? d.includedTransferFeeAmountOut : r.outputAmount), trading: big(family === 3 ? d.tradingFee : r.tradingFee), protocol: big(family === 3 ? d.protocolFee : r.protocolFee), referral: big(family === 3 ? d.referralFee : r.referralFee) });
  }
  const newest = found.reduce((a, e) => Math.max(a, e.family), 0); return found.filter(e => e.family === newest);
}
/** One transaction of the creation block, read as rows (a buy row, a sell row, or both; none when it did not swap on this pool).
 *  Amounts are raw strings. From the events when they decode; otherwise from the vaults' balance changes and the rate the block charged (est: 1). Pure. */
export function readBlock0Tx(l, tx, { vaults = vaultsOf(l), decodeEvent = null, signature = '' } = {}) {
  if (!tx?.meta || tx.meta.err) return []; const keys = (tx.transaction?.message?.accountKeys || []).map(keyOf); const sig = signature || tx.transaction?.signatures?.[0] || '';
  const pre = tx.meta.preTokenBalances || [], post = tx.meta.postTokenBalances || []; const amt = b => big(b?.uiTokenAmount?.amount);
  const deltaOf = account => { const p0 = pre.find(b => keys[b.accountIndex] === account), p1 = post.find(b => keys[b.accountIndex] === account); return { delta: amt(p1) - amt(p0), existed: Boolean(p0) }; };
  const create = Boolean(l.signature && sig === l.signature) || !deltaOf(vaults.base).existed; /* the creation transaction: the base vault did not exist before it */
  // who the tokens went to (or came from): the owner of the coin account that moved most, the pool's own vault aside; the fee payer when nothing says more
  const moved = new Map(); for (const b of post) if (b.mint === l.mint && keys[b.accountIndex] !== vaults.base) moved.set(b.accountIndex, { owner: b.owner, d: amt(b) }); for (const b of pre) if (b.mint === l.mint && keys[b.accountIndex] !== vaults.base) { const m = moved.get(b.accountIndex) || { owner: b.owner, d: 0n }; m.d -= amt(b); moved.set(b.accountIndex, m); }
  const ranked = [...moved.values()]; const most = sign => ranked.filter(m => (sign > 0 ? m.d > 0n : m.d < 0n)).sort((a, b) => (sign > 0 ? (b.d > a.d ? 1 : -1) : (a.d > b.d ? 1 : -1)))[0]; const payer = keys[0] || '';
  const row = (buy, quote, base, f, est) => ({ sig, wallet: most(buy ? 1 : -1)?.owner || payer, ...(payer && (most(buy ? 1 : -1)?.owner || payer) !== payer ? { payer } : {}), side: buy ? 'buy' : 'sell', quote: quote.toString(), base: base.toString(), fee: (f.trading + f.protocol + f.referral).toString(), trading: f.trading.toString(), protocol: f.protocol.toString(), referral: f.referral.toString(), bps: quote > 0n ? Number((f.trading + f.protocol + f.referral) * 10_000n / quote) : 0, ...(create ? { create: 1 } : {}), ...(est ? { est: 1 } : {}) });
  const evs = swapEvents(tx, l.pool, decodeEvent);
  if (evs.length) { const out = []; for (const buy of [true, false]) { const mine = evs.filter(e => e.buy === buy); if (!mine.length) continue; const sum = k => mine.reduce((a, e) => a + e[k], 0n); const f = { trading: sum('trading'), protocol: sum('protocol'), referral: sum('referral') };
      /* a buy is charged on what came in; a sale on what went out, so its traded amount is what left the pool plus the fee kept back */ out.push(row(buy, buy ? sum('input') : sum('output') + f.trading + f.protocol + f.referral, buy ? sum('output') : sum('input'), f, false)); } return out; }
  // no event could be read: the vaults say what moved. The base vault is new in the creation transaction, so there the buyers' own balances say it.
  const q = deltaOf(vaults.quote).delta; let base = create ? ranked.reduce((a, m) => a + (m.d > 0n ? m.d : 0n), 0n) : -deltaOf(vaults.base).delta; if (base === 0n || q === 0n) return [];
  const buy = base > 0n; if (base < 0n) base = -base; const bps = block0RateBps(l, { create });
  if (buy) return [row(true, q, base, feeParts(q, bps), true)];
  const paidOut = -q; if (paidOut <= 0n || bps >= 10_000) return []; const gross = paidOut * 10_000n / BigInt(10_000 - bps); const f = feeParts(gross, bps); return [row(false, gross, base, f, true)];
}
/** The record kept on the launch: the creation slot, up to `cap` rows (largest first) and the totals of all of them. Pure. */
export function buildRecord(l, { slot, rows = [], final = false, complete = true, unread = 0, at = Math.floor(Date.now() / 1000), cap = 40 }) {
  const sum = (list, k) => list.reduce((a, r) => a + big(r[k]), 0n); const buys = rows.filter(r => r.side === 'buy'), sells = rows.filter(r => r.side === 'sell');
  const kept = [...rows].sort((a, b) => (big(b.quote) > big(a.quote) ? 1 : big(b.quote) < big(a.quote) ? -1 : 0)).slice(0, cap);
  return { on: Boolean(l?.block0?.on), ...(l?.block0?.on ? { feeBps: BLOCK0_FEE_BPS } : {}), slot: Number(slot), at, final: Boolean(final && complete && !unread), complete: Boolean(complete && !unread), n: rows.length, rows: kept, more: rows.length - kept.length + Number(unread || 0),
    buys: { n: buys.length, wallets: new Set(buys.map(r => r.wallet)).size, quote: sum(buys, 'quote').toString(), base: sum(buys, 'base').toString() }, sells: { n: sells.length, quote: sum(sells, 'quote').toString(), base: sum(sells, 'base').toString() },
    fees: { total: sum(rows, 'fee').toString(), trading: sum(rows, 'trading').toString(), protocol: sum(rows, 'protocol').toString(), referral: sum(rows, 'referral').toString() }, volume: sum(rows, 'quote').toString() };
}
const sleep = ms => new Promise(r => setTimeout(r, ms));
/** Read a coin's creation block from the chain: the slot of its creation transaction, the pool's transactions in that slot, each read as rows.
 *  Read-only: getSignatureStatuses, getSignaturesForAddress (newest first, paged back to the creation slot), getParsedTransaction.
 *  Returns { ok, record } or { ok: false, reason }. `final` is true once the creation transaction is finalized and everything was read. */
export async function scanBlock0(l, { conn, decodeEvent = null, activationSlot = 0, maxPages = 20, pageSize = 1000, maxTx = 80, now = () => Math.floor(Date.now() / 1000), pause = 800 } = {}) {
  if (!l?.pool || !l?.mint || !l?.quoteMint) return { ok: false, reason: 'not a pool record' };
  let slot = 0, finalized = false;
  /* 🟣 A DLMM Pro coin's Block 0 is its OPENING block: the pool exists a few seconds before anybody can trade, and the first block of trading is the one that pays 90%.
     On the slot clock that block is the pool's activation point itself. With a Sniper Shield the pool counts seconds: the record is then the swaps of the opening second. */
  if (l.engine === 'dlmm') return scanOpeningBlock(l, { conn, maxPages, pageSize, maxTx, now, pause });
  if (l.signature) { const st = await conn.getSignatureStatuses([l.signature], { searchTransactionHistory: true }); const v = st?.value?.[0]; if (v && !v.err && v.slot) { slot = Number(v.slot); finalized = v.confirmationStatus === 'finalized'; } }
  if (!slot && Number(activationSlot) > 0) { slot = Number(activationSlot); finalized = true; } /* a Block 0 coin without its signature on file: the pool's own activation point IS the creation slot */
  if (!slot) return { ok: false, reason: l.signature ? 'the creation transaction is not on the chain yet' : 'no creation transaction on file' };
  const pool = new PublicKey(l.pool); const mine = []; let before, complete = false;
  for (let page = 0; page < maxPages && !complete; page++) {
    const sigs = await conn.getSignaturesForAddress(pool, { limit: pageSize, ...(before ? { before } : {}) }, 'confirmed'); for (const s of sigs) if (Number(s.slot) === slot && !s.err) mine.push(s.signature);
    if (sigs.length < pageSize || Number(sigs[sigs.length - 1].slot) < slot) complete = true; else before = sigs[sigs.length - 1].signature;
  }
  mine.reverse(); /* oldest first, the order the block ran them in */ const read = mine.slice(0, maxTx); const vaults = vaultsOf(l); const rows = []; let failed = 0;
  for (const sig of read) { let tx = null; for (let i = 0; i < 3 && !tx; i++) { try { tx = await conn.getParsedTransaction(sig, { maxSupportedTransactionVersion: 255, commitment: 'confirmed' }); } catch (e) { if (i === 2) break; await sleep(pause * (i + 1)); } } if (!tx) { failed++; continue; } rows.push(...readBlock0Tx(l, tx, { vaults, decodeEvent, signature: sig })); }
  return { ok: true, record: buildRecord(l, { slot, rows, final: finalized, complete, unread: mine.length - read.length + failed, at: now() }) };
}

async function scanOpeningBlock(l, { conn, maxPages, pageSize, maxTx, now, pause }) {
  const d = l.dlmm || {}; const point = Number(d.openPoint || 0); if (!point || d.stage !== 'live') return { ok: false, reason: 'the pool is not open yet' };
  const bySlot = d.clock === 'slot'; const head = await conn.getSlot('confirmed'); const chainNow = bySlot ? head : now();
  if (chainNow <= point) return { ok: false, reason: 'trading has not opened yet' };
  const inBlock = s => (bySlot ? Number(s.slot) === point : Number(s.blockTime || 0) >= point && Number(s.blockTime || 0) <= point + 1); const before0 = s => (bySlot ? Number(s.slot) < point : Number(s.blockTime || 0) < point);
  const pool = new PublicKey(l.pool); const mine = []; let before, complete = false, slot = bySlot ? point : 0;
  for (let page = 0; page < maxPages && !complete; page++) {
    const sigs = await conn.getSignaturesForAddress(pool, { limit: pageSize, ...(before ? { before } : {}) }, 'confirmed'); for (const s of sigs) if (inBlock(s) && !s.err) { mine.push(s.signature); if (!bySlot && (!slot || Number(s.slot) < slot)) slot = Number(s.slot); }
    if (sigs.length < pageSize || before0(sigs[sigs.length - 1])) complete = true; else before = sigs[sigs.length - 1].signature;
  }
  if (!slot) slot = Math.max(1, head - Math.round(Math.max(0, now() - point) * 2.5)); /* nobody traded in the opening second: the slot it fell in, near enough for a record with no rows */
  let finalized = false; try { finalized = (await conn.getSlot('finalized')) > (bySlot ? point : slot) + 1; } catch {}
  mine.reverse(); const read = mine.slice(0, maxTx); const vaults = vaultsOf(l); const rows = []; let failed = 0;
  for (const sig of read) { let tx = null; for (let i = 0; i < 3 && !tx; i++) { try { tx = await conn.getParsedTransaction(sig, { maxSupportedTransactionVersion: 255, commitment: 'confirmed' }); } catch (e) { if (i === 2) break; await sleep(pause * (i + 1)); } } if (!tx) { failed++; continue; } rows.push(...readBlock0Tx(l, tx, { vaults, decodeEvent: null, signature: sig })); }
  return { ok: true, record: buildRecord(l, { slot, rows, final: finalized, complete, unread: mine.length - read.length + failed, at: now() }) };
}
/** The few fields a market row carries: is the fee on, and what the creation block held. `supplyRaw` is the whole supply in base units. Pure. */
export function block0Tag(l, supplyRaw) {
  const b = l?.block0; if (!b) return null; const net = big(b.buys?.base) - big(b.sells?.base);
  return { on: Boolean(b.on), ...(b.on ? { feeBps: BLOCK0_FEE_BPS } : {}), ...(b.slot ? { slot: Number(b.slot), buys: Number(b.buys?.n || 0), wallets: Number(b.buys?.wallets || 0), supplyBps: big(supplyRaw) > 0n && net > 0n ? Number(net * 10_000n / big(supplyRaw)) : 0, final: Boolean(b.final) } : {}) };
}
/** The whole record for the coin page: rows and wallets in display units, the fee split, what it was worth. Pure. */
export function block0View(l, { supplyRaw, baseDecimals = 6, quoteUsd = 0 } = {}) {
  const b = l?.block0; const head = { pool: l?.pool || '', mint: l?.mint || '', symbol: l?.symbol || '', quoteTicker: l?.quoteTicker || '', on: Boolean(b?.on), feeBps: b?.on ? BLOCK0_FEE_BPS : 0, taxBps: Number(l?.feeBps || 200), creator: l?.creatorWallet || '' };
  if (!b) return { ...head, state: 'none' }; if (!b.slot) return { ...head, state: 'pending' };
  const qd = 10 ** Number(l.quoteDecimals ?? 9), bd = 10 ** Number(baseDecimals); const q = v => Number(big(v)) / qd, t = v => Number(big(v)) / bd; const supply = Number(big(supplyRaw)) / bd; const pctOf = v => (supply > 0 ? (t(v) / supply) * 100 : 0);
  const rows = (b.rows || []).map(r => ({ signature: r.sig, wallet: r.wallet, ...(r.payer ? { payer: r.payer } : {}), side: r.side, quote: q(r.quote), quoteUsd: q(r.quote) * quoteUsd, base: t(r.base), supplyPct: pctOf(r.base), fee: q(r.fee), feePct: Number(r.bps || 0) / 100, back: q(r.referral), create: Boolean(r.create), creator: r.wallet === l.creatorWallet, est: Boolean(r.est) }));
  const by = new Map(); for (const r of b.rows || []) { const w = by.get(r.wallet) || { wallet: r.wallet, buys: 0, sells: 0, quote: 0n, base: 0n, fee: 0n }; if (r.side === 'buy') { w.buys++; w.quote += big(r.quote); w.base += big(r.base); } else { w.sells++; w.base -= big(r.base); } w.fee += big(r.fee); by.set(r.wallet, w); }
  const wallets = [...by.values()].sort((a, b2) => (b2.base > a.base ? 1 : b2.base < a.base ? -1 : 0)).map(w => ({ wallet: w.wallet, buys: w.buys, sells: w.sells, quote: q(w.quote), base: t(w.base > 0n ? w.base : 0n), supplyPct: pctOf(w.base > 0n ? w.base : 0n), fee: q(w.fee), creator: w.wallet === l.creatorWallet }));
  const net = big(b.buys?.base) - big(b.sells?.base); const f = b.fees || {};
  return { ...head, state: 'ready', slot: Number(b.slot), at: Number(b.at || 0), final: Boolean(b.final), complete: Boolean(b.complete), swaps: Number(b.n || 0), more: Number(b.more || 0),
    buys: Number(b.buys?.n || 0), buyers: Number(b.buys?.wallets || 0), sells: Number(b.sells?.n || 0), quote: q(b.buys?.quote), quoteUsd: q(b.buys?.quote) * quoteUsd, base: t(net > 0n ? net : 0n), supplyPct: pctOf(net > 0n ? net : 0n),
    fees: { total: q(f.total), totalUsd: q(f.total) * quoteUsd, module: q(f.trading), protocol: q(f.protocol), referral: q(f.referral) }, rows, wallets };
}
/** What the creation block put into the pool's fee counters, for the figures that read volume from fees: the partner's part, everything the
 *  counters hold (partner + protocol; a referral is paid out and never counted), and what was traded. Null unless the coin carries the fee and its record is final. Pure. */
export function block0Counted(l) {
  const b = l?.block0; if (!b?.on || !b.final) return null; const qd = 10 ** Number(l.quoteDecimals ?? 9); const f = b.fees || {};
  return { tradingQuote: Number(big(f.trading)) / qd, feesQuote: Number(big(f.trading) + big(f.protocol)) / qd, volumeQuote: Number(big(b.volume)) / qd };
}
/** What each swap of the creation block really traded at, by signature: the quote that reached the curve (a buy: what was paid less the fee) or
 *  that the curve gave (a sale: before the fee was kept back), over the tokens. In quote per whole token. An index that prices a trade from the
 *  vaults' balances sees a 90% fee as a tenfold price; the chart reads these instead. Pure. */
export function block0Prices(l, baseDecimals = 6) {
  const out = new Map(); const qd = 10 ** Number(l?.quoteDecimals ?? 9), bd = 10 ** Number(baseDecimals);
  for (const r of l?.block0?.rows || []) { const base = Number(big(r.base)) / bd; if (!(base > 0) || (out.has(r.sig) && r.side !== 'buy')) continue; const onCurve = r.side === 'buy' ? big(r.quote) - big(r.fee) : big(r.quote); if (onCurve > 0n) out.set(r.sig, Number(onCurve) / qd / base); }
  return out;
}
/** Volume read from fees on a coin whose creation block paid another rate: everything but the block 0 part at fees / rate, and the block 0 part at
 *  what was really traded there. `fees` and `b0Fees` must be the same kind of fee (both the partner's part, or both the counters' total). Pure. */
export function volumeWithBlock0({ fees, rate, b0Fees = 0, b0Volume = 0 }) {
  const all = Math.max(0, Number(fees) || 0), b0 = Math.max(0, Number(b0Fees) || 0); const part = Math.min(all, b0); const share = b0 > 0 ? part / b0 : 0;
  return (rate > 0 ? (all - part) / rate : 0) + Math.max(0, Number(b0Volume) || 0) * share;
}
