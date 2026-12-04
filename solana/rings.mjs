// 🔒 SOLANA PRIVACY RINGS: Ember's keeper-side adapter for the Helius shielded pool (mainnet since 10 Nov 2026, program
// ring1GaLCuJnkUMVkX2JeZLTTX17wKsV4fZmPVzXANW, SDK @heliuslabs/spr).
//
// What the default Ring gives, and what it does not (docs.helius.dev/privacy, spec "Privacy Guarantee Matrix"):
//   • deposit from a public balance   → public: sender, amount, asset, recipient
//   • private transfer                → public: sender and recipient · PRIVATE: amount and asset
//   • withdrawal to a public balance  → public: sender, recipient, amount, asset
// So a module can hide HOW MUCH each wallet received, never THAT it received. Everything built on this file is honest about that.
//
// How Ember uses it. Every coin on a sealed module gets its own Ring identity (an ed25519 key derived from EMBER_RINGS_SEED and the
// pool, nothing stored, like the per-coin perp and predict wallets). The platform wallet deposits a round's pot into that identity
// (one public deposit, the round's commitment in its memo) and the identity pays the round out as private transfers, up to
// fifteen recipients per transaction. The platform wallet pays every network fee, so the identity never needs SOL of its own.
//
// A recipient must have a record in the on-chain user registry (regy3WAeRXMYuMYxr5iK3Bf9Arr3PcxGxyzAddbiqDQ): a private transfer to
// a Solana address resolves the recipient's shielded keys there. The holder creates the record once from the coin page.
//
// Money rules this file keeps: a transaction's signature is known BEFORE it is sent and the caller writes it down first; a send
// whose outcome is unknown is never rebuilt until the chain says it cannot land (signatureOutcome); nothing is ever sent to a
// blacklisted wallet or to a program address; with the emergency latch on, nothing is sent at all.
//
// Version 1 transactions. Every SDK builder returns a version 1 transaction (up to 4,096 bytes, live on mainnet since epoch 1035,
// 15 Sep 2026), which is what a proof-carrying transfer needs. They are signed with @solana/kit and go out through dbc.mjs
// sendRaw like every other keeper transaction (same rebroadcast, same confirmation, same emergency guard).
import fs from 'node:fs';
import path from 'node:path';
import { createHash, createHmac, hkdfSync } from 'node:crypto';
import { Keypair, PublicKey } from '@solana/web3.js';
import { atomicWrite, readJsonSafe } from './fsutil.mjs';

const yes = v => /^(1|true|yes|on)$/i.test(String(v ?? '').trim());
export const RING_PROGRAM_ID = 'ring1GaLCuJnkUMVkX2JeZLTTX17wKsV4fZmPVzXANW';
export const REGISTRY_PROGRAM_ID = 'regy3WAeRXMYuMYxr5iK3Bf9Arr3PcxGxyzAddbiqDQ';
export const RING_TREE = '777pvSGe5LaBd9nCczvE2FXEauiwtfGJ5XRpjKyniGor';
export const RING_SOL_INTERFACE = 'CiNmas621VuyofiDSrEPfTXHKrdZuB6jMKECyNiMpLXE';
export const REGISTRY_RECORD_SEED = 'zolana/registry/v0';
export const REGISTRY_RECORD_SIZE = 100;
/** The widest proof shape has sixteen outputs: fifteen payments and the sender's change. */
export const MAX_PAYMENTS_PER_TRANSFER = 15;
/** Helius credits (docs: 1,000 per proof, 10 per read). Only used to print what a round costs. */
export const RING_CREDITS = { proof: 1000, read: 10 };
export const RINGS_SDK = '@heliuslabs/spr';

