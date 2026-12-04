// Did anything get paid twice? Read-only. A rollback of a coin's state (see README, "Paying once") brings its pot back EXACTLY as it was, so the next round pays the
// identical amount again: same coin, same kind, same amount, minutes apart. That fingerprint is what this looks for, across every module. It is a LOWER bound: a pot
// that also collected new fees before it was paid again does not match. The Daily Jackpot has its own, stricter rule (more than one a UTC day).
const SKIP = new Set(['note', 'claim', 'perp', 'sweep', 'treasury', 'xescrow']); /* not payouts of a pot */
const usdOf = r => (Number(r.usd) > 0 ? Number(r.usd) : Number(r.amount || 0) * Number(r.quoteUsd || 0));

/** Groups of identical payouts. `rows` = ledger rows. Pure. */
export function findRepeats(rows, { windowS = 3600 } = {}) {
  const by = new Map(); for (const r of rows || []) { if (!r || SKIP.has(r.kind) || !(Number(r.amount) > 0) || !r.pool) continue; const k = `${r.pool}|${r.kind}`; if (!by.has(k)) by.set(k, []); by.get(k).push(r); }
  const groups = [];
  for (const list of by.values()) { list.sort((a, b) => Number(a.at) - Number(b.at)); let run = [list[0]];
    const flush = () => { if (run.length > 1) { const extra = run.slice(1); groups.push({ pool: run[0].pool, symbol: run[0].symbol || '', kind: run[0].kind, ticker: run[0].quoteTicker || '', amount: Number(run[0].amount), times: run.length, firstAt: Number(run[0].at), lastAt: Number(run[run.length - 1].at), extraAmount: extra.reduce((n, r) => n + Number(r.amount), 0), extraUsd: extra.reduce((n, r) => n + usdOf(r), 0), price: Number(run[0].quoteUsd || 0) }); } };
    for (let i = 1; i < list.length; i++) { const a = run[run.length - 1], b = list[i]; if (Number(b.amount) === Number(a.amount) && Number(b.at) - Number(a.at) <= windowS && Number(b.at) !== Number(a.at)) run.push(b); else { flush(); run = [b]; } } flush(); }
  return groups.sort((a, b) => b.extraUsd - a.extraUsd);
}
/** More than one jackpot for a coin on one UTC day. Pure. */
export function jackpotRepeats(rows) { const by = new Map(); for (const r of rows || []) { if (r?.kind !== 'jackpot' || !(Number(r.amount) > 0)) continue; const k = `${r.pool}|${r.day}`; if (!by.has(k)) by.set(k, []); by.get(k).push(r); } const out = []; for (const rs of by.values()) { if (rs.length < 2) continue; rs.sort((a, b) => Number(a.at) - Number(b.at)); const extra = rs.slice(1); out.push({ pool: rs[0].pool, symbol: rs[0].symbol || '', kind: 'jackpot', ticker: rs[0].quoteTicker || '', times: rs.length, firstAt: Number(rs[0].at), lastAt: Number(rs[rs.length - 1].at), extraAmount: extra.reduce((n, r) => n + Number(r.amount), 0), extraUsd: extra.reduce((n, r) => n + usdOf(r), 0), price: Number(rs[0].quoteUsd || 0) }); } return out.sort((a, b) => b.extraUsd - a.extraUsd); }
/** One summary of both. `since` limits it to rows at or after that time. Pure. */
export function auditLedger(rows, { since = 0 } = {}) {
  const use = (rows || []).filter(r => Number(r?.at || 0) >= since); const jp = jackpotRepeats(use); const jpKeys = new Set(jp.map(g => `${g.pool}|jackpot`)); const rep = findRepeats(use).filter(g => !(g.kind === 'jackpot' && jpKeys.has(`${g.pool}|jackpot`))); const all = [...jp, ...rep].sort((a, b) => b.extraUsd - a.extraUsd);
  const byKind = {}; for (const g of all) { const k = byKind[g.kind] ||= { groups: 0, extraPayments: 0, extraUsd: 0 }; k.groups++; k.extraPayments += g.times - 1; k.extraUsd += g.extraUsd; }
  return { rows: use.length, groups: all, byKind, extraUsd: all.reduce((n, g) => n + g.extraUsd, 0), extraPayments: all.reduce((n, g) => n + g.times - 1, 0), lastAt: all.reduce((n, g) => Math.max(n, g.lastAt), 0) };
}
/** One line for the log. */
export function auditLine(a, label) { if (!a.groups.length) return `📒 audit (${label}): ${a.rows} ledger rows, nothing was paid twice`; const kinds = Object.entries(a.byKind).sort((x, y) => y[1].extraUsd - x[1].extraUsd).map(([k, v]) => `${k} ${v.extraPayments}x $${v.extraUsd.toFixed(2)}`).join(' · '); return `📒 audit (${label}): ${a.extraPayments} payment(s) look repeated, about $${a.extraUsd.toFixed(2)} · ${kinds} · most recent ${new Date(a.lastAt * 1000).toISOString().slice(0, 16).replace('T', ' ')} UTC`; }
