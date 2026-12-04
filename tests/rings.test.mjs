// The LIVE Privacy Rings adapter (solana/rings.mjs) against the real @heliuslabs/spr SDK, with a local mock standing in for the
// Solana RPC, the indexer and the prover. No network and no money. Two provers stand in for Helius': one that is down (the adapter must
// fail cleanly and release what it reserved) and one that answers the way the SDK's own tests make it answer (a zero proof for the right
// key, bound to the request), so a whole private transfer is built, signed and measured. Nothing here can tell whether the chain ACCEPTS
// that transfer: the last mile is `npm run rings:spike` (real money, mainnet).
// Run: node --test tests/rings.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { Keypair, PublicKey } from '@solana/web3.js';
import bs58 from 'bs58';

const REGISTRY = 'regy3WAeRXMYuMYxr5iK3Bf9Arr3PcxGxyzAddbiqDQ';
import { pathToFileURL } from 'node:url';
const calls = []; const leaked = []; const records = new Map(); const statuses = new Map(); let blockHeight = 1900;
// The answering prover needs three SDK internals (the pinned proving-key hashes and the public-input hash the SDK binds an answer with). They are
// read by file path: @heliuslabs/spr is pinned to one exact version, and a release that moves them fails here, loudly, not in production.
const sdkFile = f => pathToFileURL(path.resolve('node_modules/@heliuslabs/spr/dist', f)).href;
const prover = { mode: 'down', lastBody: null };
const { PROVING_KEY_SHA256S } = await import(sdkFile('interface/proving-keys.js')); const { resolvedPublicInputHash, asField } = await import(sdkFile('client/prover/assembly.js')); const { inputTreeSlots } = await import(sdkFile('interface/tree-slot.js'));
const hexOf = n => `0x${BigInt(n).toString(16)}`; const be32 = n => { const b = new Uint8Array(32); let v = BigInt(n); for (let i = 31; i >= 0; i--) { b[i] = Number(v & 255n); v >>= 8n; } return b; };
/** What Helius' prover returns on the indexed route, minus the proof itself: the key it proved with, the tree roots it resolved, and the hash that ties both to the request. */
function zeroProof(url, body) { const m = /\/prove\/([a-z0-9_]+?)(?:\.key)?(\/indexed)?$/.exec(url.split('?')[0]); const sha = PROVING_KEY_SHA256S[`${m[1]}.key`]; if (!sha) throw new Error(`no proving key for ${m[1]}`);
  const trees = (body.trees || []).map(t => ({ tree: t.tree, id: t.id, utxoRoot: hexOf(11), nullifierRoot: hexOf(12), utxoRootIndex: 3, nullifierRootIndex: 4 }));
  const hash = resolvedPublicInputHash((body.publicInputs || []).map(x => asField(BigInt(x))), inputTreeSlots((body.trees || []).map(t => ({ id: t.id, utxoRoot: be32(11), nullifierRoot: be32(12) }))));
  return { ar: ['0x0', '0x0'], bs: [['0x0', '0x0'], ['0x0', '0x0']], krs: ['0x0', '0x0'], provingKeySha256: sha, resolution: { publicInputHash: hexOf(hash), trees } }; }
const blockhash = new PublicKey(createHash('sha256').update('blockhash').digest()).toBase58();
const account = d => (d ? { data: [d, 'base64'], executable: false, lamports: 1_586_880, owner: REGISTRY, rentEpoch: 0, space: 100 } : null);
const server = http.createServer((req, res) => { let body = ''; req.on('data', c => { body += c; }); req.on('end', () => {
  let j = null; try { j = JSON.parse(body); } catch {}
  if (req.headers['x-ring-session']) leaked.push(req.url);
  if (!j || (!Array.isArray(j) && !j.method)) { calls.push({ path: req.url, method: '' }); prover.lastBody = j;
    if (prover.mode === 'zero' && j && /\/prove\//.test(req.url)) { try { const out = zeroProof(req.url, j); res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify(out)); } catch (e) { res.writeHead(500, { 'content-type': 'application/json' }); res.end(JSON.stringify({ error: String(e?.message || e) })); } return; }
    res.writeHead(503, { 'content-type': 'application/json' }); res.end(JSON.stringify({ error: 'the mock prover proves nothing' })); return; }
  const one = b => { calls.push({ path: req.url, method: b.method }); let result;
    switch (b.method) {
      case 'getLatestBlockhash': result = { context: { slot: 1000 }, value: { blockhash, lastValidBlockHeight: 2000 } }; break;
      case 'getBlockHeight': result = blockHeight; break;
      case 'getSlot': result = 1000; break;
      case 'getAccountInfo': result = { context: { slot: 1000 }, value: account(records.get(b.params[0])) }; break;
      case 'getMultipleAccounts': result = { context: { slot: 1000 }, value: b.params[0].map(a => account(records.get(a))) }; break;
      case 'getSignatureStatuses': result = { context: { slot: 1000 }, value: b.params[0].map(s => statuses.get(s) ?? null) }; break;
      default: result = { context: { slot: 1000, blockTime: 1_700_000_000 }, data: [], paginationToken: null }; /* an indexer page with nothing in it */
    }
    return { jsonrpc: '2.0', id: b.id, result }; };
  res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify(Array.isArray(j) ? j.map(one) : one(j))); }); });
