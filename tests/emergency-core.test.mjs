import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import * as P from '../solana/emergency-policy.mjs';
import * as J from '../solana/emergency-journal.mjs';
import { migrationFeePolicy, partnerCreationFeeUnclaimed } from '../solana/emergency-model.mjs';
import { settleEmergencyOperation } from '../solana/emergency-settlement.mjs';

const temp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'ember-emergency-test-'));
function env(directory, enabled = '1') {
  process.env.EMERGENCY_FEES_DIR = directory;
  process.env.EMERGENCY_FEES_ENABLED = enabled;
  delete process.env.EMERGENCY_FEES_DESTINATION;
  delete process.env.EMERGENCY_FEES_AUTO_EXECUTE;
  delete process.env.EMERGENCY_FEES_SOL_RESERVE;
}
function wire(signer = P.EMERGENCY_SOURCE, v0 = false) {
  return Buffer.concat([Buffer.from([1]), Buffer.alloc(64), ...(v0 ? [Buffer.from([128])] : []), Buffer.from([1, 0, 1, 2]), P.decodeBase58(signer), P.decodeBase58(P.EMERGENCY_DESTINATION), Buffer.alloc(32), Buffer.from([0]), ...(v0 ? [Buffer.from([0])] : [])]);
}
const MINT = 'example-mint';
const PROGRAM = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA';
const token = (accountIndex, mint, owner, amount) => ({ accountIndex, mint, owner, uiTokenAmount: { amount: String(amount), decimals: 9, uiAmount: null, uiAmountString: 'not used' } });
function receipt({ before = '100', after = '125', vaultBefore = '1000', vaultAfter = '975', mint = MINT } = {}) {
  return {
    transaction: { message: { accountKeys: [P.EMERGENCY_SOURCE, 'source-ata', 'vault', P.EMERGENCY_DESTINATION, 'destination-ata'], instructions: [] } },
    meta: { err: null, fee: 5000, preBalances: [100_000_000, 2_039_280, 2_039_280, 0, 0], postBalances: [99_995_000, 2_039_280, 2_039_280, 0, 0], preTokenBalances: [token(1, mint, P.EMERGENCY_SOURCE, before), token(2, mint, 'pool-authority', vaultBefore)], postTokenBalances: [token(1, mint, P.EMERGENCY_SOURCE, after), token(2, mint, 'pool-authority', vaultAfter)], innerInstructions: [] },
  };
}
const expected = (overrides = {}) => ({ mint: MINT, program: PROGRAM, account: 'source-ata', vault: 'vault', decimals: 9, wrappedSol: false, ...overrides });

