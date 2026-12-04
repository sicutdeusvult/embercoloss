// A Solana JSON-RPC endpoint served from LiteSVM, so the Pro modules run against Meteora's REAL program binary: a real @solana/web3.js
// Connection, Meteora's own SDK, Ember's own engine, and a local bank that executes dlmm-pro 0.1.0 as Meteora's SDK repository ships it (the
// fixture its own tests run on; it is not a dump of the account deployed on mainnet, and nothing here claims the two are the same build).
// No validator, no network. Neither LiteSVM (a native add-on, Linux and macOS only) nor the program binary (Meteora's, not MIT) lives in this
// repository: `npm run pro:fixture` fetches both into .cache/pro-svm, and every test that needs them skips itself when they are not there.
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { Connection, PublicKey, Transaction, VersionedTransaction, TransactionMessage, Keypair, LAMPORTS_PER_SOL, SystemProgram, ComputeBudgetProgram } from '@solana/web3.js';
import { MINT_SIZE, TOKEN_PROGRAM_ID, NATIVE_MINT, createInitializeMint2Instruction, createAssociatedTokenAccountIdempotentInstruction, createMintToInstruction, createTransferInstruction, getAssociatedTokenAddressSync } from '@solana/spl-token';
import bs58 from 'bs58';
import BN from 'bn.js';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
export const SVM_DIR = path.resolve(process.env.EMBER_PRO_SVM_DIR || path.join(ROOT, '.cache', 'pro-svm'));
export const FIXTURES = path.resolve(process.env.EMBER_PRO_FIXTURES || path.join(SVM_DIR, 'fixtures'));
export const DLMM_PRO = 'dPro1D5wiqnGMH8vMDG23jh35btTHoWdyqXjqkqxe8n', ACCESS_REGISTRY = 'regUFehW9oycnaV2auYyfqyYjKG1W1uLNT7rtUeemQr';
let lite = null;
/** '' when the bank can be started here, else why not (what the skipped tests print). */
export function svmMissing() {
  for (const f of ['dlmm_pro.so', 'access_registry.so']) if (!fs.existsSync(path.join(FIXTURES, f))) return `${f} is not in ${FIXTURES} (npm run pro:fixture)`;
  try { lite ||= createRequire(path.join(SVM_DIR, 'package.json'))('litesvm'); return ''; } catch (e) { return `litesvm is not installed in ${SVM_DIR} (npm run pro:fixture): ${String(e?.message || e).split('\n')[0].slice(0, 120)}`; }
}
/** On x86_64 the SBF JIT leaves the x87 register stack dirty and V8's float `%` (fprem) then returns NaN once. That one NaN is burned here, after
 *  every program execution, so that it never lands inside bn.js (Meteora runs its own LiteSVM tests on ARM for the same reason). */
let seed = 9551616.5;
export function scrub() { let acc = 0; for (let i = 0; i < 8; i++) acc = (67108864.25 * (acc || 1) + seed + i) % 10000000.5; seed = 9551616.5 + (Number.isFinite(acc) ? acc % 3 : 0); return acc; }
const TOKEN_PROGRAMS = new Set(['TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA', 'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb']);

