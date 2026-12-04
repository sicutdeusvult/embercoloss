// 🕶 PRIVATE BALANCES FOR AGENTS: Solana Privacy Rings from a wallet PayBox holds.
//
// The PayBox plugin's `ember_private_*` tools let an agent keep a private balance for the user's own wallet in the Ring (Helius, mainnet since
// 10 Nov 2026, the same pool Red Packet and Blackout pay into): join it, deposit SOL or a token, send it privately to another member, withdraw,
// and swap out of it and back. Every transaction that moves the user's money is signed by the user's wallet in PayBox and by nobody else.
//
// WHAT THE CHAIN SEES (the default Ring is confidential, not anonymous; docs.helius.dev/privacy, the spec's Privacy Guarantee Matrix):
//   join       public: this wallet now has a Ring record (permanent)
//   deposit    public: sender, amount, token
//   send       public: sender and recipient · PRIVATE: amount and token
//   withdraw   public: sender, recipient, amount, token
//   merge      public: that the wallet merged some notes · PRIVATE: their amounts
// So a private send hides HOW MUCH and WHAT, never THAT. Every answer of this file says so.
//
// TWO CONSTRAINTS decide the design, and both were measured against the real SDK (tests/agent-private.test.mjs):
//
// 1. PayBox signs LEGACY transactions only: one proposal is one legacy/v0 transaction of at most 1,232 bytes whose only signer is the fee payer
//    (developer.paybox.sh/requirements.md). The Rings SDK compiles everything to VERSION 1 (4,096 bytes). The Ring program does not look at the
//    envelope, so the SDK's instructions are re-compiled here into a legacy message with the compute budget as instructions (`toLegacy`). With the
//    wallet as its own fee payer a private transfer that spends up to FIVE notes fits (939 bytes for one note, 66 more per note; FOUR when the
//    notes are spent whole, because a transfer with no change back is 31 bytes longer); a wallet-paid merge fits EIGHT notes. `legacySize` is that
//    arithmetic; a balance spread over more notes is merged first, by the wallet (one more approval) or, when the operator turns it on, by the
//    platform wallet as the Ring's merge service (a merge cannot move value to anyone else).
//
// 2. PayBox's wallet cannot hand out the Ring's key-derivation signature: that needs a raw signature over the SDK's off-chain message, outside the
//    plugin contract, from a wallet whose signatures may not be reproducible (MPC). So the wallet's two PRIVACY keys (nullifier and viewing) are
//    derived HERE, from EMBER_RINGS_SEED and the wallet address, exactly as a coin's vault keys are. The SPENDING key stays the wallet's own:
//    the Ring checks the owner's Ed25519 signature on every spend ("required to spend but does not authorize a spend", spec, Nullifier Key).
//    What that means, stated plainly: Ember can READ a private balance opened here and builds every transaction on it; it cannot PAY anyone from it
//    (with merging on, which the join sets, it can merge the wallet's notes into one note of the same wallet). It is privacy from the public, not
//    from the operator. The Ring record is permanent and its nullifier key never rotates, so a wallet that joins here spends its private balance
//    through Ember (or with its keys, which the operator can print: `npm run private:spike -- --keys <wallet>`), and a lost seed strands it.
//
// WHO MAY ASK. Reading a balance or building a spend costs Helius credits and reveals amounts, so it needs a SESSION: a token issued after the
// wallet signed a transaction whose memo commits to a secret only the caller holds (`claim`). The join and every deposit carry that memo, so they
// open a session for free; otherwise `prepareUnlock` proposes a memo-only transaction. No message signature is ever asked for: a plugin can only
// propose transactions. The token is an HMAC under a key derived from the seed, so nothing is stored.
//
// A spend is a JOB: syncing, proving (the attested enclave, 1,000 credits) and simulating take longer than one plugin call may, so `prepare*`
// answers with a job id at once and `collect` hands the finished transaction over. A proof is good while its tree roots are in the Ring's history
// (500 slots with updates), so a proposal expires EMBER_AGENT_PRIVATE_PROOF_TTL_S after its proof.
//
// Env (docs/private-agent.md has the table): EMBER_AGENT_PRIVATE=1 is the switch (off by default; it needs EMBER_RINGS_SEED and a Helius key,
// not EMBER_RINGS_LIVE). Nothing here ran against mainnet from the build environment: `npm run private:spike` walks the live path first.
import fs from 'node:fs';
import path from 'node:path';
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { PublicKey, Transaction, TransactionInstruction, VersionedTransaction } from '@solana/web3.js';
import { atomicWrite } from './fsutil.mjs';
import { RINGS, RING_PROGRAM_ID, REGISTRY_PROGRAM_ID, RING_TREE, RINGS_SDK, RING_CREDITS, findCause, ringsDerive, ringsDir, ringsErrorText, loadRingsSdk, ringClient, registryAddress, decodeUserRecord } from './rings.mjs';
import { AGENT, MEMO_PROGRAM, PLACEHOLDER_BLOCKHASH, WSOL, toRaw, fromRaw } from './agent-launch.mjs';

const yes = v => /^(1|true|yes|on)$/i.test(String(v ?? '').trim());
const envNum = (name, dflt, lo, hi) => { const raw = String(process.env[name] ?? '').trim(); const v = Number(raw); return raw !== '' && Number.isFinite(v) ? Math.max(lo, Math.min(hi, v)) : dflt; };
const isPubkey = s => { try { new PublicKey(String(s)); return /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(String(s)); } catch { return false; } };
const hex = b => Buffer.from(b).toString('hex');
const timeout = (p, ms, what) => Promise.race([p, new Promise((_, rej) => { const t = setTimeout(() => rej(new Error(`${what} took over ${ms / 1000} s`)), ms); t.unref?.(); })]);
const short = w => `${String(w).slice(0, 6)}…`;
const COMPUTE_BUDGET = 'ComputeBudget111111111111111111111111111111', SYSTEM_PROGRAM = '11111111111111111111111111111111', ATA_PROGRAM = 'ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL';
/** What one PayBox proposal carries: a legacy (or v0) transaction of at most this many bytes, one signer. */
export const LEGACY_LIMIT = 1232;
export const USER_RECORD_BYTES = 100;

export class PrivateError extends Error { constructor(code, message, { status = 400, ...extra } = {}) { super(message); this.name = 'PrivateError'; this.code = code; this.status = status; Object.assign(this, extra); } }
const refuse = (code, message, extra) => new PrivateError(code, message, extra);

// ---------------------------------------------------------------- the dependencies, swappable for tests
export const _deps = {
  now: () => Math.floor(Date.now() / 1000),
  conn: async () => (await import('./dbc.mjs')).solanaConnection(),
  tokens: () => import('./agent-tokens.mjs'),
  platform: async () => (await import('./dbc.mjs')).platformKeypair(),
  platformAddress: async () => (await import('./dbc.mjs')).platformPubkey().toBase58(),
  sendRaw: async (bytes, opts) => (await import('./dbc.mjs')).sendRaw(bytes, opts),
  emergency: async () => (await import('./emergency-policy.mjs')).emergencyEnabled(),
  guards: async () => { const [{ payable }, { isBlocked }] = await Promise.all([import('./authorities.mjs'), import('./blacklist.mjs')]); return { payable, isBlocked }; },
  simulate: true,
};

// ---------------------------------------------------------------- the switch and the numbers
/** The plugin refuses a fee above this too (paybox-plugin/src/paybox.ts), so a wrong setting cannot cost a user more. */
export const MAX_FEE_LAMPORTS = 5_000_000;
export const PRIVATE = {
  /** The operator's switch. Off by default: walk the live path with `npm run private:spike` first. `1` is on. `exit` is the way OUT of the feature: nothing new comes in
   *  (no join, deposit, private send or swap), and every wallet can still open a session, read its balance, merge its notes and withdraw. A private balance cannot be
   *  spent without the keys derived here, so the switch must never be the thing that traps one: wind down with `exit`, not with `0`. */
  get mode() { const v = String(process.env.EMBER_AGENT_PRIVATE ?? '').trim().toLowerCase(); return yes(v) ? 'on' : v === 'exit' ? 'exit' : 'off'; },
  get on() { return this.mode !== 'off'; },
  get exitOnly() { return this.mode === 'exit'; },
  get enabled() { return this.on && !RINGS.sim && RINGS.seeded && Boolean(RINGS.rpcUrl); },
  why() { if (this.enabled) return ''; if (!this.on) return 'EMBER_AGENT_PRIVATE is not 1'; if (RINGS.sim) return 'EMBER_RINGS_SIM is the test Ring'; if (!RINGS.seeded) return 'EMBER_RINGS_SEED is missing'; return 'no Helius API key (HELIUS_API_KEY or EMBER_RINGS_RPC_URL)'; },
  get sessionS() { return Math.round(envNum('EMBER_AGENT_PRIVATE_SESSION_HOURS', 12, 1, 72) * 3600); },
  /** How old the wallet's memo transaction may be when it is traded for a session. */
  get claimMaxAgeS() { return Math.round(envNum('EMBER_AGENT_PRIVATE_CLAIM_MINUTES', 15, 2, 60) * 60); },
  /** How long after its proof a transaction is offered for signing. Two things bound it: the Ring keeps the roots of the last 500 slots with updates (200 s at the busiest),
   *  and the SDK holds a build's notes for 120 s. Under 120, a second build can never pick the notes of a proposal that is still waiting for its signature. */
  get proofTtlS() { return Math.round(envNum('EMBER_AGENT_PRIVATE_PROOF_TTL_S', 115, 60, 240)); },
  get priorityMicroLamports() { return Math.round(envNum('EMBER_AGENT_PRIVATE_PRIORITY_MICROLAMPORTS', envNum('SOLANA_PRIORITY_FEE_MICROLAMPORTS', 100_000, 0, 5_000_000), 0, 5_000_000)); },
  /** Ember's flat fee on a private send or a withdrawal, as one public SOL transfer in the same transaction. 0 (the default) adds nothing. */
  get feeLamports() { return BigInt(Math.round(envNum('EMBER_AGENT_PRIVATE_FEE_LAMPORTS', 0, 0, MAX_FEE_LAMPORTS))); },
  async feeWallet() { const w = String(process.env.EMBER_AGENT_PRIVATE_FEE_WALLET || '').trim(); if (w) { if (!isPubkey(w)) throw refuse('CONFIG', 'EMBER_AGENT_PRIVATE_FEE_WALLET is not a Solana address', { status: 500 }); return w; } return _deps.platformAddress(); },
  /** Public SOL a deposit must leave behind: every private transaction is paid for from the public balance. */
  get solReserveLamports() { return BigInt(Math.round(envNum('EMBER_AGENT_PRIVATE_SOL_RESERVE', 0.005, 0, 1) * 1e9)); },
  get minDepositLamports() { return BigInt(Math.round(envNum('EMBER_AGENT_PRIVATE_MIN_DEPOSIT_SOL', 0.001, 0, 10) * 1e9)); },
  /** The platform wallet as the Ring's merge service: it pays for merging a wallet's notes when a spend needs more than one transaction carries. Off by default. */
  get platformMerge() { return yes(process.env.EMBER_AGENT_PRIVATE_MERGE); },
  get proofsPerWallet() { return Math.round(envNum('EMBER_AGENT_PRIVATE_PROOFS_PER_WALLET', 12, 0, 10_000)); },
  get proofsPerDay() { return Math.round(envNum('EMBER_AGENT_PRIVATE_PROOFS_PER_DAY', 300, 0, 1_000_000)); },
  get readsPerWallet() { return Math.round(envNum('EMBER_AGENT_PRIVATE_READS_PER_WALLET', 300, 0, 100_000)); },
  get readsPerDay() { return Math.round(envNum('EMBER_AGENT_PRIVATE_READS_PER_DAY', 30_000, 0, 10_000_000)); },
  get mergesPerWallet() { return Math.round(envNum('EMBER_AGENT_PRIVATE_MERGES_PER_WALLET', 2, 0, 1000)); },
  get mergesPerDay() { return Math.round(envNum('EMBER_AGENT_PRIVATE_MERGES_PER_DAY', 50, 0, 100_000)); },
  /** Withdrawals and merges a wallet may always prepare in a day, whatever the two ceilings say. See the budgets below. */
  get exitsPerWallet() { return Math.round(envNum('EMBER_AGENT_PRIVATE_EXITS_PER_WALLET', 4, 0, 100)); },
  maxJobs: 8, jobKeepS: 600, syncFreshMs: 4000,
  /** How long a `prepare*` call waits for its own job before it answers "preparing": most refusals, and a fast proof, come back in the first answer. */
  answerWaitMs: 2500,
};
const assertOn = () => { if (!PRIVATE.enabled) throw refuse('PRIVATE_OFF', `Private balances are not switched on on this server: ${PRIVATE.why()}`, { status: 503 }); };
const EXIT_WORDS = 'The private balance can still be read and withdrawn (ember_private_balance, ember_private_withdraw; ember_private_consolidate when it is spread over many notes).';
/** For everything that brings money IN or moves it on inside the Ring (join, deposit, private send, swap). The way out (session, balance, merge, withdrawal) only needs `assertOn`:
 *  winding down and the emergency latch stop new business, never a wallet taking its own money out. */
