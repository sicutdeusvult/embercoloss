// 🟣 A launch on Meteora DLMM Pro, executed: `npm run test:dlmm` (after `npm run pro:fixture` and `npm run block0:fixture`; without the
// fixtures every test here skips itself and says why). Every transaction Ember's engine builds (the creator's mint, the pool, the two
// positions, the deposits, the lock, swaps, fee claims, the graduation) is run by Meteora's own dlmm-pro binary in a local bank
// (tests/helpers/dlmm-world.mjs). What is asserted is what is then on that chain. The binary is the one Meteora's SDK repository ships for its
// own tests; nothing here claims it is the build deployed on mainnet.
import test from 'node:test'; import assert from 'node:assert/strict';
import { Transaction, SystemProgram } from '@solana/web3.js';
import { TOKEN_2022_PROGRAM_ID, createAssociatedTokenAccountIdempotentInstruction, createSyncNativeInstruction } from '@solana/spl-token';
import { dlmmWorld, worldMissing, SOL, SUPPLY, Keypair, PublicKey } from './helpers/dlmm-world.mjs';

const missing = worldMissing(); const skip = missing ? `LiteSVM world not available: ${missing}` : false;
process.env.SOLANA_RPC_URL ||= 'https://rpc.invalid';
const ROCKET = Array.from({ length: 16 }, (_, i) => 1.35 ** i); const WALL = Array.from({ length: 16 }, (_, i) => 0.78 ** i);
const near = (a, b, tol, what) => assert.ok(Math.abs(Number(a) - Number(b)) <= tol * Math.abs(Number(b)), `${what}: ${a} vs ${b}`);
const refused = async (fn, re, what) => { let err = null; try { await fn(); } catch (e) { err = e; } assert.ok(err, `${what}: it went through`); const text = `${err.message}\n${(err.logs || []).join('\n')}`; assert.match(text, re, what); };

test('🟣 the creator signs ONE transaction; the platform opens the pool in the seconds after: the supply is exact, nothing is left with the platform, and what it laid out is what the creator paid it', { skip }, async () => {
  const W = await dlmmWorld(); try {
    const r = await W.launch(); const { l, built, a } = r; const plan = W.E.planOf(l);
    assert.ok(r.bytes <= 1232 - 110, `the creator's transaction leaves room for the memo and the wallet's signature (${r.bytes} bytes)`); assert.equal(r.paidIn, built.costLamports, 'the launch cost reaches the platform inside that transaction');
    assert.equal(r.txs.length, 3, 'pool · the two positions · curve, reserve and lock'); for (const t of r.txs) assert.ok(t.bytes <= 1232);
    assert.ok(r.platformSpent > 0 && r.platformSpent <= built.costLamports, `what the platform laid out (${r.platformSpent}) is covered by what the creator paid it (${built.costLamports})`); assert.ok(built.costLamports - r.platformSpent < 3_000_000, 'and not by much more');
    assert.equal((await W.B.connection.getTokenSupply(a.x)).value.amount, SUPPLY.toString(), 'one billion, to the base unit'); assert.equal(W.B.tokenOf(a.reserveX).amount, plan.curveTokens + plan.reserveTokens); assert.equal(W.B.tokenOf(a.platformX).amount, plan.dustRaw);
    const mint = await W.B.connection.getAccountInfo(a.x); assert.equal(mint.data.readUInt32LE(0), 0, 'the mint authority is gone'); assert.equal(mint.data.readUInt32LE(46), 0, 'there never was a freeze authority');
    const st = await W.X.readPool(a.pool); assert.deepEqual(W.X.checkPool(W.S, st, l, { platform: W.platform.publicKey }), [], 'the pool is the launch\'s pool'); assert.equal(st.pool.creator.toBase58(), W.creator.publicKey.toBase58(), 'its creator is the coin\'s creator');
    assert.equal(st.gate.reachedTarget, false); assert.equal(st.gate.targetIncreaseBps, plan.targetIncreaseBps); assert.equal(st.gate.swapPoint.toString(), l.dlmm.openPoint, 'the time gate is the opening point'); assert.equal(l.dlmm.stage, 'live');
    const curve = await W.X.readPosition(a.curveNft.publicKey), lock = await W.X.readPosition(a.lockNft.publicKey);
    assert.deepEqual(curve.slots.map(s => [s.lower, s.upper, s.unlocked, s.locked]), [[plan.t0, plan.tu, plan.ranges[0].liquidity, 0n]]);
    assert.deepEqual(lock.slots.map(s => [s.lower, s.upper, s.unlocked, s.locked]), [[plan.minTick, plan.tu, 0n, 0n], [plan.tu, plan.maxTick, 0n, plan.reserveLiquidity], [plan.minTick, plan.tu - plan.tickSpacing, 0n, 0n]], 'the reserve is locked for good; the two ranges the graduation can need stand empty');
    const again = await W.L.completeLaunch(l, { save: p => Object.assign(l.dlmm, p) }); assert.equal(again.signatures.length, 0, 'asked again, it finds nothing left to do');
    const state = W.E.stateFrom(l, st); assert.equal(state.isMigrated, false); assert.equal(state.quoteReserve, '0'); assert.equal(state.migrationThreshold, plan.thresholdRaw.toString()); assert.equal(state.creator, W.creator.publicKey.toBase58());
    const cto = W.E.stateFrom({ ...l, creatorWallet: W.bob.publicKey.toBase58() }, st); assert.equal(cto.creator, W.bob.publicKey.toBase58()); assert.equal(cto.raw.st.poolState.creator.toBase58(), W.bob.publicKey.toBase58(), 'the creator the keeper pays is the one on the record (a DLMM Pro pool has no creator role to hand over): a Council CTO moves it'); assert.equal(l.dlmm.creator, W.creator.publicKey.toBase58(), 'the launch keeps who signed it');
  } finally { W.cleanup(); }
});

