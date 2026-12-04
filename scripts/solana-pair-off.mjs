// Take pair tokens out of the picker by ticker or mint (prefix is enough), no chain call: the registry row stays (nothing is deleted,
// coins already paired with it keep working and keep their logo), it is just disabled.   npm run solana:pair-off -- PEPE BONK [--on] [--dry]
//   --on   re-enable instead
// ui.280: the switch sticks. A row turned off here is stamped `operatorOff`, and saveQuoteRegistry keeps it disabled however many times a
// register script (solana:prestocks, solana:stocks, solana:meteora…) refreshes it from a feed; only `--on` lifts it.
import { loadProjectEnv } from './load-env.mjs';
import { loadQuoteRegistry, saveQuoteRegistry } from '../solana/dbc.mjs';
loadProjectEnv(['.env.deploy', '.env']);
const args = process.argv.slice(2); const dry = args.includes('--dry'); const on = args.includes('--on'); const keys = args.filter(a => !a.startsWith('--')).map(s => s.trim()).filter(Boolean);
if (!keys.length) { console.log('Usage: npm run solana:pair-off -- <TICKER|mint|mint-prefix> … [--on] [--dry]'); process.exit(1); }
const { file } = loadQuoteRegistry(); const rows = file.quotes || []; const BASE = new Set(['SOL', 'USDC', 'USDT']); let changed = 0;
for (const k of keys) {
  const hits = rows.filter(q => String(q.ticker || '').toUpperCase() === k.toUpperCase() || String(q.mint || '').startsWith(k));
  if (!hits.length) { console.log(`  ✗ ${k}: no registry row matches (ticker or mint prefix)`); continue; }
  for (const q of hits) { if (BASE.has(String(q.ticker || '').toUpperCase())) { console.log(`  ✗ ${q.ticker}: base pairs cannot be disabled`); continue; } const was = q.enabled !== false && !q.operatorOff; const want = on; if (was === want) { console.log(`  · ${q.ticker.padEnd(9)} ${q.mint} already ${want ? 'enabled' : 'disabled'}`); continue; } q.enabled = want; if (want) delete q.operatorOff; else q.operatorOff = Math.floor(Date.now() / 1000); changed++; console.log(`  ${want ? '✅' : '⛔'} ${q.ticker.padEnd(9)} ${q.mint} → ${want ? 'enabled' : 'disabled'}${dry ? ' (dry)' : ''}`); }
}
if (changed && !dry) { saveQuoteRegistry(file); console.log(`\n${changed} row(s) written. The picker and the price loop follow within a minute, no restart; a disabled pair no longer logs [price] lines.${on ? '' : ' The switch sticks: solana:prestocks and the other register scripts keep the row off until `pair-off --on`.'}`); } else if (dry) console.log('\nDry run: nothing written.'); else console.log('\nNothing to change.');
