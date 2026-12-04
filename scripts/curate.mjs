// Give a coin the "Curated by Ember Curve" hallmark (or take it away), live, no redeploy. The mark shows on its card, its page and
// the /curated list. Same rules as the admin dashboard (a hidden coin cannot carry the mark). Use it for the platform token $EMBER
// and any coin you vouch for:
//   npm run curate -- <mint|symbol|pool>                       mark it curated
//   npm run curate -- <mint|symbol|pool> --note "why it earned it"
//   npm run curate -- <mint|symbol|pool> --off                 remove the mark
import { loadProjectEnv } from './load-env.mjs';
loadProjectEnv(['.env.deploy', '.env']);
const D = await import('../solana/dbc.mjs'); const { applyCuration } = await import('../solana/curated.mjs');
const args = process.argv.slice(2);
const flag = n => { const i = args.indexOf(n); return i >= 0 ? (args[i + 1] && !args[i + 1].startsWith('--') ? args[i + 1] : true) : undefined; };
const off = args.includes('--off'); const note = typeof flag('--note') === 'string' ? flag('--note') : '';
const id = args.find(a => !a.startsWith('--'));
if (!id) { console.log('usage: npm run curate -- <mint|symbol|pool> [--note "why"] [--off]'); process.exit(1); }
const { pickLaunch } = await import('./pick-launch.mjs'); const all = D.listLaunches(); const l = pickLaunch(id, all);
if (l.hidden && !off) { console.log(`${l.symbol}: this coin is hidden; a hidden coin cannot be curated. Unhide it first.`); process.exit(1); }
const wallet = (() => { try { return D.platformPubkey().toBase58(); } catch { return 'operator'; } })();
const changed = applyCuration(l, off ? { curated: false } : { curated: true, ...(note ? { curatedNote: note } : {}) }, { wallet });
if (!changed.length) { console.log(`${l.symbol}: no change (already ${l.curated ? 'curated' : 'not curated'}).`); process.exit(0); }
D.saveLaunches(all); try { D.invalidateMarkets(); } catch {}
console.log(`${l.symbol}: ${off ? 'curation removed' : 'curated ✦'}${note ? ` · note: ${note}` : ''} · live within a minute (markets cache busted, no restart).`);