async function assertOpen() {
  assertOn(); if (PRIVATE.exitOnly) throw refuse('EXIT_ONLY', `Private balances are being wound down on this server: no new joins, deposits, private sends or swaps. ${EXIT_WORDS}`, { status: 503 });
  if (await _deps.emergency()) throw refuse('EMERGENCY', `Private balances take nothing new while the emergency latch is on. ${EXIT_WORDS}`, { status: 503 });
}

// ---------------------------------------------------------------- what fits a legacy transaction
// Measured with @heliuslabs/spr 0.9.0-alpha, the wallet as fee payer and only signer, both compute budget instructions present. The test pins
// every row against a transaction the SDK really builds, so a release that moves a byte fails there, not at a user's signature.
const SIZE = { transfer: [873, 66], withdrawSol: [885, 66], withdrawSpl: [1059, 66], merge: [708, 65] };
const OTHER_RECIPIENT_BYTES = 32, FEE_BYTES = 49, NO_CHANGE_BYTES = 31;
/** Bytes of the legacy transaction for `notes` spent notes. `other`: a withdrawal to a wallet that is not the sender. `fee`: Ember's fee transfer rides along.
 *  `exact`: a private transfer whose notes add up to the amount, so no change comes back: the SDK pads the second output slot, and a padded slot is 31 bytes
 *  longer than a change output (a withdrawal always keeps its change slot, so it is the same size either way). */
export function legacySize(kind, notes, { other = false, fee = false, exact = false } = {}) { const [base, per] = SIZE[kind] || []; if (!base) throw new Error(`legacySize: unknown kind ${kind}`); return base + per * notes + (other && kind !== 'transfer' && kind !== 'merge' ? OTHER_RECIPIENT_BYTES : 0) + (fee && kind !== 'merge' ? FEE_BYTES : 0) + (exact && kind === 'transfer' ? NO_CHANGE_BYTES : 0); }
/** How many notes one proposal of this kind can spend. */
export function maxNotes(kind, opts = {}) { let k = 0; while (legacySize(kind, k + 1, opts) <= LEGACY_LIMIT) k++; return k; }
/**
 * Largest first, as the SDK selects: how many notes cover `amount`, and whether one transaction carries them. `limit` notes fit when change comes back,
 * `limitExact` when the notes are spent whole. `maxNow` is what the `limitExact` largest hold together: what the amount `max` moves in one transaction,
 * with nothing left of those notes (an amount between that and the `limit` largest still fits, with change).
 */
export function planSpend(amounts, amount, limit, limitExact = limit) {
  const sorted = [...amounts].filter(a => a > 0n).sort((a, b) => (a < b ? 1 : a > b ? -1 : 0)); const top = n => sorted.slice(0, n).reduce((s, a) => s + a, 0n);
  let need = 0, sum = 0n; for (const a of sorted) { if (sum >= amount) break; sum += a; need++; }
  const covered = sum >= amount; const exact = covered && sum === amount;
  return { covered, need, exact, total: top(sorted.length), maxNow: top(limitExact), notes: sorted.length, fits: covered && need <= (exact ? limitExact : limit) };
}

// ---------------------------------------------------------------- budgets: what this feature may spend of the server's Helius credits, per UTC day
// Two ceilings, one per wallet and one for the server, on proofs (1,000 credits each), balance reads and platform-paid merges. And one floor: a balance joined here cannot be
// spent anywhere else, so a wallet's first withdrawals and merges of the day (EMBER_AGENT_PRIVATE_EXITS_PER_WALLET, 4) and its first few reads are outside both ceilings.
// Whatever other wallets do, and however the ceilings are set, the way out is still there. The read a spend needs to pick its notes is part of that spend, not a read.
const spent = { day: 0, proofs: 0, reads: 0, merges: 0, by: new Map() };
const today = () => Math.floor(_deps.now() / 86_400);
const tooMany = msg => refuse('BUDGET', msg, { status: 429 });
const READS_ALWAYS = 10;
function spend(wallet, kind, { exit = false } = {}) {
  const day = today(); if (spent.day !== day) { spent.day = day; spent.proofs = 0; spent.reads = 0; spent.merges = 0; spent.by.clear(); }
  let mine = spent.by.get(wallet); if (!mine) { if (spent.by.size >= 50_000) spent.by.delete(spent.by.keys().next().value); mine = { proofs: 0, reads: 0, merges: 0, exits: 0 }; spent.by.set(wallet, mine); }
  if (kind === 'proof') {
    if (!(exit && mine.exits < PRIVATE.exitsPerWallet)) { if (mine.proofs + 1 > PRIVATE.proofsPerWallet) throw tooMany(`This wallet has used its private transactions for today on this server. Try again tomorrow; the private balance is safe where it is${exit ? '' : ', and it can still be withdrawn today (ember_private_withdraw)'}.`); if (spent.proofs + 1 > PRIVATE.proofsPerDay) throw tooMany(`The private-balance prover is at its daily limit on this server. Try again tomorrow${exit ? '' : '; a withdrawal still works today (ember_private_withdraw)'}.`); }
    mine.proofs++; spent.proofs++; if (exit) mine.exits++;
  }
  else if (kind === 'merge') { if (mine.merges + 1 > PRIVATE.mergesPerWallet || spent.merges + 1 > PRIVATE.mergesPerDay) throw tooMany('The merges this server pays for are used up for today.'); mine.merges++; spent.merges++; }
  else { if (mine.reads >= READS_ALWAYS) { if (mine.reads + 1 > PRIVATE.readsPerWallet) throw tooMany('This wallet has read its private balance too often today on this server. Try again tomorrow.'); if (spent.reads + 1 > PRIVATE.readsPerDay) throw tooMany('The private-balance service is at its daily limit on this server. Try again tomorrow.'); } mine.reads++; spent.reads++; }
}
/** A new day, for the tests: every counter starts over at the next spend. */
export const _resetBudgets = () => { spent.day = 0; };
/** What was counted for work that never happened (the prover was down, the build threw) goes back on the allowance: the wallet did nothing wrong. */
function unspend(wallet, kind, { exit = false } = {}) { if (spent.day !== today()) return; const mine = spent.by.get(wallet); if (!mine) return; if (kind === 'proof' && mine.proofs > 0) { mine.proofs--; spent.proofs = Math.max(0, spent.proofs - 1); if (exit && mine.exits > 0) mine.exits--; } if (kind === 'merge' && mine.merges > 0) { mine.merges--; spent.merges = Math.max(0, spent.merges - 1); } }
/** For the operator (the spike prints it, the server logs nothing of it): never served over HTTP, where it would tell anyone how busy the feature is. */
export const budgetStats = () => { const fresh = spent.day === today(); return { proofsToday: fresh ? spent.proofs : 0, proofsPerDay: PRIVATE.proofsPerDay, readsToday: fresh ? spent.reads : 0, readsPerDay: PRIVATE.readsPerDay, mergesToday: fresh ? spent.merges : 0, wallets: fresh ? spent.by.size : 0 }; };

// ---------------------------------------------------------------- the wallet's Ring keys, derived here; its record on chain
const keyCache = new Map();
/** The shielded address and the privacy roles of `wallet`: the owner is the wallet's own key (only it can spend), the nullifier and viewing keys come from EMBER_RINGS_SEED. */
export async function agentKeys(wallet) {
  const k = String(wallet); const hit = keyCache.get(k); if (hit) return hit;
  const { spr } = await loadRingsSdk(); const client = await ringClient();
  const nullifier = spr.NullifierKey.fromSecret(new Uint8Array(ringsDerive(`agent:${k}:nullifier`, 31))); const viewing = spr.ViewingKey.fromBytes(new Uint8Array(ringsDerive(`agent:${k}:viewing`, 32)));
  try {
    const address = spr.ShieldedAddress.fromPublicKeys(spr.ShieldedPublicKey.fromEd25519(new PublicKey(k).toBytes()), nullifier.publicKey(), viewing.publicKey());
    const out = Object.freeze({ wallet: k, address, keys: spr.LocalKeys.fromKeys({ address, viewingKeys: [viewing], nullifierKey: nullifier }, client.proofService), nullifierPublicKey: hex(address.nullifierPublicKey), viewingPublicKey: hex(address.viewingPublicKey.toBytes()) });
    if (keyCache.size >= 2000) keyCache.delete(keyCache.keys().next().value); keyCache.set(k, out); return out;
  } finally { nullifier.destroy(); viewing.destroy(); /* fromKeys copied both */ }
}
/** For the operator only (the spike's --keys): the two secrets a wallet needs to leave with its private balance. Never served over HTTP. */
export function exportAgentSecrets(wallet) { if (!isPubkey(wallet)) throw new Error('a Solana address'); return { wallet: String(wallet), nullifierSecretHex: hex(ringsDerive(`agent:${wallet}:nullifier`, 31)), viewingSecretHex: hex(ringsDerive(`agent:${wallet}:viewing`, 32)), note: 'LocalKeys.fromKeys({ address, viewingKeys: [ViewingKey.fromBytes(viewing)], nullifierKey: NullifierKey.fromSecret(nullifier) }) with @heliuslabs/spr; the spending key is the wallet itself' }; }
const recordCache = new Map(); const RECORD_TTL_MS = { ember: 600_000, other: 300_000, none: 15_000 };
export function forgetPrivateCaches() { recordCache.clear(); keyCache.clear(); wallets.clear(); jobs.clear(); sessionKeyMem = null; spent.day = 0; spent.by.clear(); }
/** Where `wallet` stands in the Ring's registry: 'none', 'ember' (its record holds the nullifier key derived here: its notes are spent here and nowhere else) or 'other'
 *  (another app made the record: the wallet can be paid privately, but its balance opens in that app, not here). A record's nullifier key never changes; its viewing key
 *  can be replaced by the owner in another app. Such a wallet is still 'ember', `rotated`: what it holds under the keys derived here is read and withdrawn here, and
 *  what arrives after the change is the other app's to read. */
export async function recordState(wallet, { fresh = false } = {}) {
  const k = String(wallet); const hit = recordCache.get(k); if (hit && !fresh && Date.now() - hit.at < RECORD_TTL_MS[hit.value.state]) return hit.value;
  const conn = await _deps.conn(); const pda = registryAddress(k); const info = await timeout(conn.getAccountInfo(pda, 'confirmed'), 5000, 'the registry read');
  const rec = info && info.owner?.toBase58?.() === REGISTRY_PROGRAM_ID ? decodeUserRecord(info.data, k) : null; let value;
  if (!rec) value = { state: 'none', rotated: false, record: pda.toBase58(), mergeEncryption: 0 };
  else { const mine = await agentKeys(k); const ours = rec.nullifierPublicKey === mine.nullifierPublicKey; value = { state: ours ? 'ember' : 'other', rotated: ours && rec.viewingPublicKey !== mine.viewingPublicKey, record: pda.toBase58(), mergeEncryption: rec.mergeEncryption }; }
  if (recordCache.size >= 20_000) recordCache.clear(); recordCache.set(k, { at: Date.now(), value }); return value;
}
const JOIN_FIRST = 'This wallet has not joined the Ring yet: call ember_private_join first (one transaction, about 0.0016 SOL of rent, permanent).';
const OTHER_KEYS = 'This wallet already has a Ring record made by another app, with keys this server does not hold. It can be paid privately, but its private balance opens in the app that made the record, not here.';
const ROTATED = 'This wallet\'s Ring record now carries a viewing key set in another app. What it holds under the keys Ember derived can still be read and withdrawn here (ember_private_balance; ember_private_withdraw with amount "max", repeated when it is spread over many notes); it cannot be merged here, and new deposits and private payments go through that app.';
/** `open`: the caller brings something new in (a deposit, a private send, a swap), which a wallet whose viewing key was replaced elsewhere no longer does here. The way out never asks for it. */
async function requireMember(wallet, { open = false, ...opts } = {}) { const st = await recordState(wallet, opts); if (st.state === 'none') throw refuse('NOT_JOINED', JOIN_FIRST); if (st.state === 'other') throw refuse('OTHER_KEYS', OTHER_KEYS); if (open && st.rotated) throw refuse('KEYS_ROTATED', ROTATED); return st; }

