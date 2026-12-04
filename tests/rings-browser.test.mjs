// The holder's side of Solana Privacy Rings (src/lib/rings.ts, the file the browser runs) driven in Node against the real @heliuslabs/spr SDK,
// with a local mock for the Solana RPC, the indexer and the prover, and a fake wallet that signs like a Wallet Standard wallet does.
// It proves the join, read and withdraw flows build what they claim, sign with the wallet only, and refuse what must be refused before
// anything is sent. It cannot prove the chain accepts them: that is `npm run rings:spike`.
// Run: node --experimental-strip-types --test tests/rings-browser.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { Keypair, PublicKey, Transaction } from '@solana/web3.js';
import nacl from 'tweetnacl';
import bs58 from 'bs58';

const REGISTRY = 'regy3WAeRXMYuMYxr5iK3Bf9Arr3PcxGxyzAddbiqDQ';
const sdkFile = f => pathToFileURL(path.resolve('node_modules/@heliuslabs/spr/dist', f)).href;
const { PROVING_KEY_SHA256S } = await import(sdkFile('interface/proving-keys.js')); const { resolvedPublicInputHash, asField } = await import(sdkFile('client/prover/assembly.js')); const { inputTreeSlots } = await import(sdkFile('interface/tree-slot.js'));
const kit = await import('@solana/kit'); const spr = await import('@heliuslabs/spr');
const hexOf = n => `0x${BigInt(n).toString(16)}`; const be32 = n => { const b = new Uint8Array(32); let v = BigInt(n); for (let i = 31; i >= 0; i--) { b[i] = Number(v & 255n); v >>= 8n; } return b; };
const calls = []; const records = new Map(); const sent = []; const statuses = new Map(); let blockHeight = 1900; let proverUp = true;
const blockhash = new PublicKey(createHash('sha256').update('blockhash').digest()).toBase58();
const account = d => (d ? { data: [d, 'base64'], executable: false, lamports: 1_586_880, owner: REGISTRY, rentEpoch: 0, space: 100 } : null);
/** The signature a cluster would know a transaction by: the first one in it (legacy and version 1 alike). */
function firstSignature(bytes) { if (bytes[0] === 0x81) { const tx = kit.getTransactionDecoder().decode(new Uint8Array(bytes)); return kit.getSignatureFromTransaction(tx); } return bs58.encode(Transaction.from(bytes).signature); }
/** What the site's gateway asks for (solana/sealed-http.mjs): a signed session message from a wallet that is in the Ring, then its token on every request. */
const gw = { sessions: [], refused: [], leaked: [], limit: '' }; const pdaOf = wallet => PublicKey.findProgramAddressSync([Buffer.from('zolana/registry/v0'), new PublicKey(wallet).toBuffer()], new PublicKey(REGISTRY))[0].toBase58();
const server = http.createServer((req, res) => { let body = ''; req.on('data', c => { body += c; }); req.on('end', () => {
  let j = null; try { j = JSON.parse(body); } catch {}
  const say = (status, obj) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(obj)); };
  if (req.url === '/gw/session') { const m = /^Ember · private balance session\nwallet: ([1-9A-HJ-NP-Za-km-z]{32,44})\nissued: (\d{9,11})$/.exec(String(j?.message || ''));
    const ok = m && m[1] === j.wallet && Math.abs(Date.now() / 1000 - Number(m[2])) < 600 && nacl.sign.detached.verify(Buffer.from(j.message, 'utf8'), Buffer.from(String(j.signature || ''), 'base64'), new PublicKey(j.wallet).toBytes());
    if (!ok) return say(401, { error: 'the signature does not match the wallet', code: 'RING_SESSION' }); if (!records.has(pdaOf(j.wallet))) return say(403, { error: 'This wallet has not joined the Ring yet.', code: 'RING_NOT_REGISTERED' });
    gw.sessions.push(j.wallet); return say(200, { wallet: j.wallet, token: `tok.${j.wallet}.${gw.sessions.length}`, expiresAt: Math.floor(Date.now() / 1000) + 1800 }); }
  if (req.url.startsWith('/gw')) { const t = String(req.headers['x-ring-session'] || ''); if (!gw.sessions.some((w, i) => t === `tok.${w}.${i + 1}`)) { gw.refused.push(req.url); return say(401, { error: 'Open your private balance again: the session with this site has ended.', code: 'RING_SESSION' }); } }
  else if (req.headers['x-ring-session']) gw.leaked.push(req.url);
  if (gw.limit && req.url.startsWith('/gw')) return say(429, { error: gw.limit });
  if (/\/prove\//.test(req.url)) { calls.push({ path: req.url });
    if (!proverUp || !j) { res.writeHead(503, { 'content-type': 'application/json' }); res.end(JSON.stringify({ error: 'down' })); return; }
    const m = /\/prove\/([a-z0-9_]+?)(?:\.key)?(\/indexed)?$/.exec(req.url.split('?')[0]); const trees = (j.trees || []).map(t => ({ tree: t.tree, id: t.id, utxoRoot: hexOf(11), nullifierRoot: hexOf(12), utxoRootIndex: 3, nullifierRootIndex: 4 }));
    const hash = resolvedPublicInputHash((j.publicInputs || []).map(x => asField(BigInt(x))), inputTreeSlots((j.trees || []).map(t => ({ id: t.id, utxoRoot: be32(11), nullifierRoot: be32(12) }))));
    res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify({ ar: ['0x0', '0x0'], bs: [['0x0', '0x0'], ['0x0', '0x0']], krs: ['0x0', '0x0'], provingKeySha256: PROVING_KEY_SHA256S[`${m[1]}.key`], resolution: { publicInputHash: hexOf(hash), trees } })); return; }
  if (!j) { res.writeHead(404, { 'content-type': 'application/json' }); res.end('{}'); return; }
  const one = b => { calls.push({ path: req.url, method: b.method }); let result;
    switch (b.method) {
      case 'getLatestBlockhash': result = { context: { slot: 1000 }, value: { blockhash, lastValidBlockHeight: 2000 } }; break;
      case 'getBlockHeight': result = blockHeight; break;
      case 'getSlot': result = 1000; break;
      case 'getMinimumBalanceForRentExemption': result = 1_586_880; break;
      case 'getAccountInfo': result = { context: { slot: 1000 }, value: account(records.get(b.params[0])) }; break;
      case 'getMultipleAccounts': result = { context: { slot: 1000 }, value: b.params[0].map(a => account(records.get(a))) }; break;
      case 'sendTransaction': { const bytes = Buffer.from(b.params[0], 'base64'); const signature = firstSignature(bytes); sent.push({ bytes, signature, options: b.params[1] }); if (!statuses.has(signature)) statuses.set(signature, { slot: 1234, confirmations: 1, err: null, confirmationStatus: 'confirmed' }); result = signature; break; }
      case 'getSignatureStatuses': result = { context: { slot: 1000 }, value: b.params[0].map(s => statuses.get(s) ?? null) }; break;
      default: result = { context: { slot: 1000, blockTime: 1_700_000_000 }, data: [], paginationToken: null }; /* an indexer page with nothing in it */
    }
    return { jsonrpc: '2.0', id: b.id, result }; };
  res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify(Array.isArray(j) ? j.map(one) : one(j))); }); });
