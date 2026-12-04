#!/usr/bin/env node
// 🕶 Private balances, end to end without a network or a coin: the BUNDLED PayBox plugin (paybox-plugin/dist/plugin.mjs), driven over
// stdio the way PayBox drives it, against the real routes (solana/agent-private-http.mjs), the real @heliuslabs/spr SDK, and a local mock of the
// Solana RPC, the Ring's indexer and the prover (tests/helpers/ring-mock.mjs). The unit file (tests/agent-private.test.mjs) proves the server's
// side; this one proves what the user's agent is actually handed:
//   · every private tool answers in the shape it declares, and a tool either always carries a proposal or never does;
//   · the plugin reads each transaction before it proposes it, and a REAL Ring transaction of every kind passes that reading;
//   · a transaction that is not what the answer says (another amount, another recipient, an undeclared transfer, another program, a second
//     signer, a versioned message) is refused by the plugin itself, in words, with no proposal.
// It "signs" nothing: where PayBox would sign and broadcast, the script puts the transaction's own memo on the mock chain as confirmed.
// Skips with a note when the bundle is not built (npm --prefix paybox-plugin run build).   node scripts/agent-private-test.mjs
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { Keypair, PublicKey, SystemProgram, Transaction, TransactionInstruction, TransactionMessage, VersionedTransaction } from '@solana/web3.js';
import { MintLayout, TOKEN_PROGRAM_ID, getAssociatedTokenAddressSync } from '@solana/spl-token';
import bs58 from 'bs58';

const root = fileURLToPath(new URL('../', import.meta.url)); process.chdir(root); /* the mock reads the SDK's files relative to the repo */
const bundle = path.join(root, 'paybox-plugin', 'dist', 'plugin.mjs');
if (!fs.existsSync(bundle)) { console.log('agent private test: paybox-plugin/dist/plugin.mjs is not built (npm --prefix paybox-plugin run build); skipped'); process.exit(0); }
const { startRingMock, registryRecord, parsedTransaction } = await import('../tests/helpers/ring-mock.mjs');
const M = await startRingMock(); const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ember-private-e2e-'));
const key = name => Keypair.fromSeed(createHash('sha256').update(name).digest()); const platform = key('platform');
Object.assign(process.env, { EMBER_AGENT_PRIVATE: '1', EMBER_RINGS_SEED: 'e'.repeat(64), EMBER_RINGS_RPC_URL: M.url, SOLANA_RPC_URL: M.url, SOLANA_PLATFORM_KEYPAIR: bs58.encode(platform.secretKey), SOLANA_LAUNCHES_FILE: path.join(tmp, 'solana-launches.json'), SOLANA_SEND_BLACKLIST: '' });
for (const k of ['EMBER_RINGS_SIM', 'EMBER_RINGS_LIVE', 'EMERGENCY_FEES_ENABLED', 'SOLANA_RPC_URLS', 'HELIUS_API_KEY', 'EMBER_RINGS_INDEXER_URL', 'EMBER_RINGS_PROVER_URL', 'EMBER_AGENT_PRIVATE_FEE_LAMPORTS', 'EMBER_AGENT_PRIVATE_FEE_WALLET', 'EMBER_AGENT_PRIVATE_MERGE', 'SOLANA_PRIORITY_FEE_MICROLAMPORTS', 'EMBER_AGENT_PRIVATE_PRIORITY_MICROLAMPORTS']) delete process.env[k];
const P = await import('../solana/agent-private.mjs'); const H = await import('../solana/agent-private-http.mjs'); const R = await import('../solana/rings.mjs'); const AT = await import('../solana/agent-tokens.mjs');
const spr = await import('@heliuslabs/spr'); const sprTx = await import('@heliuslabs/spr/transaction'); const sprAddresses = await import('@heliuslabs/spr/addresses'); const kit = await import('@solana/kit');
await spr.initializePoseidon();
const USDC = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v', WSOL = 'So11111111111111111111111111111111111111112';
const CB = 'ComputeBudget111111111111111111111111111111', MEMO = 'MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr', SYSTEM = '11111111111111111111111111111111', ATA = 'ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL', REGISTRY = R.REGISTRY_PROGRAM_ID, RING = R.RING_PROGRAM_ID;
P._deps.tokens = async () => ({ ...AT, pricesFor: async () => new Map([[WSOL, 150], [USDC, 1]]), namesFor: async mints => new Map(mints.filter(m => m === USDC).map(m => [m, { mint: USDC, symbol: 'USDC', decimals: 6 }])),
  quoteAny: async ({ amount, slippageBps }) => ({ venue: 'jupiter', quote: { amountIn: amount, amountOut: '74.5', minimumAmountOut: '72.26', priceImpactPct: 0.02, route: ['Meteora'], slippageBps, platformFeeBps: 0 }, warnings: [] }) });
AT._deps.jupSearch = async () => [];