test('🟣 the launch signer: the transaction that makes a pool carries the launchpad\'s memo signed by the launch signer (the platform itself when no key is set; SOLANA_LAUNCH_SIGNER_KEYPAIR when one is), on SOL and on a pair with a token badge, and it still fits one transaction', { skip }, async () => {
  const W = await dlmmWorld(); try {
    const said = sig => (W.B.history.get(sig)?.logs || []).filter(s => /Signed by|Memo \(len/.test(s)).map(s => s.replace('Program log: ', '')); /* the Memo program writes who signed and what; it fails a transaction whose named signer did not sign */
    const a = await W.launch({ symbol: 'MARKA' }); assert.equal(a.l.dlmm.poolSig, a.txs[0].sig, 'the pool is the platform\'s first transaction'); assert.equal(a.l.dlmm.launchSigner, W.platform.publicKey.toBase58(), 'no key set: the platform wallet is the launch signer, as on a curve launch');
    assert.deepEqual(said(a.l.dlmm.poolSig), [`Signed by ${W.platform.publicKey.toBase58()}`, 'Memo (len 21): "ember-launchpad:MARKA"']);
    const signer = Keypair.generate(); W.P._deps.launchSigner = () => signer; /* a dedicated key, as SOLANA_LAUNCH_SIGNER_KEYPAIR sets one */
    const b = await W.launch({ symbol: 'MARKB' }); assert.equal(b.l.dlmm.launchSigner, signer.publicKey.toBase58()); assert.deepEqual(said(b.l.dlmm.poolSig), [`Signed by ${signer.publicKey.toBase58()}`, 'Memo (len 21): "ember-launchpad:MARKB"'], 'the dedicated key signed the pool\'s creation');
    assert.ok(b.txs[0].bytes <= 1232 && b.txs[0].bytes > a.txs[0].bytes, `one more signature and one more key, and it fits (${a.txs[0].bytes} → ${b.txs[0].bytes} bytes)`); assert.equal(W.B.lamports(signer.publicKey), 0, 'the launch signer pays nothing and holds nothing');
    for (const t of b.txs.slice(1)) assert.deepEqual(said(t.sig), [], 'the positions and the deposits are the platform\'s alone: the mark is on the pool\'s creation');
    const st = await W.X.readPool(b.l.pool); assert.equal(st.exists, true); assert.equal(W.X.checkPool(W.S, st, b.l, { platform: W.platform.publicKey }).length, 0, 'the pool is the same pool: its payer and the owner of its positions is still the platform');
    const pair = await W.newQuote({ badge: true }); const c = await W.launch({ symbol: 'ABCDEFGHIJ', quoteMint: pair, quoteDecimals: 6, quoteUsd: 1 }); /* the heaviest pool transaction: a pair with Meteora\'s badge, the longest symbol, a second signer */
    assert.ok(c.txs[0].bytes <= 1232, `a badge pair's pool transaction fits with the mark (${c.txs[0].bytes} bytes)`); assert.deepEqual(said(c.l.dlmm.poolSig), [`Signed by ${signer.publicKey.toBase58()}`, 'Memo (len 26): "ember-launchpad:ABCDEFGHIJ"']);
    const mark = await W.L.launchMark({ symbol: 'X' }, W.platform.publicKey); assert.equal(mark.text, 'ember-launchpad:X'); assert.equal(mark.signers.length, 1); W.P._deps.launchSigner = null; assert.equal((await W.L.launchMark({ symbol: 'X' }, W.platform.publicKey)).signers.length, 0, 'the platform is not listed twice when it is the signer itself');
  } finally { W.cleanup(); }
});

test('🟣 the gate: nobody trades before the opening, nobody but the platform adds liquidity before graduation, and nobody, the platform included, takes any out', { skip }, async () => {
  const W = await dlmmWorld(); try {
    const { l, a } = await W.launch(); const plan = W.E.planOf(l);
    await refused(() => W.trade(l, W.alice, 100_000_000n), /trading on TEST opens/, 'a buy before the opening is refused in words');
    await refused(async () => { const q = { amountIn: 100_000_000n, tickArrays: W.S.tickArraysForRanges(a.pool, [{ tickLowerId: plan.t0, tickUpperId: plan.tu }], plan.tickSpacing), tickArrayBitmapExtension: null }; await W.B.send(new Transaction().add(...await W.X.swapInstructions({ a, user: W.alice.publicKey, sell: false, amountIn: q.amountIn, minimumOut: 1n, quoted: q })), [W.alice]); }, /InvalidActivationAccess|6040|0x1798/i, 'and by the program itself, whatever a client says');
    W.warpTo(Number(l.dlmm.openPoint) + 1); await W.trade(l, W.alice, 2_000_000_000n);
    const nft = Keypair.generate(); await refused(async () => W.B.send(new Transaction().add(await W.X.openPositionInstruction({ a, nftMint: nft.publicKey, owner: W.alice.publicKey, payer: W.alice.publicKey, ranges: [{ lower: plan.t0, upper: plan.tu }], spacing: plan.tickSpacing }), await W.X.addLiquidityInstruction({ a, nftMint: nft.publicKey, owner: W.alice.publicKey, spacing: plan.tickSpacing, deposits: [{ slot: 0, range: { lower: plan.t0, upper: plan.tu }, liquidity: 1_000_000n }], maxX: 10n ** 12n, maxY: 10n ** 12n })), [W.alice, nft]), /InvalidActivationAccess|6040|0x1798/i, 'a stranger cannot add liquidity before the target');
    const curve = await W.X.readPosition(a.curveNft.publicKey);
    await refused(async () => W.B.send(new Transaction().add(await W.X.removeAllInstruction({ a, nftMint: a.curveNft.publicKey, owner: W.platform.publicKey, spacing: plan.tickSpacing, ranges: curve.slots, minX: 0n, minY: 0n })), [W.platform]), /InvalidActivationAccess|6040|0x1798/i, 'the platform cannot withdraw the curve before the target');
    const g = await W.E.graduate(l, { vault: W.vault.publicKey.toBase58() }); assert.equal(g.done, false); assert.match(g.reason, /not reached/);
  } finally { W.cleanup(); }
});

test('🟣 the opening block pays 90% and the block after it the tax; the fee is split 80 / 16 / 4 between the liquidity, Meteora and the referral account, as on a curve', { skip }, async () => {
  const W = await dlmmWorld(); try {
    const { l, a } = await W.launch(); W.warpTo(Number(l.dlmm.openPoint));
    const first = await W.trade(l, W.alice, 1_000_000_000n); const fee0 = BigInt(first.q.fee.trading) + BigInt(first.q.fee.protocol) + BigInt(first.q.fee.referral); assert.equal(fee0, 900_000_000n, 'the opening block: 90% of what came in');
    const second = await W.trade(l, W.bob, 1_000_000_000n); assert.deepEqual(second.q.fee, { trading: '16000000', protocol: '3200000', referral: '800000' }, 'the next block: 2%, of which 80% to the liquidity, 16% to Meteora, 4% to the referral account'); assert.equal(second.q.cashback.raw, '800000');
    assert.ok(BigInt(second.q.amountOut) > BigInt(first.q.amountOut) * 9n, 'ten times less of the coin for the same money in the opening block');
    const sell = await W.trade(l, W.bob, W.coins(a.x, W.bob) / 2n, { sell: true }); const out = BigInt(sell.q.amountOut); const fee = BigInt(sell.q.fee.trading) + BigInt(sell.q.fee.protocol) + BigInt(sell.q.fee.referral); near(fee, (out + fee) * 200n / 10_000n, 0.001, 'a sale pays the same 2%, in the pair token');
    const c = await W.E.claimFees(l, {}); near(c.claimed, 720_000_000n + 16_000_000n + BigInt(sell.q.fee.trading), 1e-6, 'the liquidity\'s 80% reaches the platform\'s own account of the pair token'); assert.equal(W.B.tokenOf(a.platformY).amount, c.claimed, 'wrapped, where the keeper has always found a claim');
    assert.equal((await W.E.claimFees(l, {})).claimed, 0n, 'and is not claimed twice'); const st = await W.E.poolStateOf(l); assert.equal(st.raw.st.poolState.partnerQuoteFee.toString(), '0', 'the keeper\'s hint of what waits is back at nothing');
    await W.trade(l, W.alice, 500_000_000n); assert.ok(BigInt((await W.E.poolStateOf(l)).raw.st.poolState.partnerQuoteFee.toString()) > 0n, 'and rises with the next trade');
    const rows = (await W.E.tradesSince(l, {})).rows; assert.deepEqual(rows.map(r => r.side), ['buy', 'buy', 'sell', 'buy'], 'the trade index reads swaps and nothing else (not the deposits, not the claim)'); assert.equal(rows[0].trader, W.alice.publicKey.toBase58()); near(rows[0].quoteAmount, 1, 0.04, 'what the pool kept of the buy (the referral share of the fee was paid straight out)'); near(rows[1].quoteAmount, 1, 0.001, 'at the tax that share is under a thousandth');
  } finally { W.cleanup(); }
});

test('🟣 graduation: the buy that reaches the target is named; one transaction moves the raise into locked bids (less the 10% migration fee, which goes to its vault); the curve position is closed and its rent goes back to the creator; the pool trades on', { skip }, async () => {
  const W = await dlmmWorld(); try {
    const { l, a } = await W.launch(); const plan = W.E.planOf(l); W.warpTo(Number(l.dlmm.openPoint) + 1);
    const n = await W.buyToTarget(l); const last = n % 2 ? W.alice : W.bob; let st = await W.E.poolStateOf(l); assert.equal(st.isMigrated, true, 'the pool\'s own flag says so'); assert.equal(st.dlmm.migrated, false);
    const trades = (await W.E.tradesSince(l, {})).rows; const by = W.E.completingFrom(l, trades); assert.equal(by?.trader, last.publicKey.toBase58(), 'the completing buy, from the pool\'s coin balance after each swap'); assert.equal((await W.E.completingBuy(l)).signature, by.signature, 'and the same read back from the chain');
    const creatorBefore = W.B.lamports(W.creator.publicKey); const n0 = W.B.sent.length; const g = await W.E.graduate(l, { vault: W.vault.publicKey.toBase58(), trades }); assert.equal(g.done, true); const grad = l.dlmm.grad;
    assert.ok(W.B.sent.slice(n0).every(t => t.bytes <= 1232), 'every transaction of it fits'); assert.equal(grad.completedBy.wallet, last.publicKey.toBase58());
    const raised = BigInt(grad.raisedRaw), fee = BigInt(grad.feeRaw); assert.ok(raised >= plan.thresholdRaw && raised <= plan.raiseRaw, 'what the curve raised'); assert.equal(fee, raised / 10n); assert.equal(W.B.tokenOf(W.X.ataOf(SOL, W.vault.publicKey)).amount, fee, 'the migration fee is in its vault, in the pair token');
    const lock = await W.X.readPosition(a.lockNft.publicKey); assert.ok(lock.slots.every(s => s.unlocked === 0n), 'everything in the position is locked'); near(lock.slots[0].locked, lock.slots[1].locked, 0.005, 'bids under the graduation price as deep as the asks above it'); assert.ok(BigInt(grad.bidRaw) > (raised - fee) * 999n / 1000n);
    assert.equal((await W.X.readPosition(a.curveNft.publicKey)).exists, false, 'the curve position is closed'); assert.ok(W.B.lamports(W.creator.publicKey) - creatorBefore > 11_000_000, 'its rent went back to the wallet that paid for the launch'); assert.ok(g.claimed > 0n, 'its last fees were claimed for the keeper to route');
    const again = await W.E.graduate(l, { vault: W.vault.publicKey.toBase58() }); assert.equal(again.done, true); assert.equal(again.signatures.length, 0, 'asked again, nothing moves');
    const buy = await W.trade(l, W.alice, 3_000_000_000n); const sell = await W.trade(l, W.bob, W.coins(a.x, W.bob) / 5n, { sell: true }); assert.ok(BigInt(buy.q.amountOut) > 0n && BigInt(sell.q.amountOut) > 0n, 'the same pool trades on, both ways'); near(buy.q.fee.referral, 3_000_000_000n * 200n / 10_000n / 25n, 1e-6, 'Cashback goes on after graduation');
    const c = await W.E.claimFees(l, {}); assert.ok(c.claimed > 0n && c.signatures.length === 1, 'the locked position earns the fees now');
    const nft = Keypair.generate(); const outside = async () => W.B.send(new Transaction().add(createAssociatedTokenAccountIdempotentInstruction(W.alice.publicKey, W.X.ataOf(a.y, W.alice.publicKey), W.alice.publicKey, a.y), await W.X.openPositionInstruction({ a, nftMint: nft.publicKey, owner: W.alice.publicKey, payer: W.alice.publicKey, ranges: [{ lower: plan.tu + 1000, upper: plan.tu + 2000 }], spacing: plan.tickSpacing }), await W.X.addLiquidityInstruction({ a, nftMint: nft.publicKey, owner: W.alice.publicKey, spacing: plan.tickSpacing, deposits: [{ slot: 0, range: { lower: plan.tu + 1000, upper: plan.tu + 2000 }, liquidity: 1_000_000_000n }], maxX: W.coins(a.x, W.alice), maxY: 0n })), [W.alice, nft]);
    await refused(outside, /InvalidActivationAccess|6040|0x1798/i, 'graduated or not, nobody but the platform adds liquidity before the pool\'s liquidity point (the graduation above was the platform adding it)');
    W.warpTo(Number(l.dlmm.lpPoint)); await outside(); /* from that point the gate is open to everyone */
  } finally { W.cleanup(); }
});

test('🟣 a liquidity point the program on chain will not take does not strand a launch: the pool is made with the longest delay it accepts, the record and the log say so, and no other failure is retried', { skip }, async () => {
  const W = await dlmmWorld(); try {
    const real = W.P._deps.send; let calls = 0; const logs = [];
    W.P._deps.send = async (tx, signers) => { if (!calls++) throw Object.assign(new Error('Transaction simulation failed: {"InstructionError":[2,{"Custom":6037}]}'), { logs: ['Program log: AnchorError occurred. Error Code: InvalidParameters. Error Number: 6037. Error Message: Invalid parameters.'] }); return real(tx, signers); }; /* the program refuses the first pool: as it would a point past a limit shorter than the SDK knows */
    const { l } = await W.launch({ open: false }); const out = await W.L.completeLaunch(l, { save: p => Object.assign(l.dlmm, p), log: s => logs.push(s) }); W.P._deps.send = real;
    assert.equal(out.stage, 'live'); assert.deepEqual(l.dlmm.lpFallback, { wanted: 30, days: 7 }); near(Number(l.dlmm.lpPoint) - Number(l.dlmm.openPoint), 7 * 216_000, 0.001, 'seven days instead of thirty'); assert.ok(logs.some(s => /refused a liquidity point 30 days away/.test(s)), 'said in the log');
    assert.equal((await W.X.readPool((await W.X.addressesOf(l)).pool)).gate.addPoint.toString(), l.dlmm.lpPoint, 'and that is the pool\'s own gate');
    let n = 0; W.P._deps.send = async () => { n++; throw new Error('blockhash not found'); }; const two = await W.launch({ symbol: 'TWO', open: false });
    await assert.rejects(W.L.completeLaunch(two.l, { save: p => Object.assign(two.l.dlmm, p) }), /blockhash not found/); assert.equal(n, 1, 'an error that is not the program refusing the gate is not answered with another gate'); assert.equal(two.l.dlmm.lpFallback, undefined);
    W.P._deps.send = real; const resumed = await W.L.completeLaunch(two.l, { save: p => Object.assign(two.l.dlmm, p) }); assert.equal(resumed.stage, 'live'); near(Number(two.l.dlmm.lpPoint) - Number(two.l.dlmm.openPoint), 30 * 216_000, 0.001, 'the interrupted one opens with the full thirty days');
  } finally { W.cleanup(); }
});

test('🟣 after the launch: a coin in a DLMM Pro pool cannot be voted, or set by an admin, into a module that needs a DAMM v2 pool (Deep Pool, LP rewards) or its own SOL book on a SOL pair; every other module and every curve coin as before', async () => {
  const { dlmmModeRule } = await import('../solana/pro-core.mjs'); const W = await import('../solana/council.mjs'); const USDC = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
  const coin = { engine: 'dlmm', mode: 'holders', quoteMint: SOL, creatorWallet: '11111111111111111111111111111112', feeBps: 200, mint: 'So11111111111111111111111111111111111111112', pool: 'p', dlmm: {} };
  for (const m of ['deep', 'lp']) { assert.match(dlmmModeRule(coin, m), /DAMM v2 pool/); assert.throws(() => W.normalizeChange(coin, { mode: m }), /DAMM v2 pool/, 'not by vote'); assert.throws(() => W.normalizeChange(coin, { mode: m }, { admin: true }), /DAMM v2 pool/, 'not by an admin'); assert.equal(dlmmModeRule({ ...coin, engine: 'dbc' }, m), '', 'a curve coin as before'); assert.equal(dlmmModeRule({ ...coin, engine: undefined }, m), ''); assert.equal(W.normalizeChange({ ...coin, engine: 'dbc' }, { mode: m }).mode, m); }
  for (const m of ['wall', 'bedrock', 'farm', 'citadel']) { assert.match(dlmmModeRule(coin, m), /launch pool already is that pool/); assert.equal(dlmmModeRule({ ...coin, quoteMint: USDC }, m), '', 'on another pair the module keeps its own SOL book, as before'); }
  for (const m of ['burn', 'keep', 'lotto', 'holders', 'split', 'basket']) assert.equal(dlmmModeRule(coin, m), ''); assert.equal(W.normalizeChange(coin, { mode: 'burn' }).mode, 'burn', 'every other vote goes through');
});

test('🟣 the live stream reads a DLMM Pro pool as the poller does: a swap is a trade; the platform\'s deposits, the graduation and a fee claim touch the same pool and are not', { skip }, async () => {
  const W = await dlmmWorld(); try {
    const D = await import('../solana/dbc.mjs'); const { l, a, txs } = await W.launch(); W.warpTo(Number(l.dlmm.openPoint) + 1);
    /* what LaserStream hands over for a transaction: its accounts and its token balances before and after */
    const seen = async signature => { const tx = await W.B.connection.getTransaction(signature, { commitment: 'confirmed', maxSupportedTransactionVersion: 0 }); const m = tx.transaction.message; const keys = [...(m.staticAccountKeys || m.accountKeys || []), ...(tx.meta.loadedAddresses?.writable || []), ...(tx.meta.loadedAddresses?.readonly || [])].map(k => (k.toBase58 ? k.toBase58() : String(k))); return { tx, keys, pre: tx.meta.preTokenBalances || [], post: tx.meta.postTokenBalances || [], owner: keys[0], preLamports: tx.meta.preBalances?.[0], postLamports: tx.meta.postBalances?.[0] }; };
    const buy = await seen((await W.trade(l, W.alice, 2_000_000_000n)).signature); const b = D.decodeDlmmSwap(l, buy); const viaRpc = W.E.tradeOf(buy.tx, { reserveX: l.dlmm.reserveX, reserveY: l.dlmm.reserveY });
    assert.equal(b.side, 'buy'); assert.equal(b.postBase, viaRpc.postBaseRaw.toString()); near(b.quoteAmount, Number(viaRpc.quoteRaw) / 1e9, 1e-12, 'the same pair-token amount as the poller'); near(b.baseAmount, Number(viaRpc.baseRaw) / 1e6, 1e-12, 'and the same coins');
    const sell = D.decodeDlmmSwap(l, await seen((await W.trade(l, W.alice, W.coins(a.x, W.alice) / 2n, { sell: true })).signature)); assert.equal(sell.side, 'sell'); assert.ok(sell.baseAmount > 0 && sell.quoteAmount > 0);
    const deposit = await seen(txs.at(-1).sig); assert.equal(D.decodeDlmmSwap(l, deposit), null, 'the deposit of the curve and the reserve is no trade');
    const curveWay = D.decodeSwap(l, { ...deposit, vaults: null }); assert.ok(curveWay && curveWay.baseDelta < -900_000_000, `which the curve\'s decoder would have recorded as a sale of the supply (${curveWay?.baseDelta})`);
    await W.buyToTarget(l); const n0 = W.B.sent.length; assert.equal((await W.E.graduate(l, { vault: W.vault.publicKey.toBase58() })).done, true);
    for (const t of W.B.sent.slice(n0)) assert.equal(D.decodeDlmmSwap(l, await seen(t.sig)), null, 'no transaction of the graduation is a trade');
    await W.trade(l, W.bob, 1_000_000_000n); const c = await W.E.claimFees(l, {}); assert.ok(c.signatures.length); assert.equal(D.decodeDlmmSwap(l, await seen(c.signatures[0])), null, 'nor is a fee claim');
    assert.equal(D.decodeDlmmSwap({ ...l, dlmm: {} }, buy), null, 'a record without its reserves decodes nothing');
  } finally { W.cleanup(); }
});

test('🟣 other liquidity providers: for 30 days from the launch (the most the program accepts) the pool takes liquidity from the platform alone, so every fee is the coin\'s; with SOLANA_DLMM_LP_DELAY_DAYS=0 the pool opens at graduation, and a narrow band around the price then takes most of them for little money', { skip }, async () => {
  const P = (await import('../solana/dlmm-launch.mjs')).lpPointFor; /* the point itself, pure */
  assert.equal(P({ clock: 'slot', now: 1000n, openPoint: 1090n, days: 30 }), 1000n + 30n * 216_000n, 'on the slot clock: thirty days of 400 ms slots');
  assert.equal(P({ clock: 'timestamp', now: 1_800_000_000n, openPoint: 1_800_000_038n, days: 30 }), 1_800_000_000n + 2_592_000n - 3_600n, 'on the timestamp clock: the program\'s thirty days, less an hour');
  assert.equal(P({ clock: 'timestamp', now: 1_800_000_000n, openPoint: 1_800_000_038n, days: 7 }), 1_800_000_000n + 604_800n); assert.equal(P({ clock: 'slot', now: 1000n, openPoint: 1090n, days: 0 }), 1090n, 'none: the opening point, a plain launch pool'); assert.equal(P({ clock: 'slot', now: 1000n, openPoint: 1090n, days: 400 }), 1000n + 10_368_000n - 9_000n, 'never past what the program takes');
  const W = await dlmmWorld(); const was = process.env.SOLANA_DLMM_LP_DELAY_DAYS; try {
    const wrap = async (who, lamports) => { const ata = W.X.ataOf(SOL, who.publicKey); await W.B.send(new Transaction().add(createAssociatedTokenAccountIdempotentInstruction(who.publicKey, ata, who.publicKey, new PublicKey(SOL)), SystemProgram.transfer({ fromPubkey: who.publicKey, toPubkey: ata, lamports }), createSyncNativeInstruction(ata)), [who]); return ata; };
    /* a band of five ticks each side of the price with `times` the liquidity the locked position has there */
    const band = async (l, a, plan, who, times) => { const lock = await W.X.readPosition(a.lockNft.publicKey); const tick = Number((await W.X.readPool(a.pool)).pool.tickCurrentId); const base = Math.floor(tick / plan.tickSpacing) * plan.tickSpacing; const range = { lower: base - 5 * plan.tickSpacing, upper: base + 6 * plan.tickSpacing }; const nft = Keypair.generate();
      const ata = await wrap(who, 100_000_000_000); const y0 = W.B.tokenOf(ata).amount, x0 = W.coins(a.x, who);
      const send = async () => W.B.send(new Transaction().add(await W.X.openPositionInstruction({ a, nftMint: nft.publicKey, owner: who.publicKey, payer: who.publicKey, ranges: [range], spacing: plan.tickSpacing }), await W.X.addLiquidityInstruction({ a, nftMint: nft.publicKey, owner: who.publicKey, spacing: plan.tickSpacing, deposits: [{ slot: 0, range, liquidity: lock.slots[0].locked * times }], maxX: x0, maxY: y0 })), [who, nft]);
      return { nft, send, spent: () => ({ quote: y0 - W.B.tokenOf(ata).amount, coins: x0 - W.coins(a.x, who) }) }; };
    const roundTrip = async (l, a) => { await W.E.claimFees(l, {}); const before = W.coins(a.x, W.bob); await W.trade(l, W.bob, 1_000_000_000n); await W.trade(l, W.bob, W.coins(a.x, W.bob) - before, { sell: true }); return (await W.E.claimable(l)).feeY; };
    // as launched: closed to everybody else for thirty days
    const { l, a } = await W.launch(); const plan = W.E.planOf(l); const gate = (await W.X.readPool(a.pool)).gate;
    assert.equal(gate.addPoint.toString(), l.dlmm.lpPoint, 'the record carries what the pool says'); assert.equal(gate.removePoint.toString(), l.dlmm.openPoint, 'the graduation is not held back: it withdraws the curve the moment the target is reached'); assert.equal(gate.swapPoint.toString(), l.dlmm.openPoint);
    near(Number(l.dlmm.lpPoint) - Number(l.dlmm.openPoint), 30 * 216_000, 0.001, 'thirty days of slots after the launch'); near(l.dlmm.lpOpensAt - l.dlmm.opensAt, 30 * 86_400, 0.001, 'and the record says when in seconds');
    W.warpTo(Number(l.dlmm.openPoint) + 1); await W.buyToTarget(l); assert.equal((await W.E.graduate(l, { vault: W.vault.publicKey.toBase58() })).done, true, 'the platform adds the graduation\'s liquidity through the closed gate: it is the pool\'s whitelisted depositor');
    const mine = await roundTrip(l, a); assert.ok(mine > 30_000_000n, `a 1 SOL round trip leaves the coin 80% of its two 2% fees (${mine})`);
    await refused((await band(l, a, plan, W.alice, 3n)).send, /InvalidActivationAccess|6040|0x1798/i, 'nobody else gets a band in');
    assert.equal(await roundTrip(l, a), mine, 'so the next round trip pays the coin the same');
    // SOLANA_DLMM_LP_DELAY_DAYS=0: the pool as Meteora makes it, open from graduation
    process.env.SOLANA_DLMM_LP_DELAY_DAYS = '0'; const o = await W.launch({ symbol: 'OPEN' }); const op = W.E.planOf(o.l); assert.equal(o.l.dlmm.lpPoint, o.l.dlmm.openPoint); assert.equal(o.l.dlmm.lpOpensAt, 0);
    W.warpTo(Number(o.l.dlmm.openPoint) + 1); await W.buyToTarget(o.l); assert.equal((await W.E.graduate(o.l, { vault: W.vault.publicKey.toBase58() })).done, true);
    const alone = await roundTrip(o.l, o.a); const b = await band(o.l, o.a, op, W.alice, 3n); await b.send(); const spent = b.spent(); const pool = W.B.tokenOf(o.a.reserveY).amount;
    assert.ok(spent.quote > 0n && spent.quote * 8n < pool, `the band costs a fraction of what the pool holds (${spent.quote} of ${pool} lamports, and ${spent.coins} coins)`); assert.ok(spent.coins * 40n < SUPPLY, 'and under 2.5% of the supply');
    const shared = await roundTrip(o.l, o.a); const theirs = (await W.X.claimFeeInstructions({ a: o.a, nftMint: b.nft.publicKey, owner: W.alice.publicKey })).feeY;
    near(shared + theirs, alone, 0.02, 'the same fees are paid'); assert.ok(shared * 100n < (shared + theirs) * 30n && theirs > shared * 2n, `three quarters of them now go to the band, not to the coin (${shared} to the coin, ${theirs} to the band)`);
  } finally { if (was === undefined) delete process.env.SOLANA_DLMM_LP_DELAY_DAYS; else process.env.SOLANA_DLMM_LP_DELAY_DAYS = was; W.cleanup(); }
});

test('🟣 a shaped curve on a toll coin with a reserved supply: sixteen bands, the supply exact after the deposits\' own toll is burned, the reserved part in escrow until graduation and released by it', { skip }, async () => {
  const W = await dlmmWorld(); try {
    const r = await W.launch({ symbol: 'TOLL', weights: ROCKET, tollBps: 200, bagPct: 5 }); const { l, a, built } = r; const plan = W.E.planOf(l);
    assert.ok(a.xProgram.equals(TOKEN_2022_PROGRAM_ID)); assert.ok(r.bytes <= 1232 - 110); assert.ok(r.platformSpent <= built.costLamports, `covered: ${r.platformSpent} of ${built.costLamports}`); for (const t of r.txs) assert.ok(t.bytes <= 1232);
    assert.equal((await W.B.connection.getTokenSupply(a.x)).value.amount, SUPPLY.toString(), 'one billion again, once the toll the two deposits were charged is burned'); assert.ok(BigInt(l.dlmm.genesisBurn.raw) === BigInt(l.dlmm.genesisTollRaw));
    assert.equal((await W.X.readPosition(a.curveNft.publicKey)).slots.length, 16); const escrow = W.X.ataOf(a.x, l.dlmm.escrow, a.xProgram); assert.equal(W.B.tokenOf(escrow).amount, SUPPLY / 20n, 'the reserved supply waits in its escrow'); assert.equal(W.B.tokenOf(a.reserveX).amount, plan.curveTokens + plan.reserveTokens);
    W.warpTo(Number(l.dlmm.openPoint) + 1); const first = await W.trade(l, W.alice, 1_000_000_000n); assert.equal(W.coins(a.x, W.alice, a.xProgram), BigInt(first.q.amountOut), 'a buyer receives what the quote said, the 2% toll already off');
    await W.buyToTarget(l, { parts: 6 }); const n0 = W.B.sent.length; const g = await W.E.graduate(l, { vault: W.vault.publicKey.toBase58() }); assert.equal(g.done, true, g.reason); assert.ok(W.B.sent.slice(n0).every(t => t.bytes <= 1232), 'the migration of sixteen bands fits a transaction');
    assert.equal(W.B.tokenOf(escrow), null, 'the escrow is emptied and closed'); assert.equal(W.B.tokenOf(a.platformX).amount >= SUPPLY / 20n * 98n / 100n, true, 'the reserved supply is in the platform\'s account for the airdrop, the gift or the finisher (less the coin\'s own toll, as every transfer of it)');
    const lock = await W.X.readPosition(a.lockNft.publicKey); assert.ok(lock.slots.every(s => s.unlocked === 0n)); near(lock.slots.filter(s => s.upper <= plan.tu).reduce((x, s) => x + s.locked, 0n), lock.slots[1].locked, 0.03, 'bids about as deep as the asks');
  } finally { W.cleanup(); }
});

test('🟣 the price fell back before the migration ran: bids go in under the price, the coins the curve gives back go to the reserve ABOVE the graduation price, and the next buyer finds no more coins under it than the curve offered', { skip }, async () => {
  const W = await dlmmWorld(); try {
    const { l, a } = await W.launch({ weights: WALL }); const plan = W.E.planOf(l); W.warpTo(Number(l.dlmm.openPoint) + 1); await W.buyToTarget(l);
    await W.trade(l, W.alice, W.coins(a.x, W.alice) / 2n, { sell: true }); const st = await W.X.readPool(a.pool); assert.ok(Number(st.pool.tickCurrentId) < plan.tu - plan.tickSpacing, 'the price is back inside the curve'); assert.equal(st.gate.reachedTarget, true, 'the flag never clears');
    const before = W.B.tokenOf(a.reserveX).amount; const g = await W.E.graduate(l, { vault: W.vault.publicKey.toBase58() }); assert.equal(g.done, true, g.reason);
    const lock = await W.X.readPosition(a.lockNft.publicKey); const tick = Number(st.pool.tickCurrentId); const bids = lock.slots.filter(s => s.upper <= tick && s.locked > 0n); assert.equal(bids.length, 1); assert.equal(bids[0].lower, plan.minTick); assert.ok(bids[0].upper <= tick && bids[0].upper > tick - plan.tickSpacing, 'bids end at the usable tick under the price');
    assert.ok(lock.slots[1].locked > plan.reserveLiquidity, 'the coins the curve gave back joined the reserve'); assert.ok(!lock.slots.some(s => s.lower < plan.tu && s.upper > tick && s.locked > 0n), 'none of them stands for sale under the graduation price');
    near(W.B.tokenOf(a.reserveX).amount, before, 1e-6, 'every coin is back in the pool'); const q = await W.E.quoteSwap(l, { amountIn: '1000000000', swapBaseForQuote: false, owner: W.bob.publicKey.toBase58() }); assert.ok(BigInt(q.nextSqrtPrice) >= plan.topSqrtPrice, 'the next buy is filled at the graduation price or above');
  } finally { W.cleanup(); }
});

test('🟣 an opening that is interrupted is picked up where it stopped, and nothing is sent twice', { skip }, async () => {
  const W = await dlmmWorld(); try {
    const { l, built } = await W.launch({ open: false }); const real = W.P._deps.send; const failAfter = n => { let sent = 0; W.P._deps.send = async (...args) => { if (sent >= n) throw new Error('the RPC went quiet'); sent++; return real(...args); }; };
    failAfter(1); await assert.rejects(W.L.completeLaunch(l, { save: p => Object.assign(l.dlmm, p) }), /went quiet/); assert.equal(l.dlmm.stage, 'pool', 'the pool is there, nothing is in it yet'); const a = await W.X.addressesOf(l); assert.equal((await W.X.readPosition(a.curveNft.publicKey)).exists, false);
    await refused(() => W.E.quoteSwap(l, { amountIn: '1000000', swapBaseForQuote: false }), /being opened|opens/, 'a coin that is still being opened says so');
    failAfter(1); await assert.rejects(W.L.completeLaunch(l, { save: p => Object.assign(l.dlmm, p) }), /went quiet/); assert.equal((await W.X.readPosition(a.curveNft.publicKey)).exists, true, 'the positions are open, still empty'); assert.equal((await W.X.readPosition(a.lockNft.publicKey)).slots.length, 3);
    W.P._deps.send = real; const n0 = W.B.sent.length; const r = await W.L.completeLaunch(l, { save: p => Object.assign(l.dlmm, p) }); assert.equal(r.stage, 'live'); assert.equal(W.B.sent.length - n0, 1, 'one transaction was left to send'); assert.equal(r.signatures.length, 1);
    const plan = W.E.planOf(l); assert.equal(W.B.tokenOf(a.reserveX).amount, plan.curveTokens + plan.reserveTokens); assert.equal((await W.B.connection.getTokenSupply(a.x)).value.amount, SUPPLY.toString()); assert.ok(built.costLamports > 0);
    const both = await Promise.all([W.L.completeOnce(l, {}), W.L.completeOnce(l, {})]); assert.equal(both[0], both[1], 'two callers at once share one run');
  } finally { W.cleanup(); }
});

test('🟣 the pair token: SOL always; another token only with Meteora\'s badge (the program refuses the pool otherwise), and then fees, the raise and the migration fee are all in that token', { skip }, async () => {
  const W = await dlmmWorld(); try {
    const plain = await W.newQuote({ badge: false }); assert.deepEqual({ ...(await W.X.pairSupport(plain)), why: '' }, { open: false, why: '', badge: null, native: false }); assert.match((await W.X.pairSupport(plain)).why, /token badge/);
    const blocked = await W.launch({ symbol: 'NOPE', quoteMint: plain, quoteDecimals: 6, quoteUsd: 1, open: false }); await refused(() => W.L.completeLaunch(blocked.l, { save: p => Object.assign(blocked.l.dlmm, p) }), /whitelisted|badge/, 'no pool is opened on a pair Meteora has not whitelisted');
    const pair = await W.newQuote({ badge: true }); assert.equal((await W.X.pairSupport(pair)).open, true); assert.equal((await W.X.pairSupportMany([SOL, pair, plain])).get(plain).open, false);
    const { l, a } = await W.launch({ symbol: 'PAIR', quoteMint: pair, quoteDecimals: 6, quoteUsd: 1 }); const plan = W.E.planOf(l); near(Number(plan.raiseRaw) / 1e6, 9_075, 0.01, 'a $35K graduation raises about $9,075 of a dollar token');
    W.warpTo(Number(l.dlmm.openPoint) + 1); const t = await W.trade(l, W.alice, 100_000_000n); assert.deepEqual(t.q.fee, { trading: '1600000', protocol: '320000', referral: '80000' }, 'the 2% is taken in the pair token');
    await W.buyToTarget(l); const g = await W.E.graduate(l, { vault: W.vault.publicKey.toBase58() }); assert.equal(g.done, true, g.reason); assert.equal(W.B.tokenOf(W.X.ataOf(pair, W.vault.publicKey)).amount, BigInt(l.dlmm.grad.feeRaw)); assert.ok(g.claimed > 0n);
  } finally { W.cleanup(); }
});

test('🟣 a Sniper Shield: the pool counts seconds, opens at its second, and the fee comes down from the peak to the tax over the Shield\'s minutes', { skip }, async () => {
  const W = await dlmmWorld(); try {
    const { l } = await W.launch({ symbol: 'SHLD', addons: { block0: true, shield: { peakBps: 9000, minutes: 10 }, volatilityFee: true } }); assert.equal(l.dlmm.clock, 'timestamp'); const open = Number(l.dlmm.openPoint); assert.ok(open > W.B.now() && open - W.B.now() < 60);
    await refused(() => W.trade(l, W.alice, 100_000_000n), /opens/, 'closed until its second'); W.B.advance(open - W.B.now() + 1);
    const pct = async () => { const q = await W.E.quoteSwap(l, { amountIn: '1000000000', swapBaseForQuote: false, owner: W.alice.publicKey.toBase58() }); return Number(BigInt(q.fee.trading) + BigInt(q.fee.protocol) + BigInt(q.fee.referral)) / 1e7; };
    const at0 = await pct(); assert.ok(at0 > 85 && at0 <= 91, `the first minute pays the peak (${at0}%)`); W.B.advance(300); const mid = await pct(); assert.ok(mid < at0 && mid > 2.2, `half way it is in between (${mid}%)`); W.B.advance(400); const end = await pct(); assert.ok(end >= 2 && end < 2.6, `after the Shield it is the tax (${end}%)`);
    const st = await W.X.readPool(l.pool); assert.deepEqual(W.X.checkPool(W.S, st, l, { platform: W.platform.publicKey }), [], 'and the pool still checks as this launch\'s pool: it settles at the tax');
  } finally { W.cleanup(); }
});

test('🟣 Block 0 on DLMM Pro is the OPENING block: its record (who bought in it, what they paid at 90%) is read from the pool\'s reserves, and the chart prices those buys at what reached the curve', { skip }, async () => {
  const W = await dlmmWorld(); try {
    const B0 = await import('../solana/block0.mjs'); const { l } = await W.launch({ symbol: 'ZERO' }); const open = Number(l.dlmm.openPoint);
    const conn = { getSlot: c => W.B.connection.getSlot(c), getSignaturesForAddress: async (...a) => (await W.B.connection.getSignaturesForAddress(...a)).map(s => ({ ...s, slot: s.slot - 1 })) /* this bank writes a transaction down under the slot it moved to AFTER running it; a node says the slot it ran in */, getParsedTransaction: sig => W.B.connection.getTransaction(sig, { maxSupportedTransactionVersion: 0, commitment: 'confirmed' }) }; /* the bank answers getTransaction; the reader takes either shape */
    assert.deepEqual(await B0.scanBlock0(l, { conn, now: () => W.B.now() }), { ok: false, reason: 'trading has not opened yet' });
    W.warpTo(open); const first = await W.trade(l, W.alice, 1_000_000_000n); await W.trade(l, W.bob, 1_000_000_000n); await W.trade(l, W.bob, 500_000_000n);
    const r = await B0.scanBlock0(l, { conn, now: () => W.B.now() }); assert.equal(r.ok, true); const rec = r.record; assert.equal(rec.slot, open, 'the record is the pool\'s opening slot, not the slot the coin was minted in'); assert.equal(rec.on, true); assert.equal(rec.n, 1, 'one swap landed in it'); assert.equal(rec.final, true);
    const row = rec.rows[0]; assert.equal(row.sig, first.signature); assert.equal(row.wallet, W.alice.publicKey.toBase58()); assert.equal(row.side, 'buy'); assert.equal(row.bps, 9000); near(row.base, first.q.amountOut, 1e-9, 'the coins it bought'); near(row.quote, 1_000_000_000n, 0.04, 'what it paid (less the referral share, which never reached the pool)');
    l.block0 = { ...l.block0, ...rec }; const price = B0.block0Prices(l, 6).get(first.signature); near(price, (Number(row.quote) - Number(row.fee)) / 1e9 / (Number(row.base) / 1e6), 1e-9, 'the chart reads what reached the curve over the coins, not ten times the price');
    assert.deepEqual(B0.vaultsOf(l), { base: l.dlmm.reserveX, quote: l.dlmm.reserveY }); assert.equal(B0.block0Counted(l).volumeQuote > 0.9, true);
  } finally { W.cleanup(); }
});
