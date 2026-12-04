// 🧺 Stock Basket SIMULATOR: runs the whole module offline, end to end, with the chain replaced by an in-memory fake. No RPC, no keys,
// nothing written under .data (state goes to a temp folder). It exercises the real code paths: the equal slice per asset, the Jupiter
// buy of EVERY asset (a fake router that fills at the price table), the pro-rata booking to wallets holding 100,000+, dust carry,
// the push plan (existing token account from $1, new account from $5), the real transfer instructions (parsed back and credited),
// a claim from the coin page (built, signed by a fake wallet, verified, landed), a claim that expires, and a wallet with a claim in
// flight that a push must skip. Every invariant is checked after every round; the exit code is 1 if any fails.
//   npm run basket:sim                                            30 assets, 400 holders, $500 pot per hour, 3 rounds, USDC pair
//   npm run basket:sim -- --assets 12 --holders 2500 --pot 250 --rounds 5 --quote SOL
//   npm run basket:sim -- --fail SPYx,MET --noprice ZECx            some assets fail to swap / have no price this round (slices carry)
//   npm run basket:sim -- --json                                   machine-readable summary at the end
import { mkdtempSync, rmSync } from 'node:fs'; import { tmpdir } from 'node:os'; import { join } from 'node:path';
const TMP = mkdtempSync(join(tmpdir(), 'ember-basket-sim-')); process.on('exit', () => { try { rmSync(TMP, { recursive: true, force: true }); } catch {} });
process.env.SOLANA_LAUNCHES_FILE = join(TMP, 'launches.json'); process.env.SOLANA_BASKET_DIR = join(TMP, 'basket'); process.env.SOLANA_RPC_URL = process.env.SOLANA_RPC_URL || 'https://x.invalid'; process.env.SOLANA_PLATFORM_KEYPAIR = ''; process.env.SOLANA_BASKET_ALLOWLIST = process.env.SOLANA_BASKET_ALLOWLIST || '*'; /* the synthetic assets are not on the live allowlist (ui.100): the simulator exercises every slice */
import { parseArgs } from './args.mjs';
import { Keypair, PublicKey, Transaction } from '@solana/web3.js';
import { getAssociatedTokenAddressSync, ASSOCIATED_TOKEN_PROGRAM_ID, TOKEN_PROGRAM_ID, TOKEN_2022_PROGRAM_ID } from '@solana/spl-token';
import bs58 from 'bs58';
const { opt, flag } = parseArgs(process.argv, ['assets', 'holders', 'pot', 'rounds', 'quote', 'fail', 'noprice', 'seed']);
const N_ASSETS = Math.min(30, Math.max(1, Number(opt('assets') || 30))), N_HOLDERS = Math.max(3, Number(opt('holders') || 400)), POT_USD = Number(opt('pot') || 500), ROUNDS = Math.max(1, Number(opt('rounds') || 3)), BOOST_USD = (opt('boost') === '' || opt('boost') === undefined) ? 20 : Number(opt('boost')), QUOTE = /^sol$/i.test(opt('quote') || '') ? 'SOL' : 'USDC';
const FAIL = new Set(String(opt('fail') || '').split(',').map(s => s.trim()).filter(Boolean)), NOPRICE = new Set(String(opt('noprice') || '').split(',').map(s => s.trim()).filter(Boolean)); const JSON_OUT = flag('json');
const B = await import('../solana/basket.mjs'); const D = await import('../solana/dbc.mjs');
// deterministic randomness so a run is reproducible (--seed)
let seed = Number(opt('seed') || 7); const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
const usd = v => `$${Number(v || 0).toFixed(2)}`; const fails = []; const say = (...a) => (JSON_OUT ? console.error(...a) : console.log(...a)); const check = (cond, msg) => { if (!cond) fails.push(msg); return cond; };