// ---- the cast and the chain as the mock holds it
const user = key('e2e-user').publicKey.toBase58(), bob = key('e2e-bob').publicKey.toBase58(), nobody = key('e2e-nobody').publicKey.toBase58(), mallory = key('e2e-mallory').publicKey.toBase58();
const bobAddress = spr.ShieldedKeypair.fromKeypair(spr.SigningKey.fromEd25519Bytes(new Uint8Array(createHash('sha256').update('e2e-bob').digest()))).shieldedAddress();
{ const r = registryRecord(bob, bobAddress.nullifierPublicKey, bobAddress.viewingPublicKey.toBytes(), 0); M.accounts.set(r.pda, r.data); }
{ const mint = Buffer.alloc(MintLayout.span); MintLayout.encode({ mintAuthorityOption: 0, mintAuthority: PublicKey.default, supply: 10n ** 15n, decimals: 6, isInitialized: true, freezeAuthorityOption: 0, freezeAuthority: PublicKey.default }, mint); M.accounts.set(USDC, { data: mint.toString('base64'), owner: TOKEN_PROGRAM_ID.toBase58(), lamports: 1_461_600 });
  const reg = Buffer.alloc(48); reg[0] = 5; new PublicKey(USDC).toBuffer().copy(reg, 8); reg.writeBigUInt64LE(2n, 40); const at = await sprAddresses.getSplAssetRegistryAddress(kit.address(USDC)); M.accounts.set(String(typeof at === 'string' ? at : at[0]), { data: reg.toString('base64'), owner: RING });
  M.tokenBalances.set(getAssociatedTokenAddressSync(new PublicKey(USDC), new PublicKey(user), true).toBase58(), { amount: 250_000_000n, decimals: 6 }); }
let seq = 0; const fe = n => { const b = new Uint8Array(32); b[1] = 9; b[29] = (n >> 16) & 255; b[30] = (n >> 8) & 255; b[31] = n & 255; return b; };
/** What the indexer would hold after deposits: unspent notes of the wallet (a fresh Wallet object, so nothing is reserved). */
async function fund(wallet, amounts, { usdc = false } = {}) {
  const aw = await P._walletForTests(wallet); aw.state = new spr.Wallet({ identity: aw.address, ...(usdc ? { registry: new sprTx.AssetRegistry([[2n, kit.address(USDC)]]) } : {}) }); aw.syncedAtMs = 0;
  aw.state._replace({ utxos: amounts.map(amount => { const n = ++seq; return { utxo: new spr.Utxo({ owner: aw.address.signingPublicKey, asset: usdc ? kit.address(USDC) : spr.SOL_MINT, amount, blinding: fe(n), data: new spr.Data() }), outputContext: { hash: fe(100_000 + n), tree: aw.client.tree, leafIndex: BigInt(n) }, nullifier: fe(200_000 + n), spent: false }; }), transactions: [], nullifiers: new Set() }); P._jobs.clear(); P._resetBudgets();
}

// ---- Ember's routes on a local port, with a hook to answer something other than what was built (the plugin must notice)
let tamper = null; const hits = [];
const json = (res, status, obj, headers = {}) => { const out = tamper && status === 200 ? tamper(obj) : obj; res.writeHead(status, { 'content-type': 'application/json', ...headers }); res.end(JSON.stringify(out)); };
const readJson = req => new Promise(resolve => { let b = ''; req.on('data', c => { b += c; }); req.on('end', () => { try { resolve(JSON.parse(b || '{}')); } catch { resolve({}); } }); });
const ember = http.createServer(async (req, res) => { const url = new URL(req.url, 'http://x'); const p = url.pathname.replace(/^\/api\/solana/, ''); hits.push(`${req.method} ${p}`);
  try { if (!(await H.handlePrivate(req, res, p, url, { json, readJson, rate: () => {}, demo: false, configured: true, rows: [] }))) json(res, 404, { error: 'Route not found' }); } catch (e) { json(res, 500, { error: String(e?.message || e) }); } });
await new Promise(r => ember.listen(0, '127.0.0.1', r)); const EMBER_API = `http://127.0.0.1:${ember.address().port}`;

