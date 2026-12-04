// 0️⃣ The Block 0 doctor (scripts/block0-doctor.mjs) run as the command an operator types, against a node that is not there and a node
// that is not mainnet: it has to say what it could not read, never say OK, never print the RPC address with its key, and answer --json
// as one document. What it does on a chain that runs Meteora's program is in tests/block0-svm.test.mjs (the same command, a real program).
import test from 'node:test'; import assert from 'node:assert/strict'; import http from 'node:http'; import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, readFileSync } from 'node:fs'; import { tmpdir } from 'node:os'; import { join } from 'node:path'; import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url)); const home = mkdtempSync(join(tmpdir(), 'ember-block0-doctor-')); process.on('exit', () => { try { rmSync(home, { recursive: true, force: true }); } catch {} });
/** A child process is given a clean environment (no .env of the operator's, no keys); what Windows needs to open a socket at all is kept. */
const SYSTEM = Object.fromEntries(['SystemRoot', 'SYSTEMROOT', 'windir', 'TEMP', 'TMP', 'USERPROFILE', 'ComSpec'].filter(k => process.env[k]).map(k => [k, process.env[k]]));
const run = (args, env) => new Promise(resolve => { const started = Date.now(); const c = spawn(process.execPath, ['scripts/block0-doctor.mjs', '--sol-usd', '150', ...args], { cwd: root, env: { PATH: process.env.PATH, HOME: process.env.HOME, ...SYSTEM, EMBER_NO_ENV_FILE: '1', SOLANA_BLOCK0_SCAN: '0', SOLANA_LAUNCHES_FILE: join(home, 'launches.json'), ...env }, stdio: ['ignore', 'pipe', 'pipe'] }); let out = '', err = ''; c.stdout.on('data', d => { out += d; }); c.stderr.on('data', d => { err += d; }); c.on('exit', code => resolve({ code, out, err, ms: Date.now() - started })); });
/** A JSON-RPC node that answers from a table of methods; anything else is "method not found". */
const node = answers => new Promise(resolve => { const seen = []; const server = http.createServer((req, res) => { let body = ''; req.on('data', d => { body += d; }); req.on('end', () => { const one = q => { seen.push(q.method); return q.method in answers ? { jsonrpc: '2.0', id: q.id, result: typeof answers[q.method] === 'function' ? answers[q.method](q.params) : answers[q.method] } : { jsonrpc: '2.0', id: q.id, error: { code: -32601, message: `Method not found: ${q.method}` } }; }; const q = JSON.parse(body); res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify(Array.isArray(q) ? q.map(one) : one(q))); }); });
  server.listen(0, '127.0.0.1', () => resolve({ url: `http://127.0.0.1:${server.address().port}`, seen, close: () => new Promise(r => { server.closeAllConnections?.(); server.close(() => r()); }) })); });

test('0️⃣ doctor: a node that is not mainnet and has no Meteora program is a FAIL in words, the checks behind it are skipped, and the key in the RPC address is never printed', async t => {
  const n = await node({ getGenesisHash: 'EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG', getSlot: 77, getAccountInfo: () => ({ context: { slot: 77 }, value: null }) }); t.after(() => n.close());
  const r = await run([], { SOLANA_RPC_URL: `${n.url}/?api-key=SECRET-KEY-123` }); assert.equal(r.code, 1, r.out + r.err);
  assert.match(r.out, /FAIL\s+node\s+Meteora's Dynamic Bonding Curve program \(dbcij3LWUppWqq96dh6gJWwBifmcGfLSB5D4DuSMaqN\) is not an executable account on this node's cluster \(this is not mainnet\)/);
  assert.match(r.out, /PASS\s+rule\s+every launch on this server is a Block 0 launch\. The schedule Ember writes: 90% for one period of one slot on the slot clock/, 'what Ember would write needs no node'); assert.match(r.out, /SKIP\s+config\s+the node could not be read/); assert.match(r.out, /SKIP\s+charge\s+the node could not be read/); assert.match(r.out, /SKIP\s+coins\s+no Block 0 coin has been launched/);
  assert.match(r.out, /NOT READY: 1 passed, 4 skipped, 1 failed/); assert.match(r.out, /simulations only: nothing is signed, nothing is sent/); assert.doesNotMatch(r.out + r.err, /SECRET-KEY-123/, 'the key in the RPC address');
  assert.deepEqual([...new Set(n.seen)].sort(), ['getAccountInfo', 'getGenesisHash', 'getSlot'], 'read-only questions, and nothing after the program was found missing');
  assert.doesNotMatch(r.err, /Assertion failed/, 'the process ends in good order'); assert.ok(r.ms < 7000, `it ends when its work is done, not when the safety net fires (${r.ms} ms)`);
});