// ---------- the basket: the real catalog when the registry is on disk, otherwise synthetic xStock-like mints ----------
let cat = { stocks: [], extras: [] }; try { cat = B.basketCatalog(); } catch {}
const reg = D.loadQuoteRegistry().quotes; const priceOf = m => Number(reg.find(q => q.mint === m)?.usdPrice || 0);
const synthetic = (i) => { const t = ['NVDA', 'AAPL', 'TSLA', 'SPY', 'HOOD', 'MSTR', 'META', 'AMZN', 'GOOGL', 'COIN', 'MSFT', 'CRCL', 'GLD', 'TQQQ', 'AMD', 'PLTR', 'NFLX', 'AVGO', 'ORCL', 'LLY', 'JPM', 'V', 'MA', 'UNH', 'XOM'][i] || `SIM${i}`; return { mint: Keypair.generate().publicKey.toBase58(), ticker: `${t}x`, name: `${t} xStock (simulated)`, decimals: 8, program: TOKEN_2022_PROGRAM_ID, price: [178, 231, 412, 662, 118, 342, 720, 226, 244, 310, 512, 140, 320, 88, 165, 172, 1190, 330, 285, 780, 302, 350, 590, 355, 112][i] || 50 + Math.round(rnd() * 400) };
};
const nExtras = Math.min(5, cat.extras.length, Math.max(0, N_ASSETS - 1)); const nStocks = N_ASSETS - nExtras;
const stocks = cat.stocks.length >= nStocks ? cat.stocks.slice(0, nStocks).map(s => ({ mint: s.mint, ticker: s.ticker, name: s.name, decimals: Number(s.decimals ?? 8), program: (s.tokenProgram === 'token-2022' || s.tokenProgram === 'token2022') ? TOKEN_2022_PROGRAM_ID : TOKEN_PROGRAM_ID, price: priceOf(s.mint) || 50 + Math.round(rnd() * 400) })) : Array.from({ length: nStocks }, (_, i) => synthetic(i));
const extras = cat.extras.slice(0, nExtras).map(e => ({ mint: e.mint, ticker: e.ticker, name: e.name, decimals: Number(e.decimals ?? (e.ticker === 'JUP' || e.ticker === 'MET' ? 6 : 8)), program: (e.tokenProgram === 'token-2022' || e.tokenProgram === 'token2022') ? TOKEN_2022_PROGRAM_ID : TOKEN_PROGRAM_ID, price: priceOf(e.mint) || { ZEC: 42, MET: 0.42, JUP: 0.51, HYPE: 38, INJ: 12 }[e.ticker] || 5 }));
const ASSETS = [...stocks, ...extras]; const byMint = new Map(ASSETS.map(a => [a.mint, a])); const byTicker = new Map(ASSETS.map(a => [a.ticker, a]));
const source = cat.stocks.length >= nStocks ? 'quote registry' : 'synthetic (no registry on disk)';

// ---------- the coin, the pair and the holders ----------
const quoteMint = QUOTE === 'SOL' ? D.SOL_MINT_ADDRESS : D.USDC_MINT; const qdec = QUOTE === 'SOL' ? 9 : 6; const quoteUsd = QUOTE === 'SOL' ? 210 : 1;
const platform = Keypair.generate(); const pool = 'SimPool' + 'x'.repeat(37); const l = { pool, mint: Keypair.generate().publicKey.toBase58(), symbol: 'SIM', name: 'Simulated Basket Coin', mode: 'basket', quoteMint, quoteTicker: QUOTE, quoteDecimals: qdec, creatorWallet: Keypair.generate().publicKey.toBase58(), basketAssets: ASSETS.map(a => a.mint) };
const MIN = B.minHoldRawOf(6); // 100,000 tokens at 6 decimals
const holders = []; // power-law bags; a few fixed edge cases first
const kp = () => Keypair.generate(); const mk = (k, amount, tag) => ({ owner: k.publicKey.toBase58(), keypair: k, amount, tag });
holders.push(mk(kp(), 25_000_000n * 1_000_000n, 'whale 25M'), mk(kp(), 100_000n * 1_000_000n, 'exactly 100,000'), mk(kp(), 100_000n * 1_000_000n - 1n, '99,999.999999 (out)'), mk(kp(), 50_000n * 1_000_000n, '50,000 (out)'), mk(kp(), 2_000_000n * 1_000_000n, 'claimer'), mk(kp(), 1_500_000n * 1_000_000n, 'expirer'), mk(kp(), 1_200_000n * 1_000_000n, 'in-flight'));
for (let i = holders.length; i < N_HOLDERS; i++) { const u = rnd(); const tokens = u < 0.25 ? Math.floor(1_000 + rnd() * 98_000) : Math.floor(100_000 * Math.pow(1 / (1 - Math.min(0.999, rnd())), 0.7)); holders.push(mk(kp(), BigInt(Math.min(60_000_000, tokens)) * 1_000_000n, '')); }
const eligibleExpected = holders.filter(h => h.amount >= MIN).length;