export function startSvm({ now = 1_794_600_000 } = {}) {
  const why = svmMissing(); if (why) throw new Error(why); const { LiteSVM, FailedTransactionMetadata, Clock } = lite;
  const svm = new LiteSVM().withNativeMints().withTransactionHistory(8192n); const key = a => ({ toBytes: () => new PublicKey(a).toBytes() });
  svm.addProgramFromFile(key(DLMM_PRO), path.join(FIXTURES, 'dlmm_pro.so')); svm.addProgramFromFile(key(ACCESS_REGISTRY), path.join(FIXTURES, 'access_registry.so'));
  { const c = svm.getClock(); svm.setClock(new Clock(c.slot, c.epochStartTimestamp, c.epoch, c.leaderScheduleEpoch, BigInt(now))); }
  const history = new Map(); const order = []; const unserved = new Set(); const sent = [];
  const raw = address => svm.getAccount(key(address));
  const acct = address => { const a = raw(address); if (!a) return null; const data = Buffer.from(a.data); return { lamports: Number(a.lamports), owner: new PublicKey(a.owner.toBytes ? a.owner.toBytes() : a.owner).toBase58(), data: [data.toString('base64'), 'base64'], executable: a.executable, rentEpoch: 0, space: data.length }; };
  const tokenOf = address => { const a = acct(address); if (!a || !TOKEN_PROGRAMS.has(a.owner) || a.space < 165) return null; const d = Buffer.from(a.data[0], 'base64'); if (a.space > 165 && d[165] !== 2) return null; return { mint: new PublicKey(d.subarray(0, 32)).toBase58(), owner: new PublicKey(d.subarray(32, 64)).toBase58(), amount: d.readBigUInt64LE(64), programId: a.owner }; };
  const decimalsOf = mint => { const a = acct(mint); return a ? Buffer.from(a.data[0], 'base64')[44] : 0; };
  const slot = () => Number(svm.getClock().slot); const lamports = address => Number(svm.getBalance(key(address)) ?? 0n);
  const parse = b64 => { const bytes = Buffer.from(b64, 'base64'); const v = VersionedTransaction.deserialize(bytes); return { v, legacy: v.version === 'legacy', keys: v.message.staticAccountKeys.map(k => k.toBase58()), sig: bs58.encode(v.signatures[0]), bytes }; };
  const snapshot = keys => ({ lamports: keys.map(lamports), tokens: keys.map((k, i) => { const t = tokenOf(k); if (!t) return null; const dec = decimalsOf(t.mint); return { accountIndex: i, mint: t.mint, owner: t.owner, programId: t.programId, uiTokenAmount: { amount: t.amount.toString(), decimals: dec, uiAmount: Number(t.amount) / 10 ** dec, uiAmountString: String(Number(t.amount) / 10 ** dec) } }; }).filter(Boolean) });
  const plain = v => JSON.parse(JSON.stringify(v, (k, x) => (typeof x === 'bigint' ? Number(x) : x)) ?? 'null');
  const errOf = r => { let e; try { e = r.err(); } catch { return 'failed'; } const text = String(e?.toString?.() ?? e); const m = text.match(/InstructionError\((\d+),\s*Custom\((\d+)\)\)/) || String(r.toString?.() || '').match(/InstructionError\((\d+),\s*Custom\((\d+)\)\)/); return m ? { InstructionError: [Number(m[1]), { Custom: Number(m[2]) }] } : (plain(e) ?? text); };
  const logsOf = r => { try { return r.meta().logs(); } catch { try { return r.logs(); } catch { return []; } } };

  function respond({ id, method, params = [] }) {
    const ok = result => ({ jsonrpc: '2.0', id, result }); const context = { slot: slot() };
    switch (method) {
      case 'getAccountInfo': return ok({ context, value: acct(params[0]) });
      case 'getMultipleAccounts': return ok({ context, value: params[0].map(acct) });
      case 'getLatestBlockhash': return ok({ context, value: { blockhash: svm.latestBlockhash(), lastValidBlockHeight: slot() + 150 } });
      case 'getBalance': return ok({ context, value: lamports(params[0]) });
      case 'getMinimumBalanceForRentExemption': return ok(Number(svm.minimumBalanceForRentExemption(BigInt(params[0]))));
      case 'getSlot': case 'getBlockHeight': return ok(slot());
      case 'getEpochInfo': return ok({ epoch: Number(svm.getClock().epoch), slotIndex: 0, slotsInEpoch: 432000, absoluteSlot: slot(), blockHeight: slot() });
      case 'getBlockTime': return ok(Number(svm.getClock().unixTimestamp));
      case 'getTokenAccountBalance': { const t = tokenOf(params[0]); if (!t) return { jsonrpc: '2.0', id, error: { code: -32602, message: 'Invalid param: could not find account' } }; const dec = decimalsOf(t.mint); return ok({ context, value: { amount: t.amount.toString(), decimals: dec, uiAmount: Number(t.amount) / 10 ** dec, uiAmountString: String(Number(t.amount) / 10 ** dec) } }); }
      case 'getTokenSupply': { const a = acct(params[0]); if (!a) return { jsonrpc: '2.0', id, error: { code: -32602, message: 'Invalid param: could not find mint' } }; const d = Buffer.from(a.data[0], 'base64'); const amount = d.readBigUInt64LE(36); return ok({ context, value: { amount: amount.toString(), decimals: d[44], uiAmount: Number(amount) / 10 ** d[44], uiAmountString: String(Number(amount) / 10 ** d[44]) } }); }
      case 'getTokenAccountsByOwner': { const owner = params[0]; const program = params[1]?.programId; const out = []; for (const a of known) { const t = tokenOf(a); if (t && t.owner === owner && (!program || t.programId === program) && (!params[1]?.mint || t.mint === params[1].mint)) out.push({ pubkey: a, account: acct(a) }); } return ok({ context, value: out }); }
      case 'simulateTransaction': {
        const { v, legacy } = parse(params[0]); v.message.recentBlockhash = svm.latestBlockhash(); const bytes = v.serialize(); svm.withSigverify(false); let r; try { r = legacy ? svm.inner.simulateLegacyTransaction(bytes) : svm.inner.simulateVersionedTransaction(bytes); } finally { svm.withSigverify(true); } scrub();
        if (r instanceof FailedTransactionMetadata) return ok({ context, value: { err: errOf(r), logs: logsOf(r), unitsConsumed: Number(r.meta().computeUnitsConsumed()), accounts: null } });
        const info = new lite.SimulatedTransactionInfo(r); const wanted = params[1]?.accounts?.addresses || []; const post = new Map(info.postAccounts().map(([k, a]) => [new PublicKey(k.toBytes()).toBase58(), a]));
        const get = (o, k) => (typeof o[k] === 'function' ? o[k]() : o[k]); const bytesOf = o => (o?.toBytes ? o.toBytes() : o);
        const accounts = wanted.map(a => { const p = post.get(a); if (!p) return acct(a); const data = Buffer.from(get(p, 'data')); return { lamports: Number(get(p, 'lamports')), owner: new PublicKey(bytesOf(get(p, 'owner'))).toBase58(), data: [data.toString('base64'), 'base64'], executable: Boolean(get(p, 'executable')), rentEpoch: 0, space: data.length }; });
        return ok({ context, value: { err: null, logs: info.meta().logs(), unitsConsumed: Number(info.meta().computeUnitsConsumed()), accounts: wanted.length ? accounts : null } });
      }
      case 'sendTransaction': {
        const { legacy, keys, sig, bytes } = parse(params[0]); for (const k of keys) known.add(k); const pre = snapshot(keys); const r = legacy ? svm.inner.sendLegacyTransaction(bytes) : svm.inner.sendVersionedTransaction(bytes); scrub(); svm.expireBlockhash();
        if (r instanceof FailedTransactionMetadata) { /* the bank charged its fee. With `keepFailed` it also stays on record as a transaction that landed and failed, which is what a chain does with one that passed its preflight */
          if (keepFailed) { const c = svm.getClock(); svm.warpToSlot(c.slot + 1n); history.set(sig, { slot: slot(), blockTime: Number(c.unixTimestamp), keys, pre, post: snapshot(keys), logs: logsOf(r), units: 0, bytes: bytes.length, err: errOf(r) }); order.push(sig); }
          return { jsonrpc: '2.0', id, error: { code: -32002, message: `Transaction simulation failed: ${String(r.toString()).slice(0, 200)}`, data: { err: errOf(r), logs: logsOf(r), unitsConsumed: 0 } } }; }
        const post = snapshot(keys); const c = svm.getClock(); svm.warpToSlot(c.slot + 1n);
        history.set(sig, { slot: slot(), blockTime: Number(c.unixTimestamp), keys, pre, post, logs: r.logs(), units: Number(r.computeUnitsConsumed()), bytes: bytes.length }); order.push(sig); sent.push({ sig, bytes: bytes.length, units: Number(r.computeUnitsConsumed()) });
        return ok(sig);
      }
      case 'getSignaturesForAddress': { if (hideAll) return ok([]); const lim = Number(params[1]?.limit || 1000); return ok([...order].reverse().filter(s => !hidden.has(s) && history.get(s).keys.includes(params[0])).slice(0, lim).map(s => ({ signature: s, slot: history.get(s).slot, err: history.get(s).err || null, memo: null, blockTime: history.get(s).blockTime, confirmationStatus: 'finalized' }))); }
      case 'getSignatureStatuses': if (noStatus) return ok({ context, value: params[0].map(() => null) }); /* a node that keeps no history: "nothing" for every signature, landed or not */ return ok({ context, value: params[0].map(s => { const h = history.get(s); return h ? { slot: h.slot, confirmations: null, err: h.err || null, status: h.err ? { Err: h.err } : { Ok: null }, confirmationStatus: 'finalized' } : null; }) });
      case 'getTransaction': { const h = history.get(params[0]); if (!h || hideAll || hidden.has(params[0])) return ok(null); return ok({ slot: h.slot, blockTime: h.blockTime, version: 'legacy', meta: { err: h.err || null, fee: 5000, preBalances: h.pre.lamports, postBalances: h.post.lamports, preTokenBalances: h.pre.tokens, postTokenBalances: h.post.tokens, logMessages: h.logs, innerInstructions: [], loadedAddresses: { writable: [], readonly: [] }, computeUnitsConsumed: h.units }, transaction: { signatures: [params[0]], message: { accountKeys: h.keys, header: { numRequiredSignatures: 1, numReadonlySignedAccounts: 0, numReadonlyUnsignedAccounts: 0 }, instructions: [], recentBlockhash: '11111111111111111111111111111111' } } }); }
      default: unserved.add(method); return { jsonrpc: '2.0', id, error: { code: -32601, message: `the LiteSVM endpoint does not serve ${method}` } };
    }
  }
  const known = new Set(); const hidden = new Set(); let hideAll = false; let keepFailed = false; let noStatus = false;
  const fetch = async (_url, init) => { const body = JSON.parse(String(init?.body)); const payload = Array.isArray(body) ? body.map(respond) : respond(body); return new Response(JSON.stringify(payload), { status: 200, headers: { 'content-type': 'application/json' } }); };
  const connection = new Connection('http://127.0.0.1:8899', { commitment: 'confirmed', fetch, disableRetryOnRateLimit: true });
  let fakeNow = null; let failNext = '';
  /** What solana/modes.mjs send() does, for the tests: a priority fee, the payer, a fresh blockhash, the signatures, then `onSigned` BEFORE the
   *  broadcast. `failNext`: 'lost' (never broadcast, the caller only sees a timeout), 'landed' (broadcast and confirmed, the caller sees a timeout),
   *  'rpc' (broadcast and confirmed, the caller sees an untagged RPC error), 'resent' (broadcast and confirmed, but the answer was lost and the RPC
   *  transport sent the request again: the caller sees the second answer, which reads like a refusal at preflight). */
  async function send(tx, signers, { onSigned } = {}) {
    let sig; if (tx instanceof VersionedTransaction) { tx.sign(signers); sig = bs58.encode(tx.signatures[0]); } /* a router's swap: built and priced by the router, only signed here */
    else { if (!tx.instructions.some(ix => ix.programId.equals(ComputeBudgetProgram.programId))) tx.instructions.unshift(ComputeBudgetProgram.setComputeUnitPrice({ microLamports: 100_000 }));
      tx.feePayer = signers[0].publicKey; tx.recentBlockhash = svm.latestBlockhash(); tx.sign(...signers); sig = bs58.encode(tx.signature); }
    const raw = tx.serialize(); if (onSigned) await onSigned(sig, { lastValidBlockHeight: slot() + 150 });
    const mode = failNext; failNext = ''; if (mode === 'lost') throw Object.assign(new Error(`confirmation timed out for ${sig}`), { sig, landed: null });
    let out; try { out = await connection.sendRawTransaction(raw, { skipPreflight: true }); } catch (e) { if (keepFailed && history.get(sig)?.err) { /* it landed and the chain refused it: what solana/dbc.mjs confirmSignature reports, or (mode 'landed') a caller that only saw a timeout */ if (mode === 'landed') throw Object.assign(new Error(`confirmation timed out for ${sig}`), { sig, landed: null }); throw Object.assign(new Error(`transaction failed: ${JSON.stringify(history.get(sig).err)}`), { sig, landed: false }); } const logs = e?.logs || e?.transactionLogs || []; throw Object.assign(new Error(`${String(e?.message || e).slice(0, 240)}${logs.length ? `\n${logs.slice(-10).join('\n')}` : ''}`), { name: 'SendTransactionError', logs }); }
    if (mode === 'landed') throw Object.assign(new Error(`confirmation timed out for ${sig}`), { sig, landed: null }); if (mode === 'rpc') throw new Error('fetch failed');
    if (mode === 'resent') throw new Error('Simulation failed. \nMessage: Transaction simulation failed: This transaction has already been processed. \nLogs: \n[]. \nCatch the `SendTransactionError` and call `getLogs()` on it for full details.'); /* what web3.js throws for the transport's second try */
    return out;
  }
  const fund = (pk, amount = 100) => { svm.airdrop(key(pk), BigInt(Math.round(amount * LAMPORTS_PER_SOL))); return pk; };
  /** Move the bank's clock (and the engine's) forward. */
  const advance = seconds => { const c = svm.getClock(); svm.setClock(new Clock(c.slot + BigInt(Math.max(1, Math.round(seconds * 2.5))), c.epochStartTimestamp, c.epoch, c.leaderScheduleEpoch, c.unixTimestamp + BigInt(seconds))); svm.expireBlockhash(); if (fakeNow !== null) fakeNow += seconds; };
  return { svm, connection, send, fund, advance, history, order, sent, unserved, tokenOf, lamports, known, now: () => (fakeNow === null ? Number(svm.getClock().unixTimestamp) : fakeNow), setNow: v => { fakeNow = v; }, failNextSend: m => { failNext = m; }, hideTransaction: sig => hidden.add(sig), hideAll: v => { hideAll = Boolean(v); }, showTransactions: () => { hidden.clear(); hideAll = false; }, chainFails: v => { keepFailed = Boolean(v); }, nullStatuses: v => { noStatus = Boolean(v); } };
}

