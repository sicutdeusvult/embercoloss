// 🧧🌑 The pure, verifiable core of the two sealed modules (Red Packet, Blackout): commitment, allocation, envelope proofs, and the
// re-run that checks an unsealed round. The engine (sealed.mjs) uses it to draw a round; the coin page imports this same file to re-run a
// round inside the visitor's browser; `npm run sealed:verify` uses it from a terminal. One implementation, three places.
//
// Nothing here reads the environment, the disk, a clock or a network, and nothing here is Node-only: integers and SHA-256 only (no floats,
// no Math.log, no platform crypto), so the same inputs give the same envelopes in Node, in a browser and in any other language that
// follows the comments. SHA-256 and HMAC are implemented below for that reason; tests/sealed.test.mjs holds them to node:crypto.
import { Buffer } from 'buffer';
import { PublicKey } from '@solana/web3.js';

// ------------------------------------------------------------------------------------------------------------------- SHA-256 (FIPS 180-4)
const K256 = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da, 0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2]);
/** SHA-256 of a byte array, as 32 bytes. */
export function sha256(input) {
  const msg = input instanceof Uint8Array ? input : Uint8Array.from(input); const len = msg.length; const total = (len + 9 + 63) & ~63;
  const data = new Uint8Array(total); data.set(msg); data[len] = 0x80; const view = new DataView(data.buffer);
  view.setUint32(total - 8, Math.floor(len / 0x20000000)); view.setUint32(total - 4, (len << 3) >>> 0);
  const h = new Uint32Array([0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19]); const w = new Uint32Array(64);
  const rotr = (x, n) => (x >>> n) | (x << (32 - n));
  for (let off = 0; off < total; off += 64) {
    for (let i = 0; i < 16; i++) w[i] = view.getUint32(off + i * 4);
    for (let i = 16; i < 64; i++) { const a = w[i - 15], b = w[i - 2]; w[i] = (w[i - 16] + (rotr(a, 7) ^ rotr(a, 18) ^ (a >>> 3)) + w[i - 7] + (rotr(b, 17) ^ rotr(b, 19) ^ (b >>> 10))) >>> 0; }
    let [a, b, c, d, e, f, g, hh] = h;
    for (let i = 0; i < 64; i++) {
      const t1 = (hh + (rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25)) + ((e & f) ^ (~e & g)) + K256[i] + w[i]) >>> 0; const t2 = ((rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22)) + ((a & b) ^ (a & c) ^ (b & c))) >>> 0;
      hh = g; g = f; f = e; e = (d + t1) >>> 0; d = c; c = b; b = a; a = (t1 + t2) >>> 0;
    }
    h[0] = (h[0] + a) >>> 0; h[1] = (h[1] + b) >>> 0; h[2] = (h[2] + c) >>> 0; h[3] = (h[3] + d) >>> 0; h[4] = (h[4] + e) >>> 0; h[5] = (h[5] + f) >>> 0; h[6] = (h[6] + g) >>> 0; h[7] = (h[7] + hh) >>> 0;
  }
  const out = new Uint8Array(32); const ov = new DataView(out.buffer); for (let i = 0; i < 8; i++) ov.setUint32(i * 4, h[i]); return out;
}
/** HMAC-SHA256 (RFC 2104), as 32 bytes. */
export function hmacSha256(key, message) {
  let k = key instanceof Uint8Array ? key : Uint8Array.from(key); if (k.length > 64) k = sha256(k); const block = new Uint8Array(64); block.set(k);
  const inner = new Uint8Array(64 + message.length), outer = new Uint8Array(96); for (let i = 0; i < 64; i++) { inner[i] = block[i] ^ 0x36; outer[i] = block[i] ^ 0x5c; }
  inner.set(message, 64); outer.set(sha256(inner), 64); return sha256(outer);
}

