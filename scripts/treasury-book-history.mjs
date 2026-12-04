// Book ALL history into the treasury. Booking of the platform share started with release 1.21 (13 Sep 2026); every fee claim
// before that left the platform's share (20% of the claim under the old 80/20 split) sitting in the keeper wallet, unbooked.
// This walks the whole ledger, computes that share per pair token, adds it to the treasury queue once (idempotent), and sweeps.
//   npm run treasury:book-all            → book + sweep now
//   npm run treasury:book-all -- --dry   → show what would be booked, change nothing
//   npm run treasury:book-all -- --pct 20 → override the historical platform share (default 20)
import { loadProjectEnv } from './load-env.mjs';
loadProjectEnv(['.env.deploy', '.env']);
const args = process.argv.slice(2); const dry = args.includes('--dry'); const pct = Number((args[args.indexOf('--pct') + 1]) || 0) || 20;
const L = await import('../solana/ledger.mjs'); const K = await import('../solana/keeper.mjs'); const D = await import('../solana/dbc.mjs');
const st = K._readStateForOps(); if (st.treasuryHistoryBooked && !args.includes('--force')) { console.log(`already booked on ${new Date(st.treasuryHistoryBooked.at * 1000).toISOString()} - ${Object.entries(st.treasuryHistoryBooked.totals).map(([t, v]) => `${t} ${v}`).join(' · ')}\n(use --force to book again - only if you know the first run was wrong)`); process.exit(0); }
const booked = st.treasury || {}; const bookingStart = Math.min(...Object.values(booked).map(v => Number(v.at || Infinity)), Infinity);
const registry = D.loadQuoteRegistry().quotes; const decOf = m => registry.find(q => q.mint === m)?.decimals ?? (m === D.SOL_MINT_ADDRESS ? 9 : 6); const tickerOf = m => registry.find(q => q.mint === m)?.ticker || m.slice(0, 6);
const rows = L.listPayoutsAll().filter(r => r.kind === 'claim' && r.at && (bookingStart === Infinity || r.at < bookingStart));
const perMint = {}; for (const r of rows) { const m = r.quoteMint; if (!m) continue; const dec = decOf(m); const raw = BigInt(Math.round(Number(r.claimed || 0) * 10 ** dec)); perMint[m] = (perMint[m] || 0n) + raw * BigInt(Math.round(pct * 100)) / 10_000n; }
console.log(`${rows.length} claim row(s) before booking started (${bookingStart === Infinity ? 'never' : new Date(bookingStart * 1000).toISOString()}) · historical platform share ${pct}%`);
const totals = {}; for (const [m, raw] of Object.entries(perMint)) { if (raw <= 0n) continue; const ui = Number(raw) / 10 ** decOf(m); totals[tickerOf(m)] = Number(ui.toFixed(6)); console.log(`  ${tickerOf(m).padEnd(9)} +${ui.toFixed(6)}  (${dry ? 'would book' : 'booking'})`); if (!dry) { const cur = st.treasury[m] || { raw: '0', ticker: tickerOf(m), decimals: decOf(m), at: Math.floor(Date.now() / 1000) }; cur.raw = (BigInt(cur.raw || '0') + raw).toString(); st.treasury[m] = cur; } }
if (dry) { console.log('\ndry run - nothing changed'); process.exit(0); }
st.treasuryHistoryBooked = { at: Math.floor(Date.now() / 1000), pct, totals, rows: rows.length }; K._writeStateForOps(st);
console.log('\nbooked. sweeping what is free in the wallet now (balance minus module pots, escrows and reserves)…');
const out = await K.sweepTreasury({ log: console.log }); console.log(out.length ? `\n${out.length} transfer(s) sent - the rest stays queued and sweeps as fees arrive` : '\nnothing free to send yet - queued; the keeper sweeps as funds free up (npm run treasury:check shows the queue)');