await new Promise(r => server.listen(0, '127.0.0.1', r)); const url = `http://127.0.0.1:${server.address().port}`;
test.after(() => server.close());

const R = await import('../src/lib/rings.ts');
const endpoints = { rpcUrl: `${url}/rpc`, gatewayUrl: `${url}/gw`, tee: false };
/** A wallet-adapter wallet as lib/rings.ts sees it. `versions` is what its Wallet Standard feature lists; `signMessage` can be made to misbehave. */
function walletOf(name, { versions = ['legacy', 0, 1], standard = true, signMessage, signFails = '' } = {}) {
  const kp = Keypair.fromSeed(createHash('sha256').update(name).digest()); const address = kp.publicKey.toBase58(); const log = { messages: [], legacy: 0, v1: 0 };
  const signV1 = async ({ account, transaction, chain }) => { assert.equal(account.address, address); assert.equal(chain, 'solana:mainnet'); log.v1++; if (signFails) throw new Error(signFails); const tx = kit.getTransactionDecoder().decode(new Uint8Array(transaction)); const signature = nacl.sign.detached(new Uint8Array(tx.messageBytes), kp.secretKey); return [{ signedTransaction: new Uint8Array(kit.getTransactionEncoder().encode({ ...tx, signatures: { ...tx.signatures, [address]: signature } })) }]; };
  return { kp, address, log, publicKey: kp.publicKey,
    signMessage: signMessage || (async m => { log.messages.push(Buffer.from(m)); return nacl.sign.detached(m, kp.secretKey); }),
    signTransaction: async tx => { log.legacy++; tx.partialSign(kp); return tx; },
    wallet: { adapter: standard ? { standard: true, wallet: { accounts: [{ address }], features: { 'solana:signTransaction': { supportedTransactionVersions: versions, signTransaction: signV1 } } } } : { name: 'legacy adapter' } } };
}
const recordOf = (owner, address, merge = 1) => { const [pda, bump] = PublicKey.findProgramAddressSync([Buffer.from('zolana/registry/v0'), new PublicKey(owner).toBuffer()], new PublicKey(REGISTRY)); const rec = Buffer.alloc(100); rec[0] = 1; new PublicKey(owner).toBuffer().copy(rec, 1); rec[33] = bump; Buffer.from(address.nullifierPublicKey).copy(rec, 34); Buffer.from(address.viewingPublicKey.toBytes()).copy(rec, 66); rec[99] = merge; return { pda: pda.toBase58(), data: rec.toString('base64') }; };
let noteSeq = 0; const fe = n => { const b = new Uint8Array(32); b[1] = 7; b[30] = (n >> 8) & 255; b[31] = n & 255; return b; };
const giveNotes = (s, amounts) => { s.wallet._replace({ utxos: amounts.map(amount => { const n = ++noteSeq; return { utxo: new spr.Utxo({ owner: s.address.signingPublicKey, asset: spr.SOL_MINT, amount, blinding: fe(n), data: new spr.Data() }), outputContext: { hash: fe(5000 + n), tree: s.client.tree, leafIndex: BigInt(n) }, nullifier: fe(9000 + n), spent: false }; }), transactions: [], nullifiers: new Set() }); return s; };
const balanceOf = s => { const b = s.wallet.balance(spr.SOL_MINT); s.lamports = BigInt(b.amount); s.noteAmounts = b.utxos.map(u => BigInt(u.amount)); s.notes = s.noteAmounts.length; s.syncedAt = 1; return s; };

