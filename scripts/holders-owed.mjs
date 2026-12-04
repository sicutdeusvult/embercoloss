// 💸 What Ember owes its holders from rounds that could not deliver (ui.122), coin by coin and wallet by wallet, with the reason the share was
// carried (no token account and a share under the rent · send-failed: … · blacklisted · program-address) and for how long. The money is in the
// platform wallet: a carried share is a transfer that was not made. With --pay --go the wallets are paid now, exactly as the keeper does every
// hour from ui.122 (payQuote still refuses blacklisted and program addresses; those stay listed). Read-only without --go.
//   npm run holders:owed                                   every coin that owes something
//   npm run holders:owed -- <mint|symbol|pool>             one coin
//   npm run holders:owed -- --wallet <W>                   one wallet across every coin (the "you owe me" email check)
//   npm run holders:owed -- <coin> --wallet <W> --pay --go pay that wallet now
//   npm run holders:owed -- --pay --go                     settle everything payable
//   npm run holders:owed -- --writeoff [--go]               ui.131: write off, on EVERY coin, the shares that will never deliver (program address, blacklisted,
//                                                          no token account for a dust share); the tokens stay in the platform wallet, a writeoff ledger row per coin
//   npm run holders:owed -- --writeoff --all [--go]         every owed share of every coin (send-failed too)
//   npm run holders:owed -- <coin> --writeoff [--all] --go  one coin
//   npm run holders:owed -- --pay --force --go              try even the shares the hourly pass skips
import { loadProjectEnv } from './load-env.mjs';
loadProjectEnv(['.env.deploy', '.env']);
import { parseArgs } from './args.mjs';
const { id, flag, opt } = parseArgs(process.argv, ['wallet']); const wallet = String(opt('wallet') || ''); const pay = flag('pay'); const go = flag('go'); const writeoff = flag('writeoff'); const everyReason = flag('all'); const force = flag('force');
const D = await import('../solana/dbc.mjs'); const M = await import('../solana/modes.mjs'); const { pickLaunch } = await import('./pick-launch.mjs');
const all = D.listLaunchesAll(); const only = id ? pickLaunch(id, all) : null;
const coins = M.owedCoins(all).filter(l => !only || l.pool === only.pool);
const ago = t => { if (!t) return '?'; const d = Math.max(0, Math.floor(Date.now() / 1000) - t); return d < 3600 ? `${Math.floor(d / 60)} min` : d < 86400 ? `${(d / 3600).toFixed(1)} h` : `${(d / 86400).toFixed(1)} d`; };
if (writeoff) { let n = 0, wallets = 0; const byReason = {}; for (const l of coins) { const r = M.writeOffOwed(l, { all: everyReason, dry: !go, by: `shell:${process.env.USER || 'operator'}` }); if (!r.wallets) continue; n++; wallets += r.wallets; for (const [k, v] of Object.entries(r.byReason || {})) byReason[k] = (byReason[k] || 0) + v; console.log(`${String(l.symbol).padEnd(11)} ${go ? 'written off' : 'would write off'} ${r.cleared.toFixed(6)} ${r.token.ticker} owed to ${r.wallets} wallet(s) · ${Object.entries(r.byReason || {}).map(([k, v]) => `${v} ${k}`).join(', ')}`); }
  console.log(`\n${n} coin(s) · ${wallets} owed share(s) ${go ? 'cleared' : 'to clear'} (${Object.entries(byReason).map(([k, v]) => `${v} ${k}`).join(', ') || 'none'})${everyReason ? ' · every reason' : ' · program-address, blacklisted, no-token-account (add --all for send-failed too)'}${go ? '' : ' · add --go'}`); process.exit(0); }
const rows = []; for (const l of coins) { const o = M.owedHolders(l); for (const w of o.wallets) if (!wallet || w.wallet === wallet) rows.push({ l, o, w }); }
if (!rows.length) { console.log(wallet ? `nothing is owed to ${wallet}${only ? ` on ${only.symbol}` : ''}` : only ? `${only.symbol} owes nothing` : 'no coin owes anything'); process.exit(0); }
const prices = await D.jupiterUsdPrices([...new Set(rows.map(r => r.o.token.mint))]).catch(() => new Map()); let total = 0;
console.log(`${'coin'.padEnd(11)} ${'wallet'.padEnd(46)} ${'owed'.padEnd(26)} ${'usd'.padEnd(9)} ${'since'.padEnd(8)} reason`);
for (const { l, o, w } of rows) { const usd = (prices.get?.(o.token.mint) || 0) * w.amount; total += usd; console.log(`${String(l.symbol).padEnd(11)} ${w.wallet.padEnd(46)} ${`${w.amount.toFixed(6)} ${o.token.ticker}`.padEnd(26)} ${`$${usd.toFixed(2)}`.padEnd(9)} ${ago(w.since).padEnd(8)} ${w.reason || '(not recorded: round before ui.122)'}`); }
console.log(`\n${rows.length} owed share(s) on ${new Set(rows.map(r => r.l.pool)).size} coin(s) · ≈ $${total.toFixed(2)} · the platform wallet holds it; the keeper retries every hour`);
if (!pay) { console.log('add --pay --go to settle now'); process.exit(0); }
if (!go) { console.log('(dry: add --go)'); process.exit(0); }
let paid = 0, still = 0; for (const l of [...new Set(rows.map(r => r.l))]) { try { const r = await M.settleOwedHolders(l, { log: m => console.log(m), wallets: wallet ? [wallet] : null, force }); paid += r.paid?.length || 0; still += r.carried?.length || 0; } catch (e) { still++; console.log(`  ${l.symbol}: ✗ ${String(e?.message || e).slice(0, 160)}`); } }
console.log(`\n${paid} wallet(s) paid · ${still} still owed (see the reason above)`);
