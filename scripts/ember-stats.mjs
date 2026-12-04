// 🔥 $EMBER buybacks and burns by day, from the keeper's own ledger (.data/solana-payouts.json plus its archives). Read-only.
//   npm run ember:stats                     the last 14 days, one line per UTC day, plus all-time totals
//   npm run ember:stats -- --days 30        more days · --all for the whole ledger
//   npm run ember:stats -- --csv            comma-separated, for a spreadsheet · --json for a machine
// What counts, and where it comes from:
//   buyback   the $EMBER coin's own module: its fee share buys $EMBER back on the curve / Jupiter and burns it (ledger kind "burn" on the $EMBER pool)
//   booster   EMBER Booster coins: their share buys $EMBER and burns it (kind "burn", burnMint = EMBER, note "EMBER Booster")
//   harvest   Conviction take-profits: 20% of every harvest buys $EMBER and burns it (the same row shape, written from the perp module)
//   campaign  the platform's own burn plan (npm run burn:plan): $EMBER burned straight from the platform wallet (pool "ember-burn")
//   holders   $EMBER PAID to holders by coins set to "pay in $EMBER" (kind "holders", payMint = EMBER): bought, not burned
// USD is the pair token's price at the time of the round, as the keeper recorded it; the campaign uses $EMBER's price at burn time.
import { loadProjectEnv } from './load-env.mjs';
loadProjectEnv(['.env.deploy', '.env']);
import { parseArgs } from './args.mjs';
const { opt, flag } = parseArgs(process.argv, ['days']);
const D = await import('../solana/dbc.mjs'); const L = await import('../solana/ledger.mjs');
const EMBER = D.EMBER_MINT; const emberPools = new Set(D.listLaunches().filter(l => l.mint === EMBER).map(l => l.pool));
const days = flag('all') ? Infinity : Math.max(1, Number(opt('days')) || 14); const now = Math.floor(Date.now() / 1000); const since = days === Infinity ? 0 : now - days * 86400;
const day = t => new Date(t * 1000).toISOString().slice(0, 10);
const empty = () => ({ burned: 0, spentUsd: 0, buyback: 0, booster: 0, harvest: 0, campaign: 0, paidHolders: 0, paidHoldersUsd: 0, rows: 0 });
/** One ledger row → what it did with $EMBER, or null. Pure. */
export function classify(r) {
  if (r.kind === 'burn') {
    if (r.pool === 'ember-burn') return { source: 'campaign', burned: Number(r.burned || 0), spentUsd: 0, usd: Number(r.burned || 0) * Number(r.quoteUsd || 0) };
    const spentUsd = Number(r.amount || 0) * Number(r.quoteUsd || 0);
    if (r.burnMint === EMBER) return { source: r.mode === 'perp' ? 'harvest' : 'booster', burned: Number(r.burned || 0), spentUsd, usd: spentUsd };
    if (emberPools.has(r.pool) || (r.symbol === 'EMBER' && !r.burnMint)) return { source: 'buyback', burned: Number(r.burned || 0), spentUsd, usd: spentUsd };
    return null; /* another coin buying itself back */
  }
  if (r.kind === 'holders' && r.payMint === EMBER) return { source: 'holders', paid: Number(r.paidPay || 0), usd: Number(r.paidPay || 0) * Number(r.payUsd || 0) };
  return null;
}
const byDay = new Map(); const all = empty(); let first = 0;
for (const r of L.listPayoutsAll()) { const c = classify(r); if (!c) continue; const at = Number(r.at || 0); if (!first || at < first) first = at; const targets = [all]; if (at >= since) { let d = byDay.get(day(at)); if (!d) { d = empty(); byDay.set(day(at), d); } targets.push(d); }
  for (const t of targets) { t.rows++; if (c.source === 'holders') { t.paidHolders += c.paid; t.paidHoldersUsd += c.usd; } else { t.burned += c.burned; t.spentUsd += c.spentUsd; t[c.source] += c.burned; } } }
