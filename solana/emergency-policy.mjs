/** Emergency routing policy. No SDK imports: safe to load before the backend. */
import fs from 'node:fs';
import path from 'node:path';
import { AsyncLocalStorage } from 'node:async_hooks';
import { createHash } from 'node:crypto';

export const EMERGENCY_SOURCE = 'GZjYfGyUNQfDChcQ66Gc3ZMcQqPEisyRYe1nPyQhP9bp';
export const EMERGENCY_DESTINATION = 'AcdafFMqFFWQqBU6kj17VPMUda9mDK2CAb1Gzr8r5PY3';
export const EMERGENCY_CONFIG = '79rvB1y7Cjg1CzNa4aeKquVgjjic8p6GuxvcnhBcaXFU';
export const MAINNET_GENESIS = '5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d';
const allowedRaw = new AsyncLocalStorage();
const yes = v => /^(1|true|yes|on)$/i.test(String(v || '').trim());
export const emergencyDirectory = () => path.resolve(process.env.EMERGENCY_FEES_DIR || path.join(path.dirname(path.resolve(process.env.SOLANA_LAUNCHES_FILE || '.data/solana-launches.json')), 'emergency-fees'));
export const emergencyControlFile = () => path.join(emergencyDirectory(), 'control.json');

function control() {
  try {
    const c = JSON.parse(fs.readFileSync(emergencyControlFile(), 'utf8'));
    if (c.version !== 1 || c.destination !== EMERGENCY_DESTINATION || c.source !== EMERGENCY_SOURCE || c.active !== true) throw new Error('invalid emergency latch');
    return c;
  } catch (e) {
    if (e.code === 'ENOENT') return null;
    throw new Error(`EMERGENCY_FAIL_CLOSED: cannot read emergency latch: ${e.message}`);
  }
}
export function emergencyEnabled() {
  // A durable latch prevents a missed env variable on a later deploy from silently resuming old payouts.
  return Boolean(control()) || yes(process.env.EMERGENCY_FEES_ENABLED);
}
export function emergencySettings() {
  const active = emergencyEnabled();
  const destination = String(process.env.EMERGENCY_FEES_DESTINATION || EMERGENCY_DESTINATION).trim();
  if (active && destination !== EMERGENCY_DESTINATION) throw new Error('EMERGENCY_FAIL_CLOSED: destination differs from the approved wallet');
  const reserveText = String(process.env.EMERGENCY_FEES_SOL_RESERVE || '0.1').trim();
  if (!/^\d+(\.\d{1,9})?$/.test(reserveText)) throw new Error('EMERGENCY_FEES_SOL_RESERVE must be a nonnegative SOL decimal with at most 9 places');
  const [whole, fraction = ''] = reserveText.split('.');
  const reserveLamports = BigInt(whole) * 1_000_000_000n + BigInt(fraction.padEnd(9, '0'));
  if (reserveLamports < 20_000_000n) throw new Error('Emergency SOL reserve must be at least 0.02 SOL for fees and ATA rent');
  return { active, autoExecute: active && yes(process.env.EMERGENCY_FEES_AUTO_EXECUTE), source: EMERGENCY_SOURCE, destination: EMERGENCY_DESTINATION, reserveLamports, operatingFloorLamports: 5_000_000n, directory: emergencyDirectory(), latched: Boolean(control()) };
}
export function assertLegacyMoneyPath(label = 'legacy payout') {
  if (emergencyEnabled()) throw Object.assign(new Error(`EMERGENCY_FEES_ACTIVE: ${label} is disabled; use the emergency fee runner`), { statusCode: 503 });
}

const alphabet = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
export function encodeBase58(input) {
  const bytes = Buffer.from(input); let n = 0n;
  for (const b of bytes) n = n * 256n + BigInt(b);
  let out = ''; while (n) { out = alphabet[Number(n % 58n)] + out; n /= 58n; }
  for (const b of bytes) { if (b !== 0) break; out = '1' + out; }
  return out;
}
export function decodeBase58(text) {
  if (typeof text !== 'string' || text.length > 6000) throw new Error('Invalid base58 input');
  let n = 0n; for (const c of text) { const i = alphabet.indexOf(c); if (i < 0) throw new Error('Invalid base58 character'); n = n * 58n + BigInt(i); }
  const out = []; while (n) { out.push(Number(n & 255n)); n >>= 8n; }
  for (const c of text) { if (c !== '1') break; out.push(0); }
  return Buffer.from(out.reverse());
}
/** Read only the signer list from legacy/v0 wire transactions. Lookup-table keys cannot be signers. */
export function rawRequiredSigners(input) {
  const bytes = Buffer.from(input); let offset = 0;
  const short = () => { let value = 0, shift = 0; for (let i = 0; i < 3; i++) { if (offset >= bytes.length) throw new Error('Truncated transaction'); const b = bytes[offset++]; value |= (b & 127) << shift; if (!(b & 128)) return value; shift += 7; } throw new Error('Invalid shortvec'); };
  const signatures = short();
  if (signatures < 1 || signatures > 64) throw new Error('Invalid signature count');
  offset += signatures * 64;
  if (offset >= bytes.length) throw new Error('Truncated message');
  if (bytes[offset] & 128) { if (bytes[offset++] !== 128) throw new Error('Unsupported transaction version'); }
  if (offset + 3 >= bytes.length) throw new Error('Truncated message header');
  const required = bytes[offset]; offset += 3;
  const accounts = short();
  if (required !== signatures || required > accounts || accounts > 256 || offset + accounts * 32 + 32 > bytes.length) throw new Error('Invalid transaction accounts');
  return Array.from({ length: required }, (_, i) => encodeBase58(bytes.subarray(offset + i * 32, offset + (i + 1) * 32)));
}
const digest = bytes => createHash('sha256').update(Buffer.from(bytes)).digest('hex');
export function guardEmergencyRaw(input) {
  if (!emergencyEnabled()) return;
  emergencySettings(); // validate target even for RPC-proxied transactions
  const signers = rawRequiredSigners(input);
  if (signers.includes(EMERGENCY_SOURCE) && allowedRaw.getStore() !== digest(input)) {
    throw Object.assign(new Error('EMERGENCY_FEES_ACTIVE: a platform-signed transaction outside the journaled emergency runner was blocked'), { statusCode: 503 });
  }
}
/** Only authorizes these exact signed bytes in this async context, not other jobs/processes. */
export function withEmergencyRaw(input, callback) { return allowedRaw.run(digest(input), callback); }
export function guardEmergencyRpc(payload) {
  if (!emergencyEnabled()) return;
  for (const request of Array.isArray(payload) ? payload : [payload]) {
    if (request?.method !== 'sendTransaction') continue;
    const [text, options = {}] = request.params || [];
    if (typeof text !== 'string' || text.length > 6000) throw new Error('Invalid transaction payload');
    const encoding = options.encoding || 'base58';
    if (!['base58', 'base64'].includes(encoding)) throw new Error('Unsupported transaction encoding');
    guardEmergencyRaw(encoding === 'base58' ? decodeBase58(text) : Buffer.from(text, 'base64'));
  }
}