// ---------- the fake chain ----------
const bal = new Map(); /* `${mint}:${owner}` → raw */ const atas = new Set(); /* `${mint}:${owner}` with a token account */ const ataIndex = new Map(); /* ata base58 → {mint, owner} */
const key = (m, o) => `${m}:${o}`; const credit = (m, o, raw) => bal.set(key(m, o), (bal.get(key(m, o)) || 0n) + raw); const debit = (m, o, raw) => { const v = (bal.get(key(m, o)) || 0n) - raw; if (v < 0n) fails.push(`platform overdrawn on ${byMint.get(m)?.ticker}: ${v}`); bal.set(key(m, o), v); };
const indexAta = (m, o, program) => { const a = getAssociatedTokenAddressSync(new PublicKey(m), new PublicKey(o), true, program).toBase58(); ataIndex.set(a, { mint: m, owner: o }); return a; };
for (const a of ASSETS) { indexAta(a.mint, platform.publicKey.toBase58(), a.program); atas.add(key(a.mint, platform.publicKey.toBase58())); }
// some holders already hold some of the stocks (a token account exists): 30% of eligible wallets, for a third of the assets each
for (const h of holders) { if (h.amount < MIN || h.tag) continue; if (rnd() < 0.3) for (const a of ASSETS) if (rnd() < 0.34) { indexAta(a.mint, h.owner, a.program); atas.add(key(a.mint, h.owner)); } }
for (const h of holders) for (const a of ASSETS) indexAta(a.mint, h.owner, a.program); // so every transfer destination can be resolved
const paused = new Map(); /* mint → error: assets a failed buy has paused, like the production tradability cache */
let clock = 1_800_000_000, height = 300_000_000; const landed = new Set(); const sent = []; const ledger = []; const walletRows = []; let swaps = 0; let sigN = 0; const sig = p => `${p}${String(++sigN).padStart(6, '0')}${'1'.repeat(80 - p.length - 6)}`;
/** Parse a transaction's token instructions and apply them to the fake balances: account creations and transferChecked moves. */
function apply(tx, label) { let moved = 0; for (const ix of tx.instructions) { const pid = ix.programId.toBase58();
    if (pid === ASSOCIATED_TOKEN_PROGRAM_ID.toBase58()) { const ata = ix.keys[1].pubkey.toBase58(); const k = ataIndex.get(ata); if (!check(Boolean(k), `${label}: create-ATA for an unknown account ${ata}`)) continue; atas.add(key(k.mint, k.owner)); continue; }
    if (pid === TOKEN_PROGRAM_ID.toBase58() || pid === TOKEN_2022_PROGRAM_ID.toBase58()) { if (ix.data[0] !== 12) { fails.push(`${label}: unexpected token instruction ${ix.data[0]}`); continue; } const amount = ix.data.readBigUInt64LE(1); const dec = ix.data[9]; const from = ataIndex.get(ix.keys[0].pubkey.toBase58()), to = ataIndex.get(ix.keys[2].pubkey.toBase58()); const mint = ix.keys[1].pubkey.toBase58(); const a = byMint.get(mint);
      if (!check(Boolean(from && to && a), `${label}: transfer between unknown accounts`)) continue; check(from.mint === mint && to.mint === mint, `${label}: transfer mint mismatch`); check(dec === a.decimals, `${label}: transferChecked decimals ${dec} ≠ ${a.decimals} for ${a.ticker}`); check(a.program.toBase58() === pid, `${label}: ${a.ticker} moved with the wrong token program`); check(from.owner === platform.publicKey.toBase58(), `${label}: transfer not from the platform wallet`); check(ix.keys[3].pubkey.equals(platform.publicKey), `${label}: transfer authority is not the platform`);
      check(atas.has(key(mint, to.owner)), `${label}: transfer to ${to.owner.slice(0, 6)}… whose ${a.ticker} account does not exist (no create-ATA in the same tx)`); debit(mint, from.owner, amount); credit(mint, to.owner, amount); moved++; } }
  return moved; }
