// The fee router (solana/modes.mjs routeShare) with a coin on Red Packet or Blackout, END TO END: the module's pot goes in, and what comes out is a sealed
// round on the simulated Ring or, when a round cannot be sealed, an ordinary public holder round paid by the code every holder module already uses.
// The Solana RPC is a local mock, the price is fixed, nothing else is reachable. No network, no keys of value, no money.
// Run: node --test tests/sealed-route.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { Keypair } from '@solana/web3.js';
import bs58 from 'bs58';

const SOL = 'So11111111111111111111111111111111111111112'; const TOKEN = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA';
const kp = name => Keypair.fromSeed(createHash('sha256').update(name).digest()); const addr = name => kp(name).publicKey.toBase58();
/** Thirty holders per coin, balances falling off like a real holder list. */
const holdersOf = tag => Array.from({ length: 30 }, (_, i) => ({ owner: addr(`${tag}-h${i}`), amount: String(BigInt(Math.round(3e7 / (i + 1))) * 1_000_000n) }));
const coins = new Map(); const sent = []; const methods = new Set();
const server = http.createServer((req, res) => { let body = ''; req.on('data', c => { body += c; }); req.on('end', () => { const j = JSON.parse(body || '{}');
  const one = b => { methods.add(b.method); let result = null;
    if (b.method === 'getAccountInfo') result = { context: { slot: 1 }, value: coins.has(b.params[0]) ? { data: ['', 'base64'], executable: false, lamports: 1, owner: TOKEN, rentEpoch: 0, space: 82 } : null };
    else if (b.method === 'getProgramAccounts') { const mint = b.params[1].filters.find(f => f.memcmp).memcmp.bytes; result = (coins.get(mint) || []).map((h, i) => ({ pubkey: addr(`${mint}-ata${i}`), account: { data: { program: 'spl-token', parsed: { type: 'account', info: { mint, owner: h.owner, tokenAmount: { amount: h.amount, decimals: 6, uiAmount: Number(h.amount) / 1e6, uiAmountString: String(Number(h.amount) / 1e6) } } }, space: 165 }, executable: false, lamports: 2039280, owner: TOKEN, rentEpoch: 0, space: 165 } })); }
    else if (b.method === 'getBalance') result = { context: { slot: 1 }, value: 5_000_000_000 };
    else if (b.method === 'getMultipleAccounts') result = { context: { slot: 1 }, value: b.params[0].map(() => null) };
    else if (b.method === 'getLatestBlockhash') result = { context: { slot: 1 }, value: { blockhash: addr('blockhash'), lastValidBlockHeight: 1000 } };
    else if (b.method === 'getSlot') result = 1000; else if (b.method === 'getBlockHeight') result = 900; else if (b.method === 'getMinimumBalanceForRentExemption') result = 890880;
    else if (b.method === 'sendTransaction') { const sig = bs58.encode(Buffer.from(b.params[0], 'base64').subarray(1, 65)); sent.push(sig); result = sig; }
    else if (b.method === 'getSignatureStatuses') result = { context: { slot: 2 }, value: b.params[0].map(s => (sent.includes(s) ? { slot: 2, confirmations: 1, err: null, confirmationStatus: 'confirmed' } : null)) };
    return { jsonrpc: '2.0', id: b.id, result }; };
  res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify(Array.isArray(j) ? j.map(one) : one(j))); }); });
await new Promise(r => server.listen(0, '127.0.0.1', r)); const mock = `http://127.0.0.1:${server.address().port}`; test.after(() => server.close());

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ember-sealed-route-'));
Object.assign(process.env, { EMBER_RINGS_SIM: '1', EMBER_RINGS_SEED: 'd'.repeat(64), SOLANA_RPC_URL: 'https://rpc.invalid.example', SOLANA_PLATFORM_KEYPAIR: bs58.encode(kp('platform').secretKey), SOLANA_LAUNCHES_FILE: path.join(tmp, 'solana-launches.json'), SOLANA_SEND_BLACKLIST: '', SOLANA_SEALED_NO_TIMER: '1' });
for (const k of ['EMERGENCY_FEES_ENABLED', 'SOLANA_RPC_URLS', 'HELIUS_API_KEY', 'EMBER_RINGS_LIVE', 'EMBER_RINGS_RPC_URL']) delete process.env[k];
// The server insists on an https RPC URL, so that URL is answered by the mock; the price API says SOL is $150; the rest of the world answers 404
// (a 5xx would be retried with a backoff by the Jupiter client, and the first priced call would take half a minute).
const realFetch = globalThis.fetch;
globalThis.fetch = async (input, init) => { const u = String(typeof input === 'string' ? input : input.url || input); if (u.startsWith('https://rpc.invalid.example')) return realFetch(mock, init); if (u.startsWith(mock)) return realFetch(input, init);
  if (u.includes('/price/v3')) return new Response(JSON.stringify({ [SOL]: { usdPrice: 150 } }), { status: 200, headers: { 'content-type': 'application/json' } }); return new Response('{}', { status: 404, headers: { 'content-type': 'application/json' } }); };

