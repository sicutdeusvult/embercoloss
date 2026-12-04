// ✨ ui.323: the points ledger's rules, run on an in-memory ledger with a fixed clock and mocked chain reads. `node scripts/points-test.mjs`
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
const tmp = mkdtempSync(join(tmpdir(), 'ember-points-')); process.env.SOLANA_POINTS = '1'; process.env.SOLANA_POINTS_FILE = join(tmp, 'points.json');
const P = await import('../solana/points.mjs');
process.on('exit', () => { try { rmSync(tmp, { recursive: true, force: true }); } catch {} });
let now = Date.UTC(2026, 9, 28, 12, 0, 0) / 1000; /* Wednesday 28 Oct 2026 12:00 UTC */
P._deps.now = () => now; P._reset();
const W = '46j3F1npJhcKmmHiaFRUNQg246ubsshqqyvtPUTDj3HL', W2 = '7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU';
let checks = 0; const ok = (c, m) => { assert.ok(c, m); checks++; }; const eq = (a, b, m) => { assert.equal(a, b, m); checks++; };

// seasons: ISO weeks, Monday 00:00 UTC
const s = P.seasonOf(now); eq(s.id, '2026-W44', 'ISO week id'); eq(new Date(s.startsAt * 1000).toISOString(), '2026-10-26T00:00:00.000Z', 'season starts Monday'); eq(s.endsAt - s.startsAt, 7 * 86400, 'a week long');
eq(P.seasonOf(Date.UTC(2027, 0, 1) / 1000).id, '2026-W53', 'the week of 1 Jan 2027 belongs to 2026');

// a first buy: first-trade bonus + volume
eq(P.creditTrade({ wallet: W, pool: 'P1', symbol: 'CAT', side: 'buy', usd: 100 }), 150, '100 volume + 50 first trade');
let v = P.view(W); eq(v.points, 150, 'season points'); eq(v.today.points, 150, 'today'); eq(v.streak, 1, 'streak starts'); eq(v.breakdown.volume, 100, 'volume bucket'); eq(v.breakdown.bonuses, 50, 'bonus bucket'); eq(v.rank, 1, 'rank 1');
// a round trip on the same coin and day is NOT double counted
eq(P.creditTrade({ wallet: W, pool: 'P1', symbol: 'CAT', side: 'sell', usd: 100 }), 0, 'selling what was bought adds nothing');
eq(P.creditTrade({ wallet: W, pool: 'P1', symbol: 'CAT', side: 'sell', usd: 40 }), 40, 'selling more than bought credits the excess');
eq(P.creditTrade({ wallet: W, pool: 'P2', symbol: 'DOG', side: 'buy', usd: 60 }), 60, 'another coin counts on its own');
eq(P.view(W).today.volumeUsd, 300, 'gross volume is still recorded');
// tiny trades do not count
eq(P.creditTrade({ wallet: W, pool: 'P2', side: 'buy', usd: 0.5 }), 0, 'under $1 nothing');
// the daily cap: volume and swaps together, bonuses outside it
eq(P.creditTrade({ wallet: W, pool: 'P3', symbol: 'BIG', side: 'buy', usd: 10_000 }), 5000 - 200, 'capped at 5,000 a day (200 already used)');
eq(P.creditSwap({ wallet: W, usd: 1000 }), 0, 'swap after the cap earns nothing today');
eq(P.view(W).today.capLeft, 0, 'no room left');
eq(P.creditLaunch({ wallet: W, symbol: 'NEW' }), 500, 'launch bonus sits outside the cap');
eq(P.creditLaunch({ wallet: W, symbol: 'NEW2' }), 500, 'second launch'); eq(P.creditLaunch({ wallet: W, symbol: 'NEW3' }), 500, 'third launch'); eq(P.creditLaunch({ wallet: W, symbol: 'NEW4' }), 0, 'the fourth launch of the day pays nothing'); eq(P.view(W).launches, 4, 'but is counted');
eq(P.creditGraduation({ wallet: W, symbol: 'NEW' }), 2000, 'graduation');
eq(P.view(W).points, 150 + 40 + 60 + 4800 + 1500 + 2000, 'season total');

// next day: cap resets, streak grows; skip a day: streak resets
now += 86400; eq(P.creditSwap({ wallet: W, usd: 200 }), 150, '0.5/$1 swap + first trade of the day'); eq(P.view(W).streak, 2, 'streak 2');
now += 2 * 86400; P.creditTrade({ wallet: W, pool: 'P1', side: 'buy', usd: 10 }); eq(P.view(W).streak, 1, 'a missed day resets the streak');
// a second wallet and the leaderboard
P.creditTrade({ wallet: W2, pool: 'P1', side: 'buy', usd: 2000 }); const b = P.leaderboard({ limit: 10 }); eq(b.rows[0].wallet, W, 'W leads'); eq(b.rows[1].wallet, W2, 'W2 second'); eq(b.rows[1].points, 2050, 'W2 points'); eq(P.view(W2).rank, 2, 'rank 2');
// a new season starts from zero but lifetime stays
const life = P.view(W).lifetime; now = Date.UTC(2026, 10, 2, 1, 0, 0) / 1000; eq(P.view(W).points, 0, 'new week, fresh season'); eq(P.view(W).lifetime, life, 'lifetime kept'); eq(P.seasonOf(now).id, '2026-W45', 'week 45');