// ---------------------------------------------------------------- sessions: a memo the wallet signed, then an HMAC token
export const newClaim = () => randomBytes(18).toString('base64url');
/** The memo a session transaction carries: a hash of the caller's secret and the wallet, so the chain shows nothing an observer could trade for a session. */
export const claimMemo = (wallet, claim) => `ember:private:session:${createHash('sha256').update(`ember/private/claim/v1\n${wallet}\n${claim}`).digest('base64url')}`;
let sessionKeyMem = null; const sessionKey = () => (sessionKeyMem ||= RINGS.seeded ? ringsDerive('agent-private-session') : randomBytes(32)); /* no seed: nothing here is switched on, and the key dies with the process */
// The demo server hands a session to anyone ("any signature opens a session here"). Its tokens are therefore another kind (`ed1.`), signed with a key that exists only in
// that process and never comes from the seed: a demo started with the production env by mistake cannot mint a token the live server would take.
const DEMO_SESSION_KEY = randomBytes(32);
const TOKENS = { ep1: (wallet, exp) => createHmac('sha256', sessionKey()).update(`ep1|${wallet}|${exp}`).digest('base64url'), ed1: (wallet, exp) => createHmac('sha256', DEMO_SESSION_KEY).update(`ed1|${wallet}|${exp}`).digest('base64url') };
const mintToken = (kind, wallet, now) => { const expiresAt = now + PRIVATE.sessionS; return { session: `${kind}.${wallet}.${expiresAt}.${TOKENS[kind](wallet, expiresAt)}`, expiresAt }; };
function tokenWallet(kind, token, now) {
  const [v, wallet, exp, mac, ...rest] = String(token || '').split('.'); if (v !== kind || !wallet || !mac || rest.length || !/^\d{9,11}$/.test(exp || '') || Number(exp) <= now) return '';
  const a = Buffer.from(mac), b = Buffer.from(TOKENS[kind](wallet, Number(exp))); return a.length === b.length && timingSafeEqual(a, b) ? wallet : '';
}
export function sessionToken(wallet, now = _deps.now()) { return mintToken('ep1', wallet, now); }
/** The wallet a session token was issued to, or '' when it is missing, forged, expired, or a demo token. */
export function sessionWallet(token, now = _deps.now()) { return tokenWallet('ep1', token, now); }
const NO_SESSION = 'The private session is missing or has ended. Call ember_private_unlock, have PayBox sign the transaction it returns, then ember_private_session with the claim and the signature.';
const sameWallet = (wallet, sender) => { if (!wallet) throw refuse('SESSION', NO_SESSION, { status: 401 }); if (sender && sender !== wallet) throw refuse('SESSION', `This session belongs to ${short(wallet)}, not to ${short(sender)}.`, { status: 401 }); return wallet; };
/** The wallet behind `session`; when the tool also names a `sender`, both must be the same wallet. */
export function requireSession(session, sender = '') { return sameWallet(sessionWallet(session), sender); }
const demoSessionToken = wallet => mintToken('ed1', wallet, _deps.now());
const demoRequireSession = (session, sender = '') => sameWallet(tokenWallet('ed1', session, _deps.now()), sender);
/** The only programs a session transaction calls: a join, a deposit and an unlock are made of these. A memo smuggled into a swap or a transfer the wallet signed for some other reason opens nothing. */
const SESSION_PROGRAMS = new Set([MEMO_PROGRAM.toBase58(), COMPUTE_BUDGET, RING_PROGRAM_ID, REGISTRY_PROGRAM_ID]);
/** Did `wallet` sign this transaction, with the memo that commits to `claim`, recently, and is it nothing but a join, a deposit or an unlock? Pure over the RPC's jsonParsed transaction. */
export function verifyClaimTx(parsed, { wallet, claim, now = _deps.now(), maxAgeS = PRIVATE.claimMaxAgeS } = {}) {
  if (!parsed) return { ok: false, pending: true, error: 'The transaction is not visible yet: wait a few seconds after PayBox reports it confirmed and call again.' };
  if (parsed.meta?.err) return { ok: false, error: 'That transaction failed on chain, so it opens nothing.' };
  const keys = parsed.transaction?.message?.accountKeys || []; const signed = keys.some(a => (typeof a === 'string' ? false : String(a.pubkey) === wallet && a.signer === true));
  if (!signed) return { ok: false, error: `${short(wallet)} did not sign that transaction.` };
  const memo = claimMemo(wallet, claim); const hit = (parsed.transaction?.message?.instructions || []).some(ix => (ix.program === 'spl-memo' || String(ix.programId || '') === MEMO_PROGRAM.toBase58()) && String(ix.parsed ?? '') === memo);
  if (!hit) return { ok: false, error: 'That transaction does not carry this claim: use the claim returned together with the transaction PayBox signed.' };
  if ((parsed.transaction?.message?.instructions || []).some(ix => !SESSION_PROGRAMS.has(String(ix.programId || '')))) return { ok: false, error: 'That transaction does more than a join, a deposit or an unlock, so it opens nothing: sign the one ember_private_unlock returns.' };
  const at = Number(parsed.blockTime || 0); if (!at) return { ok: false, pending: true, error: 'The transaction has no block time yet: call again in a few seconds.' };
  if (now - at > maxAgeS || at > now + 120) return { ok: false, error: `That transaction is older than ${Math.round(maxAgeS / 60)} minutes: sign a fresh one with ember_private_unlock.` };
  return { ok: true, at };
}
/** Trade a confirmed memo transaction for a session. The join and a deposit carry the memo too, so no extra transaction is needed after them. */
export async function openSession({ sender, claim, signature } = {}) {
  assertOn(); if (!isPubkey(sender)) throw refuse('INPUT', 'sender: the wallet that signed (base58)');
  if (!/^[A-Za-z0-9_-]{16,64}$/.test(String(claim || ''))) throw refuse('INPUT', 'claim: the claim returned by ember_private_join, ember_private_deposit or ember_private_unlock');
  if (!/^[1-9A-HJ-NP-Za-km-z]{64,90}$/.test(String(signature || ''))) throw refuse('INPUT', 'signature: the transaction signature PayBox reported (base58)');
  // the plugin's call has six seconds: the record is read alongside the transaction, and the whole answer is bounded well inside that
  const conn = await _deps.conn(); const deadline = Date.now() + 4200; let parsed = null; const member = requireMember(sender, { fresh: true }); member.catch(() => {});
  for (let i = 0; i < 3; i++) { parsed = await timeout(conn.getParsedTransaction(signature, { maxSupportedTransactionVersion: 255, commitment: 'confirmed' }), Math.max(500, Math.min(2500, deadline - Date.now())), 'the transaction read').catch(() => null); if (parsed || deadline - Date.now() < 1200) break; await new Promise(r => setTimeout(r, 700)); }
  const v = verifyClaimTx(parsed, { wallet: sender, claim }); if (!v.ok) throw refuse(v.pending ? 'NOT_CONFIRMED' : 'CLAIM', v.error, { status: v.pending ? 409 : 401 });
  await member;
  return { wallet: sender, joined: true, ...sessionToken(sender), note: 'Pass `session` to the other ember_private_* tools. It can read this wallet\'s private balance and prepare transactions; only the wallet itself can sign them.' };
}

// ---------------------------------------------------------------- a wallet's private state: synced from the indexer, sealed on disk
const walletFile = wallet => path.join(ringsDir(), 'agents', `${String(wallet).replace(/[^A-Za-z0-9]/g, '')}.wallet`);
const wallets = new Map();
async function openWallet(wallet) {
  const k = String(wallet); if (wallets.has(k)) { const w = wallets.get(k); wallets.delete(k); wallets.set(k, w); return w; } /* most recently used last */
  const opening = (async () => {
    const { spr } = await loadRingsSdk(); const client = await ringClient(); const { address, keys } = await agentKeys(k); const file = walletFile(k);
    // The synced wallet (this owner's unspent notes and its cursors) is sealed with AES-256-GCM under a key from the seed, bound to the identity: a restart resumes, a copied file opens nothing.
    const cipher = spr.keyedWalletSnapshotCipher(address, await spr.walletSnapshotKey(new Uint8Array(ringsDerive(`agent:${k}:snapshot`, 32))));
    const store = { load: async () => { try { return fs.readFileSync(file, 'utf8'); } catch { return undefined; } }, save: async snapshot => { atomicWrite(file, snapshot); } };
    let state; try { state = await spr.loadPersistedWallet({ store, cipher }); } catch { state = undefined; } /* tampered, or another seed: the first sync rescans */
    state ??= new spr.Wallet({ identity: address });
    return { wallet: k, address, keys, client, spr, state, store, cipher, syncedAtMs: 0, syncing: null, chain: Promise.resolve() };
  })();
  if (wallets.size >= 500) { const busy = new Set([...jobs.values()].filter(j => j.status === 'working').map(j => j.wallet)); for (const old of wallets.keys()) if (!busy.has(old)) { wallets.delete(old); break; } /* a second state object for a wallet in mid-build would not know which notes that build holds */ } wallets.set(k, opening);
  try { const w = await opening; wallets.set(k, w); return w; } catch (e) { wallets.delete(k); throw e; }
}
/** Bring the wallet up to the indexer's tip. One sync at a time per wallet; a result younger than `maxAgeMs` is reused; `requireSlot` waits for the indexer to hold that slot. */
function sync(aw, { requireSlot = 0, maxAgeMs = PRIVATE.syncFreshMs, charge = true } = {}) {
  if (aw.syncing) return aw.syncing; if (!requireSlot && Date.now() - aw.syncedAtMs < maxAgeMs) return Promise.resolve(null);
  if (charge) spend(aw.wallet, 'read'); /* a spend's own read is paid for by its proof allowance: a wallet that read its balance all day can still withdraw */
  aw.syncing = (async () => { try { const r = await timeout(aw.spr.syncPersistedWallet({ client: aw.client, wallet: aw.state, keys: aw.keys, store: aw.store, cipher: aw.cipher, ...(requireSlot ? { config: { requireSlot: BigInt(requireSlot) } } : {}) }), SYNC_DEADLINE_MS, 'reading the Ring'); aw.syncedAtMs = Date.now(); return r.report; } catch (e) { throw explain(e); } finally { aw.syncing = null; } })();
  aw.syncing.catch(() => {}); return aw.syncing;
}
/** The SDK waits ten minutes for the prover and for ever for the indexer. A build holds its wallet's lock and one of the server's few slots, so both get a deadline of this module's own. */
const SYNC_DEADLINE_MS = 45_000, PROOF_DEADLINE_MS = 120_000;
/** One build at a time per wallet: a build selects and reserves notes, and two at once would fight over them. */
function withLock(aw, fn) { const run = aw.chain.then(fn, fn); aw.chain = run.catch(() => {}); return run; }
/** The unspent notes of one asset that no build of the last two minutes holds, largest first (the order the SDK spends them in). */
function spendable(aw, asset) {
  const reserved = typeof aw.state._reservedUtxoKeys === 'function' ? aw.state._reservedUtxoKeys(BigInt(Date.now())) : new Set(); const all = [], free = [];
  for (const e of aw.state.utxos()) { if (e.spent || String(e.utxo.asset) !== asset || e.utxo.amount <= 0n || e.utxo.ringProgramId !== undefined || e.dataHash !== undefined || e.ringDataHash !== undefined || !e.utxo.data.isEmpty()) continue; const n = { amount: BigInt(e.utxo.amount), hash: e.outputContext.hash }; all.push(n); if (!reserved.has(hex(n.hash))) free.push(n); }
  const desc = (a, b) => (a.amount < b.amount ? 1 : a.amount > b.amount ? -1 : 0); return { free: free.sort(desc), all: all.sort(desc), held: all.reduce((s, n) => s + n.amount, 0n) - free.reduce((s, n) => s + n.amount, 0n) };
}

// ---------------------------------------------------------------- errors of the SDK and of the chain, in words an agent can act on
const UPSTREAM = 'Solana Privacy Rings did not answer. Nothing was moved; try again in a minute.';
export function explain(e) {
  if (e instanceof PrivateError) return e;
  const not = findCause(e, 'WALLET_RECIPIENT_NOT_REGISTERED'); if (not) return refuse('RECIPIENT_NOT_IN_RING', `${short(not.details?.recipient || 'the recipient')} has no Ring record, so nothing can be sent to it privately. Ask them to join (ember_private_join in PayBox), or use ember_private_withdraw with \`to\` to pay them publicly from the private balance.`);
  const low = findCause(e, 'WALLET_INSUFFICIENT_BALANCE'); if (low) return refuse('INSUFFICIENT', 'The private balance does not hold that much (notes of a transaction prepared in the last two minutes are still held for it).');
  if (findCause(e, 'WALLET_TOO_MANY_INPUTS')) return refuse('NEEDS_CONSOLIDATION', 'That amount is spread over more notes than one transaction can spend: call ember_private_consolidate first.');
  if (findCause(e, 'WALLET_SPL_INTERFACE_CREATION_RESTRICTED')) return refuse('TOKEN_NOT_IN_RING', 'This token has no vault in the Ring yet and only the protocol may create one, so it cannot be deposited.');
  if (findCause(e, 'WALLET_USER_RECORD_KEYS_MISMATCH')) return refuse('OTHER_KEYS', OTHER_KEYS);
  if (findCause(e, 'WALLET_NOTHING_TO_MERGE')) return refuse('NOTHING_TO_MERGE', 'There is nothing to consolidate: the balance is already in one note.');
  if (findCause(e, 'WALLET_MERGE_VIEWING_KEY_MISMATCH')) return refuse('KEYS_ROTATED', ROTATED);
  if (findCause(e, 'WALLET_MERGE_ENCRYPTION_SCHEME_UNSUPPORTED')) return refuse('MERGE_OFF', 'Merging is switched off on this wallet\'s Ring record, so its notes cannot be consolidated here.');
  const text = ringsErrorText(e); let inner = e; for (let i = 0; inner?.cause && i < 8; i++) inner = inner.cause; const code = String(inner?.code || e?.code || '');
  if (/^(CLIENT_|API_)/.test(code) || /fetch failed|ECONNREFUSED|ENOTFOUND|socket hang up|50[234]|took over/i.test(text)) return refuse('UPSTREAM', UPSTREAM, { status: 502, detail: text.slice(0, 160) });
  return refuse('RINGS', `The Ring refused: ${text.slice(0, 200)}`);
}