// ---- the plugin over stdio, as PayBox's runtime opens it (MCP 2026-07-28: no initialize, the claim in every request)
const child = spawn(process.execPath, [bundle], { env: { ...process.env, EMBER_API }, stdio: ['pipe', 'pipe', 'pipe'] });
let buf = ''; const waiters = new Map(); let id = 0; const stderr = []; let done = false;
const die = async m => { console.error(`AGENT PRIVATE TEST FAILED: ${m}\n${stderr.join('').slice(-600)}`); try { child.kill(); } catch {} ember.close(); await M.close(); process.exit(1); };
child.stdout.on('data', d => { buf += d.toString('utf8'); let i; while ((i = buf.indexOf('\n')) >= 0) { const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1); if (!line) continue; const j = JSON.parse(line); if (j.id !== undefined && waiters.has(j.id)) { waiters.get(j.id)(j); waiters.delete(j.id); } } });
child.stderr.on('data', d => stderr.push(d.toString('utf8'))); child.on('exit', code => { if (!done) die(`the plugin exited early (${code})`); });
const CLAIM = { 'io.modelcontextprotocol/protocolVersion': '2026-07-28', 'io.modelcontextprotocol/clientInfo': { name: 'agent-private-test', version: '1' }, 'io.modelcontextprotocol/clientCapabilities': {} };
const send = (method, params) => new Promise(resolve => { const n = ++id; waiters.set(n, resolve); setTimeout(() => { if (waiters.has(n)) die(`${method} took over 10 s (PayBox gives an operation ten)`); }, 10_000).unref(); child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: n, method, params: { ...params, _meta: CLAIM } })}\n`); });
const call = async (name, args) => { const r = await send('tools/call', { name, arguments: args }); if (r.error) await die(`${name}: ${JSON.stringify(r.error).slice(0, 300)}`); return r.result; };
let step = 0; const ok = (c, m) => { if (!c) throw new Error(m); console.log(`  ✅ ${++step}. ${m}`); };
const KEY = 'io.paybox/transactionProposal';
/** A proposal as PayBox requires it, read back with web3.js: legacy, at most 1,232 bytes, one empty signature slot, the sender the only signer and the payer. */
function proposal(r, what, sender) {
  if (r.isError) throw new Error(`${what}: ${r.content?.[0]?.text}`); const pr = r.structuredContent?.[KEY]; assert.ok(pr && pr.version === '1' && pr.kind === 'solana' && pr.chain === 'solana:mainnet' && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/.test(pr.expiresAt), `${what}: a Solana proposal`);
  const left = Date.parse(pr.expiresAt) - Date.now(); assert.ok(left > 20_000 && left <= 5 * 60_000, `${what}: expires in ${Math.round(left / 1000)} s`);
  const b64 = pr.transaction.transactionBase64; const bytes = Buffer.from(b64, 'base64'); assert.equal(bytes.toString('base64'), b64, `${what}: canonical base64`); assert.ok(bytes.length <= 1232, `${what}: ${bytes.length} bytes`); assert.equal(bytes[0], 1); assert.ok(bytes.subarray(1, 65).every(x => x === 0), `${what}: unsigned`); assert.equal(bytes[65] & 0x80, 0, `${what}: legacy`);
  const i = P.inspectLegacy(b64); assert.equal(i.feePayer, sender, `${what}: the wallet pays`); assert.deepEqual(i.signers, [sender], `${what}: the wallet is the only signer`); return { ...i, expiresAt: pr.expiresAt, left, wire: bytes };
}
/** What PayBox does next, as far as this script can go: the transaction "confirms", so its memo is on chain under a signature. */
function confirm(tx, sender) { const memos = tx.instructions.filter(x => x.program === MEMO).map(x => x.data.toString('utf8')); const signature = bs58.encode(randomBytes(64)); M.transactions.set(signature, parsedTransaction({ signers: [sender], memos, blockTime: Math.floor(Date.now() / 1000) - 2 })); return signature; }
const le64 = v => { const b = Buffer.alloc(8); b.writeBigUInt64LE(BigInt(v)); return b; };
const collect = async (job, session, sender = user) => { for (let i = 0; i < 6; i++) { const r = await call('ember_private_proposal', { sender, session, job }); if (r.isError && /Still preparing/.test(r.content[0].text)) { await new Promise(x => setTimeout(x, 300)); continue; } return r; } throw new Error('the job never became ready'); };

try {
  const list = await send('tools/list', {}); const tools = list.result?.tools || []; const priv = tools.filter(t => t.name.startsWith('ember_private_'));
  ok(tools.length === 48 && priv.length === 12 && list.result._meta?.['io.modelcontextprotocol/serverInfo']?.version === '1.5.0' /* 1.4.0: the five ember_parity_* tools joined the 39 of 1.3.0; 1.5.0: the four ember_basis_* tools; the private twelve are unchanged */, `the bundle is ${list.result._meta['io.modelcontextprotocol/serverInfo'].version} with ${tools.length} tools, ${priv.length} of them private`);
  const proposing = priv.filter(t => t.outputSchema?.properties?.[KEY]).map(t => t.name).sort();
  ok(proposing.join() === 'ember_private_deposit,ember_private_join,ember_private_proposal,ember_private_unlock' && priv.filter(t => t.outputSchema?.properties?.[KEY]).every(t => t.outputSchema.required.includes(KEY)), 'four private tools propose, and for them the proposal is a required part of the answer; the other eight never carry one');
  ok(priv.every(t => /chain|public|PUBLIC|session|private/i.test(t.description) && Buffer.byteLength(JSON.stringify(t.inputSchema)) + Buffer.byteLength(JSON.stringify(t.outputSchema)) < 64 * 1024), 'every private tool describes itself and stays inside the schema limit');

  // ---- status, join, session
  const st = await call('ember_private_status', { address: user }); ok(!st.isError && st.structuredContent.enabled && st.structuredContent.wallet.joined === 'none' && st.structuredContent.program === RING && /Private send: Public: the sender, the recipient, and how many notes were spent\. Private: the amount and the token\./.test(st.content[0].text) && /Nothing leaves the balance without a transaction the wallet signs/.test(st.content[0].text), 'status: open, the wallet has not joined, the visibility is spelled out');
  const j = await call('ember_private_join', { sender: user }); const jt = proposal(j, 'join', user); ok(jt.bytes === 462 && jt.programs.join() === [CB, CB, REGISTRY, REGISTRY, MEMO].join() && j.structuredContent.permanent === true && j.structuredContent.record === R.registryAddress(user).toBase58(), `join: a real registration, ${jt.bytes} bytes (register, merging on, the session memo), read and passed by the plugin`);
  const keys = await P.agentKeys(user); { const r = registryRecord(user, Buffer.from(keys.nullifierPublicKey, 'hex'), Buffer.from(keys.viewingPublicKey, 'hex')); M.accounts.set(r.pda, r.data); } /* the join confirmed */
  const early = await call('ember_private_session', { sender: user, claim: j.structuredContent.claim, signature: bs58.encode(randomBytes(64)) }); ok(early.isError && /not visible yet/.test(early.content[0].text), 'session: a signature the chain does not hold yet is "not visible yet", in words');
  const wrong = await call('ember_private_session', { sender: user, claim: 'A'.repeat(24), signature: confirm(jt, user) }); ok(wrong.isError && /does not carry this claim/.test(wrong.content[0].text), 'session: the signature without its claim opens nothing');
  const s = await call('ember_private_session', { sender: user, claim: j.structuredContent.claim, signature: confirm(jt, user) }); ok(!s.isError && P.sessionWallet(s.structuredContent.session) === user, 'session: the join\'s own memo opens the first session');
  const session = s.structuredContent.session;

  // ---- deposit (public), SOL and a token
  const d = await call('ember_private_deposit', { sender: user, token: 'SOL', amount: '0.25' }); const dt = proposal(d, 'deposit', user); ok(dt.bytes === 500 && dt.programs.join() === [CB, CB, RING, MEMO].join() && dt.instructions[2].data.includes(le64(250_000_000)) && /Public: the sender, the amount and the token/.test(d.content[0].text), `deposit: 0.25 SOL, ${dt.bytes} bytes; the plugin read the amount in the Ring instruction and it is the one it says`);
  const s2 = await call('ember_private_session', { sender: user, claim: d.structuredContent.claim, signature: confirm(dt, user) }); ok(!s2.isError && P.sessionWallet(s2.structuredContent.session) === user, 'a deposit opens a session too: no separate unlock');
  const du = await call('ember_private_deposit', { sender: user, token: 'USDC', amount: '12.5' }); const dut = proposal(du, 'USDC deposit', user); ok(dut.instructions[2].data.includes(le64(12_500_000)) && du.structuredContent.token.mint === USDC, 'deposit: 12.5 USDC, read and passed');
  const un = await call('ember_private_unlock', { sender: user }); const ut = proposal(un, 'unlock', user); ok(ut.programs.join() === MEMO && ut.instructions[0].data.toString('utf8') === un.structuredContent.memo && !ut.wire.includes(Buffer.from(un.structuredContent.claim)), 'unlock: one memo, the hash of the claim and never the claim');

  // ---- the balance, a private send, withdrawals, a merge
  await fund(user, [1_000_000_000n, 500_000_000n, 250_000_000n]);
  const b = await call('ember_private_balance', { session }); ok(!b.isError && b.structuredContent.balances[0].amount === '1.75' && b.structuredContent.balances[0].notes === 3 && /1\.75 SOL \(\$262\.50\) in 3 notes/.test(b.content[0].text), `balance: ${b.content[0].text.slice(0, 90)}…`);
  const snd = await call('ember_private_send', { sender: user, session, to: bob, amount: '1.2' }); ok(!snd.isError && snd.structuredContent.job && !(KEY in snd.structuredContent) && snd.structuredContent.next.tool === 'ember_private_proposal', 'send: a job, never a transaction');
  const sp = await collect(snd.structuredContent.job, session); const spt = proposal(sp, 'send', user);
  ok(spt.bytes === P.legacySize('transfer', 2) && spt.programs.join() === [CB, CB, RING].join() && spt.wire.includes(bs58.decode(bob)) && !spt.wire.includes(le64(1_200_000_000)) && sp.structuredContent.notesSpent === 2 && sp.structuredContent.simulated === true, `send: a real private transfer of 2 notes, ${spt.bytes} bytes; the recipient is in it, the amount is not; the plugin passed it`);
  ok(spt.left <= 150_000 && /^Private send of 1\.2 SOL/.test(sp.content[0].text) && /Private: the amount and the token/.test(sp.content[0].text) && /expires at/.test(sp.content[0].text), `send: the proposal lasts ${Math.round(spt.left / 1000)} s (the proof's window), and the words say what is hidden`);
  const out = await call('ember_private_send', { sender: user, session, to: nobody, amount: '0.1' }); ok(out.isError && /has no Ring record/.test(out.content[0].text) && /ember_private_withdraw/.test(out.content[0].text) && !out.structuredContent, 'send: an outsider is refused in full words (not cut at 240 characters), with the public alternative');
  await fund(user, [1_000_000_000n, 500_000_000n]);
  const w = await call('ember_private_withdraw', { sender: user, session, amount: 'max' }); const wp = await collect(w.structuredContent.job, session); const wt = proposal(wp, 'withdraw', user); ok(wt.bytes === P.legacySize('withdrawSol', 2) && wt.wire.includes(le64(1_500_000_000)) && wp.structuredContent.amount === '1.5' && wp.structuredContent.to === user && /Public: the sender, the recipient, the amount and the token/.test(wp.content[0].text), `withdraw: 1.5 SOL to the wallet, public and said so (${wt.bytes} bytes)`);
  await fund(user, [1_000_000_000n]); const wo = await call('ember_private_withdraw', { sender: user, session, to: nobody, amount: '0.4' }); const wop = await collect(wo.structuredContent.job, session); const wot = proposal(wop, 'withdraw to another', user); ok(wot.wire.includes(bs58.decode(nobody)) && wop.structuredContent.to === nobody, 'withdraw: to a wallet outside the Ring, a public payment out of the private balance');
  await fund(user, [30_000_000n, 5_000_000n], { usdc: true }); const wu = await call('ember_private_withdraw', { sender: user, session, to: nobody, token: 'USDC', amount: '35' }); const wup = await collect(wu.structuredContent.job, session); const wut = proposal(wup, 'USDC withdraw', user); ok(wut.programs.join() === [CB, CB, ATA, RING].join() && wut.bytes === P.legacySize('withdrawSpl', 2, { other: true }) && wut.bytes === 1223, `withdraw: 35 USDC to another wallet, the tightest transaction on offer (${wut.bytes} of 1,232 bytes), read and passed`);
  await fund(user, Array.from({ length: 9 }, (_, i) => 100_000_000n + BigInt(i))); const many = await call('ember_private_send', { sender: user, session, to: bob, amount: '0.85' }); ok(many.isError && /spread over 9 notes and one transaction spends 5\. Call ember_private_consolidate/.test(many.content[0].text) && /Right now one transaction can send 0\.400000026 SOL/.test(many.content[0].text), 'a balance spread over nine notes: the refusal names the tool that fixes it and what goes right now');
  const c = await call('ember_private_consolidate', { sender: user, session }); const cp = await collect(c.structuredContent.job, session); const ct = proposal(cp, 'consolidate', user); ok(ct.bytes === 1228 && cp.structuredContent.kind === 'consolidate' && cp.structuredContent.notesSpent === 8 && /^Merge 8 SOL notes/.test(cp.content[0].text), `consolidate: eight notes into one, ${ct.bytes} bytes, signed by the wallet alone`);

  // ---- Ember's fee, when the operator sets one: declared in the answer, read in the transaction
  process.env.EMBER_AGENT_PRIVATE_FEE_LAMPORTS = '200000'; await fund(user, [1_000_000_000n]);
  const f = await call('ember_private_send', { sender: user, session, to: bob, amount: '0.5' }); const fp = await collect(f.structuredContent.job, session); const ft = proposal(fp, 'send with a fee', user); ok(ft.programs.join() === [CB, CB, RING, SYSTEM].join() && fp.structuredContent.fee.lamports === 200_000 && fp.structuredContent.fee.to === platform.publicKey.toBase58() && /Ember's fee: 0\.0002 SOL/.test(fp.content[0].text), 'a fee: one System transfer of exactly the declared amount to the declared wallet, and the words say so');
  delete process.env.EMBER_AGENT_PRIVATE_FEE_LAMPORTS;

  // ---- the swap: honest about being public
  await fund(user, [1_000_000_000n]); const sw = await call('ember_private_swap', { sender: user, session, from: 'SOL', to: 'USDC', amount: '0.5' }); ok(!sw.isError && sw.structuredContent.plan.map(x => x.tool).join() === 'ember_private_proposal,ember_swap,ember_private_deposit' && /three PUBLIC transactions/.test(sw.content[0].text) && sw.structuredContent.warnings.some(x => /none is live yet/.test(x)), 'swap: three public steps, planned and said to be public');
  const swp = await collect(sw.structuredContent.job, session); proposal(swp, 'the swap\'s withdrawal', user); ok(swp.structuredContent.kind === 'withdraw' && swp.structuredContent.amount === '0.5', 'swap: its first step is the withdrawal of the amount');
  const h = await call('ember_private_history', { session }); ok(!h.isError && Array.isArray(h.structuredContent.rows), 'history answers in its declared shape');

  // ---- what the plugin refuses: the answer and the transaction must agree, in everything a Ring transaction says in the clear
  const refused = async (what, change, run, re) => { tamper = change; let r; try { r = await run(); } finally { tamper = null; } ok(r.isError === true && !r.structuredContent && /failed this plugin's check|nothing was proposed/.test(r.content[0].text) && re.test(r.content[0].text), `refused by the plugin: ${what} (${r.content[0].text.replace(/^Error: /, '').replace(/^the transaction Ember returned failed this plugin's check \(/, '').slice(0, 100)}…)`); };
  const wire = tx => tx.serialize({ requireAllSignatures: false, verifySignatures: false }).toString('base64'); const read = o => Transaction.from(Buffer.from(o.transactionBase64, 'base64'));
  const plain = (from, to, lamports) => { const tx = new Transaction({ feePayer: new PublicKey(from), recentBlockhash: M.blockhash }); tx.add(SystemProgram.transfer({ fromPubkey: new PublicKey(from), toPubkey: new PublicKey(to), lamports })); return wire(tx); };
  const withTransfer = (o, from, to, lamports) => { const tx = read(o); tx.add(SystemProgram.transfer({ fromPubkey: new PublicKey(from), toPubkey: new PublicKey(to), lamports })); return wire(tx); };
  /** The same transaction with one instruction of `program` changed by `fn(instruction)`: what a server that builds something else than it says would return. */
  const rewrite = (o, program, fn) => { const tx = read(o); const ix = tx.instructions.find(x => x.programId.toBase58() === program); fn(ix, tx); return wire(tx); };
  const pk = a => new PublicKey(a); const HEAD = 1 + 8 + 33 + 16; /* a transact's tag, expiry, viewing key and salt: the settlement count comes next */
  const sendJob = async amount => { await fund(user, [1_000_000_000n, 500_000_000n]); return (await call('ember_private_send', { sender: user, session, to: bob, amount })).structuredContent.job; }; const again = () => sendJob('0.7');
  const withdrawal = async (args, notes = [1_000_000_000n, 500_000_000n], usdc = false) => { await fund(user, notes, { usdc }); return (await call('ember_private_withdraw', { sender: user, session, ...args })).structuredContent.job; };
  const propose = job => () => call('ember_private_proposal', { sender: user, session, job }); let job;

  // the envelope
  job = await again(); await refused('a versioned transaction', o => { const legacy = read(o); const v0 = new VersionedTransaction(new TransactionMessage({ payerKey: pk(user), recentBlockhash: M.blockhash, instructions: legacy.instructions }).compileToV0Message()); return { ...o, transactionBase64: Buffer.from(v0.serialize()).toString('base64') }; }, propose(job), /versioned/);
  job = await again(); await refused('a transaction somebody else pays for', o => ({ ...o, transactionBase64: plain(mallory, nobody, 1) }), propose(job), /not paid and signed by the sender alone/);
  job = await again(); await refused('a transaction prepared for another wallet', o => ({ ...o, wallet: mallory }), propose(job), /for another wallet/);
  job = await again(); await refused('a job that calls itself something a job never is', o => ({ ...o, kind: 'join' }), propose(job), /a job is a send, a withdrawal or a merge/);
  job = await again(); await refused('a merge handed over as a send', o => ({ ...o, kind: 'consolidate' }), propose(job), /a consolidation is exactly one Ring merge/);
  // SOL moved on the side, and the priority fee
  job = await again(); await refused('a send that carries a transfer the answer does not declare', o => ({ ...o, transactionBase64: withTransfer(o, user, mallory, 1000) }), propose(job), /moves SOL with the System program, and the answer declares no fee/);
  job = await again(); await refused('a fee larger than the cap, even when it is declared', o => ({ ...o, fee: { lamports: 50_000_000, sol: '0.05', to: mallory }, transactionBase64: withTransfer(o, user, mallory, 50_000_000) }), propose(job), /never more than 5000000/);
  job = await again(); await refused('a priority fee of 70 SOL hidden behind a missing unit limit', o => { const tx = read(o); tx.instructions = tx.instructions.filter(x => !(x.programId.toBase58() === CB && x.data[0] === 2)); const price = tx.instructions.find(x => x.programId.toBase58() === CB); price.data = Buffer.concat([Buffer.from([3]), le64(50_000_000_000)]); return { ...o, transactionBase64: wire(tx) }; }, propose(job), /priority fee is over 0\.01 SOL/);
  job = await again(); await refused('a second unit price', o => { const tx = read(o); const price = tx.instructions.find(x => x.programId.toBase58() === CB && x.data[0] === 3); tx.instructions.splice(2, 0, price); return { ...o, transactionBase64: wire(tx) }; }, propose(job), /compute-budget instruction other than one unit limit and one unit price/);
  // a private send: nothing public settles, and every output is the sender's or the named recipient's
  job = await again(); await refused('a send whose answer names another recipient than the transaction pays', o => ({ ...o, to: mallory }), propose(job), /its outputs do not all belong to the sender or to the recipient/);
  job = await again(); await refused('a send "to" the System program', o => ({ ...o, to: SYSTEM }), propose(job), /its outputs do not all belong to the sender or to the recipient 11111111111111111111111111111111/);
  job = await again(); await refused('a send whose change goes to a third wallet', o => ({ ...o, transactionBase64: rewrite(o, RING, ix => { const d = ix.data; const at = HEAD + 1 + 2 + 1 + 32; assert.deepEqual([...d.subarray(HEAD, HEAD + 4), d[at], d[at + 1]], [0, 0, 0, 2, 1, 0], 'the layout this test edits: no settlement, no attached data, two outputs, the first owned by account 0'); ix.data = Buffer.concat([d.subarray(0, at), Buffer.from([0]), pk(mallory).toBuffer(), d.subarray(at + 2)]); }) }), propose(job), /its outputs do not all belong to the sender or to the recipient/);
  job = await again(); await refused('a send that also pulls 900 SOL out of the public balance', o => ({ ...o, transactionBase64: rewrite(o, RING, ix => { const d = ix.data; ix.data = Buffer.concat([d.subarray(0, HEAD), Buffer.from([1, 0]), le64(900_000_000_000), d.subarray(HEAD + 1)]); }) }), propose(job), /it moves 900000000000 raw units between the public and the private side, which a private send never does/);
  job = await withdrawal({ to: nobody, amount: '1.2' }); await refused('a public withdrawal to a stranger presented as a private send to a member', o => ({ ...o, kind: 'send', to: bob, transactionBase64: rewrite(o, RING, ix => { ix.keys.push({ pubkey: pk(bob), isSigner: false, isWritable: false }); }) }), propose(job), /it moves 1200000000 raw units between the public and the private side, which a private send never does/);
  // a withdrawal: one public settlement, of the stated amount and token, to the stated recipient
  job = await withdrawal({ to: nobody, amount: '1.2' }); await refused('a withdrawal to a stranger while the answer says it goes to the wallet itself', o => ({ ...o, to: user }), propose(job), /the SOL is not withdrawn to /);
  job = await withdrawal({ amount: '1.2' }); await refused('a withdrawal of another amount than the answer states', o => ({ ...o, amount: '0.2' }), propose(job), /its public settlement is not one withdrawal of 200000000 raw units of SOL/);
  job = await sendJob('0.7'); await refused('a private send handed over as a withdrawal', o => ({ ...o, kind: 'withdraw', to: user }), propose(job), /its public settlement is not one withdrawal/);
  job = await withdrawal({ to: nobody, token: 'USDC', amount: '35' }, [30_000_000n, 5_000_000n], true); await refused('a token withdrawal whose token account is created for somebody else', o => ({ ...o, transactionBase64: rewrite(o, ATA, ix => { ix.keys[2] = { pubkey: pk(mallory), isSigner: false, isWritable: false }; }) }), propose(job), /the tokens are not withdrawn to the token account of /);
  job = await withdrawal({ to: nobody, token: 'USDC', amount: '35' }, [30_000_000n, 5_000_000n], true); await refused('a token withdrawal of another token than the answer states', o => ({ ...o, token: { ...o.token, mint: mallory } }), propose(job), /the withdrawal is of the token EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v, not of /);
  job = await withdrawal({ amount: '0.4' }); await refused('a SOL withdrawal that also creates a token account for a stranger', o => { const tx = read(o); tx.add(new TransactionInstruction({ programId: pk(ATA), keys: [user, mallory, mallory, USDC, SYSTEM, TOKEN_PROGRAM_ID.toBase58()].map((a, i) => ({ pubkey: pk(a), isSigner: i === 0, isWritable: i < 2 })), data: Buffer.from([1]) })); return { ...o, transactionBase64: wire(tx) }; }, propose(job), /the SOL is not withdrawn to /);
  // a deposit: the amount and the token that were ASKED FOR
  const dep = (args = {}) => () => call('ember_private_deposit', { sender: user, amount: '0.25', ...args });
  await refused('an answer for another amount than was asked for', o => ({ ...o, amount: '0.01' }), dep(), /a deposit of 0\.25 was asked for and the answer is for 0\.01/);
  const other = await P.prepareDeposit({ sender: user, amount: '0.5' }); await refused('a transaction that deposits twice what was asked for', o => ({ ...o, transactionBase64: other.transactionBase64 }), dep(), /it deposits 500000000 raw units of SOL; 250000000 of SOL was asked for/);
  await refused('a "deposit" that is a plain SOL transfer to somebody', o => ({ ...o, transactionBase64: plain(user, mallory, 250_000_000) }), dep(), /calls 11111111111111111111111111111111, which a deposit transaction never does/);
  await refused('a deposit taken from another wallet\'s account', o => ({ ...o, transactionBase64: rewrite(o, RING, ix => { ix.keys[4] = { pubkey: pk(mallory), isSigner: false, isWritable: true }; }) }), dep(), /the SOL deposit does not go into the Ring's SOL vault/);
  await refused('USDC asked for by its mint, another token answered', o => ({ ...o, token: { ...o.token, mint: mallory } }), dep({ token: USDC, amount: '12.5' }), /a deposit of the token EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v was asked for and the answer is for /);
  await refused('USDC asked for by name, another token\'s account in the transaction', o => ({ ...o, transactionBase64: rewrite(o, RING, ix => { ix.keys[4] = { pubkey: pk(mallory), isSigner: false, isWritable: false }; }) }), dep({ token: 'USDC', amount: '12.5' }), /the deposit is of the token \S+, not of EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v/);
  await refused('SOL asked for, a token answered', o => ({ ...o, token: { symbol: 'USDC', mint: USDC, decimals: 6, program: 'spl' } }), dep(), /a deposit of SOL was asked for and the answer is for USDC/);
  await refused('a real transaction passed off as a demo', o => ({ ...o, demo: true }), dep(), /calls \S+, which a demo transaction never does/);
  // a join: the registry's two instructions for the sender, and nothing else
  await refused('a join that also moves SOL', o => ({ ...o, transactionBase64: withTransfer(o, mallory, nobody, 1_000_000) }), () => call('ember_private_join', { sender: mallory }), /calls 11111111111111111111111111111111, which a join transaction never does/);
  await refused('a join that needs a second signature', o => ({ ...o, transactionBase64: withTransfer(o, nobody, mallory, 1) }), () => call('ember_private_join', { sender: mallory }), /needs 2 signatures; PayBox signs exactly one/);
  await refused('a join that switches merging off instead of on', o => { const tx = read(o); tx.instructions.filter(x => x.programId.toBase58() === REGISTRY)[1].data = Buffer.from([1, 0]); return { ...o, transactionBase64: wire(tx) }; }, () => call('ember_private_join', { sender: mallory }), /a join is the registry's register and its merge setting/);
  await refused('a join with a third registry instruction', o => { const tx = read(o); tx.instructions.splice(3, 0, tx.instructions.filter(x => x.programId.toBase58() === REGISTRY)[1]); return { ...o, transactionBase64: wire(tx) }; }, () => call('ember_private_join', { sender: mallory }), /a join is the registry's register and its merge setting/);
  await refused('an unlock whose memo is not a session memo', o => { const tx = read(o); tx.instructions[0].data = Buffer.from('send all my money'); return { ...o, transactionBase64: wire(tx) }; }, () => call('ember_private_unlock', { sender: user }), /its memo is not a session memo/);
  // and the untouched answers of the same calls are proposed
  job = await again(); const good = await call('ember_private_proposal', { sender: user, session, job }); proposal(good, 'the same send, untouched', user); ok(good.structuredContent.amount === '0.7', 'and the untouched answers of the same calls are proposed');
  job = await again(); const first = await call('ember_private_proposal', { sender: user, session, job }); const second = await call('ember_private_send', { sender: user, session, to: bob, amount: '0.7' }); ok(second.structuredContent.job === job && second.structuredContent.repeated === true && /SAME transaction already handed over/.test(second.content[0].text) && (await call('ember_private_proposal', { sender: user, session, job })).structuredContent[KEY].transaction.transactionBase64 === first.structuredContent[KEY].transaction.transactionBase64, 'a retry of the same send is the same transaction, and the tool says so: it can only land once');

  // ---- nothing here went anywhere but Ember's private routes, and nothing was sent to the chain
  ok(hits.every(x => /^(GET \/agent\/private|POST \/agent\/private\/(join|unlock|session|balance|history|deposit|send|withdraw|consolidate|swap|proposal))$/.test(x)) && M.state.sent.length === 0, `the plugin made ${hits.length} calls, all to Ember's private routes; nothing was broadcast`);
  done = true; child.kill(); ember.close(); await M.close(); fs.rmSync(tmp, { recursive: true, force: true });
  console.log(`agent private test: ${step} checks passed (the bundled plugin, the real routes and SDK, a mock chain)`); process.exit(0);
} catch (e) { await die(String(e?.stack || e)); }
