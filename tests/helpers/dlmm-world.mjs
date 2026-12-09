// A little world for the DLMM Pro launch engine: Ember's own LiteSVM bank (tests/helpers/pro-svm.mjs: Meteora's dlmm-pro and access-registry
// binaries, a real @solana/web3.js Connection, every transaction executed by the program itself) with Metaplex's token-metadata program
// beside them (a classic coin's record), and the engine's dependencies pointed at all of it. No validator, no network. The binaries are not
// in this repository: `npm run pro:fixture` and `npm run block0:fixture` fetch them, and every test that needs them skips itself otherwise.
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { fileURLToPath } from 'node:url';
import { SystemProgram } from '@solana/web3.js';
import { MINT_SIZE, TOKEN_PROGRAM_ID, createInitializeMint2Instruction, createAssociatedTokenAccountIdempotentInstruction, createMintToInstruction } from '@solana/spl-token';
import { startSvm, svmMissing as proMissing, Keypair, PublicKey, Transaction, NATIVE_MINT, BN, getAssociatedTokenAddressSync } from './pro-svm.mjs';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
export const METAPLEX = 'metaqbxxUerdq28cj1RbAWkYQm3ybzjb6a8bt518x1s';
const METAPLEX_SO = path.resolve(process.env.EMBER_BLOCK0_FIXTURES || path.join(ROOT, '.cache', 'block0-svm', 'fixtures'), 'metaplex.so');
export const SOL = NATIVE_MINT.toBase58();
export const SUPPLY = 1_000_000_000n * 1_000_000n;
/** '' when the world can be started here, else why not (what the skipped tests print). */
export function worldMissing() { const why = proMissing(); if (why) return why; return fs.existsSync(METAPLEX_SO) ? '' : `metaplex.so is not in ${path.dirname(METAPLEX_SO)} (npm run block0:fixture)`; }