const R = await import('../solana/rings.mjs'); const S = await import('../solana/sealed.mjs'); const M = await import('../solana/modes.mjs'); S._setQuiet(true);
const day = 86400; const now = () => Math.floor(Date.now() / 1000);
/** `ignoreSlot` makes a slot one second long, so two calls for the same coin need a second between them (on the site a slot is the module's cadence). */
const nextSlot = () => new Promise(r => setTimeout(r, 1100));
/** A graduated SOL-paired coin on a sealed module, with `members` of its thirty holders in the Ring. */
function coin(tag, mode, members) { const mint = addr(`${tag}-mint`); const hs = holdersOf(tag); coins.set(mint, hs); R.simRegister(hs.slice(0, members).map(h => h.owner));
  return { l: { pool: addr(`${tag}-pool`), mint, symbol: tag.toUpperCase(), name: tag, decimals: 6, mode, sealDays: 7, holdersBps: 10_000, payInQuote: false, quoteMint: SOL, quoteTicker: 'SOL', quoteDecimals: 9, creatorWallet: addr(`${tag}-creator`), feeBps: 200, createdAt: now() - day, graduatedAt: now() - 3600, dammPool: addr(`${tag}-damm`) }, hs }; }
const privately = hs => hs.reduce((a, h) => a + R.simBalanceOf(h.owner), 0n);

test('Red Packet: the module pot becomes one public deposit and private transfers; every lamport arrives, the books are square', async () => {
  if (3600 - (Date.now() / 1000) % 3600 < 10) await new Promise(r => setTimeout(r, 11_000)); /* the round and the question after it stay inside one hour slot */
  const { l, hs } = coin('rp', 'redpacket', 12); const before = sent.length; const r = await M.routeShare(l, 2_000_000_000n, { ignoreSlot: true });
  assert.deepEqual(r, { mode: 'redpacket', action: 'sealed', round: 1, recipients: 12, sol: 2, status: 'sealed' }); assert.equal(privately(hs), 2_000_000_000n, 'delivered by the Ring, to the lamport'); assert.equal(R.SIM.vaults.get(l.pool).chain, 0n);
  assert.equal(sent.length, before, 'nothing was paid in public'); assert.deepEqual(R.SIM.log.filter(x => x.pool === l.pool).map(x => `${x.kind}:${x.recipients.length}`), ['deposit:0', 'transfer:12']);
  for (const h of hs.slice(12)) assert.equal(R.simBalanceOf(h.owner), 0n, 'a holder outside the Ring cannot be sent an envelope');
  const st = M.readModeState()[l.pool]; assert.equal(st.pendingRaw, '0'); assert.equal(st.carryLamports, '0'); assert.equal(st.rounds, 1); assert.equal(st.lastRecipients, 12); assert.equal(st.lastError, ''); assert.equal(st.paidSealedLamports, '2000000000');
  const stats = M.modeStats(l.pool, 'redpacket', l).sealed; assert.equal(stats.rounds, 1); assert.equal(stats.envelopes, 12); assert.equal(stats.sol, 2); assert.equal(stats.usd, 300); assert.equal(stats.sealDays, 7); assert.deepEqual([stats.ring.eligible, stats.ring.registered, stats.ring.needed], [30, 12, 0]);
  const rec = S.loadRound(l.pool, 1); assert.equal(rec.status, 'sealed'); assert.equal(rec.sealDays, 7, 'the seal period comes from the launch record'); assert.equal(rec.ledger.quoteTicker, 'SOL');
  // a dry run never opens a round. The first question is asked on the coin's real cadence (an hour), not on the one-second test slot: two calls a few
  // milliseconds apart can straddle a second, and then the answer would depend on the clock
  assert.equal((await M.routeShare(l, 1_000_000_000n, { dry: true })).action, 'waiting-interval', 'the slot that just ran does not run twice'); await nextSlot();
  const dry = await M.routeShare(l, 1_000_000_000n, { ignoreSlot: true, dry: true }); assert.equal(dry.action, 'would-redpacket'); assert.equal(S.sealedView(l.pool).rounds, 1); assert.equal(JSON.parse(fs.readFileSync(path.join(tmp, 'solana-modes.json'), 'utf8'))[l.pool].pendingRaw, '0', 'and nothing of it reaches the state file');
});

test('Blackout: fifteen envelopes in one private transfer, one of them holding 80% of the pot', async () => {
  const { l, hs } = coin('bo', 'blackout', 20); const r = await M.routeShare(l, 3_000_000_000n, { ignoreSlot: true }); assert.deepEqual(r, { mode: 'blackout', action: 'sealed', round: 1, recipients: 15, sol: 3, status: 'sealed' });
  assert.deepEqual(R.SIM.log.filter(x => x.pool === l.pool).map(x => `${x.kind}:${x.recipients.length}`), ['deposit:0', 'transfer:15']); assert.equal(privately(hs), 3_000_000_000n);
  const got = hs.map(h => R.simBalanceOf(h.owner)).filter(x => x > 0n).sort((a, b) => (a < b ? 1 : -1)); assert.equal(got.length, 15); const decoy = 600_000_000n / 14n; assert.ok(got.slice(1).every(x => x === decoy), 'fourteen equal decoys'); assert.equal(got[0], 3_000_000_000n - 14n * decoy, 'the prize: 80% of the pot and the few lamports the equal split leaves over');
});

