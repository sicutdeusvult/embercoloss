// 🕶️ Veil (ui.187): the private-mode holder module. A round does not pay anyone on the spot. Each ghost holder's share is cut into NOTES of one
// fixed size (the launch picks $5, $10 or $25); the remainder stays on the holder's carry and joins the next round. Every note is queued with its own
// random moment inside the next interval and paid on its own, to a FRESH one-time address (ghost.mjs), with the memo and the fee lamports a ghost
// payout carries. On chain the platform wallet pays a stream of equal-sized notes to addresses that appear once, at moments that belong to no round:
// no amount says which holder, no timing says which coin, no address says who. A holder who is not ghost gets nothing until they go ghost: their share
// accrues on the carry (reason `not-ghost`) and is cut into notes the first round after they register.
//
// Books: queued notes are money the platform wallet owes (`veilQueuedRaw` per pool, in keeper.obligationsBreakdown), so no other module can spend it.
// Files: .data/solana-veil-queue.json (the notes to pay: pool, quote mint, real wallet, raw, dueAt). The real wallet is in this file only: the public log
// gets the one-time address alone.
import fs from 'node:fs';
import path from 'node:path';
import { readJsonSafe, atomicWrite } from './fsutil.mjs';

export const VEIL_NOTE_USD = [5, 10, 25]; export const VEIL_NOTE_DEFAULT = 10;
export const normalizeVeilNote = v => (VEIL_NOTE_USD.includes(Number(v)) ? Number(v) : VEIL_NOTE_DEFAULT);
const dataDir = () => path.dirname(path.resolve(process.env.SOLANA_LAUNCHES_FILE || '.data/solana-launches.json'));
const file = () => path.resolve(process.env.SOLANA_VEIL_FILE || path.join(dataDir(), 'solana-veil-queue.json'));
let mem = null, memMtime = 0; const mtime = () => { try { return fs.statSync(file()).mtimeMs || 0; } catch { return 0; } };
const load = () => { const m = mtime(); if (!mem || memMtime !== m) { mem = readJsonSafe(file(), null) || { next: 1, notes: [] }; memMtime = m; } return mem; };
const save = () => { atomicWrite(file(), JSON.stringify(mem)); memMtime = mtime(); };
export const _resetVeilForTest = () => { mem = null; memMtime = 0; };

/** Cut one holder's share (raw units) into notes of `noteRaw`: { notes, rest }. Pure. */
export function cutNotes(shareRaw, noteRaw) { const s = BigInt(shareRaw), n = BigInt(noteRaw); if (n <= 0n || s < n) return { notes: 0, rest: s }; const k = s / n; return { notes: Number(k), rest: s - k * n }; }
/** Spread `count` notes over the coming interval: each gets its own moment, at least a minute out, never two of one holder in the same minute if the
 *  interval allows it. `rand` in [0, 1). Pure. */
export function scheduleNotes(count, now, intervalS, rand = Math.random) { const span = Math.max(120, Number(intervalS) || 3600); const out = []; for (let i = 0; i < count; i++) out.push(now + 60 + Math.floor(rand() * (span - 60))); return out.sort((a, b) => a - b); }
/** Queue a round: every ghost holder's share becomes notes; the rest (and every non-ghost holder's whole share) is carried. Pure given its inputs:
 *  recipients [{ owner, raw }], `metaOf(owner)` → meta or '' (ghost registry), returns { queued: [{ owner, raw, dueAt }], carried: [{ ...r, raw, reason }] }. */
