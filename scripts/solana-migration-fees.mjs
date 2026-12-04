// 💰 The DBC migration fee of every graduated coin (ui.121). Every Ember config since 1.28 keeps 10% of the quote raised at graduation for the
// partner (the platform wallet); the program lets the partner withdraw it once the curve is complete. Until ui.121 the keeper only looked at
// coins it had cranked the migration for itself (Meteora's crank usually gets there first) and read the amount from a field the pool state does
// not have, so the fee was never withdrawn from any pool: it is still sitting in each curve's quote vault. This lists it and, with --go, withdraws
// it coin by coin (to the platform wallet, then forwarded to SOLANA_MIGRATION_FEE_VAULT when that is another wallet), stamping each row.
// The keeper does the same a few coins per tick from ui.121 on; this is the one-shot for the backlog. Dry by default.
//   npm run solana:migration-fees                     every graduated coin: fee, withdrawn or not, totals
//   npm run solana:migration-fees -- --go             withdraw every one still in the curve
//   npm run solana:migration-fees -- --pool <pool|mint|symbol> [--go]   one coin; a mint or pool NOT on the launch file is read from the chain (ui.144)
//   npm run solana:migration-fees -- --all            include coins the rows already stamp as done (re-read from the chain)
// Needs SOLANA_PLATFORM_KEYPAIR for --go (run it in the Render shell, where the launch file lives).
import { loadProjectEnv } from './load-env.mjs';
loadProjectEnv(['.env.deploy', '.env']);
import { parseArgs } from './args.mjs';
const { flag, opt } = parseArgs(process.argv, ['pool']); const go = flag('go'); const only = String(opt('pool') || '');
const D = await import('../solana/dbc.mjs');
const all = D.listLaunches(); let pick = only ? all.filter(l => l.pool === only || l.mint === only || l.symbol === only) : all;
// ui.144: a coin that is NOT on the launch file (launched with an Ember config from elsewhere, or a submit that errored after the transaction landed) is
// read straight from the chain by mint or pool address: its fee is the platform's all the same when the config's fee claimer is the platform wallet.
if (only && !pick.length) { const l = await D.launchRowFromChain(only).catch(e => { console.log(`✗ ${only}: ${String(e?.message || e)}`); return null; }); if (l) { console.log(`${only} is not on the launch file: read from the chain (${l.symbol} · pair ${l.quoteTicker} · pool ${l.pool}). Adopt it with: npm run solana:adopt -- ${l.mint}\n`); pick = [l]; } }
const list = (flag('all') || only ? pick : pick.filter(l => !l.migrationFeeForwarded && !l.migrationFeeDone)).filter(l => l.dammPool || l.graduatedAt || l.graduated || l.migrationFeePending || flag('all') || only);
if (!list.length) { console.log(only ? `no coin matches ${only}` : 'every graduated coin on file is stamped: nothing to read (add --all to re-read the chain)'); process.exit(0); }
const prices = await D.jupiterUsdPrices([...new Set(list.map(l => l.quoteMint))]).catch(() => new Map());
console.log(`${list.length} graduated coin(s) · vault ${D.MIGRATION_FEE_VAULT || '(platform wallet)'} · ${go ? 'LIVE: withdrawing' : 'dry: reading only'}\n`);
console.log(`${'coin'.padEnd(11)} ${'pair'.padEnd(7)} ${'fee'.padEnd(22)} ${'usd'.padEnd(10)} status`);
let dueUsd = 0, due = 0, moved = 0, movedUsd = 0, failed = 0;
for (const l of list) {
  const dec = l.quoteDecimals || 9; const usd = prices.get?.(l.quoteMint) || 0;
  try {
    const f = await D.migrationFeeOf(l); const ui = Number(f.feeRaw) / 10 ** dec; const v = ui * usd;
    const status = f.pct <= 0 ? 'none (0% config)' : f.partnerWithdrawn ? 'withdrawn' : !f.curveComplete ? 'not graduated yet (the fee exists only once the curve completes)' : f.feeClaimer !== D.platformPubkey().toBase58() ? `fee claimer ${f.feeClaimer.slice(0, 6)}… (not ours)` : 'IN THE CURVE: withdrawable now';
    console.log(`${String(l.symbol).padEnd(11)} ${String(l.quoteTicker).padEnd(7)} ${(f.pct > 0 ? `${ui.toFixed(6)} (${f.pct}%)` : '-').padEnd(22)} ${(f.pct > 0 ? `$${v.toFixed(2)}` : '-').padEnd(10)} ${status}`);
    if (status.startsWith('IN THE CURVE')) { due++; dueUsd += v; if (go) { try { const r = await D.forwardMigrationFee(l, { log: m => console.log(m) }); if (r?.amount && !r.skipped) { moved++; movedUsd += Number(r.amount) * usd; } else if (r?.skipped) console.log(`    skipped: ${r.skipped}`); } catch (e) { failed++; console.log(`    ✗ ${String(e?.message || e).slice(0, 160)}`); } } }
    else if (status === 'withdrawn' || status.startsWith('none')) { try { await D.forwardMigrationFee(l, { log: () => {}, dry: true }); } catch {} } /* stamps the row so the keeper stops reading it */
  } catch (e) { failed++; console.log(`${String(l.symbol).padEnd(11)} ${String(l.quoteTicker).padEnd(7)} ✗ ${String(e?.message || e).slice(0, 120)}`); }
}
console.log(`\n${due} coin(s) with the migration fee still in the curve · $${dueUsd.toFixed(2)} at today's prices${go ? ` · withdrawn now: ${moved} ($${movedUsd.toFixed(2)})${failed ? ` · ${failed} failed (run again; nothing is withdrawn twice)` : ''}` : due ? ' · add --go to withdraw them' : ''}`);
process.exit(failed ? 1 : 0);
