// Red Packet and Blackout: the pure, verifiable core (allocation, commitment, Merkle proofs, verifyRound) and the round engine
// against the in-memory Ring (EMBER_RINGS_SIM). No network, no keys, no money. Run: node --test tests/sealed.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { Keypair } from '@solana/web3.js';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ember-sealed-'));
Object.assign(process.env, { EMBER_RINGS_SIM: '1', EMBER_RINGS_SEED: 'a'.repeat(64), SOLANA_LAUNCHES_FILE: path.join(tmp, 'solana-launches.json'), SOLANA_SEALED_NO_TIMER: '1', SOLANA_SEND_BLACKLIST: '' });
delete process.env.EMERGENCY_FEES_ENABLED;

const R = await import('../solana/rings.mjs');
const S = await import('../solana/sealed.mjs');

const wallet = i => Keypair.fromSeed(createHash('sha256').update(`holder-${i}`).digest()).publicKey.toBase58();
const POOL = wallet('pool-a'); const MINT = wallet('mint-a');
const coin = (pool = POOL, extra = {}) => ({ pool, mint: MINT, symbol: 'TEST', decimals: 6, sealDays: 30, ...extra });
/** n holders with descending balances (whole tokens × 1e6), largest first, like holdersOf returns them. */
const holders = (n, from = 0) => Array.from({ length: n }, (_, i) => ({ owner: wallet(from + i), amount: BigInt(Math.round(40_000_000 / (i + 1))) * 1_000_000n })).sort((a, b) => (b.amount > a.amount ? 1 : -1));
const sum = xs => xs.reduce((a, x) => a + BigInt(x.lamports), 0n);
const SECRET = 'ab'.repeat(32); const ENTROPY = 'GfVcyD4kkTrj4bKc7WA9sZCin9JDbdT4Zkd3EittNR1W';
const fresh = () => { R.resetRingSim(); R.resetRingsClient(); fs.rmSync(S.sealedDir(), { recursive: true, force: true }); };
const seedFor = (round = 1, pool = POOL) => S.seedOf({ secret: SECRET, entropy: ENTROPY, pool, round });

test('isqrt is exact and tickets are the SuperLotto weight', () => {
  for (const n of [0n, 1n, 2n, 3n, 4n, 15n, 16n, 17n, 10n ** 18n, 10n ** 18n + 1n, (1n << 64n) - 1n]) { const r = S.isqrt(n); assert.ok(r * r <= n && (r + 1n) * (r + 1n) > n, `isqrt(${n})`); }
  assert.equal(S.ticketsOf(0n), 1n); assert.equal(S.ticketsOf(999_999n), 1n); assert.equal(S.ticketsOf(1_000_000n), 2n); assert.equal(S.ticketsOf(100n * 1_000_000n), 11n); assert.equal(S.ticketsOf(50_000n * 1_000_000n), 224n);
});

test('the snapshot is canonical: sorted by owner, duplicates and empty balances refused, order of input irrelevant to the hash', () => {
  const h = holders(12); const a = S.snapshotHash(h); const b = S.snapshotHash([...h].reverse()); assert.equal(a, b);
  assert.notEqual(a, S.snapshotHash(h.slice(1))); assert.notEqual(a, S.snapshotHash(h.map((x, i) => (i ? x : { ...x, amount: x.amount + 1n }))));
  assert.throws(() => S.canonicalSnapshot([h[0], h[0]]), /duplicate/); assert.throws(() => S.canonicalSnapshot([{ owner: h[0].owner, amount: 0n }]), /positive/);
});

test('the commitment binds the pool, the round, the module, its parameters, the snapshot and the secret', () => {
  const sh = S.snapshotHash(holders(8)); const base = { pool: POOL, round: 3, mode: 'redpacket', params: { v: 1, maxEnvelopes: 45, luckBps: 7500 }, snapshotHash: sh, secret: SECRET }; const c = S.commitmentOf(base);
  assert.match(c, /^[0-9a-f]{64}$/); assert.equal(c, S.commitmentOf({ ...base }));
  const variants = [{ pool: wallet('other') }, { round: 4 }, { mode: 'blackout', params: { v: 1, envelopes: 15, winnerBps: 8000 } }, { params: { v: 1, maxEnvelopes: 45, luckBps: 7000 } }, { params: { v: 1, maxEnvelopes: 30, luckBps: 7500 } }, { snapshotHash: S.snapshotHash(holders(9)) }, { secret: 'cd'.repeat(32) }];
  for (const v of variants) assert.notEqual(S.commitmentOf({ ...base, ...v }), c, JSON.stringify(Object.keys(v)));
  const memo = S.memoOf({ mode: 'blackout', round: 77, commitment: c }); assert.equal(memo.length, 42); assert.deepEqual(S.parseMemo(memo), { mode: 'blackout', round: 77, commitment: c }); assert.equal(S.parseMemo(Buffer.alloc(42)), null);
});

test('Red Packet: every envelope is at least its floor share, the pot is conserved to the lamport, and the draw is deterministic', () => {
  const params = { v: 1, maxEnvelopes: 45, luckBps: 7500 }; const snap = holders(30); const pot = 2_345_678_901n;
  const a = S.allocate({ mode: 'redpacket', params, seed: seedFor(1), snapshot: snap, lamports: pot }); const b = S.allocate({ mode: 'redpacket', params, seed: seedFor(1), snapshot: [...snap].reverse(), lamports: pot });
  assert.equal(a.length, 30); assert.equal(sum(a), pot); assert.deepEqual(a.map(e => [e.owner, e.lamports]), b.map(e => [e.owner, e.lamports]));
  assert.equal(new Set(a.map(e => e.owner)).size, 30);
  const tickets = new Map(snap.map(h => [h.owner, S.ticketsOf(h.amount)])); const W = [...tickets.values()].reduce((x, y) => x + y, 0n); const floor = pot - pot * 7500n / 10_000n;
  for (const e of a) assert.ok(e.lamports >= floor * tickets.get(e.owner) / W, `${e.owner} below its floor share`);
  const other = S.allocate({ mode: 'redpacket', params, seed: seedFor(2), snapshot: snap, lamports: pot }); assert.notDeepEqual(a.map(e => e.lamports), other.map(e => e.lamports));
  assert.notDeepEqual(a.map(e => e.owner), [...a].sort((x, y) => (x.owner < y.owner ? -1 : 1)).map(e => e.owner), 'delivery order is shuffled, not the sorted snapshot order');
});