await new Promise(r => server.listen(0, '127.0.0.1', r)); const url = `http://127.0.0.1:${server.address().port}`;
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ember-rings-'));
const platform = Keypair.fromSeed(createHash('sha256').update('platform').digest());
Object.assign(process.env, { EMBER_RINGS_LIVE: '1', EMBER_RINGS_SEED: 'c'.repeat(64), EMBER_RINGS_RPC_URL: url, SOLANA_RPC_URL: url, SOLANA_PLATFORM_KEYPAIR: bs58.encode(platform.secretKey), SOLANA_LAUNCHES_FILE: path.join(tmp, 'solana-launches.json'), SOLANA_SEND_BLACKLIST: '' });
for (const k of ['EMBER_RINGS_SIM', 'EMERGENCY_FEES_ENABLED', 'SOLANA_RPC_URLS', 'HELIUS_API_KEY', 'EMBER_RINGS_INDEXER_URL', 'EMBER_RINGS_PROVER_URL']) delete process.env[k];

const R = await import('../solana/rings.mjs');
const spr = await import('@heliuslabs/spr'); const sprInterface = await import('@heliuslabs/spr/interface'); const sprAddresses = await import('@heliuslabs/spr/addresses'); const sprWallet = await import('@heliuslabs/spr/wallet'); const sprTx = await import('@heliuslabs/spr/transaction'); const kit = await import('@solana/kit');
await spr.initializePoseidon();
const key = name => Keypair.fromSeed(createHash('sha256').update(name).digest());
const POOL = key('pool').publicKey.toBase58();
/** A holder with a real registry record: the keys are derived exactly as a wallet would, the account bytes laid out as the registry program stores them. */
function member(name) {
  const seed = createHash('sha256').update(name).digest(); const kp = Keypair.fromSeed(seed); const address = spr.ShieldedKeypair.fromKeypair(spr.SigningKey.fromEd25519Bytes(new Uint8Array(seed))).shieldedAddress();
  const [pda, bump] = PublicKey.findProgramAddressSync([Buffer.from('zolana/registry/v0'), kp.publicKey.toBuffer()], new PublicKey(REGISTRY)); const rec = Buffer.alloc(100); rec[0] = 1; kp.publicKey.toBuffer().copy(rec, 1); rec[33] = bump; Buffer.from(address.nullifierPublicKey).copy(rec, 34); Buffer.from(address.viewingPublicKey.toBytes()).copy(rec, 66);
  return { owner: kp.publicKey.toBase58(), pda: pda.toBase58(), data: rec.toString('base64'), bytes: rec };
}
const people = Array.from({ length: 17 }, (_, i) => member(`member-${i}`)); for (const p of people.slice(0, 16)) records.set(p.pda, p.data);
const fund = (vault, lamports) => vault.wallet._replace({ utxos: [{ utxo: new spr.Utxo({ owner: vault.shielded.signingPublicKey(), asset: spr.SOL_MINT, amount: lamports, blinding: new Uint8Array(32).fill(1), data: new spr.Data() }), outputContext: { hash: new Uint8Array(32).fill(1), tree: vault.client.tree, leafIndex: 0n }, nullifier: new Uint8Array(32).fill(20), spent: false }], transactions: [], nullifiers: new Set() });
let noteSeq = 0; const fe = n => { const b = new Uint8Array(32); b[1] = 7; b[29] = (n >> 16) & 255; b[30] = (n >> 8) & 255; b[31] = n & 255; return b; };
/** Several unspent notes in the vault, each its own (field-sized) blinding, leaf and nullifier, the way a synced wallet holds them. */
const fundMany = (vault, amounts) => vault.wallet._replace({ utxos: amounts.map(amount => { const n = ++noteSeq; return { utxo: new spr.Utxo({ owner: vault.shielded.signingPublicKey(), asset: spr.SOL_MINT, amount, blinding: fe(n), data: new spr.Data() }), outputContext: { hash: fe(100_000 + n), tree: vault.client.tree, leafIndex: BigInt(n) }, nullifier: fe(200_000 + n), spent: false }; }), transactions: [], nullifiers: new Set() });

