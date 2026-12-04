#!/usr/bin/env node
// 🪙 ui.321 · solana/agent-tokens.mjs without a network: Jupiter, DexScreener, Bonfida and the RPC are faked through `_deps`, so the
// LIVE code paths run here: ticker resolution (exact symbol, deepest liquidity, ambiguity refused), the research sheet over an SPL mint,
// any-token quotes and swaps, SOL and token transfers (the recipient's account created, the fee tallied), the receive view, balances
// and history. Exit 1 on the first failure.   node scripts/agent-tokens-test.mjs
import assert from 'node:assert/strict';
import { Keypair, PublicKey, VersionedTransaction, Transaction, TransactionInstruction } from '@solana/web3.js';
import { MintLayout, TOKEN_PROGRAM_ID, getAssociatedTokenAddressSync } from '@solana/spl-token';
import * as AT from '../solana/agent-tokens.mjs';
import { toRaw } from '../solana/agent-launch.mjs';

let n = 0; const step = m => console.log(`  ✅ ${++n}. ${m}`);
const owner = Keypair.generate().publicKey.toBase58(), friend = Keypair.generate().publicKey.toBase58();
const RAY = '4k3Dyjzvzp8eMZWUXbBCjEvwSkkk59S5iCNLY3QrkX6R', USDC = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v', WSOL = 'So11111111111111111111111111111111111111112';
const FAKE_MINT = Keypair.generate().publicKey.toBase58(); /* an SPL mint this test fabricates */