test('Red Packet: more members than envelopes draws exactly maxEnvelopes distinct members, and a tiny pot still gives everyone a lamport', () => {
  const params = { v: 1, maxEnvelopes: 45, luckBps: 7500 }; const snap = holders(200); const a = S.allocate({ mode: 'redpacket', params, seed: seedFor(5), snapshot: snap, lamports: 10n ** 9n });
  assert.equal(a.length, 45); assert.equal(new Set(a.map(e => e.owner)).size, 45); assert.equal(sum(a), 10n ** 9n);
  const tiny = S.allocate({ mode: 'redpacket', params, seed: seedFor(6), snapshot: holders(20), lamports: 25n }); assert.equal(sum(tiny), 25n); assert.ok(tiny.every(e => e.lamports >= 1n));
  assert.throws(() => S.allocate({ mode: 'redpacket', params, seed: seedFor(6), snapshot: holders(20), lamports: 19n }), /smaller than one lamport/);
});

test('Red Packet: over many rounds a member\'s share follows their tickets (the luck is fair)', () => {
  const params = { v: 1, maxEnvelopes: 45, luckBps: 7500 }; const snap = holders(12); const pot = 10n ** 10n; const got = new Map(snap.map(h => [h.owner, 0n])); const N = 1500;
  for (let i = 0; i < N; i++) for (const e of S.allocate({ mode: 'redpacket', params, seed: seedFor(1000 + i), snapshot: snap, lamports: pot })) got.set(e.owner, got.get(e.owner) + e.lamports);
  const W = snap.reduce((a, h) => a + S.ticketsOf(h.amount), 0n);
  for (const h of snap) { const expected = Number(S.ticketsOf(h.amount)) / Number(W); const actual = Number(got.get(h.owner)) / Number(pot * BigInt(N)); assert.ok(Math.abs(actual - expected) / expected < 0.08, `${h.owner}: expected ${expected.toFixed(4)}, got ${actual.toFixed(4)}`); }
});

test('Red Packet with more members than envelopes: who gets one is an even draw, so a share of the SOL is still a share of the tickets, not of its square', () => {
  const params = { v: 1, maxEnvelopes: 45, luckBps: 7500 }; const snap = holders(150); const pot = 10n ** 10n; const N = 1600; const got = new Map(snap.map(h => [h.owner, 0n])); const picked = new Map(snap.map(h => [h.owner, 0]));
  for (let i = 0; i < N; i++) for (const e of S.allocate({ mode: 'redpacket', params, seed: seedFor(5000 + i), snapshot: snap, lamports: pot })) { got.set(e.owner, got.get(e.owner) + e.lamports); picked.set(e.owner, picked.get(e.owner) + 1); }
  const expectedPicks = N * 45 / 150; for (const h of snap) assert.ok(Math.abs(picked.get(h.owner) - expectedPicks) / expectedPicks < 0.2, `${h.owner}: picked ${picked.get(h.owner)} times, an even draw gives about ${expectedPicks}`);
  const big = snap[0].owner, small = snap.at(-1).owner; assert.ok(Math.abs(picked.get(big) - picked.get(small)) / expectedPicks < 0.25, 'the largest bag is picked no more often than the smallest');
  // by tenth of the members, ordered by tickets: each tenth's share of the SOL is its share of the tickets
  const W = snap.reduce((a, h) => a + S.ticketsOf(h.amount), 0n); const byTickets = [...snap].sort((a, b) => (S.ticketsOf(b.amount) > S.ticketsOf(a.amount) ? 1 : -1));
  for (let d = 0; d < 10; d++) { const part = byTickets.slice(d * 15, d * 15 + 15); const expected = Number(part.reduce((a, h) => a + S.ticketsOf(h.amount), 0n)) / Number(W); const actual = Number(part.reduce((a, h) => a + got.get(h.owner), 0n)) / Number(pot * BigInt(N)); assert.ok(Math.abs(actual - expected) / expected < 0.1, `tenth ${d + 1}: ${(expected * 100).toFixed(2)}% of the tickets, ${(actual * 100).toFixed(2)}% of the SOL`); }
});

test('Blackout: fifteen envelopes, one holds the prize, the decoys are equal, and the prize can sit in any position', () => {
  const params = { v: 1, envelopes: 15, winnerBps: 8000 }; const snap = holders(60); const pot = 5_000_000_007n; const positions = new Set(); const winners = new Map();
  for (let i = 0; i < 400; i++) {
    const a = S.allocate({ mode: 'blackout', params, seed: seedFor(2000 + i), snapshot: snap, lamports: pot }); assert.equal(a.length, 15); assert.equal(sum(a), pot); assert.equal(new Set(a.map(e => e.owner)).size, 15);
    const w = a.filter(e => e.winner); assert.equal(w.length, 1); const decoys = a.filter(e => !e.winner); assert.equal(new Set(decoys.map(e => e.lamports)).size, 1);
    assert.ok(w[0].lamports >= pot * 8000n / 10_000n && w[0].lamports < pot * 8000n / 10_000n + 15n); positions.add(a.findIndex(e => e.winner)); winners.set(w[0].owner, (winners.get(w[0].owner) || 0) + 1);
  }
  assert.equal(positions.size, 15, 'the winner must not be recognisable by where it sits in the transfer');
  const top = snap[0].owner, low = snap[59].owner; assert.ok((winners.get(top) || 0) > (winners.get(low) || 0), 'more tickets, more wins');
  assert.ok(winners.size > 30, 'small bags win too');
  const five = S.allocate({ mode: 'blackout', params, seed: seedFor(1), snapshot: holders(5), lamports: pot }); assert.equal(five.length, 5); assert.equal(sum(five), pot);
});