test('0️⃣ doctor and scan leave by letting the event loop run dry, never by process.exit() after talking to a node', () => {
  // On Windows with Node 23 and later, a fetch followed closely by process.exit() aborts inside libuv after the output is printed
  // (nodejs/node#56645: "Assertion failed: !(handle->flags & UV_HANDLE_CLOSING), file src\win\async.c", exit code 3221226505, where the script
  // meant 0 or 1). It cannot be reproduced on Linux or macOS, so the rule is held here in the source: these commands end through scripts/leave.mjs.
  for (const f of ['scripts/block0-doctor.mjs', 'scripts/block0-scan.mjs']) { const src = readFileSync(join(root, f), 'utf8'); const code = src.split('\n').filter(l => !/^\s*(\/\/|\/\*\*)/.test(l)).join('\n').replace(/\/\*[\s\S]*?\*\//g, '');
    assert.doesNotMatch(code, /process\.exit\(/, `${f} calls process.exit()`); assert.match(src, /import \{ leave \} from '\.\/leave\.mjs'/, `${f} ends through leave()`); assert.match(code, /\bleave\(/); }
  const leave = readFileSync(join(root, 'scripts/leave.mjs'), 'utf8'); assert.match(leave, /process\.exitCode = code/); assert.match(leave, /timer\.unref/, 'the safety net never keeps the process alive');
});

test('0️⃣ doctor: --json is one document, with every check, its status and its words', async t => {
  const n = await node({ getGenesisHash: 'EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG', getSlot: 77, getAccountInfo: () => ({ context: { slot: 77 }, value: null }) }); t.after(() => n.close());
  const r = await run(['--json'], { SOLANA_RPC_URL: n.url }); assert.equal(r.code, 1); const doc = JSON.parse(r.out); assert.equal(doc.ok, false); assert.deepEqual(doc.checks.map(c => c.check), ['node', 'rule', 'config', 'on chain', 'charge', 'coins']);
  assert.deepEqual(doc.counts, { FAIL: 1, PASS: 1, SKIP: 4 }); const option = doc.checks.find(c => c.check === 'rule'); assert.equal(option.data.enabled, true); assert.equal(option.data.every, true); assert.equal(option.data.policy, 'all'); assert.deepEqual(option.data.shield.map(x => [x.minutes, x.ok, x.start, x.every, x.clock, x.firstSwapAtFloor]), [[10, true, 9000, 60, 'timestamp', false], [20, true, 9000, 60, 'timestamp', false], [30, true, 9000, 60, 'timestamp', false]]); assert.deepEqual(option.data.rows.map(x => [x.tax, x.start, x.end, x.periods, x.every, x.clock, x.firstSwapAtFloor]), [[100, 9000, 100, 1, 1, 'slot', false], [200, 9000, 200, 1, 1, 'slot', false], [250, 9000, 250, 1, 1, 'slot', false], [300, 9000, 300, 1, 1, 'slot', false]]);
});

test('0️⃣ doctor: a node that cannot be reached is said so, with exit 1', async () => {
  const r = await run([], { SOLANA_RPC_URL: 'http://127.0.0.1:9/?api-key=SECRET-KEY-456' }); assert.equal(r.code, 1, r.out + r.err); assert.match(r.out, /FAIL\s+node\s+\S/); assert.match(r.out, /NOT READY/); assert.doesNotMatch(r.out + r.err, /SECRET-KEY-456/);
});
