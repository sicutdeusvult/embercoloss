// 🧧 RED PACKET and 🌑 BLACKOUT: the two launch modules that pay through Solana Privacy Rings (rings.mjs).
//
// Both pay holders in SOL as PRIVATE transfers out of the coin's own Ring vault. On chain you can see the pot go in (one public
// deposit) and you can see which wallets were sent an envelope. You cannot see what is inside any of them: the amount and the asset
// of a Ring transfer are encrypted, and only the receiving wallet's viewing key opens them.
//
//   🧧 Red Packet (红包)  every round, up to 45 holders in the Ring each get an envelope. A quarter of the pot is split by ticket
//                         (⌊√balance⌋+1, the SuperLotto weight); three quarters is luck. Nobody but you knows your number.
//   🌑 Blackout           every round, 15 envelopes go out in ONE transaction. One of them holds 80% of the pot, the other 14
//                         share the rest. All fifteen look identical on chain, so the winner cannot be watched, copied or chased.
//
// Sealed, then proven. A hidden payout must not be an unaccountable one, so every round is committed BEFORE its luck exists and
// opened for everyone AFTER its seal period (7, 30 or 90 days, picked at launch):
//   1. commit    commitment = sha256(domain ‖ pool ‖ round ‖ mode ‖ params ‖ snapshotHash ‖ secret). It rides, in the clear, in the memo of
//                the round's deposit transaction, next to the public pot amount. The snapshot (who was eligible, with what balance)
//                is public data and is published with the round.
//   2. entropy   the blockhash of the first block at or after depositSlot + 32. It did not exist when the commitment landed, and the
//                rule leaves the keeper nothing to choose.
//   3. allocate  seed = sha256(domain ‖ secret ‖ blockhash ‖ pool ‖ round) drives a pure, integer-only allocation (allocate() below).
//                The Merkle root of the salted envelopes is published before anything is delivered.
//   4. deliver   private transfers, fifteen recipients per transaction, in an order shuffled by the seed.
//   5. unseal    when the seal period ends the secret is published. Anyone re-runs steps 1 to 3 (`npm run sealed:verify`, or the
//                pure verifyRound() below, which also runs in a browser) and gets every envelope, the root and the commitment back.
// Until the unseal, a holder can still prove their own envelope to anyone they choose: the salted leaf and its Merkle path.
//
// Who knows the amounts while a round is sealed: the keeper (it builds the transfers), the attested prover enclave, and each
// recipient for their own envelope. The chain, explorers, other holders and other winners do not.
//
// The Ring needs members. A private transfer can only go to a wallet with a record in the Ring's user registry, so a round is
// drawn among the holders who have one. With fewer than SEALED.minSet of them the round is paid as an ordinary public holder
// round instead (a hidden amount among two wallets hides nothing), and the coin page shows how many more members seal the next one.
//
// Exactly once. Every transaction's signature is written to the round BEFORE it is sent; a send whose outcome is unknown is looked
// up, never rebuilt, until its blockhash has expired. One round is open per coin at a time; the pot of the next one waits.
import fs from 'node:fs';
import path from 'node:path';
import { coreBytes, canonicalSnapshot, snapshotHash, commitmentOf, seedOf, memoOf, allocate, envelopeRoot, envelopeProof, verifyRound } from './sealed-core.mjs';
import { atomicWrite, readJsonSafe } from './fsutil.mjs';
import { RINGS, RingsError, MAX_PAYMENTS_PER_TRANSFER, RING_CREDITS, openVault, registeredOwners, ringsDerive, signatureOutcome, vaultAddress, payableRecipients, findCause, ringsErrorText } from './rings.mjs';

const int = (v, d) => { const n = Number(v); return Number.isFinite(n) && n > 0 ? Math.round(n) : d; };
export const SEAL_DAYS = [7, 30, 90];
export const SEALED_MODES = ['redpacket', 'blackout'];
export const isSealedMode = m => SEALED_MODES.includes(String(m || ''));
export const SEALED = {
  /** Fewer Ring members than this among the eligible holders: the round is public (a hidden split among a handful hides nothing). */
  get minSet() { return Math.max(3, int(process.env.SOLANA_SEALED_MIN_SET, 5)); },
  /** Largest holders checked against the registry per round (one RPC call per hundred). */
  get maxScan() { return Math.min(5000, int(process.env.SOLANA_SEALED_MAX_SCAN, 1000)); },
  /** A round's own file (snapshot, proof material) is kept this many days after it was unsealed, then only its summary line stays. */
  get keepDays() { return Math.max(30, int(process.env.SOLANA_SEALED_KEEP_DAYS, 90)); },
  /** A holder needs this share of the held supply to be eligible, the same floor as a holder round: 0.005%. */
  minSharePpm: 50,
  /** The entropy block is the first one at or after depositSlot + this many slots (about 13 seconds). */
  get entropyDelaySlots() { return Math.max(8, int(process.env.SOLANA_SEALED_ENTROPY_SLOTS, 32)); },
  defaultSealDays: 30,
  redpacket: { get intervalMin() { return int(process.env.SOLANA_REDPACKET_MINUTES, 60); }, get minUsd() { return int(process.env.SOLANA_REDPACKET_MIN_USD, 10); },
    /** Envelopes per round: three private transfers of fifteen. */ get maxEnvelopes() { return Math.min(150, Math.max(15, int(process.env.SOLANA_REDPACKET_ENVELOPES, 45))); },
    /** Share of the pot that is pure luck; the rest is split by ticket. */ get luckBps() { return Math.min(9500, Math.max(0, int(process.env.SOLANA_REDPACKET_LUCK_BPS, 7500))); } },
  blackout: { get intervalMin() { return int(process.env.SOLANA_BLACKOUT_MINUTES, 240); }, get minUsd() { return int(process.env.SOLANA_BLACKOUT_MIN_USD, 10); },
    /** One private transfer: the winner and up to fourteen decoys. */ envelopes: MAX_PAYMENTS_PER_TRANSFER,
    /** The winner's share of the pot; the decoys share the rest equally. */ get winnerBps() { return Math.min(9900, Math.max(5000, int(process.env.SOLANA_BLACKOUT_WINNER_BPS, 8000))); } },
};
export const normalizeSealDays = v => (SEAL_DAYS.includes(Number(v)) ? Number(v) : SEALED.defaultSealDays);
/** The parameters a round is drawn with. They are part of the commitment, so a later change of the environment cannot re-draw an old round. */
export function paramsFor(mode) {
  if (mode === 'blackout') return { v: 1, envelopes: SEALED.blackout.envelopes, winnerBps: SEALED.blackout.winnerBps };
  return { v: 1, maxEnvelopes: SEALED.redpacket.maxEnvelopes, luckBps: SEALED.redpacket.luckBps };
}

