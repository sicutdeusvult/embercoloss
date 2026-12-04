// 0️⃣ The Block 0 tests run Ember's config against Meteora's own build of the Dynamic Bonding Curve program, in LiteSVM
// (tests/block0-svm.test.mjs). Neither lives in this repository: the binaries are Meteora's and Metaplex's (not MIT), and LiteSVM is a
// native add-on for Linux and macOS. This fetches them into .cache/block0-svm, where tests/helpers/block0-svm.mjs looks for them:
//
//   npm run block0:fixture
//
// It fetches github.com/MeteoraAg/meteora-invent (Meteora's launch toolkit) at the commit the tests were written against, copies the two
// programs its own tests load on a local validator (dynamic_bonding_curve.so at the program's mainnet address, metaplex.so for the coin's
// metadata), checks their SHA-256, and installs litesvm there. Tests that need them skip themselves when they are missing.
import { execFileSync } from 'node:child_process'; import { createHash } from 'node:crypto'; import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import { fileURLToPath } from 'node:url';
import { room, tooSmall, notRunNotice } from './pro-room.mjs';
const ROOT = fileURLToPath(new URL('../', import.meta.url)); const DIR = path.resolve(process.env.EMBER_BLOCK0_SVM_DIR || path.join(ROOT, '.cache', 'block0-svm')); const FIX = path.join(DIR, 'fixtures');
const REPO = 'https://github.com/MeteoraAg/meteora-invent.git'; const COMMIT = 'bdc994c3f9e91253a419fd27e6d9f95d77aaba7c'; const FROM = 'studio/src/tests/artifacts'; const LITESVM = '0.8.0';
const WANT = { 'dynamic_bonding_curve.so': '85f43457764052cb243060c3c6eed131861cf89419b121a2ea5a6f6009b52c7e', 'metaplex.so': '5317d2209950836825b274f337dce6b9e027a5e8d122b3f89b64aa621caeacef' };
const sha = f => createHash('sha256').update(fs.readFileSync(f)).digest('hex'); const have = () => Object.entries(WANT).every(([f, h]) => fs.existsSync(path.join(FIX, f)) && sha(path.join(FIX, f)) === h);
if (process.platform === 'win32') { console.error('LiteSVM has no Windows build: run the Block 0 program tests on Linux, macOS or WSL. Everything else in `npm run test:block0` and `npm run check` runs here.'); process.exit(1); }
fs.mkdirSync(FIX, { recursive: true });
if (have()) console.log(`fixtures already in ${FIX}`);
else {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'meteora-invent-')); /* a fresh, empty directory: nothing is run from it, two files are copied out of it */
  try { execFileSync('git', ['init', '-q', tmp]); execFileSync('git', ['-C', tmp, 'fetch', '-q', '--depth', '1', REPO, COMMIT], { stdio: 'inherit' }); execFileSync('git', ['-C', tmp, 'checkout', '-q', 'FETCH_HEAD', '--', ...Object.keys(WANT).map(f => `${FROM}/${f}`)]);
    for (const [f, h] of Object.entries(WANT)) { const from = path.join(tmp, ...FROM.split('/'), f); const got = sha(from); if (got !== h) throw new Error(`${f} is not the binary the tests were written against (sha256 ${got}, expected ${h})`); fs.copyFileSync(from, path.join(FIX, f)); }
    console.log(`fixtures copied to ${FIX} (meteora-invent ${COMMIT.slice(0, 8)})`); }
  finally { fs.rmSync(tmp, { recursive: true, force: true }); }
}
if (!fs.existsSync(path.join(DIR, 'package.json'))) fs.writeFileSync(path.join(DIR, 'package.json'), JSON.stringify({ name: 'ember-block0-svm', private: true, description: 'LiteSVM for the Block 0 tests (npm run block0:fixture)' }, null, 2));
if (fs.existsSync(path.join(DIR, 'node_modules', 'litesvm'))) console.log('litesvm already installed');
else { execFileSync('npm', ['install', '--prefix', DIR, '--no-audit', '--no-fund', '--save-exact', `litesvm@${LITESVM}`], { stdio: 'inherit' }); console.log(`litesvm ${LITESVM} installed in ${DIR}`); }
{ const why = tooSmall(room()); /* a small server, or a shell inside a live instance: say so here, before the tests are tried */
  console.log(why ? notRunNotice(why, { lead: 'The fixture is in place, but the simulator tests will not run on this machine.', tail: '' }) : 'ready: npm run test:block0'); }
