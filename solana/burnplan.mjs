import { emergencyEnabled, assertLegacyMoneyPath } from './emergency-policy.mjs';
// Scheduled $EMBER burn from the platform wallet: EMBER_BURN_TOTAL tokens over EMBER_BURN_DAYS days, one burn every 15 min
// (288 slots for 3 days). The schedule is generated ONCE from a stored seed: varied sizes (300 … 50,000) that sum to the
// total exactly, then the keeper burns every due slot (catching up if a tick was missed). Every burn is a real SPL burn
// with its signature in the ledger (kind 'burn', pool 'ember-burn') and the live feed.
import fs from 'node:fs';
import path from 'node:path';
import { createHash, randomBytes } from 'node:crypto';
import { PublicKey, Transaction } from '@solana/web3.js';
import { getAssociatedTokenAddressSync, getAccount, createBurnCheckedInstruction, TOKEN_PROGRAM_ID, TOKEN_2022_PROGRAM_ID } from '@solana/spl-token';
import { solanaConnection, platformKeypair, platformPubkey, jupiterUsdPrice, sendRaw, withPriorityFee, FEATURED_MINTS } from './dbc.mjs';
import { readJsonSafe, atomicWrite } from './fsutil.mjs';
import { recordPayout } from './ledger.mjs';
import { emit } from './events.mjs';