// ====================================================================================================== pure, verifiable core
// Commitment, allocation, envelope proofs and the re-run of an unsealed round live in sealed-core.mjs: no environment, no disk, no clock, no
// network and nothing Node-only, so the coin page runs that same file in a visitor's browser. It is re-exported here for the engine's callers.
export * from './sealed-core.mjs';
const { u32, str, sha, hex } = coreBytes;

// ================================================================================================================== engine
// Storage: one small index per coin (<data>/sealed/<pool>/index.json: counters, the open round's number, one summary line per round) and one
// file per round (r<n>.json: the snapshot and everything a verifier needs). A round file is written a handful of times while the round is
// delivered and never again until it is unsealed, so a coin with months of sealed rounds never rewrites them.
const dataDir = () => path.dirname(path.resolve(process.env.SOLANA_LAUNCHES_FILE || '.data/solana-launches.json'));
export const sealedDir = () => path.resolve(process.env.SOLANA_SEALED_DIR || path.join(dataDir(), 'sealed'));
const safe = pool => String(pool).replace(/[^A-Za-z0-9]/g, '');
const poolDir = pool => path.join(sealedDir(), safe(pool));
const indexFile = pool => path.join(poolDir(pool), 'index.json');
const roundFile = (pool, n) => path.join(poolDir(pool), `r${Number(n)}.json`);
const INDEX_LINES = 5000; const ROUND_CACHE = 256;
const blank = pool => ({ v: 1, pool: String(pool), rounds: 0, carryLamports: '0', open: 0, list: [], totals: { rounds: 0, envelopes: 0, lamports: '0', usd: 0, unsealed: 0, publicRounds: 0 } });
const mtimeOf = f => { try { return fs.statSync(f).mtimeMs; } catch { return 0; } };
const ixMem = new Map(); const roundMem = new Map();
export function loadIndex(pool) { const f = indexFile(pool); const mt = mtimeOf(f); const hit = ixMem.get(f); if (hit && hit.mt === mt) return hit.ix; const ix = readJsonSafe(f, null) || blank(pool); ix.list ||= []; ix.totals = { ...blank(pool).totals, ...(ix.totals || {}) }; ixMem.set(f, { ix, mt }); return ix; }
function saveIndex(ix) { const f = indexFile(ix.pool); atomicWrite(f, JSON.stringify(ix)); ixMem.set(f, { ix, mt: mtimeOf(f) }); }
export function loadRound(pool, n) { if (!(Number(n) > 0)) return null; const f = roundFile(pool, n); const mt = mtimeOf(f); if (!mt) return null; const hit = roundMem.get(f); if (hit && hit.mt === mt) { roundMem.delete(f); roundMem.set(f, hit); return hit.rec; } const rec = readJsonSafe(f, null); if (!rec) return null; roundMem.set(f, { rec, mt }); if (roundMem.size > ROUND_CACHE) roundMem.delete(roundMem.keys().next().value); return rec; }
function saveRound(rec) { const f = roundFile(rec.pool, rec.round); atomicWrite(f, JSON.stringify(rec)); roundMem.set(f, { rec, mt: mtimeOf(f) }); if (roundMem.size > ROUND_CACHE) roundMem.delete(roundMem.keys().next().value); }
/** Every coin that has ever opened a sealed round (or had a public fallback counted). */
export function sealedPools() { try { return fs.readdirSync(sealedDir(), { withFileTypes: true }).filter(d => d.isDirectory()).map(d => readJsonSafe(path.join(sealedDir(), d.name, 'index.json'), null)?.pool).filter(Boolean); } catch { return []; } }
/** A round's own file and the copy fsutil keeps from before its last write. */
const dropRoundFiles = (pool, n) => { for (const f of [roundFile(pool, n), `${roundFile(pool, n)}.bak`]) { try { fs.rmSync(f, { force: true }); } catch {} } roundMem.delete(roundFile(pool, n)); };
const summaryOf = r => ({ round: r.round, mode: r.mode, at: r.at, status: r.status, lamports: r.lamports, usd: Number(r.usd || 0), members: r.snapshot?.length || 0, envelopes: Number(r.envelopes || 0), delivered: Number(r.delivered || 0), sealDays: r.sealDays, sealedAt: r.sealedAt || 0, unsealAt: r.unsealAt || 0, ...(r.unsealedAt ? { unsealedAt: r.unsealedAt, verified: r.verified !== false } : {}), ...(r.mode === 'redpacket' && r.biggestLamports ? { biggestLamports: r.biggestLamports } : {}), deposit: r.deposit?.signature || '' });
const putSummary = (ix, rec) => { const s = summaryOf(rec); const at = ix.list.findIndex(x => x.round === rec.round); if (at >= 0) ix.list[at] = { ...ix.list[at], ...s }; else ix.list.unshift(s); if (ix.list.length > INDEX_LINES) { const keep = [], drop = []; ix.list.forEach((x, i) => (i < INDEX_LINES || x.status === 'sealed' ? keep : drop).push(x)); for (const x of drop) if (!x.pruned) dropRoundFiles(ix.pool, x.round); ix.list = keep; } }; /* a line that falls off the end takes its file with it; a round that is still sealed is never dropped */
/** A short tag of the master seed, stored with every coin: a server started with another seed could neither spend the vault nor unseal its rounds. */
const seedTag = () => (RINGS.sim && !RINGS.seeded ? 'sim' : hex(ringsDerive('tag')).slice(0, 12));
const assertSeed = ix => { if (ix.seedTag && ix.seedTag !== seedTag()) throw new RingsError('RINGS_SEED_CHANGED', `EMBER_RINGS_SEED is not the seed this coin's vault was created with (tag ${ix.seedTag}): its private balance and its sealed rounds need the original seed`); };
/** An operator is emptying this coin's vault (drainVault below, usually from another process): no round may open meanwhile, or its carry would be gone before
 *  it is delivered. A mark without a transaction that is older than ten minutes is a run that died before it built one, and counts for nothing. */
