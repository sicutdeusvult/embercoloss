// 🤖 ui.289 · The PayBox plugin, end to end: a demo Ember server on a free port, the bundled plugin (paybox-plugin/dist/plugin.mjs) driven
// over stdio by paybox-plugin/scripts/smoke.mjs exactly as an MCP host drives it, every tool called, every proposal checked. Skips with a
// note when the bundle has not been built (`npm --prefix paybox-plugin run build`), fails on anything else.
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { existsSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
const root = fileURLToPath(new URL('../', import.meta.url));
if (!existsSync(join(root, 'paybox-plugin', 'dist', 'plugin.mjs'))) { console.log('agent smoke: paybox-plugin/dist/plugin.mjs is not built (npm --prefix paybox-plugin run build); skipped'); process.exit(0); }
const port = await new Promise(r => { const s = createServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => r(p)); }); });
const base = `http://127.0.0.1:${port}`; const data = mkdtempSync(join(tmpdir(), 'ember-agent-smoke-'));
const env = { ...process.env, EMBER_NO_ENV_FILE: '1', SOLANA_DEMO: '1', SOLANA_DEMO_FALLBACK: '0', SOLANA_READ_ONLY: '1', SOLANA_KEEPER_ENABLED: '0', SOLANA_PLATFORM_KEYPAIR: '', SOLANA_PLATFORM_PUBKEY: '', SOLANA_RPC_URL: '', SOLANA_RPC_URLS: '', SOLANA_RPC_WS_URL: '', DATA_DIR: data, IMAGE_DIR: join(data, 'images'), SOLANA_LAUNCHES_FILE: join(data, 'launches.json'), AGENT_TICKETS_FILE: join(data, 'agent-launches.json'), PINATA_JWT: '', PUBLIC_BASE_URL: '', HOST: '127.0.0.1', PORT: String(port), DIST_DIR: join(data, 'no-dist') };
const logs = []; const child = spawn(process.execPath, ['server.mjs'], { cwd: root, env, stdio: ['ignore', 'pipe', 'pipe'] }); child.stdout.on('data', d => logs.push(String(d))); child.stderr.on('data', d => logs.push(String(d)));
const stop = () => new Promise(r => { child.once('exit', r); child.kill('SIGTERM'); setTimeout(() => { try { child.kill('SIGKILL'); } catch {} }, 8000).unref(); });
let up = false; for (let i = 0; i < 150 && !up; i++) { try { const r = await fetch(`${base}/healthz`, { signal: AbortSignal.timeout(1000) }); up = r.ok; } catch {} if (!up) await new Promise(r => setTimeout(r, 100)); }
if (!up) { await stop(); console.error(`agent smoke: the demo server did not start\n${logs.join('').slice(-1500)}`); process.exit(1); }
const smoke = spawn(process.execPath, ['scripts/smoke.mjs'], { cwd: join(root, 'paybox-plugin'), env: { ...process.env, EMBER_API: base }, stdio: 'inherit' });
const code = await new Promise(r => smoke.once('exit', r)); await stop();
if (code !== 0) { console.error(`agent smoke: the plugin smoke failed (${code})\n${logs.join('').slice(-1500)}`); process.exit(1); }
console.log(`agent smoke: the PayBox plugin passed against a demo Ember on ${base}`);
