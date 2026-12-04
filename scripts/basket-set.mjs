// 🧺 Stock Basket: change a coin's basket (for a basket that turned out to hold names Jupiter cannot route, or to add and drop assets).
// Every asset must be in the catalog (xStocks, the extras, and the Ember picks from `npm run basket:catalog`); a NEW asset must route on
// Jupiter right now (the check asks Jupiter for a $50 quote); an asset the coin already holds stays even while paused. Shares already
// booked for dropped assets stay booked and claimable; only future rounds change. Dry by default. Same logic as the /admin/basket page.
//   npm run basket:set -- <mint|symbol|pool> --assets NVDAx,AAPLx,TSLAx,SPYx,MET,JUP        the whole basket, by ticker or mint, comma separated
//   npm run basket:set -- <mint|symbol|pool> --replace Vx=WBTC [--go]                     swap one asset for another (several: Vx=WBTC,INTCx=ORCLx)
//   npm run basket:set -- <mint|symbol|pool> --add WBTC,ZEC --drop Vx [--go]              add and drop on top of the current basket
//   npm run basket:set -- <mint|symbol|pool> --drop-unroutable --go                       keep the current basket minus what Jupiter cannot route (and what the catalog no longer offers)
//   npm run basket:set -- --all --drop-unroutable [--go]                                  the same for EVERY Stock Basket coin on file (after a catalog or routing change)
//   … --go                                                                                write it
import { loadProjectEnv } from './load-env.mjs';
loadProjectEnv(['.env.deploy', '.env']);
import { parseArgs } from './args.mjs';
const { id, opt, flag } = parseArgs(process.argv, ['assets', 'add', 'drop', 'replace']); const go = flag('go'); const dropUnroutable = flag('drop-unroutable'); const all = flag('all');
const edits = Boolean(opt('assets') || opt('add') || opt('drop') || opt('replace'));
if ((!id && !all) || (!edits && !dropUnroutable) || (all && !dropUnroutable)) { console.log('usage: npm run basket:set -- <mint|symbol|pool> --assets <tickers or mints> [--go]   or   <coin> --replace A=B [--add X,Y] [--drop Z] [--go]   or   <coin> --drop-unroutable [--go]   or   --all --drop-unroutable [--go]'); process.exit(1); }
const B = await import('../solana/basket.mjs'); const D = await import('../solana/dbc.mjs');
const launches = D.listLaunchesAll(); const cat = B.basketCatalog(); const catalog = B.basketCatalogAll(cat); const byTicker = new Map(catalog.map(a => [String(a.ticker).toUpperCase(), a.mint])); const byMint = new Map(catalog.map(a => [a.mint, a]));
const name = m => byMint.get(m)?.ticker || B.tickerOf(m);
const list = s => String(s || '').split(',').map(x => x.trim()).filter(Boolean);
/** A ticker or mint from the command line → a catalog mint, or a ticker of the coin's current basket (so a paused, de-listed asset can still be dropped). */
function resolve(raw, l) { if (byMint.has(raw)) return raw; const t = byTicker.get(raw.toUpperCase()); if (t) return t; const held = (l?.basketAssets || []).find(m => B.tickerOf(m).toUpperCase() === raw.toUpperCase()); return held || ''; }