test('a holder can prove one envelope against the published root without opening the others', () => {
  for (const n of [1, 2, 3, 7, 15, 45]) {
    const env = S.allocate({ mode: 'redpacket', params: { v: 1, maxEnvelopes: 45, luckBps: 7500 }, seed: seedFor(n), snapshot: holders(Math.max(n, 1)), lamports: 10n ** 9n }); const root = S.envelopeRoot({ pool: POOL, round: n, secret: SECRET, envelopes: env });
    for (const e of env) { const p = S.envelopeProof({ pool: POOL, round: n, secret: SECRET, envelopes: env, owner: e.owner }); assert.equal(p.root, root); assert.equal(BigInt(p.lamports), e.lamports); assert.ok(S.verifyEnvelopeProof(p, root)); assert.ok(!S.verifyEnvelopeProof({ ...p, lamports: (e.lamports + 1n).toString() }, root)); assert.ok(!S.verifyEnvelopeProof({ ...p, owner: wallet('nobody') }, root)); assert.ok(!S.verifyEnvelopeProof({ ...p, round: n + 1 }, root)); }
    assert.equal(S.envelopeProof({ pool: POOL, round: n, secret: SECRET, envelopes: env, owner: wallet('nobody') }), null);
  }
});

const run = async (l, mode, hs, lamports, opts = {}) => { const plan = await S.planRound(l, mode, hs); assert.ok(plan.ok, `plan: ${plan.reason}`); return S.openRound(l, mode, { lamports, snapshot: plan.snapshot, solUsd: 100, now: opts.now || 1_800_000_000, ledger: { quoteMint: 'So11111111111111111111111111111111111111112', quoteTicker: 'SOL', quoteDecimals: 9, quoteUsd: 100, amount: Number(lamports) / 1e9 } }); };

test('a round needs Ring members: too few is a public round, with the number still missing', async () => {
  fresh(); const hs = holders(40); R.simRegister(hs.slice(0, 3).map(h => h.owner));
  const p = await S.planRound(coin(), 'redpacket', hs); assert.equal(p.ok, false); assert.equal(p.reason, 'small-set'); assert.equal(p.registered, 3); assert.equal(p.needed, S.SEALED.minSet - 3); assert.equal(p.eligible, 40);
  R.simRegister(hs.slice(3, 9).map(h => h.owner)); const q = await S.planRound(coin(), 'redpacket', hs); assert.ok(q.ok); assert.equal(q.registered, 9); assert.equal(q.snapshot.length, 9);
  assert.ok(q.snapshot.every(s => hs.slice(0, 9).some(h => h.owner === s.owner)), 'only registered holders are drawn among');
  assert.deepEqual(S.lastRingCount(POOL), { at: S.lastRingCount(POOL).at, eligible: 40, registered: 9, needed: 0 });
});

test('a holder under 0.005% of the held supply, a blacklisted wallet and a program address are never Ring members', async () => {
  fresh(); const hs = holders(10); const dust = { owner: wallet('dust'), amount: 1n }; const pda = { owner: '11111111111111111111111111111111', amount: 10n ** 12n }; R.simRegister([...hs, dust, pda].map(h => h.owner));
  process.env.SOLANA_SEND_BLACKLIST = hs[2].owner; try { const p = await S.planRound(coin(), 'blackout', [...hs, dust, pda]); assert.ok(p.ok); const owners = new Set(p.snapshot.map(s => s.owner)); assert.ok(!owners.has(dust.owner)); assert.ok(!owners.has(pda.owner)); assert.ok(!owners.has(hs[2].owner)); assert.equal(owners.size, 9); } finally { process.env.SOLANA_SEND_BLACKLIST = ''; }
});

test('Red Packet end to end: one public deposit, private transfers of fifteen, every lamport delivered, nothing public but the pot', async () => {
  fresh(); const hs = holders(40); R.simRegister(hs.map(h => h.owner)); const pot = 3_000_000_000n;
  const r = await run(coin(), 'redpacket', hs, pot); assert.equal(r.status, 'sealed'); assert.equal(r.envelopes, 40);
  assert.deepEqual(R.SIM.log.map(x => x.kind), ['deposit', 'transfer', 'transfer', 'transfer']); assert.deepEqual(R.SIM.log.slice(1).map(x => x.recipients.length), [15, 15, 10]);
  const paid = hs.reduce((a, h) => a + R.simBalanceOf(h.owner), 0n); assert.equal(paid, pot); assert.equal(R.SIM.vaults.get(POOL).chain, 0n);
  const view = S.sealedView(POOL); assert.equal(view.rounds, 1); assert.equal(view.envelopes, 40); assert.equal(view.open, null); assert.equal(view.history[0].status, 'sealed'); assert.ok(view.history[0].biggestSol > 0);
  const pub = S.sealedRound(POOL, 1); assert.equal(pub.secret, undefined); assert.equal(pub.allocations, undefined); assert.equal(pub.transfers.length, 3); assert.equal(pub.snapshot.length, 40);
  const text = JSON.stringify([view, pub]); for (const h of hs) { const amt = R.simBalanceOf(h.owner).toString(); if (amt.length >= 6 && amt !== pub.lamports) assert.ok(!text.includes(`"${amt}"`), 'an envelope amount leaked into a public view'); }
  assert.deepEqual(S.parseMemo(Buffer.from(R.SIM.log[0].memo, 'hex')), { mode: 'redpacket', round: 1, commitment: pub.commitment }, 'the commitment rides in the deposit, in the clear'); assert.equal(R.SIM.log[0].lamports, pot);
  assert.equal(S.verifyRound(pub).ok, false, 'a sealed round cannot be recomputed by the public');
});