const DRAIN_BUILD_S = 600;
const draining = (ix, now = Math.floor(Date.now() / 1000)) => Boolean(ix?.drain) && (Boolean(ix.drain.signature) || now - Number(ix.drain.at || 0) <= DRAIN_BUILD_S);
/** The round's secret. Derived from the master seed, the pool and the round, so nothing secret is ever written to disk. */
export const roundSecret = (pool, round) => (RINGS.sim && !RINGS.seeded ? hex(sha('sim-secret', str(pool), u32(round))) : hex(ringsDerive(`secret:${pool}:${round}`)));
let clock = () => Math.floor(Date.now() / 1000);
const nowS = () => clock();
/** The demo seeder writes rounds into the past (so some are already unsealed); nothing else moves the engine's clock. */
export const _setClock = fn => { clock = typeof fn === 'function' ? fn : () => Math.floor(Date.now() / 1000); };
const short = (a, n = 4) => `${String(a).slice(0, n)}…${String(a).slice(-n)}`;
const modeGlyph = m => (m === 'blackout' ? '🌑' : '🧧');

/**
 * Who a round would be drawn among. `holders` is the usual snapshot ([{ owner, amount }], largest first, creator and platform already excluded).
 * Returns { ok, reason, eligible, registered, needed, snapshot }. ok is false while a round is still being delivered ('busy') or when the Ring has too few members ('small-set').
 */
export async function planRound(l, mode, holders, { conn = null } = {}) {
  const ix = loadIndex(l.pool); assertSeed(ix); if (ix.open) { const o = loadRound(l.pool, ix.open); return { ok: false, reason: 'busy', round: ix.open, status: o?.status || 'open' }; }
  if (draining(ix)) return { ok: false, reason: 'busy', round: 0, status: 'draining' };
  const total = (holders || []).reduce((a, h) => a + BigInt(h.amount), 0n); if (total <= 0n) return { ok: false, reason: 'no-holders', eligible: 0, registered: 0, needed: SEALED.minSet };
  const { members, ...out } = await ringMembers(l, holders, total, { conn });
  if (members.length < SEALED.minSet) return { ok: false, reason: 'small-set', ...out };
  return { ok: true, ...out, snapshot: canonicalSnapshot(members.map(h => ({ owner: h.owner, amount: BigInt(h.amount).toString() }))) };
}
/** The holders a sealed round could pay: eligible by balance, payable, and with a record in the Ring's registry. Remembers the count for the coin page. */
async function ringMembers(l, holders, total, { conn = null } = {}) {
  const eligible = holders.filter(h => BigInt(h.amount) * 1_000_000n / total >= BigInt(SEALED.minSharePpm)).slice(0, SEALED.maxScan);
  const { ok: payableOnes } = await payableRecipients(eligible.map(h => ({ owner: h.owner, lamports: 1n })), { self: vaultAddress(l.pool) }); const allowed = new Set(payableOnes.map(p => p.owner));
  const reg = await registeredOwners(eligible.filter(h => allowed.has(h.owner)).map(h => h.owner), { conn });
  const members = eligible.filter(h => reg.has(h.owner)); const out = { eligible: eligible.length, registered: members.length, needed: Math.max(0, SEALED.minSet - members.length) };
  ringCount.set(l.pool, { at: nowS(), ...out }); return { members, ...out };
}
/** Count a coin's Ring members without opening anything (the coin page's "3 of 5 members"). The caller brings the holder list. */
export async function ringCensus(l, holders, { conn = null } = {}) {
  const total = (holders || []).reduce((a, h) => a + BigInt(h.amount), 0n); if (total <= 0n) { const out = { eligible: 0, registered: 0, needed: SEALED.minSet }; ringCount.set(l.pool, { at: nowS(), ...out }); return out; }
  const { members, ...out } = await ringMembers(l, holders, total, { conn }); void members; return out;
}
/** What the last round planning saw: how many eligible holders, how many of them in the Ring. Shown on the coin page ("3 of 5 members needed"). */
const ringCount = new Map();
export const lastRingCount = pool => ringCount.get(pool) || null;
/** Is the Ring reachable right now? Opens the coin's vault and syncs it (an indexer read). Called before a pot is converted to SOL, so nothing is at stake when it fails. */
export async function preflight(l) { assertSeed(loadIndex(l.pool)); const vault = await openVault(l.pool); await vault.sync(); return { vault: vault.address, balance: vault.balance().toString() }; }

/**
 * Open a round with `lamports` of SOL that the platform wallet holds for it right now. From here the engine owns the money: the round is written
 * down first, then funded, drawn and delivered by advance() (called here, by a short timer, and by every keeper tick until the round is sealed).
 * `ledger` is the coin's ledger base (pair token, what the pot was worth in it), carried into the row written when the round is sealed.
 */