// the Seeker multiplier: one Genesis Token counts for one wallet
P._deps.sgtMints = async w => (w === W || w === W2 ? ['SGTmint11111111111111111111111111111111111'] : []);
let sk = await P.checkSeeker(W); eq(sk.holder, true, 'W holds a Genesis Token'); sk = await P.checkSeeker(W2); eq(sk.holder, false, 'the same token does not count twice');
eq(P.creditTrade({ wallet: W, pool: 'P9', symbol: 'X', side: 'buy', usd: 100 }), 50 + 110, 'first trade bonus + 100 × 1.1');

// claims: trade claims defer to the indexer; swap claims read the chain
P._deps.indexedTrade = async sig => (sig.startsWith('5') ? { wallet: W, usd: 100 } : null);
let c = await P.claim({ wallet: W2, signature: '5'.repeat(80), kind: 'trade' }); eq(c.ok, false, 'another wallet cannot claim it');
c = await P.claim({ wallet: W, signature: '5'.repeat(80), kind: 'trade' }); eq(c.ok, true, 'trade claim ok'); ok(/indexer/.test(c.note), 'credited by the indexer');
c = await P.claim({ wallet: W, signature: '5'.repeat(80), kind: 'trade' }); ok(/already/.test(c.note), 'a trade signature is remembered');
c = await P.claim({ wallet: W, signature: '4'.repeat(80), kind: 'trade' }); ok(/counted when/.test(c.note), 'not indexed yet');
P._deps.solUsd = async () => 200;
const mkTx = (signer, { sol = 0, usdc = 0, fee = 5000, err = null } = {}) => ({ blockTime: now - 60, meta: { err, fee, preBalances: [10e9, 1], postBalances: [10e9 - sol * 1e9 - fee, 1], preTokenBalances: [{ owner: signer, mint: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v', uiTokenAmount: { uiAmount: 500 } }], postTokenBalances: [{ owner: signer, mint: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v', uiTokenAmount: { uiAmount: 500 - usdc } }] }, transaction: { message: { accountKeys: [{ pubkey: signer, signer: true }, { pubkey: 'JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4', signer: false }] } } });
P._deps.tx = async sig => (sig.startsWith('9') ? mkTx(W, { sol: 0.5 }) : sig.startsWith('8') ? mkTx(W, { usdc: 250 }) : sig.startsWith('7') ? mkTx(W2, { sol: 1 }) : sig.startsWith('6') ? mkTx(W, { sol: 1, err: { InstructionError: [1, 'Custom'] } }) : null);
c = await P.claim({ wallet: W, signature: '9'.repeat(80), kind: 'swap' }); eq(c.ok, true, 'swap claim ok'); eq(c.points, 55, '0.5 SOL × $200 × 0.5 × 1.1');
c = await P.claim({ wallet: W, signature: '9'.repeat(80), kind: 'swap' }); eq(c.points, 0, 'a signature counts once'); ok(/already/.test(c.note), 'already counted');
c = await P.claim({ wallet: W, signature: '8'.repeat(80), kind: 'swap' }); eq(c.points, 137.5, 'a USDC leg: $250 × 0.5 × 1.1');
c = await P.claim({ wallet: W, signature: '7'.repeat(80), kind: 'swap' }); eq(c.ok, false, 'signed by another wallet');
c = await P.claim({ wallet: W, signature: '6'.repeat(80), kind: 'swap' }); eq(c.ok, false, 'a failed transaction');
c = await P.claim({ wallet: W, signature: '3'.repeat(80), kind: 'swap' }); eq(c.ok, false, 'unknown signature'); ok(/not found/.test(c.note), 'not found note');
await assert.rejects(() => P.claim({ wallet: 'nope', signature: '9'.repeat(80) }), /wallet/, 'bad wallet rejected'); checks++;
await assert.rejects(() => P.claim({ wallet: W, signature: 'short' }), /signature/, 'bad signature rejected'); checks++;

// the demo shapes carry the same fields
const dv = P.demoView(W); for (const k of ['points', 'rank', 'season', 'today', 'breakdown', 'streak', 'recent', 'rules', 'seeker']) ok(k in dv, `demo view has ${k}`);
ok(P.demoLeaderboard({ limit: 3 }).rows.length === 3, 'demo leaderboard limit');
// off switch
process.env.SOLANA_POINTS = '0'; eq(P.creditTrade({ wallet: W, pool: 'P1', side: 'buy', usd: 100 }), 0, 'off: nothing credits'); process.env.SOLANA_POINTS = '1';
console.log(`points: ${checks} checks passed`);