test('pure helpers: which wallets sign version 1, what a registry record is, what one withdrawal can take', () => {
  assert.equal(R.walletSignsV1(walletOf('a')), true); assert.equal(R.walletSignsV1(walletOf('b', { versions: ['legacy', 0] })), false, 'a wallet that lists only legacy and 0 is a no');
  assert.equal(R.walletSignsV1(walletOf('c', { versions: ['legacy', 0, '1'] })), true); assert.equal(R.walletSignsV1(walletOf('d', { standard: false })), false, 'a legacy adapter is a no'); assert.equal(R.walletSignsV1({ publicKey: null }), false);
  assert.equal(R.walletSignsV1({ publicKey: null, wallet: { adapter: { standard: true, wallet: { accounts: [], features: { 'solana:signTransaction': { signTransaction() {} } } } } } }), false, 'no version list is a no');
  const rec = Buffer.alloc(100); rec[0] = 1; rec.fill(7, 1, 33); rec[33] = 254; rec.fill(8, 34, 66); rec.fill(9, 66, 99); rec[99] = 1; const d = R.decodeRingRecord(new Uint8Array(rec));
  assert.equal(d.bump, 254); assert.equal(d.mergeEncryption, 1); assert.ok(d.owner.every(b => b === 7) && d.nullifierPublicKey.every(b => b === 8) && d.viewingPublicKey.every(b => b === 9)); assert.equal(d.viewingPublicKey.length, 33);
  assert.equal(R.decodeRingRecord(new Uint8Array(99)), null); assert.equal(R.decodeRingRecord(null), null); const v2 = new Uint8Array(rec); v2[0] = 2; assert.equal(R.decodeRingRecord(v2), null);
  assert.deepEqual(R.largestNotes([5n, 1n, 9n]), { lamports: 15n, notes: 3, left: 0 }); const many = Array.from({ length: 45 }, (_, i) => BigInt(i + 1)); const once = R.largestNotes(many);
  assert.equal(once.notes, R.MAX_NOTES_PER_WITHDRAWAL); assert.equal(once.left, 5); assert.equal(once.lamports, many.slice(5).reduce((a, b) => a + b, 0n), 'the forty largest'); assert.deepEqual(R.largestNotes([0n, 0n]), { lamports: 0n, notes: 0, left: 0 });
  assert.equal(R.MAX_NOTES_PER_WITHDRAWAL, 40); assert.equal(R.ringErrorCode({ code: 'WALLET_BUILD_WITHDRAWAL', cause: { code: 'WALLET_INSUFFICIENT_BALANCE' } }), 'WALLET_INSUFFICIENT_BALANCE'); assert.equal(R.ringErrorCode(new Error('x')), '');
  // the enclave's policy file is fetched through the site's own gateway, everything else is left alone
  const seen = []; const f = R.ringFetch({ rpcUrl: 'https://site/api/solana/rpc', gatewayUrl: 'https://site/api/solana/rings/gw', fetch: async u => { seen.push(String(u)); return new Response('{}'); } });
  void f('https://d3gbdb0egjwcw9.cloudfront.net/tee-policy/mainnet.json'); void f('https://site/api/solana/rings/gw/attestation'); void f('https://site/api/solana/rings/gw/tee-policy/devnet.json');
  assert.deepEqual(seen, ['https://site/api/solana/rings/gw/tee-policy/mainnet.json', 'https://site/api/solana/rings/gw/attestation', 'https://site/api/solana/rings/gw/tee-policy/devnet.json']);
});