test('too few holders in the Ring: the same pot is paid to every holder in public, and that is not reported as a failed round', async () => {
  const { l, hs } = coin('few', 'redpacket', 3); const before = sent.length; const r = await M.routeShare(l, 2_000_000_000n, { ignoreSlot: true });
  assert.equal(r.mode, 'holders'); assert.equal(r.action, 'paid-holders'); assert.equal(r.recipients, 30, 'every eligible holder, in or out of the Ring'); assert.ok(sent.length > before, 'public transfers went out'); assert.equal(privately(hs), 0n); assert.equal(R.SIM.vaults.has(l.pool), false, 'the vault was never used');
  const st = M.readModeState()[l.pool]; assert.equal(st.pendingRaw, '0'); assert.equal(st.lastError, '', 'the coin page shows lastError as "the last round failed": a public round did not fail');
  const v = S.sealedView(l.pool); assert.equal(v.rounds, 0); assert.equal(v.publicRounds, 1); assert.match(v.lastPublic.reason, /^3 of the 5 Ring members a sealed round needs$/); assert.equal(M.modeStats(l.pool, 'redpacket', l).sealed.ring.needed, 2, 'the page says how many more seal the next one');
});

test('one round at a time: while a round is being delivered the next pot waits whole, and is sealed once the first one is', async () => {
  const { l, hs } = coin('q', 'redpacket', 9); R.simFailNext({ op: 'transfer', when: 'before' }); const r1 = await M.routeShare(l, 1_000_000_000n, { ignoreSlot: true }); assert.equal(r1.action, 'sealed-opened'); assert.equal(S.sealedView(l.pool).open.round, 1);
  await nextSlot(); const r2 = await M.routeShare(l, 500_000_000n, { ignoreSlot: true }); assert.equal(r2.action, 'sealed-delivering'); assert.equal(M.readModeState()[l.pool].pendingRaw, '500000000', 'the second pot is kept, untouched');
  assert.equal((await S.advance(l.pool)).status, 'sealed'); assert.equal(privately(hs), 1_000_000_000n);
  await nextSlot(); const r3 = await M.routeShare(l, 0n, { ignoreSlot: true }); assert.equal(r3.action, 'sealed'); assert.equal(r3.round, 2); assert.equal(r3.sol, 0.5); assert.equal(privately(hs), 1_500_000_000n); assert.equal(M.readModeState()[l.pool].pendingRaw, '0');
});

test('with Privacy Rings switched off a coin on a sealed module keeps paying its holders, in public', async () => {
  const { l, hs } = coin('off', 'blackout', 20); delete process.env.EMBER_RINGS_SIM; const before = sent.length;
  try { assert.equal(R.RINGS.enabled, false); const r = await M.routeShare(l, 1_000_000_000n, { ignoreSlot: true }); assert.equal(r.action, 'paid-holders'); assert.equal(r.recipients, 30); assert.ok(sent.length > before); assert.match(S.sealedView(l.pool).lastPublic.reason, /Privacy Rings are switched off on this server/); }
  finally { process.env.EMBER_RINGS_SIM = '1'; }
  assert.equal(privately(hs), 0n); assert.equal(M.readModeState()[l.pool].lastError, '');
});

test('an operator drain is booked to the coin and joins its next sealed round', async () => {
  const { l, hs } = coin('dr', 'redpacket', 10); await M.routeShare(l, 1_000_000_000n, { ignoreSlot: true }); R.SIM.vaults.get(l.pool).chain = 40_000_000n; /* SOL left in the vault */
  const out = await S.drainVault(l.pool, { to: addr('platform'), credit: (sig, lamports) => M.creditSealedDrain(l.pool, sig, lamports) }); assert.equal(out.lamports, 40_000_000n); assert.equal(M.readModeState()[l.pool].carryLamports, '40000000');
  assert.equal(M.creditSealedDrain(l.pool, out.signature, 40_000_000n), false, 'booked once per withdrawal'); assert.equal(M.readModeState()[l.pool].carryLamports, '40000000');
  await nextSlot(); const r = await M.routeShare(l, 1_000_000_000n, { ignoreSlot: true }); assert.equal(r.action, 'sealed'); assert.equal(r.sol, 1.04, 'the drained SOL is in the next pot'); assert.equal(M.readModeState()[l.pool].carryLamports, '0'); assert.equal(privately(hs), 2_040_000_000n);
  assert.ok(['getAccountInfo', 'getProgramAccounts'].every(m => methods.has(m)), 'the holder list came through the RPC');
});
