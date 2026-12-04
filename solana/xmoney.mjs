// 💵 X Money (ui.119, live rail ui.205): a coin's fees pay an X handle in dollars. The creator names a handle at launch; every round the
// module side is swapped to USDC and BOOKED to that handle, net of the platform's cut; the USDC stays in the platform wallet as an obligation.
// Payouts fire at milestones ($5, $10, $20, $50, $100, $250, $500, $1,000, then every $1,000): the whole unpaid balance goes into the payout
// queue. Since ui.205 the keeper PAYS the queue itself, on-chain: MoonPay's PayBox resolves the handle to the wallet its owner connected
// (solana/paybox.mjs), the USDC goes straight there from the platform wallet, and the tx signature is the receipt (solana/xmoney-pay.mjs).
// The first wallet a handle resolves to is PINNED here; if PayBox ever answers with a different one (handles change hands), the payout is
// HELD for the operator instead of paid. A handle not on PayBox yet keeps its money booked; globally claimable the day it opts in. The old
// manual desk (/admin/xmoney, X Money P2P + pasted receipt) still works and still marks sends the same way. A handle can opt out, after
// which its coins' fees go to the Ember treasury. This file is the ledger and the rules; nothing here touches the chain or PayBox.
// State: <data dir>/solana-xmoney.json (XMONEY_FILE). Money never lives here: the USDC is in the platform wallet until a send lands.
import fs from 'node:fs';
import path from 'node:path';
import { readJsonSafe, atomicWrite } from './fsutil.mjs';
import { normHandle, isHandle } from './xid.mjs';
import { MILESTONES } from './xpost.mjs';

const env = (k, d) => (process.env[k] === undefined || process.env[k] === '' ? d : process.env[k]);
const clampN = (v, lo, hi, d) => { const n = Number(v); return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : d; };
export const XMONEY = {
  get enabled() { const v = env('XMONEY_ENABLED', ''); if (v === '1') return true; if (v === '0') return false; return Boolean(String(process.env.PAYBOX_API_KEY || '').trim()); }, /* ui.205: a PayBox key opens the module (the keeper can pay on-chain); XMONEY_ENABLED=1/0 still forces it either way */
  get paybox() { return Boolean(String(process.env.PAYBOX_API_KEY || '').trim()); },               /* is the on-chain rail configured? (the key itself lives with solana/paybox.mjs) */
  get cutBps() { return clampN(env('XMONEY_CUT_BPS', 3000), 0, 5000, 3000); },                     /* ui.205: 30% platform / 70% handle; the platform side funds the rail, the swaps and the sends (XMONEY_CUT_BPS to change) */
  get expiryDays() { return clampN(env('XMONEY_EXPIRY_DAYS', 14), 1, 60, 14); },                   /* X Money returns an unclaimed send after this long */
  get sender() { return String(env('XMONEY_SENDER_HANDLE', 'embercurve')).replace(/^@/, ''); },     /* the X account the dollars come from */
  get milestones() { const raw = String(env('XMONEY_MILESTONES', '')).split(',').map(x => Number(x.trim())).filter(x => x > 0); return raw.length ? raw.sort((a, b) => a - b) : MILESTONES; },
  /* 💵 ui.236: milestone speed per handle, set by the first coin that books it. fast = small creators feel it at $2; whale = fewer, fatter drops. */
  get minUsd() { return clampN(env('XMONEY_MIN_USD', 1), 0.01, 1000, 1); },                          /* a round under this waits (the swap is not worth it) */
  get file() { return file(); },
};
const file = () => path.resolve(env('XMONEY_FILE', '') || path.join(path.dirname(path.resolve(env('SOLANA_LAUNCHES_FILE', '.data/solana-launches.json'))), 'solana-xmoney.json'));
let state = null; let stateMtime = 0;
const empty = () => ({ handles: {}, queue: [], offramp: { movedRaw: '0', log: [] }, seq: 0, sends: 0, sentUsd: 0 });
const load = () => { let mt = 0; try { mt = fs.statSync(file()).mtimeMs; } catch {} if (!state || (mt && mt !== stateMtime)) { state = readJsonSafe(file(), null) || empty(); state.handles ||= {}; state.queue ||= []; state.offramp ||= { movedRaw: '0', log: [] }; stateMtime = mt; } return state; };
const save = () => { try { fs.mkdirSync(path.dirname(file()), { recursive: true }); atomicWrite(file(), JSON.stringify(state)); try { stateMtime = fs.statSync(file()).mtimeMs; } catch {} } catch {} };
export const _resetForTest = () => { state = empty(); try { stateMtime = fs.statSync(file()).mtimeMs; } catch { stateMtime = 0; } };
const now = () => Math.floor(Date.now() / 1000);
const num = v => (Number.isFinite(Number(v)) ? Number(v) : 0);
const round2 = v => Math.round(num(v) * 100) / 100;
export { normHandle, isHandle };