export async function openRound(l, mode, { lamports, snapshot, solUsd = 0, now = nowS(), ledger = null, log = () => {} }) {
  if (!isSealedMode(mode)) throw new Error(`not a sealed module: ${mode}`); const ix = loadIndex(l.pool); assertSeed(ix); if (ix.open) throw new RingsError('SEALED_BUSY', `round ${ix.open} of ${l.symbol} is still being delivered`); if (draining(ix)) throw new RingsError('SEALED_BUSY', `the vault of ${l.symbol} is being drained by an operator`);
  const amount = BigInt(lamports); if (amount <= 0n) throw new Error('a round needs a positive pot'); const carryIn = BigInt(ix.carryLamports || '0'); const pot = amount + carryIn;
  const round = Number(ix.rounds || 0) + 1; const params = paramsFor(mode); const snap = canonicalSnapshot(snapshot); const sh = snapshotHash(snap);
  if (snap.length < SEALED.minSet) throw new Error(`a sealed round needs at least ${SEALED.minSet} Ring members, got ${snap.length}`); if (pot < BigInt(snap.length)) throw new Error('the pot is smaller than one lamport per member');
  const commitment = commitmentOf({ pool: l.pool, round, mode, params, snapshotHash: sh, secret: roundSecret(l.pool, round) });
  const rec = { pool: l.pool, mint: l.mint, symbol: l.symbol, round, mode, at: now, lamports: pot.toString(), depositLamports: amount.toString(), carryIn: carryIn.toString(), solUsd: Number(solUsd) || 0, usd: Number(pot) / 1e9 * (Number(solUsd) || 0),
    decimals: Number(l.decimals ?? 6), params, snapshot: snap, snapshotHash: sh, commitment, entropyDelaySlots: SEALED.entropyDelaySlots, sealDays: normalizeSealDays(l.sealDays), vault: vaultAddress(l.pool), ...(ledger ? { ledger } : {}),
    status: 'funding', deposit: { state: 'new' }, entropy: null, root: '', envelopes: 0, batches: [], refused: [], tries: 0, lastError: '', lastErrorAt: 0 };
  saveRound(rec); /* the round first, then the index that points at it: a crash in between leaves an unreferenced file, never an index pointing at nothing */
  Object.assign(ix, { mint: l.mint, symbol: l.symbol, mode, seedTag: ix.seedTag || seedTag(), rounds: round, carryLamports: '0', open: round }); saveIndex(ix);
  log(`  ${modeGlyph(mode)} ${l.symbol}: round ${round} opened · ${(Number(pot) / 1e9).toFixed(4)} SOL among ${snap.length} Ring members · commitment ${commitment.slice(0, 12)}…`);
  const r = await advance(l.pool, { log }); if (r.open) armTimer(l.pool, log); return { ...r, round };
}

const inFlight = new Set(); const timers = new Map();
/** Finish a round soon after it is funded instead of waiting for the next keeper tick (the entropy block is about 13 seconds away, finality a little more). */
function armTimer(pool, log, ms = 25_000) { if (timers.has(pool) || process.env.SOLANA_SEALED_NO_TIMER === '1') return; const t = setTimeout(async () => { timers.delete(pool); try { const r = await advance(pool, { log }); if (r?.open && !r.error) armTimer(pool, log, 30_000); } catch (e) { log(`  sealed ${short(pool)}: ${String(e?.message || e).slice(0, 120)}`); } }, ms); t.unref?.(); timers.set(pool, t); }
const noteError = (rec, e) => { rec.lastError = ringsErrorText(e).slice(0, 200); rec.lastErrorAt = nowS(); rec.tries = Number(rec.tries || 0) + 1; };
/** The first block at or after `slot`: { slot, blockhash }, or null while the chain has not finalized that far. */
async function entropyAt(slot) {
  if (RINGS.sim) { const { SIM } = await import('./rings.mjs'); if (SIM.slot < slot) SIM.slot = slot; return { slot, blockhash: hex(sha('sim-entropy', u32(slot))) }; }
  const { solanaConnection } = await import('./dbc.mjs'); const conn = solanaConnection(); const tip = await conn.getSlot('finalized'); if (tip < slot) return null;
  const slots = await conn.getBlocks(slot, Math.min(tip, slot + 200), 'finalized'); if (!slots.length) return null; const first = slots[0];
  for (const maxSupportedTransactionVersion of [1, 0]) { try { const res = await conn._rpcRequest('getBlock', [first, { commitment: 'finalized', transactionDetails: 'none', rewards: false, maxSupportedTransactionVersion }]); const bh = res?.result?.blockhash; if (bh) return { slot: first, blockhash: String(bh) }; } catch {} }
  return null;
}
/** The envelopes of a round whose entropy is known. Deterministic, so they are computed when needed and never stored while the round is sealed. */
export function envelopesOf(rec) { if (!rec?.entropy?.blockhash) return []; const secret = rec.secret || roundSecret(rec.pool, rec.round); const seed = seedOf({ secret, entropy: rec.entropy.blockhash, pool: rec.pool, round: rec.round }); return allocate({ mode: rec.mode, params: rec.params, seed, snapshot: rec.snapshot, lamports: rec.lamports, decimals: rec.decimals ?? 6 }); }
/** A confirmed transaction's slot, read back when the send did not report one. 0 while the node has not caught up. */
async function slotOf(part) { if (Number(part.slot) > 0) return Number(part.slot); const o = await signatureOutcome(part.signature, part.lastValidBlockHeight); if (o.state === 'confirmed' && o.slot > 0) part.slot = o.slot; return Number(part.slot || 0); }

/**
 * Move a coin's open round one step further: fund → entropy → allocate → deliver → sealed. Safe to call at any time and after any crash:
 * each step reads what was written down and only acts on what the chain confirms. Returns { pool, open, status, ... } for the log.
 */