export const PLAN = { mint: String(process.env.EMBER_BURN_MINT || FEATURED_MINTS[0] || '5dvXTZ5qwgafnHtwu3Ls3QrWx1U4LQsFeCuJgkk4QEC6'), symbol: 'EMBER', decimals: 6, total: Number(process.env.EMBER_BURN_TOTAL || 3_000_000), days: Number(process.env.EMBER_BURN_DAYS || 3), slotMin: Number(process.env.EMBER_BURN_SLOT_MIN || 15), start: parseStart(process.env.EMBER_BURN_START) };
const SIZES_15 = [[300, 15], [1000, 20], [2500, 15], [5000, 15], [10000, 15], [25000, 12], [50000, 8]]; // EV ≈ 9,870 (fits ~10.4K/slot)
const SIZES_5 = [[300, 20], [1000, 28], [2500, 20], [5000, 16], [10000, 10], [25000, 5], [50000, 1]];   // EV ≈ 4,390 (fits ~5.2K/slot)
const sizesFor = avg => (avg < 7500 ? SIZES_5 : SIZES_15);
function parseStart(v) { if (!v) return 0; const n = Number(v); if (n > 1e9) return Math.floor(n); const d = Date.parse(String(v)); return Number.isFinite(d) ? Math.floor(d / 1000) : 0; }
const file = () => path.resolve(process.env.EMBER_BURN_FILE || path.join(path.dirname(path.resolve(process.env.SOLANA_LAUNCHES_FILE || '.data/solana-launches.json')), 'solana-burnplan.json'));
let state = null, mtime = 0;
function load() { let m = 0; try { m = fs.statSync(file()).mtimeMs; } catch {} if (!state || (m && m !== mtime)) { state = readJsonSafe(file(), null); mtime = m; } return state; }
function save() { atomicWrite(file(), JSON.stringify(state)); try { mtime = fs.statSync(file()).mtimeMs; } catch {} }
/** Deterministic PRNG from a seed string. */
function rng(seed) { let i = 0; let h = createHash('sha256').update(seed).digest(); return () => { if (i >= 32) { h = createHash('sha256').update(h).digest(); i = 0; } const v = h.readUInt32BE(i); i += 4; return v / 4294967296; }; }
/** Build a schedule of `slots` amounts from SIZES that sums to `total` exactly (remainder spread in 100-token steps, biggest last). */
export function buildSchedule(total, slots, seed) {
  const SIZES = sizesFor(total / slots); const tot = SIZES.reduce((a, s) => a + s[1], 0);
  // draw until the raw sum fits under the total (a few attempts at most), so no amount has to be scaled to an ugly number
  let amounts = [], r; for (let attempt = 0; attempt < 500; attempt++) { r = rng(`${seed}:${attempt}`); amounts = [];
    for (let i = 0; i < slots; i++) { let x = r() * tot; let a = SIZES[SIZES.length - 1][0]; for (const [amt, w] of SIZES) { x -= w; if (x <= 0) { a = amt; break; } } amounts.push(a); }
    if (amounts.reduce((a, c) => a + c, 0) <= total) break; }
  // spread the remainder in 1,000-token steps over the mid/large burns (small 300 / 1,000 / 2,500 burns stay as they are); last crumbs on the final slot
  let left = total - amounts.reduce((a, c) => a + c, 0); const big = amounts.map((a, i) => (a >= 5000 ? i : -1)).filter(i => i >= 0); let guard = 0;
  while (left >= 1000 && big.length && guard++ < 1e6) { const i = big[Math.floor(r() * big.length)]; amounts[i] += 1000; left -= 1000; }
  amounts[slots - 1] += left;
  return amounts;
}
export function ensurePlan() {
  const st = load(); if (st && st.total === PLAN.total && st.days === PLAN.days && st.mint === PLAN.mint && (st.slotMin || 15) === PLAN.slotMin) return st;
  const slots = Math.round(PLAN.days * 24 * 60 / PLAN.slotMin); const start = PLAN.start || (Math.ceil(Date.now() / 1000 / (PLAN.slotMin * 60)) + 1) * PLAN.slotMin * 60; const seed = st?.seed || randomBytes(16).toString('hex');
  const amounts = buildSchedule(PLAN.total, slots, seed);
  const history = [...(st?.history || [])]; if (st?.schedule) { const done = st.schedule.filter(s => s.sig); history.push({ total: st.total, burned: done.reduce((a, s) => a + s.amount, 0), burns: done.length, start: st.start, endedAt: Math.floor(Date.now() / 1000), seed: st.seed }); }
  state = { mint: PLAN.mint, symbol: PLAN.symbol, total: PLAN.total, days: PLAN.days, slotMin: PLAN.slotMin, start, seed, schedule: amounts.map((amount, i) => ({ i, at: start + i * PLAN.slotMin * 60, amount })), history }; save(); return state;
}
export function publicState() {
  const st = ensurePlan(); const previous = (st.history || []).reduce((a, h) => a + (h.burned || 0), 0); const now = Math.floor(Date.now() / 1000); const done = st.schedule.filter(s => s.sig); const burned = done.reduce((a, s) => a + s.amount, 0); const extra = done.filter(s => s.extra).reduce((a, s) => a + s.amount, 0);
  const next = st.schedule.find(s => !s.sig && s.at > now) || null; const due = st.schedule.filter(s => !s.sig && s.at <= now).length;
  return { active: now >= st.start && burned - extra < st.total, extraBurned: extra, previousBurned: previous, allTimeBurned: previous + burned, slotMin: st.slotMin || 15, start: st.start, end: st.start + st.schedule.length * st.slotMin * 60, total: st.total, burned, remaining: st.total - burned, burns: done.length, slots: st.schedule.length, due, next: next ? { at: next.at, amount: next.amount } : null, mint: st.mint, symbol: st.symbol, seed: st.seed,
    recent: done.sort((a, b) => (a.burnedAt || a.at) - (b.burnedAt || b.at)).slice(-12).reverse().map(s => ({ at: s.burnedAt || s.at, amount: s.amount, sig: s.sig, forced: Boolean(s.forced), extra: Boolean(s.extra) })), upcoming: st.schedule.filter(s => !s.sig && s.at > now).slice(0, 6).map(s => ({ at: s.at, amount: s.amount })) };
}
/** Keeper: burn every due slot (one tx each) from the platform wallet. Idempotent - a burned slot carries its signature. */
export async function runBurns({ dry = false, log = () => {}, only = null } = {}) { assertLegacyMoneyPath('runBurns during emergency');
  const st = ensurePlan(); const now = Math.floor(Date.now() / 1000); const due = only ? st.schedule.filter(s => only.includes(s.i) && !s.sig) : st.schedule.filter(s => !s.sig && !s.failed && s.at <= now); if (!due.length) return { burned: 0 }; /* `only`: a manual burn runs just its own slot(s), so a starving scheduled slot ahead of it cannot block it (ui.76) */
  if (dry) { log(`  ember-burn: (dry) ${due.length} slot(s) due · ${due.reduce((a, s) => a + s.amount, 0).toLocaleString()} $EMBER`); return { burned: 0, due: due.length }; }
  const conn = solanaConnection(); const owner = platformKeypair(); const mint = new PublicKey(st.mint); const info = await conn.getAccountInfo(mint); const program = info?.owner?.equals(TOKEN_2022_PROGRAM_ID) ? TOKEN_2022_PROGRAM_ID : TOKEN_PROGRAM_ID; const ata = getAssociatedTokenAddressSync(mint, owner.publicKey, false, program);
  let have = await getAccount(conn, ata, 'confirmed', program).then(a => Number(a.amount) / 10 ** PLAN.decimals).catch(() => 0); const usd = await jupiterUsdPrice(st.mint).catch(() => 0); let n = 0;
  for (const s of (only ? due : due.slice(0, 6))) { // at most 6 catch-up burns per tick
    if (have < s.amount) { log(`  ember-burn: wallet holds ${have.toLocaleString()} $EMBER, ${s.extra ? 'the extra burn' : `slot ${s.i + 1}`} needs ${s.amount.toLocaleString()}, ${only ? 'not enough in the platform wallet' : 'waiting for a top-up'}`); if (only) continue; break; }
    try { const tx = new Transaction().add(createBurnCheckedInstruction(ata, mint, owner.publicKey, BigInt(Math.round(s.amount * 10 ** PLAN.decimals)), PLAN.decimals, [], program)); withPriorityFee(tx); tx.feePayer = owner.publicKey; const bh = await conn.getLatestBlockhash('confirmed'); tx.recentBlockhash = bh.blockhash; tx.sign(owner); const sig = await sendRaw(tx.serialize(), { lastValidBlockHeight: bh.lastValidBlockHeight });
      s.sig = sig; s.burnedAt = Math.floor(Date.now() / 1000); have -= s.amount; n++; save();
      const burnedSoFar = st.schedule.filter(x => x.sig).reduce((a, x) => a + x.amount, 0);
      recordPayout({ kind: 'burn', mode: 'burn', pool: 'ember-burn', symbol: st.symbol, quoteMint: st.mint, quoteTicker: st.symbol, quoteDecimals: PLAN.decimals, quoteUsd: usd, amount: 0, paidQuote: 0, burned: s.amount, burnedUsd: s.amount * usd, note: s.extra ? 'manual extra burn' : s.forced ? `scheduled burn ${s.i + 1}/${st.schedule.length} (forced early)` : `scheduled burn ${s.i + 1}/${st.schedule.length}`, signature: sig, claimed: 0, at: s.burnedAt });
      emit({ kind: 'burn', pool: 'ember-burn', mint: st.mint, symbol: st.symbol, usd: s.amount * usd, extra: { amount: s.amount, burnedSoFar, total: st.total }, text: `🔥 Ember burned ${s.amount.toLocaleString()} $EMBER · ${(burnedSoFar / 1e6).toFixed(2)}M of ${(st.total / 1e6).toFixed(0)}M` });
      log(`  ember-burn: burned ${s.amount.toLocaleString()} $EMBER (slot ${s.i + 1}/${st.schedule.length}) · ${sig}`); }
    catch (e) { s.failed = String(e?.message || e).slice(0, 80); save(); log(`  ember-burn: slot ${s.i + 1} failed · ${s.failed}`); }
  }
  return { burned: n, due: due.length };
}
/** Manual burns. `burnNext(n)` fires the next n unburned scheduled slots now (the schedule total is unchanged, it just runs ahead);
 *  `burnExtra(amount)` burns an extra amount outside the schedule (recorded as an extra slot, shown with the rest). */
