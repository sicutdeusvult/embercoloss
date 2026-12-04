// Tracked wallet - by default the dev wallet - and everything it has done with $EMBER, read from the wallet's $EMBER token
// account history and kept incrementally on disk. Every entry is one transaction:
//   buy         $EMBER came in and SOL/USDC/another token went out in the same transaction (a swap)
//   sell        $EMBER went out and something came in
//   burn        a Burn / BurnChecked instruction on $EMBER signed by the wallet
//   in / out    plain transfers
// The first pass walks history in slices (EMBER_DEV_WALLET_BATCH transactions per keeper tick) so a busy wallet never
// blocks the keeper; after that only new signatures are fetched. Served on /api/solana/devwallet and folded into
// /api/solana/history (dev burns and buys per day).
import fs from 'node:fs';
import path from 'node:path';
import { PublicKey } from '@solana/web3.js';
import { getAssociatedTokenAddressSync, TOKEN_PROGRAM_ID, TOKEN_2022_PROGRAM_ID } from '@solana/spl-token';
import { solanaConnection, jupiterUsdPrice, FEATURED_MINTS } from './dbc.mjs';
import { heliusEndpoint } from './rpc.mjs';
import { readJsonSafe, atomicWrite } from './fsutil.mjs';

export const DEV = { wallet: String(process.env.EMBER_DEV_WALLET || 'GZjYfGyUNQfDChcQ66Gc3ZMcQqPEisyRYe1nPyQhP9bp'), mint: String(process.env.EMBER_MINT || FEATURED_MINTS[0] || '5dvXTZ5qwgafnHtwu3Ls3QrWx1U4LQsFeCuJgkk4QEC6'), decimals: 6, batch: Number(process.env.EMBER_DEV_WALLET_BATCH || 40), maxHistory: Number(process.env.EMBER_DEV_WALLET_MAX || 25_000), concurrency: Number(process.env.EMBER_DEV_WALLET_CONCURRENCY || 6) };
const SOL_MINT = 'So11111111111111111111111111111111111111112', USDC = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
const file = () => path.resolve(process.env.EMBER_DEV_WALLET_FILE || path.join(path.dirname(path.resolve(process.env.SOLANA_LAUNCHES_FILE || '.data/solana-launches.json')), 'solana-devwallet.json'));
let state = null, loadedMtime = 0;
const mtime = () => { try { return fs.statSync(file()).mtimeMs; } catch { return 0; } };
const load = () => { const m = mtime(); if (!state || (m && m !== loadedMtime)) { state = readJsonSafe(file(), null) || state; loadedMtime = m; } if (!state) state = { wallet: DEV.wallet, mint: DEV.mint, entries: [], newestSig: '', oldestSig: '', backfilled: false, updatedAt: 0, balance: 0 }; if (state.wallet !== DEV.wallet || state.mint !== DEV.mint) state = { wallet: DEV.wallet, mint: DEV.mint, entries: [], newestSig: '', oldestSig: '', backfilled: false, updatedAt: 0, balance: 0 }; return state; };
const save = () => { try { fs.mkdirSync(path.dirname(file()), { recursive: true }); atomicWrite(file(), JSON.stringify(state)); loadedMtime = mtime(); } catch {} };

