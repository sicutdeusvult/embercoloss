// The DLMM Pro tests run every transaction against Meteora's own program binary, in LiteSVM. Neither lives in this repository: the binary is
// Meteora's (their SDK is MIT, the on-chain program is not), and LiteSVM is a native add-on for Linux and macOS. This fetches both into
// .cache/pro-svm, where tests/helpers/pro-svm.mjs looks for them:
//
//   npm run pro:fixture
//
// It clones github.com/MeteoraAg/dlmm-pro-sdk at the commit the tests were written against, copies the two fixtures the SDK's own tests use
// (dlmm_pro.so, access_registry.so), checks their SHA-256, and installs litesvm there. Tests that need them skip themselves when they are missing.
import { execFileSync } from 'node:child_process'; import { createHash } from 'node:crypto'; import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import { fileURLToPath } from 'node:url';
import { room, tooSmall, notRunNotice } from './pro-room.mjs';
const ROOT = fileURLToPath(new URL('../', import.meta.url)); const DIR = path.resolve(process.env.EMBER_PRO_SVM_DIR || path.join(ROOT, '.cache', 'pro-svm')); const FIX = path.join(DIR, 'fixtures');
const REPO = 'https://github.com/MeteoraAg/dlmm-pro-sdk.git'; const COMMIT = 'c85376fc100fb1eb48f5977bb5fcb677f8566b9b'; const LITESVM = '0.8.0';
const WANT = { 'dlmm_pro.so': '06f305efcdcd7f025a1706d2d0db8bbc7710de5a45698470507b1027c797a50d', 'access_registry.so': 'c7f4369a31dc5dc26b8ae2d6b956cc32578ccb2db9376841f460c5a147c276fc' };
const sha = f => createHash('sha256').update(fs.readFileSync(f)).digest('hex'); const have = () => Object.entries(WANT).every(([f, h]) => fs.existsSync(path.join(FIX, f)) && sha(path.join(FIX, f)) === h);
if (process.platform === 'win32') { console.error('LiteSVM has no Windows build: run the DLMM Pro tests on Linux, macOS or WSL. Everything else in `npm run check` runs here.'); process.exit(1); }
fs.mkdirSync(FIX, { recursive: true });
if (have()) console.log(`fixtures already in ${FIX}`);
else {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'dlmm-pro-sdk-')); /* a fresh, empty directory: nothing is run from it, two files are copied out of it */
  try { execFileSync('git', ['init', '-q', tmp]); execFileSync('git', ['-C', tmp, 'fetch', '-q', '--depth', '1', REPO, COMMIT], { stdio: 'inherit' }); execFileSync('git', ['-C', tmp, 'checkout', '-q', 'FETCH_HEAD', '--', 'tests/fixtures/dlmm_pro.so', 'tests/fixtures/access_registry.so']);
    for (const [f, h] of Object.entries(WANT)) { const from = path.join(tmp, 'tests', 'fixtures', f); const got = sha(from); if (got !== h) throw new Error(`${f} is not the binary the tests were written against (sha256 ${got}, expected ${h})`); fs.copyFileSync(from, path.join(FIX, f)); }
    console.log(`fixtures copied to ${FIX} (dlmm-pro-sdk ${COMMIT.slice(0, 8)})`); }
  finally { fs.rmSync(tmp, { recursive: true, force: true }); }
}
if (!fs.existsSync(path.join(DIR, 'package.json'))) fs.writeFileSync(path.join(DIR, 'package.json'), JSON.stringify({ name: 'ember-pro-svm', private: true, description: 'LiteSVM for the DLMM Pro tests (npm run pro:fixture)' }, null, 2));
if (fs.existsSync(path.join(DIR, 'node_modules', 'litesvm'))) console.log('litesvm already installed');
else { execFileSync(process.platform === 'win32' ? 'npm.cmd' : 'npm', ['install', '--prefix', DIR, '--no-audit', '--no-fund', '--save-exact', `litesvm@${LITESVM}`], { stdio: 'inherit' }); console.log(`litesvm ${LITESVM} installed in ${DIR}`); }
{ const why = tooSmall(room()); /* a small server, or a shell inside a live instance: say so here, before the tests are tried */
  console.log(why ? notRunNotice(why, { lead: 'The fixture is in place, but the simulator tests will not run on this machine.', tail: '' }) : 'ready: npm run test:pro'); }