// Pure math/policy tests; these do not use any RPC, keypair, or SDK signing.
test('mainnet genesis pin matches the complete 32-byte cluster hash', () => {
  // Official Agave mainnet-beta configuration: docs.anza.xyz/clusters/available
  const mainnetResponse = '5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d';
  assert.equal(P.MAINNET_GENESIS, mainnetResponse);
  assert.equal(P.decodeBase58(P.MAINNET_GENESIS).length, 32);
});
test('base58 round-trips public keys, random bytes and leading zeroes', () => {
  for (const key of [P.EMERGENCY_SOURCE, P.EMERGENCY_DESTINATION, P.EMERGENCY_CONFIG]) assert.equal(P.encodeBase58(P.decodeBase58(key)), key);
  for (const value of [Buffer.alloc(32), Buffer.from([0, 0, 1]), randomBytes(64)]) assert.deepEqual(P.decodeBase58(P.encodeBase58(value)), value);
  assert.throws(() => P.decodeBase58('0OIl'), /Invalid/);
});
test('legacy and v0 signer lists detect the platform, not lookup addresses', () => {
  assert.deepEqual(P.rawRequiredSigners(wire()), [P.EMERGENCY_SOURCE]);
  assert.deepEqual(P.rawRequiredSigners(wire(P.EMERGENCY_SOURCE, true)), [P.EMERGENCY_SOURCE]);
  assert.throws(() => P.rawRequiredSigners(Buffer.from([1])), /Truncated/);
  const unsupported = wire(P.EMERGENCY_SOURCE, true); unsupported[65] = 129;
  assert.throws(() => P.rawRequiredSigners(unsupported), /Unsupported/);
});
test('legacy source sends blocked; ordinary user sends remain possible', () => {
  env(temp());
  assert.throws(() => P.guardEmergencyRaw(wire()), /outside the journaled/);
  assert.doesNotThrow(() => P.guardEmergencyRaw(wire(P.EMERGENCY_DESTINATION)));
  assert.throws(() => P.assertLegacyMoneyPath('old creator split'), /old creator split/);
});
test('authorization is exact-byte scoped and does not leak beyond its async operation', async () => {
  env(temp()); const bytes = wire(); const changed = Buffer.from(bytes); changed[bytes.length - 2] = 1;
  await P.withEmergencyRaw(bytes, async () => {
    P.guardEmergencyRaw(bytes); await Promise.resolve(); P.guardEmergencyRaw(bytes);
    assert.throws(() => P.guardEmergencyRaw(changed), /outside the journaled/);
  });
  assert.throws(() => P.guardEmergencyRaw(bytes), /outside the journaled/);
});
test('public RPC batch blocks base64 and default-base58 source transactions', () => {
  env(temp());
  for (const params of [[wire().toString('base64'), { encoding: 'base64' }], [P.encodeBase58(wire())]]) {
    assert.throws(() => P.guardEmergencyRpc([{ method: 'getBalance' }, { method: 'sendTransaction', params }]), /outside the journaled/);
  }
  assert.doesNotThrow(() => P.guardEmergencyRpc({ method: 'getBalance', params: [P.EMERGENCY_SOURCE] }));
});
test('emergency defaults OFF; enabled mode pins the exact destination', () => {
  env(temp(), '0'); assert.equal(P.emergencyEnabled(), false);
  assert.doesNotThrow(() => P.guardEmergencyRaw(wire()));
  process.env.EMERGENCY_FEES_ENABLED = '1'; process.env.EMERGENCY_FEES_DESTINATION = P.EMERGENCY_SOURCE;
  assert.throws(() => P.emergencySettings(), /approved wallet/);
});
test('persistent latch survives env being unset; corrupt latch fails closed', () => {
  const directory = temp(); env(directory); J.armLatch(directory);
  delete process.env.EMERGENCY_FEES_ENABLED;
  assert.equal(P.emergencyEnabled(), true);
  fs.writeFileSync(P.emergencyControlFile(), '{');
  assert.throws(() => P.emergencyEnabled(), /FAIL_CLOSED/);
});
test('sweep reserve uses exact decimal math, with a separate spendable operating floor', () => {
  env(temp()); process.env.EMERGENCY_FEES_SOL_RESERVE = '0.100000001';
  assert.equal(P.emergencySettings().reserveLamports, 100000001n);
  assert.equal(P.emergencySettings().operatingFloorLamports, 5000000n);
  process.env.EMERGENCY_FEES_SOL_RESERVE = '0.001'; assert.throws(() => P.emergencySettings(), /at least/);
  process.env.EMERGENCY_FEES_SOL_RESERVE = '0.1234567891'; assert.throws(() => P.emergencySettings(), /at most 9/);
});
test('migration fees use CONFIG percentages and partner mask 0b100, not 0b001', () => {
  const config = { migrationFeePercentage: 10, creatorMigrationFeePercentage: 50 };
  assert.deepEqual(migrationFeePolicy(config, { migrationFeeWithdrawStatus: 0 }), { percent: 10, creatorPercent: 50, partnerClaimable: true, creatorClaimable: true });
  assert.equal(migrationFeePolicy(config, { migrationFeeWithdrawStatus: 4 }).partnerClaimable, false);
  assert.equal(migrationFeePolicy(config, { migrationFeeWithdrawStatus: 4 }).creatorClaimable, true);
  assert.equal(migrationFeePolicy(config, { migrationFeeWithdrawStatus: 2 }).partnerClaimable, true);
  assert.equal(migrationFeePolicy(config, { migrationFeeWithdrawStatus: 2 }).creatorClaimable, false);
  assert.equal(migrationFeePolicy(config, { migrationFeeWithdrawStatus: 6 }).partnerClaimable, false);
  assert.equal(migrationFeePolicy(config, { migrationFeeWithdrawStatus: 1 }).partnerClaimable, true);
});
test('zero migration fee and 100% creator allocation never produce a partner withdrawal', () => {
  assert.equal(migrationFeePolicy({ migrationFeePercentage: 0, creatorMigrationFeePercentage: 0 }, { migrationFeeWithdrawStatus: 0 }).partnerClaimable, false);
  assert.equal(migrationFeePolicy({ migrationFeePercentage: 10, creatorMigrationFeePercentage: 100 }, { migrationFeeWithdrawStatus: 0 }).partnerClaimable, false);
  assert.throws(() => migrationFeePolicy({}, { migrationFeeWithdrawStatus: 0 }), /layout/);
  assert.equal(partnerCreationFeeUnclaimed({ creationFeeBits: 2 }), false);
  assert.equal(partnerCreationFeeUnclaimed({ creationFeeBits: 1 }), true);
});
test('claim receipts attribute only the exact transaction credit, not full wallet inventory', () => {
  const credits = J.extractClaimCredits(receipt(), [expected()]);
  assert.equal(credits.length, 1); assert.equal(credits[0].amount, '25'); assert.equal(credits[0].native, false);
});
test('raw fee amounts larger than Number.MAX_SAFE_INTEGER retain every unit', () => {
  const amount = 18446744073709500000n;
  const r = receipt({ before: 0, after: amount, vaultBefore: amount, vaultAfter: 0 });
  assert.equal(J.extractClaimCredits(r, [expected()])[0].amount, amount.toString());
});
test('zero-output claims produce no transfer; fee/vault mismatches are refused', () => {
  assert.deepEqual(J.extractClaimCredits(receipt({ after: 100, vaultAfter: 1000 }), [expected()]), []);
  assert.throws(() => J.extractClaimCredits(receipt({ vaultAfter: 970 }), [expected()]), /mismatch/);
  const r = receipt(); r.meta.err = { InstructionError: [0, 'bad'] };
  assert.throws(() => J.extractClaimCredits(r, [expected()]), /failed/);
});
test('token receipt owner and mint mismatch fail closed', () => {
  const r = receipt(); r.meta.postTokenBalances[0].owner = P.EMERGENCY_DESTINATION;
  assert.throws(() => J.extractClaimCredits(r, [expected()]), /identity\/owner/);
  assert.throws(() => J.extractClaimCredits(receipt(), [expected({ mint: 'wrong' })]), /identity/);
});
test('closed wrapped SOL credits exclude old WSOL balance, rent refunds and fees', () => {
  const mint = 'So11111111111111111111111111111111111111112';
  const r = receipt({ before: 500, after: 0, vaultBefore: 1000, vaultAfter: 900, mint });
  r.meta.postTokenBalances = [r.meta.postTokenBalances[1]];
  r.meta.innerInstructions = [{ index: 0, instructions: [{ programId: PROGRAM, parsed: { type: 'transfer', info: { source: 'vault', destination: 'source-ata', amount: '100' } } }] }];
  r.transaction.message.instructions.push({ programId: PROGRAM, parsed: { type: 'closeAccount', info: { account: 'source-ata', destination: P.EMERGENCY_SOURCE } } });
  const credits = J.extractClaimCredits(r, [expected({ mint, wrappedSol: true })]);
  assert.equal(credits[0].amount, '100'); assert.equal(credits[0].native, true);
  r.meta.innerInstructions = [];
  assert.throws(() => J.extractClaimCredits(r, [expected({ mint, wrappedSol: true })]), /mismatch/);
});
test('forwarding verifies exact destination token and native receipts', () => {
  const r = receipt(); r.meta.preTokenBalances.push(token(4, MINT, P.EMERGENCY_DESTINATION, 200)); r.meta.postTokenBalances.push(token(4, MINT, P.EMERGENCY_DESTINATION, 225));
  assert.equal(J.verifyForwardReceipt(r, { mint: MINT, destinationAccount: 'destination-ata', amount: '25', native: false }), '25');
  assert.throws(() => J.verifyForwardReceipt(r, { mint: MINT, destinationAccount: 'destination-ata', amount: '26', native: false }), /Do NOT resend/);
  r.meta.postBalances[3] = 1234;
  assert.equal(J.verifyForwardReceipt(r, { amount: '1234', native: true }), '1234');
  r.meta.postBalances[3] = Number.MAX_SAFE_INTEGER + 1;
  assert.throws(() => J.verifyForwardReceipt(r, { amount: '1234', native: true }), /Unsafe/);
});
test('journal preserves deterministic transfer IDs and rejects path traversal', () => {
  const journal = new J.EmergencyJournal(temp());
  const a = journal.create('forward', { credit: { amount: '3' } }, 'forward-same');
  const b = journal.create('forward', { credit: { amount: '9' } }, 'forward-same');
  assert.equal(a.credit.amount, b.credit.amount); assert.equal(journal.all().length, 1);
  assert.throws(() => journal.file('../escape'), /Invalid/);
  assert.equal(fs.statSync(journal.file(a.id)).mode & 0o777, 0o600);
});
test('live or merely old locks cannot be stolen; release owns an exact token', () => {
  const directory = temp(); const release = J.acquireEmergencyLock(directory);
  assert.throws(() => J.acquireEmergencyLock(directory), /EMERGENCY_LOCKED/);
  assert.throws(() => J.recoverEmergencyLock(directory, false), /ack-no-other/);
  assert.throws(() => J.recoverEmergencyLock(directory, true), /still alive/);
  release(); assert.equal(fs.existsSync(path.join(directory, 'runner.lock')), false);
});
test('explicit stale lock recovery retains an audit artifact', () => {
  const directory = temp(); J.durableJson(path.join(directory, 'runner.lock'), { hostname: 'stopped-other-render-instance', pid: 999999, token: 'old', at: '2000-01-01' });
  assert.equal(J.recoverEmergencyLock(directory, true), true);
  assert.equal(fs.readdirSync(directory).filter(f => f.startsWith('runner.lock.recovered-')).length, 1);
});