export function planRound(recipients, { noteRaw, now, intervalS, metaOf, rand = Math.random }) {
  const queued = [], carried = [];
  for (const r of recipients) { const raw = BigInt(r.raw || 0); if (raw <= 0n) continue; if (!metaOf(r.owner)) { carried.push({ ...r, raw, reason: 'not-ghost' }); continue; }
    const { notes, rest } = cutNotes(raw, noteRaw); const times = scheduleNotes(notes, now, intervalS, rand); for (const dueAt of times) queued.push({ owner: r.owner, raw: BigInt(noteRaw), dueAt }); if (rest > 0n) carried.push({ ...r, raw: rest, reason: 'under-note' }); }
  return { queued, carried };
}
/** Put a round's notes on the queue (the money stays in the platform wallet, booked to this pool). */
export function enqueue(l, notes, { noteUsd }) { const q = load(); const at = Math.floor(Date.now() / 1000); for (const n of notes) q.notes.push({ id: q.next++, pool: l.pool, symbol: l.symbol, mint: l.quoteMint, dec: l.quoteDecimals || 9, owner: n.owner, raw: String(n.raw), dueAt: n.dueAt, at, noteUsd }); save(); return notes.length; }
export const queuedFor = pool => load().notes.filter(n => n.pool === pool);
export const queuedRawByPool = () => { const by = new Map(); for (const n of load().notes) by.set(n.pool, (by.get(n.pool) || 0n) + BigInt(n.raw)); return by; };
/** What the wallet owes for queued notes, per quote mint (keeper.obligationsBreakdown). */
export function veilObligations() { const by = new Map(); for (const n of load().notes) by.set(n.mint, (by.get(n.mint) || 0n) + BigInt(n.raw)); return by; }
export function dueNotes(now, { only = '' } = {}) { return load().notes.filter(n => n.dueAt <= now && (!only || n.pool === only || n.symbol === only)); }
/** The coin page's view of a Veil coin's queue. */
export function veilView(l) { const notes = queuedFor(l.pool); const dec = l.quoteDecimals || 9; const raw = notes.reduce((a, n) => a + BigInt(n.raw), 0n); return { noteUsd: normalizeVeilNote(l.veilNoteUsd), queued: notes.length, queuedQuote: Number(raw) / 10 ** dec, nextDueAt: notes.length ? Math.min(...notes.map(n => n.dueAt)) : 0, holdersQueued: new Set(notes.map(n => n.owner)).size }; }

/** Pay every note that is due: each to a fresh one-time address, one payer call per pool (batched inside the payer, every row its own memo and dust).
 *  `pay(l, recipients)` → { paid, carried } is modes.payQuote in production; a note the payer carried stays queued for the next tick. Never the wallet in
 *  the public log: unghostify logs R + address + amount only. Returns { paid, carried, pools }. */
export async function drainNotes({ now = Math.floor(Date.now() / 1000), only = '', log = () => {}, pay, ghost, launches, platform, record = () => {} } = {}) {
  const due = dueNotes(now, { only }); if (!due.length) return { paid: 0, carried: 0, pools: 0 };
  const byPool = new Map(); for (const n of due) { if (!byPool.has(n.pool)) byPool.set(n.pool, []); byPool.get(n.pool).push(n); } let paidN = 0, carriedN = 0;
  for (const [pool, notes] of byPool) { const l = launches.find(x => x.pool === pool); if (!l) continue;
    const g = ghost.ghostify(notes.map(n => ({ owner: n.owner, raw: BigInt(n.raw), noteId: n.id })), { only: true }); if (g.held.length) log(`  🕶️ ${l.symbol}: ${g.held.length} note(s) wait, their holder left ghost`);
    if (!g.recipients.length) continue; let paid = [], carried = [];
    try { ({ paid, carried } = await pay({ ...l, quoteMint: l.quoteMint, quoteDecimals: l.quoteDecimals }, g.recipients, platform)); } catch (e) { log(`  🕶️ ${l.symbol}: notes not paid this tick · ${String(e?.message || e).slice(0, 120)}`); continue; }
    const u = ghost.unghostify(paid, carried, { l, now }); const paidIds = new Set(u.paid.filter(r => r.signature).map(r => r.noteId)); const q = load(); q.notes = q.notes.filter(n => !paidIds.has(n.id)); save();
    const dec = l.quoteDecimals || 9; const sum = u.paid.filter(r => r.signature).reduce((a, r) => a + BigInt(r.raw), 0n); paidN += paidIds.size; carriedN += u.carried.length;
    record({ l, paid: u.paid.filter(r => r.signature), raw: sum, now }); log(`  🕶️ ${l.symbol}: ${paidIds.size} note(s) of ${Number(notes[0].raw) / 10 ** dec} ${l.quoteTicker} paid to ${paidIds.size} one-time address(es)${u.carried.length ? `, ${u.carried.length} carried` : ''}`); }
  return { paid: paidN, carried: carriedN, pools: byPool.size };
}