// ---------------------------------------------------------------- the legacy envelope
const u32le = v => { const b = Buffer.alloc(4); b.writeUInt32LE(v); return b; }; const u64le = v => { const b = Buffer.alloc(8); b.writeBigUInt64LE(BigInt(v)); return b; };
async function kitOf() { return (await loadRingsSdk()).kit; }
const memoIx = async text => ({ programAddress: (await kitOf()).address(MEMO_PROGRAM.toBase58()), accounts: [], data: new Uint8Array(Buffer.from(String(text), 'utf8')) });
async function feeIx(sender, to, lamports) { const kit = await kitOf(); return { programAddress: kit.address(SYSTEM_PROGRAM), accounts: [{ address: kit.address(sender), role: kit.AccountRole.WRITABLE_SIGNER }, { address: kit.address(to), role: kit.AccountRole.WRITABLE }], data: new Uint8Array(Buffer.concat([u32le(2), u64le(lamports)])) }; }
/**
 * Re-compile a transaction the SDK built (version 1) as a LEGACY transaction for `sender`: the same instructions, byte for byte and in the same order, behind
 * the compute budget the version 1 header carried, with `extra` instructions after them. Refuses anything PayBox would: another fee payer, a second signer,
 * more than 1,232 bytes. Returns the unsigned wire (one empty signature slot) in base64.
 */
export async function toLegacy(tx, { sender, extra = [] } = {}) {
  const kit = await kitOf(); const compiled = kit.getCompiledTransactionMessageDecoder().decode(tx.messageBytes); const message = kit.decompileTransactionMessage(compiled);
  if (String(message.feePayer?.address) !== sender) throw refuse('INTERNAL', 'the fee payer of the built transaction is not the wallet', { status: 500 });
  const cu = Number(message.config?.computeUnitLimit ?? compiled.config?.computeUnitLimit ?? 0); if (!(cu > 0 && cu <= 1_400_000)) throw refuse('INTERNAL', 'the built transaction carries no compute unit limit', { status: 500 });
  const price = PRIVATE.priorityMicroLamports; const budget = [{ programAddress: kit.address(COMPUTE_BUDGET), accounts: [], data: new Uint8Array(Buffer.concat([Buffer.from([2]), u32le(cu)])) }, ...(price > 0 ? [{ programAddress: kit.address(COMPUTE_BUDGET), accounts: [], data: new Uint8Array(Buffer.concat([Buffer.from([3]), u64le(price)])) }] : [])];
  const out = kit.pipe(kit.createTransactionMessage({ version: 'legacy' }), m => kit.setTransactionMessageFeePayer(kit.address(sender), m), m => kit.setTransactionMessageLifetimeUsingBlockhash(message.lifetimeConstraint, m), m => kit.appendTransactionMessageInstructions([...budget, ...message.instructions, ...extra], m));
  const legacy = kit.compileTransaction(out); const signers = Object.keys(legacy.signatures);
  if (signers.length !== 1 || signers[0] !== sender) throw refuse('NOT_SINGLE_SIGNER', `the transaction needs ${signers.length} signatures; PayBox signs exactly one, the wallet's`, { status: 500, signers });
  const wire = Buffer.from(kit.getTransactionEncoder().encode(legacy));
  if (wire.length > LEGACY_LIMIT) throw refuse('TOO_LARGE', `the transaction is ${wire.length} bytes; a PayBox proposal holds ${LEGACY_LIMIT}`, { status: 500, bytes: wire.length });
  return { transactionBase64: wire.toString('base64'), bytes: wire.length, computeUnits: cu, priorityMicroLamports: price, networkFeeLamports: 5000 + Math.ceil(cu * price / 1e6) };
}
/** What a wire transaction is, read back with web3.js: the checks the tests and the spike make on what PayBox is handed. */
export function inspectLegacy(transactionBase64) {
  const bytes = Buffer.from(String(transactionBase64), 'base64'); const tx = Transaction.from(bytes); const msg = tx.compileMessage();
  return { bytes: bytes.length, signatures: bytes[0], feePayer: tx.feePayer?.toBase58() || '', signers: msg.accountKeys.slice(0, msg.header.numRequiredSignatures).map(k => k.toBase58()), programs: tx.instructions.map(i => i.programId.toBase58()), instructions: tx.instructions.map(i => ({ program: i.programId.toBase58(), data: Buffer.from(i.data), accounts: i.keys.map(k => ({ address: k.pubkey.toBase58(), signer: k.isSigner, writable: k.isWritable })) })) };
}
/** A memo-only transaction for `sender` (the session opener, and the demo's transactions): legacy, placeholder blockhash, PayBox puts a fresh one in. Pure. */
export function memoTx(sender, text) { const tx = new Transaction({ feePayer: new PublicKey(sender), recentBlockhash: PLACEHOLDER_BLOCKHASH }); tx.add(new TransactionInstruction({ programId: MEMO_PROGRAM, keys: [], data: Buffer.from(String(text).slice(0, 300), 'utf8') })); return tx.serialize({ requireAllSignatures: false, verifySignatures: false }).toString('base64'); }
/** Run the transaction on the RPC before anyone is asked to sign it: the chain's own verdict on a legacy envelope around a Ring instruction. Never fatal when the RPC cannot be asked. */
async function simulate(transactionBase64) {
  if (!_deps.simulate) return { ok: true, skipped: true };
  try {
    const conn = await _deps.conn(); const r = await timeout(conn.simulateTransaction(VersionedTransaction.deserialize(Buffer.from(transactionBase64, 'base64')), { sigVerify: false, replaceRecentBlockhash: true, commitment: 'confirmed' }), 3500, 'the simulation'); const v = r?.value || {};
    if (!v.err) return { ok: true, units: Number(v.unitsConsumed || 0) };
    return { ok: false, error: await simWords(v), raw: JSON.stringify(v.err).slice(0, 160), logs: (v.logs || []).slice(-6) };
  } catch (e) { return { ok: true, skipped: true, note: `not simulated here (${String(e?.message || e).slice(0, 60)})` }; }
}
async function simWords(v) {
  const logs = (v.logs || []).join(' '); const custom = JSON.stringify(v.err).match(/"Custom":(\d+)/)?.[1];
  if (/InsufficientFundsForRent/i.test(JSON.stringify(v.err) + logs)) return 'an account this transaction pays would be left under the rent minimum (a recipient that does not exist yet must receive at least 0.00089 SOL)';
  if (/AccountNotFound|InsufficientFundsForFee|insufficient lamports/i.test(JSON.stringify(v.err) + logs)) return 'the wallet does not hold enough public SOL for the network fee (keep a little SOL outside the private balance)';
  if (custom) { try { const d = (await import('@heliuslabs/spr/interface')).decodeShieldedPoolError(Number(custom)); if (d.kind === 'known') return `the Ring program answered ${d.name}${/Root|Expired/.test(d.name) ? ' (the proof went stale: prepare it again)' : ''}`; } catch {} return `program error ${custom}`; }
  return JSON.stringify(v.err).slice(0, 120);
}

// ---------------------------------------------------------------- tokens: SOL, an SPL mint, a Token-2022 mint without the extensions that change a transfer
/** `token` as the Ring names it. SOL (and the wrapped-SOL mint) is the Ring's native asset. */
async function assetOf(token, ctx = {}) {
  const { spr } = await loadRingsSdk(); const s = String(token || 'SOL').trim();
  if (!s || s.toUpperCase() === 'SOL' || s === WSOL || s === String(spr.SOL_MINT)) return { sol: true, asset: String(spr.SOL_MINT), mint: WSOL, symbol: 'SOL', decimals: 9, program: 'native', chain: null };
  const AT = await _deps.tokens(); const t = await AT.resolveToken(s, ctx); const chain = await AT.onChainMint(t.mint);
  return { sol: false, asset: t.mint, mint: t.mint, symbol: t.symbol, decimals: chain.decimals, program: chain.program, chain };
}
const UNSUPPORTED = c => (c?.transferFee ? 'it charges a transfer fee' : c?.hook ? 'it runs a transfer hook' : c?.nonTransferable ? 'it is non-transferable' : c?.permanentDelegate ? 'it has a permanent delegate' : c?.frozenByDefault ? 'its accounts start frozen' : '');
const amountRaw = (amount, decimals) => BigInt(toRaw(amount, decimals));
const human = (raw, decimals) => fromRaw(BigInt(raw).toString(), decimals);
async function recipientOf(to, sender, { allowSelf = false } = {}) {
  const AT = await _deps.tokens(); const r = await AT.resolveRecipient(to); if (!allowSelf && r.address === sender) throw refuse('INPUT', 'to: that is the sender itself');
  const { payable, isBlocked } = await _deps.guards(); if (r.address !== sender) { if (!payable(r.address)) throw refuse('RECIPIENT', `${short(r.address)} is a program address, not a wallet: sending there could lose the funds.`); if (isBlocked(r.address)) throw refuse('RECIPIENT', `${short(r.address)} is on this server's send blacklist.`); }
  return r;
}
const explorer = sig => `https://solscan.io/tx/${sig}${RINGS.network === 'devnet' ? '?cluster=devnet' : ''}`;

// ---------------------------------------------------------------- what the chain sees, in the words every answer carries
export const VISIBILITY = Object.freeze({
  join: 'Public: this wallet now has a record in the Ring\'s registry. The record is permanent.',
  unlock: 'Public: a memo transaction from this wallet. It holds a hash, nothing else.',
  deposit: 'Public: the sender, the amount and the token. What the balance holds afterwards is not written on chain (anyone can still add up the public deposits and withdrawals).',
  send: 'Public: the sender, the recipient, and how many notes were spent. Private: the amount and the token.',
  withdraw: 'Public: the sender, the recipient, the amount and the token.',
  consolidate: 'Public: that this wallet merged some of its notes, and how many. Private: their amounts.',
  operator: 'Ember derives this wallet\'s two privacy keys: Ember can read the balance and builds every transaction on it. Nothing leaves the balance without a transaction the wallet signs.',
  balance: 'These figures are not written on chain. Ember reads them with the keys it derives for this wallet, and the prover Helius runs sees the notes of each transaction it proves. Deposits, withdrawals and who this wallet pays are public.',
});