function operation() { return { version: 1, id: 'claim-test', kind: 'claim', source: P.EMERGENCY_SOURCE, destination: P.EMERGENCY_DESTINATION, status: 'broadcast-pending', attempts: [{ signature: 'same-signature', raw: Buffer.from('exact-signed-bytes').toString('base64'), lastValidBlockHeight: 1000, status: 'prepared' }] }; }
function fixture(overrides = {}) {
  const op = operation(); let time = 0; const writes = []; const broadcasts = [];
  const conn = { getSignatureStatuses: async () => ({ value: [time > 9000 ? { confirmationStatus: 'finalized', err: null } : null] }), getBlockHeight: async () => 100, getParsedTransaction: async () => receipt(), ...overrides };
  const journal = { put: o => { writes.push(structuredClone(o)); return o; } };
  return { op, writes, broadcasts, options: { conn, journal, now: () => time, sleep: async ms => { time += ms; }, broadcast: async bytes => { broadcasts.push(Buffer.from(bytes)); return 'same-signature'; }, timeoutMs: 15000 } };
}
test('settlement rebroadcasts identical bytes; waits for FINALIZED before using a receipt', async () => {
  const f = fixture(); const r = await settleEmergencyOperation(f.op, f.options);
  assert.ok(r.meta); assert.ok(f.broadcasts.length >= 2); assert.equal(f.op.attempts.length, 1);
  for (const bytes of f.broadcasts) assert.deepEqual(bytes, Buffer.from('exact-signed-bytes'));
  assert.equal(f.op.attempts[0].status, 'finalized');
});
test('send timeout followed by finalization settles the original signature', async () => {
  let calls = 0; const f = fixture({ getSignatureStatuses: async () => ({ value: [calls++ > 0 ? { confirmationStatus: 'finalized', err: null } : null] }) });
  f.options.broadcast = async () => { throw new Error('HTTP timeout after possible acceptance'); };
  await settleEmergencyOperation(f.op, f.options);
  assert.equal(f.op.attempts.length, 1); assert.equal(f.op.attempts[0].status, 'finalized');
  assert.match(f.op.attempts[0].lastBroadcastError, /timeout/);
});
test('expired absent RPC history blocks; never invents a new signature', async () => {
  const f = fixture({ getSignatureStatuses: async () => ({ value: [null] }), getBlockHeight: async () => 1001 });
  await assert.rejects(() => settleEmergencyOperation(f.op, f.options), /AMBIGUOUS_EXPIRED/);
  assert.equal(f.op.status, 'unresolved'); assert.equal(f.broadcasts.length, 0); assert.equal(f.op.attempts.length, 1);
});
test('confirmed-but-not-finalized timeout remains unresolved, not paid', async () => {
  const f = fixture({ getSignatureStatuses: async () => ({ value: [{ confirmationStatus: 'confirmed', err: null }] }) });
  await assert.rejects(() => settleEmergencyOperation(f.op, f.options), /FINALITY_PENDING/);
  assert.equal(f.op.status, 'unresolved'); assert.equal(f.op.receipt, undefined);
});
test('finalized on-chain failure is recorded without a payout receipt', async () => {
  const f = fixture({ getSignatureStatuses: async () => ({ value: [{ confirmationStatus: 'finalized', err: { InstructionError: [1, 'failed'] } }] }) });
  await assert.rejects(() => settleEmergencyOperation(f.op, f.options), /Finalized transaction failed/);
  assert.equal(f.op.attempts[0].status, 'failed'); assert.equal(f.op.receipt, undefined);
});
test('persisted finalized receipt supports crash recovery without rebroadcast or current balances', async () => {
  const f = fixture({ getSignatureStatuses: async () => { throw new Error('RPC must not be called'); } });
  f.op.attempts[0].status = 'finalized'; f.op.receipt = receipt(); f.op.status = 'finalized';
  assert.equal(await settleEmergencyOperation(f.op, f.options), f.op.receipt); assert.equal(f.broadcasts.length, 0);
});
test('missing finalized receipt is blocked, not treated as a zero-value claim', async () => {
  const f = fixture({ getSignatureStatuses: async () => ({ value: [{ confirmationStatus: 'finalized', err: null }] }), getParsedTransaction: async () => null });
  await assert.rejects(() => settleEmergencyOperation(f.op, f.options), /receipt unavailable/);
});
test('RPC returning a different broadcast signature is a fatal error', async () => {
  const f = fixture(); f.options.broadcast = async () => 'different';
  await assert.rejects(() => settleEmergencyOperation(f.op, f.options), /different signature/);
});
test('static backend seams bypass old keeper finally tasks and guard every common transport', () => {
  const read = f => fs.readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');
  const keeper = read('solana/keeper.mjs');
  const body = keeper.slice(keeper.indexOf('export async function runKeeperOnce('));
  assert.ok(body.indexOf('if (emergencyEnabled())') < body.indexOf('if (running && !only)'));
  assert.match(read('solana/modes.mjs'), /send\(tx, signers, \{ onSigned = null \} = \{\}\) \{ assertLegacyMoneyPath/);
  assert.match(read('solana/dbc.mjs'), /connection.sendRawTransaction = async \(bytes, opts\) => \{ guardEmergencyRaw/);
  assert.match(read('solana/rpc.mjs'), /guardEmergencyRpc\(JSON.parse\(String\(init.body\)\)\)/);
  assert.match(read('server.mjs'), /guardEmergencyRpc\(reqs\)/);
  assert.match(read('solana/emergency-fees.mjs'), /this.journal.put\(op\); \/\/ CRITICAL: durable before send/);
  const forward = read('solana/emergency-fees.mjs').split('async forward(')[1].split('async finishClaim')[0];
  assert.ok(forward.indexOf("op?.status === 'settled'") < forward.indexOf('T.getAccount('));
});