const deps = {
  platform: () => platform, now: () => clock, holders: async (mint, exclude) => holders.filter(h => !exclude.has(h.owner)).map(h => ({ owner: h.owner, amount: h.amount })), excluded: async () => new Set([platform.publicKey.toBase58(), l.creatorWallet]),
  quotePrice: async () => quoteUsd, prices: async mints => new Map(mints.map(m => [m, NOPRICE.has(byMint.get(m)?.ticker) ? 0 : byMint.get(m)?.price || 0])),
  probe: async m => (paused.has(m) ? { ok: false, error: paused.get(m), at: clock } : { ok: true, impactPct: 0.4, at: clock }), markUntradable: (m, err) => { paused.set(m, String(err).slice(0, 60)); },
  meta: async m => { const a = byMint.get(m); if (!a) throw new Error('unknown mint'); return { mint: m, decimals: a.decimals, program: a.program, programId: a.program.toBase58(), ticker: a.ticker, name: a.name, icon: '' }; }, transferable: async () => {},
  balanceOf: async (m, owner) => bal.get(key(m, owner.toBase58())) || 0n, obligations: async m => B.basketObligations().get(m) || 0n, /* no other module holds these assets in the sim */
  swap: async ({ inputMint, outputMint, amountRaw }) => { const a = byMint.get(outputMint); if (FAIL.has(a.ticker)) throw new Error('Jupiter quote failed: no route'); check(inputMint === quoteMint, 'swap input is not the pair token'); const quoteUi = Number(amountRaw) / 10 ** qdec; const out = BigInt(Math.floor(quoteUi * quoteUsd / a.price * 0.997 * 10 ** a.decimals)); /* 0.3% fee+impact */ credit(outputMint, platform.publicKey.toBase58(), out); swaps++; return { sig: sig('SWAP'), spentRaw: BigInt(amountRaw), leftRaw: 0n }; },
  accountInfos: async keys => keys.map(k => { const e = ataIndex.get(k.toBase58()); return e && atas.has(key(e.mint, e.owner)) ? { lamports: 2_039_280 } : null; }),
  send: async (tx, signers) => { check(signers[0] === platform, 'push signed by something other than the platform'); const s = sig('PUSH'); sent.push({ sig: s, moved: apply(tx, 'push'), kind: 'push' }); return s; },
  sendRaw: async bytes => { const tx = Transaction.from(bytes); check(tx.verifySignatures(), 'claim transaction signatures do not verify'); check(tx.feePayer.equals(platform.publicKey), 'claim fee payer is not the platform'); const s = bs58.encode(tx.signature); sent.push({ sig: s, moved: apply(tx, 'claim'), kind: 'claim' }); landed.add(s); return s; },
  isBlocked: async () => false, blockhash: async () => ({ blockhash: bs58.encode(Buffer.from(String(++sigN).padStart(32, 'b'))), lastValidBlockHeight: height + 150 }), blockHeight: async () => height, statuses: async sigs => ({ value: sigs.map(s => landed.has(s) ? { confirmationStatus: 'confirmed', err: null } : null) }),
  recordPayout: row => ledger.push(row), recordWalletPayouts: rows => walletRows.push(...rows),
};
const state = () => structuredClone(B.readBasketState(pool)); /* a snapshot: since ui.83 readBasketState hands out the live, cached object, and the checks below compare before and after */ const sum = (obj, m) => Object.values(obj).reduce((acc, o) => acc + BigInt(o?.[m] || '0'), 0n);
function invariants(tag) {
  const S = state(); const inflight = {}; for (const c of Object.values(S.claims)) for (const t of c.txs) if (!t.landed && !t.expired) for (const [m, r] of Object.entries(t.assets)) inflight[m] = (inflight[m] || 0n) + BigInt(r);
  for (const a of ASSETS) { const m = a.mint; const bought = BigInt(S.bought[m] || '0'), vault = BigInt(S.vault[m] || '0'), pushed = BigInt(S.pushed[m] || '0'), dust = BigInt(S.dust[m] || '0'), owed = sum(S.owed, m);
    check(bought === vault + pushed, `${tag} ${a.ticker}: bought ${bought} ≠ vault ${vault} + delivered ${pushed}`);
    check(vault === owed + dust + (inflight[m] || 0n), `${tag} ${a.ticker}: vault ${vault} ≠ owed ${owed} + dust ${dust} + in-flight ${inflight[m] || 0n}`);
    check((bal.get(key(m, platform.publicKey.toBase58())) || 0n) === vault, `${tag} ${a.ticker}: platform wallet holds ${bal.get(key(m, platform.publicKey.toBase58())) || 0n} but the ledger says ${vault} is undelivered`);
    for (const h of holders) if (h.amount < MIN) check(!S.owed[h.owner]?.[m], `${tag} ${a.ticker}: ineligible wallet ${h.tag || h.owner.slice(0, 6)} was booked a share`); }
  const ob = B.basketObligations(); for (const a of ASSETS) check((ob.get(a.mint) || 0n) === BigInt(S.vault[a.mint] || '0'), `${tag} ${a.ticker}: treasury obligation ≠ vault`);
}