test('opening a private balance signs exactly one message, the SDK\'s own, and derives the keys the SDK derives from the wallet\'s seed', async () => {
  const w = walletOf('alice'); calls.length = 0; const s = await R.ringUnlock(w, endpoints);
  assert.equal(w.log.messages.length, 1); const { ed25519DerivationMessage } = await import('@heliuslabs/spr/keypair'); assert.deepEqual(new Uint8Array(w.log.messages[0]), new Uint8Array(ed25519DerivationMessage(w.kp.publicKey.toBytes())));
  const seedWay = spr.ShieldedKeypair.fromKeypair(spr.SigningKey.fromEd25519Bytes(new Uint8Array(w.kp.secretKey.slice(0, 32)))).shieldedAddress();
  assert.deepEqual(new Uint8Array(s.address.toBytes()), new Uint8Array(seedWay.toBytes()), 'a browser wallet and a keypair file reach the same Ring keys');
  assert.equal(s.owner, w.address); assert.equal(s.address.solanaAddress(), w.address); assert.equal(sent.length, 0, 'nothing was sent'); assert.equal(calls.filter(c => c.method === 'sendTransaction').length, 0);
  assert.equal(await R.ringUnlock(w, endpoints), s, 'one session per wallet while the tab lives'); assert.equal(w.log.messages.length, 1); assert.equal(R.ringSessionOf(w.address), s);
  R.ringLock(w.address); assert.equal(R.ringSessionOf(w.address), null); await R.ringUnlock(w, endpoints); assert.equal(w.log.messages.length, 2, 'locked means the wallet is asked again');
});

