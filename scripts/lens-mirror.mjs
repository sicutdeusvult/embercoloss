// 🔎🔔 Mirrors the code of Lens and Watch into the Seeker app's repository, so the app's own repo holds the backend its two features
// call (the Long Tail Seeker track asks that Coingecko be called "through a small proxy or backend you control", and judges read the
// repository they are handed). The files are copied byte for byte, never edited there: change them here, then run this again.
//   node scripts/lens-mirror.mjs <the app's folder>            copy into <folder>/backend
//   node scripts/lens-mirror.mjs <the app's folder> --check    exit 1 when the copy there is not what is here
// It writes, at the same paths as here: solana/*.mjs (the Coingecko client, Lens, its wallet reading, Watch, their routes, the file helper), tests/*.test.mjs
// (Lens, the wallet reading and Watch; the two tests that need Ember's own modules skip themselves there) and tests/helpers/*.mjs (the hand-written test
// upstream). Beside them: authorities.json (the two addresses that hold Meteora's pools, as the SDKs derive them) and MIRROR.json (a hash
// of each file, and the commit when this repository has a remote somebody else could find it in). The server, the smoke and the
// package file in that folder belong to the app's repo and are not touched.
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url)); const args = process.argv.slice(2); const check = args.includes('--check'); const target = args.find(a => !a.startsWith('--'));
if (!target) { console.error('usage: node scripts/lens-mirror.mjs <the app\'s folder> [--check]'); process.exit(2); }
const out = join(resolve(target), 'backend'); if (!existsSync(resolve(target, 'app.json'))) { console.error(`${resolve(target)} does not look like the app's folder (no app.json in it)`); process.exit(2); }
const FILES = ['solana/coingecko.mjs', 'solana/lens.mjs', 'solana/lens-wallet.mjs', 'solana/watch.mjs', 'solana/lens-http.mjs', 'solana/fsutil.mjs', 'tests/lens.test.mjs', 'tests/lens-wallet.test.mjs', 'tests/watch.test.mjs', 'tests/helpers/lens-fixtures.mjs', 'tests/helpers/megafilter-fixture.mjs', 'tests/helpers/wallet-fixture.mjs', 'tests/helpers/lens-upstream.mjs'];
const sha = b => createHash('sha256').update(b).digest('hex'); const git = (...a) => { try { return execFileSync('git', a, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim(); } catch { return ''; } };
/* a commit is worth naming only where it can be looked up: a clone with no remote (a folder kept by unzipping releases over it) names none. A token in the remote's address is never written down */
const remote = git('remote', 'get-url', 'origin').replace(/\/\/[^/@]*@/, '//'); const commit = remote ? git('rev-parse', 'HEAD') : ''; const dirty = Boolean(commit && git('status', '--porcelain', '--', ...FILES));
const A = await import('../solana/authorities.mjs'); const authorities = `${JSON.stringify({ [A.DBC_POOL_AUTHORITY]: 'Meteora launch curve', [A.DAMM_V2_POOL_AUTHORITY]: 'Meteora pools' }, null, 2)}\n`;
const want = new Map(FILES.map(f => [f, readFileSync(join(root, f))])); want.set('authorities.json', Buffer.from(authorities));
if (check) { const off = [...want].filter(([to, body]) => !existsSync(join(out, to)) || sha(readFileSync(join(out, to))) !== sha(body)).map(([to]) => to); console.log(off.length ? `backend/ is not the code here: ${off.join(', ')}. Run: node scripts/lens-mirror.mjs ${target}` : `backend/ holds the ${want.size} files as they are here.`); process.exit(off.length ? 1 : 0); }
for (const [to, body] of want) { const f = join(out, to); mkdirSync(dirname(f), { recursive: true }); writeFileSync(f, body); }
writeFileSync(join(out, 'MIRROR.json'), `${JSON.stringify({ what: 'The code of Lens and Watch as Ember\'s server holds it, copied byte for byte with its tests. Edit it in the Ember repository, not here: scripts/lens-mirror.mjs there writes this folder and checks it.', ...(commit ? { from: { repository: remote, commit: `${commit}${dirty ? ' (with uncommitted changes)' : ''}` } } : {}), sha256: Object.fromEntries([...want].map(([to, body]) => [to, sha(body)])) }, null, 2)}\n`);
console.log(`Mirrored ${want.size} files into ${out}${commit ? ` (commit ${commit.slice(0, 7)}${dirty ? ', with uncommitted changes' : ''})` : ''}.`);