test('each wallet sees its own envelope, with a proof; the amount is what the Ring delivered', async () => {
  fresh(); const hs = holders(20); R.simRegister(hs.map(h => h.owner)); await run(coin(), 'redpacket', hs, 10n ** 9n); const pub = S.sealedRound(POOL, 1);
  for (const h of hs) { const mine = S.envelopesFor(POOL, h.owner); assert.equal(mine.length, 1); assert.equal(BigInt(mine[0].lamports), R.simBalanceOf(h.owner)); assert.ok(S.verifyEnvelopeProof(mine[0].proof, pub.root)); assert.equal(mine[0].status, 'sealed'); }
  assert.deepEqual(S.envelopesFor(POOL, wallet('stranger')), []);
});

test('Blackout end to end: ONE transfer of fifteen envelopes, the prize in one of them, the other holders untouched', async () => {
  fresh(); const hs = holders(50); R.simRegister(hs.map(h => h.owner)); const pot = 8_000_000_000n; const r = await run(coin(), 'blackout', hs, pot); assert.equal(r.status, 'sealed'); assert.equal(r.envelopes, 15);
  assert.deepEqual(R.SIM.log.map(x => x.kind), ['deposit', 'transfer']); const got = hs.map(h => R.simBalanceOf(h.owner)).filter(x => x > 0n); assert.equal(got.length, 15); assert.equal(got.reduce((a, x) => a + x, 0n), pot);
  assert.equal(got.filter(x => x >= pot * 8000n / 10_000n).length, 1); const view = S.sealedView(POOL); assert.equal(view.history[0].biggestSol, undefined, 'the prize size is the pot share itself, nothing extra is shown');
  const winner = hs.find(h => R.simBalanceOf(h.owner) >= pot * 8000n / 10_000n); assert.equal(S.envelopesFor(POOL, winner.owner)[0].winner, true);
});

test('unsealing publishes the secret; then anyone recomputes every envelope, and any tampering is caught', async () => {
  fresh(); const hs = holders(33); R.simRegister(hs.map(h => h.owner)); await run(coin(), 'redpacket', hs, 4_200_000_000n, { now: 1_800_000_000 }); const rec = S.loadRound(POOL, 1);
  assert.deepEqual(S.unsealDue(POOL, { now: rec.unsealAt - 1 }), []); assert.equal(S.sealedRound(POOL, 1).secret, undefined);
  const done = S.unsealDue(POOL, { now: rec.unsealAt }); assert.equal(done.length, 1); const pub = JSON.parse(JSON.stringify(S.sealedRound(POOL, 1))); assert.equal(pub.status, 'unsealed'); assert.match(pub.secret, /^[0-9a-f]{64}$/); assert.equal(pub.verified, true);
  const v = S.verifyRound(pub); assert.ok(v.ok, JSON.stringify(v.checks.filter(c => !c.ok))); assert.equal(v.envelopes.length, 33);
  for (const e of v.envelopes) assert.equal(R.simBalanceOf(e.owner), e.lamports, 'the public recomputation equals what was delivered');
  const bad = [{ secret: 'ff'.repeat(32) }, { lamports: (BigInt(pub.lamports) + 1n).toString() }, { entropy: { ...pub.entropy, blockhash: 'x' + pub.entropy.blockhash } }, { root: '00'.repeat(32) }, { snapshot: pub.snapshot.slice(1) }, { round: 2 }, { mode: 'blackout', params: { v: 1, envelopes: 15, winnerBps: 8000 } }, { entropy: { ...pub.entropy, slot: pub.deposit.slot } }, { allocations: pub.allocations.map((a, i) => (i ? a : { ...a, lamports: '1' })) }];
  for (const b of bad) assert.equal(S.verifyRound({ ...pub, ...b }).ok, false, `tampering with ${Object.keys(b)} must fail`);
  assert.equal(S.sealedView(POOL).unsealed, 1); assert.deepEqual(S.unsealDue(POOL, { now: rec.unsealAt + 5 }), [], 'a round unseals once');
});

test('one round at a time: while one is being delivered the next pot waits', async () => {
  fresh(); const hs = holders(20); R.simRegister(hs.map(h => h.owner)); R.simFailNext({ op: 'transfer', when: 'unknown' });
  const r = await run(coin(), 'redpacket', hs, 10n ** 9n); assert.equal(r.open, true); const p = await S.planRound(coin(), 'redpacket', hs); assert.equal(p.ok, false); assert.equal(p.reason, 'busy');
  await assert.rejects(() => S.openRound(coin(), 'redpacket', { lamports: 5n, snapshot: S.canonicalSnapshot(hs) }), /still being delivered/);
  const again = await S.advance(POOL); assert.equal(again.status, 'sealed'); assert.ok((await S.planRound(coin(), 'redpacket', hs)).ok);
});

test('a deposit that fails before it is sent is rebuilt; one that landed with an unknown outcome is NOT sent again', async () => {
  fresh(); const hs = holders(10); R.simRegister(hs.map(h => h.owner)); const pot = 777_000_000n;
  R.simFailNext({ op: 'deposit', when: 'before' }); let r = await run(coin(), 'blackout', hs, pot); assert.equal(r.open, true); assert.equal(S.loadRound(POOL, 1).deposit.state, 'new'); assert.equal(S.sealedObligationsLamports(), pot, 'the platform wallet still holds this round: it is an obligation');
  r = await S.advance(POOL); assert.equal(r.status, 'sealed'); assert.equal(R.SIM.log.filter(x => x.kind === 'deposit').length, 1); assert.equal(S.sealedObligationsLamports(), 0n);
  fresh(); R.simRegister(hs.map(h => h.owner)); R.simFailNext({ op: 'deposit', when: 'unknown' }); r = await run(coin(), 'blackout', hs, pot); assert.equal(r.open, true); assert.equal(S.loadRound(POOL, 1).deposit.state, 'prepared');
  r = await S.advance(POOL); assert.equal(r.status, 'sealed'); assert.equal(R.SIM.log.filter(x => x.kind === 'deposit').length, 1); assert.equal(hs.reduce((a, h) => a + R.simBalanceOf(h.owner), 0n), pot);
});

