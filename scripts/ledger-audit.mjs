// Did anything get paid twice, in ANY module? Read-only: it changes nothing. The keeper prints the same summary to the log every hour, so this is only for the detail.
//   npm run ledger:audit                  the whole ledger (live file + archives)
//   npm run ledger:audit -- --days 2      only the last 2 days (use it to confirm nothing repeated since the fixes were deployed)
import { loadProjectEnv } from './load-env.mjs';
loadProjectEnv(['.env.deploy', '.env']);
import { parseArgs } from './args.mjs';
const { opt } = parseArgs(process.argv, ['days']); const days = Number(opt('days') || 0);
const L = await import('../solana/ledger.mjs'); const A = await import('../solana/audit.mjs'); const rows = L.listPayoutsAll ? L.listPayoutsAll() : L.listPayouts(); const since = days > 0 ? Math.floor(Date.now() / 1000) - days * 86400 : 0;
const a = A.auditLedger(rows, { since }); const when = t => new Date(t * 1000).toISOString().slice(0, 16).replace('T', ' ');
console.log(A.auditLine(a, days > 0 ? `last ${days} day(s)` : 'whole ledger'));
if (a.groups.length) { console.log(`\n  ${'coin'.padEnd(12)} ${'kind'.padEnd(12)} ${'times'.padStart(5)} ${'extra paid'.padStart(22)} ${'price used'.padStart(14)} ${'= about'.padStart(12)}   first .. last (UTC)`); for (const g of a.groups.slice(0, 40)) console.log(`  ${String(g.symbol).padEnd(12)} ${g.kind.padEnd(12)} ${String(g.times).padStart(5)} ${(String(Number(g.extraAmount.toPrecision(8))) + ' ' + g.ticker).padStart(22)} ${('$' + Number((g.price || 0).toPrecision(6))).padStart(14)} ${('$' + g.extraUsd.toFixed(2)).padStart(12)}   ${when(g.firstAt)} .. ${when(g.lastAt).slice(11)}`); if (a.groups.length > 40) console.log(`  ... and ${a.groups.length - 40} more`);
  console.log('\nA lower bound: a pot that also collected new fees before it was paid again does not match. Check the PRICE column: one wrong price on a ledger row inflates a total.'); }