export async function burnNext(n, { log = () => {} } = {}) { const st = ensurePlan(); const slots = st.schedule.filter(s => !s.sig && !s.failed).slice(0, n); for (const s of slots) { s.scheduledAt = s.at; s.at = Math.floor(Date.now() / 1000) - 1; s.forced = true; } save(); return runBurns({ log, only: slots.map(s => s.i) }); }
/** An extra burn is its own slot and runs alone: if the wallet cannot cover it (or the tx fails) the slot is dropped again, so a failed manual burn never lingers as a due slot the keeper fires later. */
export async function burnExtra(amount, { log = () => {} } = {}) { const st = ensurePlan(); if (!(amount > 0)) throw new Error('amount'); const i = st.schedule.length; const slot = { i, at: Math.floor(Date.now() / 1000) - 1, amount, extra: true }; st.schedule.push(slot); save(); const r = await runBurns({ log, only: [i] }); if (!slot.sig) { st.schedule = st.schedule.filter(x => x !== slot); save(); } return r; }
/** 🔥 ui.125: the SURPLUS burn. Beside the fee buybacks, whenever the platform wallet holds more $EMBER than it owes (every module pot, owed
 *  holder share, X escrow, basket stock, unburned scheduled slots, the treasury reserve) plus a floor (SOLANA_EMBER_BURN_FLOOR, 1,000),
 *  one extra burn goes out on every 3-minute lane pass: a random size from SOLANA_EMBER_SURPLUS_SIZES (100, 200, 300, 500) that the free
 *  balance covers, so the wallet never ends under the floor. Nothing is bought for it and no pot is touched: it only burns what would
 *  otherwise sit in the wallet. Off with SOLANA_EMBER_SURPLUS_BURN=0. */