test('a transfer that never lands is rebuilt only after its blockhash expired; one that landed is never paid twice', async () => {
  fresh(); const hs = holders(40); R.simRegister(hs.map(h => h.owner)); const pot = 2_000_000_000n;
  R.simFailNext({ op: 'transfer', when: 'lost' }); let r = await run(coin(), 'redpacket', hs, pot); assert.equal(r.open, true); assert.equal(S.loadRound(POOL, 1).batches[0].state, 'prepared');
  r = await S.advance(POOL); assert.equal(r.status, 'sealed'); assert.equal(hs.reduce((a, h) => a + R.simBalanceOf(h.owner), 0n), pot); assert.equal(R.SIM.log.filter(x => x.kind === 'transfer').length, 3);
  fresh(); R.simRegister(hs.map(h => h.owner)); R.simFailNext({ op: 'transfer', when: 'unknown' }); r = await run(coin(), 'redpacket', hs, pot); assert.equal(r.open, true);
  r = await S.advance(POOL); assert.equal(r.status, 'sealed'); assert.equal(R.SIM.log.filter(x => x.kind === 'transfer').length, 3); assert.equal(hs.reduce((a, h) => a + R.simBalanceOf(h.owner), 0n), pot); assert.equal(R.SIM.vaults.get(POOL).chain, 0n);
});

test('a restart in the middle of a delivery finishes the round from what was written down, with no envelope paid twice', async () => {
  fresh(); const hs = holders(45); R.simRegister(hs.map(h => h.owner)); const pot = 6_000_000_000n; R.simFailNext({ op: 'transfer', when: 'before' });
  let r = await run(coin(), 'redpacket', hs, pot); assert.equal(r.open, true); const before = hs.reduce((a, h) => a + R.simBalanceOf(h.owner), 0n); assert.equal(before, 0n);
  R.resetRingsClient(); /* a new process: no vault object, no caches, only the files and the chain */
  r = await S.advance(POOL); assert.equal(r.status, 'sealed'); assert.equal(hs.reduce((a, h) => a + R.simBalanceOf(h.owner), 0n), pot);
  const pub = S.sealedRound(POOL, 1); assert.equal(pub.transfers.reduce((a, t) => a + t.envelopes, 0), 45);
});

test('an envelope that cannot be delivered stays in the vault and joins the next round\'s pot; both rounds still verify', async () => {
  fresh(); const hs = holders(20); R.simRegister(hs.map(h => h.owner)); const pot = 1_000_000_000n; const plan = await S.planRound(coin(), 'redpacket', hs);
  const gone = hs[4].owner; R.SIM.registered.delete(gone); /* the Ring refuses this one at delivery */
  const r = await S.openRound(coin(), 'redpacket', { lamports: pot, snapshot: plan.snapshot, solUsd: 100, now: 1_800_000_000 }); assert.equal(r.status, 'sealed'); assert.equal(r.envelopes, 19);
  const rec1 = S.loadRound(POOL, 1); assert.equal(rec1.refused.length, 1); assert.equal(rec1.refused[0].owner, gone); const kept = BigInt(rec1.refused[0].lamports); assert.equal(R.SIM.vaults.get(POOL).chain, kept); assert.equal(R.simBalanceOf(gone), 0n);
  assert.equal(S.sealedView(POOL).carrySol, Number(kept) / 1e9);
  const hs2 = hs.filter(h => h.owner !== gone); const r2 = await run(coin(), 'redpacket', hs2, 500_000_000n); assert.equal(r2.status, 'sealed'); const rec2 = S.loadRound(POOL, 2); assert.equal(BigInt(rec2.lamports), 500_000_000n + kept); assert.equal(rec2.carryIn, kept.toString());
  assert.equal(R.SIM.vaults.get(POOL).chain, 0n); assert.equal(hs.reduce((a, h) => a + R.simBalanceOf(h.owner), 0n), pot + 500_000_000n);
  S.unsealDue(POOL, { now: 2_000_000_000 }); for (const n of [1, 2]) { const v = S.verifyRound(JSON.parse(JSON.stringify(S.sealedRound(POOL, n)))); assert.ok(v.ok, `round ${n}: ${JSON.stringify(v.checks.filter(c => !c.ok))}`); }
});