/** Every $EMBER token account the wallet owns (the ATA plus any older/auxiliary accounts), so nothing is missed. */
async function tokenAccounts(conn) {
  const mint = new PublicKey(DEV.mint), owner = new PublicKey(DEV.wallet); const info = await conn.getAccountInfo(mint); const program = info?.owner?.equals(TOKEN_2022_PROGRAM_ID) ? TOKEN_2022_PROGRAM_ID : TOKEN_PROGRAM_ID;
  const accounts = new Set([getAssociatedTokenAddressSync(mint, owner, false, program).toBase58()]);
  try { const r = await conn.getTokenAccountsByOwner(owner, { mint }, 'confirmed'); for (const v of r.value) accounts.add(v.pubkey.toBase58()); } catch {}
  return { accounts: [...accounts], program };
}
/** Classify one parsed transaction from the wallet's point of view. */
function classify(tx, ata) {
  const keys = tx.transaction.message.accountKeys.map(k => k.pubkey?.toBase58?.() || String(k.pubkey || k)); const idx = keys.indexOf(ata); if (idx < 0) return null;
  const bal = arr => { const b = arr.find(b => b.accountIndex === idx); if (!b) return null; const u = b.uiTokenAmount || {}; return u.uiAmount ?? (u.amount !== undefined ? Number(u.amount) / 10 ** Number(u.decimals ?? DEV.decimals) : null); }; const pre = bal(tx.meta.preTokenBalances || []), post = bal(tx.meta.postTokenBalances || []);
  const delta = (post ?? 0) - (pre ?? 0); if (!delta) return null;
  const ixs = [...tx.transaction.message.instructions, ...(tx.meta.innerInstructions || []).flatMap(x => x.instructions)];
  const burn = ixs.find(ix => /spl-token/.test(ix.program || '') && /^burn/i.test(ix.parsed?.type || '') && (ix.parsed?.info?.account === ata || ix.parsed?.info?.mint === DEV.mint));
  if (burn && delta < 0) return { kind: 'burn', amount: -delta, usd: 0 };
  // what else moved for the wallet in this tx: SOL (fee-adjusted) and stables → tells buy vs plain transfer
  const owner = DEV.wallet; const solIdx = keys.indexOf(owner); const solDelta = solIdx >= 0 ? (Number(tx.meta.postBalances?.[solIdx] || 0) - Number(tx.meta.preBalances?.[solIdx] || 0)) / 1e9 : 0;
  const other = (tx.meta.postTokenBalances || []).filter(b => b.owner === owner && b.mint !== DEV.mint).map(b => { const p = (tx.meta.preTokenBalances || []).find(x => x.accountIndex === b.accountIndex); return { mint: b.mint, d: Number(b.uiTokenAmount?.uiAmount || 0) - Number(p?.uiTokenAmount?.uiAmount || 0) }; }).filter(x => x.d !== 0);
  const paidStable = other.find(x => x.mint === USDC && x.d < 0); const gotStable = other.find(x => x.mint === USDC && x.d > 0);
  const swapProgram = keys.some(k => /^JUP|^6EF8|^dbcij|^cpamd|^LBUZ|^whirL|^675k|^routeUG/.test(k)) || ixs.some(ix => /jupiter|swap|route/i.test(ix.programId?.toBase58?.() || ''));
  if (delta > 0) { if (paidStable) return { kind: 'buy', amount: delta, usd: -paidStable.d }; if (solDelta < -0.002) return { kind: 'buy', amount: delta, sol: -solDelta, usd: 0 }; if (swapProgram && other.some(x => x.d < 0)) return { kind: 'buy', amount: delta, usd: 0 }; return { kind: 'in', amount: delta, usd: 0 }; }
  if (gotStable) return { kind: 'sell', amount: -delta, usd: gotStable.d }; if (solDelta > 0.002) return { kind: 'sell', amount: -delta, sol: solDelta, usd: 0 }; if (swapProgram && other.some(x => x.d > 0)) return { kind: 'sell', amount: -delta, usd: 0 }; return { kind: 'out', amount: -delta, usd: 0 };
}
/** Helius Enhanced Transactions: only SWAP and BURN transactions of the wallet, already parsed - the platform wallet moves
 *  $EMBER thousands of times an hour paying holders, and walking all of that would never reach the actual buys. */