export class RingsError extends Error { constructor(code, message, extra = {}) { super(message); this.name = 'RingsError'; this.code = code; Object.assign(this, extra); } }
/** The first error in a cause chain that carries `code` (the SDK wraps: WALLET_BUILD_TRANSFER ← WALLET_CREATE_TRANSFER ← WALLET_RECIPIENT_NOT_REGISTERED). */
export function findCause(e, code) { for (let cur = e, i = 0; cur && i < 8; cur = cur.cause, i++) if (cur.code === code) return cur; return null; }
/** A short, loggable line for any error of the SDK or of this file: the outer code, the innermost code, the message. */
export function ringsErrorText(e) { const codes = [e?.code, ...(Array.isArray(e?.causeCodes) ? e.causeCodes : [])].filter(Boolean); let inner = e; for (let i = 0; inner?.cause && i < 8; i++) inner = inner.cause; const msg = String(inner?.message || e?.message || e); return [...new Set([...codes, inner?.code].filter(Boolean))].join(' ← ') + (codes.includes(msg) || inner?.code === msg ? '' : ` ${msg}`).slice(0, 160); }

const dataDir = () => path.dirname(path.resolve(process.env.SOLANA_LAUNCHES_FILE || '.data/solana-launches.json'));
export const ringsDir = () => path.resolve(process.env.EMBER_RINGS_DIR || path.join(dataDir(), 'rings'));

/** The Helius key from the environment: EMBER_RINGS_RPC_URL, HELIUS_API_KEY, or any Helius URL already in the RPC pool. */
export function ringsRpcUrl() {
  const direct = String(process.env.EMBER_RINGS_RPC_URL || '').trim(); if (direct) return direct;
  const net = RINGS.network === 'devnet' ? 'devnet' : 'mainnet';
  const key = String(process.env.HELIUS_API_KEY || '').trim(); if (key) return `https://${net}.helius-rpc.com/?api-key=${key}`;
  for (const u of [String(process.env.SOLANA_RPC_URL || ''), ...String(process.env.SOLANA_RPC_URLS || '').split(',').map(x => x.split('|')[0])]) {
    try { if (/helius/i.test(u)) { const v = new URL(u.trim()).searchParams.get('api-key'); if (v) return `https://${net}.helius-rpc.com/?api-key=${v}`; } } catch {}
  }
  return '';
}
function masterKey() {
  const raw = String(process.env.EMBER_RINGS_SEED || '').trim(); if (!raw) return null;
  if (raw.length < 32) throw new RingsError('RINGS_SEED_WEAK', 'EMBER_RINGS_SEED must be at least 32 characters (64 hex characters recommended: openssl rand -hex 32)');
  return /^[0-9a-f]{64}$/i.test(raw) ? Buffer.from(raw, 'hex') : Buffer.from(raw, 'utf8');
}
/** Everything about the integration that depends on the environment, read at call time so an operator can flip it without a rebuild. */
export const RINGS = {
  get network() { return String(process.env.EMBER_RINGS_NETWORK || 'mainnet').trim().toLowerCase() === 'devnet' ? 'devnet' : 'mainnet'; },
  /** Real private transfers. Off by default: run `npm run rings:spike` with real money first, then set EMBER_RINGS_LIVE=1. */
  get live() { return yes(process.env.EMBER_RINGS_LIVE); },
  /** The in-memory Ring used by the tests, `npm run sealed:sim` and the demo server. Never moves money. */
  get sim() { return yes(process.env.EMBER_RINGS_SIM); },
  get seeded() { try { return Boolean(masterKey()); } catch { return false; } },
  get rpcUrl() { return ringsRpcUrl(); },
  get priorityLamports() { const n = Number(process.env.EMBER_RINGS_PRIORITY_LAMPORTS ?? 50_000); return Number.isFinite(n) && n >= 0 ? BigInt(Math.round(n)) : 50_000n; },
  get computeUnits() { const n = Number(process.env.EMBER_RINGS_COMPUTE_UNITS || 0); return n > 0 ? Math.min(1_400_000, Math.round(n)) : 0; },
  /** A coin can launch on a sealed module only when a round could really be paid: the simulator (tests, demo) or a live, seeded, keyed setup. */
  get enabled() { return this.sim || (this.live && this.seeded && Boolean(this.rpcUrl)); },
  why() { if (this.enabled) return ''; if (!this.live) return 'EMBER_RINGS_LIVE is not 1'; if (!this.seeded) return 'EMBER_RINGS_SEED is missing'; if (!this.rpcUrl) return 'no Helius API key (HELIUS_API_KEY or EMBER_RINGS_RPC_URL)'; return ''; },
};
/** What /api/solana/status shows. No secret, no URL with a key. */
export function ringsStatus() { let seedError = ''; try { masterKey(); } catch (e) { seedError = e.message; } return { enabled: RINGS.enabled, live: RINGS.live, sim: RINGS.sim, network: RINGS.network, seeded: RINGS.seeded, keyed: Boolean(RINGS.rpcUrl), program: RING_PROGRAM_ID, registry: REGISTRY_PROGRAM_ID, why: seedError || RINGS.why() }; }