export const SURPLUS = {
  get enabled() { return String(process.env.SOLANA_EMBER_SURPLUS_BURN ?? '1') !== '0'; },
  get floor() { return Math.max(0, Number(process.env.SOLANA_EMBER_BURN_FLOOR || 1000)); },
  get sizes() { const v = String(process.env.SOLANA_EMBER_SURPLUS_SIZES || '100,200,300,500').split(',').map(x => Number(x.trim())).filter(x => x > 0); return v.length ? v.sort((a, b) => a - b) : [100, 200, 300, 500]; },
  get maxPerBurn() { return Math.max(1, Number(process.env.SOLANA_EMBER_SURPLUS_MAX || 500)); },
  get reserveOwed() { return String(process.env.SOLANA_EMBER_SURPLUS_RESERVE_OWED || '0') === '1'; },   /* ui.127: off by default. The floor is the only reserve; what the ledgers say the wallet owes is shown, not subtracted */
  get extraBuySol() { return Math.max(0, Number(process.env.SOLANA_EMBER_EXTRA_BUY_SOL || 0)); },        /* ui.127: SOL spent on every lane pass to buy $EMBER and burn it (0 = off) */
  get solBuffer() { return Math.max(0.05, Number(process.env.SOLANA_EMBER_EXTRA_BUY_SOL_BUFFER || process.env.SOLANA_TREASURY_SOL_BUFFER || 1)); },
};
/** Which size to burn from what is free. Pure: `pick` in [0,1) chooses among the sizes that fit; 0 when nothing fits. */
export function surplusAmount(freeUi, sizes = SURPLUS.sizes, pick = Math.random(), maxPerBurn = SURPLUS.maxPerBurn) {
  const fit = sizes.filter(x => x <= freeUi && x <= maxPerBurn); if (!fit.length) return 0; return fit[Math.min(fit.length - 1, Math.floor(pick * fit.length))];
}
/** What the ledgers say the wallet owes in $EMBER, by source (informational from ui.127; subtracted only with SOLANA_EMBER_SURPLUS_RESERVE_OWED=1). */
export async function owedBreakdown() {
  const d = 10 ** PLAN.decimals; const parts = {}; const mint = PLAN.mint;
  try { const md = await import('./modes.mjs'); const { listLaunches } = await import('./dbc.mjs'); const st = md.readModeState(); const launches = listLaunches(); const quoteOf = new Map(launches.map(l => [l.pool, l.quoteMint])); let pots = 0n, owedPay = 0n, unburned = 0n;
    for (const [key, v] of Object.entries(st)) { const pool = key.split('#')[0]; if (quoteOf.get(pool) === mint) for (const f of ['pendingRaw', 'parkedRaw', 'jackpotRaw', 'carryRaw', 'owedRaw', 'carryPayRaw']) pots += BigInt(v[f] || '0'); if (v.owedPayMint === mint) owedPay += BigInt(v.owedPayRaw || '0'); }
    for (const l of launches) if (l.mint === mint) unburned += BigInt(st[l.pool]?.unburnedRaw || '0');
    parts.pots = Number(pots) / d; parts.owedHolders = Number(owedPay) / d; parts.unburnedBuyback = Number(unburned) / d; } catch {}
  try { if (process.env.EMBER_BURN_ENABLED === '1') { const plan = ensurePlan(); parts.scheduledSlots = (plan.schedule || []).filter(s => !s.sig).reduce((a, s) => a + Number(s.amount || 0), 0); } } catch {}
  try { const X = await import('./xid.mjs'); parts.xEscrow = Number(X.escrowTotals()[mint] || 0n) / d; } catch {}
  try { const B = await import('./basket.mjs'); parts.basket = Number(B.basketObligations().get(mint) || 0n) / d; } catch {}
  for (const part of String(process.env.SOLANA_TREASURY_RESERVE || '').split(',')) { const [m, a] = part.split(':'); if (m?.trim() === mint && Number(a) > 0) parts.treasuryReserve = Number(a); }
  return { total: Object.values(parts).reduce((a, v) => a + v, 0), parts };
}
/** What the wallet holds, what it owes, what is free above the floor. Read-only. */
export async function surplusView() {
  const conn = solanaConnection(); const owner = platformPubkey(); const mint = new PublicKey(PLAN.mint); const info = await conn.getAccountInfo(mint); const program = info?.owner?.equals(TOKEN_2022_PROGRAM_ID) ? TOKEN_2022_PROGRAM_ID : TOKEN_PROGRAM_ID;
  const ata = getAssociatedTokenAddressSync(mint, owner, false, program); const balanceRaw = await getAccount(conn, ata, 'confirmed', program).then(a => a.amount).catch(() => 0n);
  const d = 10 ** PLAN.decimals; const owedParts = await owedBreakdown().catch(() => ({ total: 0, parts: {} }));
  const balance = Number(balanceRaw) / d; const owed = owedParts.total; const free = Math.max(0, balance - (SURPLUS.reserveOwed ? owed : 0) - SURPLUS.floor);
  const st = load(); return { enabled: SURPLUS.enabled, floor: SURPLUS.floor, sizes: SURPLUS.sizes, reserveOwed: SURPLUS.reserveOwed, balance, owed, owedParts: owedParts.parts, free, ata: ata.toBase58(), program, burned: Number(st?.surplus?.burned || 0), burns: Number(st?.surplus?.burns || 0), lastAt: Number(st?.surplus?.lastAt || 0), lastAmount: Number(st?.surplus?.lastAmount || 0), lastSig: String(st?.surplus?.lastSig || ''), extraBuySol: SURPLUS.extraBuySol, extraBought: Number(st?.surplus?.extraBought || 0), extraBuys: Number(st?.surplus?.extraBuys || 0), extraSpentSol: Number(st?.surplus?.extraSpentSol || 0) };
}
/** 🔥 ui.127: the extra buy. When SOLANA_EMBER_EXTRA_BUY_SOL is set, every lane pass spends that much SOL from the platform wallet to buy $EMBER
 *  through Jupiter and burns everything the swap brought, keeping SOLANA_EMBER_EXTRA_BUY_SOL_BUFFER (1 SOL) for fees. Recorded like every burn. */
