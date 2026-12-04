// 🕶 Private balances for agents (solana/agent-private.mjs) against the real @heliuslabs/spr SDK, with a local mock standing in for the
// Solana RPC, the Ring's indexer and the prover (tests/helpers/ring-mock.mjs). No network and no money. What is proven here:
//   · every transaction PayBox is handed is LEGACY, at most 1,232 bytes, and signed by the wallet alone;
//   · the Ring instruction inside it is the SDK's own, byte for byte, behind the compute budget the version 1 header carried;
//   · the size arithmetic (`legacySize`) equals what the SDK really builds, for every kind and every note count that is offered;
//   · the wallet's privacy keys come from the seed, its spending key stays the wallet's;
//   · a session needs a transaction the wallet signed, with the memo of a claim only the caller holds;
//   · what is refused, and that a refusal costs no proof.
// What it cannot prove: that mainnet ACCEPTS a legacy envelope around a Ring instruction. That is `npm run private:spike` (real money, small).
// Run: node --test tests/agent-private.test.mjs
import test, { beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { spawn } from 'node:child_process';
import { Keypair, PublicKey, Transaction } from '@solana/web3.js';
import { MintLayout, TOKEN_PROGRAM_ID, getAssociatedTokenAddressSync } from '@solana/spl-token';
import bs58 from 'bs58';
import nacl from 'tweetnacl';
import { startRingMock, registryRecord, parsedTransaction, REGISTRY } from './helpers/ring-mock.mjs';

const M = await startRingMock(); const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ember-private-'));
const key = name => Keypair.fromSeed(createHash('sha256').update(name).digest()); const platform = key('platform');
Object.assign(process.env, { EMBER_AGENT_PRIVATE: '1', EMBER_RINGS_SEED: 'c'.repeat(64), EMBER_RINGS_RPC_URL: M.url, SOLANA_RPC_URL: M.url, SOLANA_PLATFORM_KEYPAIR: bs58.encode(platform.secretKey), SOLANA_LAUNCHES_FILE: path.join(tmp, 'solana-launches.json'), SOLANA_SEND_BLACKLIST: '' });
for (const k of ['EMBER_RINGS_SIM', 'EMBER_RINGS_LIVE', 'EMERGENCY_FEES_ENABLED', 'SOLANA_RPC_URLS', 'HELIUS_API_KEY', 'EMBER_RINGS_INDEXER_URL', 'EMBER_RINGS_PROVER_URL', 'EMBER_AGENT_PRIVATE_FEE_LAMPORTS', 'EMBER_AGENT_PRIVATE_FEE_WALLET', 'EMBER_AGENT_PRIVATE_MERGE', 'SOLANA_PRIORITY_FEE_MICROLAMPORTS', 'EMBER_AGENT_PRIVATE_PRIORITY_MICROLAMPORTS']) delete process.env[k];

const P = await import('../solana/agent-private.mjs'); const H = await import('../solana/agent-private-http.mjs'); const R = await import('../solana/rings.mjs'); const AT = await import('../solana/agent-tokens.mjs');
const spr = await import('@heliuslabs/spr'); const sprTx = await import('@heliuslabs/spr/transaction'); const sprKeypair = await import('@heliuslabs/spr/keypair'); const sprAddresses = await import('@heliuslabs/spr/addresses'); const kit = await import('@solana/kit');
await spr.initializePoseidon();
const WSOL = 'So11111111111111111111111111111111111111112', USDC = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v', FEE_TOKEN = key('fee-token-mint').publicKey.toBase58();
const CB = 'ComputeBudget111111111111111111111111111111', MEMO = 'MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr', SYSTEM = '11111111111111111111111111111111', ATA = 'ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL';
// no Jupiter here: prices, names and the swap quote are canned; a token with a transfer fee exists to be refused
const tokens = { ...AT, pricesFor: async () => new Map([[WSOL, 150], [USDC, 1]]), namesFor: async mints => new Map(mints.filter(m => m === USDC).map(m => [m, { mint: USDC, symbol: 'USDC', name: 'USD Coin', decimals: 6 }])),
  resolveToken: async (q, ctx) => (q === FEE_TOKEN ? { mint: FEE_TOKEN, symbol: 'TAXED', name: 'Taxed', decimals: 6, program: 'token2022' } : AT.resolveToken(q, ctx)),
  onChainMint: async mint => (mint === FEE_TOKEN ? { mint, program: 'token2022', decimals: 6, transferFee: { bps: 100, maxFee: '0' }, hook: '', permanentDelegate: '', nonTransferable: false, frozenByDefault: false } : AT.onChainMint(mint)),
  quoteAny: async ({ from, to, amount, slippageBps }) => ({ venue: 'jupiter', quote: { amountIn: amount, amountOut: '74.5', minimumAmountOut: '72.26', priceImpactPct: 0.02, route: ['Meteora'], slippageBps, platformFeeBps: 0 }, warnings: [], from: { symbol: from }, to: { symbol: to } }) };
P._deps.tokens = async () => tokens; AT._deps.jupSearch = async () => [];

// ---- the cast: the user's wallet (PayBox holds its key; here it only ever appears as an address), a second member, an outsider
const user = key('paybox-user').publicKey.toBase58(), bobKey = key('bob'), bob = bobKey.publicKey.toBase58(), nobody = key('nobody').publicKey.toBase58(), carol = key('carol').publicKey.toBase58();
const bobAddress = spr.ShieldedKeypair.fromKeypair(spr.SigningKey.fromEd25519Bytes(new Uint8Array(createHash('sha256').update('bob').digest()))).shieldedAddress();
const putRecord = (owner, nf, view, merge = 1) => { const r = registryRecord(owner, nf, view, merge); M.accounts.set(r.pda, r.data); return r; };
const joinOnChain = async wallet => { const k = await P.agentKeys(wallet); return putRecord(wallet, Buffer.from(k.nullifierPublicKey, 'hex'), Buffer.from(k.viewingPublicKey, 'hex')); };
putRecord(bob, bobAddress.nullifierPublicKey, bobAddress.viewingPublicKey.toBytes(), 0); /* bob joined with another app's keys: he can be paid, which is all a recipient needs */
// USDC as the chain holds it: the mint, its entry in the Ring's asset registry (asset id 2), the user's token account
{ const mint = Buffer.alloc(MintLayout.span); MintLayout.encode({ mintAuthorityOption: 0, mintAuthority: PublicKey.default, supply: 10n ** 15n, decimals: 6, isInitialized: true, freezeAuthorityOption: 0, freezeAuthority: PublicKey.default }, mint); M.accounts.set(USDC, { data: mint.toString('base64'), owner: TOKEN_PROGRAM_ID.toBase58(), lamports: 1_461_600 });
  const reg = Buffer.alloc(48); reg[0] = 5; new PublicKey(USDC).toBuffer().copy(reg, 8); reg.writeBigUInt64LE(2n, 40); const at = await sprAddresses.getSplAssetRegistryAddress(kit.address(USDC)); M.accounts.set(String(typeof at === 'string' ? at : at[0]), { data: reg.toString('base64'), owner: R.RING_PROGRAM_ID });
  M.tokenBalances.set(getAssociatedTokenAddressSync(new PublicKey(USDC), new PublicKey(user), true).toBase58(), { amount: 250_000_000n, decimals: 6 }); }
const usdcRegistry = () => new sprTx.AssetRegistry([[2n, kit.address(USDC)]]);

// ---- helpers
let seq = 0; const fe = n => { const b = new Uint8Array(32); b[1] = 7; b[29] = (n >> 16) & 255; b[30] = (n >> 8) & 255; b[31] = n & 255; return b; };
/** Unspent notes in a wallet, each with its own field-sized blinding, leaf and nullifier, the way a synced wallet holds them. A fresh Wallet object, so no earlier build holds anything. */
async function fund(wallet, amounts, { asset = spr.SOL_MINT, registry } = {}) {
  const aw = await P._walletForTests(wallet); aw.state = new spr.Wallet({ identity: aw.address, ...(registry ? { registry } : {}) }); aw.syncedAtMs = 0;
  aw.state._replace({ utxos: amounts.map(amount => { const n = ++seq; return { utxo: new spr.Utxo({ owner: aw.address.signingPublicKey, asset: kit.address(String(asset)), amount, blinding: fe(n), data: new spr.Data() }), outputContext: { hash: fe(100_000 + n), tree: aw.client.tree, leafIndex: BigInt(n) }, nullifier: fe(200_000 + n), spent: false }; }), transactions: [], nullifiers: new Set() });
  return aw;
}
const sigOf = text => bs58.encode(createHash('sha512').update(text).digest());
/** Put a confirmed transaction with a claim's memo on the mock chain and trade it for a session. */
async function sessionFor(wallet, { ago = 5 } = {}) { const claim = P.newClaim(); const signature = sigOf(`${wallet}${claim}`); M.transactions.set(signature, parsedTransaction({ signers: [wallet], memos: [P.claimMemo(wallet, claim)], blockTime: P._deps.now() - ago })); return (await P.openSession({ sender: wallet, claim, signature })).session; }
const proofs = () => M.calls.filter(c => /^\/prove\//.test(c.path)).length;
const lastProof = () => M.calls.filter(c => /^\/prove\//.test(c.path)).at(-1)?.path || '';
const le64 = v => { const b = Buffer.alloc(8); b.writeBigUInt64LE(BigInt(v)); return b; };
const instructionsOf = tx => kit.decompileTransactionMessage(kit.getCompiledTransactionMessageDecoder().decode(tx.messageBytes)).instructions.map(i => ({ program: String(i.programAddress), data: Buffer.from(i.data || []).toString('hex'), accounts: (i.accounts || []).map(a => `${a.address}:${kit.isSignerRole(a.role) ? 's' : '-'}${kit.isWritableRole(a.role) ? 'w' : '-'}`) }));
const legacyInstructions = b64 => P.inspectLegacy(b64).instructions.map(i => ({ program: i.program, data: i.data.toString('hex'), accounts: i.accounts.map(a => `${a.address}:${a.signer ? 's' : '-'}${a.writable ? 'w' : '-'}`) }));
/** Everything PayBox requires of a proposal (developer.paybox.sh/requirements.md): canonical base64, legacy, at most 1,232 bytes, one empty signature slot, the fee payer the only signer. */
function assertProposal(b64, wallet, what) {
  assert.match(b64, /^[A-Za-z0-9+/]+={0,2}$/, `${what}: base64`); const bytes = Buffer.from(b64, 'base64'); assert.equal(bytes.toString('base64'), b64, `${what}: canonical base64`);
  assert.ok(bytes.length <= 1232, `${what}: ${bytes.length} bytes`); assert.equal(bytes[0], 1, `${what}: one signature slot`); assert.ok(bytes.subarray(1, 65).every(x => x === 0), `${what}: the slot is empty`);
  assert.equal(bytes[65] & 0x80, 0, `${what}: a legacy message has no version byte`); assert.equal(bytes[65], 1, `${what}: one required signature`);
  const i = P.inspectLegacy(b64); assert.equal(i.feePayer, wallet, `${what}: the wallet pays`); assert.deepEqual(i.signers, [wallet], `${what}: the wallet is the only signer`); return i;
}
const user1 = kit.address(user);
// each test stands alone: the user has joined (the two tests about joining take the record away first), no job is left over, and the day's allowance is whole
beforeEach(async () => { P.forgetPrivateCaches(); await joinOnChain(user); });
const leave = wallet => { M.accounts.delete(R.registryAddress(wallet).toBase58()); P.forgetPrivateCaches(); };

test('off by default: without the switch, the seed or a Helius key nothing is built and the status says why', async () => {
  const saved = { ...process.env };
  try {
    delete process.env.EMBER_AGENT_PRIVATE; assert.equal(P.PRIVATE.enabled, false); assert.match(P.PRIVATE.why(), /EMBER_AGENT_PRIVATE/);
    const st = await P.statusView({ address: user }); assert.equal(st.enabled, false); assert.equal(st.wallet.joined, 'unknown'); assert.equal(st.wallet.record, R.registryAddress(user).toBase58());
    for (const call of [() => P.prepareJoin({ sender: user }), () => P.prepareDeposit({ sender: user, amount: '1' }), () => P.prepareSend({ sender: user, session: 'x', to: bob, amount: '1' }), () => P.balanceView({ session: 'x' }), () => P.collect({ session: 'x', job: 'y' }), () => P.openSession({ sender: user, claim: 'c'.repeat(24), signature: sigOf('s') })]) await assert.rejects(call, e => e.code === 'PRIVATE_OFF' && e.status === 503);
    process.env.EMBER_AGENT_PRIVATE = '1'; delete process.env.EMBER_RINGS_SEED; assert.equal(P.PRIVATE.enabled, false); assert.match(P.PRIVATE.why(), /EMBER_RINGS_SEED/);
    process.env.EMBER_RINGS_SEED = 'c'.repeat(64); delete process.env.EMBER_RINGS_RPC_URL; process.env.SOLANA_RPC_URL = 'https://example.invalid'; assert.equal(P.PRIVATE.enabled, false); assert.match(P.PRIVATE.why(), /Helius/);
    process.env.EMBER_RINGS_RPC_URL = M.url; process.env.EMBER_RINGS_SIM = '1'; assert.equal(P.PRIVATE.enabled, false); assert.match(P.PRIVATE.why(), /test Ring/);
  } finally { for (const k of ['EMBER_AGENT_PRIVATE', 'EMBER_RINGS_SEED', 'EMBER_RINGS_RPC_URL', 'SOLANA_RPC_URL']) process.env[k] = saved[k]; delete process.env.EMBER_RINGS_SIM; }
  assert.equal(P.PRIVATE.enabled, true); assert.equal(P.PRIVATE.mode, 'on'); assert.equal(R.RINGS.live, false, 'it does not need the sealed modules\' own switch');
  // three positions: anything that is not 1 (or true, yes, on) or `exit` is off
  const was = process.env.EMBER_AGENT_PRIVATE; try { for (const [v, mode] of [['1', 'on'], ['true', 'on'], ['exit', 'exit'], ['EXIT', 'exit'], ['0', 'off'], ['', 'off'], ['withdraw', 'off'], ['2', 'off']]) { process.env.EMBER_AGENT_PRIVATE = v; assert.equal(P.PRIVATE.mode, mode, `"${v}"`); } } finally { process.env.EMBER_AGENT_PRIVATE = was; }
});

test('the wallet keeps the spending key; its two privacy keys come from the seed and from nothing the wallet signs', async () => {
  const a = await P.agentKeys(user); const again = await P.agentKeys(user); assert.equal(a, again, 'cached');
  assert.equal(a.address.solanaAddress(), user, 'the shielded owner IS the wallet: the Ring checks its signature on every spend');
  assert.equal(a.nullifierPublicKey.length, 64); assert.equal(a.viewingPublicKey.length, 66); assert.ok(a.viewingPublicKey.startsWith('04'));
  const b = await P.agentKeys(bob); assert.notEqual(a.nullifierPublicKey, b.nullifierPublicKey); assert.notEqual(a.viewingPublicKey, b.viewingPublicKey);
  // not the keys a wallet derives from its own signature (the browser's way), and not a coin vault's
  const u = key('paybox-user'); const seed = nacl.sign.detached(sprKeypair.ed25519DerivationMessage(u.publicKey.toBytes()), u.secretKey); const client = await R.ringClient();
  const own = spr.LocalKeys.fromDerivationSeed({ solanaPublicKey: user1, derivationSeed: seed }, client.proofService).address(); assert.notEqual(Buffer.from(own.nullifierPublicKey).toString('hex'), a.nullifierPublicKey);
  assert.notEqual(R.ringIdentity(user).address, user);
  // the operator can hand a wallet its keys: they rebuild the same public halves
  const out = P.exportAgentSecrets(user); const nf = spr.NullifierKey.fromSecret(new Uint8Array(Buffer.from(out.nullifierSecretHex, 'hex'))); const vk = spr.ViewingKey.fromBytes(new Uint8Array(Buffer.from(out.viewingSecretHex, 'hex')));
  assert.equal(Buffer.from(nf.publicKey()).toString('hex'), a.nullifierPublicKey); assert.equal(Buffer.from(vk.publicKey().toBytes()).toString('hex'), a.viewingPublicKey);
  // another seed, other keys: a changed seed cannot open what the old one registered
  const saved = process.env.EMBER_RINGS_SEED; process.env.EMBER_RINGS_SEED = 'd'.repeat(64); P.forgetPrivateCaches(); try { assert.notEqual((await P.agentKeys(user)).nullifierPublicKey, a.nullifierPublicKey); } finally { process.env.EMBER_RINGS_SEED = saved; P.forgetPrivateCaches(); }
  assert.equal(typeof (await P._walletForTests(user)).state._reservedUtxoKeys, 'function', 'the one SDK internal this file reads (which notes a recent build holds) is still there');
});

test('what fits a PayBox proposal: the arithmetic, and the note limits it gives', () => {
  assert.equal(P.LEGACY_LIMIT, 1232);
  assert.deepEqual([1, 2, 3, 4, 5, 6].map(k => P.legacySize('transfer', k)), [939, 1005, 1071, 1137, 1203, 1269]);
  assert.deepEqual([1, 5, 6].map(k => P.legacySize('withdrawSol', k)), [951, 1215, 1281]); assert.equal(P.legacySize('withdrawSol', 4, { other: true }), 1181);
  assert.deepEqual([1, 2, 3].map(k => P.legacySize('withdrawSpl', k)), [1125, 1191, 1257]); assert.deepEqual([2, 8, 9].map(k => P.legacySize('merge', k)), [838, 1228, 1293]);
  assert.equal(P.legacySize('transfer', 4, { fee: true }), 1186); assert.equal(P.legacySize('merge', 8, { fee: true, other: true, exact: true }), 1228, 'a merge carries no fee, has no recipient and no change');
  // a transfer that leaves no change is 31 bytes longer (the SDK pads the empty output slot), so five whole notes are two bytes too many; a withdrawal is the same either way
  assert.deepEqual([1, 4, 5].map(k => P.legacySize('transfer', k, { exact: true })), [970, 1168, 1234]); assert.equal(P.legacySize('withdrawSol', 5, { exact: true }), 1215); assert.equal(P.legacySize('withdrawSpl', 2, { exact: true, other: true }), 1223);
  assert.deepEqual({ send: P.maxNotes('transfer'), sendWhole: P.maxNotes('transfer', { exact: true }), withdrawSol: P.maxNotes('withdrawSol'), withdrawSolOther: P.maxNotes('withdrawSol', { other: true }), withdrawToken: P.maxNotes('withdrawSpl'), withdrawTokenOther: P.maxNotes('withdrawSpl', { other: true }), merge: P.maxNotes('merge') }, { send: 5, sendWhole: 4, withdrawSol: 5, withdrawSolOther: 4, withdrawToken: 2, withdrawTokenOther: 2, merge: 8 });
  assert.deepEqual({ send: P.maxNotes('transfer', { fee: true }), sendWhole: P.maxNotes('transfer', { fee: true, exact: true }), withdrawSol: P.maxNotes('withdrawSol', { fee: true }), withdrawToken: P.maxNotes('withdrawSpl', { fee: true }), withdrawTokenOther: P.maxNotes('withdrawSpl', { fee: true, other: true }) }, { send: 4, sendWhole: 4, withdrawSol: 4, withdrawToken: 1, withdrawTokenOther: 1 }, 'Ember\'s fee transfer costs one note of room');
  // largest first, as the SDK spends
  assert.deepEqual(P.planSpend([5n, 1n, 9n, 3n], 12n, 5), { covered: true, need: 2, exact: false, total: 18n, maxNow: 18n, notes: 4, fits: true });
  assert.deepEqual(P.planSpend([5n, 1n, 9n, 3n], 15n, 2), { covered: true, need: 3, exact: false, total: 18n, maxNow: 14n, notes: 4, fits: false }); assert.equal(P.planSpend([5n, 1n], 7n, 5).covered, false); assert.equal(P.planSpend([], 0n, 5).maxNow, 0n);
  assert.deepEqual(Object.keys(P._sizes), ['transfer', 'withdrawSol', 'withdrawSpl', 'merge']);
  // five notes with change fit, the same five spent whole do not; `max` is what four hold
  const five = [9n, 8n, 7n, 6n, 5n, 1n]; assert.deepEqual(P.planSpend(five, 34n, 5, 4), { covered: true, need: 5, exact: false, total: 36n, maxNow: 30n, notes: 6, fits: true }); assert.deepEqual(P.planSpend(five, 35n, 5, 4), { covered: true, need: 5, exact: true, total: 36n, maxNow: 30n, notes: 6, fits: false }); assert.equal(P.planSpend(five, 30n, 5, 4).fits, true); assert.equal(P.planSpend(five, 36n, 5, 4).fits, false);
});

test('the legacy envelope carries the SDK\'s instructions byte for byte, and its size is the arithmetic\'s, for every kind and note count on offer', async () => {
  const client = await R.ringClient(); const { address, keys } = await P.agentKeys(user); await joinOnChain(user);
  const wallet = (amounts, asset, registry) => { const w = new spr.Wallet({ identity: address, ...(registry ? { registry } : {}) }); w._replace({ utxos: amounts.map(amount => { const n = ++seq; return { utxo: new spr.Utxo({ owner: address.signingPublicKey, asset: kit.address(String(asset || spr.SOL_MINT)), amount, blinding: fe(n), data: new spr.Data() }), outputContext: { hash: fe(100_000 + n), tree: client.tree, leafIndex: BigInt(n) }, nullifier: fe(200_000 + n), spent: false }; }), transactions: [], nullifiers: new Set() }); return w; };
  const notes = k => Array.from({ length: k }, (_, i) => 1_000_000n + BigInt(i)); const all = k => notes(k).reduce((s, a) => s + a, 0n); let checked = 0; try {
  const check = async (what, tx, expected) => {
    assert.equal(kit.getCompiledTransactionMessageDecoder().decode(tx.messageBytes).version, 1, `${what}: the SDK builds version 1`); const env = await P.toLegacy(tx, { sender: user });
    const i = assertProposal(env.transactionBase64, user, what); const sdk = instructionsOf(tx); const mine = legacyInstructions(env.transactionBase64);
    assert.deepEqual(i.programs.slice(0, 2), [CB, CB]); assert.equal(mine[0].data, `02${Buffer.from(new Uint32Array([env.computeUnits]).buffer).toString('hex')}`, 'the compute unit limit of the version 1 header'); assert.equal(mine[1].data, `03${le64(100_000).toString('hex')}`);
    assert.deepEqual(mine.slice(2), sdk, `${what}: the same instructions, the same accounts and roles, the same bytes`);
    if (expected !== undefined) assert.equal(env.bytes, expected, `${what}: ${env.bytes} bytes, the arithmetic says ${expected}`); checked++; return env;
  };
  // `change`: one unit less than the notes hold, so a change output comes back; `whole`: the notes exactly, so none does
  for (const [asset, registry, name] of [[undefined, undefined, 'SOL'], [USDC, usdcRegistry(), 'USDC']]) { const of = asset ? { asset: kit.address(asset) } : {};
    for (let k = 1; k <= 5; k++) await check(`a private ${name} transfer of ${k} note(s) with change`, await spr.buildTransferTransaction({ client, wallet: wallet(notes(k), asset, registry), keys, feePayer: user1, recipient: kit.address(bob), ...of, amount: all(k) - 1n }), P.legacySize('transfer', k));
    for (let k = 1; k <= 4; k++) await check(`a private ${name} transfer of ${k} whole note(s)`, await spr.buildTransferTransaction({ client, wallet: wallet(notes(k), asset, registry), keys, feePayer: user1, recipient: kit.address(bob), ...of, amount: all(k) }), P.legacySize('transfer', k, { exact: true })); }
  for (const [what, amount] of [['with change', k => all(k) - 1n], ['whole', all]]) {
    for (let k = 1; k <= 5; k++) await check(`a withdrawal of ${k} note(s) to the wallet, ${what}`, await spr.buildWithdrawalTransaction({ client, wallet: wallet(notes(k)), keys, feePayer: user1, recipient: user1, amount: amount(k) }), P.legacySize('withdrawSol', k, { exact: what === 'whole' }));
    for (let k = 1; k <= 4; k++) await check(`a withdrawal of ${k} note(s) to another wallet, ${what}`, await spr.buildWithdrawalTransaction({ client, wallet: wallet(notes(k)), keys, feePayer: user1, recipient: kit.address(bob), amount: amount(k) }), P.legacySize('withdrawSol', k, { other: true }));
    for (let k = 1; k <= 2; k++) { await check(`a USDC withdrawal of ${k} note(s) to the wallet, ${what}`, await spr.buildWithdrawalTransaction({ client, wallet: wallet(notes(k), USDC, usdcRegistry()), keys, feePayer: user1, recipient: user1, asset: kit.address(USDC), amount: amount(k) }), P.legacySize('withdrawSpl', k)); await check(`a USDC withdrawal of ${k} note(s) to another wallet, ${what}`, await spr.buildWithdrawalTransaction({ client, wallet: wallet(notes(k), USDC, usdcRegistry()), keys, feePayer: user1, recipient: kit.address(bob), asset: kit.address(USDC), amount: amount(k) }), P.legacySize('withdrawSpl', k, { other: true })); } }
  for (let k = 2; k <= 8; k++) { await check(`a merge of ${k} notes the wallet pays for`, await spr.buildMergeTransaction({ client, wallet: wallet(notes(k)), keys, feePayer: user1 }), P.legacySize('merge', k)); await check(`a merge of ${k} USDC notes`, await spr.buildMergeTransaction({ client, wallet: wallet(notes(k), USDC, usdcRegistry()), keys, feePayer: user1, asset: kit.address(USDC) }), P.legacySize('merge', k)); }
  await check('a SOL deposit', await spr.buildDepositTransaction({ client, feePayer: user1, recipient: address, amount: 5_000_000n })); await check('a USDC deposit', await spr.buildDepositTransaction({ client, feePayer: user1, recipient: address, asset: kit.address(USDC), amount: 5_000_000n }));
  assert.equal(checked, 18 + 26 + 14 + 2);
  // one note more than the limit does not fit, and the envelope says so instead of handing PayBox something it would reject
  await assert.rejects(async () => P.toLegacy(await spr.buildTransferTransaction({ client, wallet: wallet(notes(6)), keys, feePayer: user1, recipient: kit.address(bob), amount: all(6) - 1n }), { sender: user }), e => e.code === 'TOO_LARGE' && e.bytes === P.legacySize('transfer', 6));
  await assert.rejects(async () => P.toLegacy(await spr.buildTransferTransaction({ client, wallet: wallet(notes(5)), keys, feePayer: user1, recipient: kit.address(bob), amount: all(5) }), { sender: user }), e => e.code === 'TOO_LARGE' && e.bytes === 1234 && e.bytes === P.legacySize('transfer', 5, { exact: true }), 'five whole notes: two bytes over');
  await assert.rejects(async () => P.toLegacy(await spr.buildWithdrawalTransaction({ client, wallet: wallet(notes(3), USDC, usdcRegistry()), keys, feePayer: user1, recipient: user1, asset: kit.address(USDC), amount: all(3) }), { sender: user }), e => e.code === 'TOO_LARGE' && e.bytes === P.legacySize('withdrawSpl', 3));
  await assert.rejects(async () => P.toLegacy(await spr.buildMergeTransaction({ client, wallet: wallet(notes(9)), keys, feePayer: user1 }), { sender: user }), e => e.code === 'TOO_LARGE' && e.bytes === P.legacySize('merge', 9));
  // a transaction somebody else pays for has two signers: never a proposal
  const sponsored = await spr.buildTransferTransaction({ client, wallet: wallet(notes(1)), keys, feePayer: kit.address(platform.publicKey.toBase58()), recipient: kit.address(bob), amount: 999_999n });
  await assert.rejects(() => P.toLegacy(sponsored, { sender: user }), e => e.code === 'INTERNAL'); await assert.rejects(() => P.toLegacy(sponsored, { sender: platform.publicKey.toBase58() }), e => e.code === 'NOT_SINGLE_SIGNER' && e.signers.length === 2);
  // with no priority fee the price instruction is left out, and the transaction is twelve bytes shorter
  process.env.EMBER_AGENT_PRIVATE_PRIORITY_MICROLAMPORTS = '0'; try { const env = await P.toLegacy(await spr.buildTransferTransaction({ client, wallet: wallet(notes(1)), keys, feePayer: user1, recipient: kit.address(bob), amount: 999_999n }), { sender: user }); assert.equal(env.bytes, P.legacySize('transfer', 1) - 12); assert.equal(env.networkFeeLamports, 5000); assert.deepEqual(P.inspectLegacy(env.transactionBase64).programs, [CB, R.RING_PROGRAM_ID]); } finally { delete process.env.EMBER_AGENT_PRIVATE_PRIORITY_MICROLAMPORTS; }
  } finally { M.accounts.delete(R.registryAddress(user).toBase58()); P.forgetPrivateCaches(); }
});

test('joining is one transaction the wallet signs: its Ring record, merging on, and the memo that opens the first session', async () => {
  leave(user); const st = await P.statusView({ address: user }); assert.equal(st.enabled, true); assert.equal(st.wallet.joined, 'none'); assert.equal(st.wallet.canBePaidPrivately, false); assert.deepEqual(st.limits.notesPerTransaction, { send: 5, sendWithoutChange: 4, withdrawSol: 5, withdrawToken: 2, consolidate: 8 }); assert.equal(st.visibility.send, 'Public: the sender, the recipient, and how many notes were spent. Private: the amount and the token.'); assert.match(st.visibility.operator, /Ember can read the balance and builds every transaction on it\. Nothing leaves the balance without a transaction the wallet signs\./); assert.ok(!('budget' in st), 'how busy the server is stays the operator\'s to know');
  await assert.rejects(() => P.prepareUnlock({ sender: user }), e => e.code === 'NOT_JOINED'); await assert.rejects(() => P.prepareDeposit({ sender: user, amount: '0.1' }), e => e.code === 'NOT_JOINED');
  const j = await P.prepareJoin({ sender: user }); const i = assertProposal(j.transactionBase64, user, 'join'); assert.equal(j.kind, 'join'); assert.equal(j.bytes, 462); assert.equal(j.permanent, true); assert.equal(j.rentLamports, 1_586_880); assert.equal(j.record, R.registryAddress(user).toBase58());
  assert.deepEqual(i.programs, [CB, CB, REGISTRY, REGISTRY, MEMO], 'register, set merge encryption, memo'); const k = await P.agentKeys(user);
  assert.ok(i.instructions[2].data.includes(Buffer.from(k.nullifierPublicKey, 'hex')) && i.instructions[2].data.includes(Buffer.from(k.viewingPublicKey, 'hex')), 'the record holds the keys derived here');
  assert.ok(i.instructions[2].accounts.some(a => a.address === j.record && a.writable)); assert.equal(i.instructions[4].data.toString('utf8'), P.claimMemo(user, j.claim)); assert.ok(!j.transactionBase64.includes(j.claim) && !i.instructions[4].data.toString('utf8').includes(j.claim), 'the claim itself is never on chain');
  assert.deepEqual(j.next, { tool: 'ember_private_session', args: { sender: user, claim: j.claim, signature: '<the transaction signature from PayBox>' }, afterSeconds: 5 }); assert.deepEqual(j.warnings, [...P.JOIN_WARNINGS]); assert.equal(j.warnings.length, 3); assert.match(j.warnings[0], /permanent and its rent does not come back/); assert.match(j.warnings[1], /read and spent through this Ember server, not through another Rings app\. While the server is offline the balance waits; if Ember lost its key seed the balance could not be spent at all/); assert.match(j.warnings[2], /Ember can merge this wallet's notes into one note of the same wallet without a signature\. It cannot pay anyone from them\./);
  // a wallet without SOL is told before it is asked to sign
  M.balances.set(nobody, 1_000_000); await assert.rejects(() => P.prepareJoin({ sender: nobody }), e => e.code === 'NO_SOL' && /0\.00158688 SOL of rent/.test(e.message));
  await assert.rejects(() => P.prepareJoin({ sender: 'nope' }), e => e.code === 'INPUT');
  // a record made by another app is not ours to replace: the wallet can be paid, its balance opens elsewhere
  await assert.rejects(() => P.prepareJoin({ sender: bob }), e => e.code === 'OTHER_KEYS'); assert.equal((await P.statusView({ address: bob })).wallet.joined, 'other'); assert.equal((await P.statusView({ address: bob })).wallet.canBePaidPrivately, true);
  await joinOnChain(user); await assert.rejects(() => P.prepareJoin({ sender: user }), e => e.code === 'ALREADY_JOINED'); assert.equal((await P.statusView({ address: user })).wallet.joined, 'ember');
});

test('a session: only for a transaction the wallet signed, carrying the memo of a claim the caller holds, and recently', async () => {
  const now = P._deps.now(); const claim = P.newClaim(); const memo = P.claimMemo(user, claim); assert.match(claim, /^[A-Za-z0-9_-]{24}$/); assert.match(memo, /^ember:private:session:[A-Za-z0-9_-]{43}$/); assert.notEqual(P.claimMemo(bob, claim), memo, 'bound to the wallet');
  const tx = over => parsedTransaction({ signers: [user], memos: [memo], blockTime: now - 30, ...over });
  assert.deepEqual(P.verifyClaimTx(tx(), { wallet: user, claim, now }), { ok: true, at: now - 30 });
  assert.equal(P.verifyClaimTx(null, { wallet: user, claim, now }).pending, true); assert.match(P.verifyClaimTx(tx({ err: { InstructionError: [0, 'Custom'] } }), { wallet: user, claim, now }).error, /failed on chain/);
  assert.match(P.verifyClaimTx(tx({ signers: [bob], extraKeys: [user] }), { wallet: user, claim, now }).error, /did not sign/, 'being named in the transaction is not signing it');
  // the memo counts only in a join, a deposit or an unlock: smuggled into a transfer or a swap the wallet signed for another reason, it opens nothing
  assert.deepEqual(P.verifyClaimTx(tx({ also: [CB, CB, REGISTRY, REGISTRY] }), { wallet: user, claim, now }), { ok: true, at: now - 30 }, 'a join'); assert.equal(P.verifyClaimTx(tx({ also: [CB, CB, R.RING_PROGRAM_ID] }), { wallet: user, claim, now }).ok, true, 'a deposit');
  for (const other of [SYSTEM, ATA, 'JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4', 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA']) assert.match(P.verifyClaimTx(tx({ also: [other] }), { wallet: user, claim, now }).error, /does more than a join, a deposit or an unlock, so it opens nothing/, other);
  assert.match(P.verifyClaimTx(tx(), { wallet: user, claim: P.newClaim(), now }).error, /does not carry this claim/); assert.match(P.verifyClaimTx(tx({ memos: [`${memo}x`] }), { wallet: user, claim, now }).error, /does not carry this claim/);
  assert.match(P.verifyClaimTx(tx({ blockTime: now - 16 * 60 }), { wallet: user, claim, now }).error, /older than 15 minutes/); assert.match(P.verifyClaimTx(tx({ blockTime: now + 600 }), { wallet: user, claim, now }).error, /older than/); assert.equal(P.verifyClaimTx(tx({ blockTime: null }), { wallet: user, claim, now }).pending, true);
  // the token: bound to its wallet, ends, cannot be forged, and is not the browser gateway's
  const t = P.sessionToken(user, now); assert.equal(t.expiresAt, now + 12 * 3600); assert.equal(P.sessionWallet(t.session, now), user); assert.equal(P.sessionWallet(t.session, t.expiresAt), ''); assert.equal(P.sessionWallet(t.session.replace(user, bob), now), '');
  assert.equal(P.sessionWallet(`${t.session}x`, now), ''); assert.equal(P.sessionWallet('', now), ''); const SH = await import('../solana/sealed-http.mjs'); assert.equal(P.sessionWallet(SH.gatewayToken(user, now).token, now), ''); assert.equal(SH.gatewayWallet(t.session, now), '');
  assert.equal(P.requireSession(t.session, user), user); assert.throws(() => P.requireSession(t.session, bob), e => e.code === 'SESSION' && e.status === 401); assert.throws(() => P.requireSession('nope'), e => e.code === 'SESSION' && /ember_private_unlock/.test(e.message));
  // the unlock transaction: a memo and nothing else
  const u = await P.prepareUnlock({ sender: user }); const i = assertProposal(u.transactionBase64, user, 'unlock'); assert.deepEqual(i.programs, [MEMO]); assert.equal(i.instructions[0].data.toString('utf8'), P.claimMemo(user, u.claim)); assert.equal(u.memo, P.claimMemo(user, u.claim)); assert.ok(u.bytes < 250);
  // trading it in
  const sig = sigOf('unlock'); await assert.rejects(() => P.openSession({ sender: user, claim: u.claim, signature: sig }), e => e.code === 'NOT_CONFIRMED' && e.status === 409);
  M.transactions.set(sig, parsedTransaction({ signers: [user], memos: [u.memo], blockTime: P._deps.now() - 3 })); const s = await P.openSession({ sender: user, claim: u.claim, signature: sig }); assert.equal(s.wallet, user); assert.equal(P.sessionWallet(s.session), user);
  await assert.rejects(() => P.openSession({ sender: user, claim: P.newClaim(), signature: sig }), e => e.code === 'CLAIM' && e.status === 401, 'the signature is public; without the claim it opens nothing');
  await assert.rejects(() => P.openSession({ sender: bob, claim: u.claim, signature: sig }), e => e.code === 'CLAIM'); await assert.rejects(() => P.openSession({ sender: user, claim: 'short', signature: sig }), e => e.code === 'INPUT'); await assert.rejects(() => P.openSession({ sender: user, claim: u.claim, signature: 'x' }), e => e.code === 'INPUT');
  // a wallet that signed a memo but never joined has no session to open
  const c2 = P.newClaim(); const sig2 = sigOf('carol'); M.transactions.set(sig2, parsedTransaction({ signers: [carol], memos: [P.claimMemo(carol, c2)], blockTime: P._deps.now() })); await assert.rejects(() => P.openSession({ sender: carol, claim: c2, signature: sig2 }), e => e.code === 'NOT_JOINED');
});

test('a deposit is public, needs no session, carries the session memo, and never strands the wallet without SOL for fees', async () => {
  const d = await P.prepareDeposit({ sender: user, token: 'SOL', amount: '0.25' }); const i = assertProposal(d.transactionBase64, user, 'deposit'); assert.equal(d.bytes, 500); assert.deepEqual(i.programs, [CB, CB, R.RING_PROGRAM_ID, MEMO]);
  assert.ok(i.instructions[2].data.includes(le64(250_000_000)), 'the amount is public'); assert.equal(i.instructions[3].data.toString('utf8'), P.claimMemo(user, d.claim)); assert.equal(d.amount, '0.25'); assert.equal(d.token.symbol, 'SOL'); assert.equal(d.createsVault, false);
  for (const a of [R.RING_TREE, R.RING_SOL_INTERFACE]) assert.ok(i.instructions[2].accounts.some(x => x.address === a), `${a} is in the deposit`);
  assert.equal(d.next.tool, 'ember_private_session'); assert.equal(d.next.args.claim, d.claim); assert.match(d.visible, /Public: the sender, the amount and the token/);
  // the wrapped-SOL mint means SOL here too
  assert.equal((await P.prepareDeposit({ sender: user, token: WSOL, amount: '0.25' })).token.symbol, 'SOL');
  await assert.rejects(() => P.prepareDeposit({ sender: user, amount: '0.0001' }), e => e.code === 'INPUT' && /at least 0\.001 SOL/.test(e.message));
  M.balances.set(user, 300_000_000); await assert.rejects(() => P.prepareDeposit({ sender: user, amount: '0.299' }), e => e.code === 'NO_SOL' && /Keep at least 0\.005 SOL public/.test(e.message)); assert.ok(await P.prepareDeposit({ sender: user, amount: '0.295' })); M.balances.delete(user);
  await assert.rejects(() => P.prepareDeposit({ sender: user, amount: '-1' }), /plain decimal/); await assert.rejects(() => P.prepareDeposit({ sender: bob, amount: '1' }), e => e.code === 'OTHER_KEYS'); await assert.rejects(() => P.prepareDeposit({ sender: carol, amount: '1' }), e => e.code === 'NOT_JOINED');
  // a token: from the wallet's token account, the amount in the token's own decimals
  const u = await P.prepareDeposit({ sender: user, token: 'USDC', amount: '12.5' }); const ui = assertProposal(u.transactionBase64, user, 'USDC deposit'); assert.deepEqual(ui.programs, [CB, CB, R.RING_PROGRAM_ID, MEMO]); assert.ok(ui.instructions[2].data.includes(le64(12_500_000))); assert.equal(u.token.mint, USDC); assert.equal(u.token.decimals, 6);
  assert.ok(ui.instructions[2].accounts.some(a => a.address === getAssociatedTokenAddressSync(new PublicKey(USDC), new PublicKey(user), true).toBase58() && a.writable), 'out of the wallet\'s own token account');
  await assert.rejects(() => P.prepareDeposit({ sender: user, token: 'USDC', amount: '251' }), e => e.code === 'INSUFFICIENT' && /holds 250 USDC/.test(e.message));
  await assert.rejects(() => P.prepareDeposit({ sender: user, token: FEE_TOKEN, amount: '1' }), e => e.code === 'TOKEN' && /charges a transfer fee/.test(e.message));
  process.env.EMERGENCY_FEES_ENABLED = '1'; try { await assert.rejects(() => P.prepareDeposit({ sender: user, amount: '0.25' }), e => e.code === 'EMERGENCY' && e.status === 503); } finally { delete process.env.EMERGENCY_FEES_ENABLED; }
});

test('a private send: prepared as a job, collected as one legacy transaction; the chain sees who, never how much', async () => {
  const session = await sessionFor(user); await fund(user, [1_000_000_000n, 500_000_000n, 250_000_000n]); const before = proofs();
  const amount = 1_234_567_891n; const a = await P.prepareSend({ sender: user, session, to: bob, token: 'SOL', amount: '1.234567891' });
  assert.equal(a.kind, 'send'); assert.equal(a.to, bob); assert.equal(a.amount, '1.234567891'); assert.ok(!('transactionBase64' in a), 'preparing answers with a job, never with a transaction'); assert.deepEqual(a.next, { tool: 'ember_private_proposal', args: { sender: user, session, job: a.job }, afterSeconds: 2 });
  const p = await P.collect({ session, sender: user, job: a.job }); const i = assertProposal(p.transactionBase64, user, 'send'); assert.equal(p.status, 'ready'); assert.equal(p.kind, 'send'); assert.equal(p.notesSpent, 2); assert.equal(p.bytes, P.legacySize('transfer', 2)); assert.deepEqual(i.programs, [CB, CB, R.RING_PROGRAM_ID]);
  assert.equal(proofs() - before, 1, 'one proof'); assert.match(lastProof(), /^\/prove\/transfer_confidential_2_2\/indexed/); assert.equal(p.simulated, true); assert.ok(M.calls.some(c => c.method === 'simulateTransaction'), 'the chain was asked before the user is');
  const wire = Buffer.from(p.transactionBase64, 'base64'); assert.ok(wire.includes(bs58.decode(bob)), 'the recipient is in the clear'); assert.ok(!wire.includes(le64(amount)), 'the amount is not'); assert.ok(!wire.includes(le64(1_500_000_000n - amount)), 'nor the change'); assert.ok(i.instructions[2].accounts.filter(x => x.address === user).every(x => x.signer), 'the wallet signs as payer and as owner of what is spent');
  assert.equal(p.expiresAt, p.provedAt + 115, 'inside the two minutes the SDK holds the notes'); assert.deepEqual(p.fee, { lamports: 0, sol: '0', to: '' }); assert.match(p.visible, /how many notes were spent\. Private: the amount and the token/); assert.equal(p.computeUnits, 450_000); assert.equal(p.networkFeeLamports, 5000 + 45_000);
  assert.ok(p.warnings.some(w => /how many notes it spent/.test(w)) && !p.warnings.some(w => /spends its notes whole/.test(w)), 'a send with change says what shows, and no more');
  // A retry is never a second payment: the same request, while its transaction can still be signed, is the same job and the same transaction, collected or not.
  assert.equal(a.repeated, false); assert.equal((await P.collect({ session, job: a.job })).transactionBase64, p.transactionBase64, 'collecting twice hands the same transaction');
  const retry = await P.prepareSend({ sender: user, session, to: bob, token: 'SOL', amount: '1.234567891' }); assert.equal(retry.job, a.job); assert.equal(retry.repeated, true, 'and says so'); assert.equal((await P.collect({ session, job: retry.job })).transactionBase64, p.transactionBase64); assert.equal(proofs() - before, 1, 'still one proof');
  assert.equal((await P.prepareSend({ sender: user, session, to: bob, token: 'SOL', amount: '1.2345678910' })).job, a.job, 'the same amount written another way is the same request');
  // a different request is a different job, and takes other notes: the first holds its own until it lands or lapses
  const b = await P.prepareSend({ sender: user, session, to: bob, token: 'SOL', amount: '0.2' }); assert.notEqual(b.job, a.job); const pb = await P.collect({ session, job: b.job }); assert.equal(pb.notesSpent, 1, 'the two notes of the first transaction are held for it; this one spends the third');
  const c = await P.prepareSend({ sender: user, session, to: bob, token: 'SOL', amount: '0.3' }).catch(e => e); assert.equal(c.code, 'INSUFFICIENT', 'everything is held now'); assert.match(c.message, /held by a transaction prepared in the last two minutes/);
  // once it can no longer be signed, the same request is a new one
  { const real = P._deps.now; try { P._deps.now = () => real() + 100; await fund(user, [1_000_000_000n, 500_000_000n]); const later = await P.prepareSend({ sender: user, session, to: bob, token: 'SOL', amount: '1.234567891' }); assert.notEqual(later.job, a.job); assert.equal(later.repeated, false); } finally { P._deps.now = real; } }
  await fund(user, [1_000_000_000n, 500_000_000n, 250_000_000n]);
  // an outsider is refused in words before any proof; so are the sender itself, a program address, a blacklisted wallet, another wallet's session
  const n0 = proofs(); await assert.rejects(() => P.prepareSend({ sender: user, session, to: nobody, amount: '0.1' }), e => e.code === 'RECIPIENT_NOT_IN_RING' && /ember_private_withdraw/.test(e.message)); await assert.rejects(() => P.prepareSend({ sender: user, session, to: user, amount: '0.1' }), e => e.code === 'INPUT');
  await assert.rejects(() => P.prepareSend({ sender: user, session, to: SYSTEM, amount: '0.1' }), e => e.code === 'RECIPIENT' && /program address/.test(e.message));
  process.env.SOLANA_SEND_BLACKLIST = bob; try { await assert.rejects(() => P.prepareSend({ sender: user, session, to: bob, amount: '0.1' }), e => e.code === 'RECIPIENT' && /blacklist/.test(e.message)); } finally { process.env.SOLANA_SEND_BLACKLIST = ''; }
  await assert.rejects(() => P.prepareSend({ sender: bob, session, to: user, amount: '0.1' }), e => e.code === 'SESSION' && e.status === 401); await assert.rejects(() => P.prepareSend({ sender: user, session: '', to: bob, amount: '0.1' }), e => e.code === 'SESSION');
  await assert.rejects(() => P.collect({ session, job: 'nope' }), e => e.code === 'UNKNOWN_JOB' && e.status === 404); assert.equal(proofs(), n0, 'none of the refusals cost a proof');
  // more than the balance holds
  await fund(user, [1_000_000_000n]); await assert.rejects(() => P.prepareSend({ sender: user, session, to: bob, amount: '1.5' }), e => e.code === 'INSUFFICIENT' && /holds 1 SOL, less than 1\.5/.test(e.message)); assert.equal(proofs(), n0);
  // a token goes the same way, in its own decimals
  await fund(user, [40_000_000n, 2_000_000n], { asset: USDC, registry: usdcRegistry() }); const u = await P.prepareSend({ sender: user, session, to: bob, token: 'USDC', amount: '41.5' }); const pu = await P.collect({ session, job: u.job }); assertProposal(pu.transactionBase64, user, 'USDC send'); assert.equal(pu.token.mint, USDC); assert.equal(pu.amount, '41.5'); assert.equal(pu.bytes, P.legacySize('transfer', 2)); assert.ok(!Buffer.from(pu.transactionBase64, 'base64').includes(le64(41_500_000)));
});

test('collecting: not before the proof is there, not after it has gone stale, and only by the wallet that asked', async () => {
  const session = await sessionFor(user); await fund(user, [1_000_000_000n, 800_000_000n]); M.state.proverDelayMs = 700; const wait = P.PRIVATE.answerWaitMs; P.PRIVATE.answerWaitMs = 20;
  try {
    const a = await P.prepareSend({ sender: user, session, to: bob, amount: '0.5' }); assert.equal(a.status, 'preparing'); assert.ok(['syncing', 'proving', 'checking'].includes(a.step));
    await assert.rejects(() => P.collect({ session, job: a.job, waitMs: 20 }), e => e.code === 'NOT_READY' && e.status === 409 && /again in 3 seconds/.test(e.message));
    // one build at a time per wallet: a different request waits its turn in words
    await assert.rejects(() => P.prepareSend({ sender: user, session, to: bob, amount: '0.3' }), e => e.code === 'BUSY' && e.status === 409 && !('job' in e) && !e.message.includes(a.job) && /Wait a few seconds and ask again/.test(e.message), 'busy: wait, and never another job\'s id (a caller collects only what it asked for)');
    assert.equal((await P.prepareSend({ sender: user, session, to: bob, amount: '0.5' })).job, a.job); const p = await P.collect({ session, job: a.job, waitMs: 5000 }); assert.equal(p.status, 'ready');
    // another member cannot collect it
    await joinOnChain(carol); P.forgetPrivateCaches(); const theirs = await sessionFor(carol); await assert.rejects(() => P.collect({ session: theirs, job: a.job }), e => e.code === 'UNKNOWN_JOB');
  } finally { M.state.proverDelayMs = 0; P.PRIVATE.answerWaitMs = wait; }
  // a proof is offered for 115 seconds; with less than 40 left it is refused, and nothing was moved
  const s2 = await sessionFor(user); await fund(user, [1_000_000_000n]); const b = await P.prepareSend({ sender: user, session: s2, to: bob, amount: '0.45' }); const real = P._deps.now;
  try { P._deps.now = () => real() + 70; assert.equal((await P.collect({ session: s2, job: b.job })).status, 'ready'); P._deps.now = () => real() + 80; await assert.rejects(() => P.collect({ session: s2, job: b.job }), e => e.code === 'EXPIRED' && e.status === 410); } finally { P._deps.now = real; }
  // a build that is still running is never swept away, however old; a finished one is forgotten after ten minutes
  M.state.proverDelayMs = 600; const wait2 = P.PRIVATE.answerWaitMs; P.PRIVATE.answerWaitMs = 10; try { await fund(user, [1_000_000_000n]); const slow = await P.prepareSend({ sender: user, session: s2, to: bob, amount: '0.31' }); assert.equal(slow.status, 'preparing'); P._deps.now = () => real() + 3600; await assert.rejects(() => P.prepareWithdraw({ sender: user, session: P.sessionToken(user).session, amount: '0.1' }), e => e.code === 'BUSY'); assert.ok(P._jobs.has(slow.job), 'an hour "later" the running build is still known'); P._deps.now = real; assert.equal((await P.collect({ session: s2, job: slow.job, waitMs: 5000 })).status, 'ready'); } finally { P._deps.now = real; M.state.proverDelayMs = 0; P.PRIVATE.answerWaitMs = wait2; }
});

test('a withdrawal is public: the amount and the recipient are in the transaction, and it says so', async () => {
  const session = await sessionFor(user); await fund(user, [1_000_000_000n, 500_000_000n, 250_000_000n]);
  const w = await P.prepareWithdraw({ sender: user, session, token: 'SOL', amount: 'max' }); const p = await P.collect({ session, job: w.job }); const i = assertProposal(p.transactionBase64, user, 'withdraw'); assert.equal(p.kind, 'withdraw'); assert.equal(p.to, user); assert.equal(p.amount, '1.75'); assert.equal(p.notesSpent, 3); assert.equal(p.bytes, P.legacySize('withdrawSol', 3));
  assert.ok(Buffer.from(p.transactionBase64, 'base64').includes(le64(1_750_000_000n)), 'the amount is public'); assert.match(p.visible, /Public: the sender, the recipient, the amount and the token/); assert.ok(i.instructions[2].accounts.some(a => a.address === R.RING_SOL_INTERFACE));
  // to somebody else: a public payment out of the private balance, to anyone, in the Ring or not
  await fund(user, [1_000_000_000n]); const o = await P.prepareWithdraw({ sender: user, session, to: nobody, amount: '0.4' }); const po = await P.collect({ session, job: o.job }); assertProposal(po.transactionBase64, user, 'withdraw to another'); assert.equal(po.to, nobody); assert.equal(po.bytes, P.legacySize('withdrawSol', 1, { other: true })); assert.ok(Buffer.from(po.transactionBase64, 'base64').includes(bs58.decode(nobody)) && Buffer.from(po.transactionBase64, 'base64').includes(le64(400_000_000)));
  // a token: the recipient's token account is created when missing, so only two notes fit
  await fund(user, [30_000_000n, 5_000_000n], { asset: USDC, registry: usdcRegistry() }); const u = await P.prepareWithdraw({ sender: user, session, token: 'USDC', amount: '35' }); const pu = await P.collect({ session, job: u.job }); const ui = assertProposal(pu.transactionBase64, user, 'USDC withdraw'); assert.deepEqual(ui.programs, [CB, CB, ATA, R.RING_PROGRAM_ID]); assert.equal(pu.bytes, P.legacySize('withdrawSpl', 2)); assert.equal(pu.amount, '35');
  await fund(user, [30_000_000n, 5_000_000n, 1_000_000n], { asset: USDC, registry: usdcRegistry() }); const n0 = proofs(); const many = await P.prepareWithdraw({ sender: user, session, token: 'USDC', amount: '36' }).catch(e => e); assert.equal(many.code, 'NEEDS_CONSOLIDATION'); assert.match(many.message, /^36 USDC is spread over 3 notes and one transaction spends 2\. Call ember_private_consolidate .*Right now one transaction can withdraw 35 USDC \(the amount "max"\)\.$/); assert.equal(proofs(), n0);
  assert.equal((await P.collect({ session, job: (await P.prepareWithdraw({ sender: user, session, token: 'USDC', amount: 'max' })).job })).amount, '35', '"max" is what one transaction can take');
  await assert.rejects(() => P.prepareWithdraw({ sender: user, session, to: SYSTEM, amount: '0.1' }), e => e.code === 'RECIPIENT');
});

test('a balance spread over many notes: the wallet merges up to eight in one approval; a spend that needs more than fit is refused before any proof', async () => {
  const session = await sessionFor(user); await fund(user, Array.from({ length: 9 }, (_, i) => 100_000_000n + BigInt(i))); const n0 = proofs();
  const refused = await P.prepareSend({ sender: user, session, to: bob, amount: '0.85' }).catch(e => e); assert.equal(refused.code, 'NEEDS_CONSOLIDATION'); assert.match(refused.message, /spread over 9 notes and one transaction spends 5\. Call ember_private_consolidate \(it merges up to 8 notes into one, one approval\)/); assert.equal(refused.maxNow, '0.400000026'); assert.equal(proofs(), n0);
  // five notes go with change; the same five spent whole are two bytes too long, and the refusal says which
  const whole = await P.prepareSend({ sender: user, session, to: bob, amount: '0.50000003' }).catch(e => e); assert.equal(whole.code, 'NEEDS_CONSOLIDATION'); assert.match(whole.message, /spread over 5 notes and one transaction spends 4 when nothing comes back as change\..*can send 0\.400000026 SOL \(the amount "max"\)/); assert.equal(proofs(), n0);
  const withChange = await P.collect({ session, job: (await P.prepareSend({ sender: user, session, to: bob, amount: '0.5' })).job }); assert.equal(withChange.notesSpent, 5); assert.equal(withChange.bytes, P.legacySize('transfer', 5)); assertProposal(withChange.transactionBase64, user, 'five notes with change');
  await fund(user, Array.from({ length: 9 }, (_, i) => 100_000_000n + BigInt(i))); const max = await P.collect({ session, job: (await P.prepareSend({ sender: user, session, to: bob, amount: 'max' })).job }); assert.equal(max.amount, '0.400000026', '"max" spends the four largest notes whole'); assert.equal(max.notesSpent, 4); assert.equal(max.bytes, P.legacySize('transfer', 4, { exact: true }));
  await fund(user, Array.from({ length: 9 }, (_, i) => 100_000_000n + BigInt(i))); const c = await P.prepareConsolidate({ sender: user, session, token: 'SOL' }); const p = await P.collect({ session, job: c.job }); const i = assertProposal(p.transactionBase64, user, 'consolidate');
  assert.equal(p.kind, 'consolidate'); assert.equal(p.notesSpent, 8); assert.equal(p.notesLeft, 2); assert.equal(p.bytes, P.legacySize('merge', 8)); assert.equal(p.amount, '0.800000036', 'the eight largest'); assert.match(lastProof(), /^\/prove\/merge_8_1\/indexed/); assert.deepEqual(i.programs, [CB, CB, R.RING_PROGRAM_ID]); assert.equal(p.computeUnits, 1_400_000);
  assert.ok(i.instructions[2].accounts.some(a => a.address === R.registryAddress(user).toBase58()), 'the merge names the wallet\'s record: only an owner who switched merging on can be merged'); assert.ok(!Buffer.from(p.transactionBase64, 'base64').includes(le64(800_000_036n)), 'a merge shows no amount');
  await fund(user, [1_000_000_000n]); await assert.rejects(() => P.prepareConsolidate({ sender: user, session }), e => e.code === 'NOTHING_TO_MERGE' && /already one note/.test(e.message)); await fund(user, []); await assert.rejects(() => P.prepareConsolidate({ sender: user, session }), e => e.code === 'NOTHING_TO_MERGE' && /empty/.test(e.message));
});

test('with the merge service on, the platform wallet merges a wallet\'s notes itself: a version 1 transaction it alone signs, inside a daily allowance', async () => {
  const session = await sessionFor(user); const aw = await fund(user, Array.from({ length: 9 }, (_, i) => 100_000_000n + BigInt(i))); const sent = []; const realSend = P._deps.sendRaw; process.env.EMBER_AGENT_PRIVATE_MERGE = '1'; process.env.EMBER_AGENT_PRIVATE_MERGES_PER_WALLET = '1';
  P._deps.sendRaw = async bytes => { const tx = kit.getTransactionDecoder().decode(new Uint8Array(bytes)); const msg = kit.getCompiledTransactionMessageDecoder().decode(tx.messageBytes); const signature = kit.getSignatureFromTransaction(tx); sent.push({ bytes: bytes.length, version: msg.version, signers: Object.keys(tx.signatures), payer: msg.staticAccounts[0], ok: Object.entries(tx.signatures).every(([who, s]) => s && nacl.sign.detached.verify(new Uint8Array(tx.messageBytes), new Uint8Array(s), bs58.decode(who))) });
    M.statuses.set(String(signature), { slot: 1000, confirmations: 2, err: null, confirmationStatus: 'confirmed' });
    /* what the indexer would show once the merge landed: the nine largest gone, one note in their place */ aw.state = new spr.Wallet({ identity: aw.address }); aw.state._replace({ utxos: [{ utxo: new spr.Utxo({ owner: aw.address.signingPublicKey, asset: spr.SOL_MINT, amount: 900_000_036n, blinding: fe(++seq), data: new spr.Data() }), outputContext: { hash: fe(100_000 + seq), tree: aw.client.tree, leafIndex: BigInt(seq) }, nullifier: fe(200_000 + seq), spent: false }], transactions: [], nullifiers: new Set() }); return String(signature); };
  try {
    const st = await P.statusView({}); assert.equal(st.mergeService, true); const a = await P.prepareSend({ sender: user, session, to: bob, amount: '0.85' }); const p = await P.collect({ session, job: a.job });
    assert.equal(sent.length, 1); assert.deepEqual(sent[0].signers, [platform.publicKey.toBase58()], 'the platform wallet signs the merge alone: a merge needs no owner signature'); assert.equal(sent[0].payer, platform.publicKey.toBase58()); assert.equal(sent[0].version, 1); assert.ok(sent[0].ok, 'really signed'); assert.ok(sent[0].bytes > 1232 && sent[0].bytes <= 4096, `${sent[0].bytes} bytes`);
    assert.equal(p.merged.notes, 9); assert.equal(p.notesSpent, 1); assert.equal(p.amount, '0.85'); assertProposal(p.transactionBase64, user, 'send after a merge'); assert.ok(p.warnings.some(w => /Ember merged 9 notes/.test(w))); assert.equal(P.budgetStats().mergesToday, 1);
    // the allowance is one merge for this wallet today: the next spend that needs one is told to consolidate itself
    await fund(user, Array.from({ length: 9 }, (_, i) => 100_000_000n + BigInt(i))); const n0 = sent.length; const again = await P.prepareSend({ sender: user, session, to: bob, amount: '0.86' }).catch(e => e); assert.equal(again.code, 'NEEDS_CONSOLIDATION'); assert.equal(sent.length, n0);
    // with the emergency latch on the platform sends nothing
    process.env.EMBER_AGENT_PRIVATE_MERGES_PER_WALLET = '5'; process.env.EMERGENCY_FEES_ENABLED = '1'; await fund(user, Array.from({ length: 9 }, (_, i) => 100_000_000n + BigInt(i))); const e = await P.prepareSend({ sender: user, session, to: bob, amount: '0.87' }).catch(x => x); assert.equal(e.code, 'EMERGENCY'); assert.equal(sent.length, n0);
  } finally { P._deps.sendRaw = realSend; delete process.env.EMBER_AGENT_PRIVATE_MERGE; delete process.env.EMBER_AGENT_PRIVATE_MERGES_PER_WALLET; delete process.env.EMERGENCY_FEES_ENABLED; }
});

test('a demo session opens nothing real: another kind of token under a key of its own, even when the demo holds the production seed', async () => {
  // The demo hands a session to anyone ("any signature opens a session here"). Started by mistake with the production env, it must not mint what the live server takes.
  assert.equal(R.RINGS.seeded, true, 'the seed is there, as in a demo started with the production .env'); P.resetPrivateDemo(); const j = P.demoJoin({ sender: nobody });
  const d = P.demoSession({ sender: nobody, claim: j.claim, signature: sigOf('anything') }); assert.match(d.session, /^ed1\./, 'its own kind'); assert.equal(P.sessionWallet(d.session), '', 'not a session');
  await assert.rejects(() => P.balanceView({ session: d.session }), e => e.code === 'SESSION' && e.status === 401); await assert.rejects(() => P.prepareWithdraw({ sender: nobody, session: d.session, amount: 'max' }), e => e.code === 'SESSION'); await assert.rejects(() => P.collect({ session: d.session, job: 'x' }), e => e.code === 'SESSION');
  // relabelled as a live one it is still nothing: the two kinds are signed with different keys
  assert.equal(P.sessionWallet(d.session.replace(/^ed1\./, 'ep1.')), ''); await assert.rejects(() => P.balanceView({ session: d.session.replace(/^ed1\./, 'ep1.') }), e => e.code === 'SESSION');
  // and the other way round: a live session reads nothing in the demo
  const live = P.sessionToken(nobody).session; assert.throws(() => P.demoBalance({ session: live }), e => e.code === 'SESSION'); assert.throws(() => P.demoCollect({ session: live, job: 'x' }), e => e.code === 'SESSION'); assert.equal(P.demoBalance({ session: d.session }).wallet, nobody);
  const src = fs.readFileSync(new URL('../solana/agent-private.mjs', import.meta.url), 'utf8'); const demo = src.slice(src.indexOf('the demo server: an in-memory Ring per process')); assert.ok(!/(?<!demoR)requireSession\(|(?<!demoS)sessionToken\(/.test(demo), 'no demo function takes or gives a live session'); assert.ok(src.includes("const DEMO_SESSION_KEY = randomBytes(32);")); P.resetPrivateDemo();
});

test('a wallet whose viewing key was replaced in another app still reads and withdraws what it holds here; only the keys here can spend it', async () => {
  // The registry lets an owner replace the viewing key; the nullifier key never changes. Refusing such a wallet as "another app's" would strand notes nobody else can spend.
  const k = await P.agentKeys(user); const otherView = spr.ViewingKey.fromBytes(new Uint8Array(createHash('sha256').update('another app').digest())).publicKey().toBytes(); putRecord(user, Buffer.from(k.nullifierPublicKey, 'hex'), Buffer.from(otherView)); P.forgetPrivateCaches();
  const st = await P.statusView({ address: user }); assert.equal(st.wallet.joined, 'ember'); assert.equal(st.wallet.rotated, true); assert.match(st.wallet.note, /now carries a viewing key set in another app.*can still be read and withdrawn here/);
  const session = await sessionFor(user); await fund(user, [700_000_000n, 300_000_000n]); assert.equal((await P.balanceView({ session })).balances[0].amount, '1');
  const w = await P.collect({ session, job: (await P.prepareWithdraw({ sender: user, session, amount: 'max' })).job }); assert.equal(w.amount, '1'); assertProposal(w.transactionBase64, user, 'withdraw after a key change');
  const n0 = proofs(); for (const [name, call] of [['deposit', () => P.prepareDeposit({ sender: user, amount: '0.1' })], ['send', () => P.prepareSend({ sender: user, session, to: bob, amount: '0.1' })], ['swap', () => P.prepareSwap({ sender: user, session, from: 'SOL', to: 'USDC', amount: '0.1' })], ['consolidate', () => P.prepareConsolidate({ sender: user, session })]]) await assert.rejects(call, e => e.code === 'KEYS_ROTATED' && /ember_private_withdraw with amount "max"/.test(e.message), `${name}: refused with the way out`); assert.equal(proofs(), n0);
  // a record with ANOTHER nullifier key is another app's: nothing here can spend it, and it is said so
  putRecord(user, bobAddress.nullifierPublicKey, Buffer.from(k.viewingPublicKey, 'hex')); P.forgetPrivateCaches(); assert.equal((await P.statusView({ address: user })).wallet.joined, 'other'); await assert.rejects(() => P.prepareUnlock({ sender: user }), e => e.code === 'OTHER_KEYS');
});

test('figures are never guessed: a token that cannot be described is left out and said to be; a fee is not charged to a wallet that could not receive it', async () => {
  const session = await sessionFor(user); const MYSTERY = key('mystery-mint').publicKey.toBase58(); const aw = await fund(user, [5_000_000n], { asset: MYSTERY, registry: new sprTx.AssetRegistry([[7n, kit.address(MYSTERY)]]) });
  aw.state._replace({ utxos: aw.state.utxos(), nullifiers: new Set(), transactions: [{ id: { signature: sigOf('m1'), slot: 5n, index: 0n }, kind: 'deposit', direction: 'inbound', status: 'confirmed', asset: kit.address(MYSTERY), amount: 5_000_000n }] });
  const b = await P.balanceView({ session }); assert.deepEqual(b.balances, [], 'not shown as 5,000,000 of something'); assert.match(b.note, /1 token in this balance could not be described right now \(the mint did not answer\) and is left out: call again\./); assert.equal(b.totalUsd, 0);
  const h = await P.historyView({ session }); assert.equal(h.rows[0].amount, '?'); assert.equal(h.rows[0].mint, MYSTERY);
  // the fee: 0.0002 SOL to a wallet that does not exist would fail every transaction it rides in (an account must hold 0.00089 SOL). It is left out, and charged again once the wallet is funded.
  process.env.EMBER_AGENT_PRIVATE_FEE_LAMPORTS = '200000'; process.env.EMBER_AGENT_PRIVATE_FEE_WALLET = carol; M.balances.set(carol, 0); const warn = console.warn; const said = []; console.warn = (...a) => said.push(a.join(' '));
  try {
    await fund(user, [1_000_000_000n]); const p = await P.collect({ session, job: (await P.prepareSend({ sender: user, session, to: bob, amount: '0.5' })).job }); assert.deepEqual(p.fee, { lamports: 0, sol: '0', to: '' }); assert.deepEqual(P.inspectLegacy(p.transactionBase64).programs, [CB, CB, R.RING_PROGRAM_ID]); assert.equal(said.length, 1); assert.match(said[0], /the fee wallet \S+ holds 0 lamports .* no fee is charged until it is funded/);
    // a fee at or over the rent floor creates the account by itself
    process.env.EMBER_AGENT_PRIVATE_FEE_LAMPORTS = '1000000'; await fund(user, [1_000_000_000n]); const big = await P.collect({ session, job: (await P.prepareSend({ sender: user, session, to: bob, amount: '0.4' })).job }); assert.equal(big.fee.lamports, 1_000_000); assert.equal(big.fee.to, carol);
  } finally { console.warn = warn; delete process.env.EMBER_AGENT_PRIVATE_FEE_LAMPORTS; delete process.env.EMBER_AGENT_PRIVATE_FEE_WALLET; M.balances.delete(carol); }
  // a send that spends its notes whole says what that shows
  await fund(user, [300_000_000n]); const whole = await P.collect({ session, job: (await P.prepareSend({ sender: user, session, to: bob, amount: 'max' })).job }); assert.ok(whole.warnings.some(x => /spends its notes whole, so no change comes back, and that shows on chain/.test(x)));
  // and the chain's refusal over rent is worded for what it is, not blamed on the fee
  await fund(user, [1_000_000_000n]); const ok = M.state.simulate; M.state.simulate = { err: 'InsufficientFundsForRent', logs: [], unitsConsumed: 0 }; try { const e = await P.prepareWithdraw({ sender: user, session, to: nobody, amount: '0.0005' }).catch(x => x); assert.equal(e.code, 'CHAIN_REFUSED'); assert.match(e.message, /left under the rent minimum \(a recipient that does not exist yet must receive at least 0\.00089 SOL\)/); } finally { M.state.simulate = ok; }
});

test('the switch and the emergency latch never trap a balance: winding down takes nothing new in, and a wallet can always read, merge and withdraw', async () => {
  // A private balance cannot be spent without the keys this server derives. So "off" must have a way out that is not "off".
  const session = await sessionFor(user); const nine = () => fund(user, Array.from({ length: 9 }, (_, i) => 100_000_000n + BigInt(i))); const sent = M.state.sent.length; const saved = process.env.EMBER_AGENT_PRIVATE;
  const comesIn = () => [['join', () => P.prepareJoin({ sender: nobody })], ['deposit', () => P.prepareDeposit({ sender: user, amount: '0.1' })], ['send', () => P.prepareSend({ sender: user, session, to: bob, amount: '0.1' })], ['swap', () => P.prepareSwap({ sender: user, session, from: 'SOL', to: 'USDC', amount: '0.1' })]];
  const wayOut = async what => {
    await nine(); const s2 = await sessionFor(user); assert.equal(P.sessionWallet(s2), user, `${what}: a session still opens`); const u = await P.prepareUnlock({ sender: user }); assertProposal(u.transactionBase64, user, `${what}: unlock`);
    const b = await P.balanceView({ session }); assert.equal(b.balances[0].notes, 9, `${what}: the balance is still read`); assert.ok(Array.isArray((await P.historyView({ session })).rows));
    const c = await P.collect({ session, job: (await P.prepareConsolidate({ sender: user, session })).job }); assert.equal(c.notesSpent, 8, `${what}: the wallet can merge its notes`); assertProposal(c.transactionBase64, user, `${what}: consolidate`);
    await nine(); const w = await P.collect({ session, job: (await P.prepareWithdraw({ sender: user, session, amount: 'max' })).job }); assert.equal(w.kind, 'withdraw'); assert.equal(w.notesSpent, 5); assertProposal(w.transactionBase64, user, `${what}: withdraw`);
    await nine(); const o = await P.collect({ session, job: (await P.prepareWithdraw({ sender: user, session, to: nobody, amount: '0.1' })).job }); assert.equal(o.to, nobody, `${what}: and pay someone publicly out of it`);
    // the platform's own money stays where it is: no merge service, the wallet is told to merge itself
    process.env.EMBER_AGENT_PRIVATE_MERGE = '1'; try { await nine(); const m = await P.prepareWithdraw({ sender: user, session, amount: '0.85' }).catch(e => e); assert.equal(m.code, 'NEEDS_CONSOLIDATION', `${what}: no platform-paid merge`); assert.match(m.message, /Call ember_private_consolidate/); } finally { delete process.env.EMBER_AGENT_PRIVATE_MERGE; }
  };
  try {
    process.env.EMBER_AGENT_PRIVATE = 'exit'; assert.equal(P.PRIVATE.enabled, true); assert.equal(P.PRIVATE.exitOnly, true);
    const st = await P.statusView({ address: user }); assert.equal(st.enabled, true); assert.equal(st.exitOnly, true); assert.match(st.why, /being wound down: no new joins, deposits, private sends or swaps\. The private balance can still be read and withdrawn/); assert.equal(st.wallet.joined, 'ember');
    for (const [name, call] of comesIn()) await assert.rejects(call, e => e.code === 'EXIT_ONLY' && e.status === 503 && /being wound down/.test(e.message) && /ember_private_withdraw/.test(e.message), `winding down: ${name} is refused, with the way out`);
    await wayOut('winding down');
    process.env.EMBER_AGENT_PRIVATE = '1'; process.env.EMERGENCY_FEES_ENABLED = '1'; assert.equal((await P.statusView({})).exitOnly, false);
    for (const [name, call] of comesIn()) await assert.rejects(call, e => e.code === 'EMERGENCY' && e.status === 503 && /ember_private_withdraw/.test(e.message), `emergency: ${name} is refused, with the way out`);
    await wayOut('emergency');
    // a send whose job was already running when the latch closed stops too
    delete process.env.EMERGENCY_FEES_ENABLED; await fund(user, [1_000_000_000n]); M.state.proverDelayMs = 0; const realEmergency = P._deps.emergency; let calls = 0; P._deps.emergency = async () => ++calls > 1; try { const late = await P.prepareSend({ sender: user, session, to: bob, amount: '0.3' }).catch(e => e); assert.equal(late.code, 'EMERGENCY'); assert.match(late.message, /Private sends are paused/); } finally { P._deps.emergency = realEmergency; }
    assert.equal(M.state.sent.length, sent, 'and through all of it this server sent nothing');
  } finally { process.env.EMBER_AGENT_PRIVATE = saved; delete process.env.EMERGENCY_FEES_ENABLED; delete process.env.EMBER_AGENT_PRIVATE_MERGE; }
  // the server's own emergency gate lets these routes through to the module (it stops every other POST)
  const srv = fs.readFileSync(new URL('../server.mjs', import.meta.url), 'utf8'); const gate = srv.slice(srv.indexOf('if (emergencyEnabled() && !get && !['), srv.indexOf('Emergency fee routing: launches')); assert.ok(gate.includes("&& !p.startsWith('/agent/private/')"), 'server.mjs: /agent/private/* passes the emergency gate'); assert.ok(srv.indexOf('if (emergencyEnabled() && !get && ![') < srv.indexOf('PH.handlePrivate('));
});

test('should a release of the SDK move a byte the arithmetic does not know, the user gets a way forward and never a proposal PayBox would reject', async () => {
  const session = await sessionFor(user); await fund(user, Array.from({ length: 6 }, (_, i) => 100_000_000n + BigInt(i))); const real = P._sizes.transfer;
  try { P._sizes.transfer = [real[0] - 200, real[1]]; /* the table now believes six notes fit */ assert.equal(P.maxNotes('transfer'), 8);
    const e = await P.prepareSend({ sender: user, session, to: bob, amount: '0.6' }).catch(x => x); assert.equal(e.code, 'NEEDS_CONSOLIDATION'); assert.equal(e.bytes, 1269); assert.match(e.message, /came out at 1269 bytes and one PayBox proposal carries 1232\. Call ember_private_consolidate, wait two minutes .* Nothing was moved\./); assert.equal(P.budgetStats().proofsToday, 1, 'that proof was made, and is counted');
  } finally { P._sizes.transfer = real; } assert.equal(P.maxNotes('transfer'), 5);
});

test('Ember\'s flat fee, when the operator sets one, is one public SOL transfer in the same transaction; it costs a note of room and is capped', async () => {
  const session = await sessionFor(user); process.env.EMBER_AGENT_PRIVATE_FEE_LAMPORTS = '200000';
  try {
    assert.equal((await P.statusView({})).fees.emberSol, '0.0002'); await fund(user, [1_000_000_000n, 500_000_000n, 250_000_000n, 100_000_000n]);
    const a = await P.prepareSend({ sender: user, session, to: bob, amount: '1.85' }); const p = await P.collect({ session, job: a.job }); const i = assertProposal(p.transactionBase64, user, 'send with a fee'); assert.equal(p.notesSpent, 4); assert.equal(p.bytes, P.legacySize('transfer', 4, { fee: true, exact: true })); assert.equal(p.bytes, 1217);
    assert.deepEqual(i.programs, [CB, CB, R.RING_PROGRAM_ID, SYSTEM]); assert.equal(i.instructions[3].data.toString('hex'), `02000000${le64(200_000).toString('hex')}`); assert.deepEqual(i.instructions[3].accounts.map(x => x.address), [user, platform.publicKey.toBase58()]); assert.deepEqual(p.fee, { lamports: 200_000, sol: '0.0002', to: platform.publicKey.toBase58() });
    await fund(user, Array.from({ length: 5 }, () => 100_000_000n)); const five = await P.prepareSend({ sender: user, session, to: bob, amount: '0.5' }).catch(e => e); assert.equal(five.code, 'NEEDS_CONSOLIDATION'); assert.match(five.message, /one transaction spends 4/);
    process.env.EMBER_AGENT_PRIVATE_FEE_WALLET = carol; await fund(user, [1_000_000_000n]); const w = await P.collect({ session, job: (await P.prepareWithdraw({ sender: user, session, amount: '0.5' })).job }); assert.equal(w.fee.to, carol); assert.equal(w.bytes, P.legacySize('withdrawSol', 1, { fee: true }));
    process.env.EMBER_AGENT_PRIVATE_FEE_LAMPORTS = '999999999'; assert.equal(P.PRIVATE.feeLamports, 5_000_000n, 'never more than 0.005 SOL, whatever the setting'); assert.equal(P.MAX_FEE_LAMPORTS, 5_000_000);
    // a consolidation carries no fee
    process.env.EMBER_AGENT_PRIVATE_FEE_LAMPORTS = '200000'; await fund(user, [1_000_000_000n, 500_000_000n]); const c = await P.collect({ session, job: (await P.prepareConsolidate({ sender: user, session })).job }); assert.deepEqual(P.inspectLegacy(c.transactionBase64).programs, [CB, CB, R.RING_PROGRAM_ID]); assert.equal(c.fee.lamports, 0);
  } finally { delete process.env.EMBER_AGENT_PRIVATE_FEE_LAMPORTS; delete process.env.EMBER_AGENT_PRIVATE_FEE_WALLET; }
});

test('the chain is asked first: a transaction it would refuse is never handed over, and a wallet without public SOL is told before a proof is paid for', async () => {
  const session = await sessionFor(user); await fund(user, [1_000_000_000n]); const ok = M.state.simulate;
  try {
    M.state.simulate = { err: { InstructionError: [2, { Custom: 7015 }] }, logs: ['Program log: stale'], unitsConsumed: 1000 }; const a = await P.prepareSend({ sender: user, session, to: bob, amount: '0.5' }).catch(e => e); assert.equal(a.code, 'CHAIN_REFUSED'); assert.match(a.message, /the Ring program answered StaleNullifierRoot \(the proof went stale: prepare it again\)\. Nothing was moved\./);
    await fund(user, [1_000_000_000n]); M.state.simulate = { err: 'AccountNotFound', logs: [], unitsConsumed: 0 }; const b = await P.prepareSend({ sender: user, session, to: bob, amount: '0.5' }).catch(e => e); assert.equal(b.code, 'CHAIN_REFUSED'); assert.match(b.message, /does not hold enough public SOL/);
  } finally { M.state.simulate = ok; }
  await fund(user, [1_000_000_000n]); M.balances.set(user, 20_000); const n0 = proofs(); try { const c = await P.prepareSend({ sender: user, session, to: bob, amount: '0.5' }).catch(e => e); assert.equal(c.code, 'NO_SOL'); assert.match(c.message, /0\.00002 public SOL and this transaction costs about 0\.00005/); assert.equal(proofs(), n0, 'no proof'); } finally { M.balances.delete(user); }
  // a prover that is down is an upstream failure in words, and the notes are not lost
  await fund(user, [1_000_000_000n]); const counted = P.budgetStats().proofsToday; M.state.prover = 'down'; try { const d = await P.prepareSend({ sender: user, session, to: bob, amount: '0.5' }).catch(e => e); assert.equal(d.code, 'UPSTREAM'); assert.equal(d.status, 502); assert.match(d.message, /did not answer\. Nothing was moved/); } finally { M.state.prover = 'zero'; }
  assert.equal(P.budgetStats().proofsToday, counted, 'a proof that never came is not counted against the wallet');
  const again = await P.collect({ session, job: (await P.prepareSend({ sender: user, session, to: bob, amount: '0.5' })).job }); assert.equal(again.status, 'ready', 'a failed build released what it reserved');
  // a simulation the RPC cannot run is not a refusal: the transaction is handed over with a note, and PayBox simulates again anyway
  await fund(user, [1_000_000_000n]); const realConn = P._deps.conn; P._deps.conn = async () => { const c = await realConn(); return new Proxy(c, { get: (t, k) => (k === 'simulateTransaction' ? async () => { throw new Error('rpc is busy'); } : typeof t[k] === 'function' ? t[k].bind(t) : t[k]) }); };
  try { const p = await P.collect({ session, job: (await P.prepareSend({ sender: user, session, to: bob, amount: '0.25' })).job }); assert.equal(p.simulated, false); assert.ok(p.warnings.some(w => /not simulated here \(rpc is busy\)/.test(w))); } finally { P._deps.conn = realConn; }
});

test('budgets: two ceilings on new business, and a floor under the way out that no other wallet and no setting can take away', async () => {
  P.forgetPrivateCaches(); const session = await sessionFor(user); const saved = {}; const KEYS = ['EMBER_AGENT_PRIVATE_PROOFS_PER_WALLET', 'EMBER_AGENT_PRIVATE_PROOFS_PER_DAY', 'EMBER_AGENT_PRIVATE_READS_PER_WALLET', 'EMBER_AGENT_PRIVATE_READS_PER_DAY', 'EMBER_AGENT_PRIVATE_EXITS_PER_WALLET']; for (const k of KEYS) saved[k] = process.env[k];
  const send = async (wallet, s, amount) => { await fund(wallet, [1_000_000_000n]); return P.collect({ session: s, job: (await P.prepareSend({ sender: wallet, session: s, to: bob, amount })).job }); };
  const withdraw = async (wallet, s, amount) => { await fund(wallet, [1_000_000_000n]); return P.collect({ session: s, job: (await P.prepareWithdraw({ sender: wallet, session: s, amount })).job }); };
  try {
    Object.assign(process.env, { EMBER_AGENT_PRIVATE_PROOFS_PER_WALLET: '2', EMBER_AGENT_PRIVATE_PROOFS_PER_DAY: '3', EMBER_AGENT_PRIVATE_EXITS_PER_WALLET: '2' }); assert.equal(P.PRIVATE.exitsPerWallet, 2);
    // new business: a wallet's own ceiling, then the server's
    await send(user, session, '0.1'); await send(user, session, '0.2'); const n0 = proofs(); const over = await send(user, session, '0.3').catch(e => e); assert.equal(over.code, 'BUDGET'); assert.equal(over.status, 429); assert.match(over.message, /used its private transactions for today on this server.*it can still be withdrawn today \(ember_private_withdraw\)/); assert.equal(proofs(), n0);
    await joinOnChain(carol); const theirs = await sessionFor(carol); await send(carol, theirs, '0.1'); const day = await send(carol, theirs, '0.2').catch(e => e); assert.equal(day.code, 'BUDGET'); assert.match(day.message, /prover is at its daily limit on this server.*a withdrawal still works today/);
    assert.deepEqual((({ proofsToday, proofsPerDay, wallets }) => ({ proofsToday, proofsPerDay, wallets }))(P.budgetStats()), { proofsToday: 3, proofsPerDay: 3, wallets: 2 });
    // the way out: both ceilings are used up, by this wallet and by others, and each wallet still withdraws and merges (its first two of the day here)
    const w1 = await withdraw(user, session, '0.4'); assert.equal(w1.kind, 'withdraw'); await fund(user, [600_000_000n, 300_000_000n]); const m1 = await P.collect({ session, job: (await P.prepareConsolidate({ sender: user, session })).job }); assert.equal(m1.kind, 'consolidate');
    const third = await withdraw(user, session, '0.2').catch(e => e); assert.equal(third.code, 'BUDGET', 'past the floor the ceilings count again'); assert.ok(!/still be withdrawn|still works/.test(third.message), 'and the refusal does not point at a way that is closed too');
    const w2 = await withdraw(carol, theirs, '0.3'); assert.equal(w2.to, carol, 'another wallet\'s floor is its own');
    // a withdrawal whose proof never came gives its place back
    M.state.prover = 'down'; try { const down = await withdraw(carol, theirs, '0.25').catch(e => e); assert.equal(down.code, 'UPSTREAM'); } finally { M.state.prover = 'zero'; } assert.equal((await withdraw(carol, theirs, '0.25')).amount, '0.25', 'the second of carol\'s two'); assert.equal((await withdraw(carol, theirs, '0.26').catch(e => e)).code, 'BUDGET');
    // reads: the first ten of a day are always there; then the ceilings count; and what was last read is still shown
    Object.assign(process.env, { EMBER_AGENT_PRIVATE_READS_PER_WALLET: '0', EMBER_AGENT_PRIVATE_READS_PER_DAY: '0' }); const aw = await P._walletForTests(user); await fund(user, [700_000_000n]);
    for (let i = 0; i < 10; i++) { aw.syncedAtMs = 0; assert.equal((await P.balanceView({ session })).status, 'ready', `read ${i + 1} of the ten that are always there`); }
    aw.syncedAtMs = 0; await assert.rejects(() => P.balanceView({ session }), e => e.code === 'BUDGET' && /read its private balance too often/.test(e.message), 'the eleventh, with nothing read before to show');
    aw.syncedAtMs = Date.now() - 60_000; const stale = await P.balanceView({ session }); assert.equal(stale.status, 'stale'); assert.equal(stale.balances[0].amount, '0.7'); assert.match(stale.note, /read its private balance too often today on this server: these figures are from \d\d:\d\d UTC and may be behind/); assert.ok(Array.isArray((await P.historyView({ session })).rows), 'and so does the history');
    // the read a spend needs is part of the spend: a wallet that read its balance all day still withdraws
    process.env.EMBER_AGENT_PRIVATE_EXITS_PER_WALLET = '5'; const reads = P.budgetStats().readsToday; const out = await withdraw(user, session, 'max'); assert.equal(out.amount, '1'); assert.equal(P.budgetStats().readsToday, reads, 'not counted as a read');
  } finally { for (const [k, v] of Object.entries(saved)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; } P.forgetPrivateCaches(); }
});

test('reading: the balance per token with what one transaction can move, the history, and nothing without a session', async () => {
  const session = await sessionFor(user); const aw = await fund(user, [1_000_000_000n, 500_000_000n, 250_000_000n, 100_000_000n, 50_000_000n, 25_000_000n]);
  const sig = sigOf('history'); aw.state._replace({ utxos: aw.state.utxos(), nullifiers: new Set(), transactions: [{ id: { signature: sig, slot: 77n, index: 3n }, kind: 'deposit', direction: 'inbound', status: 'confirmed', asset: spr.SOL_MINT, amount: 1_000_000_000n }, { id: { signature: sigOf('h2'), slot: 99n, index: 1n << 63n }, kind: 'privateTransfer', direction: 'outbound', status: 'confirmed', asset: spr.SOL_MINT, amount: 250_000_000n }] });
  const b = await P.balanceView({ session }); assert.equal(b.wallet, user); assert.equal(b.status, 'ready'); assert.equal(b.balances.length, 1); const sol = b.balances[0];
  assert.deepEqual({ symbol: sol.symbol, amount: sol.amount, raw: sol.raw, notes: sol.notes, sendableNow: sol.sendableNow, withdrawableNow: sol.withdrawableNow, held: sol.held, usd: sol.usd }, { symbol: 'SOL', amount: '1.925', raw: '1925000000', notes: 6, sendableNow: '1.85', withdrawableNow: '1.9', held: '0', usd: 288.75 }, 'six notes: a send takes four whole, a withdrawal five'); assert.equal(b.totalUsd, 288.75);
  assert.ok(M.calls.some(c => c.method === 'getShieldedTransactionsByTags'), 'the balance was read from the Ring\'s indexer'); assert.ok(fs.existsSync(path.join(R.ringsDir(), 'agents', `${user}.wallet`)), 'the synced wallet is kept on disk'); assert.ok(!fs.readFileSync(path.join(R.ringsDir(), 'agents', `${user}.wallet`), 'utf8').includes(user), 'sealed, not plaintext');
  const h = await P.historyView({ session, limit: 5 }); assert.deepEqual(h.rows.map(r => [r.kind, r.direction, r.amount, r.token, r.slot]), [['private transfer', 'out', '0.25', 'SOL', 99], ['deposit', 'in', '1', 'SOL', 77]], 'newest first'); assert.equal(h.rows[1].signature, sig); assert.equal(h.rows[1].explorer, `https://solscan.io/tx/${sig}`);
  await assert.rejects(() => P.balanceView({ session: '' }), e => e.code === 'SESSION'); await assert.rejects(() => P.historyView({ session: 'ep1.a.1.b' }), e => e.code === 'SESSION');
  // a token is named and priced; what a recent build holds is shown as held
  await fund(user, [40_000_000n, 2_000_000n, 1_000_000n], { asset: USDC, registry: usdcRegistry() }); const u = (await P.balanceView({ session })).balances[0]; assert.deepEqual({ symbol: u.symbol, mint: u.mint, amount: u.amount, notes: u.notes, sendableNow: u.sendableNow, withdrawableNow: u.withdrawableNow, usd: u.usd }, { symbol: 'USDC', mint: USDC, amount: '43', notes: 3, sendableNow: '43', withdrawableNow: '42', usd: 43 }, 'a token withdrawal fits two notes');
  await P.collect({ session, job: (await P.prepareSend({ sender: user, session, to: bob, token: 'USDC', amount: '40' })).job }); const after = (await P.balanceView({ session })).balances[0]; assert.equal(after.held, '40'); assert.equal(after.sendableNow, '3'); assert.equal(after.amount, '43', 'still there until the transaction lands');
});

test('the swap: three public steps, planned and said to be public; only the first is prepared here', async () => {
  const session = await sessionFor(user); await fund(user, [1_000_000_000n]); const s = await P.prepareSwap({ sender: user, session, from: 'SOL', to: 'USDC', amount: '0.5', slippageBps: 300 });
  assert.equal(s.kind, 'withdraw'); assert.equal(s.amount, '0.5'); assert.deepEqual(s.swap, { from: 'SOL', to: 'USDC', amountIn: '0.5', amountOut: '74.5', minimumAmountOut: '72.26', priceImpactPct: 0.02, route: ['Meteora'], slippageBps: 300 });
  assert.deepEqual(s.plan.map(x => [x.step, x.tool]), [[1, 'ember_private_proposal'], [2, 'ember_swap'], [3, 'ember_private_deposit']]); assert.deepEqual(s.plan[0].args, { sender: user, session, job: s.job }); assert.deepEqual(s.plan[1].args, { sender: user, from: 'SOL', to: USDC, amount: '0.5', slippage_bps: 300 }); assert.deepEqual(s.plan[2].args, { sender: user, token: USDC, amount: '72.26' });
  assert.ok(s.warnings.some(w => /All three steps are public/.test(w) && /none is live yet/.test(w))); const p = await P.collect({ session, job: s.job }); assert.equal(p.kind, 'withdraw'); assert.equal(p.to, user); assertProposal(p.transactionBase64, user, 'the swap\'s withdrawal');
  await assert.rejects(() => P.prepareSwap({ sender: user, session, from: 'SOL', to: 'SOL', amount: '1' }), e => e.code === 'INPUT'); await assert.rejects(() => P.prepareSwap({ sender: user, session, from: 'SOL', to: FEE_TOKEN, amount: '1' }), e => e.code === 'TOKEN' && /could not come back/.test(e.message));
});

// ---- the routes, through the real handler with the helpers server.mjs passes in
const hit = async ({ method = 'POST', path: p, body = null, demo = false, configured = true, rows = [] }) => {
  const out = { status: 0, headers: {}, body: null }; const res = {}; const limited = [];
  const ctx = { json: (r, st, obj, h = {}) => { out.status = st; out.headers = h; out.body = obj; }, readJson: async () => body || {}, rate: (req, name, n) => { limited.push([name, n]); }, demo, configured, rows };
  const handled = await H.handlePrivate({ method, headers: {}, url: p }, res, p.split('?')[0], new URL(`http://x${p}`), ctx); return { ...out, handled, limited };
};

test('the routes: one GET that needs nothing, POSTs for everything that carries a session, and refusals with the status their code implies', async () => {
  assert.equal((await hit({ method: 'GET', path: '/agent/perps/markets' })).handled, false, 'not ours'); assert.equal((await hit({ method: 'GET', path: '/agent/privateer' })).handled, false);
  const st = await hit({ method: 'GET', path: `/agent/private?address=${user}` }); assert.equal(st.status, 200); assert.equal(st.body.wallet.joined, 'ember'); assert.equal(st.headers['cache-control'], 'no-store'); assert.deepEqual(st.limited, [['agent-read', 60]]);
  assert.equal((await hit({ method: 'POST', path: '/agent/private' })).status, 405); assert.equal((await hit({ method: 'GET', path: '/agent/private/balance' })).status, 405, 'a session never rides in a query string'); assert.equal((await hit({ path: '/agent/private/nope', body: {} })).status, 404);
  assert.equal((await hit({ path: '/agent/private/join', body: { sender: user }, configured: false })).status, 503);
  const u = await hit({ path: '/agent/private/unlock', body: { sender: user } }); assert.equal(u.status, 200); assertProposal(u.body.transactionBase64, user, 'unlock over HTTP'); const sig = sigOf('http'); M.transactions.set(sig, parsedTransaction({ signers: [user], memos: [u.body.memo], blockTime: P._deps.now() }));
  const s = await hit({ path: '/agent/private/session', body: { sender: user, claim: u.body.claim, signature: sig } }); assert.equal(s.status, 200); const session = s.body.session; assert.equal(P.sessionWallet(session), user);
  await fund(user, [1_000_000_000n, 250_000_000n]); const b = await hit({ path: '/agent/private/balance', body: { session } }); assert.equal(b.status, 200); assert.equal(b.body.balances[0].amount, '1.25');
  const d = await hit({ path: '/agent/private/deposit', body: { sender: user, token: 'SOL', amount: '0.1' } }); assert.equal(d.status, 200); assertProposal(d.body.transactionBase64, user, 'deposit over HTTP');
  const send = await hit({ path: '/agent/private/send', body: { sender: user, session, to: bob, amount: '0.75' } }); assert.equal(send.status, 200); assert.ok(send.body.job); assert.deepEqual(send.limited, [['private-prove', 30]]);
  const prop = await hit({ path: '/agent/private/proposal', body: { sender: user, session, job: send.body.job } }); assert.equal(prop.status, 200); assertProposal(prop.body.transactionBase64, user, 'send over HTTP'); assert.equal(prop.body.amount, '0.75');
  // refusals
  const no = await hit({ path: '/agent/private/balance', body: { session: 'nope' } }); assert.equal(no.status, 401); assert.equal(no.body.code, 'SESSION'); const out = await hit({ path: '/agent/private/send', body: { sender: user, session, to: nobody, amount: '0.1' } }); assert.equal(out.status, 400); assert.equal(out.body.code, 'RECIPIENT_NOT_IN_RING');
  const gone = await hit({ path: '/agent/private/proposal', body: { session, job: 'nope' } }); assert.equal(gone.status, 404); assert.equal(gone.body.code, 'UNKNOWN_JOB');
  const src = fs.readFileSync(new URL('../solana/agent-private-http.mjs', import.meta.url), 'utf8'); assert.ok(!/searchParams\.get\('session'\)/.test(src), 'no route reads a session from the URL');
  // a server whose Ring is on devnet offers nothing here: a PayBox proposal is a mainnet transaction
  process.env.EMBER_RINGS_NETWORK = 'devnet'; try { const dv = await hit({ method: 'GET', path: `/agent/private?address=${user}` }); assert.equal(dv.body.enabled, false); assert.match(dv.body.why, /on devnet; PayBox proposes mainnet transactions only/); const dp = await hit({ path: '/agent/private/deposit', body: { sender: user, amount: '0.1' } }); assert.equal(dp.status, 503); assert.equal(dp.body.code, 'PRIVATE_OFF'); assert.ok(!dp.body.transactionBase64); } finally { delete process.env.EMBER_RINGS_NETWORK; }
});

test('the demo server answers every route with memo transactions and an in-memory Ring: the same shapes, nothing on chain', async () => {
  P.resetPrivateDemo(); const a = bs58.encode(createHash('sha256').update('demo-a').digest()), b = bs58.encode(createHash('sha256').update('demo-b').digest()); const post = (sub, body) => hit({ path: `/agent/private/${sub}`, body, demo: true, configured: false });
  const st = await hit({ method: 'GET', path: `/agent/private?address=${a}`, demo: true, configured: false }); assert.equal(st.body.demo, true); assert.equal(st.body.enabled, true); assert.equal(st.body.wallet.joined, 'none');
  assert.equal((await post('unlock', { sender: a })).body.code, 'NOT_JOINED'); const j = await post('join', { sender: a }); assert.equal(j.status, 200); const ji = assertProposal(j.body.transactionBase64, a, 'demo join'); assert.deepEqual(ji.programs, [MEMO]); assert.equal(j.body.demo, true); assert.equal((await post('join', { sender: a })).body.code, 'ALREADY_JOINED');
  const s = await post('session', { sender: a, claim: j.body.claim, signature: sigOf('demo') }); assert.equal(s.status, 200); const session = s.body.session; assert.equal((await post('balance', { session })).body.balances.length, 0);
  const d = await post('deposit', { sender: a, token: 'SOL', amount: '2' }); assertProposal(d.body.transactionBase64, a, 'demo deposit'); const bal = await post('balance', { session }); assert.equal(bal.body.balances[0].amount, '2'); assert.equal(bal.body.demo, true);
  assert.equal((await post('send', { sender: a, session, to: b, amount: '0.5' })).body.code, 'RECIPIENT_NOT_IN_RING'); await post('join', { sender: b }); const send = await post('send', { sender: a, session, to: b, amount: '0.5' }); assert.equal(send.status, 200); assert.equal(send.body.status, 'ready');
  const p = await post('proposal', { sender: a, session, job: send.body.job }); assertProposal(p.body.transactionBase64, a, 'demo send'); assert.equal(p.body.kind, 'send'); assert.equal(p.body.amount, '0.5'); assert.match(p.body.expiresAt.toString(), /^\d{10}$/);
  const w = await post('withdraw', { sender: a, session, amount: 'max' }); assert.equal((await post('proposal', { session, job: w.body.job })).body.amount, '1.5'); assert.equal((await post('balance', { session })).body.balances.length, 0); assert.equal((await post('withdraw', { sender: a, session, amount: '1' })).body.code, 'INSUFFICIENT');
  assert.deepEqual((await post('history', { session })).body.rows.map(r => r.kind), ['withdrawal', 'private transfer', 'deposit']); assert.equal((await post('consolidate', { sender: a, session })).body.code, 'NOTHING_TO_MERGE');
  const sb = (await post('session', { sender: b, claim: P.newClaim(), signature: sigOf('demo-b') })).body.session; assert.equal((await post('balance', { session: sb })).body.balances[0].amount, '0.5', 'the recipient sees what arrived'); assert.equal((await post('proposal', { session: sb, job: send.body.job })).body.code, 'UNKNOWN_JOB');
});

test('the operator\'s spike (scripts/agent-private-spike.mjs) walks every step with a wallet that really signs: legacy, one signature, a fresh blockhash, the session from the memo', async () => {
  // The script is what goes to mainnet before the switch is set, so it must not be the untested part. Here it runs as its own process against the mock chain,
  // which confirms what is sent and gives the memo back the way a chain would. EMBER_NO_ENV_FILE keeps it away from any real .env.
  const run = (...args) => new Promise(resolve => { const child = spawn(process.execPath, ['scripts/agent-private-spike.mjs', ...args], { cwd: new URL('..', import.meta.url), env: { ...process.env, EMBER_NO_ENV_FILE: '1', EMBER_SPIKE_SETTLE_MS: '0' }, stdio: ['ignore', 'pipe', 'pipe'] }); let out = ''; child.stdout.on('data', d => { out += d; }); child.stderr.on('data', d => { out += d; }); child.on('exit', code => resolve({ code, out })); });
  const spike = name => Keypair.fromSeed(new Uint8Array(R.ringsDerive(`agent-private-spike:${name}`, 32))).publicKey.toBase58(); const main = spike('main'), peer = spike('peer'); await P.agentKeys(main); await P.agentKeys(peer);
  const sentBefore = M.state.sent.length; M.state.confirmSent = true; M.state.onSent = tx => { if (tx.instructions.some(i => i.programId.toBase58() === REGISTRY)) joinOnChain(tx.feePayer.toBase58()); /* a join that confirmed: the registry holds the record */ };
  try {
    const keys = await run('--keys', main); assert.equal(keys.code, 0, keys.out); assert.match(keys.out, /nullifier secret {2}[0-9a-f]{62}\n {2}viewing secret {4}[0-9a-f]{64}\n/); assert.ok(keys.out.includes(P.exportAgentSecrets(main).viewingSecretHex));
    const v0 = await run('--view'); assert.equal(v0.code, 0, v0.out); assert.ok(v0.out.includes(`spike main        ${main}`) && v0.out.includes(`spike peer        ${peer}`), v0.out); assert.equal((v0.out.match(/Ring record: no · private: not joined/g) || []).length, 2); assert.equal(M.state.sent.length, sentBefore, 'a view sends nothing');
    const funded = await run('--fund', '0.03'); assert.equal(funded.code, 0, funded.out); assert.match(funded.out, /funded spike main with 0\.030000 SOL · https:\/\/solscan\.io\/tx\//);
    const big = await run('--fund', '5'); assert.equal(big.code, 1); assert.match(big.out, /0\.1 SOL at most/);
    const dry = await run('--join', '--dry'); assert.equal(dry.code, 0, dry.out); assert.match(dry.out, /join of spike main \(rent 0\.00158688 SOL, permanent\): a legacy transaction of 462 bytes \(PayBox carries 1,232\), one signature/); assert.match(dry.out, /simulated: accepted, 310000 compute units/); assert.match(dry.out, /--dry: nothing was sent\./); assert.ok(!M.accounts.has(R.registryAddress(main).toBase58()), 'a dry run joins nothing');
    const n0 = M.state.sent.length; const join = await run('--join'); assert.equal(join.code, 0, join.out); assert.match(join.out, /confirmed · https:\/\/solscan\.io\/tx\//); assert.match(join.out, /session from this transaction's memo: opened, valid until 20/); assert.match(join.out, /spike main {8}\S+ · [\d.]+ SOL public · Ring record: ember · private: empty/); assert.equal(M.state.sent.length, n0 + 1);
    // what it sent is what PayBox would send: the proposal's bytes with a blockhash and ONE signature that verifies
    const wire = Buffer.from(M.state.sent.at(-1), 'base64'); assert.equal(wire.length, 462); assert.equal(wire[0], 1); const signed = Transaction.from(wire); assert.equal(signed.feePayer.toBase58(), main); assert.ok(signed.verifySignatures(), 'really signed by the spike wallet'); assert.equal(signed.recentBlockhash, M.blockhash, 'with the blockhash of the moment, not the SDK\'s');
    const jp = await run('--join', '--as', 'peer'); assert.equal(jp.code, 0, jp.out); assert.match(jp.out, /join of spike peer/); const twice = await run('--join'); assert.equal(twice.code, 1); assert.match(twice.out, /already joined the Ring through Ember.*\[ALREADY_JOINED\]/);
    const dep = await run('--deposit', '0.01'); assert.equal(dep.code, 0, dep.out); assert.match(dep.out, /deposit of 0\.01 SOL into spike main's private balance \(public\): a legacy transaction of 500 bytes/); assert.match(dep.out, /session from this transaction's memo: opened/);
    const un = await run('--unlock'); assert.equal(un.code, 0, un.out); assert.match(un.out, /unlock \(a memo and nothing else\): a legacy transaction of \d+ bytes/); assert.match(un.out, /session from this transaction's memo: opened/);
    // the mock's indexer holds no notes, so the wallet's sealed snapshot is given three; the script's own process opens it with the same seed
    const session = P.sessionToken(main).session; await fund(main, [20_000_000n, 10_000_000n, 5_000_000n]); await P.balanceView({ session });
    const send = await run('--send', '0.004'); assert.equal(send.code, 0, send.out); assert.match(send.out, /prepared in [\d.]+ s \(sync, proof, Ember's own simulation: accepted\); 1 note\(s\)/); assert.match(send.out, /the amount \(0\.004 SOL\) as bytes in the transaction: not there · the recipient: there \(public by design\)/); assert.match(send.out, /private transfer of 0\.004 SOL to \S+ \(the proposal would expire in 1[0-5]\d s\): a legacy transaction of 939 bytes/); assert.match(send.out, /confirmed · /);
    const sentWire = Buffer.from(M.state.sent.at(-1), 'base64'); assert.ok(Transaction.from(sentWire).verifySignatures() && sentWire.includes(bs58.decode(peer)) && !sentWire.includes(le64(4_000_000)), 'the private transfer that was broadcast: signed, to the peer, no amount');
    const wd = await run('--withdraw', 'max'); assert.equal(wd.code, 0, wd.out); assert.match(wd.out, /withdrawal of max SOL to the spike wallet itself \(public\) \(the proposal would expire in \d+ s\): a legacy transaction of 1083 bytes/); assert.match(wd.out, /3 note\(s\)/);
    const co = await run('--consolidate'); assert.equal(co.code, 0, co.out); assert.match(co.out, /merge of the spike wallet's notes, paid and signed by the wallet \(the proposal would expire in \d+ s\): a legacy transaction of 903 bytes/);
    const sweep = await run('--sweep'); assert.equal(sweep.code, 0, sweep.out); assert.match(sweep.out, /swept 0\.999995 SOL from spike main/); assert.match(sweep.out, /swept 0\.999995 SOL from spike peer/);
    const none = await run(); assert.equal(none.code, 0); assert.match(none.out, /nothing to do: --view \| --fund/);
    // one step per run, and never more than a small amount: a --view can never also be a --sweep
    const two = await run('--view', '--sweep'); assert.equal(two.code, 1); assert.match(two.out, /One step per run: --view and --sweep were both given\./); const huge = await run('--fund', '5', '--force'); assert.equal(huge.code, 1); assert.match(huge.out, /never moves more than 1 SOL, with or without --force/);
    // and when the chain says no, the script stops before anything is sent and says not to go live
    M.state.simulate = { err: { InstructionError: [2, { Custom: 7015 }] }, logs: ['Program log: no'], unitsConsumed: 5 }; const before = M.state.sent.length; const bad = await run('--deposit', '0.01'); assert.equal(bad.code, 1); assert.match(bad.out, /the chain's simulation REFUSES it/); assert.match(bad.out, /Do not switch EMBER_AGENT_PRIVATE on/); assert.equal(M.state.sent.length, before);
  } finally { M.state.confirmSent = false; M.state.onSent = null; M.state.simulate = { err: null, logs: [], unitsConsumed: 310_000 }; for (const w of [main, peer]) M.accounts.delete(R.registryAddress(w).toBase58()); P.forgetPrivateCaches(); }
});

test.after(async () => { await M.close(); fs.rmSync(tmp, { recursive: true, force: true }); });