test('an operator can take what a vault still holds back out, exactly once, and it stays owed to the coin', async () => {
  fresh(); const hs = holders(20); R.simRegister(hs.map(h => h.owner)); const plan = await S.planRound(coin(), 'redpacket', hs); const gone = hs[4].owner; R.SIM.registered.delete(gone);
  const booked = new Map(); const credit = (sig, lamports) => { if (booked.has(sig)) return false; booked.set(sig, lamports); return true; }; const to = wallet('platform');
  // while a round is open its envelopes are in the vault: nothing may be taken out
  R.simFailNext({ op: 'transfer', when: 'before' }); await S.openRound(coin(), 'redpacket', { lamports: 10n ** 9n, snapshot: plan.snapshot, solUsd: 100, now: 1_800_000_000 }); assert.ok(S.loadIndex(POOL).open);
  await assert.rejects(() => S.drainVault(POOL, { to, credit }), /round 1 is still open/); assert.equal(booked.size, 0);
  assert.equal((await S.advance(POOL)).status, 'sealed'); const kept = BigInt(S.loadRound(POOL, 1).refused[0].lamports); assert.equal(R.SIM.vaults.get(POOL).chain, kept); assert.equal(BigInt(S.loadIndex(POOL).carryLamports), kept);
  await assert.rejects(() => S.drainVault(POOL, { to }), /credit/);
  // a send whose outcome is unknown but which landed: the next run finds the signature it wrote down and books it, without a second withdrawal
  R.simFailNext({ op: 'withdrawal', when: 'unknown' }); const r1 = await S.drainVault(POOL, { to, credit }); assert.equal(r1.lamports, kept); assert.equal(booked.get(r1.signature), kept); assert.equal(R.SIM.vaults.get(POOL).chain, 0n);
  assert.equal(S.loadIndex(POOL).carryLamports, '0'); assert.equal(S.loadIndex(POOL).drain, undefined); assert.equal(S.loadIndex(POOL).drains.length, 1);
  const again = await S.drainVault(POOL, { to, credit }); assert.equal(again.lamports, 0n); assert.equal(booked.size, 1); assert.equal(R.SIM.log.filter(x => x.kind === 'withdrawal').length, 1);
  // a withdrawal that never lands is forgotten once it has expired, and the vault is drained by a new one
  R.SIM.vaults.get(POOL).chain = 7_000n; R.simFailNext({ op: 'withdrawal', when: 'lost' }); await assert.rejects(() => S.drainVault(POOL, { to, credit }), /timed out/); assert.equal(S.loadIndex(POOL).drain, undefined, 'expired: nothing can land any more');
  const r2 = await S.drainVault(POOL, { to, credit }); assert.equal(r2.lamports, 7_000n); assert.equal(booked.size, 2); assert.equal(R.SIM.vaults.get(POOL).chain, 0n);
  // the drain usually runs in another process than the keeper. While its mark stands no round opens; a mark with no transaction dies after ten minutes
  const hs2 = hs.filter(h => h.owner !== gone); const ixFile = path.join(S.sealedDir(), POOL, 'index.json'); const patchIndex = fn => { const j = JSON.parse(fs.readFileSync(ixFile, 'utf8')); fn(j); fs.writeFileSync(ixFile, JSON.stringify(j)); };
  const t0 = Math.floor(Date.now() / 1000); patchIndex(j => { j.drain = { at: t0 }; }); assert.deepEqual(await S.planRound(coin(), 'redpacket', hs2), { ok: false, reason: 'busy', round: 0, status: 'draining' });
  await assert.rejects(() => S.openRound(coin(), 'redpacket', { lamports: 1n, snapshot: plan.snapshot }), /being drained by an operator/); assert.equal((await S.finishDrain(POOL, { credit })).state, 'building');
  patchIndex(j => { j.drain = { at: t0 - 601 }; }); assert.equal((await S.planRound(coin(), 'redpacket', hs2)).ok, true, 'a run that died before it built anything blocks nothing'); assert.equal((await S.finishDrain(POOL, { credit })).state, 'cleared'); assert.equal(S.loadIndex(POOL).drain, undefined);
  // a script that died after sending: the keeper's next pass finds the confirmed withdrawal and books it, once
  R.SIM.vaults.get(POOL).chain = 5_000n; const v = await R.openVault(POOL); await v.sync(); const p = await v.prepareWithdraw({ to, lamports: 5_000n }); patchIndex(j => { j.carryLamports = '5000'; j.drain = { signature: p.signature, lastValidBlockHeight: p.lastValidBlockHeight, lamports: '5000', at: t0 }; });
  assert.equal((await S.finishDrain(POOL, { credit })).state, 'pending'); assert.equal((await S.planRound(coin(), 'redpacket', hs2)).status, 'draining'); await v.submit(p);
  const lines = []; const seen = []; await S.sealedUpkeep({ log: x => lines.push(x), credit: (pool, sig, lamports) => { seen.push([pool, sig, lamports]); return credit(sig, lamports); } }); assert.deepEqual(seen, [[POOL, p.signature, 5_000n]]); assert.equal(S.loadIndex(POOL).drain, undefined); assert.equal(S.loadIndex(POOL).carryLamports, '0'); assert.ok(lines.some(x => /is booked to the coin/.test(x)));
  await S.sealedUpkeep({ credit: () => { throw new Error('must not be asked twice'); } }); assert.equal(booked.size, 3);
  // what another process writes to the index while a drain is under way is kept: the index is read again before every write
  R.SIM.vaults.get(POOL).chain = 900n; const r3 = await S.drainVault(POOL, { to, credit: (sig, lamports) => { patchIndex(j => { j.lastPublic = { at: 1, reason: 'written by the keeper meanwhile' }; }); return credit(sig, lamports); } }); assert.equal(r3.lamports, 900n); assert.equal(S.loadIndex(POOL).lastPublic.reason, 'written by the keeper meanwhile'); assert.equal(S.loadIndex(POOL).drain, undefined); assert.equal(S.loadIndex(POOL).drains.length, 4);
  // the next round starts clean and still verifies
  await run(coin(), 'redpacket', hs2, 300_000_000n); const rec2 = S.loadRound(POOL, 2); assert.equal(rec2.carryIn, '0'); assert.equal(BigInt(rec2.lamports), 300_000_000n);
  S.unsealDue(POOL, { now: 2_000_000_000 }); for (const n of [1, 2]) assert.ok(S.verifyRound(JSON.parse(JSON.stringify(S.sealedRound(POOL, n)))).ok, `round ${n} verifies`);
});

