// A local stand-in for the three things a private balance talks to: the Solana RPC, the Ring's indexer and the prover. No network and no money.
// The prover answers the way the SDK's own tests make it answer: a zero proof for the right proving key, bound to the request's public inputs, so
// a whole proof-carrying transaction is built and can be measured. Nothing here can tell whether the chain ACCEPTS it: that is `npm run private:spike`.
// (tests/rings.test.mjs carries the same idea inline; this one adds what an agent wallet needs: balances, parsed transactions, a simulation verdict.)
import http from 'node:http';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { PublicKey, Transaction } from '@solana/web3.js';
import bs58 from 'bs58';

export const REGISTRY = 'regy3WAeRXMYuMYxr5iK3Bf9Arr3PcxGxyzAddbiqDQ';
const MEMO = 'MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr';
// Three SDK internals (the pinned proving-key hashes and the public-input hash an answer is bound with), read by file path: the SDK is pinned to one
// exact version, and a release that moves them fails here, loudly.
const sdkFile = f => pathToFileURL(path.resolve('node_modules/@heliuslabs/spr/dist', f)).href;

export async function startRingMock() {
  const { PROVING_KEY_SHA256S } = await import(sdkFile('interface/proving-keys.js')); const { resolvedPublicInputHash, asField } = await import(sdkFile('client/prover/assembly.js')); const { inputTreeSlots } = await import(sdkFile('interface/tree-slot.js'));
  const calls = []; const accounts = new Map(); const statuses = new Map(); const transactions = new Map(); const balances = new Map(); const tokenBalances = new Map();
  const state = { blockHeight: 1900, slot: 1000, prover: 'zero', proverDelayMs: 0, lastProve: null, sent: [], simulate: { err: null, logs: [], unitsConsumed: 310_000 }, defaultLamports: 1_000_000_000, confirmSent: false, onSent: null };
  const hexOf = n => `0x${BigInt(n).toString(16)}`; const be32 = n => { const b = new Uint8Array(32); let v = BigInt(n); for (let i = 31; i >= 0; i--) { b[i] = Number(v & 255n); v >>= 8n; } return b; };
  function zeroProof(url, body) {
    const m = /\/prove\/([a-z0-9_]+?)(?:\.key)?(\/indexed)?$/.exec(url.split('?')[0]); const sha = PROVING_KEY_SHA256S[`${m[1]}.key`]; if (!sha) throw new Error(`no proving key for ${m[1]}`);
    const trees = (body.trees || []).map(t => ({ tree: t.tree, id: t.id, utxoRoot: hexOf(11), nullifierRoot: hexOf(12), utxoRootIndex: 3, nullifierRootIndex: 4 }));
    const hash = resolvedPublicInputHash((body.publicInputs || []).map(x => asField(BigInt(x))), inputTreeSlots((body.trees || []).map(t => ({ id: t.id, utxoRoot: be32(11), nullifierRoot: be32(12) }))));
    return { ar: ['0x0', '0x0'], bs: [['0x0', '0x0'], ['0x0', '0x0']], krs: ['0x0', '0x0'], provingKeySha256: sha, resolution: { publicInputHash: hexOf(hash), trees } };
  }
  const blockhash = new PublicKey(createHash('sha256').update('blockhash').digest()).toBase58();
  /** An account as getAccountInfo returns it. `accounts` holds either a base64 string (a registry record) or { data, owner, lamports }. */
  const account = d => (!d ? null : typeof d === 'string' ? { data: [d, 'base64'], executable: false, lamports: 1_586_880, owner: REGISTRY, rentEpoch: 0, space: 100 } : { data: [d.data, 'base64'], executable: false, lamports: d.lamports ?? 2_039_280, owner: d.owner, rentEpoch: 0, space: Buffer.from(d.data, 'base64').length });
  const server = http.createServer((req, res) => { let body = ''; req.on('data', c => { body += c; }); req.on('end', async () => {
    let j = null; try { j = JSON.parse(body); } catch {}
    if (!j || (!Array.isArray(j) && !j.method)) { // the prover's REST routes
      calls.push({ path: req.url, method: '' }); state.lastProve = { url: req.url, body: j };
      if (state.proverDelayMs) await new Promise(r => setTimeout(r, state.proverDelayMs));
      if (state.prover === 'zero' && j && /\/prove\//.test(req.url)) { try { const out = zeroProof(req.url, j); res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify(out)); } catch (e) { res.writeHead(500, { 'content-type': 'application/json' }); res.end(JSON.stringify({ error: String(e?.message || e) })); } return; }
      res.writeHead(503, { 'content-type': 'application/json' }); res.end(JSON.stringify({ error: 'the mock prover proves nothing' })); return;
    }
    const one = b => { calls.push({ path: req.url, method: b.method, params: b.params }); let result;
      switch (b.method) {
        case 'getLatestBlockhash': result = { context: { slot: state.slot }, value: { blockhash, lastValidBlockHeight: 2000 } }; break;
        case 'getBlockHeight': result = state.blockHeight; break;
        case 'getSlot': result = state.slot; break;
        case 'getMinimumBalanceForRentExemption': result = 1_586_880; break;
        case 'getBalance': result = { context: { slot: state.slot }, value: balances.get(b.params[0]) ?? state.defaultLamports }; break;
        case 'getTokenAccountBalance': { const v = tokenBalances.get(b.params[0]); if (v === undefined) return { jsonrpc: '2.0', id: b.id, error: { code: -32602, message: 'Invalid param: could not find account' } }; result = { context: { slot: state.slot }, value: { amount: String(v.amount), decimals: v.decimals, uiAmount: Number(v.amount) / 10 ** v.decimals, uiAmountString: String(Number(v.amount) / 10 ** v.decimals) } }; break; }
        case 'getAccountInfo': result = { context: { slot: state.slot }, value: account(accounts.get(b.params[0])) }; break;
        case 'getMultipleAccounts': result = { context: { slot: state.slot }, value: b.params[0].map(a => account(accounts.get(a))) }; break;
        case 'getSignatureStatuses': result = { context: { slot: state.slot }, value: b.params[0].map(s => statuses.get(s) ?? null) }; break;
        case 'getTransaction': result = transactions.get(b.params[0]) ?? null; break;
        case 'simulateTransaction': result = { context: { slot: state.slot }, value: { accounts: null, returnData: null, ...state.simulate } }; break;
        case 'sendTransaction': { state.sent.push(b.params[0]); result = state.sendResult || 'sent';
          // `confirmSent`: a legacy transaction that is sent is confirmed at once, readable back with its signers and memos, the way a chain would hold it
          if (state.confirmSent) { try { const tx = Transaction.from(Buffer.from(b.params[0], 'base64')); if (tx.signature) { const signature = bs58.encode(tx.signature); const memos = tx.instructions.filter(i => i.programId.toBase58() === MEMO).map(i => i.data.toString('utf8')); statuses.set(signature, { slot: state.slot, confirmations: 1, err: null, confirmationStatus: 'confirmed' }); transactions.set(signature, parsedTransaction({ signers: tx.signatures.map(x => x.publicKey.toBase58()), memos, also: tx.instructions.map(i => i.programId.toBase58()).filter(id => id !== MEMO), blockTime: Math.floor(Date.now() / 1000) })); state.onSent?.(tx, signature); result = signature; } } catch {} }
          break; }
        case 'getEpochInfo': result = { epoch: 1040, slotIndex: 1, slotsInEpoch: 432000, absoluteSlot: state.slot, blockHeight: state.blockHeight }; break;
        default: result = { context: { slot: state.slot, blockTime: 1_700_000_000 }, data: [], paginationToken: null }; /* an indexer page with nothing in it */
      }
      return { jsonrpc: '2.0', id: b.id, result }; };
    res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify(Array.isArray(j) ? j.map(one) : one(j))); }); });
  await new Promise(r => server.listen(0, '127.0.0.1', r)); const url = `http://127.0.0.1:${server.address().port}`;
  return { url, server, calls, accounts, statuses, transactions, balances, tokenBalances, state, blockhash, close: () => new Promise(r => server.close(r)) };
}

