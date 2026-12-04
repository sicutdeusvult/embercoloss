// 👀 fomode: the FOMO leaderboard directory as the server sees it. Fetches fomo.family (or serves the cache / fixture), prints the traders.
//   npm run fomo:members                       top 40 by PnL
//   npm run fomo:members -- --q unipcs         search a handle, a name or a clan
//   npm run fomo:members -- --handle unipcs    resolve one handle to the wallet a launch would pin
//   npm run fomo:members -- --force            refetch even if the cache is fresh
import { loadProjectEnv } from './load-env.mjs';
loadProjectEnv(['.env.deploy', '.env']);
import { parseArgs } from './args.mjs';
const { opt, flag } = parseArgs(process.argv, ['q', 'handle', 'limit']); const F = await import('../solana/fomo.mjs'); const P = await import('../solana/policy.mjs');
if (opt('handle')) { const m = await F.resolveFomoHandle(String(opt('handle')), { forLaunch: true, deps: { force: flag('force') } }); if (!m) { console.log(`@${opt('handle')}: not on the FOMO leaderboard`); process.exit(1); } console.log(JSON.stringify({ ...m, onCurve: P.isWallet(m.wallet), record: F.fomoRecord(m) }, null, 2)); process.exit(0); }
const r = await F.searchFomoMembers(String(opt('q') || ''), { limit: Number(opt('limit') || 40), deps: { force: flag('force') } });
console.log(`${r.total} traders · source ${r.source}${r.stale ? ' (STALE: fomo.family could not be refreshed)' : ''} · fetched ${new Date(r.fetchedAt).toISOString()} · ${F.FOMO_URL}\n`);
console.log(`${'#'.padStart(3)} ${'handle'.padEnd(17)} ${'name'.padEnd(22)} ${'clan'.padEnd(22)} ${'followers'.padStart(10)} ${'pnl'.padStart(12)} wallet`);
r.members.forEach((m, i) => console.log(`${String(i + 1).padStart(3)} ${('@' + m.handleDisplay).padEnd(17)} ${m.name.slice(0, 22).padEnd(22)} ${`${m.clan} #${m.clanRank}`.slice(0, 22).padEnd(22)} ${m.followers.toLocaleString().padStart(10)} ${('$' + Math.round(m.pnl).toLocaleString()).padStart(12)} ${m.wallet}${P.isWallet(m.wallet) ? '' : ' (pda)'}`));