// ---------------------------------------------------------------------------------------------------------------- derived keys
const SALT = Buffer.from('ember/rings/v1');
/** 32 bytes derived from the master seed for one purpose. Deterministic: whoever holds EMBER_RINGS_SEED recomputes every one of them. */
export function ringsDerive(info, length = 32) {
  const key = masterKey(); if (!key) throw new RingsError('RINGS_SEED_MISSING', 'EMBER_RINGS_SEED is missing: a sealed module cannot derive its Ring identity without it');
  return Buffer.from(hkdfSync('sha256', key, SALT, Buffer.from(String(info), 'utf8'), length));
}
const idCache = new Map();
/** A coin's own Ring identity: the Solana address that deposits to itself and sends every envelope. Derived, never stored. */
export function ringIdentity(pool) {
  const k = String(pool || ''); if (!k) throw new RingsError('RINGS_POOL_REQUIRED', 'ringIdentity needs a pool');
  let id = idCache.get(k); if (id) return id;
  const seed = ringsDerive(`coin:${k}`); const keypair = Keypair.fromSeed(seed);
  id = Object.freeze({ pool: k, seed: new Uint8Array(seed), keypair, address: keypair.publicKey.toBase58() });
  if (idCache.size > 5000) idCache.clear(); idCache.set(k, id); return id;
}

// ------------------------------------------------------------------------------------------------------------- user registry
const REGISTRY = new PublicKey(REGISTRY_PROGRAM_ID);
/** The record that maps a Solana address to its shielded keys: PDA of ["zolana/registry/v0", owner] under the registry program. */
export function registryAddress(owner) { return PublicKey.findProgramAddressSync([Buffer.from(REGISTRY_RECORD_SEED), new PublicKey(owner).toBuffer()], REGISTRY)[0]; }
/** Decode a registry record (100 bytes: version 1, owner 32, bump 1, nullifier key 32, viewing key 33, merge scheme 1). null when it is not one. */
export function decodeUserRecord(data, expectedOwner = '') {
  const b = data ? Buffer.from(data) : null; if (!b || b.length !== REGISTRY_RECORD_SIZE || b[0] !== 1) return null;
  const owner = new PublicKey(b.subarray(1, 33)).toBase58(); if (expectedOwner && owner !== String(expectedOwner)) return null;
  return { owner, bump: b[33], nullifierPublicKey: b.subarray(34, 66).toString('hex'), viewingPublicKey: b.subarray(66, 99).toString('hex'), mergeEncryption: b[99] };
}
// A record can never be closed (spec: "Once created, a record account is permanent"), so a wallet seen registered stays registered:
// positives are remembered for the life of the process, negatives for a minute (the holder may be signing the registration right now).
const regYes = new Set(); const regNo = new Map(); const REG_NEGATIVE_TTL_MS = 60_000;
export function forgetRegistryCache() { regYes.clear(); regNo.clear(); }
/** Which of `owners` have a registry record. One getMultipleAccounts per hundred wallets. Returns a Set of base58 owners. */
export async function registeredOwners(owners, { conn = null, fresh = false } = {}) {
  const list = [...new Set((owners || []).map(String).filter(Boolean))];
  if (RINGS.sim) return new Set(list.filter(o => SIM.registered.has(o)));
  const out = new Set(); const ask = []; const now = Date.now();
  for (const o of list) { if (regYes.has(o)) { out.add(o); continue; } if (!fresh && now - (regNo.get(o) || 0) < REG_NEGATIVE_TTL_MS) continue; ask.push(o); }
  if (!ask.length) return out;
  const c = conn || (await import('./dbc.mjs')).solanaConnection();
  for (let i = 0; i < ask.length; i += 100) {
    const chunk = ask.slice(i, i + 100); const infos = await c.getMultipleAccountsInfo(chunk.map(o => registryAddress(o)));
    chunk.forEach((o, j) => { const info = infos[j]; const rec = info && info.owner?.equals?.(REGISTRY) ? decodeUserRecord(info.data, o) : null; if (rec) { regYes.add(o); regNo.delete(o); out.add(o); } else regNo.set(o, now); });
  }
  if (regNo.size > 200_000) regNo.clear();
  return out;
}
export const isRegistered = async (owner, opts) => (await registeredOwners([owner], opts)).has(String(owner));

