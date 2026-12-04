// Wind down the Conviction position of ONE coin by hand. It only LOOKS unless you add --go.
//   npm run perp:unwind -- <mint|symbol|pool>                      what the coin still has at stake, and what one tick would do
//   npm run perp:unwind -- <coin> --mode close --go                close the position, withdraw, hand the money to the coin's pot
//   npm run perp:unwind -- <coin> --mode close --force --go        the same for a coin that is STILL on Conviction (pause it first, see below)
//
// This is how you prove `close` on the live venue with one small coin while the server stays on EMBER_PERP_UNWIND=block: --mode only
// affects this run. With --force on a coin that is still on Conviction, PAUSE the coin first: the money lands in the coin's pot, and an
// unpaused Conviction coin would push most of it straight back into a new position on its next round.
import { loadProjectEnv } from './load-env.mjs';
loadProjectEnv(['.env.deploy', '.env']);
import { parseArgs } from './args.mjs';
const { id, flag, opt } = parseArgs(process.argv, ['mode']);
if (!id) { console.log('usage: npm run perp:unwind -- <mint|symbol|pool> [--mode close|manage] [--force] [--go]'); process.exit(1); }
const D = await import('../solana/dbc.mjs'); const P = await import('../solana/perp.mjs'); const M = await import('../solana/modes.mjs');
const { pickLaunch } = await import('./pick-launch.mjs'); const l = pickLaunch(id, D.listLaunches());
const want = opt('mode').toLowerCase(); if (want && !['close', 'manage'].includes(want)) { console.log('--mode must be close or manage'); process.exit(1); } if (want) P.PERP.unwind = want;
const go = flag('go'); const c = P.coinState(l.pool); const e = P.exposure(c); const lv = P.liveVenueStatus(); const st = M.readModeState(); const main = st[l.pool] || {}; const side = st[`${l.pool}#holders`] || {}; const dec = l.quoteDecimals || 9; const ui = raw => Number(BigInt(raw || '0')) / 10 ** dec;
console.log(`${l.symbol} · module now: ${l.mode}${l.paused ? ' (PAUSED)' : ''} · venue: ${P.PERP.live ? 'LIVE' : 'paper'} · live adapter ${lv.loaded ? 'loaded' : 'NOT LOADED: ' + lv.error}`);
console.log(`server setting EMBER_PERP_UNWIND=${process.env.EMBER_PERP_UNWIND || 'block (default)'} · this run handles the coin as: ${P.unwindMode()}`);
if (!c) { console.log('this coin never had a Conviction position. Nothing to do.'); process.exit(0); }
const mk = P.markPosition(c.position, c.lastMark || 0);
console.log(`position : ${c.position ? `${c.side} ${c.market} ${c.lev}x · collateral $${Number(c.position.collateral).toFixed(2)} · equity at last mark $${mk.equity.toFixed(2)}` : 'none'}`);
console.log(`reserve  : $${e.reserveUsd.toFixed(2)}${e.reserveUsd ? (c.reserveOnVenue ? ' (on the venue)' : ' (USDC in the platform wallet)') : ''}`);
console.log(`in wallet: parked ${ui(main.parkedRaw)} ${l.quoteTicker || ''} · side pot ${ui(side.pendingRaw)} · USDC waiting to swap $${(Number(BigInt(main.unwindUsdcRaw || '0')) / 1e6).toFixed(2)}`);
if (l.mode === 'perp' && !flag('force')) { console.log(`\n${l.symbol} is still on Conviction, so there is nothing to wind down. To close its position by hand anyway: pause the coin, then add --mode close --force --go`); process.exit(0); }
if (P.PERP.live && c.position && !(BigInt(String(c.lots || '0')) > 0n)) { console.log(`\nSTOP: this position has no lot count on record, so the venue adapter cannot size a close order and would send nothing.\nRun: npm run perp:lots -- ${l.symbol}   (then come back here)`); process.exit(2); }
if (l.mode === 'perp' && !l.paused) console.log('\nWARNING: this coin is still on Conviction and is NOT paused. Whatever comes out lands in its pot and goes back into a new position next round.');
const target = l.mode === 'perp' ? { ...l, mode: 'keep' } : l; /* --force: treat it as a coin that left, for this one tick (the launch record is not changed) */
if (!go) { const r = await M.unwindPerp(target, { log: console.log, dry: true }); console.log(`\nDRY RUN. One tick would: ${r.wouldDo.length ? r.wouldDo.join(' + ') : 'do nothing on the venue'}${BigInt(r.releasedRaw) > 0n ? ` · release ${ui(r.releasedRaw)} ${l.quoteTicker || ''} from the wallet to the pot` : ''}\nNothing was sent. Add --go to run it.`); process.exit(0); }
await P.refreshMarkets().catch(() => {});
const r = await M.unwindPerp(target, { log: console.log });
console.log('\nresult:', JSON.stringify(r, (k, v) => (typeof v === 'bigint' ? v.toString() : v), 2).slice(0, 2000));
const a = P.coinState(l.pool); const ea = P.exposure(a); console.log(`\nnow: position ${a?.position ? 'STILL OPEN' : 'none'} · reserve $${ea.reserveUsd.toFixed(2)}${ea.reserveUsd && a.reserveOnVenue ? ' (still on the venue, retried next tick)' : ''} · taken out so far $${Number(a?.unwoundUsd || 0).toFixed(2)}${a?.lastError ? `\n  last error: ${a.lastError}` : ''}`);
if (r.shortUsd > 0) console.log(`\nCHECK: $${r.shortUsd.toFixed(2)} left the venue but did not reach the platform wallet. It was NOT routed. Look at the perp wallet (EMBER_PERP_KEYPAIR).`);
