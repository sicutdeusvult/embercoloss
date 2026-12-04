// Is there room on this machine for the DLMM Pro tests that run Meteora's program?
//
// Those tests start a Solana simulator (LiteSVM) inside the test process, and a simulator is not given back before its process ends: the
// largest file peaks at about 1.1 GB, one file at a time. A 512 MB server cannot give that, and a shell inside a live instance shares that
// instance's memory with the service that runs there. Run from such a shell the four files died at start, all at once, with `terminate
// called after throwing an instance of 'std::bad_alloc'`, and nothing told the reader that the machine was the matter and not the modules.
// So `npm run test:pro` (scripts/pro-test.mjs) looks here first, and `npm run pro:fixture` says so before anybody tries.
import os from 'node:os';

/** What the simulator tests need, in MB: the largest file's peak, the runner beside it, and some air. */
export const NEED_MB = 1400;
const MB = 1048576; const safe = f => { try { const n = Number(f()); return Number.isFinite(n) ? n : 0; } catch { return 0; } };

/** What this machine can give: the memory limit that applies (a container's when there is one, else the machine's) and, where the system
 *  says so in a way to act on, what is free under it. `freeMb` is null elsewhere: macOS counts memory it would hand over at once as used,
 *  and a Mac must not be turned away for that. A limit reported as zero, or as more than the machine has, is no limit. Pure with arguments. */
export function room({ platform = process.platform, total = os.totalmem(), free = os.freemem(), limit = safe(() => process.constrainedMemory()), avail = safe(() => process.availableMemory()) } = {}) {
  const cap = limit > 0 && limit < total ? limit : total; const under = [free, avail].filter(n => Number.isFinite(n) && n > 0);
  return { limitMb: Math.floor(cap / MB), freeMb: platform === 'linux' && under.length ? Math.floor(Math.min(cap, ...under) / MB) : null };
}

/** '' when the simulator tests can run here, else what the machine has, in words. EMBER_PRO_TEST_FORCE=1 runs them whatever it says. Pure. */
export function tooSmall({ limitMb, freeMb }, { need = NEED_MB, force = process.env.EMBER_PRO_TEST_FORCE === '1' } = {}) {
  if (force) return '';
  if (limitMb < need) return `this machine has ${limitMb} MB of memory in all`;
  if (freeMb != null && freeMb < need) return `this machine has ${freeMb} MB free of ${limitMb} MB`;
  return '';
}

const RULE = '-'.repeat(96); const frame = lines => ['', RULE, ...lines, RULE, ''].join('\n');
const WHERE = ['They are a development check: run `npm run pro:fixture` and `npm run test:pro` on your own computer or in CI.', 'Not in a shell on the server: the shell of a live instance shares its memory with the service that runs there.'];

/** Said instead of running them, when the machine is too small (`why` is tooSmall's answer). */
export function notRunNotice(why, { lead = 'DLMM Pro: the simulator tests were NOT RUN on this machine.', tail = 'The logic tests above ran. To try the others here all the same: EMBER_PRO_TEST_FORCE=1 npm run test:pro' } = {}) {
  return frame([lead, `They run Meteora's program in a Solana simulator inside the test process and need about 1.5 GB of memory; ${why}.`, ...WHERE, ...(tail ? [tail] : [])]);
}

/** Said after a run in which a test file's process ended before the file was through (`files`), with what the machine reports (`r`) and
 *  whether the output named memory (`saidMemory`). On x86_64 with memory to spare the other known cause is named. */
export function diedNotice(files, r, { saidMemory = false, arch = process.arch } = {}) {
  const has = r.freeMb != null ? `${r.freeMb} MB free of ${r.limitMb} MB` : `${r.limitMb} MB in all`; const roomy = r.limitMb >= NEED_MB && (r.freeMb == null || r.freeMb >= NEED_MB);
  return frame([`A test file stopped before it was through: ${files.join(', ')}`, 'That is the test process being ended by the system, not an assertion failing.',
    `The usual cause is memory${saidMemory ? ' (the lines above say so)' : ''}: these files run Meteora's program in a Solana simulator inside the test process and`, `need about 1.5 GB. This machine reports ${has}.`, ...WHERE,
    ...(roomy && !saidMemory && arch === 'x64' ? ['With memory to spare on an x86_64 machine, the other known cause is the simulator itself: its JIT upsets Node there (Meteora runs its', 'own tests on ARM for that reason; tests/helpers/pro-svm.mjs works around the one effect met here). An Apple Silicon Mac or an ARM', 'runner (GitHub: ubuntu-24.04-arm) interprets the program instead.'] : [])]);
}