/** A whole little world: the bank, a platform wallet, a coin (6 decimals, classic SPL Token) whose supply sits with a trader and an LP, and the
 *  Pro engine's dependencies pointed at all of it. `price` in SOL per whole coin. */
export async function proWorld({ price = 0.0000004, dust = 5_000_000n } = {}) {
  const X = await import('../../solana/dlmmpro.mjs'); const S = await X.SDK(); const B = startSvm(); const { connection } = B;
  const platform = Keypair.generate(), trader = Keypair.generate(), lp = Keypair.generate(); for (const w of [platform, trader, lp]) B.fund(w.publicKey, 100);
  /** Another coin in the same bank: 6 decimals, classic SPL Token, its supply with the trader and the LP, `dust` atoms with the platform. */
  const newCoin = async ({ symbol = 'TEST', dust: d = dust } = {}) => { const m = Keypair.generate(); const tx = new Transaction().add(SystemProgram.createAccount({ fromPubkey: trader.publicKey, newAccountPubkey: m.publicKey, space: MINT_SIZE, lamports: await connection.getMinimumBalanceForRentExemption(MINT_SIZE), programId: TOKEN_PROGRAM_ID }), createInitializeMint2Instruction(m.publicKey, 6, trader.publicKey, null));
    for (const [w, amount] of [[platform, d], [trader, 600_000_000_000_000n], [lp, 400_000_000_000_000n]]) { if (amount <= 0n) continue; const a = getAssociatedTokenAddressSync(m.publicKey, w.publicKey); tx.add(createAssociatedTokenAccountIdempotentInstruction(trader.publicKey, a, w.publicKey, m.publicKey), createMintToInstruction(m.publicKey, a, trader.publicKey, amount)); }
    tx.feePayer = trader.publicKey; tx.recentBlockhash = B.svm.latestBlockhash(); tx.sign(trader, m); await connection.sendRawTransaction(tx.serialize(), { skipPreflight: true });
    return { mint: m, l: { pool: Keypair.generate().publicKey.toBase58(), mint: m.publicKey.toBase58(), symbol, quoteMint: NATIVE_MINT.toBase58(), quoteTicker: 'SOL', quoteDecimals: 9 } }; };
  const first = await newCoin(); const mint = first.mint, l = first.l; const ata = (w, m = mint) => getAssociatedTokenAddressSync(m.publicKey ?? new PublicKey(m), w.publicKey ?? w);
  X._deps.conn = () => connection; X._deps.platform = () => platform; X._deps.send = B.send; X._deps.now = () => B.now(); X._deps.history = () => [connection]; /* the one node of this bank keeps its history, unless a test hides it */
  const client = new S.DlmmProClient(connection);
  const C = await import('../../solana/pro-core.mjs'); const coins = (w, m = mint) => B.tokenOf(ata(w, m))?.amount ?? 0n;
  /** A third party trades on the coin's Pro pool: sell the coin (or buy it) for an exact input. */
  const trade = async (who, pool, { sell, amountIn, coin = mint }) => { const q = await client.pool.quoteExactIn({ pool: new PublicKey(pool), inputAmount: new BN(String(amountIn)), swapForY: Boolean(sell), swapper: who.publicKey, maxTickArrays: 5 }); if (!q.quote.amountLeft.isZero()) throw new Error(`the pool cannot take ${amountIn}: ${q.quote.amountLeft.toString()} left over`);
    const s = await client.pool.swap({ pool: new PublicKey(pool), tokenXMint: coin.publicKey ?? new PublicKey(coin), tokenYMint: NATIVE_MINT, user: who.publicKey, swapForY: Boolean(sell), tickArrays: q.tickArrays, tickArrayBitmapExtension: q.tickArrayBitmapExtension, parameters: { inputAmount: new BN(String(amountIn)), minimumOutputAmount: new BN(1) } }); const sig = await B.send(s.tx, [who]); return { sig, out: BigInt(q.quote.transferFeeExcludedOutAmount.toString()), tick: Number(q.quote.nextTickId) }; };
  /** A book with a `persist` that keeps every saved copy, the way the module state file would. */
  const shelf = ({ dustRaw = dust } = {}) => { const saved = []; const book = C.emptyBook(); book.dustRaw = String(dustRaw); return { book, saved, persist: async b => { saved.push(JSON.parse(JSON.stringify(b))); }, last: () => JSON.parse(JSON.stringify(saved.at(-1))) }; };
  /** A pair token that is not SOL (6 decimals), with `amount` atoms in the platform wallet: what a USDC or a stock pair's pot is made of. */
  const newPair = async ({ amount = 1_000_000_000n } = {}) => { const m = Keypair.generate(); const tx = new Transaction().add(SystemProgram.createAccount({ fromPubkey: trader.publicKey, newAccountPubkey: m.publicKey, space: MINT_SIZE, lamports: await connection.getMinimumBalanceForRentExemption(MINT_SIZE), programId: TOKEN_PROGRAM_ID }), createInitializeMint2Instruction(m.publicKey, 6, trader.publicKey, null));
    for (const [w, n] of [[platform, amount], [trader, 1n]]) { const a = getAssociatedTokenAddressSync(m.publicKey, w.publicKey); tx.add(createAssociatedTokenAccountIdempotentInstruction(trader.publicKey, a, w.publicKey, m.publicKey), createMintToInstruction(m.publicKey, a, trader.publicKey, n)); }
    tx.feePayer = trader.publicKey; tx.recentBlockhash = B.svm.latestBlockhash(); tx.sign(trader, m); await connection.sendRawTransaction(tx.serialize(), { skipPreflight: true }); return m; };
  /** What a router hands back for "swap `raw` of the pair token into SOL": one versioned transaction in which the platform pays the pair token and
   *  a market maker (the trader) pays `lamports`, signed by the maker already, the way a Jupiter transaction arrives ready for the wallet's signature. */
  const routerSwap = (pairMint, raw, lamports) => { const from = getAssociatedTokenAddressSync(pairMint.publicKey, platform.publicKey), to = getAssociatedTokenAddressSync(pairMint.publicKey, trader.publicKey);
    const msg = new TransactionMessage({ payerKey: platform.publicKey, recentBlockhash: B.svm.latestBlockhash(), instructions: [ComputeBudgetProgram.setComputeUnitPrice({ microLamports: 50_000 }), createTransferInstruction(from, to, platform.publicKey, BigInt(raw)), SystemProgram.transfer({ fromPubkey: trader.publicKey, toPubkey: platform.publicKey, lamports: BigInt(lamports) })] }).compileToV0Message();
    const tx = new VersionedTransaction(msg); tx.sign([trader]); return tx; };
  /** The platform buys `coinRaw` of the coin from the trader for `lamports` (the curve's part in a test). */
  const buyFromTrader = async (coinRaw, lamports, coin = mint) => { const tx = new Transaction().add(SystemProgram.transfer({ fromPubkey: platform.publicKey, toPubkey: trader.publicKey, lamports: BigInt(lamports) }), createAssociatedTokenAccountIdempotentInstruction(platform.publicKey, ata(platform, coin), platform.publicKey, coin.publicKey), createTransferInstruction(ata(trader, coin), ata(platform, coin), trader.publicKey, BigInt(coinRaw))); return B.send(tx, [platform, trader]); };
  /** Everything the platform holds in SOL: its lamports and its wrapped-SOL account. */
  const worth = () => BigInt(B.lamports(platform.publicKey)) + BigInt(B.lamports(X.wsolAta(platform.publicKey)));
  return { B, X, S, C, connection, client, platform, trader, lp, mint, l, ata, coins, trade, shelf, newCoin, newPair, routerSwap, buyFromTrader, worth, tick: C.tickOfSolPrice(price), cleanup: () => { X._deps.conn = null; X._deps.platform = null; X._deps.send = null; X._deps.now = null; X._deps.history = null; } };
}
/** A PROVIDER on a coin's Pro pool: `lamports` of SOL and the coin that goes with it, `half` ticks each side of the price's own usable tick. Returns
 *  what lpOut and lpReward need. `who` holds the coin (the world's `lp` and `trader` hold every coin it mints). */