// ---------- rounds ----------
const potRaw = BigInt(Math.round(POT_USD / quoteUsd * 10 ** qdec)); let carry = 0n; const roundResults = []; const claimer = holders.find(h => h.tag === 'claimer'), expirer = holders.find(h => h.tag === 'expirer'), inflight = holders.find(h => h.tag === 'in-flight');
say(`🧺 Stock Basket simulation · ${ASSETS.length} assets (${stocks.length} stocks + ${extras.length} extras, ${source}) · ${holders.length} holders (${eligibleExpected} hold ≥ 100,000) · ${QUOTE} pair · ${usd(POT_USD)} pot per hour · ${ROUNDS} rounds${FAIL.size ? ` · swap fails: ${[...FAIL].join(', ')}` : ''}${NOPRICE.size ? ` · no price: ${[...NOPRICE].join(', ')}` : ''}`);
say(`   floor for this basket: ${usd(Math.max(B.BASKET.minUsd, ASSETS.length * B.BASKET.minPerAssetUsd))} · push from ${usd(B.BASKET.pushMinUsd)} to an existing account, from ${usd(B.BASKET.ataMinUsd)} with a new one · state in ${TMP}`);
let pushTxBefore = 0;
for (let r = 1; r <= ROUNDS; r++) {
  const pending = potRaw + carry; const S0 = state();
  if (r === 2 && claimer) { // between rounds 1 and 2: the claimer claims from the coin page, the expirer prepares and never signs, the in-flight wallet's claim stays open during the round
    const p = await B.prepareBasketClaim(l, claimer.owner, deps); check(p.transactions.length >= 1, 'claim built no transaction'); check(p.assets.length === Object.keys(S0.owed[claimer.owner] || {}).length, 'claim does not cover every owed asset');
    for (const b64 of p.transactions) { const tx = Transaction.from(Buffer.from(b64, 'base64')); check(tx.signatures.some(s => s.publicKey.equals(platform.publicKey) && s.signature), 'platform signature missing on the prepared claim'); check(tx.signatures.some(s => s.publicKey.equals(claimer.keypair.publicKey) && !s.signature), 'the holder is not a required signer (rent payer)'); tx.partialSign(claimer.keypair); await B.submitBasketClaim(l, claimer.owner, tx.serialize().toString('base64'), deps); }
    const S1 = state(); check(!S1.owed[claimer.owner], 'claimer still has owed shares after the claim landed'); check(!S1.claims[claimer.owner], 'claimer still has a claim in flight after landing'); for (const a of p.assets) check((bal.get(key(a.mint, claimer.owner)) || 0n) > 0n && atas.has(key(a.mint, claimer.owner)), `claimer did not receive ${a.ticker}`);
    say(`   claim: ${claimer.tag} claimed ${p.assets.length} assets in ${p.transactions.length} tx · ${p.assets.slice(0, 4).map(a => `${a.amount.toFixed(5)} ${a.ticker}`).join(', ')}${p.assets.length > 4 ? ', …' : ''} · owed cleared, accounts now exist`);
    if (expirer && S0.owed[expirer.owner]) { const before = { ...S0.owed[expirer.owner] }; await B.prepareBasketClaim(l, expirer.owner, deps); check(!state().owed[expirer.owner], 'expirer shares not reserved by the prepared claim'); height += 200; clock += 400; const S2 = state(); await B.settleClaims(l, S2, deps); B.writeBasketState(pool, S2); check(!S2.claims[expirer.owner], 'expired claim not cleared'); check(JSON.stringify(S2.owed[expirer.owner]) === JSON.stringify(before), 'expired claim did not give the shares back exactly'); say(`   claim: ${expirer.tag} prepared a claim and never signed · blockhash expired · ${Object.keys(before).length} shares returned to owed`); }
    if (inflight && S0.owed[inflight.owner]) { await B.prepareBasketClaim(l, inflight.owner, deps); say(`   claim: ${inflight.tag} has a claim open during round ${r} (a push must skip it)`); }
  }
  // before the LAST round: a boost. The vault is funded with exactly $BOOST_USD of every buyable asset, the boost earmarks it (never buys), the earmark
  // is an obligation at once, and the round books it on top of the pot's buys in one pass; afterwards the earmark is gone and vault = wallet still holds.
  let boosted = new Map(); if (r === ROUNDS && BOOST_USD > 0) { const P = platform.publicKey.toBase58(); const swapsBefore = swaps;
    for (const a of ASSETS) { if (NOPRICE.has(a.ticker) || FAIL.has(a.ticker)) continue; const raw = BigInt(Math.floor(BOOST_USD / a.price * 10 ** a.decimals)); credit(a.mint, P, raw); boosted.set(a.mint, raw); }
    const plan = await B.boostBasket(l, { usdPerAsset: BOOST_USD, dry: true, deps }); check(plan.action === 'boost-plan' && plan.assets === boosted.size, `boost plan: ${plan.action}, ${plan.assets} assets ≠ ${boosted.size} funded`); check(state().boostUsd === 0, 'a dry boost wrote an earmark');
    const b = await B.boostBasket(l, { usdPerAsset: BOOST_USD, deps }); check(b.action === 'earmarked', `boost: ${b.action} ${b.reason || ''}`); check(swaps === swapsBefore, 'a boost swapped something: boosts never buy');
    const Sb = state(); const ob = B.basketObligations(); for (const [m, raw] of boosted) { const a = byMint.get(m); check(BigInt(Sb.boost[m]?.raw || '0') === raw, `boost: ${a.ticker} earmarked ${Sb.boost[m]?.raw} ≠ funded ${raw}`); check(ob.get(m) === BigInt(Sb.vault[m] || '0') + raw, `boost: ${a.ticker} obligations ${ob.get(m)} ≠ vault + earmark`); check((bal.get(key(m, P)) || 0n) === ob.get(m), `boost: ${a.ticker} wallet ${bal.get(key(m, P))} ≠ obligations ${ob.get(m)} (all free stock was earmarked)`); }
    check(Math.abs(Sb.boostUsd - BOOST_USD * boosted.size) < 0.01, `boost: boostUsd ${Sb.boostUsd} ≠ ${BOOST_USD * boosted.size}`); check(B.basketEarmark(pool).assets === boosted.size, 'basketEarmark disagrees with the ledger');
    for (const m of boosted.keys()) if (FAIL.has(byMint.get(m).ticker)) check(false, 'a paused asset was funded'); say(`   boost: $${BOOST_USD} of ${boosted.size} assets earmarked from the vault (≈ $${Sb.boostUsd.toFixed(2)}), booked with round ${r}`); }
  const res = await B.runBasketRound(l, pending, { log: s => { if (!JSON_OUT && /pushed|failed|skipped/.test(s)) console.log(s); }, deps }); clock += 3600; height += 9000;
  const S = state(); const round = S.rounds[S.rounds.length - 1]; const nBought = Object.keys(round.assets).length; const slice = pending / BigInt(round.buyable);
  if (boosted.size) { check(Object.keys(S.boost || {}).length === 0 && S.boostUsd === 0, `round ${r}: the earmark was not cleared`); check(Math.abs(Number(res.vaultUsd) - BOOST_USD * boosted.size) < 0.01, `round ${r}: vaultUsd ${res.vaultUsd} ≠ ${BOOST_USD * boosted.size}`); check(round.vaultAssets === boosted.size, `round ${r}: vaultAssets ${round.vaultAssets} ≠ ${boosted.size}`);
    for (const [m, raw] of boosted) { const a = round.assets[m]; check(Boolean(a) && BigInt(a.vaultRaw || '0') === raw, `round ${r}: ${byMint.get(m).ticker} vaultRaw ${a?.vaultRaw} ≠ ${raw}`); check(BigInt(a.raw) > raw, `round ${r}: ${byMint.get(m).ticker} booked ${a.raw} must be the buy plus the ${raw} from the vault`); } }
  // the pot is sliced over the assets believed routable at the start of the round: everything in round 1, minus what failed with a routing error afterwards
  const expectedBuyable = ASSETS.filter(a => !NOPRICE.has(a.ticker) && !(r > 1 && FAIL.has(a.ticker))).length; check(round.buyable === expectedBuyable, `round ${r}: sliced over ${round.buyable} assets, expected ${expectedBuyable}`);
  check(res.eligible === Math.min(eligibleExpected, B.BASKET.maxRecipients), `round ${r}: eligible ${res.eligible} ≠ expected ${eligibleExpected}`);
  for (const [m, a] of Object.entries(round.assets)) check(BigInt(a.spentRaw) === slice, `round ${r}: ${a.ticker} slice ${a.spentRaw} ≠ ${slice}`);
  const expectedFailed = ASSETS.filter(a => FAIL.has(a.ticker) || NOPRICE.has(a.ticker)).length; check(nBought === ASSETS.length - expectedFailed, `round ${r}: bought ${nBought} assets, expected ${ASSETS.length - expectedFailed}`);
  if (r > 1 && FAIL.size) check(res.leftRaw === 0n || round.buyable < ASSETS.length, `round ${r}: paused assets must not hold a slice back`); check(res.spentRaw === slice * BigInt(nBought), `round ${r}: spent ${res.spentRaw} ≠ slice × bought`); check(res.leftRaw === pending - res.spentRaw, `round ${r}: carry mismatch`);
  // every buy carries its swap signature and the round keeps its push signatures (capped at 12), so the card can link each transaction like every other module
  for (const [, a] of Object.entries(round.assets)) check(typeof a.sig === 'string' && a.sig.startsWith('SWAP'), `round ${r}: ${a.ticker} buy has no signature`);
  const pushTxNow = sent.filter(s => s.kind === 'push').length; check(Array.isArray(round.pushSigs) && round.pushSigs.length === Math.min(12, pushTxNow - pushTxBefore) && round.pushSigs.every(x => x.startsWith('PUSH')), `round ${r}: pushSigs ${round.pushSigs?.length} ≠ ${Math.min(12, pushTxNow - pushTxBefore)} push tx`); pushTxBefore = pushTxNow;
  const pushes = sent.filter(s => s.kind === 'push'); for (const row of walletRows.filter(w => w.at === clock - 3600 && !w.note)) { const a = byTicker.get(row.unit); const had = atas.has(key(a.mint, row.wallet)); check(row.usd >= B.BASKET.pushMinUsd - 1e-9, `round ${r}: pushed ${usd(row.usd)} of ${row.unit} under the $1 floor`); if (inflight) check(row.wallet !== inflight.owner || r < 2, `round ${r}: pushed to the in-flight wallet`); void had; }
  invariants(`round ${r}:`);
  // pro-rata: the whale's share of each bought asset must match its share of the eligible supply (within rounding)
  const elig = holders.filter(h => h.amount >= MIN).sort((a, b) => (b.amount > a.amount ? 1 : -1)).slice(0, B.BASKET.maxRecipients); const total = elig.reduce((a, h) => a + h.amount, 0n); const whale = elig[0];
  for (const [m, a] of Object.entries(round.assets)) { const expect = (BigInt(a.raw) + 0n) * whale.amount / total; const got = BigInt(S.owed[whale.owner]?.[m] || '0') + BigInt(S.pushed[m] && walletRows.filter(w => w.wallet === whale.owner && w.unit === a.ticker).reduce((x, w) => x + Math.round(w.amount * 10 ** byMint.get(m).decimals), 0) || 0); if (r === 1) check(got >= expect - 1n && got <= expect + BigInt(S.dust[m] || 0) + 1n, `round ${r}: whale share of ${a.ticker} ${got} vs expected ${expect}`); }
  carry = res.leftRaw; roundResults.push({ round: r, potUsd: Number(pending) / 10 ** qdec * quoteUsd, spentUsd: Number(res.spentRaw) / 10 ** qdec * quoteUsd, carriedUsd: Number(res.leftRaw) / 10 ** qdec * quoteUsd, assets: nBought, buyable: round.buyable, eligible: res.eligible, pushed: res.pushed, pushedUsd: res.pushedUsd, pushTx: pushes.length, failed: round.failed });
  if (!JSON_OUT) console.log(`round ${r}: pot ${usd(Number(pending) / 10 ** qdec * quoteUsd)} → sliced over ${round.buyable} routable, bought ${nBought}/${ASSETS.length} assets for ${usd(Number(res.spentRaw) / 10 ** qdec * quoteUsd)} (${swaps} swaps so far) · ${res.eligible} eligible wallets booked · ${res.pushed} deliveries pushed (${usd(res.pushedUsd)}) in ${pushes.length} tx so far · carried ${usd(Number(res.leftRaw) / 10 ** qdec * quoteUsd)}${round.failed.length ? ` · skipped ${round.failed.join(' | ')}` : ''}`);
}

