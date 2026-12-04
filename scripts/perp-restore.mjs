// Put back a Conviction position that Ember's records wrongly show as closed. It only LOOKS unless you add --go.
// 1.34.0's wind-down booked a close on a live position the venue adapter had no lot count for: the adapter sent NOTHING to Phoenix
// (the position and its collateral are untouched there), but Ember's record of the position was cleared.
//   npm run perp:restore -- <mint|symbol|pool>            rebuild the position from the coin's own history and show it
//   npm run perp:restore -- <coin> --go                   write it back
//   npm run perp:restore -- <coin> --collateral 144.75 --size 0.9 --entry 160 --go     only if the history cannot be replayed
// The rebuilt position must reproduce, to the cent, the equity the bogus close entry itself recorded. If it does not, nothing is written.
import { loadProjectEnv } from './load-env.mjs';
loadProjectEnv(['.env.deploy', '.env']);
import { parseArgs } from './args.mjs';
const { id, flag, opt } = parseArgs(process.argv, ['collateral', 'size', 'entry']); const num = n => Number(opt(n)) || 0;
if (!id) { console.log('usage: npm run perp:restore -- <mint|symbol|pool> [--go] [--collateral N --size N --entry N]'); process.exit(1); }
const D = await import('../solana/dbc.mjs'); const P = await import('../solana/perp.mjs');
const { pickLaunch } = await import('./pick-launch.mjs'); const l = pickLaunch(id, D.listLaunches());
const c = P.coinState(l.pool); if (!c) { console.log(`${l.symbol} has no Conviction record.`); process.exit(1); }
const manual = num('collateral') || num('size') || num('entry') ? { collateral: num('collateral'), size: num('size'), entry: num('entry') } : null; const go = flag('go');
console.log(`${l.symbol} · module: ${l.mode}${l.paused ? ' (PAUSED)' : ' (not paused)'} · ${c.side} ${c.market} ${c.lev}x · records say: position ${c.position ? 'OPEN' : 'none'} · reserve $${Number(c.reserve || 0).toFixed(2)}`);
if (c.position) { const ghost = (c.history || []).some(e => e.type === 'close' && !e.sig && !(e.withdrawn > 0)); console.log(ghost ? '\nA NEW position was opened after the bogus close, so the two have to be merged by hand. Do not change anything: send the last 30 history entries of this coin from solana-perp.json.' : '\nThis coin has an open position on record and no bogus close. Nothing to repair.'); process.exit(ghost ? 2 : 0); }
const r = P.repairPhantomClose(l.pool, { go, manual });
if (!r.ok) { console.log(`\nNOT repaired: ${r.why}`); if (r.position) console.log('  rebuilt (rejected):', JSON.stringify(r.position)); process.exit(2); }
const p = r.position; console.log(`\nposition ${r.source}:`);
console.log(`  ${p.side} ${c.market} ${p.lev}x · collateral $${p.collateral.toFixed(2)}${r.accrued > 0 ? ` (includes $${r.accrued.toFixed(2)} deposited since, booked as collateral)` : ''} · size ${p.size} · entry ${p.entry} · high-water mark $${Number(p.hwm || 0).toFixed(2)}`);
console.log(`  check: worth $${r.equity.toFixed(2)} at the recorded mark ${r.mark}, matching what the bogus close entry recorded`);
if (!go) { console.log('\nDRY RUN. Nothing was written. Compare the collateral with what perp:unwind printed before it ran, then add --go.'); process.exit(0); }
console.log('\nwritten. Checking that the running server did not overwrite it mid-tick...'); await new Promise(res => setTimeout(res, 9000));
const fs = await import('node:fs'); const path = await import('node:path'); const file = path.resolve(process.env.EMBER_PERP_FILE || path.join(path.dirname(path.resolve(process.env.SOLANA_LAUNCHES_FILE || '.data/solana-launches.json')), 'solana-perp.json'));
const onDisk = JSON.parse(fs.readFileSync(file, 'utf8')).coins?.[l.pool]; console.log(onDisk?.position ? `confirmed on disk: position open, collateral $${Number(onDisk.position.collateral).toFixed(2)}.` : 'The server wrote its own copy in the same moment and the position is missing again. Run this command once more.');
if (!l.paused && l.mode === 'perp') console.log('This coin is not paused: from the next round it behaves as a normal Conviction coin again (top-ups included).');
