// npm run test:pro
//
// The DLMM Pro tests are of two kinds. The logic tests (tests/pro-core.test.mjs) are arithmetic and run anywhere. The others start a Solana
// simulator in the test process, LiteSVM with Meteora's own program, and execute every transaction the modules build: a development check
// for your own computer or CI, about 1.5 GB of memory with the files run one after another.
//
// This runner looks at the machine first (scripts/pro-room.mjs says why), runs the files one at a time, so that the largest file's peak is
// the peak of the run and not the sum of four, and when a file's process is ended by the system it says that in words.
//
//   npm run test:pro                               everything this machine can run
//   npm run test:pro -- --test-name-pattern=Wall   node's own test flags pass through
//   EMBER_PRO_TEST_FORCE=1 npm run test:pro        the simulator tests too, whatever the machine says about its memory
import { spawn } from 'node:child_process'; import { fileURLToPath } from 'node:url';
import { room, tooSmall, notRunNotice, diedNotice } from './pro-room.mjs';

const ROOT = fileURLToPath(new URL('../', import.meta.url));
const LOGIC = ['tests/pro-core.test.mjs']; const SIMULATOR = ['tests/pro.test.mjs', 'tests/pro-route.test.mjs', 'tests/pro-lp.test.mjs', 'tests/pro-fuzz.test.mjs'];
const MEMORY = /std::bad_alloc|memory allocation of \d+ bytes failed|out of memory|Allocation failed|Cannot allocate/i;

/** Run node's test runner on `files`, one file at a time, its report shown as it comes and kept to be read afterwards. A test (or a file's
 *  process) that has not ended after a quarter of an hour is ended: a process starved of memory can hang instead of dying, and an
 *  unattended run must not wait on it for hours. A later --test-timeout on the command line wins. */
function run(files, extra) {
  return new Promise(resolve => {
    const colour = process.stdout.isTTY && !('NO_COLOR' in process.env) ? { FORCE_COLOR: process.env.FORCE_COLOR || '1' } : {};
    const child = spawn(process.execPath, ['--test', '--test-concurrency=1', '--test-timeout=900000', '--test-reporter=spec', ...extra, ...files], { cwd: ROOT, stdio: ['inherit', 'pipe', 'inherit'], env: { ...process.env, ...colour } });
    let seen = ''; child.stdout.on('data', d => { process.stdout.write(d); seen = (seen + d.toString('utf8')).slice(-400_000); });
    child.on('error', e => resolve({ code: 1, seen: String(e?.message || e) })); child.on('close', code => resolve({ code: code ?? 1, seen: seen.replace(/\x1b\[[0-9;]*m/g, '') }));
  });
}

const extra = process.argv.slice(2); const why = tooSmall(room());
if (why) { /* too small for a simulator: the logic tests, and the reason in words */
  const r = await run(LOGIC, extra); console.log(notRunNotice(why)); process.exitCode = r.code;
} else {
  const r = await run([...LOGIC, ...SIMULATOR], extra);
  /* a file that is itself reported as failed did not get through: its process was ended, or it could not be loaded */
  const died = [...new Set([...r.seen.matchAll(/^✖ (tests\/[\w./-]+\.test\.mjs) \(/gm)].map(m => m[1]))];
  if (r.code && died.length) console.log(diedNotice(died, room(), { saidMemory: MEMORY.test(r.seen) }));
  process.exitCode = r.code;
}
