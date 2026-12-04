// Run the Conviction step for ONE coin right now and print exactly what it decided and why.
//   npm run perp:step -- <mint|symbol|pool>
import { loadProjectEnv } from './load-env.mjs';
loadProjectEnv(['.env.deploy', '.env']);
const id = process.argv[2]; if (!id) { console.log('usage: npm run perp:step -- <mint|symbol|pool>'); process.exit(1); }
const D = await import('../solana/dbc.mjs'); const P = await import('../solana/perp.mjs');
const { pickLaunch } = await import('./pick-launch.mjs'); const l = pickLaunch(id, D.listLaunches());
if (l.mode !== 'perp') { console.log(`${l.symbol} is not a Conviction coin (mode ${l.mode})`); process.exit(1); }
const lv = P.liveVenueStatus(); console.log(`live adapter: ${lv.loaded ? 'loaded' : 'NOT LOADED - ' + lv.error}`);
const before = P.publicCoin(l.pool); console.log(`${l.symbol} · ${before?.side} ${before?.market} ${before?.lev}× · venue ${before?.venue}${before?.paper ? ' (paper)' : ''} · reserve $${Number(before?.reserve || 0).toFixed(2)} · position ${before?.position ? 'open' : 'none'}${before?.lastError ? `\n  last error: ${before.lastError}` : ''}`);
await P.refreshMarkets().catch(() => {});
const r = await P.step(l, 0, { log: console.log });
console.log('\nresult:', JSON.stringify(r, (k, v) => (typeof v === 'bigint' ? v.toString() : v), 2).slice(0, 2000));
const after = P.publicCoin(l.pool); console.log(`\nnow: reserve $${Number(after?.reserve || 0).toFixed(2)} · position ${after?.position ? `${after.side} ${after.market} collateral $${Number(after.position.collateral).toFixed(2)} entry ${after.position.entry}` : 'none'}${after?.lastError ? `\n  last error: ${after.lastError}` : ''}`);