// ---------------------------------------------------------------- the transactions that need no proof: join, unlock, deposit
/** What a user must have been told before the one step that cannot be undone. The plugin repeats all three. */
export const JOIN_WARNINGS = Object.freeze([
  'The Ring record is permanent and its rent does not come back.',
  'The record holds a key derived by Ember that never changes, so this wallet\'s private balance is read and spent through this Ember server, not through another Rings app. While the server is offline the balance waits; if Ember lost its key seed the balance could not be spent at all (the operator can hand a wallet its two keys).',
  'The join switches note merging on: Ember can merge this wallet\'s notes into one note of the same wallet without a signature. It cannot pay anyone from them.',
]);
const sessionNext = (sender, claim) => ({ tool: 'ember_private_session', args: { sender, claim, signature: '<the transaction signature from PayBox>' }, afterSeconds: 5 });
/** Join the Ring: write the wallet's record (its two public Ring keys), switch note merging on, and carry the session memo, in ONE legacy transaction the wallet signs. */
export async function prepareJoin({ sender } = {}) {
  await assertOpen(); if (!isPubkey(sender)) throw refuse('INPUT', 'sender: the Solana address PayBox will sign with (base58)');
  const st = await recordState(sender, { fresh: true });
  if (st.state === 'ember') throw refuse('ALREADY_JOINED', 'This wallet has already joined the Ring through Ember. Open a session with ember_private_unlock (or deposit: a deposit opens one too).');
  if (st.state === 'other') throw refuse('OTHER_KEYS', OTHER_KEYS);
  const { spr, kit } = await loadRingsSdk(); const client = await ringClient(); const { address } = await agentKeys(sender); const ix = await import('@heliuslabs/spr/instructions'); const owner = kit.address(sender);
  const conn = await _deps.conn(); const [rent, balance] = await Promise.all([timeout(conn.getMinimumBalanceForRentExemption(USER_RECORD_BYTES), 4000, 'the rent read').catch(() => 1_586_880), timeout(conn.getBalance(new PublicKey(sender)), 4000, 'the balance read').catch(() => null)]);
  if (balance !== null && balance < rent + 60_000) throw refuse('NO_SOL', `Joining costs about ${human(rent, 9)} SOL of rent (the record is permanent) plus the network fee; ${short(sender)} holds ${human(balance, 9)} SOL.`);
  let reg; try { reg = await spr.buildRegistrationTransaction({ client, owner, address }); } catch (e) { throw explain(e); }
  if (!reg) throw refuse('ALREADY_JOINED', 'This wallet has already joined the Ring through Ember.');
  const claim = newClaim(); const env = await toLegacy(reg, { sender, extra: [await ix.getSetMergeEncryptionInstructionAsync({ owner, scheme: ix.MergeEncryptionScheme.PoseidonCtrV1 }), await memoIx(claimMemo(sender, claim))] });
  return { ...env, versioned: false, kind: 'join', wallet: sender, claim, record: st.record, rentLamports: rent, rentSol: human(rent, 9), permanent: true, visible: VISIBILITY.join, operator: VISIBILITY.operator,
    warnings: [...JOIN_WARNINGS], next: sessionNext(sender, claim) };
}
/** A memo-only transaction that opens a session for a wallet that has joined. Costs the network fee, 0.000005 SOL. */
export async function prepareUnlock({ sender } = {}) {
  assertOn(); if (!isPubkey(sender)) throw refuse('INPUT', 'sender: the Solana address PayBox will sign with (base58)'); await requireMember(sender);
  const claim = newClaim(); const memo = claimMemo(sender, claim); const transactionBase64 = memoTx(sender, memo);
  return { transactionBase64, versioned: false, bytes: Buffer.from(transactionBase64, 'base64').length, kind: 'unlock', wallet: sender, claim, memo, sessionHours: PRIVATE.sessionS / 3600, visible: VISIBILITY.unlock, warnings: [], next: sessionNext(sender, claim) };
}
/** Public balance into the private one. No proof and no session: the transaction is the sender's own and everything in it is public anyway. It carries the session memo. */
export async function prepareDeposit({ sender, token = 'SOL', amount } = {}, ctx = {}) {
  await assertOpen(); if (!isPubkey(sender)) throw refuse('INPUT', 'sender: the Solana address PayBox will sign with (base58)'); await requireMember(sender, { open: true });
  const a = await assetOf(token, ctx); const why = UNSUPPORTED(a.chain); if (why) throw refuse('TOKEN', `${a.symbol} cannot be held privately here: ${why}.`);
  const raw = amountRaw(amount, a.decimals); const warnings = []; const conn = await _deps.conn(); const { spr, kit } = await loadRingsSdk(); const client = await ringClient(); const { address } = await agentKeys(sender);
  if (a.sol) {
    if (raw < PRIVATE.minDepositLamports) throw refuse('INPUT', `Deposit at least ${human(PRIVATE.minDepositLamports, 9)} SOL: smaller notes cost more to spend than they hold.`);
    const have = await timeout(conn.getBalance(new PublicKey(sender)), 4000, 'the balance read').catch(() => null);
    if (have !== null && BigInt(have) < raw + PRIVATE.solReserveLamports) throw refuse('NO_SOL', `${short(sender)} holds ${human(have, 9)} SOL. Keep at least ${human(PRIVATE.solReserveLamports, 9)} SOL public: every private transaction is paid for from the public balance, so depositing all of it would strand the rest.`);
  } else {
    const spl = await import('@solana/spl-token'); const ata = spl.getAssociatedTokenAddressSync(new PublicKey(a.mint), new PublicKey(sender), true, a.program === 'token2022' ? spl.TOKEN_2022_PROGRAM_ID : spl.TOKEN_PROGRAM_ID);
    const bal = await timeout(conn.getTokenAccountBalance(ata), 4000, 'the balance read').catch(() => null); const have = bal?.value?.amount ? BigInt(bal.value.amount) : null;
    if (have !== null && have < raw) throw refuse('INSUFFICIENT', `${short(sender)} holds ${human(have, a.decimals)} ${a.symbol}, less than ${human(raw, a.decimals)}.`);
    if (have === null) warnings.push(`${short(sender)} has no ${a.symbol} account this server can see; the deposit fails unless it does`);
  }
  let tx; try { tx = await spr.buildDepositTransaction({ client, feePayer: kit.address(sender), recipient: address, amount: raw, ...(a.sol ? {} : { asset: kit.address(a.asset), ...(a.program === 'token2022' ? { splTokenProgram: spr.SPL_TOKEN_2022_PROGRAM_ID } : {}) }) }); } catch (e) { throw explain(e); }
  const claim = newClaim(); let env;
  try { env = await toLegacy(tx, { sender, extra: [await memoIx(claimMemo(sender, claim))] }); } catch (e) { if (e instanceof PrivateError && e.code === 'TOO_LARGE') throw refuse('TOKEN_NOT_IN_RING', `This would be the Ring's first deposit of ${a.symbol}, and creating the token's vault together with the deposit does not fit one PayBox proposal (${e.bytes} bytes of ${LEGACY_LIMIT}). It works once the vault exists.`, { bytes: e.bytes }); throw e; }
  const createsVault = inspectLegacy(env.transactionBase64).programs.filter(p => p === RING_PROGRAM_ID).length > 1; if (createsVault) warnings.push(`This is the first ${a.symbol} deposit into the Ring: the transaction also creates the token's vault, and the sender pays its rent.`);
  return { ...env, versioned: false, kind: 'deposit', wallet: sender, claim, token: { symbol: a.symbol, mint: a.mint, decimals: a.decimals, program: a.program }, amount: human(raw, a.decimals), createsVault, visible: VISIBILITY.deposit, warnings,
    next: { ...sessionNext(sender, claim), then: { tool: 'ember_private_balance', when: 'about 10 seconds after the deposit confirms, with the session' } } };
}

// ---------------------------------------------------------------- jobs: a spend is prepared in the background and collected when it is ready
const jobs = new Map();
const sweepJobs = () => { const now = _deps.now(); for (const [id, j] of jobs) if (j.status !== 'working' && now - j.createdAt > PRIVATE.jobKeepS) jobs.delete(id); /* a build still running is never forgotten: its deadlines end it */ };
/** Start `run` for `wallet`, or return the job that already does exactly this. One job at a time per wallet. */
function startJob(wallet, kind, dedupe, about, run) {
  sweepJobs(); const now = _deps.now();
  // The same request, while its transaction can still be signed, is the same job and the same transaction, collected or not: a retry must never become a second payment
  // (a proof lands once: its nullifiers are spent). A different request waits its turn, and is never told another job's id: the caller collects only what it asked for.
  // (A merge pays nobody, so a collected one is simply done: asking again merges what is left.)
  for (const j of jobs.values()) { if (j.wallet !== wallet) continue; const live = j.status === 'working' || (j.status === 'ready' && j.result.expiresAt - now > MIN_SIGN_S && !(j.kind === 'consolidate' && j.collectedAt)); if (!live) continue; if (j.dedupe === dedupe) return j; if (j.status === 'working') throw refuse('BUSY', 'Another private transaction is being prepared for this wallet. Wait a few seconds and ask again.', { status: 409 }); }
  if ([...jobs.values()].filter(j => j.status === 'working').length >= PRIVATE.maxJobs) throw refuse('BUSY', 'The prover queue of this server is full. Try again in a few seconds.', { status: 429 });
  const job = { id: randomBytes(8).toString('hex'), wallet, kind, dedupe, about, status: 'working', step: 'syncing', createdAt: now, result: null, error: null, promise: null };
  job.promise = (async () => { try { const aw = await openWallet(wallet); job.result = await withLock(aw, () => run(job, aw)); job.status = 'ready'; } catch (e) { job.error = explain(e); job.status = 'failed'; } })();
  jobs.set(job.id, job); return job;
}
/** Seconds a proposal must still have when it is handed out: PayBox needs time to show it and the user to approve it. */
const MIN_SIGN_S = 40;
const proposalNext = (job, session) => ({ tool: 'ember_private_proposal', args: { sender: job.wallet, session, job: job.id }, afterSeconds: 2 });
/** What a `prepare*` call answers: the job, where it stands, and the call that collects it. Waits a moment so a refusal that is already known comes back as one. */
async function jobAnswer(job, session, waitMs = PRIVATE.answerWaitMs) {
  await Promise.race([job.promise, new Promise(r => { const t = setTimeout(r, waitMs); t.unref?.(); })]);
  if (job.status === 'failed') throw job.error;
  return { job: job.id, status: job.status === 'ready' ? 'ready' : 'preparing', step: job.status === 'ready' ? 'ready' : job.step, kind: job.kind, ...job.about, repeated: Boolean(job.collectedAt), /* this exact request was already answered with this transaction */ next: proposalNext(job, session) };
}
/** Hand over a prepared transaction. Waits up to `waitMs` for the proof; answers 409 NOT_READY when it is still running, and refuses a proof that is too old to sign in time. */
export async function collect({ session, sender = '', job: id, waitMs = 4000 } = {}) {
  assertOn(); const wallet = requireSession(session, sender); const job = jobs.get(String(id || '')); if (!job || job.wallet !== wallet) throw refuse('UNKNOWN_JOB', 'Unknown job (it may have expired after ten minutes, or the server restarted): prepare the transaction again.', { status: 404 });
  await Promise.race([job.promise, new Promise(r => { const t = setTimeout(r, Math.max(0, Math.min(5000, waitMs))); t.unref?.(); })]); /* the plugin's call has six seconds in all */
  if (job.status === 'working') throw refuse('NOT_READY', `Still preparing (${job.step}). Call ember_private_proposal again in 3 seconds with the same job.`, { status: 409, step: job.step });
  if (job.status === 'failed') throw job.error;
  if (job.result.expiresAt - _deps.now() < MIN_SIGN_S) { job.status = 'expired'; throw refuse('EXPIRED', 'That proof is too old to be signed in time (the Ring only accepts recent ones). Prepare the transaction again; nothing was moved.', { status: 410 }); }
  job.collectedAt ||= _deps.now();
  return { job: job.id, status: 'ready', ...job.result };
}

// ---------------------------------------------------------------- consolidation: by the wallet (one approval), or by the platform as merge service (none)
async function buildMerge(aw, asset, hashes, feePayer) { const { kit } = await loadRingsSdk(); return aw.spr.buildMergeTransaction({ client: aw.client, wallet: aw.state, keys: aw.keys, feePayer: kit.address(feePayer), ...(asset.sol ? {} : { asset: kit.address(asset.asset) }), inputs: hashes }); }
/** Merge notes of `wallet` in a version 1 transaction the platform wallet pays for and signs alone. A merge has one output and it belongs to the same owner. */
async function platformMerge(aw, asset, hashes) {
  if (await _deps.emergency()) throw refuse('EMERGENCY', 'The merge service is paused while the emergency latch is on.', { status: 503 }); /* the platform's own money: never in an emergency */
  const kp = await _deps.platform(); const { kit } = await loadRingsSdk(); const payer = await kit.createKeyPairSignerFromPrivateKeyBytes(kp.secretKey.slice(0, 32));
  spend(aw.wallet, 'proof'); try { spend(aw.wallet, 'merge'); } catch (e) { unspend(aw.wallet, 'proof'); throw e; }
  let tx; try { tx = await timeout(buildMerge(aw, asset, hashes, payer.address), PROOF_DEADLINE_MS, 'the proof'); } catch (e) { unspend(aw.wallet, 'proof'); unspend(aw.wallet, 'merge'); throw e; }
  const lastValidBlockHeight = tx.lifetimeConstraint?.lastValidBlockHeight !== undefined ? Number(tx.lifetimeConstraint.lastValidBlockHeight) : undefined;
  const signed = await kit.signTransactionWithSigners([payer], tx); const signature = String(kit.getSignatureFromTransaction(signed)); const wire = Buffer.from(kit.getBase64EncodedWireTransaction(signed), 'base64');
  console.log(`🕶 private: merging ${hashes.length} ${asset.symbol} notes of ${short(aw.wallet)} as merge service · ${signature}`);
  await _deps.sendRaw(wire, { lastValidBlockHeight }); const conn = await _deps.conn(); const st = (await conn.getSignatureStatuses([signature], { searchTransactionHistory: false })).value[0];
  return { signature, slot: Number(st?.slot || 0) };
}