// ------------------------------------------------------------------------------------------------------------------- the round
const DOMAIN = { commit: 'ember/sealed/commit/v1', seed: 'ember/sealed/seed/v1', snapshot: 'ember/sealed/snapshot/v1', leaf: 'ember/sealed/leaf/v1', node: 'ember/sealed/node/v1', salt: 'ember/sealed/salt/v1', memo: 'EMBR' };
const u32 = n => { const b = Buffer.alloc(4); b.writeUInt32BE(Number(n) >>> 0); return b; };
const u64 = n => { const b = Buffer.alloc(8); b.writeBigUInt64BE(BigInt(n)); return b; };
const str = s => { const b = Buffer.from(String(s), 'utf8'); return Buffer.concat([u32(b.length), b]); };
const sha = (...parts) => Buffer.from(sha256(Buffer.concat(parts.map(p => (Buffer.isBuffer(p) ? p : Buffer.from(p))))));
const hex = b => Buffer.from(b).toString('hex');
const unhex = (h, name = 'value') => { if (typeof h !== 'string' || !/^([0-9a-f]{2})+$/i.test(h)) throw new Error(`${name} must be hex`); return Buffer.from(h, 'hex'); };
const key32 = owner => new PublicKey(String(owner)).toBuffer();
/** ⌊√n⌋ for a BigInt, exact (Newton). */
export function isqrt(n) { n = BigInt(n); if (n < 0n) throw new Error('isqrt of a negative'); if (n < 2n) return n; let x = n, y = (x + 1n) / 2n; while (y < x) { x = y; y = (x + n / x) / 2n; } return x; }
/** A holder's tickets: ⌊√(whole tokens)⌋ + 1, the SuperLotto weight, so a small bag can win and a whale cannot buy the round. */
export const ticketsOf = (amountRaw, decimals = 6) => isqrt(BigInt(amountRaw) / 10n ** BigInt(decimals)) + 1n;
/** The canonical snapshot: owners sorted by address, raw balances as decimal strings, duplicates and empty balances refused. */
export function canonicalSnapshot(holders) {
  const seen = new Set(); const rows = [];
  for (const h of holders || []) { const owner = String(h?.owner || ''); const amount = BigInt(h?.amount ?? 0); if (!owner || amount <= 0n) throw new Error('snapshot rows need an owner and a positive balance'); if (seen.has(owner)) throw new Error(`duplicate owner in the snapshot: ${owner}`); seen.add(owner); key32(owner); rows.push({ owner, amount: amount.toString() }); }
  return rows.sort((a, b) => (a.owner < b.owner ? -1 : a.owner > b.owner ? 1 : 0));
}
export function snapshotHash(snapshot) { const rows = canonicalSnapshot(snapshot); return hex(sha(DOMAIN.snapshot, u32(rows.length), ...rows.flatMap(r => [key32(r.owner), u64(r.amount)]))); }
const paramBytes = (mode, p) => (mode === 'blackout' ? Buffer.concat([u32(p.v), u32(p.envelopes), u32(p.winnerBps)]) : Buffer.concat([u32(p.v), u32(p.maxEnvelopes), u32(p.luckBps)]));
/** What the deposit memo commits to. Everything the draw depends on except the block that does not exist yet. */
export function commitmentOf({ pool, round, mode, params, snapshotHash: sh, secret }) { return hex(sha(DOMAIN.commit, str(pool), u32(round), str(mode), paramBytes(mode, params), unhex(sh, 'snapshotHash'), unhex(secret, 'secret'))); }
export function seedOf({ secret, entropy, pool, round }) { return hex(sha(DOMAIN.seed, unhex(secret, 'secret'), str(entropy), str(pool), u32(round))); }
/** The 42 bytes written in the clear into the deposit: "EMBR", version 1, the module (1 Red Packet, 2 Blackout), the round, the commitment. */
export function memoOf({ mode, round, commitment }) { return Buffer.concat([Buffer.from(DOMAIN.memo), Buffer.from([1, mode === 'blackout' ? 2 : 1]), u32(round), unhex(commitment, 'commitment')]); }
export function parseMemo(bytes) { const b = Buffer.from(bytes || []); if (b.length !== 42 || b.subarray(0, 4).toString() !== DOMAIN.memo || b[4] !== 1) return null; return { mode: b[5] === 2 ? 'blackout' : 'redpacket', round: b.readUInt32BE(6), commitment: hex(b.subarray(10)) }; }
/** A deterministic stream of 256-bit integers from the round's seed, one per call, separated by label. */
function stream(seedHex, label) { const seed = unhex(seedHex, 'seed'); let n = 0; const next = () => BigInt('0x' + hex(sha(seed, str(label), u32(n++)))); return { next, below: m => next() % BigInt(m) }; }
/** `k` distinct picks from `pool` ([{ owner, tickets }]), each drawn with probability tickets / remaining tickets (the SuperLotto draw). */
function weightedPicks(pool, k, rnd) {
  let left = pool.slice(); const picked = [];
  for (let i = 0; i < k && left.length; i++) { const total = left.reduce((a, m) => a + m.tickets, 0n); const roll = rnd.below(total); let acc = 0n, at = left.length - 1; for (let j = 0; j < left.length; j++) { acc += left[j].tickets; if (roll < acc) { at = j; break; } } picked.push(left[at]); left = left.filter((_, j) => j !== at); }
  return picked;
}
/** Fisher-Yates with the round's stream: the order the envelopes go out in says nothing about what is inside. */
function shuffled(items, rnd) { const a = items.slice(); for (let i = a.length - 1; i > 0; i--) { const j = Number(rnd.below(i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; }
/**
 * The allocation of one round. Pure: (mode, params, seed, snapshot, lamports) → envelopes [{ owner, lamports }], in delivery order,
 * summing to `lamports` exactly, every envelope at least 1 lamport.
 *   Red Packet: at most maxEnvelopes members. When there are more, the round's members are an EVEN draw: every member has the same chance of an envelope,
 *               whatever they hold (the size of the bag already counts once, in the amounts; counting it again in who is picked would square it).
 *               The floor part (10000 − luckBps of the pot) is split by ticket; the luck part by ticket × r², r uniform in 1 … 2²⁰ (most envelopes modest,
 *               a few several times their fair share). Over many rounds a member's share of the SOL is their share of the tickets.
 *   Blackout:   one ticket-weighted winner takes winnerBps of the pot; up to envelopes − 1 ticket-weighted decoys share the rest equally.
 */
export function allocate({ mode, params, seed, snapshot, lamports, decimals = 6 }) {
  const pot = BigInt(lamports); const members = canonicalSnapshot(snapshot).map(r => ({ owner: r.owner, tickets: ticketsOf(r.amount, decimals) }));
  if (!members.length) throw new Error('no members to allocate to'); if (pot < BigInt(members.length)) throw new Error('the pot is smaller than one lamport per member');
  let out;
  if (mode === 'blackout') {
    const winner = weightedPicks(members, 1, stream(seed, 'winner'))[0]; const decoys = weightedPicks(members.filter(m => m.owner !== winner.owner), Math.max(0, params.envelopes - 1), stream(seed, 'decoys'));
    if (!decoys.length) out = [{ owner: winner.owner, lamports: pot, winner: true }];
    else { const n = BigInt(decoys.length); let each = (pot - pot * BigInt(params.winnerBps) / 10_000n) / n; if (each < 1n) each = 1n; out = [{ owner: winner.owner, lamports: pot - each * n, winner: true }, ...decoys.map(d => ({ owner: d.owner, lamports: each }))]; } /* the division's remainder stays with the winner */
  } else {
    const chosen = members.length > params.maxEnvelopes ? shuffled(members, stream(seed, 'members')).slice(0, params.maxEnvelopes) : members; const rnd = stream(seed, 'luck');
    const luck = pot * BigInt(params.luckBps) / 10_000n; const floor = pot - luck; const W = chosen.reduce((a, m) => a + m.tickets, 0n);
    const scores = chosen.map(m => { const r = 1n + rnd.below(1n << 20n); return m.tickets * r * r; }); const S = scores.reduce((a, s) => a + s, 0n);
    const amounts = chosen.map((m, i) => floor * m.tickets / W + luck * scores[i] / S);
    let top = 0; for (let i = 1; i < scores.length; i++) if (scores[i] > scores[top]) top = i; /* rounding dust goes to the luckiest envelope */
    amounts[top] += pot - amounts.reduce((a, x) => a + x, 0n);
    for (let i = 0; i < amounts.length; i++) if (amounts[i] < 1n) { amounts[top] -= 1n - amounts[i]; amounts[i] = 1n; }
    out = chosen.map((m, i) => ({ owner: m.owner, lamports: amounts[i] }));
  }
  const ordered = shuffled(out, stream(seed, 'order'));
  if (ordered.reduce((a, e) => a + e.lamports, 0n) !== pot || ordered.some(e => e.lamports < 1n)) throw new Error('allocation does not conserve the pot');
  return ordered;
}
const saltOf = (secretHex, index) => Buffer.from(hmacSha256(unhex(secretHex, 'secret'), Buffer.concat([Buffer.from(DOMAIN.salt), u32(index)])));
const leafOf = ({ pool, round, index, owner, lamports, salt }) => sha(DOMAIN.leaf, str(pool), u32(round), u32(index), key32(owner), u64(lamports), salt);
const nodeOf = (a, b) => sha(DOMAIN.node, a, b);
function merkleLevels(leaves) { const levels = [leaves]; while (levels[levels.length - 1].length > 1) { const prev = levels[levels.length - 1]; const next = []; for (let i = 0; i < prev.length; i += 2) next.push(i + 1 < prev.length ? nodeOf(prev[i], prev[i + 1]) : prev[i]); levels.push(next); } return levels; }
/** Root of the round's salted envelopes (each leaf binds pool, round, position, owner, amount and a per-envelope salt only the keeper and the owner know). */
export function envelopeRoot({ pool, round, secret, envelopes }) { const leaves = envelopes.map((e, index) => leafOf({ pool, round, index, owner: e.owner, lamports: e.lamports, salt: saltOf(secret, index) })); return hex(merkleLevels(leaves).at(-1)[0]); }
/** One holder's proof of their own envelope: the leaf's inputs and the sibling path to the published root. Shows one envelope and nothing else. */
export function envelopeProof({ pool, round, secret, envelopes, owner }) {
  const index = envelopes.findIndex(e => e.owner === String(owner)); if (index < 0) return null;
  const leaves = envelopes.map((e, i) => leafOf({ pool, round, index: i, owner: e.owner, lamports: e.lamports, salt: saltOf(secret, i) })); const levels = merkleLevels(leaves); const proofPath = []; let at = index;
  for (let d = 0; d < levels.length - 1; d++) { const sib = at ^ 1; if (sib < levels[d].length) proofPath.push({ side: sib < at ? 'left' : 'right', hash: hex(levels[d][sib]) }); at >>= 1; }
  return { pool, round, index, owner: String(owner), lamports: envelopes[index].lamports.toString(), salt: hex(saltOf(secret, index)), path: proofPath, root: hex(levels.at(-1)[0]) };
}
/** Check a proof made by envelopeProof against a round's published root. Pure. */
export function verifyEnvelopeProof(proof, root) {
  try { let h = leafOf({ pool: proof.pool, round: proof.round, index: proof.index, owner: proof.owner, lamports: BigInt(proof.lamports), salt: unhex(proof.salt, 'salt') }); for (const step of proof.path || []) h = step.side === 'left' ? nodeOf(unhex(step.hash), h) : nodeOf(h, unhex(step.hash)); return hex(h) === String(root); } catch { return false; }
}
/**
 * Re-run an unsealed round from what Ember published. Pure: no key, no network. Returns { ok, checks: [{ name, ok, detail }], envelopes }.
 * It proves the envelopes follow from the commitment and the entropy block; `npm run sealed:verify -- --rpc` adds the chain side (the memo of
 * the deposit transaction, its amount, and the blockhash of the entropy slot).
 */
export function verifyRound(r) {
  const checks = []; const check = (name, ok, detail = '') => { checks.push({ name, ok: Boolean(ok), detail: String(detail) }); return Boolean(ok); }; let envelopes = [];
  try {
    if (!check('the round is unsealed (its secret is published)', typeof r?.secret === 'string' && /^[0-9a-f]{64}$/i.test(r.secret))) return { ok: false, checks, envelopes };
    const sh = snapshotHash(r.snapshot); check('the published snapshot hashes to the committed snapshot', sh === r.snapshotHash, `${sh} vs ${r.snapshotHash}`);
    const c = commitmentOf({ pool: r.pool, round: r.round, mode: r.mode, params: r.params, snapshotHash: sh, secret: r.secret }); check('the secret opens the commitment written in the deposit memo', c === r.commitment, `${c} vs ${r.commitment}`);
    check('the entropy block comes after the deposit', Number(r.entropy?.slot) >= Number(r.deposit?.slot) + Number(r.entropyDelaySlots || 0) && Boolean(r.entropy?.blockhash), `deposit slot ${r.deposit?.slot}, entropy slot ${r.entropy?.slot}`);
    check('the pot is the deposit plus what rolled over inside the vault', BigInt(r.lamports) === BigInt(r.depositLamports || 0) + BigInt(r.carryIn || 0), `${r.lamports} = ${r.depositLamports} + ${r.carryIn || 0}`);
    const seed = seedOf({ secret: r.secret, entropy: r.entropy.blockhash, pool: r.pool, round: r.round }); envelopes = allocate({ mode: r.mode, params: r.params, seed, snapshot: r.snapshot, lamports: r.lamports, decimals: r.decimals ?? 6 });
    check('the envelopes sum to the pot', envelopes.reduce((a, e) => a + e.lamports, 0n) === BigInt(r.lamports));
    check('the envelope count matches', envelopes.length === Number(r.envelopes), `${envelopes.length} vs ${r.envelopes}`);
    if (Array.isArray(r.refused) && r.refused.length) check('an envelope that could not be delivered is one of the round\'s real envelopes', r.refused.every(x => envelopes.some(e => e.owner === x.owner && e.lamports === BigInt(x.lamports))));
    const root = envelopeRoot({ pool: r.pool, round: r.round, secret: r.secret, envelopes }); check('the envelopes hash to the root published before delivery', root === r.root, `${root} vs ${r.root}`);
    if (Array.isArray(r.allocations)) check('the published allocation is the recomputed one', r.allocations.length === envelopes.length && r.allocations.every((a, i) => a.owner === envelopes[i].owner && BigInt(a.lamports) === envelopes[i].lamports));
  } catch (e) { check('the round could be recomputed', false, String(e?.message || e)); }
  return { ok: checks.every(c => c.ok), checks, envelopes };
}

/** The byte helpers the engine shares with the core (its simulated rounds hash the same way). */
export const coreBytes = { u32, u64, str, sha, hex, unhex };