test('the addresses this file hard-codes are the ones the SDK derives', async () => {
  assert.equal(R.RING_PROGRAM_ID, spr.SHIELDED_POOL_PROGRAM_ID); assert.equal(R.REGISTRY_PROGRAM_ID, spr.USER_REGISTRY_PROGRAM_ID); assert.equal(R.RING_SOL_INTERFACE, sprInterface.SOL_INTERFACE);
  const client = await spr.createSprClient({ solanaRpcUrl: url }); assert.equal(R.RING_TREE, client.tree);
  assert.equal(R.MAX_PAYMENTS_PER_TRANSFER, Math.max(...sprInterface.SPP_SUPPORTED_SHAPES.map(s => s.outputs)) - 1, 'fifteen payments and the change output');
  assert.ok(sprInterface.SPP_SUPPORTED_SHAPES.some(s => s.inputs === 1 && s.outputs === 16), 'one deposit note in, sixteen outputs: the shape a round is delivered with');
  for (const p of people.slice(0, 4)) { const sdk = await sprAddresses.getUserRecordAddress(kit.address(p.owner)); assert.equal(R.registryAddress(p.owner).toBase58(), typeof sdk === 'string' ? sdk : String(sdk.address ?? sdk[0])); }
  assert.equal(sprInterface.TRANSACTION_SIZE_LIMIT, 4096);
});

test('a registry record decodes the same here and in the SDK; anything else is not a record', () => {
  const p = people[0]; const mine = R.decodeUserRecord(p.bytes, p.owner); const theirs = sprWallet.decodeUserRecordAccount({ owner: REGISTRY, data: new Uint8Array(p.bytes), lamports: 0n, executable: false, space: 100n });
  assert.equal(mine.owner, theirs.owner); assert.equal(mine.bump, theirs.bump); assert.equal(mine.nullifierPublicKey, Buffer.from(theirs.nullifierPublicKey).toString('hex')); assert.equal(mine.viewingPublicKey, Buffer.from(theirs.viewingPublicKey).toString('hex')); assert.equal(mine.mergeEncryption, theirs.mergeEncryption);
  assert.equal(R.decodeUserRecord(p.bytes, people[1].owner), null, 'a record for another owner'); assert.equal(R.decodeUserRecord(p.bytes.subarray(0, 99)), null); const v2 = Buffer.from(p.bytes); v2[0] = 2; assert.equal(R.decodeUserRecord(v2), null); assert.equal(R.decodeUserRecord(null), null);
});

test('registeredOwners asks the chain once per wallet: a member is remembered for good, a non-member for a minute', async () => {
  R.forgetRegistryCache(); calls.length = 0; const owners = people.map(p => p.owner);
  const a = await R.registeredOwners(owners); assert.equal(a.size, 16); assert.ok(!a.has(people[16].owner)); assert.equal(calls.filter(c => c.method === 'getMultipleAccounts').length, 1);
  calls.length = 0; const b = await R.registeredOwners(owners); assert.equal(b.size, 16); assert.equal(calls.length, 0, 'answered from memory');
  records.set(people[16].pda, people[16].data); assert.equal((await R.registeredOwners(owners)).size, 16, 'still inside the negative minute');
  assert.equal((await R.registeredOwners(owners, { fresh: true })).size, 17); assert.ok(await R.isRegistered(people[16].owner)); records.delete(people[16].pda); R.forgetRegistryCache();
  const fake = { getMultipleAccountsInfo: async keys => keys.map(() => ({ owner: new PublicKey('11111111111111111111111111111111'), data: people[0].bytes })) }; assert.equal((await R.registeredOwners([people[0].owner], { conn: fake })).size, 0, 'the right bytes under the wrong program are not a record'); R.forgetRegistryCache();
});

test('a coin\'s vault: one derived identity for the Solana signer and the shielded keys, the platform wallet as fee payer', async () => {
  const vault = await R.openVault(POOL); assert.equal(vault.address, R.ringIdentity(POOL).address); assert.equal(vault.address, vault.signer.address); assert.equal(vault.platform, platform.publicKey.toBase58());
  assert.equal(vault.shielded.shieldedAddress().solanaAddress(), vault.address, 'the shielded owner IS the vault address, so the vault spends by signing the transaction');
  assert.equal(await R.openVault(POOL), vault, 'one vault object per coin per process'); assert.equal(R.vaultAddress(POOL), vault.address);
  const report = await vault.sync(); assert.equal(report.storedUtxos, 0); assert.equal(vault.balance(), 0n); assert.ok(calls.some(c => c.method === 'getShieldedTransactionsByTags'), 'the sync read the indexer');
  assert.ok(fs.existsSync(path.join(R.ringsDir(), `${POOL}.wallet`)), 'the synced wallet is kept, sealed, on disk'); assert.ok(!fs.readFileSync(path.join(R.ringsDir(), `${POOL}.wallet`), 'utf8').includes(vault.address), 'and it is not plaintext');
});

