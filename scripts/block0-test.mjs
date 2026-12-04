// npm run test:block0
//
// The Block 0 tests are of two kinds. The logic tests (tests/block0.test.mjs, tests/block0-doctor.test.mjs) run anywhere. The others
// (tests/block0-svm.test.mjs, and tests/block0-door.test.mjs, which runs prepareLaunch and submitLaunch whole) start a Solana simulator
// in the test process, LiteSVM with Meteora's own Dynamic Bonding Curve program, and let the program charge the fee: they need
// `npm run block0:fixture` (Linux or macOS) and about 500 MB of memory, and skip themselves, saying why, when the fixture is not there. On a machine too small for a simulator they are not started at all, and that is said too.
//
//   npm run test:block0                                    everything this machine can run
//   npm run test:block0 -- --test-name-pattern=bundle      node's own test flags pass through
//   EMBER_PRO_TEST_FORCE=1 npm run test:block0             the simulator tests too, whatever the machine says about its memory
import { spawn } from 'node:child_process'; import { fileURLToPath } from 'node:url';
import { room, tooSmall } from './pro-room.mjs';

const ROOT = fileURLToPath(new URL('../', import.meta.url)); const NEED_MB = 700;
const LOGIC = ['tests/block0.test.mjs', 'tests/block0-doctor.test.mjs']; const SIMULATOR = ['tests/block0-svm.test.mjs', 'tests/block0-door.test.mjs'];
const run = (files, extra) => new Promise(resolve => { const child = spawn(process.execPath, ['--test', '--test-concurrency=1', '--test-timeout=600000', ...extra, ...files], { cwd: ROOT, stdio: 'inherit' }); child.on('error', () => resolve(1)); child.on('close', code => resolve(code ?? 1)); });
const extra = process.argv.slice(2); const why = tooSmall(room(), { need: NEED_MB });
if (why) { const code = await run(LOGIC, extra); const rule = '-'.repeat(96);
  console.log(['', rule, 'Block 0: the simulator tests were NOT RUN on this machine.', `They run Meteora's program in a Solana simulator inside the test process and need about ${NEED_MB} MB of memory; ${why}.`, 'They are a development check: run `npm run block0:fixture` and `npm run test:block0` on your own computer or in CI.', 'The logic tests above ran. To try the others here all the same: EMBER_PRO_TEST_FORCE=1 npm run test:block0', rule, ''].join('\n')); process.exitCode = code; }
else process.exitCode = await run([...LOGIC, ...SIMULATOR], extra);