// ------------------------------------------------------------------------------------------------------------ recipient guard
/** Recipients a private transfer may go to: a real wallet (never a program address) that is not on the outbound blacklist and is not the sender. */
export async function payableRecipients(payments, { self = '' } = {}) {
  const { payable } = await import('./authorities.mjs'); const { isBlocked } = await import('./blacklist.mjs'); const ok = [], refused = [];
  for (const p of payments || []) { const owner = String(p?.owner || ''); let lamports = 0n; try { lamports = BigInt(p?.lamports ?? 0); } catch { lamports = 0n; }
    const why = !owner ? 'no-owner' : owner === self ? 'self' : !payable(owner) ? 'program-address' : isBlocked(owner) ? 'blacklisted' : lamports <= 0n ? 'zero' : '';
    if (why) refused.push({ owner, lamports, reason: why }); else ok.push({ owner, lamports }); }
  return { ok, refused };
}

// ------------------------------------------------------------------------------------------------------------- outcome lookup
/** What became of a signature we wrote down before sending. 'confirmed' (with its slot), 'failed' (on chain, nothing moved),
 *  'expired' (its blockhash is too old: it can never land) or 'pending' (still possible: do NOT rebuild). */
export async function signatureOutcome(signature, lastValidBlockHeight, { conn = null } = {}) {
  if (!signature) return { state: 'expired' };
  if (RINGS.sim) { const t = SIM.txs.get(signature); return t ? (t.failed ? { state: 'failed' } : { state: 'confirmed', slot: t.slot, finalized: true }) : { state: SIM.height > Number(lastValidBlockHeight || 0) ? 'expired' : 'pending' }; }
  const c = conn || (await import('./dbc.mjs')).solanaConnection();
  const st = (await c.getSignatureStatuses([signature], { searchTransactionHistory: true })).value[0];
  if (st) { if (st.err) return { state: 'failed', error: JSON.stringify(st.err) }; if (st.confirmationStatus === 'confirmed' || st.confirmationStatus === 'finalized') return { state: 'confirmed', slot: Number(st.slot || 0), finalized: st.confirmationStatus === 'finalized' }; return { state: 'pending' }; }
  const height = await c.getBlockHeight('confirmed'); const last = Number(lastValidBlockHeight || 0);
  if (last > 0 && height > last + 150) return { state: 'expired' };
  return { state: 'pending' };
}

// ------------------------------------------------------------------------------------------------------------------ live vault
let sdkPromise = null;
/** The SDK, loaded on first use so a server without the package (or without a Ring module) never pays for it. */
export async function loadRingsSdk() {
  sdkPromise ??= (async () => { try { const [spr, client, kit] = await Promise.all([import('@heliuslabs/spr'), import('@heliuslabs/spr/client'), import('@solana/kit')]); await spr.initializePoseidon(); return { spr, client, kit }; } catch (e) { sdkPromise = null; throw new RingsError('RINGS_SDK_MISSING', `cannot load ${RINGS_SDK} (npm install): ${String(e?.message || e).slice(0, 140)}`); } })();
  return sdkPromise;
}
const isLoopback = u => { try { return ['127.0.0.1', 'localhost', '[::1]'].includes(new URL(u).hostname); } catch { return false; } };
let clientPromise = null;
/** The one SDK client of this process (RPC, indexer, attested prover). Exported for solana/agent-private.mjs, which builds for wallets this server does not hold. */
export async function ringClient() {
  clientPromise ??= (async () => { const { spr, client } = await loadRingsSdk(); const url = RINGS.rpcUrl; if (!url) throw new RingsError('RINGS_NO_KEY', 'no Helius API key for the Privacy Rings API (HELIUS_API_KEY or EMBER_RINGS_RPC_URL)');
    // One Helius URL serves the Solana RPC, the indexer and the prover (docs: Endpoints). The prover runs in a Nitro enclave: the SDK attests it against the
    // network's signed policy and encrypts every proof request to it, so the plaintext amounts never reach Helius' own servers.
    // A loopback prover is the local development stack (`zolana dev start`: validator 8899, indexer 8784, prover 3001); the SDK itself only permits plaintext proving there.
    const indexerUrl = String(process.env.EMBER_RINGS_INDEXER_URL || '').trim(); const proverUrl = String(process.env.EMBER_RINGS_PROVER_URL || '').trim(); const local = isLoopback(proverUrl || url);
    return spr.createSprClient({ solanaRpcUrl: url, ...(indexerUrl ? { indexerUrl } : {}), ...(proverUrl ? { proverUrl } : {}), ...(local ? {} : { proverTee: client.SignedTeePolicy.forNetwork(RINGS.network) }), priorityFeeLamports: RINGS.priorityLamports, ...(RINGS.computeUnits ? { computeUnitLimit: RINGS.computeUnits } : {}) }); })().catch(e => { clientPromise = null; throw e; });
  return clientPromise;
}
export function resetRingsClient() { clientPromise = null; vaults.clear(); }