test('the deposit is a version 1 transaction signed by the platform wallet alone, with the round\'s commitment in the clear', async () => {
  const vault = await R.openVault(POOL); const memo = Buffer.concat([Buffer.from('EMBR'), Buffer.from([1, 1]), Buffer.alloc(4, 9), createHash('sha256').update('commitment').digest()]);
  const d = await vault.prepareDeposit({ lamports: 123_456_789n, memo }); assert.equal(d.kind, 'deposit'); assert.equal(d.lastValidBlockHeight, 2000); assert.ok(d.bytes <= 4096);
  const wire = Buffer.from(d.wire, 'base64'); assert.equal(wire.length, d.bytes); assert.ok(wire.includes(memo), 'the memo is in the instruction data'); assert.equal(wire[0], 0x80 | 1, 'a version 1 transaction starts with its version byte');
  const tx = kit.getTransactionDecoder().decode(new Uint8Array(wire)); const msg = kit.getCompiledTransactionMessageDecoder().decode(tx.messageBytes); assert.equal(msg.version, 1);
  assert.deepEqual(Object.keys(tx.signatures), [platform.publicKey.toBase58()]); assert.equal(msg.staticAccounts[0], platform.publicKey.toBase58(), 'the platform wallet pays');
  for (const a of [R.RING_PROGRAM_ID, R.RING_TREE, R.RING_SOL_INTERFACE]) assert.ok(msg.staticAccounts.includes(a), `${a} is in the transaction`);
  assert.equal(kit.getSignatureFromTransaction(tx), d.signature, 'the signature the caller writes down is the one the chain will know');
  const amount = Buffer.alloc(8); amount.writeBigUInt64LE(123_456_789n); assert.ok(wire.includes(amount), 'the public amount');
  await assert.rejects(() => vault.prepareDeposit({ lamports: 0n }), /positive/);
});

