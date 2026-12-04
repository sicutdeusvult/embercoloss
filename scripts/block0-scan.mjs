// 0️⃣ Read a coin's creation block from the chain: who bought in it, with how much, and the fee the pool took. Read-only RPC
// (getSignatureStatuses, getSignaturesForAddress, getParsedTransaction); nothing is signed or sent. The server does this by itself for
// every coin launched from this release on; this is for looking at one by hand, and for coins launched before the record existed.
//
//   npm run block0:scan -- --pool <pool or mint>          print that coin's creation block
//   npm run block0:scan -- --pool <pool or mint> --save   and keep it on the launch record (the coin page then shows it)
//   npm run block0:scan -- --pool <pool or mint> --json   the view as JSON
import { loadProjectEnv } from './load-env.mjs';
import { leave } from './leave.mjs';
if (process.env.EMBER_NO_ENV_FILE !== '1') loadProjectEnv();
const args = process.argv.slice(2); const flag = k => args.includes(k); const opt = k => { const i = args.indexOf(k); return i >= 0 ? String(args[i + 1] || '') : ''; };
const key = opt('--pool') || opt('--mint');
/** Everything after the arguments talks to an RPC node, so the script ends through leave() (scripts/leave.mjs), never process.exit(). */
async function main() {
  if (!key) { console.error('usage: npm run block0:scan -- --pool <pool or mint> [--save] [--json]'); return 1; }
  const D = await import('../solana/dbc.mjs'); const B0 = await import('../solana/block0.mjs');
  const l = D.listLaunches().find(x => x.pool === key || x.mint === key); if (!l) { console.error(`${key} is not a coin on file here`); return 1; }
  const supplyRaw = BigInt(D.SOLANA_ECON.totalSupply) * 10n ** BigInt(D.SOLANA_ECON.baseDecimals); const events = D.dbcClient().state.program.coder.events; const decodeEvent = bytes => { try { return events.decode(Buffer.from(bytes).toString('base64')); } catch { return null; } };
  const r = flag('--save') ? await D.refreshBlock0(l.pool, { force: true }) : await B0.scanBlock0(l, { conn: D.solanaConnection(), decodeEvent }); if (!r.ok) { console.error(`could not read the creation block: ${r.reason}`); return 1; }
  const quoteUsd = await D.jupiterUsdPrice(l.quoteMint).catch(() => 0); const v = B0.block0View({ ...l, block0: r.record }, { supplyRaw, baseDecimals: D.SOLANA_ECON.baseDecimals, quoteUsd });
  if (flag('--json')) { process.stdout.write(`${JSON.stringify(v, null, 2)}\n`); return 0; }
  console.log(`${l.symbol} · creation slot ${v.slot} · ${v.on ? 'Block 0 coin: the block paid 90%' : 'launched without Block 0'}${v.final ? '' : ' · NOT FINAL yet (read again in a minute)'}`);
  console.log(`  ${v.buys} buy(s) by ${v.buyers} wallet(s)${v.sells ? `, ${v.sells} sell(s)` : ''} · ${v.quote} ${l.quoteTicker} spent · ${v.supplyPct.toFixed(3)}% of the supply · ${v.fees.total} ${l.quoteTicker} in fees (${v.fees.module} to the partner, ${v.fees.protocol} to Meteora${v.fees.referral ? `, ${v.fees.referral} back by referral` : ''})`);
  for (const row of v.rows) console.log(`  ${row.side.padEnd(4)} ${row.wallet}  ${String(row.quote).padStart(12)} ${l.quoteTicker}  fee ${row.feePct}%  ${Math.round(row.base).toLocaleString('en-US').padStart(15)} ${l.symbol}  ${row.supplyPct.toFixed(3)}%${row.creator ? '  creator' : ''}${row.create ? '  in the launch transaction' : ''}${row.est ? '  (fee worked out from the amounts)' : ''}  ${row.signature}`);
  if (v.more) console.log(`  + ${v.more} more swap(s) counted in the totals`); if (flag('--save')) console.log('  saved on the launch record.');
  return 0;
}
if (flag('--json')) console.log = (...a) => console.error(...a); /* --json answers ONE document on stdout: what the modules log while they load goes to stderr */
leave(await main().catch(e => { console.error(`could not read the creation block: ${String(e?.message || e).split('\n')[0].slice(0, 200)}`); return 1; }));