export async function dlmmWorld() {
  const B = startSvm(); B.svm.addProgramFromFile({ toBytes: () => new PublicKey(METAPLEX).toBytes() }, METAPLEX_SO);
  const P = await import('../../solana/dlmmpro.mjs'); const X = await import('../../solana/dlmm-chain.mjs'); const L = await import('../../solana/dlmm-launch.mjs'); const C = await import('../../solana/dlmm-curve.mjs'); const E = await import('../../solana/dlmm-engine.mjs');
  const platform = Keypair.generate(), creator = Keypair.generate(), alice = Keypair.generate(), bob = Keypair.generate(), vault = Keypair.generate(); for (const w of [platform, creator, alice, bob]) B.fund(w.publicKey, 2000);
  P._deps.conn = () => B.connection; P._deps.platform = () => platform; P._deps.send = B.send; P._deps.now = () => B.now(); P._deps.history = () => [B.connection]; X.forgetPairSupport();
  const marks = {}; E._hooks.patch = () => {}; E._hooks.state = marks; const S = await P.SDK();
  const slot = () => Number(B.svm.getClock().slot); const warpTo = s => { if (BigInt(s) > B.svm.getClock().slot) { B.svm.warpToSlot(BigInt(s)); B.svm.expireBlockhash(); } };
  const coins = (mint, owner, program) => B.tokenOf(X.ataOf(mint, owner?.publicKey ?? owner, program))?.amount ?? 0n;
  const raw = async (tx, signers) => { tx.feePayer = signers[0].publicKey; tx.recentBlockhash = B.svm.latestBlockhash(); tx.sign(...signers); return B.connection.sendRawTransaction(tx.serialize(), { skipPreflight: true }); };
  /** Another pair token: a classic SPL mint with 6 decimals, some of it with the platform (the holder proof a pool's payer owes) and with the traders. `badge`: whitelist it in Meteora's access registry, as their operators do. */
  async function newQuote({ badge = true, decimals = 6 } = {}) {
    const m = Keypair.generate(); const tx = new Transaction().add(SystemProgram.createAccount({ fromPubkey: alice.publicKey, newAccountPubkey: m.publicKey, space: MINT_SIZE, lamports: await B.connection.getMinimumBalanceForRentExemption(MINT_SIZE), programId: TOKEN_PROGRAM_ID }), createInitializeMint2Instruction(m.publicKey, decimals, alice.publicKey, null));
    for (const [w, n] of [[platform, 1_000_000n], [alice, 10n ** 15n], [bob, 10n ** 15n]]) { const a = getAssociatedTokenAddressSync(m.publicKey, w.publicKey); tx.add(createAssociatedTokenAccountIdempotentInstruction(alice.publicKey, a, w.publicKey, m.publicKey), createMintToInstruction(m.publicKey, a, alice.publicKey, n)); }
    await raw(tx, [alice, m]);
    if (badge) { const reg = S.createAccessRegistryProgram(B.connection); const operator = S.deriveOperator(platform.publicKey, S.ACCESS_REGISTRY_PROGRAM_ID);
      if (!(await B.connection.getAccountInfo(operator))) await B.send(await reg.methods.createOperatorAccount(new BN(1)).accountsPartial({ operator, whitelistedAddress: platform.publicKey, signer: platform.publicKey, payer: platform.publicKey }).transaction(), [platform]);
      await B.send(await reg.methods.createTokenBadge(0).accountsPartial({ tokenBadge: S.deriveTokenBadge(m.publicKey), tokenMint: m.publicKey, operator, signer: platform.publicKey, payer: platform.publicKey }).transaction(), [platform]); X.forgetPairSupport(); }
    return m.publicKey.toBase58();
  }
  /** Launch a coin as the engine does: the creator's transaction, then the platform's part. Returns the record `l` (what a launch row carries) and what it cost. */
  async function launch({ symbol = 'TEST', quoteMint = SOL, quoteDecimals = 9, quoteUsd = 150, feeBps = 200, graduateUsd = 35_000, weights = null, tollBps = 0, bagPct = 0, addons = { block0: true }, open = true, extra = {} } = {}) {
    const mint = Keypair.generate(); const bagRaw = SUPPLY * BigInt(Math.round(bagPct * 100)) / 10_000n;
    const built = await L.buildLaunch({ creator: creator.publicKey, mint: mint.publicKey, name: `${symbol} coin`, symbol, uri: 'https://ember.example/api/meta/abcdefghijklmnopqrstuvwxyz.json', quoteMint, quoteDecimals, quoteUsd, feeBps, graduateUsd, openUsd: 4000, supplyRaw: SUPPLY, bagRaw, migrationFeeBps: 1000, weights, addons, tollBps });
    const before = { creator: B.lamports(creator.publicKey), platform: B.lamports(platform.publicKey) }; const bytes = (() => { const t = new Transaction().add(...built.tx.instructions); t.feePayer = creator.publicKey; t.recentBlockhash = B.svm.latestBlockhash(); return t.serialize({ requireAllSignatures: false, verifySignatures: false }).length; })();
    const signature = await raw(built.tx, [creator, mint]); const paidIn = B.lamports(platform.publicKey) - before.platform;
    const l = { symbol, name: `${symbol} coin`, engine: 'dlmm', mint: mint.publicKey.toBase58(), pool: built.pool, config: '', quoteMint, quoteTicker: quoteMint === SOL ? 'SOL' : 'PAIR', quoteDecimals, feeBps, creatorWallet: creator.publicKey.toBase58(), signature, createdAt: B.now(), block0: { on: Boolean(addons.block0) }, shield: addons.shield || null, volatilityFee: Boolean(addons.volatilityFee), toll: tollBps ? { bps: tollBps } : null, baseProgram: built.baseProgram, dlmm: built.dlmm, ...extra };
    const out = { l, built, bytes, creatorPaid: before.creator - B.lamports(creator.publicKey), paidIn };
    if (open) { const p0 = B.lamports(platform.publicKey); const n0 = B.sent.length; out.opened = await L.completeLaunch(l, { save: patch => Object.assign(l.dlmm, patch) }); out.platformSpent = p0 - B.lamports(platform.publicKey); out.txs = B.sent.slice(n0); out.a = await X.addressesOf(l); }
    return out;
  }
  /** A trade through the engine, as dbc.mjs sends one: quote, then the swap with the trader's own pair account as the referral account (Cashback). */
  async function trade(l, who, amount, { sell = false, referral = undefined } = {}) {
    const q = await E.quoteSwap(l, { amountIn: String(amount), swapBaseForQuote: sell, owner: who.publicKey.toBase58() }); const a = await X.addressesOf(l);
    const tx = await E.swapTx(l, { owner: who.publicKey, amountIn: String(amount), minimumAmountOut: q.minimumAmountOut, swapBaseForQuote: sell, referralTokenAccount: referral === undefined ? X.ataOf(a.y, who.publicKey, a.yProgram) : referral, fill: q.fill });
    const signature = await B.send(tx, [who]); return { q, signature };
  }
  /** Buy until the pool's flag says the target is reached; returns the number of buys. */
  async function buyToTarget(l, { parts = 5, buyers = [alice, bob] } = {}) { const plan = E.planOf(l); const a = await X.addressesOf(l); const chunk = BigInt(Math.ceil(Number(plan.thresholdRaw) / (1 - Number(l.feeBps) / 10_000) / parts)) + 1_000n; let n = 0; while (!(await X.readPool(a.pool)).gate.reachedTarget && n < parts * 3) { await trade(l, buyers[n % buyers.length], chunk + BigInt(n)); n++; } return n; }
  const cleanup = () => { P._deps.conn = null; P._deps.platform = null; P._deps.send = null; P._deps.now = null; P._deps.history = null; P._deps.launchSigner = null; E._hooks.patch = null; E._hooks.state = null; };
  return { B, P, X, L, C, E, S, platform, creator, alice, bob, vault, marks, slot, warpTo, coins, raw, newQuote, launch, trade, buyToTarget, cleanup };
}
/** The same bank answering over HTTP, for the code that reads SOLANA_RPC_URL (dbc.mjs itself: prepareLaunch, submitLaunch, the keeper). */
export function serve(B) {
  return new Promise(resolve => { const server = http.createServer((req, res) => { let body = ''; req.on('data', d => { body += d; }); req.on('end', async () => { const one = async r => ({ ...(await B.connection._rpcRequest(r.method, r.params || [])), id: r.id }); let out; try { const j = JSON.parse(body); out = Array.isArray(j) ? await Promise.all(j.map(one)) : await one(j); } catch (e) { out = { jsonrpc: '2.0', id: null, error: { code: -32000, message: String(e?.message || e) } }; } res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify(out)); }); });
    server.listen(0, '127.0.0.1', () => resolve({ url: `http://127.0.0.1:${server.address().port}`, close: () => new Promise(r => { server.closeAllConnections?.(); server.close(() => r()); }) })); });
}
export { Keypair, PublicKey, Transaction, BN };