const walletFile = pool => path.join(ringsDir(), `${String(pool).replace(/[^A-Za-z0-9]/g, '')}.wallet`);
const lastValidOf = async (tx, conn) => { const v = tx?.lifetimeConstraint?.lastValidBlockHeight; if (v !== undefined && v !== null) return Number(v); return (await conn.getBlockHeight('confirmed')) + 150; };

class LiveVault {
  constructor(parts) { Object.assign(this, parts); }
  static async open(pool) {
    const { spr, kit } = await loadRingsSdk(); const client = await ringClient(); const id = ringIdentity(pool); const { platformKeypair } = await import('./dbc.mjs'); const platform = platformKeypair();
    const signer = await kit.createKeyPairSignerFromPrivateKeyBytes(id.seed); const payer = await kit.createKeyPairSignerFromPrivateKeyBytes(platform.secretKey.slice(0, 32));
    if (signer.address !== id.address || payer.address !== platform.publicKey.toBase58()) throw new RingsError('RINGS_KEY_MISMATCH', 'the kit signer does not match the web3.js key it was built from');
    const shielded = spr.ShieldedKeypair.fromKeypair(spr.SigningKey.fromEd25519Bytes(new Uint8Array(id.seed)));
    const keys = spr.LocalKeys.fromKeypair(shielded, client.proofService); const cipher = spr.walletSnapshotCipher(shielded); const file = walletFile(pool);
    // The synced wallet (the vault's own unspent notes) is kept sealed on disk, AES-256-GCM keyed from the identity, so a restart resumes from its cursors.
    const store = { load: async () => { try { return fs.readFileSync(file, 'utf8'); } catch { return undefined; } }, save: async snapshot => { atomicWrite(file, snapshot); } };
    let wallet; try { wallet = await spr.loadPersistedWallet({ store, cipher }); } catch { wallet = undefined; } /* a snapshot that fails to open (tampered, or another seed) is ignored: the first sync rescans */
    wallet ??= new spr.Wallet({ identity: shielded.shieldedAddress() });
    return new LiveVault({ pool: String(pool), address: id.address, platform: payer.address, spr, kit, client, signer, payer, shielded, keys, wallet, store, cipher });
  }
  async sync({ requireSlot = 0 } = {}) { const r = await this.spr.syncPersistedWallet({ client: this.client, wallet: this.wallet, keys: this.keys, store: this.store, cipher: this.cipher, ...(requireSlot ? { config: { requireSlot: BigInt(requireSlot) } } : {}) }); return r.report; }
  /** Private SOL the vault can spend now, in lamports, as of the last sync. */
  balance() { return BigInt(this.wallet.balance(this.spr.SOL_MINT).amount); }
  /** Build and sign the public deposit of a round's pot. The platform wallet funds it and pays the fee; `memo` (the round's commitment) rides in the deposit itself. */
  async prepareDeposit({ lamports, memo }) {
    const amount = BigInt(lamports); if (amount <= 0n) throw new RingsError('RINGS_AMOUNT', 'deposit must be positive');
    const tx = await this.spr.buildDepositTransaction({ client: this.client, feePayer: this.payer.address, recipient: this.shielded.shieldedAddress(), amount, ...(memo ? { memo: new Uint8Array(memo) } : {}) });
    return this.#signed(tx, [this.payer], { kind: 'deposit', lamports: amount });
  }
  /** Build and sign ONE private transfer paying up to fifteen recipients. The proof is requested here (1,000 Helius credits); nothing is sent yet. */
  async preparePayMany(payments) {
    if (!Array.isArray(payments) || payments.length < 1 || payments.length > MAX_PAYMENTS_PER_TRANSFER) throw new RingsError('RINGS_PAYMENT_COUNT', `a private transfer pays 1 to ${MAX_PAYMENTS_PER_TRANSFER} recipients, got ${payments?.length ?? 0}`);
    const { ok, refused } = await payableRecipients(payments, { self: this.address }); if (refused.length) throw new RingsError('RINGS_RECIPIENT_REFUSED', `refused recipients: ${refused.map(r => `${r.owner.slice(0, 6)}… ${r.reason}`).join(', ')}`, { refused });
    const total = ok.reduce((a, p) => a + p.lamports, 0n); if (this.balance() < total) throw new RingsError('RINGS_INSUFFICIENT', `the vault holds ${this.balance()} lamports privately, the batch needs ${total}`, { have: this.balance().toString(), need: total.toString() });
    const args = { client: this.client, wallet: this.wallet, keys: this.keys, feePayer: this.payer.address };
    const tx = ok.length === 1 ? await this.spr.buildTransferTransaction({ ...args, recipient: this.kit.address(ok[0].owner), amount: ok[0].lamports }) : await this.spr.buildMultiTransferTransaction({ ...args, payments: ok.map(p => ({ recipient: this.kit.address(p.owner), amount: p.lamports })) });
    return this.#signed(tx, [this.payer, this.signer], { kind: 'transfer', lamports: total, recipients: ok.length });
  }
  /** Write THIS identity's record in the Ring's registry, so it can receive private transfers. A coin's vault never needs one (it only sends); the spike's test
   *  recipient does. The platform wallet pays the rent of the 100-byte record, which is permanent. Resolves null when the record is already there. */
  async prepareRegistration() {
    const tx = await this.spr.buildRegistrationTransaction({ client: this.client, owner: this.signer.address, address: this.shielded.shieldedAddress(), payer: this.payer.address });
    return tx ? this.#signed(tx, [this.payer, this.signer], { kind: 'registration', lamports: 0n }) : null;
  }
  /** Rescue path for an operator: everything the vault holds privately, back to a public wallet. */
  async prepareWithdraw({ to, lamports }) {
    const amount = BigInt(lamports); const tx = await this.spr.buildWithdrawalTransaction({ client: this.client, wallet: this.wallet, keys: this.keys, feePayer: this.payer.address, recipient: this.kit.address(String(to)), amount });
    return this.#signed(tx, [this.payer, this.signer], { kind: 'withdrawal', lamports: amount });
  }
  async #signed(tx, signers, meta) {
    const { solanaConnection } = await import('./dbc.mjs'); const lastValidBlockHeight = await lastValidOf(tx, solanaConnection());
    const signed = await this.kit.signTransactionWithSigners(signers, tx); const signature = this.kit.getSignatureFromTransaction(signed); const wire = this.kit.getBase64EncodedWireTransaction(signed);
    return { ...meta, signature: String(signature), wire, bytes: Buffer.from(wire, 'base64').length, lastValidBlockHeight };
  }
  /** Send what a prepare* built. Resolves with the slot once confirmed. On an error, `landed` says what is known: false = it cannot have moved
   *  anything (failed on chain or expired), null = unknown (look it up with signatureOutcome before doing anything else). */
  async submit(prepared) {
    const { emergencyEnabled } = await import('./emergency-policy.mjs'); if (emergencyEnabled()) throw new RingsError('RINGS_EMERGENCY', 'EMERGENCY_FEES_ACTIVE: Privacy Rings payouts are disabled while the emergency latch is on', { landed: false });
    const { sendRaw, solanaConnection } = await import('./dbc.mjs');
    await sendRaw(Buffer.from(prepared.wire, 'base64'), { lastValidBlockHeight: prepared.lastValidBlockHeight });
    const st = (await solanaConnection().getSignatureStatuses([prepared.signature], { searchTransactionHistory: false })).value[0];
    return { signature: prepared.signature, slot: Number(st?.slot || 0) };
  }
}