const heliusKey = () => { const k = String(process.env.HELIUS_API_KEY || '').trim(); if (k) return k; for (const u0 of [heliusEndpoint(), ...String(process.env.SOLANA_RPC_URLS || '').split(','), String(process.env.SOLANA_RPC_URL || '')]) { const u = String(u0 || '').split('|')[0]; try { if (/helius/i.test(u)) { const v = new URL(u.trim()).searchParams.get('api-key'); if (v) return v; } } catch {} } return ''; };
export const hasHelius = () => Boolean(heliusKey());
function classifyEnhanced(tx) {
  const W = DEV.wallet; let ember = 0, sol = 0, usdc = 0;
  for (const a of tx.accountData || []) { if (a.account === W) sol += Number(a.nativeBalanceChange || 0) / 1e9; for (const c of a.tokenBalanceChanges || []) { if (c.userAccount !== W) continue; const amt = Number(c.rawTokenAmount?.tokenAmount || 0) / 10 ** Number(c.rawTokenAmount?.decimals ?? 0); if (c.mint === DEV.mint) ember += amt; else if (c.mint === USDC) usdc += amt; } }
  if (!ember) { for (const t of tx.tokenTransfers || []) if (t.mint === DEV.mint) { if (t.toUserAccount === W) ember += Number(t.tokenAmount || 0); if (t.fromUserAccount === W) ember -= Number(t.tokenAmount || 0); } }
  if (!ember) return null;
  if (tx.type === 'BURN' || /burn/i.test(tx.description || '')) return ember < 0 ? { kind: 'burn', amount: -ember, usd: 0 } : null;
  if (tx.type === 'SWAP' || tx.events?.swap) { if (ember > 0) return { kind: 'buy', amount: ember, usd: usdc < 0 ? -usdc : 0, sol: sol < -0.002 ? -sol : 0 }; return { kind: 'sell', amount: -ember, usd: usdc > 0 ? usdc : 0, sol: sol > 0.002 ? sol : 0 }; }
  return null;
}
async function refreshViaHelius(st, key, log) {
  const solUsd = await jupiterUsdPrice(SOL_MINT).catch(() => 0); const have = new Set(st.entries.map(e => e.sig)); let added = 0; st.hcursor ||= {};
  for (const type of ['SWAP', 'BURN']) {
    const cur = st.hcursor[type] ||= { newest: '', oldest: '', done: false };
    const page = async (params) => { const u = new URL(`https://api.helius.xyz/v0/addresses/${DEV.wallet}/transactions`); u.searchParams.set('api-key', key); u.searchParams.set('type', type); u.searchParams.set('limit', '100'); for (const [k, v] of Object.entries(params)) if (v) u.searchParams.set(k, v); const r = await fetch(u, { headers: { accept: 'application/json' } }); if (!r.ok) throw new Error(`helius ${type} ${r.status}`); const arr = await r.json(); return Array.isArray(arr) ? arr : []; };
    const take = arr => { for (const tx of arr) { if (have.has(tx.signature) || tx.transactionError) continue; const c = classifyEnhanced(tx); if (c) { st.entries.push({ sig: tx.signature, at: Number(tx.timestamp || 0), ...c, usd: c.usd || (c.sol ? c.sol * solUsd : 0) }); have.add(tx.signature); added++; } } };
    if (cur.newest) { const arr = await page({ until: cur.newest }); take(arr); if (arr[0]) cur.newest = arr[0].signature; }
    for (let i = 0; i < 5 && !cur.done; i++) { const arr = await page(cur.oldest ? { before: cur.oldest } : {}); take(arr); if (!cur.newest && arr[0]) cur.newest = arr[0].signature; if (arr.length) cur.oldest = arr[arr.length - 1].signature; if (arr.length < 100) cur.done = true; }
  }
  st.backfilled = ['SWAP', 'BURN'].every(t => st.hcursor[t]?.done); st.source = 'helius';
  if (added) log(`[devwallet] ${added} swap/burn(s) for ${DEV.wallet.slice(0, 6)}… via Helius · ${st.entries.length} on record${st.backfilled ? '' : ' · still backfilling'}`);
}
/** One incremental step: newest signatures since the last run, plus one backfill slice until history is complete. */
export async function refreshDevWallet({ log = () => {} } = {}) {
  const st = load(); st.lastRunAt = Math.floor(Date.now() / 1000); st.lastError = '';
  const key = heliusKey();
  if (key) { try { if (st.source !== 'helius') { st.entries = []; st.backfilled = false; st.cursor = {}; st.hcursor = {}; } await refreshViaHelius(st, key, log); const conn = solanaConnection(); const { accounts } = await tokenAccounts(conn); st.accounts = accounts; let bal = 0; for (const acc of accounts) { try { const b = await conn.getTokenAccountBalance(new PublicKey(acc), 'confirmed'); bal += Number(b.value.uiAmount || 0); } catch {} } st.balance = bal; st.entries.sort((a, b) => b.at - a.at); st.updatedAt = Math.floor(Date.now() / 1000); } catch (e) { st.lastError = String(e?.message || e).slice(0, 160); log(`[devwallet] ${st.lastError}`); } save(); return snapshot(); }
  try {
    const { Connection } = await import('@solana/web3.js'); const { rpcPrimary } = await import('./rpc.mjs'); const conn = rpcPrimary() ? new Connection(rpcPrimary(), 'confirmed') : solanaConnection(); // pinned: cursors are only valid on the node that issued them
    const { accounts } = await tokenAccounts(conn); st.accounts = accounts; const solUsd = await jupiterUsdPrice(SOL_MINT).catch(() => 0);
    const have = new Set(st.entries.map(e => e.sig)); let added = 0; st.cursor ||= {};
    // one pass per token account: new signatures since last time, plus one backfill slice until that account's history is complete
    for (const acc of accounts) {
      const pk = new PublicKey(acc); const cur = st.cursor[acc] ||= { newest: '', oldest: '', done: false };
      const walk = async (opts) => { let sigs; try { sigs = await conn.getSignaturesForAddress(pk, { limit: DEV.batch, ...opts }, 'confirmed'); } catch (e) { if (/not found/i.test(String(e?.message || e)) && (opts.before || opts.until)) { if (opts.before) cur.oldest = ''; if (opts.until) cur.newest = ''; st.lastError = 'cursor pruned by the RPC node, restarting that slice'; return { sigs: [], out: [] }; } throw e; } const out = []; const todo = sigs.filter(s => !s.err && !have.has(s.signature)); let i = 0;
        const worker = async () => { while (i < todo.length) { const s = todo[i++]; try { const tx = await conn.getParsedTransaction(s.signature, { maxSupportedTransactionVersion: 255, commitment: 'confirmed' }); if (!tx?.meta) continue; const c = classify(tx, acc); if (c) out.push({ sig: s.signature, at: Number(s.blockTime || tx.blockTime || 0), ...c, usd: c.usd || (c.sol ? c.sol * solUsd : 0) }); } catch (e) { st.lastError = `tx ${s.signature.slice(0, 8)}: ${String(e?.message || e).slice(0, 80)}`; } } };
        await Promise.all(Array.from({ length: Math.min(DEV.concurrency, todo.length || 1) }, worker)); return { sigs, out }; };
      if (cur.newest) { const { sigs, out } = await walk({ until: cur.newest }); for (const e of out) if (!have.has(e.sig)) { st.entries.push(e); have.add(e.sig); added++; } if (sigs[0]) cur.newest = sigs[0].signature; }
      if (!cur.done) { const { sigs, out } = await walk(cur.oldest ? { before: cur.oldest } : {}); for (const e of out) if (!have.has(e.sig)) { st.entries.push(e); have.add(e.sig); added++; } if (!cur.newest && sigs[0]) cur.newest = sigs[0].signature; if (sigs.length) cur.oldest = sigs[sigs.length - 1].signature; if (sigs.length < DEV.batch || st.entries.length >= DEV.maxHistory) cur.done = true; }
    }
    st.backfilled = accounts.every(a => st.cursor[a]?.done);
    let bal = 0; for (const acc of accounts) { try { const b = await conn.getTokenAccountBalance(new PublicKey(acc), 'confirmed'); bal += Number(b.value.uiAmount || 0); } catch {} } st.balance = bal;
    st.entries.sort((a, b) => b.at - a.at); st.updatedAt = Math.floor(Date.now() / 1000);
    if (added) log(`[devwallet] ${added} new $EMBER movement(s) for ${DEV.wallet.slice(0, 6)}… · ${st.entries.length} on record${st.backfilled ? '' : ' · still backfilling'}`);
  } catch (e) { st.lastError = String(e?.message || e).slice(0, 160); log(`[devwallet] ${st.lastError}`); }
  save(); return snapshot();
}
export function snapshot() {
  const st = load(); const sum = k => st.entries.filter(e => e.kind === k).reduce((a, e) => a + e.amount, 0); const usd = k => st.entries.filter(e => e.kind === k).reduce((a, e) => a + (e.usd || 0), 0);
  const n = k => st.entries.filter(e => e.kind === k).length;
  return { wallet: st.wallet, mint: st.mint, balance: st.balance || 0, bought: sum('buy'), boughtUsd: usd('buy'), buys: n('buy'), sold: sum('sell'), soldUsd: usd('sell'), sells: n('sell'), burned: sum('burn'), burns: n('burn'), needsHelius: !heliusKey(), transferredIn: sum('in'), transferredOut: sum('out'), txs: st.entries.length, firstAt: st.entries.length ? st.entries[st.entries.length - 1].at : 0, lastAt: st.entries[0]?.at || 0, backfilled: Boolean(st.backfilled), updatedAt: st.updatedAt || 0, lastRunAt: st.lastRunAt || 0, lastError: st.lastError || '', accounts: st.accounts || [], source: st.source || 'rpc', entries: st.entries.slice(0, 50), allEntries: st.entries };
}
export const _classify = classify; export const _classifyEnhanced = classifyEnhanced;