test('a wallet that cannot hold a Ring key is refused before anything is registered', async () => {
  await assert.rejects(() => R.ringUnlock({ publicKey: null }, endpoints), e => e.code === 'RING_NO_WALLET');
  const mute = walletOf('mute'); mute.signMessage = undefined; await assert.rejects(() => R.ringUnlock(mute, endpoints), e => e.code === 'RING_NO_SIGN_MESSAGE');
  const wrap = walletOf('wrap'); wrap.signMessage = async m => nacl.sign.detached(Buffer.concat([Buffer.from('prefix'), Buffer.from(m)]), wrap.kp.secretKey); await assert.rejects(() => R.ringUnlock(wrap, endpoints), e => e.code === 'RING_BAD_SIGNATURE', 'a wallet that signs something else');
  // a wallet whose signatures are valid but different every time (some multi-party signers): its key could never be derived again
  const other = Keypair.fromSeed(createHash('sha256').update('second-device').digest()); let n = 0; const flaky = walletOf('flaky');
  const real = flaky.signMessage; flaky.signMessage = async m => (n++ === 0 ? real(m) : nacl.sign.detached(m, other.secretKey)); const s0 = await R.ringUnlock(flaky, endpoints).catch(e => e);
  assert.ok(s0.owner, 'the first signature is a good one'); const before = sent.length; await assert.rejects(() => R.ringJoin(s0, flaky), e => e.code === 'RING_BAD_SIGNATURE' || e.code === 'RING_UNSTABLE_SIGNATURE'); assert.equal(sent.length, before, 'nothing was sent');
  const drift = walletOf('drift'); let k = 0; const twin = Keypair.fromSeed(createHash('sha256').update('drift').digest()); void twin;
  // valid signatures by the SAME key over the same message that still differ are not possible with RFC 8032 signing, so the unstable case is simulated at the key level:
  const sA = await R.ringUnlock(drift, endpoints); const stolen = await R.ringUnlock(walletOf('someone-else'), endpoints); const forged = { ...sA, address: stolen.address }; k++;
  await assert.rejects(() => R.ringJoin(forged, drift), e => e.code === 'RING_UNSTABLE_SIGNATURE', 'keys that do not come back the same are refused'); assert.equal(sent.length, before);
});

test('joining the Ring is one legacy transaction the wallet pays for: the record with its two public keys, and merging switched on', async () => {
  const w = walletOf('bob'); const s = await R.ringUnlock(w, endpoints); assert.deepEqual(await R.ringRecord(s), { registered: false, mine: false, mergeEncryption: 0, record: recordOf(w.address, s.address).pda });
  assert.deepEqual(await R.ringJoinCost(endpoints), { rentLamports: 1_586_880, feeLamports: 5000 });
  const steps = []; const before = sent.length; const out = await R.ringJoin(s, w, x => steps.push(x));
  assert.deepEqual(steps, ['check', 'key', 'sign', 'send', 'confirm']); assert.equal(w.log.messages.length, 2, 'the key message is signed a second time before anything is sent'); assert.equal(w.log.legacy, 1); assert.equal(w.log.v1, 0, 'any wallet can join: no version 1 transaction is involved');
  assert.equal(sent.length, before + 1); const tx = Transaction.from(sent.at(-1).bytes); assert.equal(out.signature, bs58.encode(tx.signature)); assert.equal(out.slot, 1234);
  assert.equal(tx.feePayer.toBase58(), w.address); assert.equal(tx.recentBlockhash, blockhash); assert.ok(tx.verifySignatures(), 'fully signed by the wallet alone'); assert.deepEqual(tx.signatures.map(x => x.publicKey.toBase58()), [w.address]);
  assert.equal(tx.instructions.length, 2); for (const ix of tx.instructions) { assert.equal(ix.programId.toBase58(), REGISTRY); assert.ok(ix.keys.some(k => k.pubkey.toBase58() === w.address && k.isSigner), 'the owner signs each instruction'); assert.ok(ix.keys.some(k => k.pubkey.toBase58() === recordOf(w.address, s.address).pda && k.isWritable), 'the record account'); }
  const reg = tx.instructions[0].data; assert.ok(reg.includes(Buffer.from(s.address.nullifierPublicKey)) && reg.includes(Buffer.from(s.address.viewingPublicKey.toBytes())), 'the two PUBLIC Ring keys are what is written'); assert.equal(reg.length < 100, true);
  const { getNullifierSecret } = { getNullifierSecret: null }; void getNullifierSecret; assert.ok(!sent.at(-1).bytes.includes(Buffer.from(w.kp.secretKey.slice(0, 32))), 'no secret is in the transaction');
  // the chain now has the record: the same wallet reads as a member with its own keys, and cannot join twice
  const rec = recordOf(w.address, s.address); records.set(rec.pda, rec.data); assert.deepEqual(await R.ringRecord(s), { registered: true, mine: true, mergeEncryption: 1, record: rec.pda });
  const again = sent.length; await assert.rejects(() => R.ringJoin(s, w), e => e.code === 'RING_ALREADY_REGISTERED'); assert.equal(sent.length, again);
  // a record made elsewhere with other keys: readable as a member, but not ours, and never overwritten
  const carol = walletOf('carol'); const sc = await R.ringUnlock(carol, endpoints); const foreign = recordOf(carol.address, s.address); records.set(foreign.pda, foreign.data);
  assert.deepEqual(await R.ringRecord(sc), { registered: true, mine: false, mergeEncryption: 1, record: foreign.pda }); await assert.rejects(() => R.ringJoin(sc, carol), e => e.code === 'RING_KEYS_MISMATCH'); assert.equal(sent.length, again);
  await assert.rejects(() => R.ringJoin(s, carol), e => e.code === 'RING_WALLET_CHANGED', 'a session is for one wallet');
});