export async function advance(pool, { log = () => {} } = {}) {
  if (inFlight.has(pool)) return { pool, open: true, status: 'busy' }; inFlight.add(pool);
  try {
    const ix = loadIndex(pool); if (!ix.open) return { pool, open: false, status: 'idle' }; assertSeed(ix);
    const rec = loadRound(pool, ix.open); if (!rec) throw new Error(`round ${ix.open} of ${short(pool)} is open in the index but its file is missing`);
    const { emergencyEnabled } = await import('./emergency-policy.mjs'); if (emergencyEnabled()) return { pool, open: true, status: rec.status, waiting: 'emergency latch' };
    const vault = await openVault(pool); const save = () => saveRound(rec);
    // ---- 1. fund: the public deposit, with the commitment in its memo
    if (rec.status === 'funding') {
      const d = rec.deposit;
      if (d.state === 'prepared') { const o = await signatureOutcome(d.signature, d.lastValidBlockHeight); if (o.state === 'confirmed') { d.state = 'confirmed'; d.slot = o.slot; } else if (o.state === 'pending') return { pool, open: true, status: rec.status, waiting: 'deposit confirmation' }; else { d.state = 'new'; d.note = `previous deposit ${o.state}`; } save(); }
      if (d.state === 'new') {
        let prepared; try { prepared = await vault.prepareDeposit({ lamports: BigInt(rec.depositLamports), memo: memoOf(rec) }); } catch (e) { noteError(rec, e); save(); return { pool, open: true, status: rec.status, error: rec.lastError }; }
        Object.assign(d, { state: 'prepared', signature: prepared.signature, lastValidBlockHeight: prepared.lastValidBlockHeight }); save(); /* written down before it is sent */
        try { const out = await vault.submit(prepared); d.state = 'confirmed'; d.slot = out.slot; } catch (e) { noteError(rec, e); if (e?.landed === false) d.state = 'new'; save(); return { pool, open: true, status: rec.status, error: rec.lastError }; }
      }
      rec.status = 'funded'; rec.fundedAt = nowS(); rec.lastError = ''; save(); log(`  ${modeGlyph(rec.mode)} ${rec.symbol}: round ${rec.round} funded · ${d.signature}`);
    }
    // ---- 2. entropy and allocation: the block that did not exist when the commitment landed
    if (rec.status === 'funded') {
      // The round's luck is tied to the slot the deposit FINALLY sits in: a confirmed slot can still move in a fork, a finalized one cannot. Nothing is re-sent here, ever.
      let ent; try { const o = await signatureOutcome(rec.deposit.signature, rec.deposit.lastValidBlockHeight); if (o.state !== 'confirmed' || !o.finalized || !(o.slot > 0)) { return { pool, open: true, status: rec.status, waiting: o.state === 'confirmed' || o.state === 'pending' ? 'the deposit to be final' : `the deposit (${o.state}): check ${rec.deposit.signature}` }; }
        if (Number(rec.deposit.slot) !== o.slot) { rec.deposit.slot = o.slot; save(); } ent = await entropyAt(o.slot + Number(rec.entropyDelaySlots)); } catch (e) { noteError(rec, e); save(); return { pool, open: true, status: rec.status, error: rec.lastError }; }
      if (!ent) return { pool, open: true, status: rec.status, waiting: 'entropy block' };
      rec.entropy = ent; const env = envelopesOf(rec); rec.envelopes = env.length; rec.root = envelopeRoot({ pool: rec.pool, round: rec.round, secret: roundSecret(rec.pool, rec.round), envelopes: env });
      rec.biggestLamports = env.reduce((a, e) => (e.lamports > a ? e.lamports : a), 0n).toString();
      rec.batches = Array.from({ length: Math.ceil(env.length / MAX_PAYMENTS_PER_TRANSFER) }, (_, i) => ({ i, count: Math.min(MAX_PAYMENTS_PER_TRANSFER, env.length - i * MAX_PAYMENTS_PER_TRANSFER), state: 'pending' }));
      rec.status = 'delivering'; save();
    }
    // ---- 3. deliver: private transfers, fifteen recipients each
    if (rec.status === 'delivering') {
      const env = envelopesOf(rec); const refusedSet = new Set((rec.refused || []).map(x => x.owner));
      for (const b of rec.batches) {
        if (b.state === 'confirmed') continue;
        if (b.state === 'prepared') { const o = await signatureOutcome(b.signature, b.lastValidBlockHeight); if (o.state === 'confirmed') { b.state = 'confirmed'; b.slot = o.slot; save(); continue; } if (o.state === 'pending') return { pool, open: true, status: rec.status, waiting: `transfer ${b.i + 1} confirmation` }; b.state = 'pending'; b.note = `previous transfer ${o.state}`; save(); }
        let prepared = null, slice = [];
        for (let attempt = 0; attempt <= MAX_PAYMENTS_PER_TRANSFER && !prepared; attempt++) {
          slice = env.slice(b.i * MAX_PAYMENTS_PER_TRANSFER, b.i * MAX_PAYMENTS_PER_TRANSFER + b.count).filter(e => !refusedSet.has(e.owner)); if (!slice.length) break;
          try { let after = await slotOf(rec.deposit); for (const x of rec.batches) if (x.state === 'confirmed' && x.signature) after = Math.max(after, await slotOf(x)); await vault.sync({ requireSlot: after }); prepared = await vault.preparePayMany(slice.map(e => ({ owner: e.owner, lamports: e.lamports }))); }
          catch (e) {
            // A recipient the transfer cannot be built for (blacklisted since the snapshot, or its registry record unreadable): that envelope stays in the vault and joins the next round's pot.
            const unreg = findCause(e, 'WALLET_RECIPIENT_NOT_REGISTERED');
            const refused = Array.isArray(e?.refused) ? e.refused.map(x => ({ owner: String(x.owner), reason: String(x.reason) })) : unreg?.details?.recipient ? [{ owner: String(unreg.details.recipient), reason: 'not-registered' }] : [];
            const fresh = refused.filter(x => !refusedSet.has(x.owner) && slice.some(s => s.owner === x.owner));
            if (!fresh.length) { noteError(rec, e); save(); return { pool, open: true, status: rec.status, error: rec.lastError }; }
            for (const x of fresh) { const hit = slice.find(s => s.owner === x.owner); refusedSet.add(x.owner); rec.refused.push({ owner: x.owner, reason: x.reason, lamports: hit.lamports.toString() }); ix.carryLamports = (BigInt(ix.carryLamports || '0') + hit.lamports).toString(); }
            save(); saveIndex(ix);
          }
        }
        if (!prepared) { b.state = 'confirmed'; b.empty = true; b.paid = 0; save(); continue; }
        Object.assign(b, { state: 'prepared', signature: prepared.signature, lastValidBlockHeight: prepared.lastValidBlockHeight, paid: slice.length }); save(); /* written down before it is sent */
        try { const out = await vault.submit(prepared); b.state = 'confirmed'; b.slot = out.slot; save(); } catch (e) { noteError(rec, e); if (e?.landed === false) { b.state = 'pending'; b.paid = 0; } save(); return { pool, open: true, status: rec.status, error: rec.lastError }; }
      }
      // ---- 4. sealed
      rec.status = 'sealed'; rec.sealedAt = nowS(); rec.unsealAt = rec.sealedAt + Number(rec.sealDays) * 86400; rec.lastError = ''; rec.delivered = rec.batches.reduce((a, b) => a + Number(b.paid || 0), 0); save();
      ix.open = 0; putSummary(ix, rec); ix.totals.rounds = Number(ix.totals.rounds || 0) + 1; ix.totals.envelopes = Number(ix.totals.envelopes || 0) + rec.delivered; ix.totals.lamports = (BigInt(ix.totals.lamports || '0') + BigInt(rec.lamports)).toString(); ix.totals.usd = Number(ix.totals.usd || 0) + Number(rec.usd || 0); saveIndex(ix);
      await book(rec, log);
      return { pool, open: false, status: 'sealed', round: rec.round, envelopes: rec.delivered, lamports: rec.lamports };
    }
    return { pool, open: Boolean(ix.open), status: rec.status };
  } finally { inFlight.delete(pool); }
}