// ---------------------------------------------------------------- the spends: a private send, a withdrawal
const sizeKindOf = (kind, asset) => (kind === 'transfer' ? 'transfer' : asset.sol ? 'withdrawSol' : 'withdrawSpl');
async function runSpend(job, aw, { kind, asset, amount, to, toName, fee }) {
  const emergency = await _deps.emergency(); if (kind === 'transfer' && emergency) throw refuse('EMERGENCY', `Private sends are paused while the emergency latch is on. ${EXIT_WORDS}`, { status: 503 });
  const sender = aw.wallet; const other = kind === 'withdraw' && to !== sender; const sizeKind = sizeKindOf(kind, asset); const limit = maxNotes(sizeKind, { other, fee: fee.lamports > 0n }), limitExact = maxNotes(sizeKind, { other, fee: fee.lamports > 0n, exact: true });
  await sync(aw, { maxAgeMs: 0, charge: false }); let notes = spendable(aw, asset.asset); const want = amount === 'max' ? planSpend(notes.free.map(n => n.amount), 0n, limit, limitExact).maxNow : amount; /* `max` spends notes whole: nothing is left of them, not even dust */
  if (want <= 0n) throw refuse('INSUFFICIENT', `The private balance holds no ${asset.symbol}${notes.held > 0n ? ' that is free right now (a transaction prepared in the last two minutes holds the rest)' : ''}.`);
  let plan = planSpend(notes.free.map(n => n.amount), want, limit, limitExact); const warnings = []; let merged = null;
  if (!plan.covered) throw refuse('INSUFFICIENT', `The private balance holds ${human(plan.total, asset.decimals)} ${asset.symbol}${notes.held > 0n ? ` free (${human(notes.held, asset.decimals)} more is held by a transaction prepared in the last two minutes)` : ''}, less than ${human(want, asset.decimals)}.`, { available: human(plan.total, asset.decimals) });
  if (!plan.fits) {
    const can = `Right now one transaction can ${kind === 'transfer' ? 'send' : 'withdraw'} ${human(plan.maxNow, asset.decimals)} ${asset.symbol} (the amount "max")`; const carries = plan.exact && limitExact < limit ? `${limitExact} when nothing comes back as change` : String(limit);
    const spread = `${human(want, asset.decimals)} ${asset.symbol} is spread over ${plan.need} notes and one transaction spends ${carries}.`;
    if (!PRIVATE.platformMerge || emergency || PRIVATE.exitOnly) throw refuse('NEEDS_CONSOLIDATION', `${spread} Call ember_private_consolidate (it merges up to ${maxNotes('merge')} notes into one, one approval), then ask again. ${can}.`, { maxNow: human(plan.maxNow, asset.decimals), notes: plan.need, limit: plan.exact ? limitExact : limit });
    job.step = 'consolidating'; const { MAX_MERGE_INPUTS } = await import('@heliuslabs/spr/interface'); const take = notes.free.slice(0, Math.min(plan.need, MAX_MERGE_INPUTS));
    let out; try { out = await platformMerge(aw, asset, take.map(n => n.hash)); } catch (e) { if (e instanceof PrivateError && e.code === 'BUDGET') throw refuse('NEEDS_CONSOLIDATION', `${spread} Call ember_private_consolidate, then ask again. ${can}.`, { maxNow: human(plan.maxNow, asset.decimals) }); throw e; }
    merged = { notes: take.length, signature: out.signature }; warnings.push(`Ember merged ${take.length} notes of this balance first (${out.signature.slice(0, 8)}…, paid by Ember): the chain shows that merge, not its amounts.`);
    job.step = 'syncing'; await sync(aw, { requireSlot: out.slot, maxAgeMs: 0, charge: false }); notes = spendable(aw, asset.asset); plan = planSpend(notes.free.map(n => n.amount), want, limit, limitExact);
    if (!plan.fits) throw refuse('NEEDS_CONSOLIDATION', 'The balance is still spread over too many notes after one merge. Ask again in a moment, or call ember_private_consolidate.');
  }
  // everything that can refuse without a proof has spoken; the proof is paid for from here
  const conn = await _deps.conn(); const sol = await timeout(conn.getBalance(new PublicKey(sender)), 4000, 'the balance read').catch(() => null); const feeNeed = 5000n + BigInt(Math.ceil(450_000 * PRIVATE.priorityMicroLamports / 1e6)) + fee.lamports;
  if (sol !== null && BigInt(sol) < feeNeed) throw refuse('NO_SOL', `${short(sender)} holds ${human(sol, 9)} public SOL and this transaction costs about ${human(feeNeed, 9)}. Keep a little SOL outside the private balance: it pays for every private transaction.`);
  const exit = kind === 'withdraw'; spend(sender, 'proof', { exit }); job.step = 'proving'; const { kit } = await loadRingsSdk(); const args = { client: aw.client, wallet: aw.state, keys: aw.keys, feePayer: kit.address(sender), recipient: kit.address(to), amount: want, ...(asset.sol ? {} : { asset: kit.address(asset.asset) }) };
  let tx; try { tx = await timeout(kind === 'transfer' ? aw.spr.buildTransferTransaction(args) : aw.spr.buildWithdrawalTransaction({ ...args, ...(asset.program === 'token2022' ? { splTokenProgram: aw.spr.SPL_TOKEN_2022_PROGRAM_ID } : {}) }), PROOF_DEADLINE_MS, 'the proof'); } catch (e) { unspend(sender, 'proof', { exit }); throw e; }
  const provedAt = _deps.now(); let env;
  // The arithmetic above is pinned against the SDK, so this cannot happen with the notes of one tree. Should the Ring grow a second tree, or a release move a byte, the user gets a way forward instead of a number.
  try { env = await toLegacy(tx, { sender, extra: fee.lamports > 0n ? [await feeIx(sender, fee.wallet, fee.lamports)] : [] }); } catch (e) { if (e instanceof PrivateError && e.code === 'TOO_LARGE') throw refuse('NEEDS_CONSOLIDATION', `This transaction came out at ${e.bytes} bytes and one PayBox proposal carries ${LEGACY_LIMIT}. Call ember_private_consolidate, wait two minutes (this attempt holds its notes that long), then ask again. Nothing was moved.`, { bytes: e.bytes }); throw e; }
  job.step = 'checking'; const sim = await simulate(env.transactionBase64); if (!sim.ok) throw refuse('CHAIN_REFUSED', `The chain would refuse this transaction: ${sim.error}. Nothing was moved.`, { logs: sim.logs }); if (sim.note) warnings.push(sim.note);
  if (kind === 'transfer') warnings.push('The recipient sees the amount; the public sees that this wallet paid that wallet and how many notes it spent.');
  if (kind === 'transfer' && plan.exact) warnings.push('This send spends its notes whole, so no change comes back, and that shows on chain: someone who saw this wallet deposit those notes can work out the amount. A send that leaves change gives less away.');
  if (kind === 'withdraw' && !asset.sol && other) warnings.push('The transaction creates the recipient\'s token account when it is missing; the sender pays that rent (about 0.002 SOL).');
  return { ...env, versioned: false, kind: kind === 'transfer' ? 'send' : 'withdraw', wallet: sender, to, toName: toName || '', token: { symbol: asset.symbol, mint: asset.mint, decimals: asset.decimals, program: asset.program }, amount: human(want, asset.decimals), notesSpent: plan.need,
    fee: { lamports: Number(fee.lamports), sol: human(fee.lamports, 9), to: fee.lamports > 0n ? fee.wallet : '' }, simulated: !sim.skipped, merged, provedAt, expiresAt: provedAt + PRIVATE.proofTtlS, visible: kind === 'transfer' ? VISIBILITY.send : VISIBILITY.withdraw, warnings,
    next: { tool: 'ember_private_balance', args: { session: '<the session>' }, afterSeconds: 10 } };
}
const RENT_FLOOR_LAMPORTS = 890_880n; /* what an account must hold to exist: a transfer that leaves its destination below this fails */
const feeCheck = { at: 0, wallet: '', ok: true };
/** Ember's fee and where it goes. A fee smaller than the rent floor can only be paid to an account that already exists: when the fee wallet was never funded, no fee is
 *  charged (and the log says why) rather than every send and withdrawal failing at the user's signature. */
async function feeOf() {
  const lamports = PRIVATE.feeLamports; if (lamports <= 0n) return { lamports: 0n, wallet: '' }; const wallet = await PRIVATE.feeWallet();
  if (lamports < RENT_FLOOR_LAMPORTS && (feeCheck.wallet !== wallet || Date.now() - feeCheck.at > 300_000)) { const conn = await _deps.conn(); const bal = await timeout(conn.getBalance(new PublicKey(wallet)), 3000, 'the fee wallet read').catch(() => null); if (bal !== null) { const ok = BigInt(bal) + lamports >= RENT_FLOOR_LAMPORTS; if (!ok && (feeCheck.ok || feeCheck.wallet !== wallet)) console.warn(`🕶 private: the fee wallet ${wallet} holds ${bal} lamports and a fee of ${lamports} would not bring it to the rent floor (${RENT_FLOOR_LAMPORTS}): no fee is charged until it is funded`); Object.assign(feeCheck, { at: Date.now(), wallet, ok }); } }
  return lamports < RENT_FLOOR_LAMPORTS && feeCheck.wallet === wallet && !feeCheck.ok ? { lamports: 0n, wallet: '' } : { lamports, wallet };
}
const parseAmount = (amount, decimals) => (String(amount).trim().toLowerCase() === 'max' ? 'max' : amountRaw(amount, decimals));
/** A private transfer to another member of the Ring. The recipient is looked up before anything is proved, so an outsider is refused in words at once. */
export async function prepareSend({ sender, session, to, token = 'SOL', amount } = {}, ctx = {}) {
  await assertOpen(); if (!isPubkey(sender)) throw refuse('INPUT', 'sender: the Solana address PayBox will sign with (base58)'); requireSession(session, sender); await requireMember(sender, { open: true });
  const asset = await assetOf(token, ctx); const want = parseAmount(amount, asset.decimals); const rcpt = await recipientOf(to, sender);
  const theirs = await recordState(rcpt.address, { fresh: true }); if (theirs.state === 'none') throw refuse('RECIPIENT_NOT_IN_RING', `${rcpt.name || short(rcpt.address)} has no Ring record, so nothing can be sent to it privately. Ask them to join (ember_private_join in PayBox), or use ember_private_withdraw with \`to\` to pay them publicly from the private balance (the amount would be visible).`);
  const fee = await feeOf(); const job = startJob(sender, 'send', `send|${asset.asset}|${rcpt.address}|${want}`, { to: rcpt.address, toName: rcpt.name, token: asset.symbol, amount: want === 'max' ? 'max' : human(want, asset.decimals) }, (j, aw) => runSpend(j, aw, { kind: 'transfer', asset, amount: want, to: rcpt.address, toName: rcpt.name, fee }));
  return jobAnswer(job, session);
}
/** Private balance to a public one: the sender's own by default, or `to`. Everything about a withdrawal is public. */
export async function prepareWithdraw({ sender, session, to = '', token = 'SOL', amount } = {}, ctx = {}) {
  assertOn(); if (!isPubkey(sender)) throw refuse('INPUT', 'sender: the Solana address PayBox will sign with (base58)'); requireSession(session, sender); await requireMember(sender);
  const asset = await assetOf(token, ctx); const want = parseAmount(amount, asset.decimals); const rcpt = to ? await recipientOf(to, sender, { allowSelf: true }) : { address: sender, name: '' };
  const fee = await feeOf(); const job = startJob(sender, 'withdraw', `withdraw|${asset.asset}|${rcpt.address}|${want}`, { to: rcpt.address, toName: rcpt.name, token: asset.symbol, amount: want === 'max' ? 'max' : human(want, asset.decimals) }, (j, aw) => runSpend(j, aw, { kind: 'withdraw', asset, amount: want, to: rcpt.address, toName: rcpt.name, fee }));
  return jobAnswer(job, session);
}
/** Merge the largest notes of one token into one, paid and signed by the wallet: up to eight per transaction. */
export async function prepareConsolidate({ sender, session, token = 'SOL' } = {}, ctx = {}) {
  assertOn(); if (!isPubkey(sender)) throw refuse('INPUT', 'sender: the Solana address PayBox will sign with (base58)'); requireSession(session, sender); const st = await requireMember(sender);
  if (st.rotated) throw refuse('KEYS_ROTATED', ROTATED); /* a merge is sealed to the record's viewing key, which is no longer the one held here */
  if (st.mergeEncryption !== 1) throw refuse('MERGE_OFF', 'Merging is switched off on this wallet\'s Ring record, so its notes cannot be consolidated here: withdraw them a few at a time (ember_private_withdraw with amount "max", repeated).');
  const asset = await assetOf(token, ctx); const limit = maxNotes('merge');
  const job = startJob(sender, 'consolidate', `consolidate|${asset.asset}`, { token: asset.symbol }, async (j, aw) => {
    await sync(aw, { maxAgeMs: 0, charge: false }); const notes = spendable(aw, asset.asset); if (notes.free.length < 2) throw refuse('NOTHING_TO_MERGE', notes.all.length < 2 ? `There is nothing to consolidate: the ${asset.symbol} balance is ${notes.all.length ? 'already one note' : 'empty'}.` : 'The other notes are held by a transaction prepared in the last two minutes: try again after it.');
    const take = notes.free.slice(0, limit); spend(sender, 'proof', { exit: true }); j.step = 'proving'; let tx; try { tx = await timeout(buildMerge(aw, asset, take.map(n => n.hash), sender), PROOF_DEADLINE_MS, 'the proof'); } catch (e) { unspend(sender, 'proof', { exit: true }); throw e; } const provedAt = _deps.now(); const env = await toLegacy(tx, { sender });
    j.step = 'checking'; const sim = await simulate(env.transactionBase64); if (!sim.ok) throw refuse('CHAIN_REFUSED', `The chain would refuse this transaction: ${sim.error}. Nothing was moved.`, { logs: sim.logs });
    const total = take.reduce((s, n) => s + n.amount, 0n);
    return { ...env, versioned: false, kind: 'consolidate', wallet: sender, to: sender, toName: '', token: { symbol: asset.symbol, mint: asset.mint, decimals: asset.decimals, program: asset.program }, amount: human(total, asset.decimals), notesSpent: take.length, notesLeft: notes.free.length - take.length + 1,
      fee: { lamports: 0, sol: '0', to: '' }, simulated: !sim.skipped, merged: null, provedAt, expiresAt: provedAt + PRIVATE.proofTtlS, visible: VISIBILITY.consolidate, warnings: sim.note ? [sim.note] : [], next: { tool: 'ember_private_balance', args: { session: '<the session>' }, afterSeconds: 10 } };
  });
  return jobAnswer(job, session);
}
/** Swap out of the private balance and back in. On the default Ring a swap through public liquidity is public: this prepares the first of three public steps and says so. */
export async function prepareSwap({ sender, session, from = 'SOL', to, amount, slippageBps = 300 } = {}, ctx = {}) {
  await assertOpen(); if (!isPubkey(sender)) throw refuse('INPUT', 'sender: the Solana address PayBox will sign with (base58)'); requireSession(session, sender); await requireMember(sender, { open: true });
  const a = await assetOf(from, ctx); const b = await assetOf(to, ctx); if (a.asset === b.asset) throw refuse('INPUT', 'from and to are the same token');
  const why = UNSUPPORTED(b.chain); if (why) throw refuse('TOKEN', `${b.symbol} cannot be held privately here (${why}), so the swap could not come back into the private balance.`);
  const want = amountRaw(amount, a.decimals); const AT = await _deps.tokens(); const q = await AT.quoteAny({ from: a.sol ? 'SOL' : a.mint, to: b.sol ? 'SOL' : b.mint, amount: human(want, a.decimals), slippageBps }, ctx);
  const fee = await feeOf(); const job = startJob(sender, 'withdraw', `withdraw|${a.asset}|${sender}|${want}`, { to: sender, toName: '', token: a.symbol, amount: human(want, a.decimals) }, (j, aw) => runSpend(j, aw, { kind: 'withdraw', asset: a, amount: want, to: sender, toName: '', fee }));
  const first = await jobAnswer(job, session, Math.min(800, PRIVATE.answerWaitMs)); /* the quote already took its share of the call's six seconds */
  return { ...first, swap: { from: a.symbol, to: b.symbol, amountIn: q.quote.amountIn, amountOut: q.quote.amountOut, minimumAmountOut: q.quote.minimumAmountOut, priceImpactPct: q.quote.priceImpactPct, route: q.quote.route, slippageBps: q.quote.slippageBps },
    plan: [
      { step: 1, tool: 'ember_private_proposal', args: { sender, session, job: job.id }, what: `withdraw ${human(want, a.decimals)} ${a.symbol} from the private balance to the wallet`, visible: VISIBILITY.withdraw },
      { step: 2, tool: 'ember_swap', args: { sender, from: a.sol ? 'SOL' : a.mint, to: b.sol ? 'SOL' : b.mint, amount: human(want, a.decimals), slippage_bps: q.quote.slippageBps }, what: `swap it for about ${q.quote.amountOut} ${b.symbol} on Jupiter`, visible: 'Public: an ordinary swap by this wallet.' },
      { step: 3, tool: 'ember_private_deposit', args: { sender, token: b.sol ? 'SOL' : b.mint, amount: q.quote.minimumAmountOut }, what: `deposit the ${b.symbol} back (at least ${q.quote.minimumAmountOut} arrives; read ember_wallet for the exact figure and deposit that)`, visible: VISIBILITY.deposit },
    ],
    warnings: [...(q.warnings || []), 'All three steps are public: the chain shows this wallet take the amount out, swap it and put the result back. What stays private is the rest of the balance and whatever happens to it afterwards. A swap with hidden amounts needs a venue inside the Ring, and none is live yet.'] };
}

