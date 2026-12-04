#!/usr/bin/env node
// Linux/Render only. Stop a verified manual executor ONLY while its journal is empty.
// No HTTP, keypair loading, transaction submission, journal deletion or lock recovery.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { pathToFileURL } from 'node:url';
const root = process.cwd();
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
let paused = false, killed = false, pid;
function resume() { if (paused && !killed) { try { process.kill(pid, 'SIGCONT'); } catch {} paused = false; } }
process.once('SIGINT', () => { resume(); process.exit(130); });
process.once('SIGTERM', () => { resume(); process.exit(143); });
function processInfo(id) {
  const stat = fs.readFileSync(`/proc/${id}/stat`, 'utf8');
  const tail = stat.slice(stat.lastIndexOf(')') + 2).trim().split(/\s+/);
  return { state: tail[0], start: tail[19], args: fs.readFileSync(`/proc/${id}/cmdline`, 'utf8').split('\0').filter(Boolean) };
}
try {
  if (process.argv.slice(2).join(' ') !== '--stop-empty-runner') throw new Error('Use: node scripts/emergency-stop-empty.mjs --stop-empty-runner (from the deployed repository root)');
  if (process.platform !== 'linux') throw new Error('This helper is for the LIVE Render Linux instance, not a local Windows checkout');
  const L = await import(pathToFileURL(path.join(root, 'scripts/load-env.mjs')));
  L.loadProjectEnv(['.env.deploy', '.env']);
  const P = await import(pathToFileURL(path.join(root, 'solana/emergency-policy.mjs')));
  const J = await import(pathToFileURL(path.join(root, 'solana/emergency-journal.mjs')));
  const directory = P.emergencyDirectory(), file = path.join(directory, 'runner.lock');
  const owner = J.readJson(file);
  if (owner.hostname !== os.hostname() || !Number.isSafeInteger(owner.pid) || owner.pid <= 1 || owner.pid === process.pid || !owner.token) throw new Error('Lock does not identify a runner on this instance; no process changed');
  pid = owner.pid;
  if (fs.realpathSync(`/proc/${pid}/cwd`) !== fs.realpathSync(root)) throw new Error('Runner is not in this deployed checkout; no process changed');
  const before = processInfo(pid);
  const destinationIndex = before.args.indexOf('--confirm-destination');
  if (!/^node(?:js)?$/.test(path.basename(before.args[0] || '')) || !before.args[1] || path.resolve(before.args[1]) !== path.join(root, 'scripts/emergency-fees.mjs') || !before.args.includes('--execute') || destinationIndex < 0 || before.args[destinationIndex + 1] !== P.EMERGENCY_DESTINATION) throw new Error('Lock PID is not the expected manual emergency executor; no process changed');
  if (['T', 't', 'Z', 'X'].includes(before.state)) throw new Error('Runner already stopped or exiting; review it manually');
  console.log(`[stop-check] pausing verified manual runner PID ${pid} to inspect a stable journal`);
  process.kill(pid, 'SIGSTOP'); paused = true;
  let stable;
  for (let i = 0; i < 100; i++) {
    stable = processInfo(pid);
    if (stable.start !== before.start) throw new Error('Process identity changed; refused');
    if (stable.state === 'T' || stable.state === 't') break;
    await sleep(20);
  }
  if (!['T', 't'].includes(stable.state)) throw new Error('Could not verify stopped process state');
  if (J.readJson(file).token !== owner.token) throw new Error('Runner lock changed; refused');
  const operations = new J.EmergencyJournal(directory).all();
  if (operations.length !== 0) throw new Error(`Journal has ${operations.length} operations. Runner resumed; preserve journal and review pending signatures before stopping/retrying.`);
  console.log('[stop-check] frozen runner has ZERO journal operations; no transaction recorded by this journal');
  process.kill(pid, 'SIGKILL'); killed = true; paused = false;
  for (let i = 0; i < 100; i++) {
    try { process.kill(pid, 0); } catch (e) { if (e.code === 'ESRCH') break; throw e; }
    await sleep(20);
  }
  console.log(`[stop-check] terminated empty manual runner PID ${pid}. Journal and runner.lock left unchanged. Verify it exited before lock recovery.`);
} catch (e) {
  resume(); console.error(`[stop-check] ${e.message}`); process.exitCode = 2;
} finally { resume(); }