// ---- a mint account as the chain would hold it (SPL, 6 decimals, no authorities)
function mintAccount({ decimals = 6, supply = 1_000_000_000_000_000n, mintAuthority = null, freezeAuthority = null } = {}) {
  const data = Buffer.alloc(MintLayout.span);
  MintLayout.encode({ mintAuthorityOption: mintAuthority ? 1 : 0, mintAuthority: mintAuthority ? new PublicKey(mintAuthority) : PublicKey.default, supply, decimals, isInitialized: true, freezeAuthorityOption: freezeAuthority ? 1 : 0, freezeAuthority: freezeAuthority ? new PublicKey(freezeAuthority) : PublicKey.default }, data);
  return { owner: TOKEN_PROGRAM_ID, data, lamports: 1_461_600, executable: false };
}
const jup = (mint, symbol, name, liquidity, verified = false, extra = {}) => ({ id: mint, symbol, name, decimals: 6, tokenProgram: 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA', liquidity, mcap: liquidity * 10, usdPrice: 1.5, holderCount: 1000, isVerified: verified, audit: { mintAuthorityDisabled: true, freezeAuthorityDisabled: true, topHoldersPercentage: 21.5 }, organicScore: 70, organicScoreLabel: 'medium', ...extra });
const CATALOG = [jup(RAY, 'RAY', 'Raydium', 30_000_000, true), jup(FAKE_MINT, 'FAKE', 'Fake Coin', 20_000), jup(Keypair.generate().publicKey.toBase58(), 'FAKE', 'Fake Coin Two', 19_000), jup(Keypair.generate().publicKey.toBase58(), 'SOLO', 'Solo Coin', 500_000), jup(Keypair.generate().publicKey.toBase58(), 'SOLO2', 'Solo Two', 100)];
const ataOf = (mint, who) => getAssociatedTokenAddressSync(new PublicKey(mint), new PublicKey(who), true, TOKEN_PROGRAM_ID);
const holdings = new Map([[ataOf(FAKE_MINT, owner).toBase58(), 5_000_000_000n], [ataOf(RAY, owner).toBase58(), 25_000_000n]]); /* 5000 FAKE, 25 RAY */
const existing = new Set([...holdings.keys(), ataOf(WSOL, owner).toBase58()]); /* the fee wallet (= owner here) has a wrapped-SOL account, no USDC account */
const fakeConn = {
  getAccountInfo: async pk => { const k = pk.toBase58(); if (k === FAKE_MINT) return mintAccount(); if (k === RAY) return mintAccount({ freezeAuthority: Keypair.generate().publicKey.toBase58() }); if (k === USDC) return mintAccount(); if (existing.has(k)) return { owner: TOKEN_PROGRAM_ID, data: Buffer.alloc(165), lamports: 2_039_280, executable: false }; if (k === friend) return { owner: PublicKey.default, data: Buffer.alloc(0), lamports: 1e9, executable: false }; return null; },
  getEpochInfo: async () => ({ epoch: 800 }),
  getTokenLargestAccounts: async () => ({ value: Array.from({ length: 20 }, (_, i) => ({ address: Keypair.generate().publicKey, amount: String(BigInt(300_000_000_000_000) >> BigInt(i)) })) }),
  getTokenAccountBalance: async pk => { const v = holdings.get(pk.toBase58()); if (v == null) throw new Error('could not find account'); return { value: { amount: v.toString(), decimals: 6 } }; },
  getBalance: async () => 1_750_000_000,
  getParsedTokenAccountsByOwner: async (_o, { programId }) => ({ value: programId.equals(TOKEN_PROGRAM_ID) ? [{ pubkey: ataOf(FAKE_MINT, owner), account: { data: { parsed: { info: { mint: FAKE_MINT, tokenAmount: { amount: '5000000000', decimals: 6, uiAmountString: '5000' } } } } } }, { pubkey: ataOf(RAY, owner), account: { data: { parsed: { info: { mint: RAY, tokenAmount: { amount: '25000000', decimals: 6, uiAmountString: '25' } } } } } }] : [] }),
  getSignaturesForAddress: async () => [{ signature: 'sig1', blockTime: 1_700_000_000, memo: null }, { signature: 'sig2', blockTime: 1_700_000_100, memo: '[4] rent' }],
  getParsedTransactions: async () => [
    { blockTime: 1_700_000_000, meta: { err: null, fee: 5000, preBalances: [2_000_000_000], postBalances: [1_749_995_000], preTokenBalances: [{ owner, mint: RAY, uiTokenAmount: { uiAmount: 10 } }], postTokenBalances: [{ owner, mint: RAY, uiTokenAmount: { uiAmount: 25 } }] }, transaction: { message: { accountKeys: [{ pubkey: new PublicKey(owner) }] } } },
    { blockTime: 1_700_000_100, meta: { err: null, fee: 5000, preBalances: [2_749_995_000, 0], postBalances: [1_749_990_000, 1_000_000_000], preTokenBalances: [], postTokenBalances: [] }, transaction: { message: { accountKeys: [{ pubkey: new PublicKey(owner) }, { pubkey: new PublicKey(friend) }] } } },
  ],
};
let lastQuote = null, lastSwap = null;
const fakeDbc = {
  solanaConnection: () => fakeConn,
  loadQuoteRegistry: () => ({ quotes: [{ ticker: 'USDC', mint: USDC, decimals: 6, enabled: true }, { ticker: 'SOL', mint: WSOL, decimals: 9, enabled: true }] }),
  listLaunchesAll: () => [{ symbol: 'ACAT', name: 'Agent Cat', mint: Keypair.generate().publicKey.toBase58(), pool: 'Pool' + '1'.repeat(40) }],
  listLaunches: () => [],
  jupFetch: async path => {
    if (path.startsWith('/tokens/v2/search')) { const q = decodeURIComponent(path.split('query=')[1]); const qs = q.split(','); return CATALOG.filter(t => qs.includes(t.id) || (qs.length === 1 && (t.symbol.toUpperCase() === q.toUpperCase() || t.name.toUpperCase().includes(q.toUpperCase())))); }
    if (path.startsWith('/price/v3')) { const ids = decodeURIComponent(path.split('ids=')[1]).split(','); return Object.fromEntries(ids.map(m => [m, { usdPrice: m === WSOL ? 200 : m === RAY ? 2.4 : m === FAKE_MINT ? 0.001 : 0 }])); }
    if (path.startsWith('/ultra/v1/shield')) return { warnings: { [RAY]: [{ type: 'HAS_FREEZE_AUTHORITY', message: 'This token has a freeze authority', severity: 'warning' }] } };
    throw new Error(`unexpected jupFetch ${path}`); },
  jupiterQuote: async a => { lastQuote = a; return { amountOut: String(BigInt(a.amountIn) * 2n), minimumAmountOut: String(BigInt(a.amountIn) * 2n * 97n / 100n), priceImpactPct: '0.0012', route: ['Raydium CLMM'] }; },
  prepareEntrySwap: async a => { lastSwap = a; const tx = new Transaction({ feePayer: new PublicKey(a.owner), recentBlockhash: '11111111111111111111111111111111' }); tx.add(new TransactionInstruction({ programId: new PublicKey('MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr'), keys: [], data: Buffer.from('fake swap') })); const legacy = tx.serialize({ requireAllSignatures: false, verifySignatures: false }); return { transaction: legacy.toString('base64'), versioned: false, outAmount: String(BigInt(a.amountIn) * 2n), minimumAmountOut: String(BigInt(a.amountIn) * 2n * 97n / 100n), slippageBps: a.slippageBps, priceImpactPct: 0.12, route: ['Raydium CLMM'] }; },
  jupiterUsdPrices: async mints => new Map(mints.map(m => [m, m === WSOL ? 200 : m === RAY ? 2.4 : 0.001])),
  jupiterToken: async mint => (mint === FAKE_MINT ? { symbol: 'FAKE', name: 'Fake Coin', verified: false } : mint === RAY ? { symbol: 'RAY', name: 'Raydium', verified: true } : null),
};
AT._deps.dbc = async () => fakeDbc;
AT._deps.dexscreener = async mint => ({ pairs: [{ chainId: 'solana', dexId: 'raydium', pairAddress: 'Pair' + '1'.repeat(40), quoteToken: { symbol: 'SOL' }, priceUsd: '1.49', liquidity: { usd: 25_000 }, volume: { h24: 90_000 }, txns: { h24: { buys: 300, sells: 200 } }, priceChange: { h24: -4.2 }, pairCreatedAt: 1_690_000_000_000, url: `https://dexscreener.com/solana/${mint}` }] });
/* the SNS SDK as the server sees it in late October 2026: .sns resolves, .sol is past the SDK's cutoff slot, a program-owned name is refused */
const snsErr = type => { const e = new Error(`SNS ${type}`); e.type = type; return e; };
AT._deps.sns = async name => { if (name.endsWith('.sol')) throw snsErr('UnsupportedTld'); if (name === 'friend.sns') return friend; if (name === 'vault.sns') throw snsErr('PdaOwnerNotAllowed'); if (name === 'listed.sns') throw snsErr('CouldNotFindNftOwner'); if (name === 'escrow.sns') return PublicKey.findProgramAddressSync([Buffer.from('escrow')], new PublicKey('TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA'))[0].toBase58(); return ''; };
process.env.AGENT_SWAP_FEE_BPS = '50'; process.env.AGENT_SWAP_FEE_WALLET = owner; /* the fee wallet's RAY and FAKE accounts exist in `existing`; its USDC account does not */

// ---- resolution
assert.equal((await AT.resolveToken('sol')).mint, WSOL); assert.equal((await AT.resolveToken('$usdc')).symbol, 'USDC'); assert.equal((await AT.resolveToken(RAY)).symbol, 'RAY'); assert.equal((await AT.resolveToken('ray')).mint, RAY);
const solo = await AT.resolveToken('SOLO'); assert.equal(solo.name, 'Solo Coin'); step('tickers resolve: SOL/USDC built in, a mint, a Jupiter symbol (exact match, the deepest liquidity)');
await assert.rejects(AT.resolveToken('FAKE'), /ambiguous.*Fake Coin.*Fake Coin Two/s); await assert.rejects(AT.resolveToken('NOPE'), /no token called NOPE/); await assert.rejects(AT.resolveToken(Keypair.generate().publicKey.toBase58()), /not a token mint/);
step('an ambiguous ticker is refused with the candidates; an unknown ticker and a non-mint address are refused in words');
const acat = await AT.resolveToken('acat'); assert.equal(acat.symbol, 'ACAT'); assert.ok(acat.ember?.page.endsWith(`/t/${acat.mint}`)); step("an Ember coin's symbol resolves to its mint with its page");

// ---- the sheet
const sheet = await AT.tokenSheet(RAY); assert.equal(sheet.token.program, 'spl'); assert.equal(sheet.chain.freezeAuthority?.length > 30, true); assert.ok(sheet.warnings.some(w => /freeze authority is live/.test(w))); assert.ok(sheet.holders.top10Pct > 50 && sheet.warnings.some(w => /ten largest/.test(w))); assert.equal(sheet.market.dex.dex, 'raydium'); assert.ok(sheet.shield.length === 1 && !sheet.warnings.filter(w => /Shield/.test(w)).length, 'Shield repeats the freeze warning: folded, not doubled'); assert.ok(sheet.notes.includes('verified on Jupiter'));
step(`the research sheet: ${sheet.warnings.length} warnings (${sheet.warnings.map(w => w.split(' (')[0]).join(' · ').slice(0, 90)}…)`);
const sheet2 = await AT.tokenSheet(FAKE_MINT); assert.ok(sheet2.warnings.some(w => /ten largest/.test(w)) && !sheet2.warnings.some(w => /freeze/.test(w))); step('an SPL mint with no authorities: only the concentration warning');
{ /* a slow source cannot hold the sheet: DexScreener that never answers and a 400 ms Jupiter search still give a sheet in about the longest single bound (2.5 s), with Jupiter's figures and no dex block */
  const dexWas = AT._deps.dexscreener, searchWas = AT._deps.jupSearch; let pending; AT._deps.dexscreener = () => new Promise(r => { pending = setTimeout(() => r(null), 30_000); }); AT._deps.jupSearch = async q => { await new Promise(r => setTimeout(r, 400)); return searchWas(q); };
  const t0 = Date.now(); const slow = await AT.tokenSheet(RAY); const ms = Date.now() - t0; clearTimeout(pending); AT._deps.dexscreener = dexWas; AT._deps.jupSearch = searchWas;
  assert.equal(slow.market.dex, null); assert.ok(slow.market.priceUsd > 0 && slow.token.symbol === 'RAY'); assert.ok(ms >= 2400 && ms < 3400, `the sheet took ${ms} ms`); step(`a source that never answers is cut off: the sheet came back in ${ms} ms with Jupiter's price and no DexScreener block`); }

// ---- quotes and swaps
const q = await AT.quoteAny({ from: 'SOL', to: RAY, amount: '0.5' }); assert.equal(q.quote.amountIn, '0.5'); assert.equal(lastQuote.amountIn, toRaw('0.5', 9)); assert.equal(q.quote.platformFeeBps, 50); assert.equal(lastQuote.platformFeeBps, 50); step('quoteAny: 0.5 SOL → RAY, amounts in raw units, the fee on the quote (taken on the SOL side)');
const q2 = await AT.quoteAny({ from: RAY, to: 'USDC', amount: '3' }); assert.equal(q2.quote.platformFeeBps, 0); step('RAY → USDC: the fee side is USDC and the fee wallet has no USDC account, so no fee; the swap still quotes');
const sw = await AT.prepareSwapAny({ sender: owner, from: 'SOL', to: RAY, amount: '0.25' }); assert.equal(lastSwap.feeAccount, ataOf(WSOL, owner).toBase58(), 'the fee lands in the wrapped-SOL account, never in the memecoin'); assert.equal(lastSwap.platformFeeBps, 50); assert.ok(sw.transactionBase64 && sw.to.mint === RAY);
const sw2 = await AT.prepareSwapAny({ sender: owner, from: RAY, to: 'SOL', amount: '1' }); assert.equal(lastSwap.feeAccount, ataOf(WSOL, owner).toBase58()); assert.ok(sw2.quote.platformFeeBps === 50);
const sw3 = await AT.prepareSwapAny({ sender: owner, from: FAKE_MINT, to: RAY, amount: '1' }); assert.equal(lastSwap.feeAccount, ataOf(RAY, owner).toBase58(), 'token to token: the output mint when it is plain SPL and the account exists'); void sw3; step('prepareSwapAny: the fee sits on the SOL side of a buy and of a sell, on the SPL output of a token-to-token swap; Jupiter gets the account and the bps');
const tr = await AT.prepareAnyTrade({ sender: owner, side: 'buy', token: RAY, amount: '0.1' }); assert.equal(tr.coin.mint, RAY); assert.equal(tr.pay.ticker, 'SOL'); assert.equal(tr.pay.decimals, 9); assert.equal(tr.anyToken, true);
const ts = await AT.prepareAnyTrade({ sender: owner, side: 'sell', token: RAY, amount: '2', receive: 'USDC' }); assert.equal(ts.coin.mint, RAY); assert.equal(ts.pay.ticker, 'USDC'); assert.equal(ts.pay.decimals, 6); step('prepareAnyTrade: a buy pays SOL by default, a sell receives what is asked (USDC)');
await assert.rejects(AT.prepareSwapAny({ sender: owner, from: RAY, to: 'ray', amount: '1' }), /same token/); await assert.rejects(AT.prepareSwapAny({ sender: 'nope', from: RAY, to: 'SOL', amount: '1' }), /sender/); step('a swap of a token for itself and a bad sender are refused');

// ---- transfers
const sol = await AT.prepareTransfer({ sender: owner, to: friend, amount: '0.01', memo: 'hello' }); const solTx = Transaction.from(Buffer.from(sol.transactionBase64, 'base64')); assert.equal(solTx.instructions.length, 2); assert.equal(sol.token.symbol, 'SOL'); assert.equal(sol.memo, 'hello'); assert.equal(Buffer.from(sol.transactionBase64, 'base64')[0], 1); step('a SOL transfer with a memo: two instructions, one signer');
const tok = await AT.prepareTransfer({ sender: owner, to: 'Friend.SNS', token: FAKE_MINT, amount: '12.5' }); const tokTx = Transaction.from(Buffer.from(tok.transactionBase64, 'base64')); assert.equal(tok.toName, 'friend.sns'); assert.equal(tok.to, friend); assert.equal(tok.createsAccount, true); assert.equal(tokTx.instructions.length, 2); assert.equal(tok.receives, '12.5'); assert.equal(tok.kind, 'spl');
step("a token transfer to an SNS name: the name resolved (case folded), the recipient's account created, transferChecked, one signer");
await assert.rejects(AT.prepareTransfer({ sender: owner, to: friend, token: FAKE_MINT, amount: '6000' }), /holds 5000 FAKE, less than 6000/); await assert.rejects(AT.prepareTransfer({ sender: owner, to: owner, amount: '1' }), /sender itself/); await assert.rejects(AT.prepareTransfer({ sender: owner, to: 'nobody.sns', amount: '1' }), /not registered/);
await assert.rejects(AT.prepareTransfer({ sender: owner, to: 'friend.sol', amount: '1' }), e => /paused while SNS upgrades/.test(e.message) && e.message.includes(`friend.sns resolves to ${friend}`)); await assert.rejects(AT.prepareTransfer({ sender: owner, to: 'nobody.sol', amount: '1' }), /paused while SNS upgrades.*nobody\.sns is not registered either/);
await assert.rejects(AT.prepareTransfer({ sender: owner, to: 'vault.sns', amount: '1' }), /owned by a program account/); await assert.rejects(AT.prepareTransfer({ sender: owner, to: 'listed.sns', amount: '1' }), /tokenized as an NFT/); await assert.rejects(AT.prepareTransfer({ sender: owner, to: 'escrow.sns', amount: '1' }), /program-derived address/); await assert.rejects(AT.prepareTransfer({ sender: owner, to: 'what.ever.deep.sns', amount: '1' }), /a Solana address \(base58\) or an SNS name/);
step('refused in words: over the balance, to oneself, an unregistered name, a paused .sol name (with what its .sns twin resolves to), a program-owned name, an unreadable NFT name, a name held in a program-derived escrow, a malformed name');

// ---- receive, balances, history
const rc = await AT.receiveView({ address: owner, token: 'usdc', amount: '25' }); assert.equal(rc.tokenAccount, ataOf(USDC, owner).toBase58()); assert.equal(rc.solanaPay, `solana:${owner}?spl-token=${USDC}&amount=25`); step('receive: the USDC account and the Solana Pay link');
const w = await AT.walletView(owner); assert.equal(w.sol.amount, 1.75); assert.equal(w.tokens.length, 2); assert.equal(w.tokens[0].symbol, 'RAY'); assert.equal(w.tokens[1].symbol, 'FAKE'); assert.ok(w.totalUsd > 350 + 60 && w.totalUsd < 350 + 60 + 10); step(`balances: ${w.sol.amount} SOL, ${w.tokens.map(t => `${t.amount} ${t.symbol}`).join(', ')}, $${w.totalUsd.toFixed(0)} in all, priced and named`);
const h = await AT.historyView(owner, { limit: 5 }); assert.equal(h.rows.length, 2); assert.equal(h.rows[0].kind, 'swap'); assert.equal(h.rows[0].tokens[0].symbol, 'RAY'); assert.equal(h.rows[0].tokens[0].delta, 15); assert.equal(h.rows[0].solDelta, -0.25); assert.equal(h.rows[1].kind, 'send'); assert.equal(h.rows[1].solDelta, -1); assert.equal(h.rows[1].memo, '[4] rent');
step('history: a swap (−0.25 SOL, +15 RAY) and a send (−1 SOL, memo), the fee kept apart');
// ---- the demo helpers answer the same shapes
const ds = AT.demoSheet('ORE'); assert.equal(ds.token.program, 'token2022'); const dt = AT.demoAnyTrade({ sender: owner, side: 'buy', token: 'RAY', amount: '0.1' }); assert.ok(VersionedTransaction.deserialize(Buffer.from(dt.transactionBase64, 'base64'))); step('the demo answers the same shapes (sheet, trade) over canned figures');
console.log(`\nagent-tokens: ${n} checks passed`);