let quiet = false;
/** The demo seeder writes dozens of past rounds at once: no ledger rows and no feed lines for those. */
export const _setQuiet = v => { quiet = Boolean(v); };
/** The ledger row and the feed line of a sealed round. Amounts per wallet are NOT written anywhere public: that is the point of the module. */
async function book(rec, log) {
  if (quiet) return;
  try {
    const { recordPayout } = await import('./ledger.mjs'); const { emit } = await import('./events.mjs'); const sigs = [rec.deposit.signature, ...rec.batches.map(b => b.signature).filter(Boolean)]; const L = rec.ledger || {};
    recordPayout({ mode: rec.mode, pool: rec.pool, symbol: rec.symbol, ...(L.quoteMint ? { quoteMint: L.quoteMint, quoteTicker: L.quoteTicker, quoteDecimals: L.quoteDecimals, quoteUsd: L.quoteUsd } : {}), kind: 'sealed', amount: Number(L.amount || 0), claimed: 0, sol: Number(rec.lamports) / 1e9, solUsd: rec.solUsd, payInQuote: false, round: rec.round, recipients: rec.delivered, envelopes: rec.delivered, commitment: rec.commitment, root: rec.root, sealedUntil: rec.unsealAt, signature: rec.deposit.signature, sigs, at: rec.sealedAt,
      note: rec.mode === 'blackout' ? `Blackout round ${rec.round}: ${rec.delivered} sealed envelopes, one holds ${rec.params.winnerBps / 100}% of the pot · opens in ${rec.sealDays} days` : `Red Packet round ${rec.round}: ${rec.delivered} sealed envelopes · opens in ${rec.sealDays} days` });
    emit({ kind: 'sealed', pool: rec.pool, mint: rec.mint, symbol: rec.symbol, usd: Number(rec.usd || 0), extra: { mode: rec.mode, envelopes: rec.delivered, round: rec.round, days: rec.sealDays } });
  } catch (e) { log(`  sealed ledger: ${String(e?.message || e).slice(0, 100)}`); }
  log(`  ${modeGlyph(rec.mode)} ${rec.symbol}: round ${rec.round} sealed · ${rec.delivered} envelopes · ${(Number(rec.lamports) / 1e9).toFixed(4)} SOL · unseals ${new Date(rec.unsealAt * 1000).toISOString().slice(0, 10)}`);
}
/** A round that was paid in public because the Ring was too small (or unreachable): counted, so the coin page can say how often and why. */
export function notePublicRound(l, mode, reason, extra = {}) { const ix = loadIndex(l.pool); Object.assign(ix, { mint: l.mint, symbol: l.symbol, mode }); ix.totals.publicRounds = Number(ix.totals.publicRounds || 0) + 1; ix.lastPublic = { at: nowS(), reason: String(reason || ''), ...extra }; saveIndex(ix); }

/** Publish the secret of every round whose seal period is over, and drop the files of rounds that have been public for SEALED.keepDays. Returns the rounds unsealed now. */
export function unsealDue(pool, { now = nowS(), log = () => {} } = {}) {
  const ix = loadIndex(pool); const done = []; let touched = false; let seedOk = null;
  for (const s of ix.list) {
    if (s.status === 'sealed' && Number(s.unsealAt) <= now) {
      // the secret is derived from EMBER_RINGS_SEED: under another seed it would not open the commitment, so the round stays sealed and says why
      if (seedOk === null) { try { assertSeed(ix); roundSecret(pool, s.round); seedOk = true; } catch (e) { seedOk = false; log(`  🔒 ${ix.symbol || short(pool)}: round ${s.round} is due to open and cannot be · ${String(e?.message || e).slice(0, 180)}`); } }
      if (!seedOk) continue;
      const rec = loadRound(pool, s.round); if (!rec || rec.status !== 'sealed') continue;
      rec.secret = roundSecret(rec.pool, rec.round); rec.allocations = envelopesOf(rec).map(e => ({ owner: e.owner, lamports: e.lamports.toString(), ...(e.winner ? { winner: true } : {}) })); rec.status = 'unsealed'; rec.unsealedAt = now;
      const v = verifyRound(rec); rec.verified = v.ok; saveRound(rec); putSummary(ix, rec); touched = true; done.push(rec);
      log(`  🔓 ${rec.symbol}: round ${rec.round} unsealed · ${rec.allocations.length} envelopes now public${v.ok ? '' : ' · SELF-CHECK FAILED: ' + v.checks.filter(c => !c.ok).map(c => c.name).join('; ')}`);
    } else if (s.status === 'unsealed' && !s.pruned && Number(s.unsealedAt || 0) > 0 && now - Number(s.unsealedAt) > SEALED.keepDays * 86400) { dropRoundFiles(pool, s.round); s.pruned = true; touched = true; }
    // the copy from before a round's last write has done its job a day later, and it doubles the disk a coin's history takes
    const settled = s.pruned ? 0 : s.status === 'sealed' ? Number(s.sealedAt || 0) : s.status === 'unsealed' ? Number(s.unsealedAt || 0) : 0;
    if (settled && now - settled > 86400 && s.bakGone !== s.status) { try { fs.rmSync(`${roundFile(pool, s.round)}.bak`, { force: true }); } catch {} s.bakGone = s.status; touched = true; }
  }
  if (done.length) ix.totals.unsealed = Number(ix.totals.unsealed || 0) + done.length; if (touched) saveIndex(ix);
  return done;
}
/** The keeper's pass, every tick: finish open rounds (a delivery cut by a restart, a prover that was down) and unseal what is due. */
export async function sealedUpkeep({ log = () => {}, dry = false, credit = null } = {}) {
  const out = { advanced: 0, unsealed: 0, open: 0 };
  for (const pool of sealedPools()) {
    try {
      if (!dry && loadIndex(pool).drain) { const d = await finishDrain(pool, { credit: credit ? (sig, lamports) => credit(pool, sig, lamports) : undefined, log }); if (d.state === 'unbooked') log(`  sealed ${short(pool)}: a vault withdrawal is confirmed and not booked yet · npm run sealed:vault -- ${pool} --drain`); }
      // opening a round on its date was promised at launch. It needs the seed, not the Ring, so it happens with EMBER_RINGS_LIVE off too
      if (!dry) { const done = unsealDue(pool, { log }); out.unsealed += done.length; if (done.length) { const { emit } = await import('./events.mjs'); for (const rec of done) emit({ kind: 'unsealed', pool: rec.pool, mint: rec.mint, symbol: rec.symbol, usd: Number(rec.usd || 0), extra: { mode: rec.mode, round: rec.round, envelopes: rec.delivered } }); } }
      const ix = loadIndex(pool); if (!ix.open) continue; out.open++; if (dry || !RINGS.enabled) continue;
      const r = await advance(pool, { log }); if (!r.open) out.advanced++; else if (r.error) log(`  ${modeGlyph(ix.mode)} ${ix.symbol || short(pool)}: round ${ix.open} ${r.status} · ${r.error}`);
    } catch (e) { log(`  sealed ${short(pool)}: ${String(e?.message || e).slice(0, 140)}`); }
  }
  return out;
}
/** Operator rescue (`npm run sealed:vault -- <coin> --drain`): everything a coin's vault still holds privately goes back to a public wallet in ONE public
 *  withdrawal. Refused while a round is open, because its envelopes are in there. What comes out is still owed to the coin: `credit(signature, lamports)` must
 *  book it exactly once (modes.mjs creditSealedDrain is idempotent per signature).
 *  It usually runs in another process than the keeper, so: a mark goes into the coin's index before anything is built, and while it stands no round opens
 *  (planRound, openRound); the index is read again before every write, never kept across a wait; and like every transaction here the signature is written
 *  down before it is sent, so a run that died halfway is finished by the next one, or by the keeper (finishDrain), instead of being repeated. */