export async function lpIn(W, pool, lamports, half = 500, who = W.lp, mint = W.mint.publicKey) {
  const pk = new PublicKey(pool); const st = await W.client.state.fetchPool(pk); const a = W.C.alignDown(Number(st.tickCurrentId), 100); const range = { tickLowerId: a - half, tickUpperId: a + 100 + half }; const nft = Keypair.generate(); const coins = new BN('300000000000000');
  await W.B.send((await W.client.position.openPosition({ pool: pk, owner: who.publicKey, payer: who.publicKey, nftMint: nft.publicKey, tickRanges: [range] })).tx, [who, nft]);
  const liq = W.S.getLiquidityFromAmounts({ maxTokenX: coins, maxTokenY: new BN(String(lamports)), ...range, tickCurrentId: st.tickCurrentId, currentSqrtPrice: st.sqrtPrice });
  await W.B.send((await W.client.position.addLiquidity({ pool: pk, nftMint: nft.publicKey, owner: who.publicKey, signer: who.publicKey, tokenXMint: mint, tokenYMint: NATIVE_MINT, tickRanges: [range], parameters: { maxAmountX: coins, maxAmountY: new BN(String(BigInt(lamports) + BigInt(lamports) / 50n + 10n)), expectedLayoutVersion: null, bitmap: W.S.liquidityBitmap([0]), liquidities: [liq] } })).tx, [who]);
  return { pool: pk, nft, range, who, mint, liq: BigInt(liq.toString()) };
}
/** The provider takes everything out again (the position stays open, empty). */
export async function lpOut(W, p) { return W.B.send((await W.client.position.removeLiquidityByBps({ pool: p.pool, nftMint: p.nft.publicKey, owner: p.who.publicKey, signer: p.who.publicKey, tokenXMint: p.mint, tokenYMint: NATIVE_MINT, tickRanges: [p.range], parameters: { minAmountX: new BN(0), minAmountY: new BN(0), expectedLayoutVersion: null, bps: 10_000, bitmap: null } })).tx, [p.who]); }
/** The provider collects the farm's stream: what arrived in the wallet, the network fee of collecting already taken off. */
export async function lpReward(W, p) { const before = BigInt(W.B.lamports(p.who.publicKey)); await W.B.send((await W.client.reward.claimReward({ pool: p.pool, nftMint: p.nft.publicKey, owner: p.who.publicKey, signer: p.who.publicKey, rewardMint: NATIVE_MINT, rewardIndex: 0, bitmap: W.S.liquidityBitmap([0]), tickRanges: [p.range] })).tx, [p.who]); return BigInt(W.B.lamports(p.who.publicKey)) - before; }

export { Keypair, PublicKey, Transaction, LAMPORTS_PER_SOL, NATIVE_MINT, BN, getAssociatedTokenAddressSync };
