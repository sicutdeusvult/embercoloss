// Runs the actual exported runner control flow with injected offline dependencies.
// No installed SDK is needed here; SDK serialization is tested separately.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
const moduleText = fs.readFileSync(new URL('../solana/emergency-fees.mjs', import.meta.url), 'utf8');
const fnText = moduleText.slice(moduleText.indexOf('export async function runEmergencyFees')).replace(/^export /, '');
function harness({ complete = true } = {}) {
  const calls = [];
  class Runner {
    constructor(options, report) { this.report = report; this.knownPositions = []; calls.push('construct'); }
    async initialize() { calls.push('initialize'); }
    async discover() { calls.push('discover'); this.report.discoveryComplete = complete; return [{ pool: 'fixture' }]; }
    stage() { calls.push('stage'); }
    async dbcPool() { calls.push('dbcPool'); }
    async sweepExisting() { calls.push('sweepExisting'); }
  }
  const create = new Function('Runner', `
    let busy = false, stopRequested = false, discoveryAbort = null;
    const EMERGENCY_SOURCE = 'source', EMERGENCY_DESTINATION = 'destination';
    ${fnText}
    return runEmergencyFees;
  `);
  return { run: create(Runner), calls };
}
test('discovery-only returns before simulation, claims, positions or historical sweeping', async () => {
  const { run, calls } = harness(); const out = await run({ discoverOnly: true, log: () => {} });
  assert.equal(out.status, 'discovery-only'); assert.equal(out.execute, false); assert.equal(out.discoveryComplete, true);
  assert.equal(out.plannedClaims.length, 0); assert.equal(out.transfers.length, 0); assert.equal(out.fullyCovered, false);
  assert.ok(out.finishedAt); assert.deepEqual(calls, ['construct', 'initialize', 'discover']);
});
test('discovery-only refuses execute, sweep or --only combinations before constructing the runner', async () => {
  for (const extra of [{ execute: true }, { sweepExisting: true }, { only: 'fixture' }]) {
    const { run, calls } = harness(); await assert.rejects(run({ discoverOnly: true, ...extra }), /cannot execute/); assert.deepEqual(calls, []);
  }
});
test('incomplete discovery stops even the dry-run before fee processing', async () => {
  const { run, calls } = harness({ complete: false }); const out = await run({ log: () => {} });
  assert.equal(out.status, 'blocked'); assert.equal(out.discoveryComplete, false); assert.equal(out.plannedClaims.length, 0);
  assert.deepEqual(calls, ['construct', 'initialize', 'discover']);
});
test('normal dry-run still enters existing fee-processing path after complete discovery', async () => {
  const { run, calls } = harness(); const out = await run({ log: () => {} });
  assert.equal(out.status, 'dry-run'); assert.ok(calls.includes('dbcPool'));
});