test('reading the private balance asks the indexer through the gateway and keeps what it decrypts in the tab', async () => {
  const w = walletOf('bob'); const s = await R.ringUnlock(w, endpoints); calls.length = 0; const asked = w.log.messages.length; const opened = gw.sessions.length; await R.ringSync(s, w);
  assert.ok(calls.some(c => c.method === 'getShieldedTransactionsByTags' || c.method === 'getEncryptedUtxosByTags'), 'the sync read the indexer'); assert.equal(s.lamports, 0n); assert.equal(s.notes, 0); assert.ok(s.syncedAt > 0);
  assert.ok(calls.every(c => c.method !== 'sendTransaction'));
  // the gateway spends the site's credits, so the wallet first shows the site it is the visitor's: ONE more signed message, readable, never a transaction
  assert.equal(w.log.messages.length, asked + 1); assert.match(Buffer.from(w.log.messages.at(-1)).toString('utf8'), new RegExp(`^Ember · private balance session\\nwallet: ${w.address}\\nissued: \\d{10}$`)); assert.equal(gw.sessions.length, opened + 1); assert.equal(gw.sessions.at(-1), w.address);
  await R.ringSync(s, w); await R.ringSync(s); assert.equal(w.log.messages.length, asked + 1, 'the token is kept for half an hour: no second prompt'); assert.equal(gw.sessions.length, opened + 1);
  assert.deepEqual(gw.refused, [], 'every gateway request carried the token'); assert.deepEqual(gw.leaked, [], 'and no request to the Solana RPC did');
});

test('the gateway session: a wallet outside the Ring gets none, a decline is a decline, and an ended session is renewed once', async () => {
  const frank = walletOf('frank'); const s = await R.ringUnlock(frank, endpoints); const before = gw.sessions.length;
  await assert.rejects(() => R.ringSync(s, frank), e => e.code === 'RING_NOT_REGISTERED' && /has not joined the Ring/.test(e.message)); assert.equal(gw.sessions.length, before);
  const rec = recordOf(frank.address, s.address); records.set(rec.pda, rec.data); const real = frank.signMessage; frank.signMessage = async () => { throw new Error('User rejected the request.'); };
  await assert.rejects(() => R.ringSync(s, frank), /User rejected/); frank.signMessage = real; await R.ringSync(s, frank); assert.equal(gw.sessions.at(-1), frank.address);
  // the server forgets the token (a restart, half an hour): the next request is refused once, the wallet signs again, and the read goes through
  gw.sessions.forEach((w, i) => { if (w === frank.address) gw.sessions[i] = 'gone'; }); const asked = frank.log.messages.length; const refused = gw.refused.length; await R.ringSync(s, frank); assert.equal(frank.log.messages.length, asked + 1); assert.equal(gw.refused.length, refused + 1); assert.equal(gw.sessions.at(-1), frank.address);
  // locking forgets the token with the keys
  R.ringLock(frank.address); const s2 = await R.ringUnlock(frank, endpoints); const n = frank.log.messages.length; await R.ringSync(s2, frank); assert.equal(frank.log.messages.length, n + 1); gw.refused.length = 0;
  // an allowance used up is said in the site's own words, not as a bare SDK code
  gw.limit = 'This wallet has read its private balance too often today on this site. Try again tomorrow.'; try { await assert.rejects(() => R.ringSync(s2, frank), e => e.code === 'RING_GATEWAY_LIMIT' && e.message === gw.limit); } finally { gw.limit = ''; }
  await R.ringSync(s2, frank);
});

