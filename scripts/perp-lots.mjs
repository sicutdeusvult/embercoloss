// Fill in the lot count of a Conviction position that was opened before lots were recorded. It only LOOKS unless you add --go.
// The live adapter sizes every close and harvest in lots. Until 1.34.1 only the spike script stored them, so on the live cross account
// the count was always 0 and close / harvest / liquidation detection sent nothing. New positions record lots themselves; older ones need this once.
//   npm run perp:lots                                    every open position and whether its lot count is known (reads Ember's records only)
//   npm run perp:lots -- <mint|symbol|pool>             lots by Ember's ledger, next to what Phoenix itself shows for that market
//   npm run perp:lots -- <coin> --go                    store the ledger figure
//   npm run perp:lots -- <coin> --lots 1234 --go        store a figure you choose (when the venue shows something different)
import { loadProjectEnv } from './load-env.mjs';
loadProjectEnv(['.env.deploy', '.env']);
import { parseArgs } from './args.mjs';
const { id, flag, opt } = parseArgs(process.argv, ['lots']); const given = opt('lots'); const go = flag('go');
const D = await import('../solana/dbc.mjs'); const P = await import('../solana/perp.mjs');
if (!id) { /* no coin given: list every open position and whether its lot count is known. Reads Ember's records only, nothing is sent anywhere */
  const rows = D.listLaunches().map(x => ({ x, s: P.coinState(x.pool) })).filter(({ s }) => s?.position && s.venue !== 'paper'); if (!rows.length) { console.log('no open live Conviction positions on record.'); process.exit(0); }
  for (const { x, s } of rows) { const known = BigInt(String(s.lots || '0')) > 0n; console.log(`${known ? 'ok     ' : 'NEEDS IT'}  ${x.symbol.padEnd(12)} ${s.side} ${s.market} ${s.lev}x · collateral $${Number(s.position.collateral).toFixed(2)} · lots on record: ${s.lots || '0'}${x.mode !== 'perp' ? ` · module now ${x.mode}` : ''}  (${x.mint})`); }
  const need = rows.filter(({ s }) => !(BigInt(String(s.lots || '0')) > 0n)).length; console.log(`\n${need} of ${rows.length} open position(s) have no lot count. Until they do, close and harvest refuse for them (nothing is sent, nothing is booked).\nFor each: npm run perp:lots -- <coin>`); process.exit(0); }
const { pickLaunch } = await import('./pick-launch.mjs'); const l = pickLaunch(id, D.listLaunches());
const c = P.coinState(l.pool); if (!c?.position) { console.log(`${l.symbol} has no open position on record${c ? '. If perp:unwind cleared it by mistake, run npm run perp:restore first' : ''}.`); process.exit(1); }
if (!P.PERP.live) { console.log('paper venue: lots are not used.'); process.exit(0); }
const X = await import('../solana/perp-phoenix.mjs'); let v; try { v = await X.venueMarketView(c.market, X.PHX.margin === 'cross' ? 0 : Number(c.subaccountIndex || 0)); } catch (e) { console.log(`\nCould not reach Phoenix to read the ${c.market} market: ${String(e?.cause?.message || e?.message || e).slice(0, 160)}\nNothing was changed. Try again in a minute.`); process.exit(3); }
const ledger = P.lotsFromSize(c.position.size, v.baseLotsDecimals); const ghosts = (c.history || []).filter(e => e.type === 'harvest' && !e.sig).length;
const sharing = D.listLaunches().map(x => ({ x, s: P.coinState(x.pool) })).filter(({ x, s }) => x.pool !== l.pool && s?.position && s.venue !== 'paper' && String(s.market).toUpperCase() === String(c.market).toUpperCase());
console.log(`${l.symbol} · ${c.side} ${c.market} ${c.lev}x · margin: ${X.PHX.margin} · lots on record now: ${c.lots || '0'}`);
console.log(`ledger : size ${c.position.size} ${c.market} x 10^${v.baseLotsDecimals} = ${ledger} lots`);
console.log(`venue  : ${v.symbol} on account ${v.account}: ${v.venuePosition ? JSON.stringify(v.venuePosition, (k, val) => (typeof val === 'bigint' ? val.toString() : val)) : 'NO POSITION SHOWN'}`);
if (sharing.length && X.PHX.margin === 'cross') { const m = P.marketLots(D.listLaunches().map(x => P.coinState(x.pool)).filter(Boolean), c.market, v.baseLotsDecimals); console.log(`shared : ${m.rows.length} Ember coins hold ${c.market} on this one cross account, and Phoenix shows them as ONE position. Compare the venue line with the TOTAL, not with this coin alone:`); for (const r of m.rows) console.log(`           ${String(r.symbol).padEnd(12)} ${r.side.padEnd(5)} ${String(r.lots).padStart(10)} lots`); console.log(`           ${(m.mixed ? 'NET (sides differ)' : 'TOTAL').padEnd(18)} ${String(m.net < 0n ? -m.net : m.net).padStart(10)} lots${m.mixed ? (m.net < 0n ? ' short' : ' long') : ''}`); }
if (ghosts) console.log(`WARNING: ${ghosts} harvest(s) in this coin's history were booked without ever reaching the venue. Each one shrank the LEDGER size, so the real position is larger than ${ledger} lots. Compare with the venue line above before storing anything.`);
if (!v.venuePosition) console.log('WARNING: the venue shows no position for this market. It may have been liquidated. Do not store lots; check the account on phoenix.trade.');
const lots = given ? BigInt(given) : ledger; if (!go) { console.log(`\nDRY RUN. Would store ${lots} lots. Nothing was written. Add --go.`); process.exit(0); }
if (lots <= 0n) { console.log('refusing to store 0 lots'); process.exit(1); } P.setLots(l.pool, lots); console.log(`\nstored ${lots} lots for ${l.symbol}. Close and harvest can now size their orders.`);
