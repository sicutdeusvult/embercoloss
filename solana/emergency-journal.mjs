/** Durable, single-writer journal. Signed transactions are persisted BEFORE broadcast. */
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { randomUUID } from 'node:crypto';
import { EMERGENCY_SOURCE, EMERGENCY_DESTINATION } from './emergency-policy.mjs';

export function readJson(file, fallback) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); }
  catch (e) { if (e.code === 'ENOENT' && arguments.length > 1) return fallback; throw new Error(`Cannot read ${file}: ${e.message}`); }
}
export function durableJson(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const tmp = `${file}.${process.pid}.${randomUUID()}.tmp`;
  const fd = fs.openSync(tmp, 'wx', 0o600);
  try { fs.writeFileSync(fd, JSON.stringify(value, (_, v) => typeof v === 'bigint' ? v.toString() : v, 2) + '\n'); fs.fsyncSync(fd); }
  finally { fs.closeSync(fd); }
  fs.renameSync(tmp, file);
  const dir = fs.openSync(path.dirname(file), 'r'); try { fs.fsyncSync(dir); } finally { fs.closeSync(dir); }
}
export function armLatch(directory) {
  durableJson(path.join(directory, 'control.json'), { version: 1, active: true, source: EMERGENCY_SOURCE, destination: EMERGENCY_DESTINATION, armedAt: new Date().toISOString() });
}
export function acquireEmergencyLock(directory) {
  fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
  const file = path.join(directory, 'runner.lock');
  const token = randomUUID();
  const record = { version: 1, pid: process.pid, hostname: os.hostname(), token, at: new Date().toISOString() };
  let fd;
  try { fd = fs.openSync(file, 'wx', 0o600); }
  catch (e) {
    if (e.code === 'EEXIST') {
      const owner = readJson(file); // Never steal a time-expired lock; a slow RPC is not a dead process.
      throw Object.assign(new Error(`EMERGENCY_LOCKED: another runner or an unclean shutdown owns ${file} (${owner.hostname}, pid ${owner.pid}). Stop old runners and audit the journal before --recover-lock.`), { code: 'EMERGENCY_LOCKED' });
    }
    throw e;
  }
  try { fs.writeFileSync(fd, JSON.stringify(record)); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
  return () => { if (readJson(file, null)?.token === token) fs.unlinkSync(file); };
}
export function recoverEmergencyLock(directory, acknowledged) {
  if (!acknowledged) throw new Error('Lock recovery requires --ack-no-other-runners');
  const file = path.join(directory, 'runner.lock'); const owner = readJson(file, null);
  if (!owner) return false;
  if (owner.hostname === os.hostname()) {
    try { process.kill(owner.pid, 0); throw new Error(`Runner PID ${owner.pid} is still alive; refuse lock recovery`); }
    catch (e) { if (e.code !== 'ESRCH') throw e; }
  }
  // Different Render instance/hostname cannot be proven stopped here: explicit operator acknowledgement required.
  fs.renameSync(file, `${file}.recovered-${Date.now()}`); return true;
}
export class EmergencyJournal {
  constructor(directory) { this.directory = path.join(directory, 'journal'); }
  file(id) { if (!/^[a-zA-Z0-9_-]{1,180}$/.test(id)) throw new Error('Invalid journal id'); return path.join(this.directory, `${id}.json`); }
  get(id) { return readJson(this.file(id), null); }
  put(operation) {
    if (!operation?.id || operation.destination !== EMERGENCY_DESTINATION || operation.source !== EMERGENCY_SOURCE) throw new Error('Invalid emergency operation');
    durableJson(this.file(operation.id), operation); return operation;
  }
  all() {
    if (!fs.existsSync(this.directory)) return [];
    return fs.readdirSync(this.directory).filter(n => n.endsWith('.json')).sort().map(n => {
      const op = readJson(path.join(this.directory, n));
      if (op.version !== 1 || op.source !== EMERGENCY_SOURCE || op.destination !== EMERGENCY_DESTINATION) throw new Error(`Invalid journal operation ${n}`);
      return op;
    });
  }
  create(kind, details = {}, id = `${kind}-${randomUUID()}`) {
    const existing = this.get(id); if (existing) return existing;
    return this.put({ ...details, version: 1, id, kind, source: EMERGENCY_SOURCE, destination: EMERGENCY_DESTINATION, createdAt: new Date().toISOString(), attempts: [], status: 'new' });
  }
}

const address = key => key?.pubkey?.toBase58?.() || key?.pubkey || key?.toBase58?.() || String(key || '');
export function accountIndex(receipt, account) { return receipt.transaction.message.accountKeys.findIndex(k => address(k) === account); }
function tokenAt(receipt, side, index) { return (receipt.meta?.[`${side}TokenBalances`] || []).find(b => b.accountIndex === index); }
export function tokenDelta(receipt, account, mint, expectedOwner) {
  const index = accountIndex(receipt, account); if (index < 0) return 0n;
  const pre = tokenAt(receipt, 'pre', index), post = tokenAt(receipt, 'post', index);
  for (const b of [pre, post].filter(Boolean)) {
    if (b.mint !== mint || (expectedOwner && b.owner && b.owner !== expectedOwner)) throw new Error('Receipt token identity/owner mismatch');
  }
  return BigInt(post?.uiTokenAmount?.amount || '0') - BigInt(pre?.uiTokenAmount?.amount || '0');
}
export function lamportDelta(receipt, account) {
  const i = accountIndex(receipt, account); if (i < 0) return 0n;
  const before = receipt.meta.preBalances[i], after = receipt.meta.postBalances[i];
  // web3 RPC exposes lamports as Number. Never silently round an unsafe value.
  if (!Number.isSafeInteger(before) || !Number.isSafeInteger(after)) throw new Error('Unsafe lamport integer in RPC receipt');
  return BigInt(after) - BigInt(before);
}
function instructions(receipt) { return [...(receipt.transaction.message.instructions || []), ...(receipt.meta?.innerInstructions || []).flatMap(g => g.instructions || [])]; }
/** Capture only proceeds from this exact successful claim, not global wallet balance changes. */
export function extractClaimCredits(receipt, expected) {
  if (!receipt?.meta || receipt.meta.err) throw new Error('Missing or failed claim receipt');
  const out = [];
  for (const item of expected) {
    const i = accountIndex(receipt, item.account);
    if (i < 0) throw new Error(`Expected receiving account is absent: ${item.account}`);
    const post = tokenAt(receipt, 'post', i);
    let amount = tokenDelta(receipt, item.account, item.mint, EMERGENCY_SOURCE), native = false;
    if (item.wrappedSol && !post) {
      const all = instructions(receipt);
      const closed = all.some(ix => address(ix.programId) === item.program && ix.parsed?.type === 'closeAccount' && ix.parsed.info.account === item.account && ix.parsed.info.destination === EMERGENCY_SOURCE);
      if (!closed) throw new Error('Wrapped SOL output missing and no close-to-source instruction in receipt');
      amount = 0n;
      for (const ix of all) {
        if (address(ix.programId) !== item.program || !['transfer', 'transferChecked'].includes(ix.parsed?.type)) continue;
        const info = ix.parsed.info;
        if (info.source !== item.vault || info.destination !== item.account) continue;
        const raw = info.amount ?? info.tokenAmount?.amount;
        if (typeof raw !== 'string' || !/^\d+$/.test(raw)) throw new Error('Missing raw wrapped SOL transfer amount');
        amount += BigInt(raw);
      }
      native = true;
    }
    if (amount < 0n) throw new Error(`Claim unexpectedly reduced token balance for ${item.mint}`);
    if (accountIndex(receipt, item.vault) < 0) throw new Error('Claim receipt lacks expected vault');
    const vaultDebit = -tokenDelta(receipt, item.vault, item.mint);
    if (vaultDebit !== amount) throw new Error(`Claim credit/vault mismatch for ${item.mint}: credit ${amount}, vault debit ${vaultDebit}; do not guess proceeds`);
    if (amount > 0n) out.push({ ...item, amount: amount.toString(), native });
  }
  return out;
}
export function verifyForwardReceipt(receipt, item) {
  if (!receipt?.meta || receipt.meta.err) throw new Error('Missing or failed forwarding receipt');
  const actual = item.native ? lamportDelta(receipt, EMERGENCY_DESTINATION) : tokenDelta(receipt, item.destinationAccount, item.mint, EMERGENCY_DESTINATION);
  if (actual !== BigInt(item.amount)) throw new Error(`Forwarding receipt mismatch: expected ${item.amount}, received ${actual}. Do NOT resend; audit this signature.`);
  return actual.toString();
}