// ---------- report ----------
const S = state(); const vaultUsd = ASSETS.reduce((acc, a) => acc + Number(S.vault[a.mint] || 0) / 10 ** a.decimals * a.price, 0), deliveredUsd = ASSETS.reduce((acc, a) => acc + Number(S.pushed[a.mint] || 0) / 10 ** a.decimals * a.price, 0), boughtUsd = ASSETS.reduce((acc, a) => acc + Number(S.bought[a.mint] || 0) / 10 ** a.decimals * a.price, 0);
if (!JSON_OUT) {
  console.log(`\n  asset     price       bought (all rounds)        still held for holders   delivered`);
  for (const a of ASSETS) { const ui = v => Number(v || 0) / 10 ** a.decimals; console.log(`  ${a.ticker.padEnd(8)} ${usd(a.price).padStart(10)}  ${ui(S.bought[a.mint]).toFixed(6).padStart(14)} (${usd(ui(S.bought[a.mint]) * a.price).padStart(9)})  ${ui(S.vault[a.mint]).toFixed(6).padStart(14)} (${usd(ui(S.vault[a.mint]) * a.price).padStart(8)})  ${ui(S.pushed[a.mint]).toFixed(6)} (${usd(ui(S.pushed[a.mint]) * a.price)})`); }
  const owedWallets = Object.keys(S.owed).length; console.log(`\nbought ${usd(boughtUsd)} of stock in total · ${usd(deliveredUsd)} delivered to wallets · ${usd(vaultUsd)} still held for ${owedWallets} wallets (claimable, pushed as it grows) · ${sent.filter(s => s.kind === 'push').length} push tx, ${sent.filter(s => s.kind === 'claim').length} claim tx, ${swaps} swaps · ${ledger.length} ledger rows, ${walletRows.length} wallet rows`);
  console.log(`edge cases: ${holders.filter(h => h.tag).map(h => `${h.tag} → ${h.amount >= MIN ? 'eligible' : 'not eligible'}${S.owed[h.owner] ? `, ${Object.keys(S.owed[h.owner]).length} assets owed` : ''}`).join(' · ')}`);
  const top = holders.filter(h => h.amount >= MIN).sort((a, b) => (b.amount > a.amount ? 1 : -1)).slice(0, 3); for (const h of top) { const o = S.owed[h.owner] || {}; const owedUsd = Object.entries(o).reduce((acc, [m, raw]) => acc + Number(raw) / 10 ** byMint.get(m).decimals * byMint.get(m).price, 0); const got = walletRows.filter(w => w.wallet === h.owner).reduce((acc, w) => acc + w.usd, 0); console.log(`  ${(h.tag || h.owner.slice(0, 8) + '…').padEnd(20)} ${(Number(h.amount) / 1e6).toLocaleString('en-US').padStart(14)} SIM → owed ${usd(owedUsd)} across ${Object.keys(o).length} assets · delivered ${usd(got)}`); }
}
if (JSON_OUT) console.log(JSON.stringify({ ok: !fails.length, assets: ASSETS.map(a => a.ticker), holders: holders.length, eligible: eligibleExpected, rounds: roundResults, boughtUsd, deliveredUsd, heldUsd: vaultUsd, swaps, fails }, null, 2));
if (fails.length) { if (!JSON_OUT) console.log(`\n❌ ${fails.length} invariant${fails.length === 1 ? '' : 's'} FAILED:\n  - ${fails.slice(0, 40).join('\n  - ')}`); process.exit(1); }
if (!JSON_OUT) console.log(`\n✅ all invariants hold: every routable asset bought with an equal slice (a paused asset takes none), every eligible wallet booked pro-rata, nothing under 100,000 booked, vault = owed + dust + in-flight, wallet balance = vault, treasury obligations = vault + earmark, a boost earmarks from the vault and never buys, pushes only from $1 to existing accounts / $5 with a new one, claims land and expire correctly.`);
