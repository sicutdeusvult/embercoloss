// 🧺 Stock Basket catalog (ui.77): the tokens a basket may hold beyond xStocks and the five extras. Same store the /admin/basket page edits.
//   npm run basket:catalog                                                         list every asset a launcher can pick, with Jupiter routability
//   npm run basket:catalog -- add <mint> [--ticker WBTC] [--name "Wrapped Bitcoin"] [--icon https://…] [--stock] [--go]
//        reads the mint on chain, asks Jupiter for a $50 route, and adds it as an Ember pick (or to the stocks column with --stock)
//   npm run basket:catalog -- add <mint> --allow-untradable --go                   add it even with no route right now (it sits paused until it routes)
//   npm run basket:catalog -- remove <mint|ticker> [--go]                          take an Ember pick out of the picker (coins that hold it keep it)
// Dry by default: --go writes. A token is live in the picker the moment it is written, in every process (the site re-reads the file).
import { loadProjectEnv } from './load-env.mjs';
loadProjectEnv(['.env.deploy', '.env']);
import { parseArgs } from './args.mjs';
const { args, opt, flag } = parseArgs(process.argv, ['ticker', 'name', 'icon']);
const go = flag('go'); const cmd = args.find(a => !a.startsWith('--')); const valued = new Set(['ticker', 'name', 'icon'].map(n => args.indexOf(`--${n}`) + 1).filter(i => i > 0));
const target = args.find((a, i) => !a.startsWith('--') && a !== cmd && !valued.has(i));
const B = await import('../solana/basket.mjs');
const tr = a => a.tradable === true ? `routes (${Number(a.impactPct || 0).toFixed(2)}% impact)` : a.tradable === false ? `NO route · ${a.tradableError || ''}` : 'not probed yet';

if (!cmd || cmd === 'list') {
  const c = B.basketCatalog();
  console.log(`catalog file: ${B.basketCatalogFile()}\n\nEmber picks (${c.custom.length}) · count against the ${c.limits.total} total only`);
  for (const a of c.custom) console.log(`  ${a.ticker.padEnd(8)} ${a.mint}  ${tr(a)}  ${a.name}${a.by ? `  · added by ${a.by.slice(0, 6)}…` : ''}`);
  if (!c.custom.length) console.log('  (none yet)  add one: npm run basket:catalog -- add <mint> --go');
  console.log(`\nextras (${c.extras.length}) · up to ${c.limits.extras}`); for (const a of c.extras) console.log(`  ${a.ticker.padEnd(8)} ${a.mint}  ${tr(a)}`);
  console.log(`\nstocks (${c.stocks.length}) · up to ${c.limits.stocks} · ${c.stocks.filter(s => s.tradable === true).length} route, ${c.stocks.filter(s => s.tradable === false).length} paused`);
  for (const a of c.stocks) console.log(`  ${a.ticker.padEnd(8)} ${a.mint}  ${tr(a)}${a.custom ? '  · Ember pick' : ''}`);
  process.exit(0);
}
if (cmd === 'add') {
  if (!target) { console.log('usage: npm run basket:catalog -- add <mint> [--ticker X] [--name "…"] [--icon url] [--stock] [--allow-untradable] [--go]'); process.exit(1); }
  const input = { mint: target, ticker: opt('ticker'), name: opt('name'), icon: opt('icon'), group: flag('stock') ? 'stock' : 'crypto', by: 'cli', allowUntradable: flag('allow-untradable') };
  if (!go) {
    console.log(`DRY RUN · checking ${target} without writing…`);
    const meta = await B.assetMeta(target).catch(e => { console.log(`cannot read the mint: ${String(e?.message || e)}`); process.exit(2); });
    const probe = await B.probeTradable(target, { force: true });
    console.log(`  decimals ${meta.decimals} · ${meta.programId === 'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb' ? 'token-2022' : 'spl'} · ${probe.ok ? `routes on Jupiter (${Number(probe.impactPct || 0).toFixed(2)}% impact on $50)` : `NO route right now: ${probe.error}`}`);
    console.log(`  would add as ${input.group === 'stock' ? 'a stock' : 'an Ember pick'}${input.ticker ? ` · ${input.ticker}` : ' · symbol from the registry or Jupiter'}. Re-run with --go to write it.`); process.exit(0);
  }
  try { const r = await B.addBasketCatalogToken(input); if (r.already) { console.log(`${r.ticker} is already in the catalog (built in). Nothing to do.`); process.exit(0); }
    console.log(`✅ ${r.added ? 'added' : 'updated'} ${r.ticker} (${r.name}) · ${r.decimals} decimals · ${r.tokenProgram} · ${r.group === 'stock' ? 'stocks column' : 'Ember pick'} · ${r.probe?.ok ? `routes (${Number(r.probe.impactPct || 0).toFixed(2)}% impact on $50)` : 'NO route right now, paused until it routes'}\n   in the picker now. Put it in a coin: npm run basket:set -- <coin> --add ${r.ticker} --go   or   --replace Vx=${r.ticker}`); }
  catch (e) { console.log(`✗ ${String(e?.message || e)}`); process.exit(2); }
  process.exit(0);
}
if (cmd === 'remove') {
  if (!target) { console.log('usage: npm run basket:catalog -- remove <mint|ticker> [--go]'); process.exit(1); }
  const c = B.basketCatalog(); const hit = c.custom.find(a => a.mint === target || a.ticker.toUpperCase() === target.toUpperCase());
  if (!hit) { console.log(`${target} is not an Ember pick (built-in stocks and extras cannot be removed; SOLANA_BASKET_PROVIDERS narrows the stocks).`); process.exit(1); }
  if (!go) { console.log(`DRY RUN · would remove ${hit.ticker} (${hit.mint}) from the picker. Coins that hold it keep it until their basket is changed. Re-run with --go.`); process.exit(0); }
  const r = B.removeBasketCatalogToken(hit.mint); console.log(`✅ ${r.ticker} removed from the catalog.${r.coins.length ? ` Still in the basket of ${r.coins.join(', ')}: npm run basket:set -- <coin> --drop ${r.ticker} --go` : ''}`); process.exit(0);
}
console.log('usage: npm run basket:catalog [-- list | add <mint> [--ticker X] [--stock] [--go] | remove <mint|ticker> [--go]]'); process.exit(1);