// ---------------------------------------------------------------- reads
const N_STATUS = () => ({ send: maxNotes('transfer'), sendWithoutChange: maxNotes('transfer', { exact: true }), withdrawSol: maxNotes('withdrawSol'), withdrawToken: maxNotes('withdrawSpl'), consolidate: maxNotes('merge') });
/** What an agent reads first: is this open, what it costs, what the chain will show, and where one wallet stands. No session: all of it is public. */
export async function statusView({ address = '' } = {}) {
  const out = { enabled: PRIVATE.enabled, exitOnly: PRIVATE.enabled && PRIVATE.exitOnly, why: PRIVATE.enabled && PRIVATE.exitOnly ? `being wound down: no new joins, deposits, private sends or swaps. ${EXIT_WORDS}` : PRIVATE.why(), network: RINGS.network, program: RING_PROGRAM_ID, registry: REGISTRY_PROGRAM_ID, tree: RING_TREE, sdk: RINGS_SDK,
    tokens: 'SOL, SPL tokens, and Token-2022 tokens without a transfer fee, a transfer hook, a permanent delegate or frozen accounts', visibility: VISIBILITY,
    limits: { notesPerTransaction: N_STATUS(), sessionHours: PRIVATE.sessionS / 3600, proposalSeconds: PRIVATE.proofTtlS, minDepositSol: human(PRIVATE.minDepositLamports, 9), publicSolReserve: human(PRIVATE.solReserveLamports, 9), privateTransactionsPerWalletPerDay: PRIVATE.proofsPerWallet },
    fees: { network: 'paid by the wallet from its PUBLIC balance on every transaction', joinRentSol: '0.0016', emberLamports: Number(PRIVATE.feeLamports), emberSol: human(PRIVATE.feeLamports, 9), ring: 'the Ring\'s own fee per transaction is zero today; its fee authority can change it' },
    mergeService: PRIVATE.platformMerge, swap: 'A swap through public liquidity is public: ember_private_swap prepares withdraw, swap, deposit as three transactions. Amounts stay hidden only in ember_private_send.', agentApi: AGENT.version, wallet: null };
  if (address) { if (!isPubkey(address)) throw refuse('INPUT', 'address: a Solana address (base58)'); if (!PRIVATE.enabled) out.wallet = { address, joined: 'unknown', record: registryAddress(address).toBase58(), canBePaidPrivately: null }; else { const st = await recordState(address); out.wallet = { address, joined: st.state, record: st.record, canBePaidPrivately: st.state !== 'none', rotated: st.rotated, note: st.state === 'none' ? JOIN_FIRST : st.state === 'other' ? OTHER_KEYS : st.rotated ? ROTATED : 'Joined through Ember: open a session to read the balance.' }; } }
  return out;
}
async function describe(assets) {
  const { spr } = await loadRingsSdk(); const sol = String(spr.SOL_MINT); const out = new Map(); const mints = assets.filter(a => a !== sol); if (assets.includes(sol)) out.set(sol, { symbol: 'SOL', mint: WSOL, decimals: 9, sol: true });
  if (mints.length) { const AT = await _deps.tokens(); const names = await AT.namesFor(mints).catch(() => new Map()); for (const m of mints) { let decimals = names.get(m)?.decimals; if (!Number.isInteger(decimals)) decimals = await AT.onChainMint(m).then(c => c.decimals).catch(() => null); out.set(m, { symbol: names.get(m)?.symbol || `${m.slice(0, 4)}…`, mint: m, decimals: Number.isInteger(decimals) ? decimals : null /* unknown: never guessed, a figure off by a power of ten is worse than none */, sol: false }); } }
  return out;
}
/** The private balance, decrypted here: every token with its amount, its notes, and what one transaction can move right now. */
export async function balanceView({ session, waitMs = 4000 } = {}) {
  assertOn(); const wallet = requireSession(session); await requireMember(wallet); const aw = await openWallet(wallet);
  let synced = true, over = false; try { synced = await Promise.race([sync(aw).then(() => true), new Promise(r => { const t = setTimeout(() => r(false), waitMs); t.unref?.(); })]); } catch (e) { if (!aw.syncedAtMs) throw e; synced = false; over = e instanceof PrivateError && e.code === 'BUDGET'; /* over the day's reads: what was last read is still shown, and said to be old */ }
  const held = [...new Set(aw.state.utxos().filter(e => !e.spent && e.utxo.amount > 0n && e.utxo.ringProgramId === undefined).map(e => String(e.utxo.asset)))]; const info = await describe(held); const assets = held.filter(a => info.get(a).decimals !== null); const unread = held.length - assets.length;
  const AT = await _deps.tokens(); const prices = await AT.pricesFor([...info.values()].map(i => i.mint)).catch(() => new Map()); const fee = PRIVATE.feeLamports > 0n;
  const balances = assets.map(a => { const i = info.get(a); const n = spendable(aw, a); const total = n.all.reduce((s, x) => s + x.amount, 0n); const kind = i.sol ? 'withdrawSol' : 'withdrawSpl'; const px = Number(prices.get(i.mint) || 0); const amount = human(total, i.decimals);
    return { symbol: i.symbol, mint: i.mint, decimals: i.decimals, amount, raw: total.toString(), notes: n.all.length, sendableNow: human(planSpend(n.free.map(x => x.amount), 0n, maxNotes('transfer', { fee }), maxNotes('transfer', { fee, exact: true })).maxNow, i.decimals), withdrawableNow: human(planSpend(n.free.map(x => x.amount), 0n, maxNotes(kind, { fee })).maxNow, i.decimals), held: human(n.held, i.decimals), priceUsd: px, usd: Math.round(Number(amount) * px * 100) / 100 }; }).sort((x, y) => y.usd - x.usd || (x.symbol < y.symbol ? -1 : 1));
  return { wallet, status: synced ? 'ready' : over ? 'stale' : 'syncing', balances, totalUsd: Math.round(balances.reduce((s, b) => s + b.usd, 0) * 100) / 100, syncedAt: Math.floor(aw.syncedAtMs / 1000), visible: VISIBILITY.balance,
    note: unread ? `${unread} token${unread === 1 ? '' : 's'} in this balance could not be described right now (the mint did not answer) and ${unread === 1 ? 'is' : 'are'} left out: call again.` : synced ? (balances.length ? '' : 'The private balance is empty. A deposit shows a few seconds after it confirms.') : over ? `This wallet has read its private balance too often today on this server: these figures are from ${new Date(aw.syncedAtMs).toISOString().slice(11, 16)} UTC and may be behind. Fresh reads come back tomorrow.` : 'Still reading the Ring: these figures may be behind. Call again in a few seconds.' };
}
/** The wallet's private history as the indexer holds it: deposits, private transfers in and out, withdrawals, merges. */
export async function historyView({ session, limit = 10 } = {}) {
  assertOn(); const wallet = requireSession(session); await requireMember(wallet); const aw = await openWallet(wallet); await Promise.race([Promise.resolve().then(() => sync(aw)).catch(e => { if (!aw.syncedAtMs) throw e; }), new Promise(r => { const t = setTimeout(r, 4000); t.unref?.(); })]); /* a refused or slow read shows what the last one found */
  const rows = [...aw.spr.getPrivateTransactions(aw.state)].sort((a, b) => (a.id.slot < b.id.slot ? 1 : a.id.slot > b.id.slot ? -1 : 0)).slice(0, Math.max(1, Math.min(50, Number(limit) || 10))); const info = await describe([...new Set(rows.map(r => String(r.asset)))]);
  const KIND = { deposit: 'deposit', privateTransfer: 'private transfer', publicWithdrawal: 'withdrawal', merge: 'merge', split: 'split', ringEntry: 'ring entry' }; const DIR = { inbound: 'in', outbound: 'out', selfTransfer: 'self' };
  return { wallet, rows: rows.map(r => { const i = info.get(String(r.asset)) || { symbol: '?', decimals: 0, mint: String(r.asset) }; const signature = typeof r.id.signature === 'string' ? r.id.signature : encode58(r.id.signature); return { kind: KIND[r.kind] || r.kind, direction: DIR[r.direction] || r.direction, token: i.symbol, mint: i.mint, amount: i.decimals === null ? '?' : human(r.amount, i.decimals), signature, slot: Number(r.id.slot), explorer: signature ? explorer(signature) : '' }; }), at: _deps.now() };
}
const B58 = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
function encode58(bytes) { const b = Buffer.from(bytes); let x = BigInt(`0x${b.toString('hex') || '0'}`); let out = ''; while (x > 0n) { out = B58[Number(x % 58n)] + out; x /= 58n; } for (const v of b) { if (v !== 0) break; out = `1${out}`; } return out; }

// ---------------------------------------------------------------- the demo server: an in-memory Ring per process, memo transactions, nothing on chain
const DEMO = { wallets: new Map(), jobs: new Map() };
export const resetPrivateDemo = () => { DEMO.wallets.clear(); DEMO.jobs.clear(); };
const demoWallet = w => { let v = DEMO.wallets.get(w); if (!v) { if (DEMO.wallets.size >= 5000) DEMO.wallets.delete(DEMO.wallets.keys().next().value); v = { joined: false, bal: new Map(), history: [] }; DEMO.wallets.set(w, v); } return v; };
const demoNote = 'demo: the transaction is only a memo (approving it writes that memo on chain); no funds move and nothing private happens';
function demoAsset(token, rows = [], AT) { const s = String(token || 'SOL').trim(); if (!s || s.toUpperCase() === 'SOL' || s === WSOL) return { symbol: 'SOL', mint: WSOL, decimals: 9, program: 'native', usd: 212.4 }; const t = AT.demoResolve(s, rows); return { symbol: t.symbol, mint: t.mint, decimals: t.decimals, program: t.program || 'spl', usd: Number(t.priceUsd) || 1 }; }
const demoSig = text => encode58(createHash('sha512').update(text).digest());
export function demoStatus({ address = '' } = {}) { const w = address && isPubkey(address) ? demoWallet(address) : null; return { enabled: true, why: '', network: 'mainnet', program: RING_PROGRAM_ID, registry: REGISTRY_PROGRAM_ID, tree: RING_TREE, sdk: RINGS_SDK, tokens: 'SOL, SPL tokens, and Token-2022 tokens without a transfer fee, a transfer hook, a permanent delegate or frozen accounts', visibility: VISIBILITY, limits: { notesPerTransaction: N_STATUS(), sessionHours: PRIVATE.sessionS / 3600, proposalSeconds: PRIVATE.proofTtlS, minDepositSol: '0.001', publicSolReserve: '0.005', privateTransactionsPerWalletPerDay: PRIVATE.proofsPerWallet }, fees: { network: 'paid by the wallet from its PUBLIC balance on every transaction', joinRentSol: '0.0016', emberLamports: 0, emberSol: '0', ring: 'zero today' }, mergeService: false, swap: 'A swap through public liquidity is public: ember_private_swap prepares withdraw, swap, deposit as three transactions.', agentApi: AGENT.version, wallet: w ? { address, joined: w.joined ? 'ember' : 'none', record: registryAddress(address).toBase58(), canBePaidPrivately: w.joined, note: w.joined ? 'Joined (demo).' : JOIN_FIRST } : null, demo: true }; }
export function demoJoin({ sender } = {}) { if (!isPubkey(sender)) throw refuse('INPUT', 'sender: the Solana address PayBox will sign with (base58)'); const w = demoWallet(sender); if (w.joined) throw refuse('ALREADY_JOINED', 'This wallet has already joined the Ring through Ember. Open a session with ember_private_unlock.'); w.joined = true; const claim = newClaim(); const transactionBase64 = memoTx(sender, 'ember demo: join the Ring');
  return { transactionBase64, versioned: false, bytes: Buffer.from(transactionBase64, 'base64').length, computeUnits: 0, priorityMicroLamports: 0, networkFeeLamports: 5000, kind: 'join', wallet: sender, claim, record: registryAddress(sender).toBase58(), rentLamports: 1_586_880, rentSol: '0.00158688', permanent: true, visible: VISIBILITY.join, operator: VISIBILITY.operator, warnings: [...JOIN_WARNINGS, demoNote], next: sessionNext(sender, claim), demo: true }; }