export async function drainVault(pool, { to, credit, log = () => {} } = {}) {
  if (typeof credit !== 'function') throw new Error('drainVault needs a credit(signature, lamports) callback'); assertSeed(loadIndex(pool));
  const unmark = () => { const ix = loadIndex(pool); if (ix.drain) { delete ix.drain; saveIndex(ix); } };
  const earlier = await finishDrain(pool, { credit, log }); if (earlier.state === 'settled') return { lamports: earlier.lamports, signature: earlier.signature };
  if (earlier.state === 'pending') throw new RingsError('SEALED_DRAIN_PENDING', `the withdrawal ${earlier.signature} is still unresolved: run this again in a minute`);
  { const ix = loadIndex(pool); if (ix.open) throw new RingsError('SEALED_BUSY', `round ${ix.open} is still open: its envelopes are in the vault`); ix.drain = { at: nowS() }; saveIndex(ix); }
  try {
    const vault = await openVault(pool); await vault.sync(); const have = vault.balance(); if (have <= 0n) { unmark(); return { lamports: 0n, signature: '' }; }
    const p = await vault.prepareWithdraw({ to: String(to), lamports: have });
    { const ix = loadIndex(pool); if (ix.open) { delete ix.drain; saveIndex(ix); throw new RingsError('SEALED_BUSY', `round ${ix.open} opened meanwhile: nothing was sent`); } ix.drain = { signature: p.signature, lastValidBlockHeight: p.lastValidBlockHeight, lamports: have.toString(), at: nowS() }; saveIndex(ix); }
    try { await vault.submit(p); } catch (e) { const o = await signatureOutcome(p.signature, p.lastValidBlockHeight).catch(() => ({ state: 'pending' })); if (o.state !== 'confirmed') { if (o.state !== 'pending') unmark(); throw e; } }
  } catch (e) { const ix = loadIndex(pool); if (ix.drain && !ix.drain.signature) { delete ix.drain; saveIndex(ix); } throw e; }
  const done = await finishDrain(pool, { credit, log }); return { lamports: done.lamports || 0n, signature: done.signature || '' };
}
/** What became of a drain that was written down: booked once it is confirmed, forgotten once it can no longer land, left alone while it still can.
 *  The keeper calls this every tick for every coin, so a script that died after sending never leaves a vault's SOL unbooked or its coin without rounds. */
export async function finishDrain(pool, { credit, log = () => {}, now = nowS() } = {}) {
  const d = loadIndex(pool).drain; if (!d) return { state: 'none' };
  if (!d.signature) { if (now - Number(d.at || 0) > DRAIN_BUILD_S) { const ix = loadIndex(pool); delete ix.drain; saveIndex(ix); return { state: 'cleared' }; } return { state: 'building' }; }
  const o = await signatureOutcome(d.signature, d.lastValidBlockHeight); if (o.state === 'pending') return { state: 'pending', signature: d.signature };
  if (o.state !== 'confirmed') { const ix = loadIndex(pool); delete ix.drain; saveIndex(ix); return { state: 'cleared' }; }
  if (typeof credit !== 'function') return { state: 'unbooked', signature: d.signature };
  await credit(d.signature, BigInt(d.lamports)); const ix = loadIndex(pool); ix.carryLamports = '0'; ix.drains = [...(ix.drains || []).slice(-19), { signature: d.signature, lamports: d.lamports, at: d.at }]; delete ix.drain; saveIndex(ix);
  log(`  ${ix.symbol || short(pool)}: ${(Number(d.lamports) / 1e9).toFixed(6)} SOL left the vault in public and is booked to the coin · ${d.signature}`); return { state: 'settled', lamports: BigInt(d.lamports), signature: d.signature };
}
/** SOL the platform wallet holds for rounds that are written down but not deposited yet. The treasury sweep must never touch it. */
export function sealedObligationsLamports() { let total = 0n; for (const pool of sealedPools()) { const ix = loadIndex(pool); if (!ix.open) continue; const o = loadRound(pool, ix.open); if (o && o.status === 'funding' && o.deposit?.state !== 'confirmed') total += BigInt(o.depositLamports || '0'); } return total; }

