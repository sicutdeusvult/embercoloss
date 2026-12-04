/** Run both original desk fixture upstreams behind the actual Ember API and built UI. */
import { existsSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { demoEnvironment, replaceEnvironment, cleanEnvironment } from './demo-env.mjs';
const root = fileURLToPath(new URL('../', import.meta.url));
const arg = process.argv.indexOf('--port');
const port = arg >= 0 ? process.argv[arg + 1] : process.env.EMBER_API_PORT || '4173';
const baseEnv = demoEnvironment(root, port); // validates port before any server starts
if (!existsSync(join(root, 'dist', 'index.html'))) { console.error('Build the real application first: npm ci && npm run build'); process.exit(1); }
process.chdir(root);
replaceEnvironment(cleanEnvironment());
const upstreams = [];
let child, closing = false;
async function stop(code = 0) {
  if (closing) return;
  closing = true;
  process.exitCode = code;
  if (child && child.exitCode === null && child.signalCode === null) {
    const exited = new Promise(resolve => child.once('exit', resolve));
    child.kill('SIGTERM');
    const timer = setTimeout(() => child.kill('SIGKILL'), 5000); timer.unref();
    await exited; clearTimeout(timer);
  }
  await Promise.allSettled(upstreams.map(up => up.close()));
}
process.on('SIGINT', () => void stop());
process.on('SIGTERM', () => void stop());
try {
  const parity = await (await import('../tests/helpers/parity-upstream.mjs')).startUpstream(); upstreams.push(parity);
  const basis = await (await import('../tests/helpers/basis-upstream.mjs')).startUpstream(); upstreams.push(basis);
  if (closing) { await Promise.allSettled(upstreams.map(up => up.close())); }
  else {
    // These are synthetic fixture settings supplied by our loopback test servers, not credentials from the user.
    const env = { ...baseEnv, ...parity.env, ...basis.env, EMBER_WINDOW: '1', EMBER_BASIS_JUPITER: '1' };
    child = spawn(process.execPath, ['server.mjs'], { cwd: root, env, stdio: 'inherit', windowsHide: true });
    child.once('error', e => { console.error(e.message); void stop(1); });
    child.once('exit', (code, signal) => { if (!closing) void stop(code ?? (signal ? 1 : 0)); });
    console.log(`\nEmber hackathon fixtures (not market data): http://127.0.0.1:${port}/markets`);
    console.log(`Parity: http://127.0.0.1:${port}/parity | Basis: http://127.0.0.1:${port}/basis`);
    console.log('No real credentials, no blockchain writes; Ctrl+C stops the process.');
  }
} catch (e) { console.error('Could not start fixture demo:', e.message); await stop(1); }