export function demoUnlock({ sender } = {}) { if (!isPubkey(sender)) throw refuse('INPUT', 'sender: the Solana address PayBox will sign with (base58)'); if (!demoWallet(sender).joined) throw refuse('NOT_JOINED', JOIN_FIRST); const claim = newClaim(); const memo = claimMemo(sender, claim); const transactionBase64 = memoTx(sender, memo);
  return { transactionBase64, versioned: false, bytes: Buffer.from(transactionBase64, 'base64').length, kind: 'unlock', wallet: sender, claim, memo, sessionHours: PRIVATE.sessionS / 3600, visible: VISIBILITY.unlock, warnings: [demoNote], next: sessionNext(sender, claim), demo: true }; }
export function demoSession({ sender, claim, signature } = {}) { if (!isPubkey(sender)) throw refuse('INPUT', 'sender: the wallet that signed (base58)'); if (!/^[A-Za-z0-9_-]{16,64}$/.test(String(claim || ''))) throw refuse('INPUT', 'claim: the claim returned by ember_private_join, ember_private_deposit or ember_private_unlock'); if (String(signature || '').length < 32) throw refuse('INPUT', 'signature: the transaction signature PayBox reported (base58)'); if (!demoWallet(sender).joined) throw refuse('NOT_JOINED', JOIN_FIRST); return { wallet: sender, joined: true, ...demoSessionToken(sender), note: 'demo: any signature opens a session here, and the session opens nothing outside this demo', demo: true }; }
export async function demoDeposit({ sender, token = 'SOL', amount } = {}, rows = []) { if (!isPubkey(sender)) throw refuse('INPUT', 'sender: the Solana address PayBox will sign with (base58)'); const w = demoWallet(sender); if (!w.joined) throw refuse('NOT_JOINED', JOIN_FIRST); const a = demoAsset(token, rows, await _deps.tokens()); const raw = amountRaw(amount, a.decimals); const cur = w.bal.get(a.mint) || { ...a, raw: 0n, notes: 0 }; cur.raw += raw; cur.notes += 1; w.bal.set(a.mint, cur); const claim = newClaim(); const transactionBase64 = memoTx(sender, `ember demo: deposit ${human(raw, a.decimals)} ${a.symbol} into the private balance`); w.history.unshift({ kind: 'deposit', direction: 'in', token: a.symbol, mint: a.mint, amount: human(raw, a.decimals), signature: demoSig(`dep${sender}${w.history.length}`), slot: 300_000_000 + w.history.length });
  return { transactionBase64, versioned: false, bytes: Buffer.from(transactionBase64, 'base64').length, computeUnits: 0, priorityMicroLamports: 0, networkFeeLamports: 5000, kind: 'deposit', wallet: sender, claim, token: { symbol: a.symbol, mint: a.mint, decimals: a.decimals, program: a.program }, amount: human(raw, a.decimals), createsVault: false, visible: VISIBILITY.deposit, warnings: [demoNote], next: { ...sessionNext(sender, claim), then: { tool: 'ember_private_balance', when: 'about 10 seconds after the deposit confirms, with the session' } }, demo: true }; }
export function demoBalance({ session } = {}) { const wallet = demoRequireSession(session); const w = demoWallet(wallet); const balances = [...w.bal.values()].filter(b => b.raw > 0n).map(b => { const amount = human(b.raw, b.decimals); return { symbol: b.symbol, mint: b.mint, decimals: b.decimals, amount, raw: b.raw.toString(), notes: b.notes, sendableNow: amount, withdrawableNow: amount, held: '0', priceUsd: b.usd, usd: Math.round(Number(amount) * b.usd * 100) / 100 }; }).sort((x, y) => y.usd - x.usd);
  return { wallet, status: 'ready', balances, totalUsd: Math.round(balances.reduce((s, b) => s + b.usd, 0) * 100) / 100, syncedAt: _deps.now(), visible: VISIBILITY.balance, note: balances.length ? '' : 'A deposit shows a few seconds after it confirms.', demo: true }; }
export function demoHistory({ session, limit = 10 } = {}) { const wallet = demoRequireSession(session); return { wallet, rows: demoWallet(wallet).history.slice(0, Math.max(1, Math.min(50, Number(limit) || 10))).map(r => ({ ...r, explorer: explorer(r.signature) })), at: _deps.now(), demo: true }; }
function demoJob(sender, session, result, about) { const id = randomBytes(8).toString('hex'); DEMO.jobs.set(id, { wallet: sender, result }); if (DEMO.jobs.size > 500) DEMO.jobs.delete(DEMO.jobs.keys().next().value); return { job: id, status: 'ready', step: 'ready', kind: result.kind, ...about, next: { tool: 'ember_private_proposal', args: { sender, session, job: id }, afterSeconds: 0 }, demo: true }; }
function demoTake(sender, a, amount) { const w = demoWallet(sender); if (!w.joined) throw refuse('NOT_JOINED', JOIN_FIRST); const cur = w.bal.get(a.mint); const raw = String(amount).trim().toLowerCase() === 'max' ? (cur?.raw || 0n) : amountRaw(amount, a.decimals); if (!cur || raw <= 0n || cur.raw < raw) throw refuse('INSUFFICIENT', `The private balance holds ${human(cur?.raw || 0n, a.decimals)} ${a.symbol}, less than ${String(amount) === 'max' ? 'anything' : human(raw, a.decimals)}.`); cur.raw -= raw; cur.notes = cur.raw > 0n ? 1 : 0; return raw; }
const demoResult = (sender, kind, a, raw, to, toName, text, visible) => { const transactionBase64 = memoTx(sender, text); const now = _deps.now(); return { transactionBase64, versioned: false, bytes: Buffer.from(transactionBase64, 'base64').length, computeUnits: 0, priorityMicroLamports: 0, networkFeeLamports: 5000, kind, wallet: sender, to, toName, token: { symbol: a.symbol, mint: a.mint, decimals: a.decimals, program: a.program }, amount: human(raw, a.decimals), notesSpent: 1, fee: { lamports: 0, sol: '0', to: '' }, simulated: false, merged: null, provedAt: now, expiresAt: now + PRIVATE.proofTtlS, visible, warnings: [demoNote], next: { tool: 'ember_private_balance', args: { session: '<the session>' }, afterSeconds: 10 }, demo: true }; };
export async function demoSend({ sender, session, to, token = 'SOL', amount } = {}, rows = []) { demoRequireSession(session, sender); const AT = await _deps.tokens(); const a = demoAsset(token, rows, AT); if (!isPubkey(to)) throw refuse('INPUT', 'to: a Solana address (the demo resolves no names)'); if (to === sender) throw refuse('INPUT', 'to: that is the sender itself'); if (!demoWallet(to).joined) throw refuse('RECIPIENT_NOT_IN_RING', `${short(to)} has no Ring record, so nothing can be sent to it privately. Ask them to join (ember_private_join in PayBox), or use ember_private_withdraw with \`to\` to pay them publicly from the private balance (the amount would be visible).`);
  const raw = demoTake(sender, a, amount); const r = demoWallet(to); const cur = r.bal.get(a.mint) || { ...a, raw: 0n, notes: 0 }; cur.raw += raw; cur.notes += 1; r.bal.set(a.mint, cur); const sig = demoSig(`send${sender}${to}${raw}${demoWallet(sender).history.length}`); demoWallet(sender).history.unshift({ kind: 'private transfer', direction: 'out', token: a.symbol, mint: a.mint, amount: human(raw, a.decimals), signature: sig, slot: 300_000_100 }); r.history.unshift({ kind: 'private transfer', direction: 'in', token: a.symbol, mint: a.mint, amount: human(raw, a.decimals), signature: sig, slot: 300_000_100 });
  return demoJob(sender, session, demoResult(sender, 'send', a, raw, to, '', `ember demo: a private transfer to ${to}`, VISIBILITY.send), { to, toName: '', token: a.symbol, amount: human(raw, a.decimals) }); }
export async function demoWithdraw({ sender, session, to = '', token = 'SOL', amount } = {}, rows = []) { demoRequireSession(session, sender); const a = demoAsset(token, rows, await _deps.tokens()); const dest = to || sender; if (!isPubkey(dest)) throw refuse('INPUT', 'to: a Solana address (the demo resolves no names)'); const raw = demoTake(sender, a, amount); demoWallet(sender).history.unshift({ kind: 'withdrawal', direction: 'out', token: a.symbol, mint: a.mint, amount: human(raw, a.decimals), signature: demoSig(`wd${sender}${raw}${demoWallet(sender).history.length}`), slot: 300_000_200 });
  return demoJob(sender, session, demoResult(sender, 'withdraw', a, raw, dest, '', `ember demo: withdraw ${human(raw, a.decimals)} ${a.symbol} to ${dest}`, VISIBILITY.withdraw), { to: dest, toName: '', token: a.symbol, amount: human(raw, a.decimals) }); }
export async function demoConsolidate({ sender, session, token = 'SOL' } = {}, rows = []) { demoRequireSession(session, sender); const a = demoAsset(token, rows, await _deps.tokens()); const cur = demoWallet(sender).bal.get(a.mint); if (!cur || cur.notes < 2) throw refuse('NOTHING_TO_MERGE', `There is nothing to consolidate: the ${a.symbol} balance is ${cur?.notes ? 'already one note' : 'empty'}.`); const n = cur.notes; cur.notes = 1;
  return demoJob(sender, session, { ...demoResult(sender, 'consolidate', a, cur.raw, sender, '', `ember demo: merge ${n} notes`, VISIBILITY.consolidate), notesSpent: n, notesLeft: 1 }, { token: a.symbol }); }
export async function demoSwap({ sender, session, from = 'SOL', to, amount, slippageBps = 300 } = {}, rows = []) { demoRequireSession(session, sender); const AT = await _deps.tokens(); const a = demoAsset(from, rows, AT), b = demoAsset(to, rows, AT); if (a.mint === b.mint) throw refuse('INPUT', 'from and to are the same token'); const q = AT.demoQuoteAny({ from: a.symbol === 'SOL' ? 'SOL' : a.mint, to: b.symbol === 'SOL' ? 'SOL' : b.mint, amount: String(amount), slippageBps }, rows);
  const first = await demoWithdraw({ sender, session, token: a.symbol === 'SOL' ? 'SOL' : a.mint, amount }, rows);
  return { ...first, swap: { from: a.symbol, to: b.symbol, amountIn: q.quote.amountIn, amountOut: q.quote.amountOut, minimumAmountOut: q.quote.minimumAmountOut, priceImpactPct: q.quote.priceImpactPct, route: q.quote.route, slippageBps: q.quote.slippageBps },
    plan: [{ step: 1, tool: 'ember_private_proposal', args: { sender, session, job: first.job }, what: `withdraw ${first.amount} ${a.symbol} from the private balance to the wallet`, visible: VISIBILITY.withdraw }, { step: 2, tool: 'ember_swap', args: { sender, from: a.symbol === 'SOL' ? 'SOL' : a.mint, to: b.symbol === 'SOL' ? 'SOL' : b.mint, amount: first.amount, slippage_bps: q.quote.slippageBps }, what: `swap it for about ${q.quote.amountOut} ${b.symbol} on Jupiter`, visible: 'Public: an ordinary swap by this wallet.' }, { step: 3, tool: 'ember_private_deposit', args: { sender, token: b.symbol === 'SOL' ? 'SOL' : b.mint, amount: q.quote.minimumAmountOut }, what: `deposit the ${b.symbol} back (at least ${q.quote.minimumAmountOut} arrives)`, visible: VISIBILITY.deposit }],
    warnings: ['All three steps are public: the chain shows this wallet take the amount out, swap it and put the result back. What stays private is the rest of the balance and whatever happens to it afterwards.', demoNote] }; }
export function demoCollect({ session, sender = '', job } = {}) { const wallet = demoRequireSession(session, sender); const j = DEMO.jobs.get(String(job || '')); if (!j || j.wallet !== wallet) throw refuse('UNKNOWN_JOB', 'Unknown job (it may have expired after ten minutes, or the server restarted): prepare the transaction again.', { status: 404 }); return { job: String(job), status: 'ready', ...j.result }; }

/** For the tests and the operator's spike: the notes a wallet holds, without going through a session. */
export async function _walletForTests(wallet) { return openWallet(wallet); }
export const _jobs = jobs;
/** The size table itself, for the test that asks what happens when a release of the SDK moves a byte. */
export const _sizes = SIZE;
export const RING_COSTS = RING_CREDITS;