/** The next milestone above `paidSoFar` (paid + queued): the ladder, then every $1,000. Pure. */
export const MILESTONE_SETS = { fast: [2, 5, 10, 20, 50, 100, 250, 500, 1000], whale: [100, 250, 500, 1000] };
export const milestonesForSpeed = speed => MILESTONE_SETS[String(speed || '')] || XMONEY.milestones;
export function nextMilestone(paidSoFar, speed = '') { const ladder = milestonesForSpeed(speed); const p = num(paidSoFar); for (const m of ladder) if (m > p + 1e-9) return m; const top = ladder[ladder.length - 1]; const step = 1000; return Math.max(top, Math.floor(p / step) * step + step); }
/** Is a handle's balance due for a payout: what it has been paid or queued plus what is unpaid reaches the next milestone. Pure. */
export function dueOf(h) { const paidSoFar = num(h?.paidUsd) + num(h?.queuedUsd); const next = nextMilestone(paidSoFar, h?.speed); return { next, toNext: round2(Math.max(0, next - paidSoFar - num(h?.unpaidUsd))), due: !h?.optOut && num(h?.unpaidUsd) > 0 && paidSoFar + num(h?.unpaidUsd) >= next - 1e-9 }; }
const handleRec = (st, handle) => { const h = normHandle(handle); return (st.handles[h] ||= { handle: h, grossUsd: 0, cutUsd: 0, netUsd: 0, paidUsd: 0, queuedUsd: 0, unpaidUsd: 0, returnedUsd: 0, writtenOffUsd: 0, rounds: 0, coins: {}, firstAt: 0, lastAt: 0, optOut: null, notices: [] }); };
export function handleOf(handle) { const h = load().handles[normHandle(handle)]; return h ? JSON.parse(JSON.stringify(h)) : null; }
export const isOptedOut = handle => Boolean(load().handles[normHandle(handle)]?.optOut);