// =================================================================================================================== views
const publicSummary = (s, now) => ({ round: s.round, mode: s.mode, at: s.at, status: s.status, sol: Number(s.lamports) / 1e9, usd: Number(s.usd || 0), members: s.members, envelopes: s.delivered || s.envelopes, sealDays: s.sealDays, sealedAt: s.sealedAt, unsealAt: s.unsealAt, unsealsInS: s.unsealAt ? Math.max(0, s.unsealAt - now) : 0, deposit: s.deposit || '',
  // the largest envelope of a Red Packet round is shown while it is sealed: it says how lucky the round was, never whose it is
  ...(s.biggestLamports ? { biggestSol: Number(s.biggestLamports) / 1e9 } : {}), ...(s.unsealedAt ? { unsealedAt: s.unsealedAt, verified: s.verified !== false } : {}), ...(s.pruned ? { pruned: true } : {}) });
/** Everything public about a coin's sealed module: the vault, the Ring's size, the round in progress and the last rounds. No amount per wallet until a round is unsealed. */
export function sealedView(pool, { now = nowS(), limit = 20 } = {}) {
  const ix = loadIndex(pool); const t = ix.totals || {}; const o = ix.open ? loadRound(pool, ix.open) : null; const ring = lastRingCount(pool);
  return { pool, mode: ix.mode || '', vault: vaultAddress(pool), minSet: SEALED.minSet, ring: ring ? { eligible: ring.eligible, registered: ring.registered, needed: ring.needed, at: ring.at } : null,
    rounds: Number(t.rounds || 0), envelopes: Number(t.envelopes || 0), sol: Number(t.lamports || 0) / 1e9, usd: Number(t.usd || 0), unsealed: Number(t.unsealed || 0), publicRounds: Number(t.publicRounds || 0), lastPublic: ix.lastPublic || null, carrySol: Number(ix.carryLamports || 0) / 1e9, ...(ix.drains?.length ? { drains: ix.drains.slice(-3).reverse().map(d => ({ at: d.at, sol: Number(d.lamports) / 1e9, signature: d.signature })) } : {}),
    open: o ? { round: o.round, status: o.status, at: o.at, sol: Number(o.lamports) / 1e9, usd: Number(o.usd || 0), members: o.snapshot.length, commitment: o.commitment, deposit: o.deposit?.signature || '', error: o.lastError || '' } : null,
    history: ix.list.slice(0, Math.max(1, Math.min(200, Number(limit) || 20))).map(s => publicSummary(s, now)),
    /* the newest rounds that are already open: with a seal of weeks they sit far down the list, and they are the ones anyone can re-run */
    opened: ix.list.filter(s => s.status === 'unsealed' && !s.pruned).slice(0, 3).map(s => publicSummary(s, now)) };
}
/**
 * One round with everything a verifier needs. While it is sealed: the commitment, the snapshot, the deposit, the entropy block, the root, the transfers.
 * Once unsealed it also carries the secret and every envelope, and verifyRound() accepts the object as it is.
 */
export function sealedRound(pool, round, { now = nowS() } = {}) {
  const r = loadRound(pool, round); if (!r) return null;
  return { pool: r.pool, mint: r.mint, symbol: r.symbol, round: r.round, mode: r.mode, at: r.at, status: r.status, vault: r.vault, lamports: r.lamports, depositLamports: r.depositLamports, carryIn: r.carryIn || '0', sol: Number(r.lamports) / 1e9, usd: Number(r.usd || 0), solUsd: Number(r.solUsd || 0), decimals: r.decimals ?? 6,
    params: r.params, snapshot: r.snapshot, snapshotHash: r.snapshotHash, commitment: r.commitment, entropyDelaySlots: r.entropyDelaySlots, deposit: r.deposit?.signature ? { signature: r.deposit.signature, slot: r.deposit.slot || 0 } : null, entropy: r.entropy || null, root: r.root || '', envelopes: Number(r.envelopes || 0), delivered: Number(r.delivered || 0),
    transfers: (r.batches || []).filter(b => b.signature && b.state === 'confirmed').map(b => ({ signature: b.signature, slot: b.slot || 0, envelopes: b.paid ?? b.count })), refused: r.status === 'unsealed' ? (r.refused || []) : (r.refused || []).map(x => ({ owner: x.owner, reason: x.reason })),
    sealDays: r.sealDays, sealedAt: r.sealedAt || 0, unsealAt: r.unsealAt || 0, unsealsInS: r.unsealAt ? Math.max(0, r.unsealAt - now) : 0, ...(r.mode === 'redpacket' && r.biggestLamports ? { biggestSol: Number(r.biggestLamports) / 1e9 } : {}),
    ...(r.status === 'unsealed' ? { secret: r.secret, unsealedAt: r.unsealedAt, verified: r.verified !== false, allocations: r.allocations } : {}) };
}
/**
 * The envelopes one wallet received, WITH their amounts and a Merkle proof for each. Private to that wallet: the caller (the HTTP route) must have
 * checked a signature by `wallet` first. Sealed rounds are recomputed from the derived secret; unsealed ones are public anyway. Scans the newest `scan` rounds.
 */
export function envelopesFor(pool, wallet, { limit = 60, scan = 240 } = {}) {
  const ix = loadIndex(pool); const w = String(wallet); const out = [];
  for (const s of ix.list.slice(0, scan)) { if (out.length >= limit) break; if (s.pruned || (s.status !== 'sealed' && s.status !== 'unsealed')) continue; const r = loadRound(pool, s.round); if (!r?.entropy?.blockhash) continue;
    if (!(r.snapshot || []).some(x => x.owner === w) || (r.refused || []).some(x => x.owner === w)) continue;
    const secret = r.secret || roundSecret(r.pool, r.round); const env = envelopesOf(r); const mine = env.find(e => e.owner === w); if (!mine) continue;
    out.push({ pool: r.pool, symbol: r.symbol, round: r.round, mode: r.mode, at: r.sealedAt || r.at, status: r.status, lamports: mine.lamports.toString(), sol: Number(mine.lamports) / 1e9, usd: Number(mine.lamports) / 1e9 * Number(r.solUsd || 0), winner: Boolean(mine.winner), unsealAt: r.unsealAt || 0, root: r.root, proof: envelopeProof({ pool: r.pool, round: r.round, secret, envelopes: env, owner: w }) }); }
  return out;
}
/** What one sealed round costs the platform in Helius credits: one proof per transfer and a handful of reads. */
export const roundCredits = envelopes => { const transfers = Math.ceil(envelopes / MAX_PAYMENTS_PER_TRANSFER); return { transfers, credits: transfers * RING_CREDITS.proof + (4 + transfers * 3) * RING_CREDITS.read }; };