/** Work out the new basket for one coin. Returns the plan or null when nothing should change. Exits on a refusal for a single coin. */
async function planFor(l, { drop, single }) {
  const before = [...(l.basketAssets || [])]; let wanted;
  if (drop) { console.log(`\n${l.symbol} (${l.mint.slice(0, 6)}…): probing Jupiter for the ${before.length} assets in the basket…`); wanted = [];
    for (const m of before) { if (!byMint.has(m)) { console.log(`  ${B.tickerOf(m).padEnd(8)} DROPPED · no longer in the catalog (xStocks, the extras, and the Ember picks; SOLANA_BASKET_PROVIDERS widens the stocks)`); continue; } const r = await B.probeTradable(m, { force: true }); console.log(`  ${name(m).padEnd(8)} ${r.ok ? `routable (${Number(r.impactPct || 0).toFixed(1)}% impact on $50)` : `DROPPED · ${r.error}`}`); if (r.ok) wanted.push(m); }
    if (!wanted.length) { console.log(`  nothing in this basket routes on Jupiter; set a new basket with --assets instead.`); if (single) process.exit(2); return null; }
    if (wanted.length === before.length) { console.log(`  every asset routes, nothing to drop.`); return null; } }
  else {
    const unknown = []; const pick = raw => { const m = resolve(raw, l); if (!m) unknown.push(raw); return m; };
    if (opt('assets')) { wanted = []; for (const raw of list(opt('assets'))) { const m = pick(raw); if (m && !wanted.includes(m)) wanted.push(m); } }
    else { wanted = [...before];
      for (const pair of list(opt('replace'))) { const [a, b] = pair.split('=').map(s => s.trim()); if (!a || !b) { console.log(`--replace takes OLD=NEW pairs, got "${pair}"`); process.exit(1); } const from = pick(a), to = pick(b); if (!from || !to) continue; const i = wanted.indexOf(from); if (i < 0) { console.log(`${a} is not in the ${l.symbol} basket`); process.exit(1); } if (wanted.includes(to)) wanted.splice(i, 1); else wanted[i] = to; }
      for (const raw of list(opt('drop'))) { const m = pick(raw); if (m) wanted = wanted.filter(x => x !== m); }
      for (const raw of list(opt('add'))) { const m = pick(raw); if (m && !wanted.includes(m)) wanted.push(m); } }
    if (unknown.length) { console.log(`not in the basket catalog: ${unknown.join(', ')}\nThe catalog is xStocks, ZEC, MET, JUP (HYPE, INJ once registered) and the Ember picks. See: npm run basket:catalog   ·   add one: npm run basket:catalog -- add <mint> --go`); process.exit(1); }
    console.log(`probing Jupiter for what is new to the ${l.symbol} basket…`); }
  const plan = await B.planBasketChange(l, wanted);
  for (const [m, pr] of Object.entries(plan.probes)) console.log(`  ${name(m).padEnd(8)} ${pr.ok ? `routable (${Number(pr.impactPct || 0).toFixed(1)}% impact on $50)` : `NO route · ${pr.error}`}`);
  if (!plan.ok) { console.log(`REFUSING ${l.symbol}:\n  - ${plan.errors.join('\n  - ')}`); if (single) process.exit(2); return null; }
  console.log(`  ${l.symbol} basket: ${plan.before.length} → ${plan.wanted.length} assets\n    keep:  ${plan.keep.map(name).join(', ') || '(none)'}\n    add:   ${plan.added.map(name).join(', ') || '(none)'}\n    drop:  ${plan.dropped.map(name).join(', ') || '(none)'}`);
  if (plan.dropped.length) console.log(`    shares already booked for dropped assets stay booked and claimable; they just take no slice from the next round on.`);
  return plan;
}
const write = (l, plan) => B.applyBasketChange(l, plan, { by: 'cli' });

if (all) {
  const coins = launches.filter(l => l.mode === 'basket'); console.log(`${coins.length} Stock Basket coin${coins.length === 1 ? '' : 's'} on file`); const plans = [];
  for (const l of coins) { const plan = await planFor(l, { drop: true, single: false }); if (plan) plans.push([l, plan]); }
  if (!plans.length) { console.log(`\nnothing to change.`); process.exit(0); }
  if (!go) { console.log(`\nDRY RUN. ${plans.length} coin${plans.length === 1 ? '' : 's'} would change. Nothing was written. Re-run with --go to write it.`); process.exit(0); }
  for (const [l, plan] of plans) write(l, plan); D.saveLaunches(launches); try { D.invalidateMarkets(); } catch {}
  console.log(`\n✅ written for ${plans.map(([l]) => l.symbol).join(', ')}. Each buys its new basket from its next round.`); process.exit(0);
}
const { pickLaunch } = await import('./pick-launch.mjs'); const l = pickLaunch(id, launches);
if (l.mode !== 'basket') { console.log(`${l.symbol} runs ${l.mode}, not Stock Basket. Nothing was done.`); process.exit(1); }
const plan = await planFor(l, { drop: dropUnroutable, single: true }); if (!plan) process.exit(0);
if (!go) { console.log(`\nDRY RUN. Nothing was changed. Re-run with --go to write it.`); process.exit(0); }
write(l, plan); D.saveLaunches(launches); try { D.invalidateMarkets(); } catch {}
console.log(`✅ written. ${l.symbol} buys ${plan.wanted.length} assets from its next round. Check: npm run basket:status -- ${l.mint}`);
