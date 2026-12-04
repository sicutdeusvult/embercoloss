/** Start the read-only API and Vite together on Windows, macOS, and Linux. */
import { spawn } from 'node:child_process';
import { cleanEnvironment } from './demo-env.mjs';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';

const root = fileURLToPath(new URL('../', import.meta.url));
const vite = fileURLToPath(new URL('../node_modules/vite/bin/vite.js', import.meta.url));
if (!existsSync(vite)) {
  console.error('Vite is not installed. Run npm ci first.');
  process.exit(1);
}
const port = process.env.EMBER_API_PORT || process.env.PORT || '4173';
if (!/^\d+$/.test(port) || Number(port) < 1024 || Number(port) > 65535) {
  console.error('EMBER_API_PORT must be a port number between 1024 and 65535.');
  process.exit(1);
}
const env = { ...cleanEnvironment(), EMBER_API_PORT: port, PORT: port };
const children = [];
let stopping = false;
function stop(code = 0) {
  if (stopping) return;
  stopping = true;
  process.exitCode = code;
  for (const child of children) if (child.exitCode === null) child.kill('SIGTERM');
  // The API finishes shutdown cleanly; do not leave a background process behind.
  const timer = setTimeout(() => {
    for (const child of children) if (child.exitCode === null) child.kill('SIGKILL');
  }, 5000);
  timer.unref();
}
function launch(args) {
  const child = spawn(process.execPath, args, { cwd: root, env, stdio: 'inherit', windowsHide: true });
  children.push(child);
  child.on('error', error => { console.error(error.message); stop(1); });
  child.on('exit', (code, signal) => { if (!stopping) stop(code ?? (signal ? 1 : 0)); });
  return child;
}
process.on('SIGINT', () => stop(0));
process.on('SIGTERM', () => stop(0));
const api = launch(['scripts/local-server.mjs']);
let ready = false;
for (let attempt = 0; attempt < 60 && !stopping; attempt++) {
  if (api.exitCode !== null) break;
  try {
    const response = await fetch(`http://127.0.0.1:${port}/healthz`, { signal: AbortSignal.timeout(500) });
    const state = await response.json();
    if (response.ok && state.demo === true && state.keeper === false) { ready = true; break; }
  } catch { /* The API may still be starting. */ }
  await delay(250);
}
if (!ready && !stopping) { console.error('The local demo API did not start. Check the error above and whether the port is in use.'); stop(1); }
if (ready && !stopping) launch([vite, '--host', '127.0.0.1', ...process.argv.slice(2)]);