test('fifteen payments are one private transfer: the SDK resolves every recipient in the registry and asks for the 1-in-16-out proof', async () => {
  const vault = await R.openVault(POOL); fund(vault, 5_000_000_000n); assert.equal(vault.balance(), 5_000_000_000n); calls.length = 0;
  const pay = n => people.slice(0, n).map((p, i) => ({ owner: p.owner, lamports: BigInt(100 + i) * 1_000_000n }));
  await assert.rejects(() => vault.preparePayMany(pay(15)), e => { assert.equal(e.code, 'WALLET_BUILD_TRANSFER'); assert.equal(R.findCause(e, 'WALLET_RECIPIENT_NOT_REGISTERED'), null); return true; });
  assert.ok(calls.filter(c => c.method === 'getAccountInfo').length >= 15, 'each recipient was looked up'); const prove = calls.filter(c => /^\/prove\//.test(c.path)).map(c => c.path);
  assert.ok(prove.length >= 1, 'the build reached the prover'); assert.match(prove[0], /^\/prove\/transfer_confidential_1_16(\/|$)/, 'one note in, fifteen payments and the change out');
  assert.equal(vault.balance(), 5_000_000_000n, 'a failed build releases the notes it reserved');
});

test('what the adapter refuses before any proof is paid for', async () => {
  const vault = await R.openVault(POOL); fund(vault, 5_000_000_000n); const ok = { owner: people[0].owner, lamports: 1_000_000n };
  await assert.rejects(() => vault.preparePayMany(Array.from({ length: 16 }, (_, i) => ({ owner: people[i].owner, lamports: 1000n }))), e => e.code === 'RINGS_PAYMENT_COUNT'); await assert.rejects(() => vault.preparePayMany([]), e => e.code === 'RINGS_PAYMENT_COUNT');
  await assert.rejects(() => vault.preparePayMany([{ owner: people[0].owner, lamports: 6_000_000_000n }]), e => e.code === 'RINGS_INSUFFICIENT');
  await assert.rejects(() => vault.preparePayMany([ok, { owner: people[1].owner, lamports: 0n }]), e => e.code === 'RINGS_RECIPIENT_REFUSED' && e.refused[0].reason === 'zero');
  await assert.rejects(() => vault.preparePayMany([ok, { owner: '11111111111111111111111111111111', lamports: 5n }]), e => e.code === 'RINGS_RECIPIENT_REFUSED' && e.refused[0].reason === 'program-address');
  await assert.rejects(() => vault.preparePayMany([ok, { owner: vault.address, lamports: 5n }]), e => e.code === 'RINGS_RECIPIENT_REFUSED' && e.refused[0].reason === 'self');
  process.env.SOLANA_SEND_BLACKLIST = people[3].owner; try { await assert.rejects(() => vault.preparePayMany([ok, { owner: people[3].owner, lamports: 5n }]), e => e.code === 'RINGS_RECIPIENT_REFUSED' && e.refused[0].reason === 'blacklisted' && e.refused[0].owner === people[3].owner); } finally { process.env.SOLANA_SEND_BLACKLIST = ''; }
  // a wallet with no registry record: the SDK's own error, wrapped twice, names it. The round engine reads exactly this to roll the envelope over.
  await assert.rejects(() => vault.preparePayMany([ok, { owner: people[16].owner, lamports: 5n }]), e => { const inner = R.findCause(e, 'WALLET_RECIPIENT_NOT_REGISTERED'); assert.ok(inner, R.ringsErrorText(e)); assert.equal(inner.details.recipient, people[16].owner); assert.match(R.ringsErrorText(e), /WALLET_BUILD_TRANSFER ← .*WALLET_RECIPIENT_NOT_REGISTERED/); return true; });
});

test('with a prover that answers, a round\'s transfer is a whole version 1 transaction: fifteen envelopes, signed by the platform wallet and the vault, inside the size limit', async () => {
  const nacl = (await import('tweetnacl')).default; const vault = await R.openVault(POOL); const pay = n => people.slice(0, n).map((p, i) => ({ owner: p.owner, lamports: BigInt(1_000_003 + i * 7919) * 97n }));
  prover.mode = 'zero'; try {
    for (const n of [1, 15]) {
      fundMany(vault, [5_000_000_000n]); calls.length = 0; const list = pay(n); const t = await vault.preparePayMany(list); const wire = Buffer.from(t.wire, 'base64');
      assert.equal(t.kind, 'transfer'); assert.equal(t.recipients, n); assert.equal(t.lamports, list.reduce((a, p) => a + p.lamports, 0n)); assert.equal(t.lastValidBlockHeight, 2000); assert.equal(wire.length, t.bytes);
      assert.ok(wire.length <= sprInterface.TRANSACTION_SIZE_LIMIT, `${n} envelopes: ${wire.length} bytes`); if (n === 15) assert.ok(wire.length > 2500, 'sixteen encrypted outputs are most of a transaction');
      assert.match(calls.filter(c => /^\/prove\//.test(c.path)).at(-1).path, n === 15 ? /transfer_confidential_1_16\/indexed$/ : /transfer_confidential_1_2\/indexed$/, 'one proof, on the indexed route');
      const tx = kit.getTransactionDecoder().decode(new Uint8Array(wire)); const msg = kit.getCompiledTransactionMessageDecoder().decode(tx.messageBytes); assert.equal(msg.version, 1);
      assert.deepEqual(Object.keys(tx.signatures).sort(), [platform.publicKey.toBase58(), vault.address].sort(), 'the platform wallet pays the fee, the vault spends: both sign, nobody else');
      assert.equal(msg.staticAccounts[0], platform.publicKey.toBase58(), 'fee payer'); assert.ok(msg.staticAccounts.includes(R.RING_PROGRAM_ID));
      for (const [signer, sig] of Object.entries(tx.signatures)) assert.ok(sig && nacl.sign.detached.verify(new Uint8Array(tx.messageBytes), new Uint8Array(sig), bs58.decode(signer)), `${signer} really signed these bytes`);
      assert.equal(kit.getSignatureFromTransaction(tx), t.signature, 'the signature written down before sending is the fee payer\'s');
      // what the chain sees: every recipient, no amount
      for (const p of list) { assert.ok(wire.includes(Buffer.from(bs58.decode(p.owner))), 'a recipient\'s wallet is in the clear'); const amount = Buffer.alloc(8); amount.writeBigUInt64LE(p.lamports); assert.ok(!wire.includes(amount), 'an envelope\'s amount is not'); }
      const total = Buffer.alloc(8); total.writeBigUInt64LE(t.lamports); assert.ok(!wire.includes(total), 'nor is the batch total');
    }
    // the note a built transfer spends stays reserved for about two minutes, so a second build cannot double-spend it: the engine waits for its next tick
    await assert.rejects(() => vault.preparePayMany(pay(2)), e => e.code === 'RINGS_INSUFFICIENT' || Boolean(R.findCause(e, 'WALLET_INSUFFICIENT_BALANCE')));
  } finally { prover.mode = 'down'; }
});

test('a withdrawal sweeps up to forty notes in one transaction; a wider balance takes a second one', async () => {
  const vault = await R.openVault(POOL); const to = platform.publicKey.toBase58();
  prover.mode = 'zero'; try {
    fundMany(vault, Array.from({ length: 40 }, (_, i) => 1_000_000n + BigInt(i))); calls.length = 0; const total = vault.balance(); assert.equal(total, 40_000_780n);
    const w = await vault.prepareWithdraw({ to, lamports: total - 1n }); assert.equal(w.kind, 'withdrawal'); assert.ok(w.bytes <= sprInterface.TRANSACTION_SIZE_LIMIT, `${w.bytes} bytes`);
    assert.match(calls.filter(c => /^\/prove\//.test(c.path)).at(-1).path, /transfer_confidential_40_2\/indexed$/, 'forty notes in, the payout and the change out');
    const wire = Buffer.from(w.wire, 'base64'); const amount = Buffer.alloc(8); amount.writeBigUInt64LE(total - 1n); assert.ok(wire.includes(amount), 'a withdrawal\'s amount is public'); assert.ok(wire.includes(platform.publicKey.toBuffer()));
    fundMany(vault, Array.from({ length: 41 }, () => 1_000_000n)); await assert.rejects(() => vault.prepareWithdraw({ to, lamports: 41_000_000n }), e => Boolean(R.findCause(e, 'WALLET_TOO_MANY_INPUTS')) || /TOO_MANY/.test(R.ringsErrorText(e)));
  } finally { prover.mode = 'down'; }
});

test('the browser gateway forwards what the SDK binds into an encrypted proof request, and nothing that identifies the visitor', async () => {
  const H = await import('../solana/sealed-http.mjs'); const saved = process.env.EMBER_RINGS_RPC_URL;
  try {
    process.env.EMBER_RINGS_RPC_URL = 'https://mainnet.helius-rpc.com/?api-key=SERVERKEY';
    assert.equal(H.gatewayTarget('').href, 'https://mainnet.helius-rpc.com/v1/spr?api-key=SERVERKEY', 'the indexer');
    assert.equal(H.gatewayTarget('/prove/transfer_confidential_1_2/indexed').href, 'https://mainnet.helius-rpc.com/v1/spr/prove/transfer_confidential_1_2/indexed?api-key=SERVERKEY');
    assert.equal(H.gatewayTarget('/prove/transfer_confidential_40_2/status', '?jobId=abc-123_X').href, 'https://mainnet.helius-rpc.com/v1/spr/prove/transfer_confidential_40_2/status?jobId=abc-123_X&api-key=SERVERKEY', 'a queued proof is polled by its job id');
    assert.equal(H.gatewayTarget('/attestation', '?api-key=THEIRS&a=1&api-key=AGAIN').search, '?a=1&api-key=SERVERKEY', 'a visitor cannot bring a key of their own');
    // the SDK computes the request's bound route from the path below the prover URL and the query minus every api-key: the gateway must not disturb either
    const { requestAad } = await import(sdkFile('client/prover/tee/encryption.js')); const sent = '/prove/transfer_confidential_40_2/status?jobId=abc-123_X'; const up = H.gatewayTarget('/prove/transfer_confidential_40_2/status', '?jobId=abc-123_X');
    assert.equal(requestAad('GET', sent), requestAad('GET', `${up.pathname}${up.search}`), 'what the enclave receives binds to what the browser sealed');
  } finally { process.env.EMBER_RINGS_RPC_URL = saved; }
  const src = fs.readFileSync(new URL('../solana/sealed-http.mjs', import.meta.url), 'utf8'); const tee = fs.readFileSync(path.resolve('node_modules/@heliuslabs/spr/dist/client/prover/tee/encryption.js'), 'utf8');
  for (const h of ['Spr-Tee', 'Spr-Tee-Enc', 'Spr-Tee-Ciphertext']) { assert.ok(tee.includes(`"${h}"`), `the SDK still uses ${h}`); assert.ok(/^spr-tee(-[a-z]+)?$/.test(h.toLowerCase()), `${h} crosses the gateway`); }
  assert.ok(src.includes('const TEE_HEADER = /^spr-tee(-[a-z]+)?$/;') && src.includes("if (TEE_HEADER.test(k) || k === 'retry-after') headers[k] = v;"), 'both directions'); assert.ok(!/x-forwarded|cookie|authorization/.test(src.split('browser gateway')[2] || ''), 'no visitor header is forwarded');
  const signed = fs.readFileSync(path.resolve('node_modules/@heliuslabs/spr/dist/client/prover/tee/signed.js'), 'utf8'); for (const [net, url] of Object.entries(H.TEE_POLICY_URL)) assert.ok(signed.includes(`${net}: { url: "${url}"`), `the policy file the gateway mirrors for ${net} is the one the SDK pins`);
});

test('the gateway is not an open relay: it serves a wallet that proved itself and is in the Ring, inside its own daily allowance and the server\'s', async () => {
  const nacl = (await import('tweetnacl')).default; const H = await import('../solana/sealed-http.mjs'); H._resetGateway(); R.forgetRegistryCache(); const now = Math.floor(Date.now() / 1000);
  /** One request through the real route handler, with the helpers server.mjs passes in. */
  const hit = async ({ method = 'POST', path: p, headers = {}, body = null }) => { const out = { status: 0, headers: {}, body: null }; const chunks = []; const raw = body === null ? Buffer.alloc(0) : Buffer.from(typeof body === 'string' ? body : JSON.stringify(body));
    const res = { writeHead(st, h) { out.status = st; Object.assign(out.headers, h || {}); }, setHeader() {}, end(b) { if (b) chunks.push(Buffer.from(b)); } };
    const ctx = { json: (r, st, obj, h = {}) => { r.writeHead(st, { 'content-type': 'application/json', ...h }); r.end(JSON.stringify(obj)); }, readJson: async () => JSON.parse(raw.toString('utf8') || '{}'), readBody: async () => raw, rate: () => {}, security: () => {}, demo: false, launches: () => [] };
    await H.handleSealed({ method, headers: Object.fromEntries(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v])), url: p }, res, p.split('?')[0], new URL(`http://x${p}`), ctx); try { out.body = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { out.body = null; } return out; };
  const session = (name, { issued = now, as = name, text = null } = {}) => { const kp = key(name); const wallet = key(as).publicKey.toBase58(); const message = text ?? H.gatewayMessage(wallet, issued); return { wallet, message, signature: Buffer.from(nacl.sign.detached(Buffer.from(message, 'utf8'), kp.secretKey)).toString('base64') }; };
  const read = (token, n = 1) => hit({ path: '/rings/gw', headers: token ? { 'X-Ring-Session': token } : {}, body: n === 1 ? { jsonrpc: '2.0', id: 1, method: 'getUserRecords', params: [] } : Array.from({ length: n }, (_, i) => ({ jsonrpc: '2.0', id: i, method: 'getMerkleProofs', params: [] })) });
  const prove = token => hit({ path: '/rings/gw/prove/transfer_confidential_1_2/indexed', headers: { 'content-type': 'application/json', ...(token ? { 'x-ring-session': token } : {}) }, body: { publicInputs: [] } });
  const saved = {}; for (const k of ['EMBER_RINGS_PROOFS_PER_DAY', 'EMBER_RINGS_READS_PER_DAY', 'EMBER_RINGS_PROOFS_PER_WALLET', 'EMBER_RINGS_READS_PER_WALLET']) saved[k] = process.env[k];
  try {
    Object.assign(process.env, { EMBER_RINGS_PROOFS_PER_DAY: '3', EMBER_RINGS_READS_PER_DAY: '9', EMBER_RINGS_PROOFS_PER_WALLET: '2', EMBER_RINGS_READS_PER_WALLET: '5' }); calls.length = 0; leaked.length = 0;
    // no token, no service: nothing reaches Helius
    for (const r of [await read(''), await prove(''), await hit({ method: 'GET', path: '/rings/gw/attestation' }), await read('garbage'), await read(`${people[0].owner}.${now + 600}.AAAA`)]) { assert.equal(r.status, 401); assert.equal(r.body.code, 'RING_SESSION'); } assert.equal(calls.length, 0);
    // the session: the exact message, this wallet, fresh, really signed, and a wallet that is in the Ring
    assert.equal((await hit({ path: '/rings/gw/session', body: session('member-0', { as: 'member-1' }) })).status, 401, 'signed by another key');
    assert.equal((await hit({ path: '/rings/gw/session', body: session('member-0', { issued: now - 3600 }) })).status, 401, 'an old signature');
    assert.equal((await hit({ path: '/rings/gw/session', body: session('member-0', { text: `Ember · open my sealed envelopes\nwallet: ${people[0].owner}\nissued: ${now}` }) })).status, 401, 'a signature made for something else is not a session');
    const out16 = await hit({ path: '/rings/gw/session', body: session('member-16') }); assert.equal(out16.status, 403); assert.equal(out16.body.code, 'RING_NOT_REGISTERED', 'a wallet outside the Ring has no private balance to read');
    const a = (await hit({ path: '/rings/gw/session', body: session('member-0') })).body; const b = (await hit({ path: '/rings/gw/session', body: session('member-1') })).body; assert.equal(a.wallet, people[0].owner); assert.ok(a.expiresAt > now + 1700 && a.expiresAt <= now + 1900);
    assert.equal(H.gatewayWallet(a.token), people[0].owner); assert.equal(H.gatewayWallet(a.token, a.expiresAt), '', 'it ends'); assert.equal(H.gatewayWallet(a.token.replace(people[0].owner, people[1].owner)), '', 'it is bound to its wallet'); assert.equal(H.gatewayWallet(H.gatewayToken(people[0].owner, now - 1801).token), '');
    // with a token the request is forwarded, the visitor's token is not
    calls.length = 0; const ok = await read(a.token); assert.equal(ok.status, 200); assert.equal(calls.at(-1).method, 'getUserRecords'); assert.deepEqual(leaked, [], 'the token stays on this server');
    assert.equal((await hit({ path: '/rings/gw', headers: { 'x-ring-session': a.token }, body: { jsonrpc: '2.0', id: 1, method: 'sendTransaction', params: [] } })).status, 400, 'read-only methods of the indexer, nothing else');
    // one wallet's allowance: five reads (a batch counts each), two proofs
    assert.equal((await read(a.token, 4)).status, 200); const over = await read(a.token); assert.equal(over.status, 429); assert.match(over.body.error, /read its private balance too often today/);
    assert.equal((await prove(a.token)).status, 503, 'counted, forwarded, and the mock prover is down'); assert.equal((await prove(a.token)).status, 503); const p3 = await prove(a.token); assert.equal(p3.status, 429); assert.match(p3.body.error, /used its withdrawals for today/);
    // the server's budget: another wallet still has its turn, until the day's budget is spent
    assert.equal((await prove(b.token)).status, 503); const p5 = await prove(b.token); assert.equal(p5.status, 429); assert.match(p5.body.error, /prover is at its daily limit/);
    assert.equal((await read(b.token, 4)).status, 200); const r2 = await read(b.token); assert.equal(r2.status, 429); assert.match(r2.body.error, /service is at its daily limit/);
    assert.deepEqual((({ proofsToday, proofsPerDay, readsToday, readsPerDay, wallets }) => ({ proofsToday, proofsPerDay, readsToday, readsPerDay, wallets }))(H.gatewayStats()), { proofsToday: 3, proofsPerDay: 3, readsToday: 9, readsPerDay: 9, wallets: 2 }); assert.deepEqual(leaked, []);
    // switched off, nothing is served at all
    process.env.EMBER_RINGS_GATEWAY = '0'; try { assert.equal((await read(a.token)).status, 503); assert.equal((await hit({ path: '/rings/gw/session', body: session('member-0') })).status, 503); } finally { delete process.env.EMBER_RINGS_GATEWAY; }
  } finally { for (const [k, v] of Object.entries(saved)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; } H._resetGateway(); }
});

test('a signature written down before sending is looked up, never guessed', async () => {
  const sig = bs58.encode(createHash('sha512').update('sig').digest());
  statuses.clear(); blockHeight = 1900; assert.deepEqual(await R.signatureOutcome(sig, 2000), { state: 'pending' });
  statuses.set(sig, { slot: 4242, confirmations: 3, err: null, confirmationStatus: 'confirmed' }); assert.deepEqual(await R.signatureOutcome(sig, 2000), { state: 'confirmed', slot: 4242, finalized: false });
  statuses.set(sig, { slot: 4243, confirmations: null, err: null, confirmationStatus: 'finalized' }); assert.deepEqual(await R.signatureOutcome(sig, 2000), { state: 'confirmed', slot: 4243, finalized: true }, 'a round\'s entropy waits for this');
  statuses.set(sig, { slot: 4242, confirmations: null, err: { InstructionError: [0, 'Custom'] }, confirmationStatus: 'finalized' }); assert.equal((await R.signatureOutcome(sig, 2000)).state, 'failed');
  statuses.set(sig, { slot: 4242, confirmations: 0, err: null, confirmationStatus: 'processed' }); assert.equal((await R.signatureOutcome(sig, 2000)).state, 'pending');
  statuses.clear(); blockHeight = 2150; assert.equal((await R.signatureOutcome(sig, 2000)).state, 'pending', 'exactly at the bound it may still land'); blockHeight = 2151; assert.deepEqual(await R.signatureOutcome(sig, 2000), { state: 'expired' });
  assert.deepEqual(await R.signatureOutcome('', 0), { state: 'expired' });
});

test('with the emergency latch on nothing is sent; without a seed, a key or the live switch the module is simply off', async () => {
  const vault = await R.openVault(POOL); const d = await vault.prepareDeposit({ lamports: 5n }); calls.length = 0;
  process.env.EMERGENCY_FEES_ENABLED = '1'; try { await assert.rejects(() => vault.submit(d), e => e.code === 'RINGS_EMERGENCY' && e.landed === false); } finally { delete process.env.EMERGENCY_FEES_ENABLED; }
  assert.ok(!calls.some(c => c.method === 'sendTransaction'));
  const saved = { ...process.env };
  try { process.env.EMBER_RINGS_LIVE = '0'; assert.equal(R.RINGS.enabled, false); assert.match(R.ringsStatus().why, /EMBER_RINGS_LIVE/); process.env.EMBER_RINGS_LIVE = '1'; delete process.env.EMBER_RINGS_SEED; assert.equal(R.RINGS.enabled, false); assert.match(R.ringsStatus().why, /EMBER_RINGS_SEED/);
    process.env.EMBER_RINGS_SEED = 'c'.repeat(64); delete process.env.EMBER_RINGS_RPC_URL; process.env.SOLANA_RPC_URL = 'https://example.invalid'; assert.equal(R.RINGS.enabled, false); assert.match(R.ringsStatus().why, /Helius/);
    process.env.SOLANA_RPC_URLS = 'https://mainnet.helius-rpc.com/?api-key=abc123|50|send+read'; assert.equal(R.RINGS.rpcUrl, 'https://mainnet.helius-rpc.com/?api-key=abc123'); assert.equal(R.RINGS.enabled, true); process.env.EMBER_RINGS_NETWORK = 'devnet'; assert.equal(R.RINGS.rpcUrl, 'https://devnet.helius-rpc.com/?api-key=abc123');
    assert.ok(!JSON.stringify(R.ringsStatus()).includes('abc123'), 'the status never carries the key');
  } finally { for (const k of ['EMBER_RINGS_LIVE', 'EMBER_RINGS_SEED', 'EMBER_RINGS_RPC_URL', 'SOLANA_RPC_URL']) process.env[k] = saved[k]; delete process.env.SOLANA_RPC_URLS; delete process.env.EMBER_RINGS_NETWORK; }
});

test('the simulator refuses to run on a production server', async () => {
  const saved = { sim: process.env.EMBER_RINGS_SIM, env: process.env.NODE_ENV }; R.resetRingsClient(); process.env.EMBER_RINGS_SIM = '1'; process.env.NODE_ENV = 'production';
  try { await assert.rejects(() => R.openVault(key('other').publicKey.toBase58()), e => e.code === 'RINGS_SIM_IN_PRODUCTION'); } finally { delete process.env.EMBER_RINGS_SIM; if (saved.env === undefined) delete process.env.NODE_ENV; else process.env.NODE_ENV = saved.env; R.resetRingsClient(); }
});

test.after(() => { server.close(); fs.rmSync(tmp, { recursive: true, force: true }); void sprTx; });