/** Book one round's USDC for the coin's handle. The cut comes off here; the rest is the handle's, unpaid until a send. Returns what happened. */
export function book(l, { usdcRaw, at = now(), sig = '' } = {}) {
  const st = load(); const handle = normHandle(l.xHandle); if (!isHandle(handle)) throw new Error('the coin has no X handle to pay'); const raw = BigInt(usdcRaw || 0n); if (raw <= 0n) return { handle, grossUsd: 0, cutUsd: 0, netUsd: 0 };
  const gross = Number(raw) / 1e6; const cutBps = l?.xCharity ? Math.min(XMONEY.cutBps, 1000) : XMONEY.cutBps; /* 💚 ui.236: a charity coin keeps the platform cut at 10% */
  const cut = round2(gross * cutBps / 10_000); const net = round2(gross - cut); const h = handleRec(st, handle);
  if (!h.speed && ['fast', 'standard', 'whale'].includes(String(l?.xSpeed))) h.speed = String(l.xSpeed); /* ui.236: the first coin sets the handle's milestone speed */
  h.grossUsd = round2(h.grossUsd + gross); h.cutUsd = round2(h.cutUsd + cut); h.netUsd = round2(h.netUsd + net); h.unpaidUsd = round2(h.unpaidUsd + net); h.rounds = num(h.rounds) + 1; h.firstAt = h.firstAt || at; h.lastAt = at;
  const c = (h.coins[l.pool] ||= { pool: l.pool, mint: l.mint, symbol: l.symbol, grossUsd: 0, netUsd: 0, rounds: 0, lastAt: 0 }); c.grossUsd = round2(c.grossUsd + gross); c.netUsd = round2(c.netUsd + net); c.rounds++; c.lastAt = at; c.symbol = l.symbol; c.mint = l.mint;
  st.reservedRaw = (BigInt(st.reservedRaw || '0') + BigInt(Math.round(net * 1e6))).toString(); /* the handle's USDC stays in the platform wallet until it is off-ramped */
  save(); const d = dueOf(h); return { handle, grossUsd: round2(gross), cutUsd: cut, netUsd: net, unpaidUsd: h.unpaidUsd, paidUsd: h.paidUsd, next: d.next, toNext: d.toNext, due: d.due, sig };
}
/** Every handle whose balance reached its milestone gets ONE open payout for its whole unpaid balance. Returns the new queue items. */
export function enqueueDue({ t = now() } = {}) {
  const st = load(); const out = [];
  for (const h of Object.values(st.handles)) { if (h.optOut) continue; if (st.queue.some(q => q.handle === h.handle && ['due', 'sending', 'held'].includes(q.status))) continue; const d = dueOf(h); if (!d.due) continue;
    const usd = Math.floor(h.unpaidUsd * 100) / 100; if (!(usd >= 0.01)) continue; st.seq = num(st.seq) + 1; const item = { id: `xm${st.seq}`, handle: h.handle, usd, milestone: d.next, createdAt: t, status: 'due', coins: Object.values(h.coins).map(c => c.symbol).slice(0, 6) };
    st.queue.unshift(item); h.unpaidUsd = round2(h.unpaidUsd - usd); h.queuedUsd = round2(h.queuedUsd + usd); out.push(item); }
  if (out.length) save(); return out;
}
export const queue = ({ status = '' } = {}) => load().queue.filter(q => !status || q.status === status).map(q => ({ ...q }));
const item = (st, id) => { const q = st.queue.find(x => x.id === id); if (!q) throw new Error(`no payout ${id}`); return q; };
/** The worker (or the operator) took the item to send it: nobody else does. */
export function markSending(id, { by = '', at = now() } = {}) { const st = load(); const q = item(st, id); if (q.status !== 'due') throw new Error(`payout ${id} is ${q.status}`); q.status = 'sending'; q.sendingAt = at; q.by = by; save(); return { ...q }; }
/** The send went through: X's receipt on record, the handle's paid total up, the notice to post. */
export function markSent(id, { receipt = '', by = '', at = now(), usd = null, notice = '' } = {}) {
  const st = load(); const q = item(st, id); if (!['due', 'sending'].includes(q.status)) throw new Error(`payout ${id} is ${q.status}`); const h = handleRec(st, q.handle); const paid = usd == null ? q.usd : round2(usd);
  q.status = 'sent'; q.sentAt = at; q.receipt = String(receipt || '').slice(0, 300); q.by = by; q.sentUsd = paid; if (notice) q.notice = notice;
  h.queuedUsd = round2(Math.max(0, h.queuedUsd - q.usd)); h.paidUsd = round2(h.paidUsd + paid); if (paid < q.usd) h.unpaidUsd = round2(h.unpaidUsd + (q.usd - paid)); h.lastPaidAt = at; st.sends = num(st.sends) + 1; st.sentUsd = round2(num(st.sentUsd) + paid); save(); return { ...q, paidUsd: h.paidUsd, unpaidUsd: h.unpaidUsd };
}
/* ───────── ui.205: the PayBox rail. The keeper pays the queue on-chain; these are its bookkeeping hands. ───────── */
/** The wallet PayBox resolves for a handle is PINNED on first sight; a different answer later is a red flag (handles change hands),
 *  so it is kept as `proposed` and nothing is paid until the operator confirms it. Returns { changed, previous, address }. */
