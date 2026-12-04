// Shared coin resolver for the CLI. A mint or a pool address is unique, so it always wins. A bare ticker is NOT unique
// (several coins can share "FLAME"), so when a ticker matches more than one coin this REFUSES and lists the candidates,
// forcing the caller to pass the mint. That stops a diagnostic or a money-moving command from ever acting on the wrong coin.
// Dependency-free on purpose: the caller passes its already-loaded launches array (D.listLaunches()), so this never pulls in
// dbc.mjs before the caller has loaded the project env.

/** Resolve without side effects. Returns { launch } or { error:'ambiguous', candidates } or { error:'unknown' } or { error:'empty' }. */
export function resolveLaunch(all, id) {
  const s = String(id ?? '').trim();
  if (!s) return { error: 'empty' };
  const exact = (all || []).find(l => l.mint === s || l.pool === s);
  if (exact) return { launch: exact, by: 'address' };
  const sym = s.toLowerCase();
  const bySym = (all || []).filter(l => String(l.symbol || '').toLowerCase() === sym);
  if (bySym.length === 1) return { launch: bySym[0], by: 'ticker' };
  if (bySym.length > 1) return { error: 'ambiguous', candidates: bySym };
  return { error: 'unknown' };
}

/** Print an ambiguous / unknown result the same way everywhere. */
function printMiss(id, r) {
  if (r.error === 'ambiguous') {
    const rows = r.candidates.slice().sort((a, b) => Number(b.createdAt || 0) - Number(a.createdAt || 0));
    console.log(`"${id}" is not unique: ${rows.length} coins use that ticker. Pass the MINT instead (copy one below):`);
    for (const x of rows) {
      const tag = x.dammPool || x.graduatedAt ? 'graduated' : 'on-curve';
      console.log(`  ${String(x.symbol || '?').padEnd(12)} ${x.mint}  ${tag}${x.mode ? ` · ${x.mode}` : ''}${x.name ? ` · ${x.name}` : ''}`);
    }
    return;
  }
  if (r.error === 'empty') { console.log('no coin given. Pass a mint, a pool address or a ticker.'); return; }
  console.log(`unknown coin: ${id} (not a mint, pool or known ticker on this deployment)`);
}

/** Resolve or exit(1) with a helpful message. `all` is the caller's launches array (e.g. D.listLaunches()); the returned
 *  object is the same reference, so a caller that mutates it and calls D.saveLaunches(all) writes the change back. */
export function pickLaunch(id, all) {
  const r = resolveLaunch(all, id);
  if (r.launch) return r.launch;
  printMiss(id, r);
  process.exit(1);
}
