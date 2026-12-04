// Runs i18n_check.py with whichever Python 3 this machine has: python3 on Linux/macOS, python or "py -3" on Windows.
// Extra flags pass through: npm run i18n -- --unused
import { spawnSync } from 'node:child_process'; import { fileURLToPath } from 'node:url';
const script = fileURLToPath(new URL('../i18n_check.py', import.meta.url));
for (const [cmd, ...pre] of [['python3'], ['python'], ['py', '-3']]) {
  const r = spawnSync(cmd, [...pre, script, ...process.argv.slice(2)], { stdio: 'inherit' });
  if (r.error?.code === 'ENOENT' || r.status === 9009) continue; /* 9009 = the Windows Store placeholder that stands in for a Python that is not installed */
  process.exit(r.status ?? 1);
}
console.error('Python 3 was not found (tried python3, python, py -3). Install it from python.org, then run: npm run i18n'); process.exit(1);