export function setWallet(handle, { address = '', evm = '', family = 'solana', at = now(), source = 'paybox' } = {}) {
  const st = load(); const h = handleRec(st, handle); const prev = h.wallet?.address || ''; if (!address) return { changed: false, previous: prev, address: prev };
  if (prev && prev !== address) { h.wallet = { ...h.wallet, proposed: { address, evm, at } }; save(); return { changed: true, previous: prev, address }; }
  h.wallet = { address, evm, family, source, firstResolvedAt: h.wallet?.firstResolvedAt || at, lastCheckedAt: at }; save(); return { changed: false, previous: prev, address };
}
export const walletOf = handle => load().handles[normHandle(handle)]?.wallet || null;
/** The operator looked at a changed wallet and accepts it: the pin moves, and every HELD payout of the handle is due again. */
export function confirmWallet(handle, { by = '', at = now() } = {}) {
  const st = load(); const h = handleRec(st, handle); const p = h.wallet?.proposed; if (!p?.address) throw new Error(`@${h.handle} has no proposed wallet to confirm`);
  h.wallet = { address: p.address, evm: p.evm || '', family: 'solana', source: 'paybox', firstResolvedAt: at, lastCheckedAt: at, confirmedBy: by };
  let released = 0; for (const q of st.queue) if (q.handle === h.handle && q.status === 'held') { q.status = 'due'; q.heldAt = undefined; q.holdReason = undefined; released++; } save(); return { handle: h.handle, address: p.address, released };
}
/** A try that failed for now (handle not on PayBox yet, RPC down, wallet short): the item stays due and carries when/why, so the payer backs off. */
export function noteTry(id, { at = now(), error = '' } = {}) { const st = load(); const q = item(st, id); if (!['due', 'sending'].includes(q.status)) throw new Error(`payout ${id} is ${q.status}`); q.status = 'due'; q.lastTryAt = at; q.tries = num(q.tries) + 1; q.lastError = String(error || '').slice(0, 200); save(); return { ...q }; }
/** Something only a person should decide (the PayBox wallet changed, the resolved wallet is blacklisted): the payout waits for the operator. */
export function holdPayout(id, { at = now(), by = '', reason = '' } = {}) { const st = load(); const q = item(st, id); if (!['due', 'sending'].includes(q.status)) throw new Error(`payout ${id} is ${q.status}`); q.status = 'held'; q.heldAt = at; q.holdReason = String(reason || '').slice(0, 200); q.by = by; save(); return { ...q }; }
/** The USDC landed in the handle's PayBox wallet: sent, with the tx signature as the receipt. Same books as markSent, rail on record. */
export function markPaidOnchain(id, { sig = '', address = '', at = now(), by = 'keeper:paybox' } = {}) {
  const st = load(); const q = item(st, id); if (!['due', 'sending'].includes(q.status)) throw new Error(`payout ${id} is ${q.status}`); const h = handleRec(st, q.handle);
  q.status = 'sent'; q.sentAt = at; q.rail = 'paybox'; q.address = String(address || '').slice(0, 64); q.receipt = String(sig || '').slice(0, 120); q.by = by; q.sentUsd = q.usd; q.lastError = undefined;
  h.queuedUsd = round2(Math.max(0, h.queuedUsd - q.usd)); h.paidUsd = round2(h.paidUsd + q.usd); h.lastPaidAt = at; st.sends = num(st.sends) + 1; st.sentUsd = round2(num(st.sentUsd) + q.usd); save(); return { ...q, paidUsd: h.paidUsd, unpaidUsd: h.unpaidUsd };
}
/** X Money gave the money back (the handle never onboarded, or blocked incoming): unpaid again, sent again at the next milestone. */
export function markReturned(id, { by = '', at = now(), reason = '' } = {}) { const st = load(); const q = item(st, id); if (!['sent', 'due', 'sending', 'held'].includes(q.status)) throw new Error(`payout ${id} is ${q.status}`); const h = handleRec(st, q.handle); const back = q.status === 'sent' ? num(q.sentUsd ?? q.usd) : q.usd; if (q.status === 'sent') { h.paidUsd = round2(Math.max(0, h.paidUsd - back)); st.sentUsd = round2(Math.max(0, num(st.sentUsd) - back)); } else h.queuedUsd = round2(Math.max(0, h.queuedUsd - q.usd)); h.unpaidUsd = round2(h.unpaidUsd + back); h.returnedUsd = round2(h.returnedUsd + back); h.returns = num(h.returns) + 1; q.status = 'returned'; q.returnedAt = at; q.returnReason = String(reason || '').slice(0, 200); q.by = by; save(); return { ...q, unpaidUsd: h.unpaidUsd }; }
/** The operator gives up on a balance (a handle that opted out with money waiting, a return that never clears): it goes to the treasury, on record. */
export function writeOff(id, { by = '', at = now(), reason = '' } = {}) { const st = load(); const q = item(st, id); if (!['due', 'sending', 'returned', 'held'].includes(q.status)) throw new Error(`payout ${id} is ${q.status}`); const h = handleRec(st, q.handle); if (q.status === 'returned') h.unpaidUsd = round2(Math.max(0, h.unpaidUsd - q.usd)); else h.queuedUsd = round2(Math.max(0, h.queuedUsd - q.usd)); h.writtenOffUsd = round2(h.writtenOffUsd + q.usd); q.status = 'writtenoff'; q.writtenOffAt = at; q.reason = String(reason || '').slice(0, 200); q.by = by; save(); return { ...q }; }
/** A handle says no: nothing more is booked for it (its coins' fees go to the Ember treasury) and its open payouts are cancelled back to unpaid, for the operator to decide. */
export function optOut(handle, { by = '', at = now(), reason = '' } = {}) { const st = load(); const h = handleRec(st, handle); h.optOut = { at, by, reason: String(reason || '').slice(0, 200) }; for (const q of st.queue) if (q.handle === h.handle && ['due', 'sending', 'held'].includes(q.status)) { q.status = 'returned'; q.returnedAt = at; q.returnReason = 'opted out'; h.queuedUsd = round2(Math.max(0, h.queuedUsd - q.usd)); h.unpaidUsd = round2(h.unpaidUsd + q.usd); } save(); return { ...h }; }
export function optIn(handle, { by = '', at = now() } = {}) { const st = load(); const h = handleRec(st, handle); h.optOut = null; h.optInAt = at; h.optInBy = by; save(); return { ...h }; }