test('the emergency latch stops a round where it stands, and a different seed is refused instead of losing the vault', async () => {
  fresh(); const hs = holders(12); R.simRegister(hs.map(h => h.owner)); R.simFailNext({ op: 'deposit', when: 'before' }); await run(coin(), 'blackout', hs, 10n ** 9n);
  process.env.EMERGENCY_FEES_ENABLED = '1'; try { const r = await S.advance(POOL); assert.equal(r.waiting, 'emergency latch'); assert.equal(R.SIM.log.length, 0); } finally { delete process.env.EMERGENCY_FEES_ENABLED; }
  process.env.EMBER_RINGS_SEED = 'b'.repeat(64); try { await assert.rejects(() => S.advance(POOL), /not the seed this coin's vault was created with/); await assert.rejects(() => S.planRound(coin(), 'blackout', hs), /RINGS_SEED_CHANGED|not the seed/); } finally { process.env.EMBER_RINGS_SEED = 'a'.repeat(64); }
  assert.equal((await S.advance(POOL)).status, 'sealed');
});

test('upkeep finishes open rounds and unseals what is due; a round kept past its window is pruned to its summary line', async () => {
  fresh(); const hs = holders(15); R.simRegister(hs.map(h => h.owner)); R.simFailNext({ op: 'transfer', when: 'before' }); await run(coin(), 'blackout', hs, 10n ** 9n, { now: 1_700_000_000 }); const lines = [];
  let u = await S.sealedUpkeep({ log: s => lines.push(s) }); assert.equal(u.open, 1); assert.equal(u.advanced, 1); const rec = S.loadRound(POOL, 1); assert.equal(rec.status, 'sealed');
  const realNow = Date.now; try { Date.now = () => (rec.unsealAt + 10) * 1000; u = await S.sealedUpkeep({ log: s => lines.push(s) }); assert.equal(u.unsealed, 1); assert.equal(S.sealedRound(POOL, 1).status, 'unsealed');
    Date.now = () => (rec.unsealAt + 10 + S.SEALED.keepDays * 86400 + 5) * 1000; await S.sealedUpkeep({}); assert.equal(S.sealedRound(POOL, 1), null); assert.equal(S.sealedView(POOL).history[0].pruned, true); assert.equal(S.sealedView(POOL).history[0].status, 'unsealed'); } finally { Date.now = realNow; }
  assert.ok(lines.some(s => /unsealed/.test(s)));
});

test('a round opens on its date with the Ring switched off, and under a different seed it stays sealed and says why', async () => {
  fresh(); const hs = holders(9); R.simRegister(hs.map(h => h.owner)); await run(coin(), 'redpacket', hs, 2n * 10n ** 9n, { now: 1_700_000_000 }); const rec = S.loadRound(POOL, 1); assert.equal(rec.status, 'sealed'); const lines = [];
  const realNow = Date.now; Date.now = () => (rec.unsealAt + 60) * 1000;
  try {
    process.env.EMBER_RINGS_SEED = 'c'.repeat(64); let u = await S.sealedUpkeep({ log: s => lines.push(s) }); assert.equal(u.unsealed, 0); assert.equal(S.loadRound(POOL, 1).status, 'sealed'); assert.equal(S.sealedRound(POOL, 1).secret, undefined, 'no wrong secret is ever published');
    assert.ok(lines.some(s => /round 1 is due to open and cannot be .*not the seed this coin's vault was created with/.test(s)), lines.join('|'));
    process.env.EMBER_RINGS_SEED = 'a'.repeat(64); delete process.env.EMBER_RINGS_SIM; assert.equal(R.RINGS.enabled, false, 'the Ring is switched off');
    u = await S.sealedUpkeep({ log: s => lines.push(s) }); assert.equal(u.unsealed, 1); const pub = JSON.parse(JSON.stringify(S.sealedRound(POOL, 1))); assert.equal(pub.status, 'unsealed'); assert.equal(pub.verified, true); assert.ok(S.verifyRound(pub).ok);
  } finally { Date.now = realNow; process.env.EMBER_RINGS_SIM = '1'; process.env.EMBER_RINGS_SEED = 'a'.repeat(64); }
});

test('a coin\'s history stays small on disk: a settled round loses its spare copy after a day, and a pruned round leaves nothing but its summary line', async () => {
  fresh(); const hs = holders(9); R.simRegister(hs.map(h => h.owner)); await run(coin(), 'blackout', hs, 10n ** 9n, { now: 1_700_000_000 }); const rec = S.loadRound(POOL, 1); const dir = path.join(S.sealedDir(), POOL); const files = () => fs.readdirSync(dir).filter(f => f.startsWith('r1.')).sort();
  assert.deepEqual(files(), ['r1.json', 'r1.json.bak'], 'the copy from before the last write is there while the round is fresh');
  S.unsealDue(POOL, { now: rec.sealedAt + 3600 }); assert.deepEqual(files(), ['r1.json', 'r1.json.bak']);
  S.unsealDue(POOL, { now: rec.sealedAt + 86400 + 60 }); assert.deepEqual(files(), ['r1.json']); assert.equal(S.loadRound(POOL, 1).status, 'sealed');
  S.unsealDue(POOL, { now: rec.unsealAt + 1 }); assert.equal(S.loadRound(POOL, 1).status, 'unsealed'); assert.deepEqual(files(), ['r1.json', 'r1.json.bak'], 'opening the round wrote it again');
  S.unsealDue(POOL, { now: rec.unsealAt + 86400 + 120 }); assert.deepEqual(files(), ['r1.json']); assert.ok(S.verifyRound(JSON.parse(JSON.stringify(S.sealedRound(POOL, 1)))).ok);
  S.unsealDue(POOL, { now: rec.unsealAt + S.SEALED.keepDays * 86400 + 600 }); assert.deepEqual(files(), []); assert.equal(S.sealedView(POOL).history[0].pruned, true); assert.equal(S.SEALED.keepDays, 90);
});

test('the coin\'s Ring identity and its round secrets are derived, stable, and different per coin and per round', () => {
  const a = R.ringIdentity(POOL), b = R.ringIdentity(wallet('pool-b')); assert.equal(a.address, R.ringIdentity(POOL).address); assert.notEqual(a.address, b.address); assert.equal(a.seed.length, 32);
  assert.notEqual(S.roundSecret(POOL, 1), S.roundSecret(POOL, 2)); assert.notEqual(S.roundSecret(POOL, 1), S.roundSecret(wallet('pool-b'), 1)); assert.equal(S.roundSecret(POOL, 1), S.roundSecret(POOL, 1));
  const saved = process.env.EMBER_RINGS_SEED; process.env.EMBER_RINGS_SEED = 'short'; try { assert.throws(() => R.ringsDerive('x'), /at least 32/); } finally { process.env.EMBER_RINGS_SEED = saved; }
  assert.deepEqual(S.roundCredits(45), { transfers: 3, credits: 3 * 1000 + 13 * 10 }); assert.deepEqual(S.roundCredits(15), { transfers: 1, credits: 1000 + 7 * 10 });
});

test('the verifiable core carries its own SHA-256 and HMAC, equal to node:crypto, and imports nothing a browser lacks', async () => {
  const { createHmac, randomBytes } = await import('node:crypto'); const C = await import('../solana/sealed-core.mjs'); const hex = b => Buffer.from(b).toString('hex');
  assert.equal(hex(C.sha256(Buffer.from('abc'))), 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad'); assert.equal(hex(C.sha256(new Uint8Array(0))), 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
  for (const len of [0, 1, 31, 32, 33, 54, 55, 56, 57, 63, 64, 65, 119, 120, 127, 128, 129, 255, 256, 1000, 4096, 70_000]) for (let k = 0; k < (len > 5000 ? 1 : 12); k++) {
    const m = randomBytes(len); assert.equal(hex(C.sha256(m)), createHash('sha256').update(m).digest('hex'), `sha256 of ${len} bytes`);
    const key = randomBytes([0, 1, 16, 32, 64, 65, 200][k % 7]); assert.equal(hex(C.hmacSha256(key, m)), createHmac('sha256', key).update(m).digest('hex'), `hmac, ${key.length}-byte key, ${len}-byte message`); }
  // RFC 4231 test case 2
  assert.equal(hex(C.hmacSha256(Buffer.from('Jefe'), Buffer.from('what do ya want for nothing?'))), '5bdcc146bf60754e6a042426089575c75a003f089d2739839dec58b964ec3843');
  const src = fs.readFileSync(new URL('../solana/sealed-core.mjs', import.meta.url), 'utf8'); const imports = [...src.matchAll(/^import .* from '([^']+)';\r?$/gm)].map(m => m[1]);
  assert.deepEqual(imports.sort(), ['@solana/web3.js', 'buffer'], 'the coin page bundles this exact file'); const code = src.split('\n').filter(l => !/^\s*(\/\/|\*|\/\*)/.test(l)).join('\n'); for (const bad of ["'node:", 'process.env', 'Date.now', 'Math.random', 'fetch(', 'require(']) assert.ok(!code.includes(bad), `the core has no ${bad}`);
  assert.equal(S.verifyRound, C.verifyRound, 'the engine and the browser run one implementation'); assert.equal(S.allocate, C.allocate);
  const ui = fs.readFileSync(new URL('../src/components/Sealed.tsx', import.meta.url), 'utf8'); assert.ok(ui.includes(`await import(${"'../../solana/sealed-core.mjs'"})`) && ui.includes('core.verifyRound(r)'), 'the coin page re-runs a round with it'); assert.ok(fs.existsSync(new URL('../solana/sealed-core.d.mts', import.meta.url)));
});

test('the coin page gets the Ring\'s size without opening a round, and the newest opened rounds without paging through the sealed ones', async () => {
  fresh(); const hs = holders(30); const CP = wallet('pool-census'); R.simRegister(hs.slice(0, 9).map(h => h.owner)); assert.equal(S.lastRingCount(CP), null);
  const c = await S.ringCensus(coin(CP), hs); assert.deepEqual(c, { eligible: 30, registered: 9, needed: 0 }); assert.equal(S.lastRingCount(CP).registered, 9); assert.equal(S.loadIndex(CP).open, 0, 'counting opens nothing'); assert.equal(R.SIM.log.length, 0, 'and sends nothing');
  R.resetRingSim(); R.simRegister(hs.slice(0, 2).map(h => h.owner)); assert.deepEqual(await S.ringCensus(coin(CP), hs), { eligible: 30, registered: 2, needed: S.SEALED.minSet - 2 }); assert.deepEqual(await S.ringCensus(coin(CP), []), { eligible: 0, registered: 0, needed: S.SEALED.minSet });
  fresh(); R.simRegister(hs.map(h => h.owner)); const t0 = 1_700_000_000;
  try { for (let i = 0; i < 5; i++) { S._setClock(() => t0 + i * 86_400); await run(coin(POOL, { sealDays: 7 }), 'blackout', hs, 10n ** 9n, { now: t0 + i * 86_400 }); } } finally { S._setClock(null); } /* one round a day, each sealed for a week */
  let v = S.sealedView(POOL, { now: t0 + 5 * 86_400, limit: 2 }); assert.equal(v.history.length, 2); assert.deepEqual(v.opened, [], 'nothing is a week old yet');
  assert.equal(S.unsealDue(POOL, { now: t0 + 8 * 86_400 + 60 }).length, 2, 'rounds 1 and 2 are over a week old');
  v = S.sealedView(POOL, { now: t0 + 8 * 86_400 + 60, limit: 2 }); assert.deepEqual(v.history.map(r => r.round), [5, 4]); assert.deepEqual(v.opened.map(r => r.round), [2, 1], 'the opened ones, newest first, although the list was cut at two'); assert.ok(v.opened.every(r => r.status === 'unsealed' && r.verified === true)); assert.equal(v.unsealed, 2);
});

test.after(() => { fs.rmSync(tmp, { recursive: true, force: true }); });