// ------------------------------------------------------------------------------------------------------------------- simulator
/** An in-memory Ring with the same surface as the live vault. Used by the tests, `npm run sealed:sim` and the demo server (EMBER_RINGS_SIM=1).
 *  It keeps the amounts it "hides" so a test can check conservation; nothing here touches a network. */
export const SIM = { registered: new Set(), balances: new Map(), vaults: new Map(), txs: new Map(), height: 1000, slot: 5000, seq: 0, fail: null, log: [] };
export function resetRingSim() { SIM.registered.clear(); SIM.balances.clear(); SIM.vaults.clear(); SIM.txs.clear(); SIM.height = 1000; SIM.slot = 5000; SIM.seq = 0; SIM.fail = null; SIM.log.length = 0; }
export const simRegister = (...owners) => { for (const o of owners.flat()) SIM.registered.add(String(o)); };
export const simBalanceOf = owner => SIM.balances.get(String(owner)) || 0n;
/** Arm one failure: { op: 'deposit' | 'transfer', when: 'before' (nothing sent) | 'unknown' (sent, landed, but the send reports a timeout) | 'lost' (sent, never lands) }. */
export const simFailNext = spec => { SIM.fail = spec ? { ...spec } : null; };
const simSig = (pool, n) => { const A = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz'; const h = createHash('sha512').update(`sim:${pool}:${n}`).digest(); let s = ''; for (let i = 0; i < 64; i++) s += A[h[i] % 58]; return s; };
class SimVault {
  constructor(pool) { this.pool = String(pool); this.address = ringIdentityOrSim(pool); this.platform = 'SimPLatform1111111111111111111111111111111'; if (!SIM.vaults.has(this.pool)) SIM.vaults.set(this.pool, { synced: 0n, chain: 0n }); }
  static async open(pool) { return new SimVault(pool); }
  get #v() { return SIM.vaults.get(this.pool); }
  async sync() { this.#v.synced = this.#v.chain; return { ok: true }; }
  balance() { return this.#v.synced; }
  #prep(meta) { const signature = simSig(this.pool, ++SIM.seq); return { ...meta, signature, wire: Buffer.from(JSON.stringify({ sim: true, ...meta, lamports: meta.lamports.toString(), payments: meta.payments?.map(p => ({ owner: p.owner, lamports: p.lamports.toString() })) })).toString('base64'), bytes: 400, lastValidBlockHeight: SIM.height + 150 }; }
  async prepareDeposit({ lamports, memo }) { const amount = BigInt(lamports); if (amount <= 0n) throw new RingsError('RINGS_AMOUNT', 'deposit must be positive'); return this.#prep({ kind: 'deposit', lamports: amount, memo: memo ? Buffer.from(memo).toString('hex') : '' }); }
  async preparePayMany(payments) {
    if (!Array.isArray(payments) || payments.length < 1 || payments.length > MAX_PAYMENTS_PER_TRANSFER) throw new RingsError('RINGS_PAYMENT_COUNT', `a private transfer pays 1 to ${MAX_PAYMENTS_PER_TRANSFER} recipients, got ${payments?.length ?? 0}`);
    const ok = payments.map(p => ({ owner: String(p.owner), lamports: BigInt(p.lamports) })); if (ok.some(p => p.lamports <= 0n)) throw new RingsError('RINGS_AMOUNT', 'every payment must be positive');
    // the SDK resolves each recipient in the registry and rejects with the first one that has no record, wrapped twice: the same shape here
    const missing = ok.find(p => !SIM.registered.has(p.owner)); if (missing) throw new RingsError('WALLET_BUILD_TRANSFER', 'WALLET_BUILD_TRANSFER', { cause: new RingsError('WALLET_CREATE_TRANSFER', 'WALLET_CREATE_TRANSFER', { cause: new RingsError('WALLET_RECIPIENT_NOT_REGISTERED', 'WALLET_RECIPIENT_NOT_REGISTERED', { details: { recipient: missing.owner } }) }) });
    const total = ok.reduce((a, p) => a + p.lamports, 0n); if (this.balance() < total) throw new RingsError('RINGS_INSUFFICIENT', `the vault holds ${this.balance()} lamports privately, the batch needs ${total}`);
    return this.#prep({ kind: 'transfer', lamports: total, recipients: ok.length, payments: ok });
  }
  async prepareWithdraw({ to, lamports }) { return this.#prep({ kind: 'withdrawal', lamports: BigInt(lamports), to: String(to) }); }
  async submit(given) {
    // like the live vault, only the signed bytes are needed: everything else is read back from them
    const meta = JSON.parse(Buffer.from(given.wire, 'base64').toString('utf8')); const prepared = { ...given, kind: meta.kind, lamports: BigInt(meta.lamports), payments: (meta.payments || []).map(p => ({ owner: p.owner, lamports: BigInt(p.lamports) })) };
    const f = SIM.fail && SIM.fail.op === prepared.kind ? SIM.fail : null; if (f) SIM.fail = null;
    if (f?.when === 'before') throw Object.assign(new Error('sim: transaction failed before it was sent'), { landed: false });
    if (f?.when === 'lost') { SIM.height += 400; throw Object.assign(new Error('sim: confirmation timed out'), { landed: null }); }
    const slot = ++SIM.slot; SIM.height += 2; const v = this.#v;
    if (prepared.kind === 'deposit') v.chain += prepared.lamports;
    else if (prepared.kind === 'transfer') { if (v.chain < prepared.lamports) { SIM.txs.set(prepared.signature, { slot, failed: true }); throw Object.assign(new Error('sim: transaction failed: insufficient private balance'), { landed: false }); } v.chain -= prepared.lamports; for (const p of prepared.payments) SIM.balances.set(p.owner, (SIM.balances.get(p.owner) || 0n) + p.lamports); }
    else if (prepared.kind === 'withdrawal') v.chain -= prepared.lamports;
    SIM.txs.set(prepared.signature, { slot, failed: false, kind: prepared.kind, lamports: prepared.lamports, payments: prepared.payments || [] }); SIM.log.push({ pool: this.pool, kind: prepared.kind, signature: prepared.signature, slot, lamports: prepared.lamports, recipients: prepared.payments?.map(p => p.owner) || [], memo: meta.memo || '' });
    if (f?.when === 'unknown') throw Object.assign(new Error('sim: confirmation timed out'), { landed: null });
    return { signature: prepared.signature, slot };
  }
}
const ringIdentityOrSim = pool => { try { return ringIdentity(pool).address; } catch { return `Sim${createHmac('sha256', 'sim').update(String(pool)).digest('hex').slice(0, 40)}`; } };

const vaults = new Map();
/** The vault of one coin: live when Rings are live, the simulator under EMBER_RINGS_SIM. One instance per pool per process (its wallet state is single-writer). */
export async function openVault(pool) {
  const k = String(pool); if (vaults.has(k)) return vaults.get(k);
  if (RINGS.sim) { if (process.env.NODE_ENV === 'production' && !yes(process.env.SOLANA_DEMO)) throw new RingsError('RINGS_SIM_IN_PRODUCTION', 'EMBER_RINGS_SIM is the test Ring: it never pays anyone and must not run on a production server'); const v = await SimVault.open(k); vaults.set(k, v); return v; }
  if (!RINGS.enabled) throw new RingsError('RINGS_OFF', `Privacy Rings are not switched on: ${RINGS.why()}`);
  const p = LiveVault.open(k); vaults.set(k, p); try { const v = await p; vaults.set(k, v); return v; } catch (e) { vaults.delete(k); throw e; }
}
/** The vault's public address without opening it (shown on the coin page: every envelope is sent from it). '' when no seed is configured. */
export function vaultAddress(pool) { try { return RINGS.sim && !RINGS.seeded ? ringIdentityOrSim(pool) : ringIdentity(pool).address; } catch { return ''; } }