export async function extraBuyAndBurn({ dry = false, log = () => {} } = {}) {
  assertLegacyMoneyPath('extra buy during emergency'); const sol = SURPLUS.extraBuySol; if (!(sol > 0)) return { skipped: 'off (SOLANA_EMBER_EXTRA_BUY_SOL=0)' };
  const conn = solanaConnection(); const owner = platformKeypair(); const have = Number(await conn.getBalance(owner.publicKey, 'confirmed')) / 1e9;
  if (have - sol < SURPLUS.solBuffer) return { skipped: `wallet holds ${have.toFixed(3)} SOL, the buy (${sol}) would go under the ${SURPLUS.solBuffer} SOL fee buffer` };
  if (dry) { log(`  ember-extra: (dry) would spend ${sol} SOL on $EMBER and burn it`); return { dry: true, sol }; }
  const md = await import('./modes.mjs'); const { SOL_MINT_ADDRESS } = await import('./dbc.mjs'); const mint = new PublicKey(PLAN.mint); const info = await conn.getAccountInfo(mint); const program = info?.owner?.equals(TOKEN_2022_PROGRAM_ID) ? TOKEN_2022_PROGRAM_ID : TOKEN_PROGRAM_ID; const ata = getAssociatedTokenAddressSync(mint, owner.publicKey, false, program);
  const r = await md.swapExactDetailed(SOL_MINT_ADDRESS, PLAN.mint, BigInt(Math.round(sol * 1e9)), owner); const boughtRaw = BigInt(r.out || 0n); if (boughtRaw <= 0n) throw new Error('the swap brought nothing');
  const bought = Number(boughtRaw) / 10 ** PLAN.decimals; const usd = await jupiterUsdPrice(PLAN.mint).catch(() => 0);
  const tx = new Transaction().add(createBurnCheckedInstruction(ata, mint, owner.publicKey, boughtRaw, PLAN.decimals, [], program)); withPriorityFee(tx); tx.feePayer = owner.publicKey; const bh = await conn.getLatestBlockhash('confirmed'); tx.recentBlockhash = bh.blockhash; tx.sign(owner);
  const sig = await sendRaw(tx.serialize(), { lastValidBlockHeight: bh.lastValidBlockHeight }); const now = Math.floor(Date.now() / 1000);
  let st = load(); if (!st) st = ensurePlan(); st.surplus = { ...(st.surplus || {}), extraBought: Number(st.surplus?.extraBought || 0) + bought, extraBuys: Number(st.surplus?.extraBuys || 0) + 1, extraSpentSol: Number(st.surplus?.extraSpentSol || 0) + sol, extraLastAt: now, extraLastSig: sig }; state = st; save();
  recordPayout({ kind: 'burn', mode: 'burn', pool: 'ember-burn', symbol: PLAN.symbol, quoteMint: PLAN.mint, quoteTicker: PLAN.symbol, quoteDecimals: PLAN.decimals, quoteUsd: usd, amount: 0, paidQuote: 0, burned: bought, burnedUsd: bought * usd, burnSymbol: 'EMBER', note: `extra buy & burn: ${sol} SOL → ${bought.toFixed(2)} $EMBER burned`, signature: sig, buySig: r.sig, at: now });
  emit({ kind: 'burn', pool: 'ember-burn', mint: PLAN.mint, symbol: PLAN.symbol, usd: bought * usd, extra: { amount: bought, extraBuy: true, sol }, text: `🔥 Ember bought ${bought.toLocaleString(undefined, { maximumFractionDigits: 0 })} $EMBER with ${sol} SOL and burned it` });
  log(`  ember-extra: ${sol} SOL → ${bought.toFixed(2)} $EMBER burned · swap ${r.sig} · burn ${sig}`); return { sol, bought, sig, buySig: r.sig };
}
/** The surplus counters, no RPC (for the /burnplan route and the coin card). */
export function surplusSummary() { const st = load(); const x = st?.surplus || {}; return { enabled: SURPLUS.enabled, floor: SURPLUS.floor, sizes: SURPLUS.sizes, reserveOwed: SURPLUS.reserveOwed, burned: Number(x.burned || 0), burns: Number(x.burns || 0), lastAt: Number(x.lastAt || 0), lastAmount: Number(x.lastAmount || 0), lastSig: String(x.lastSig || ''), extraBuySol: SURPLUS.extraBuySol, extraBought: Number(x.extraBought || 0), extraBuys: Number(x.extraBuys || 0), extraSpentSol: Number(x.extraSpentSol || 0), extraLastAt: Number(x.extraLastAt || 0) }; }
/** One surplus burn, if the free balance covers a size. Records it in the plan file (`surplus`), the ledger (kind burn, pool ember-burn) and the feed. */
export async function surplusBurn({ dry = false, log = () => {} } = {}) {
  assertLegacyMoneyPath('surplus burn during emergency'); if (!SURPLUS.enabled) return { skipped: 'off (SOLANA_EMBER_SURPLUS_BURN=0)' };
  { const K = await import('./keeper.mjs'); if (K.keeperBusy()) return { skipped: 'keeper busy: a holder round may be between its swap and its payout' }; } /* ui.127: never burn what a round just bought for its holders */
  const v = await surplusView(); const amount = surplusAmount(v.free); if (!amount) return { skipped: `free ${v.free.toFixed(2)} $EMBER under the smallest size (balance ${v.balance.toFixed(2)}, owed ${v.owed.toFixed(2)}, floor ${v.floor})`, ...v };
  if (dry) { log(`  ember-surplus: (dry) would burn ${amount} $EMBER (free ${v.free.toFixed(2)} above the ${v.floor} floor)`); return { dry: true, amount, ...v }; }
  const conn = solanaConnection(); const owner = platformKeypair(); const mint = new PublicKey(PLAN.mint); const ata = new PublicKey(v.ata); const usd = await jupiterUsdPrice(PLAN.mint).catch(() => 0);
  const tx = new Transaction().add(createBurnCheckedInstruction(ata, mint, owner.publicKey, BigInt(Math.round(amount * 10 ** PLAN.decimals)), PLAN.decimals, [], v.program)); withPriorityFee(tx); tx.feePayer = owner.publicKey; const bh = await conn.getLatestBlockhash('confirmed'); tx.recentBlockhash = bh.blockhash; tx.sign(owner);
  const sig = await sendRaw(tx.serialize(), { lastValidBlockHeight: bh.lastValidBlockHeight }); const now = Math.floor(Date.now() / 1000);
  let st = load(); if (!st) st = ensurePlan(); st.surplus = { burned: Number(st.surplus?.burned || 0) + amount, burns: Number(st.surplus?.burns || 0) + 1, lastAt: now, lastAmount: amount, lastSig: sig }; state = st; save();
  recordPayout({ kind: 'burn', mode: 'burn', pool: 'ember-burn', symbol: PLAN.symbol, quoteMint: PLAN.mint, quoteTicker: PLAN.symbol, quoteDecimals: PLAN.decimals, quoteUsd: usd, amount: 0, paidQuote: 0, burned: amount, burnedUsd: amount * usd, note: `surplus burn: the platform wallet held ${v.balance.toFixed(0)} $EMBER, ${v.owed.toFixed(0)} owed, floor ${v.floor}`, signature: sig, at: now });
  emit({ kind: 'burn', pool: 'ember-burn', mint: PLAN.mint, symbol: PLAN.symbol, usd: amount * usd, extra: { amount, surplus: true, burnedSoFar: st.surplus.burned }, text: `🔥 Ember burned ${amount.toLocaleString()} $EMBER from the treasury surplus · ${st.surplus.burned.toLocaleString()} so far` });
  log(`  ember-surplus: burned ${amount} $EMBER · free was ${v.free.toFixed(2)} above the ${v.floor} floor · ${sig}`); return { amount, sig, ...v, free: v.free - amount };
}
export function resetPlan() { const st = load(); if (st) { const done = st.schedule.filter(s => s.sig); st.history = [...(st.history || []), { total: st.total, burned: done.reduce((a, s) => a + s.amount, 0), burns: done.length, start: st.start, endedAt: Math.floor(Date.now() / 1000), seed: st.seed }]; st.total = -1; st.seed = randomBytes(16).toString('hex'); state = st; save(); } return ensurePlan(); }
export function clearBurnFailures() { const st = ensurePlan(); let n = 0; for (const s of st.schedule) if (s.failed) { delete s.failed; n++; } save(); return n; }
export const _platformPubkey = platformPubkey;
