// 🎯 Conviction (ui.185): put a coin back on its feet after you closed its position BY HAND on Jupiter (the coin's own wallet in Jupiter's UI, or
// any close the keeper did not send). It only LOOKS unless you add --go.
// What happens without this: the keeper's next step finds no position on chain and books a LIQUIDATION: reserve 0, one strike toward the 3-in-30-days cap
// (then Conviction stops for that coin), and the $50 reopen floor instead of the $20 open floor. Meanwhile the collateral and the profit from your close
// are sitting in the coin's trading wallet, unbooked, so the next open would use only the new fees. This script reads the coin wallet and the chain, then:
//   position on record but none on chain  → booked as a close by hand (never a liquidation)
//   a liquidation already booked for it   → forgiven (the strike comes off the 30-day count)
//   the wallet's USDC                     → the coin's reserve, so the next round opens with it plus that round's fees
//   npm run perp:rebook -- <mint|symbol|pool>            what it would change for one coin
//   npm run perp:rebook -- <coin> --go                   write it
//   npm run perp:rebook -- --all [--go]                  every Conviction coin, one after the other
// Then: the keeper opens on its next visit (EMBER_PERP_LIVE=1, the coin not paused), or run it now: npm run perp:step -- <coin>
import { loadProjectEnv } from './load-env.mjs';
loadProjectEnv(['.env.deploy', '.env']);
import { parseArgs } from './args.mjs';
const { id, flag } = parseArgs(process.argv); const go = flag('go'); const all = flag('all');
if (!id && !all) { console.log('usage: npm run perp:rebook -- <mint|symbol|pool> [--go] | --all [--go]'); process.exit(1); }
const D = await import('../solana/dbc.mjs'); const P = await import('../solana/perp.mjs'); const J = await import('../solana/perp-jupiter.mjs');
const { pickLaunch } = await import('./pick-launch.mjs'); const launches = D.listLaunches();
const list = all ? launches.filter(l => l.mode === 'perp' && !l.retired) : [pickLaunch(id, launches)];
if (!list.length) { console.log('no Conviction coin'); process.exit(0); }
console.log(`Conviction: EMBER_PERP_ENABLED ${process.env.EMBER_PERP_ENABLED === '1' ? '1' : 'NOT 1 (the module is off)'} · EMBER_PERP_LIVE ${P.PERP.live ? '1' : 'NOT 1 (paper: nothing is sent to the venue)'} · venue ${P.PERP.venue} · open floor $${P.PERP.openUsd} · reopen floor $${P.PERP.reopenUsd} · ${go ? 'WRITING' : 'dry run (add --go)'}`);
let bad = 0, changed = 0;
for (const l of list) {
  const c = P.coinState(l.pool); if (!c) { console.log(`\n${l.symbol}: not a Conviction coin or no record yet (mode ${l.mode})`); continue; }
  let walletUsd = 0, chainOpen = false, addr = '';
  try { const kp = await J.coinKeypair(l.pool); addr = kp.publicKey.toBase58(); walletUsd = await J.coinWalletUsdc(l.pool); const live = await J.livePositionOf(kp.publicKey, c.market, c.side).catch(() => null); chainOpen = Boolean(live && live.sizeUsd > 0); }
  catch (e) { console.log(`\n${l.symbol}: cannot read the coin wallet · ${String(e?.message || e).slice(0, 120)}`); bad++; continue; }
  const strikes = (c.liquidations || []).filter(t => Date.now() / 1000 - t < 30 * 86400).length;
  console.log(`\n🎯 ${l.symbol} · ${c.side} ${c.market} ${c.lev}x · ${l.paused ? 'PAUSED' : 'not paused'} · records: position ${c.position ? `OPEN ($${Number(c.position.collateral || 0).toFixed(2)} collateral)` : 'none'} · reserve $${Number(c.reserve || 0).toFixed(2)} · ${strikes} strike(s) in 30 days${c.lastError ? ` · last error: ${String(c.lastError).slice(0, 70)}` : ''}`);
  console.log(`   chain: position ${chainOpen ? 'OPEN' : 'none'} · coin wallet ${addr.slice(0, 6)}… holds $${walletUsd.toFixed(2)} USDC`);
  const r = P.rebookManualCloseOnFile(l.pool, { walletUsd, chainOpen, go });
  if (!r.ok) { console.log(`   nothing to do: ${r.why}`); continue; }
  if (!r.changes.length) { console.log(`   books already match the chain · ${r.next}`); continue; }
  for (const x of r.changes) console.log(`   ${go ? '✅' : '→'} ${x}`); console.log(`   ${r.next}${l.paused ? ' (once you resume it: npm run coin:meta -- ' + l.symbol + ' --resume)' : ''}`); changed++;
}
console.log(`\n${list.length} coin(s), ${changed} ${go ? 'rebooked' : 'would change'}${bad ? `, ${bad} unreadable` : ''}.${!go && changed ? ' Add --go to write.' : ''}${go && changed ? ' The keeper opens on its next visit; npm run perp:step -- <coin> runs one now.' : ''}`);
process.exit(bad ? 2 : 0);
