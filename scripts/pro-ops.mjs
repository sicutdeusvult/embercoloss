// DLMM Pro modules, the operator's view and the operator's hand.
//
//   npm run pro:status                 every coin with a Pro book: its module, its pool, what stands, what waits, what is in flight, the book's audit
//   npm run pro:status -- SYMBOL       one coin in full: the wall's bids, the bands, the farm's day, the last steps (reads the chain)
//   npm run pro:unwind -- SYMBOL --yes take one coin's wall down, burn what it bought, collect, and hand every lamport of its book back to the coin
//
// pro:unwind is for a coin that should stop: the modules are switched off, or the coin is leaving its module. On a coin whose module is still a
// Pro module on a server with EMBER_DLMM_PRO=1 the keeper stands the wall up again on its next round, so the script says so and asks for --force.
//
// WHO DOES IT. By default the script only ASKS: it writes the request beside the module state and the keeper winds the coin down on its next tick,
// switched on or off. The keeper is the one process that writes a coin's row; a script working the same row beside it could write over fees the
// keeper had just parked, or be written over. With the keeper STOPPED, add --now and the script does it itself, here.
import { loadProjectEnv } from './load-env.mjs';
if (process.env.EMBER_NO_ENV_FILE !== '1') loadProjectEnv(['.env.deploy', '.env']);
const args = process.argv.slice(2); const cmd = args[0]; const flags = new Set(args.filter(a => a.startsWith('--'))); const key = args.slice(1).find(a => !a.startsWith('--')) || '';
const dbc = await import('../solana/dbc.mjs'); const md = await import('../solana/modes.mjs'); const P = await import('../solana/pro.mjs'); const C = await import('../solana/pro-core.mjs'); const PR = await import('../solana/pro-route.mjs');
const sol = v => `${(Number(BigInt(v ?? 0)) / 1e9).toFixed(6)} SOL`; const now = Math.floor(Date.now() / 1000);
const coins = dbc.listLaunches(); const st = md.readModeState(); const find = k => coins.find(x => x.symbol === k || x.mint === k || x.pool === k);
console.log(`DLMM Pro modules · EMBER_DLMM_PRO=${P.PRO.on ? '1' : '0'}${P.PRO.on && !P.PRO.enabled ? ` (${P.PRO.why()})` : ''} · program ${P.PRO.program}`);
if (cmd === 'status' && !key) {
  const rows = coins.filter(l => C.isProMode(l.mode) || st[l.pool]?.pro); if (!rows.length) { console.log('  no coin runs a Pro module and no coin has a Pro book'); process.exit(0); }
  let owed = 0n; for (const l of rows) { const ps = st[l.pool] || {}; const b = C.normalizeBook(ps.pro); const s = C.bookSummary(b, C.isProMode(l.mode) ? l.mode : 'left', { now }); owed += C.budgetOf(b) + BigInt(b.handBack || 0);
    console.log(`  ${l.symbol.padEnd(10)} ${String(l.mode).padEnd(8)} pool ${b.pool ? `${b.pool.slice(0, 4)}…${b.pool.slice(-4)}` : 'none'.padEnd(9)} · waiting ${sol(C.budgetOf(b))}${s.wall ? ` · wall ${s.wall.rungs} bids ${s.wall.standingSol} SOL, ${s.wall.burned} burned` : ''}${!b.wall && Array.isArray(b.wallRest) && b.wallRest.length ? ` · WALL DOWN: ${sol(b.wallRest.reduce((a, t) => a + BigInt(t.lamports || 0), 0n))} waits to go back on its ${b.wallRest.length} bids (the pool's price is under them: see the coin's last error)` : ''}${b.held?.wall != null || b.held?.bedrock != null ? ' · money waits to be placed (see the coin)' : ''}${s.bedrock ? ` · bedrock ${s.bedrock.lockedSol} SOL` : ''}${s.farm ? ` · farm ${s.farm.live ? `${s.farm.daySol} SOL today${s.farm.probe ? ' (a first day)' : ''}` : Number(b.farmTrust?.until || 0) > now ? `paused until ${new Date(Number(b.farmTrust.until) * 1000).toISOString().slice(0, 16)} (liquidity left after a day was funded)` : 'idle'}` : ''}${b.journal ? ` · IN FLIGHT ${b.journal.kind} (${now - Number(b.journal.at)} s)` : ''}${ps.proFallback?.why ? ` · paid holders instead: ${ps.proFallback.why.slice(0, 60)}` : ''}${ps.lastError ? ` · last error: ${String(ps.lastError).slice(0, 60)}` : ''}${BigInt(b.stats?.unexplainedLamports || 0) !== 0n ? ` · UNEXPLAINED ${sol(b.stats.unexplainedLamports)} (see docs/dlmm-pro.md)` : ''} · audit ${C.audit(b)}${!C.isProMode(l.mode) ? (C.leftovers(b, now) ? ' · LEFT its module, leftovers to settle' : ' · left its module, settled') : ''}`); }
  console.log(`  ${rows.length} coin(s) · ${sol(owed)} in the platform wallet belongs to their books`);
  /* SOL a book handed back to a coin whose pair is not SOL waits as the coin's SOL carry: a round paid in SOL includes it, any other module leaves it where it is */
  for (const l of rows) { const carry = BigInt(st[l.pool]?.carryLamports || 0); if (carry <= 0n || l.quoteMint === PR.SOL_MINT) continue; const paysSol = ['redpacket', 'blackout'].includes(l.mode) || (['holders', 'lotto'].includes(l.mode) && l.payInQuote === false);
    console.log(`  ${l.symbol}: ${sol(carry)} is owed to the coin in SOL (its pair is ${l.quoteTicker || 'not SOL'}): ${paysSol ? 'its next round, paid in SOL, includes it' : `its module now (${l.mode}) does not pay SOL: pay it out by hand or move the coin to a module that does`}`); }
  for (const q of PR.unwindRequests(now)) console.log(`  wind-down asked for ${coins.find(x => x.pool === q.pool)?.symbol || q.pool} ${Math.max(0, Math.round((now - q.at) / 60))} min ago: the keeper serves it on its next tick`);
  process.exit(0);
}
const l = find(key); if (!l) { console.error(key ? `No coin "${key}" on this Ember.` : 'usage: npm run pro:status [-- SYMBOL] | npm run pro:unwind -- SYMBOL --yes'); process.exit(1); }
const ps = st[l.pool] || {}; const book = C.normalizeBook(ps.pro);
if (cmd === 'status') {
  const v = await P.proView(l, book, C.isProMode(l.mode) ? l.mode : 'left', { solUsd: await dbc.jupiterUsdPrice(PR.SOL_MINT).catch(() => 0), fresh: true });
  console.log(`  ${l.symbol} · module ${l.mode} · pool ${v.pool || 'none'} · waiting ${v.waitingSol} SOL · audit ${C.audit(book)} · journal ${book.journal ? `${book.journal.kind} ${book.journal.sig}` : 'empty'} · last acted on tick ${book.lastTick ?? 'none'} · ${Array.isArray(ps.proTicks) ? ps.proTicks.length : 0} prices on record`);
  if (v.live) console.log(`  on chain: tick ${v.live.tick} (${v.live.price.toExponential(4)} SOL) · fee ${v.live.feeBps / 100}%`);
  for (const x of v.wall?.levels || []) console.log(`    bid  ${x.price.toExponential(4)} SOL  ${String(x.underPct).padStart(6)}%  ${x.sol} SOL`);
  for (const x of v.live?.bands || []) console.log(`    band ${x.priceLow.toExponential(4)} → ${x.priceHigh.toExponential(4)} SOL  ${x.sol} SOL + ${x.coin} ${l.symbol}${x.locked ? '  locked' : ''}`);
  if (v.live?.farm?.initialized) console.log(`    farm ${v.live.farm.running ? `streaming ${v.live.farm.daySol} SOL, ends ${new Date(v.live.farm.endsAt * 1000).toISOString()}` : `idle since ${v.live.farm.endsAt ? new Date(v.live.farm.endsAt * 1000).toISOString() : 'never funded'}`}`);
  for (const x of v.log) console.log(`    ${new Date(x.at * 1000).toISOString().slice(0, 19)}  ${x.kind.padEnd(12)} ${String(x.sol).padStart(12)} SOL  ${x.sig}`);
  if (ps.proFallback?.why) console.log(`  last round paid the holders instead: ${ps.proFallback.why}`); process.exit(0);
}
if (cmd === 'unwind') {
  if (!ps.pro) { console.log(`  ${l.symbol} has no Pro book`); process.exit(0); }
  if (!flags.has('--yes')) { console.error(`  This takes ${l.symbol}'s wall down and hands its book's SOL back to the coin. Add --yes to go ahead.`); process.exit(1); }
  if (C.isProMode(l.mode) && P.PRO.enabled && !flags.has('--force')) { console.error(`  ${l.symbol} still runs ${l.mode} and EMBER_DLMM_PRO is on: the keeper would stand the wall up again on its next round. Switch the modules off or move the coin first, or add --force.`); process.exit(1); }
  if (!flags.has('--now')) { PR.requestUnwind(l.pool, { by: 'pro:unwind' }); const k = Math.max(1, Number(process.env.SOLANA_KEEPER_INTERVAL_MIN || 5) || 5);
    console.log(`  asked: the keeper takes ${l.symbol}'s wall down and hands its book back on its next tick (every ${k} minutes). \`npm run pro:status\` shows it once it is done.\n  With the keeper stopped, run it here instead: npm run pro:unwind -- ${l.symbol} --yes --now`); process.exit(0); }
  console.log('  --now: winding down in this process. The keeper must be stopped: two processes must never write the same coin\'s row.');
  process.env.EMBER_DLMM_PRO = '1'; const r = await PR.unwindCoin(l, { log: s => console.log(s) }); if (['unwound', 'nothing'].includes(r.action)) PR.clearUnwindRequest(l.pool);
  console.log(r.action === 'unwound' ? `  ${sol(r.lamports)} went back to ${l.symbol}${r.burned > 0n ? ` · ${Number(r.burned) / 1e6} ${l.symbol} burned` : ''}${r.left?.length ? `\n  stays on chain: ${r.left.join('; ')}` : ''}` : `  ${r.action}: ${r.action === 'pending' ? 'a transaction is still being confirmed, run it again in a minute' : r.action === 'busy' ? 'another process is working on this coin\'s book' : 'nothing to do'}`); process.exit(0);
}
console.error('usage: npm run pro:status [-- SYMBOL] | npm run pro:unwind -- SYMBOL --yes [--now]'); process.exit(1);