/** The 100 bytes the registry program stores for `owner`: version, owner, bump, nullifier key, viewing key, merge scheme. */
export function registryRecord(owner, nullifierPublicKey, viewingPublicKey, mergeEncryption = 1) {
  const key = new PublicKey(owner); const [pda, bump] = PublicKey.findProgramAddressSync([Buffer.from('zolana/registry/v0'), key.toBuffer()], new PublicKey(REGISTRY));
  const rec = Buffer.alloc(100); rec[0] = 1; key.toBuffer().copy(rec, 1); rec[33] = bump; Buffer.from(nullifierPublicKey).copy(rec, 34); Buffer.from(viewingPublicKey).copy(rec, 66); rec[99] = mergeEncryption;
  return { pda: pda.toBase58(), data: rec.toString('base64'), bytes: rec };
}
/** A confirmed transaction as getTransaction (jsonParsed) answers it: who signed, which memos, when; `also` lists the other programs it calls. */
export function parsedTransaction({ signers, memos = [], blockTime, err = null, extraKeys = [], also = [] }) {
  return { slot: 1000, blockTime, version: 'legacy', meta: { err, fee: 5000, innerInstructions: [], logMessages: [], preBalances: [], postBalances: [] },
    transaction: { signatures: ['sig'], message: { accountKeys: [...signers.map(pubkey => ({ pubkey, signer: true, writable: true, source: 'transaction' })), ...extraKeys.map(pubkey => ({ pubkey, signer: false, writable: false, source: 'transaction' }))], recentBlockhash: '11111111111111111111111111111111',
      instructions: [...also.map(programId => ({ programId, accounts: [], data: '', stackHeight: null })), ...memos.map(parsed => ({ program: 'spl-memo', programId: MEMO, parsed, stackHeight: null }))] } } };
}