test('a withdrawal is the Ring\'s version 1 transaction, signed once by the wallet as fee payer and owner, to the same wallet', async () => {
  const w = walletOf('bob'); const s = await R.ringUnlock(w, endpoints); balanceOf(giveNotes(s, [400_000_000n, 250_000_000n, 90_000_000n])); assert.equal(s.lamports, 740_000_000n);
  const steps = []; const before = sent.length; calls.length = 0; const out = await R.ringWithdraw(s, w, 500_000_000n, x => steps.push(x));
  assert.deepEqual(steps, ['prove', 'sign', 'send', 'confirm']); assert.equal(w.log.v1, 1, 'one wallet prompt'); assert.equal(sent.length, before + 1); assert.equal(out.lamports, 500_000_000n); assert.equal(out.slot, 1234);
  const wire = sent.at(-1).bytes; assert.equal(wire[0], 0x80 | 1, 'version 1'); assert.ok(wire.length <= 4096); const tx = kit.getTransactionDecoder().decode(new Uint8Array(wire)); const msg = kit.getCompiledTransactionMessageDecoder().decode(tx.messageBytes);
  assert.deepEqual(Object.keys(tx.signatures), [w.address], 'the wallet is the only signer: no relayer, no server key'); assert.equal(msg.staticAccounts[0], w.address, 'and it pays the fee');
  assert.ok(nacl.sign.detached.verify(new Uint8Array(tx.messageBytes), new Uint8Array(tx.signatures[w.address]), w.kp.publicKey.toBytes())); assert.equal(out.signature, kit.getSignatureFromTransaction(tx));
  const amount = Buffer.alloc(8); amount.writeBigUInt64LE(500_000_000n); assert.ok(wire.includes(amount), 'the amount of a withdrawal is public');
  assert.match(calls.filter(c => /\/prove\//.test(c.path || '')).at(-1).path, /^\/gw\/prove\/transfer_confidential_\d+_2\/indexed$/, 'the proof went through the gateway path'); assert.deepEqual(gw.refused, []); assert.deepEqual(gw.leaked, []);
  assert.equal(sent.at(-1).options.encoding, 'base64');
});

test('what a withdrawal refuses before a proof is paid for, and what it says when the Ring does not answer', async () => {
  const w = walletOf('bob'); const s = await R.ringUnlock(w, endpoints); balanceOf(giveNotes(s, Array.from({ length: 45 }, () => 10_000_000n))); const before = sent.length; calls.length = 0;
  await assert.rejects(() => R.ringWithdraw(s, w, 0n), e => e.code === 'RING_AMOUNT'); await assert.rejects(() => R.ringWithdraw(s, w, 450_000_000n), e => e.code === 'RING_AMOUNT' && e.details.max === '400000000' && e.details.left === 5, 'forty envelopes at a time');
  const old = walletOf('bob', { versions: ['legacy', 0] }); await assert.rejects(() => R.ringWithdraw(s, old, 10_000_000n), e => e.code === 'RING_NO_V1'); const plain = walletOf('bob', { standard: false }); await assert.rejects(() => R.ringWithdraw(s, plain, 10_000_000n), e => e.code === 'RING_NO_V1');
  await assert.rejects(() => R.ringWithdraw(s, walletOf('mallory'), 10_000_000n), e => e.code === 'RING_WALLET_CHANGED');
  balanceOf(giveNotes(s, [])); await assert.rejects(() => R.ringWithdraw(s, w, 1n), e => e.code === 'RING_EMPTY');
  assert.equal(calls.filter(c => /\/prove\//.test(c.path || '')).length, 0, 'no proof was requested for any of these'); assert.equal(sent.length, before);
  balanceOf(giveNotes(s, [50_000_000n])); proverUp = false; try { await assert.rejects(() => R.ringWithdraw(s, w, 20_000_000n), e => e.code === 'RING_UPSTREAM' && /safe where they are/.test(e.message)); } finally { proverUp = true; }
  assert.equal(sent.length, before); assert.equal(BigInt(s.wallet.balance(spr.SOL_MINT).amount), 50_000_000n, 'a failed build gives the note back');
  // a transaction that fails on chain, and one that never lands
  const fail = await R.ringUnlock(walletOf('dave'), endpoints); balanceOf(giveNotes(fail, [30_000_000n])); const dave = walletOf('dave'); { const rec = recordOf(dave.address, fail.address); records.set(rec.pda, rec.data); } const origSend = statuses.set.bind(statuses);
  statuses.set = (sig, v) => origSend(sig, { ...v, err: { InstructionError: [1, 'Custom'] } }); try { await assert.rejects(() => R.ringWithdraw(fail, dave, 10_000_000n), e => e.code === 'RING_FAILED'); } finally { statuses.set = origSend; }
});

test('a wallet that lists version 1 but cannot sign it (a hardware wallet behind it) gets a plain answer, and a decline stays a decline', async () => {
  const ledger = walletOf('erin', { signFails: 'Ledger device: Invalid data received (0x6a80)' }); const s = await R.ringUnlock(ledger, endpoints); balanceOf(giveNotes(s, [40_000_000n])); const before = sent.length; { const rec = recordOf(ledger.address, s.address); records.set(rec.pda, rec.data); }
  assert.equal(R.walletSignsV1(ledger), true, 'the feature list alone cannot tell');
  await assert.rejects(() => R.ringWithdraw(s, ledger, 10_000_000n), e => e.code === 'RING_SIGN' && /hardware wallet may not sign version 1/.test(e.message) && /no deadline/.test(e.message) && /0x6a80/.test(e.details.wallet));
  assert.equal(sent.length, before, 'nothing was sent');
  const shy = walletOf('erin', { signFails: 'User rejected the request.' }); const s2 = await R.ringUnlock(shy, endpoints); balanceOf(giveNotes(s2, [40_000_000n]));
  await assert.rejects(() => R.ringWithdraw(s2, shy, 10_000_000n), e => e.code === undefined && /User rejected/.test(e.message)); assert.equal(sent.length, before);
});

test('the file the browser runs is self-contained: no local import, no secret kept, no storage', async () => {
  const fsm = await import('node:fs'); const src = fsm.readFileSync(new URL('../src/lib/rings.ts', import.meta.url), 'utf8');
  assert.ok(!/from '\.\.?\//.test(src) && !/import\('\.\.?\//.test(src), 'no local import (this test loads the file as it is)');
  for (const bad of ['localStorage', 'sessionStorage', 'indexedDB', 'document.cookie']) assert.ok(!src.includes(bad), `no ${bad}: the keys live in memory only`);
  assert.ok(src.includes('signature.fill(0)'), 'the derivation signature is wiped once the keys are derived');
  assert.ok(src.includes("'One withdrawal can open 40 envelopes.") && R.MAX_NOTES_PER_WITHDRAWAL === 40, 'the message and the limit agree');
  const ui = fsm.readFileSync(new URL('../src/components/Sealed.tsx', import.meta.url), 'utf8'); assert.ok(ui.includes(`import(${"'../lib/rings'"})`) && !/^import .* from '\.\.\/lib\/rings'/m.test(ui.replace(/^import type .*$/gm, '')), 'the SDK is fetched only when someone opens their private balance');
});