const rows = [...byDay.entries()].sort((a, b) => (a[0] < b[0] ? 1 : -1)); const n = v => Math.round(v).toLocaleString('en-US'); const usd = v => `$${Number(v || 0).toFixed(2)}`;
if (flag('json')) { console.log(JSON.stringify({ since: rows.length ? rows[rows.length - 1][0] : null, firstEntry: first, days: rows.map(([d, v]) => ({ day: d, ...v })), allTime: all }, null, 2)); process.exit(0); }
if (flag('csv')) { console.log('day,burned_ember,spent_usd,buyback_ember,booster_ember,harvest_ember,campaign_ember,paid_to_holders_ember,paid_to_holders_usd,rows'); for (const [d, v] of rows) console.log([d, v.burned.toFixed(2), v.spentUsd.toFixed(2), v.buyback.toFixed(2), v.booster.toFixed(2), v.harvest.toFixed(2), v.campaign.toFixed(2), v.paidHolders.toFixed(2), v.paidHoldersUsd.toFixed(2), v.rows].join(',')); process.exit(0); }
console.log(`$EMBER bought back and burned · ${days === Infinity ? 'whole ledger' : `last ${days} days`} · UTC days · ledger since ${first ? day(first) : 'n/a'}\n`);
console.log('day         burned $EMBER   spent (USD)   buyback     booster     harvest     campaign    → holders $EMBER   rows');
for (const [d, v] of rows) console.log(`${d}  ${n(v.burned).padStart(13)}   ${usd(v.spentUsd).padStart(11)}   ${n(v.buyback).padStart(9)}   ${n(v.booster).padStart(9)}   ${n(v.harvest).padStart(9)}   ${n(v.campaign).padStart(9)}   ${n(v.paidHolders).padStart(16)}   ${String(v.rows).padStart(4)}`);
if (!rows.length) console.log('  (nothing in this window)');
const win = rows.reduce((a, [, v]) => { for (const k of Object.keys(a)) a[k] += v[k]; return a; }, empty());
console.log(`\nwindow      ${n(win.burned).padStart(13)}   ${usd(win.spentUsd).padStart(11)}   ${n(win.buyback).padStart(9)}   ${n(win.booster).padStart(9)}   ${n(win.harvest).padStart(9)}   ${n(win.campaign).padStart(9)}   ${n(win.paidHolders).padStart(16)}   ${String(win.rows).padStart(4)}`);
console.log(`all-time    ${n(all.burned).padStart(13)}   ${usd(all.spentUsd).padStart(11)}   ${n(all.buyback).padStart(9)}   ${n(all.booster).padStart(9)}   ${n(all.harvest).padStart(9)}   ${n(all.campaign).padStart(9)}   ${n(all.paidHolders).padStart(16)}   ${String(all.rows).padStart(4)}`);
console.log(`\nburned = $EMBER bought and burned by the keeper (buyback + booster + harvest) plus the platform's burn campaign · spent = pair tokens the buys cost, at that round's price · → holders = $EMBER bought and PAID to holders of "pay in $EMBER" coins (not burned)`);
try { const { PublicKey } = await import('@solana/web3.js'); const { getAccount, getAssociatedTokenAddressSync } = await import('@solana/spl-token'); const plat = D.platformKeypair().publicKey; const bal = Number((await getAccount(D.solanaConnection(), getAssociatedTokenAddressSync(new PublicKey(EMBER), plat))).amount) / 1e6; const supply = Number((await D.solanaConnection().getTokenSupply(new PublicKey(EMBER))).value.uiAmount || 0);
  console.log(`\nplatform wallet holds ${n(bal)} $EMBER now · circulating supply ${n(supply)} (1B minted; the difference is what has been burned by everyone, including the campaign)`); } catch (e) { console.log(`\n(balance: ${String(e?.message || e).slice(0, 80)})`); }
