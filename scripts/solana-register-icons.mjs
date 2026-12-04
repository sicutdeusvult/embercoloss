// Backfill missing pair-token icons. Some quotes were registered on Meteora's word (--trust) or before Jupiter had a logo, so their
// icon is empty and the coins paired with them show a letter badge instead of the token's real icon (MET, ZEC, some memes). This
// walks the registry, and for every quote with no icon asks Jupiter for its logo. Live within a minute, no restart. Never touches
// a token's group, provider or price - only its icon.
//   npm run solana:icons                 fill every empty icon from Jupiter
//   npm run solana:icons -- --force      also refresh icons that are already set
//   npm run solana:icons -- --mint <m>   only this mint (repeatable)
//   npm run solana:icons -- --dry        show what would change, write nothing
import { loadProjectEnv } from './load-env.mjs';
import { loadQuoteRegistry, saveQuoteRegistry, jupiterToken } from '../solana/dbc.mjs';
loadProjectEnv(['.env.deploy', '.env']);
const args = process.argv.slice(2); const dry = args.includes('--dry'); const force = args.includes('--force');
const only = new Set(); for (let i = 0; i < args.length; i++) if (args[i] === '--mint' && args[i + 1]) only.add(args[++i]);
const reg = loadQuoteRegistry(); const quotes = reg.file.quotes ||= [];
const targets = quotes.filter(q => (only.size ? only.has(q.mint) : true) && (force || !q.icon));
console.log(`${quotes.length} quote(s) in the registry · ${targets.length} to look up${force ? ' (force)' : ' with no icon'}\n`);
let filled = 0, missing = 0;
for (const q of targets) {
  try {
    const j = await jupiterToken(q.mint); const icon = j?.icon || '';
    if (!icon) { console.log(`  · ${String(q.ticker || q.mint.slice(0, 5)).padEnd(9)} ${q.mint} · Jupiter has no logo yet`); missing++; }
    else if (icon === q.icon) { console.log(`  = ${String(q.ticker || '').padEnd(9)} ${q.mint} · unchanged`); }
    else { if (!dry) q.icon = icon; console.log(`  ✅ ${String(q.ticker || j.symbol || '').padEnd(9)} ${q.mint} · ${icon.slice(0, 70)}`); filled++; }
  } catch (e) { console.log(`  ? ${String(q.ticker || q.mint.slice(0, 5)).padEnd(9)} ${q.mint} · ${String(e?.message || e).slice(0, 60)}`); missing++; }
  await new Promise(r => setTimeout(r, 200));
}
if (dry) console.log(`\nDry run: ${filled} icon(s) would be filled · ${missing} still without a logo. Nothing written.`);
else { if (filled) saveQuoteRegistry(reg.file); console.log(`\n${filled} icon(s) filled · ${missing} still without a logo. ${filled ? 'Live within a minute, no restart.' : 'Nothing to write.'}`); }