/** USDC the platform wallet must keep for the handles: booked net, less what was moved to the exchange. */
export function reservedUsdcRaw() { const st = load(); const r = BigInt(st.reservedRaw || '0') - BigInt(st.offramp?.movedRaw || '0'); return r > 0n ? r : 0n; }
/** USDC left the platform wallet for the exchange (the off-ramp): on record, and no longer reserved. */
export function offramped(usdcRaw, { sig = '', by = '', at = now(), note = '' } = {}) { const st = load(); const raw = BigInt(usdcRaw || 0n); if (raw <= 0n) throw new Error('nothing moved'); st.offramp.movedRaw = (BigInt(st.offramp.movedRaw || '0') + raw).toString(); st.offramp.log = [{ at, usd: Number(raw) / 1e6, sig, by, note }, ...(st.offramp.log || [])].slice(0, 200); save(); return { movedUsd: Number(st.offramp.movedRaw) / 1e6, reservedUsd: Number(reservedUsdcRaw()) / 1e6 }; }
export function offrampLog(n = 20) { return (load().offramp?.log || []).slice(0, n); }

/** The text Ember posts to the handle after a send. Pure. The PayBox rail names the wallet rail and cites the tx. */
export function noticeText({ handle, usd, coins = [], receipt = '', rail = '' }) { const c = coins.length ? ` from the fees of ${coins.slice(0, 3).map(s => `$${s}`).join(', ')}${coins.length > 3 ? ` and ${coins.length - 3} more` : ''}` : ''; return rail === 'paybox'
  ? `@${handle} $${Number(usd).toFixed(2)} in USDC just landed in your PayBox wallet${c}. Traders chose you; every trade of those coins pays you, on-chain. Launched on embercurve.fun${receipt ? ` · tx: ${receipt}` : ''}`
  : `@${handle} $${Number(usd).toFixed(2)} just landed in your X Money${c}. Traders chose you; every trade of those coins pays you, in dollars. Launched on embercurve.fun${receipt ? ` · receipt: ${receipt}` : ''}`; }

