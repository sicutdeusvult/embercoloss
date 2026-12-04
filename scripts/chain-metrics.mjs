// 📊 Launchpad-wide volume and fees straight from the pools (ui.89). Read-only RPC: reads every DBC curve and every DAMM v2 pool the
// launchpad created, in batches of 100 accounts, and prints what their lifetime fee counters say. This is what the Meteora page shows.
//   npm run stats:chain                 refresh the snapshot (<data dir>/solana-chain-metrics.json) and print totals + the top 20 coins
//   npm run stats:chain -- --top 50     more rows · --dry computes without writing the snapshot · --json for a machine
// "ledger" is what the keeper booked for that pool (claimed fees / fee rate): it can only be lower, because fees below a round's minimum are never claimed.
import { loadProjectEnv } from './load-env.mjs';
loadProjectEnv(['.env.deploy', '.env']);
import { parseArgs } from './args.mjs';
const { opt, flag } = parseArgs(process.argv, ['top']);
const C = await import('../solana/chain-metrics.mjs'); const D = await import('../solana/dbc.mjs'); const L = await import('../solana/ledger.mjs');
const before = C.chainMetrics(); const t0 = Date.now();
const snap = await C.refreshChainMetrics({ log: flag('json') ? () => {} : console.log, write: !flag('dry') });
if (flag('json')) { console.log(JSON.stringify(snap, null, 2)); process.exit(0); }
const usd = v => `$${Number(v || 0).toLocaleString('en-US', { maximumFractionDigits: 0 })}`; const T = snap.totals; const byPool = L.allTimeTotals().byPool || {};
console.log(`\nLaunchpad, all time, from the pools' own counters (${((Date.now() - t0) / 1000).toFixed(1)} s):`);
console.log(`  coins read        ${T.pools} curves of ${T.launches} launches${T.missing ? ` (${T.missing} accounts not decodable)` : ''} · ${T.dammPools} DAMM v2 pools`);
console.log(`  volume            ${usd(T.volumeUsd)}   (curves ${usd(T.curveVolumeUsd)} · DAMM ${usd(T.dammVolumeUsd)})`);
console.log(`  trading fees      ${usd(T.feesUsd)}   of which Meteora protocol ${usd(T.protocolUsd)}`); const ledgerPriced = Object.values(snap.pools).filter(p => p.priced === 'ledger-average').length; console.log(`  priced at         the pair token's average price when the keeper claimed (${ledgerPriced} pools); today's price for the ${Object.keys(snap.pools).length - ledgerPriced} pools nothing was claimed from`);
if (before?.totals) console.log(`  previous snapshot ${usd(before.totals.volumeUsd)} volume · ${usd(before.totals.feesUsd)} fees · ${new Date(before.at * 1000).toISOString().slice(0, 16).replace('T', ' ')} UTC`);
const ledgerVol = Object.entries(byPool).reduce((a, [pool, v]) => { const l = D.listLaunches().find(x => x.pool === pool); const rate = l ? Number(l.feeBps || 200) / 10_000 : 0.02; return a + (v.claimedUsd || 0) / rate; }, 0);
console.log(`  ledger-derived    ${usd(ledgerVol)} volume (claimed fees / fee rate; the old figure)`);
const top = Number(opt('top')) || 20; const rows = Object.entries(snap.pools).map(([pool, p]) => ({ pool, ...p })).sort((a, b) => b.volumeUsd - a.volumeUsd).slice(0, top);
console.log(`\n  ${'coin'.padEnd(10)} ${'volume (chain)'.padStart(15)} ${'fees'.padStart(11)} ${'ledger vol'.padStart(12)}   pair      where`);
for (const r of rows) { const led = byPool[r.pool]; const lv = led ? (led.claimedUsd || 0) / (r.feeBps / 10_000) : 0; const q = D.loadQuoteRegistry().quotes.find(x => x.mint === r.quoteMint)?.ticker || r.quoteMint.slice(0, 6); console.log(`  ${String(r.symbol).slice(0, 10).padEnd(10)} ${usd(r.volumeUsd).padStart(15)} ${usd(r.feesUsd).padStart(11)} ${usd(lv).padStart(12)}   ${q.padEnd(9)} ${r.damm ? `curve ${usd(r.curve.volumeQuote * r.quoteUsd)} + DAMM ${usd(r.damm.volumeQuote * r.quoteUsd)} (${r.damm.feeBps} bps)` : `curve (${r.feeBps} bps)${r.migrated ? ' · graduated, DAMM pool not on record yet' : ''}`}`); }
console.log(`\nThe Meteora page (/meteora) and every coin's all-time volume use the larger of the chain figure and the ledger figure. The server refreshes this hourly; this command refreshed it now.`);
