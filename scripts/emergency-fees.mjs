#!/usr/bin/env node
// Run only inside the LIVE Render service Shell, from the deployed repository directory.
import { loadProjectEnv } from './load-env.mjs';
loadProjectEnv(['.env.deploy', '.env']);
// Deliberately dynamic after environment loading (ESM static imports are evaluated too early).
const P = await import('../solana/emergency-policy.mjs');
const J = await import('../solana/emergency-journal.mjs');
const args = process.argv.slice(2);
const allowed = new Set(['--help', '--status', '--dry-run', '--execute', '--confirm-destination', '--sweep-existing', '--ack-mixed-balances', '--only', '--report', '--recover-lock', '--ack-no-other-runners', '--deep-discovery', '--rescan', '--visit-all']);
const valueFlags = new Set(['--confirm-destination', '--only', '--report']);
const values = {};
try {
  for (let i = 0; i < args.length; i++) {
    const flag = args[i];
    if (!allowed.has(flag)) throw new Error(`Unknown argument ${flag}`);
    if (Object.hasOwn(values, flag)) throw new Error(`Duplicate argument ${flag}`);
    if (valueFlags.has(flag)) { const value = args[++i]; if (!value || value.startsWith('--')) throw new Error(`${flag} needs a value`); values[flag] = value; }
    else values[flag] = true;
  }
  if (values['--help']) {
    console.log(`Emergency fee routing: source ${P.EMERGENCY_SOURCE}\nDestination ${P.EMERGENCY_DESTINATION}\n\nDefault: read + simulate only; no signatures/broadcasts.\n\n  npm run emergency:fees -- --dry-run --report /data/emergency-dry.json\n  npm run emergency:fees -- --execute --confirm-destination ${P.EMERGENCY_DESTINATION}\n  npm run emergency:fees -- --execute --confirm-destination ${P.EMERGENCY_DESTINATION} --sweep-existing --ack-mixed-balances\n  npm run emergency:fees -- --status\n\n--only <DBC pool | base mint | DAMM pool> limits claim processing, not discovery.\n--sweep-existing transfers supported fungible source-wallet inventory (can include old reward pots or principal) and SOL above the configured sweep reserve. Never implicit or every-tick.\n--recover-lock --ack-no-other-runners archives a stale lock only after you have stopped ALL old runners; it does not clear or replay transactions.\n\nDiscovery reads known pools by address and never scans the whole DBC program. Claims do not wait for the optional scans.\n--deep-discovery  read-only: sweep every controlled config for pools missing from the registry (resumable, cached). No simulation, signature or transfer. Same as: npm run emergency:discover\n--rescan          ignore cached scan results and the failure back-off for this run.\n--visit-all       also visit pools the batched snapshot shows as idle (full audit report; slower).\nRead EMERGENCY_FEES.md before execution.`);
    process.exit(0);
  }
  if (values['--execute'] && values['--dry-run']) throw new Error('Choose --execute or --dry-run, not both');
  if (values['--only'] && values['--sweep-existing']) throw new Error('--only cannot be combined with a wallet-wide --sweep-existing');
  if (values['--only'] && P.decodeBase58(values['--only']).length !== 32) throw new Error('--only must be a Solana public key');
  if (values['--sweep-existing'] && !values['--ack-mixed-balances']) throw new Error('--sweep-existing requires --ack-mixed-balances');
  if (values['--deep-discovery'] && (values['--execute'] || values['--sweep-existing'] || values['--only'] || values['--visit-all'])) throw new Error('--deep-discovery is a separate read-only pass; do not combine it with --execute, --sweep-existing, --only or --visit-all');
  if (values['--execute'] && values['--confirm-destination'] !== P.EMERGENCY_DESTINATION) throw new Error(`Execution requires --confirm-destination ${P.EMERGENCY_DESTINATION}`);
  if (values['--recover-lock']) {
    if (values['--execute'] || values['--sweep-existing'] || values['--only']) throw new Error('Lock recovery is a separate operation, not an execution flag');
    const recovered = J.recoverEmergencyLock(P.emergencyDirectory(), Boolean(values['--ack-no-other-runners']));
    console.log(recovered ? 'Lock archived. Journal unchanged. Inspect --status; the next execution reconciles pending signatures before sending anything new.' : 'No lock found. Journal unchanged.');
    process.exit(0);
  }
  const E = await import('../solana/emergency-fees.mjs');
  if (values['--status']) { if (values['--execute'] || values['--sweep-existing']) throw new Error('--status does not execute or sweep'); console.log(JSON.stringify(E.emergencyStatus(), null, 2)); process.exit(0); }
  process.once('SIGTERM', E.stopEmergency); process.once('SIGINT', E.stopEmergency);
  // An operator at the shell can wait for the optional scans; the keeper keeps its short default budget.
  const result = await E.runEmergencyFees({ execute: Boolean(values['--execute']), sweepExisting: Boolean(values['--sweep-existing']), ackMixedBalances: Boolean(values['--ack-mixed-balances']), only: values['--only'] || '', deepDiscovery: Boolean(values['--deep-discovery']), rescan: Boolean(values['--rescan']), visitAll: Boolean(values['--visit-all']), scanBudgetMs: 900_000, log: console.log });
  if (values['--report']) {
    const path = await import('node:path'); const fs = await import('node:fs');
    const output = path.resolve(values['--report']); const live = path.resolve(process.env.SOLANA_LAUNCHES_FILE || '.data/solana-launches.json');
    const isReserved = output === live || output.startsWith(path.join(P.emergencyDirectory(), 'journal') + path.sep) || ['control.json', 'inventory.json', 'runner.lock', 'discovery-cache.json', 'discovery-deep.json', 'last-report.json'].includes(path.basename(output));
    if (isReserved) throw new Error('Report path would overwrite operational state');
    // Never overwrite an arbitrary existing JSON file on the live disk. Pick a fresh report filename.
    if (fs.existsSync(output)) throw new Error(`Report file already exists: ${output}; use a new filename. Execution result is still in emergency-fees/last-report.json when applicable.`);
    J.durableJson(output, result);
    console.log(`Report written: ${output}`);
  }
  console.log(JSON.stringify({ status: result.status, execute: result.execute, source: result.source, destination: result.destination, launchesOnDisk: result.launchesOnDisk, poolsDiscovered: result.poolsDiscovered, discoveryMethod: result.discoveryMethod, discoveryCoverage: result.discoveryCoverage, dbcPoolsChecked: result.dbcPoolsChecked, dbcPoolsIdle: result.dbcPoolsIdle, dbcPoolsVisited: result.dbcPoolsVisited, dammPositionsDiscovered: result.dammPositionsDiscovered, discoveryComplete: result.discoveryComplete, simulatedClaims: result.plannedClaims?.length || 0, finalizedTransfers: result.transfers?.length || 0, exclusions: result.exclusions?.length || 0, errors: result.errors, note: result.note }, null, 2));
  // Exclusions are always visible in the report but do not make successful source-owned transfers look failed.
  if (result.status === 'blocked' || result.errors?.length) process.exitCode = 2;
} catch (e) {
  console.error(`[emergency] ${e.message || e}`);
  process.exitCode = 2;
}