/** The coin card. */
export function coinView(l) {
  const st = load(); const handle = normHandle(l?.xHandle); const h = st.handles[handle]; const d = h ? dueOf(h) : { next: nextMilestone(0), toNext: nextMilestone(0), due: false };
  const mine = st.queue.filter(q => q.handle === handle); const open = mine.find(q => ['due', 'sending'].includes(q.status)) || null; const coin = h?.coins?.[l.pool] || null;
  return { enabled: XMONEY.enabled, paybox: XMONEY.paybox, handle, url: handle ? `https://x.com/${handle}` : '', sender: XMONEY.sender, cutBps: XMONEY.cutBps, grossUsd: num(coin?.grossUsd), netUsd: num(coin?.netUsd), rounds: num(coin?.rounds), lastAt: num(coin?.lastAt),
    handleTotals: { grossUsd: num(h?.grossUsd), netUsd: num(h?.netUsd), paidUsd: num(h?.paidUsd), unpaidUsd: num(h?.unpaidUsd), queuedUsd: num(h?.queuedUsd), returnedUsd: num(h?.returnedUsd), coins: Object.keys(h?.coins || {}).length, lastPaidAt: num(h?.lastPaidAt) },
    next: d.next, toNext: d.toNext, due: d.due, open: open ? { id: open.id, usd: open.usd, status: open.status, createdAt: open.createdAt } : null, optOut: h?.optOut || null, wallet: h?.wallet?.address || '',
    receipts: mine.filter(q => q.status === 'sent').slice(0, 5).map(q => ({ id: q.id, usd: num(q.sentUsd ?? q.usd), at: q.sentAt, receipt: q.receipt || '', rail: q.rail || '' })), milestones: milestonesForSpeed(h?.speed), speed: h?.speed || 'standard', expiryDays: XMONEY.expiryDays,
    charity: Boolean(l?.xCharity), cutBpsCoin: l?.xCharity ? Math.min(XMONEY.cutBps, 1000) : XMONEY.cutBps, /* ui.236 */
    handles: (Array.isArray(l?.xHandles) && l.xHandles.length ? l.xHandles : [{ handle, bps: 10_000 }]).map(r => { const hr = st.handles[normHandle(r.handle)]; return { handle: normHandle(r.handle), bps: Number(r.bps || 0), unpaidUsd: num(hr?.unpaidUsd), paidUsd: num(hr?.paidUsd) }; }) };
}
/** The public board: what X Money has paid, to whom, and what is waiting. */
export function board({ marketRow = null } = {}) {
  const st = load(); const hs = Object.values(st.handles); const sent = st.queue.filter(q => q.status === 'sent');
  const totals = { handles: hs.length, coins: hs.reduce((a, h) => a + Object.keys(h.coins || {}).length, 0), grossUsd: round2(hs.reduce((a, h) => a + h.grossUsd, 0)), netUsd: round2(hs.reduce((a, h) => a + h.netUsd, 0)), paidUsd: round2(num(st.sentUsd)), unpaidUsd: round2(hs.reduce((a, h) => a + h.unpaidUsd + h.queuedUsd, 0)), sends: num(st.sends), due: st.queue.filter(q => q.status === 'due').length, cutBps: XMONEY.cutBps, sender: XMONEY.sender, milestones: XMONEY.milestones, paybox: XMONEY.paybox };
  const recent = sent.slice(0, 30).map(q => ({ id: q.id, handle: q.handle, usd: num(q.sentUsd ?? q.usd), at: q.sentAt, receipt: q.receipt || '', rail: q.rail || '', coins: q.coins || [] }));
  const top = hs.filter(h => !h.optOut).sort((a, b) => b.netUsd - a.netUsd).slice(0, 12).map(h => { const d = dueOf(h); return { handle: h.handle, url: `https://x.com/${h.handle}`, netUsd: h.netUsd, paidUsd: h.paidUsd, unpaidUsd: round2(h.unpaidUsd + h.queuedUsd), next: d.next, wallet: h.wallet?.address || '', coins: Object.values(h.coins).map(c => ({ symbol: c.symbol, mint: c.mint, route: marketRow?.(c.pool)?.route || `/t/${c.mint}`, netUsd: c.netUsd })).slice(0, 6) }; });
  return { totals, recent, top };
}
/** One handle's page. */
export function handleView(handle) { const h = handleOf(handle); if (!h) return null; const st = load(); const d = dueOf(h); return { ...h, url: `https://x.com/${h.handle}`, next: d.next, toNext: d.toNext, due: d.due, coins: Object.values(h.coins), payouts: st.queue.filter(q => q.handle === h.handle).slice(0, 20).map(q => ({ ...q })) }; }
/** For the operator page: everything open, newest first, plus the float the sends need. */
export function adminView() { const st = load(); const due = st.queue.filter(q => ['due', 'sending'].includes(q.status)).map(q => ({ ...q, wallet: st.handles[q.handle]?.wallet?.address || '', notice: noticeText({ handle: q.handle, usd: q.usd, coins: q.coins || [] }) })); const held = st.queue.filter(q => q.status === 'held').map(q => ({ ...q, wallet: st.handles[q.handle]?.wallet?.address || '', proposed: st.handles[q.handle]?.wallet?.proposed?.address || '' })); const returned = st.queue.filter(q => q.status === 'returned').slice(0, 20).map(q => ({ ...q })); const sent = st.queue.filter(q => q.status === 'sent').slice(0, 20).map(q => ({ ...q })); return { due, held, returned, sent, dueUsd: round2(due.reduce((a, q) => a + q.usd, 0)), heldUsd: round2(held.reduce((a, q) => a + q.usd, 0)), reservedUsd: Number(reservedUsdcRaw()) / 1e6, movedUsd: Number(load().offramp?.movedRaw || '0') / 1e6, offramp: offrampLog(10), totals: board().totals, expiryDays: XMONEY.expiryDays, sender: XMONEY.sender, paybox: XMONEY.paybox }; }
