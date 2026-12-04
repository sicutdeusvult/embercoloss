// Create an OFFICIAL $EMBER pool on Meteora DAMM v2, seeded from the platform wallet and PERMANENTLY LOCKED, at a fee that undercuts the
// third-party pools, then register it so the keeper claims its fees every tick. Run once for SOL, once for USDC. It only LOOKS unless
// you add --go, and it refuses to seed at a price that is off market (a locked pool at the wrong price is arbitraged instantly, and the
// lock cannot be undone).
//
// It builds a CONFIG-BASED pool (Meteora's public fee configs, what its Quick Create uses), never the "customizable" pool: only one
// customizable pool can exist per pair and for $EMBER/SOL and $EMBER/USDC both were squatted by a third party with 10% and 40% fees and
// no liquidity. A config-based pool lives at its own address (derived from the config), so it is untouched by that.
//
//   npm run ember:pool -- --configs                                        list Meteora's public configs (fee, fee token, range) to choose from
//   npm run ember:pool -- --quote SOL  --ember 5000000                     dry run: 5,000,000 EMBER + the SOL that matches market, closest public config to 0.30%
//   npm run ember:pool -- --quote SOL  --ember 5000000 --go                create it, seed it, lock it, register it
//   npm run ember:pool -- --quote USDC --ember 5000000 --go                same for USDC
//   npm run ember:pool -- --quote SOL  --ember 5000000 --fee-bps 25 --go   aim for a different fee (the closest public config is used)
//   npm run ember:pool -- --quote SOL  --ember 5000000 --config <addr>     use a specific config from --configs
//   npm run ember:pool -- --quote SOL  --ember 5000000 --quote-amount 42.5 give the quote side yourself (checked against market, ±3%)
//   npm run ember:pool -- --quote SOL  --register <pool address>           a pool you already made on Meteora: just register it for the keeper
//   --force   skip the ±3% market-price check (you had better know why)
// Fees on the new pool are claimed by the keeper into the platform treasury pile for that token every tick (claimExtraPools).
import { loadProjectEnv } from './load-env.mjs';
loadProjectEnv(['.env.deploy', '.env']);
import { parseArgs } from './args.mjs';
import { PublicKey, Keypair } from '@solana/web3.js';
import BN from 'bn.js';
const { flag, opt } = parseArgs(process.argv, ['quote', 'ember', 'quote-amount', 'fee-bps', 'register', 'config']);
const go = flag('go'), force = flag('force'), listConfigs = flag('configs');
const quoteArg = String(opt('quote') || '').trim(); const emberUi = Number(opt('ember') || 0); const quoteUiGiven = opt('quote-amount') !== '' ? Number(opt('quote-amount')) : null; // opt() returns '' when the option is absent, never undefined const targetFeeBps = Math.round(Number(opt('fee-bps') || 30)); const registerOnly = opt('register'); const configArg = opt('config');

const D = await import('../solana/dbc.mjs'); const T = await import('@solana/spl-token'); const C = await import('@meteora-ag/cp-amm-sdk'); const { cpAmm } = await import('../solana/damm.mjs');
const conn = D.solanaConnection(); const platform = D.platformKeypair(); const reg = D.loadQuoteRegistry().quotes;
const fmt = (n, d = 4) => Number(n).toLocaleString('en-US', { maximumFractionDigits: d });

// ---------- public configs: fee, fee token, price range ----------
/** Base fee of a config (or pool) from its pod-aligned baseFee data, the way the SDK's fetchPoolFees reads it: the starting fee, the fee it
 *  settles at once any scheduler has run its periods, and the scheduler mode (2 = rate limiter, which Meteora no longer allows for new pools). */
function feeInfoOf(poolFees) {
  try {
    const data = Buffer.from(poolFees.baseFee.data ?? poolFees.baseFee.baseFeeInfo.data); const mode = C.getBaseFeeModeFromPodAlignedData(data);
    const p = mode <= 1 ? C.decodePodAlignedFeeTimeScheduler(data) : mode === 2 ? C.decodePodAlignedFeeRateLimiter(data) : C.decodePodAlignedFeeMarketCapScheduler(data);
    const periods = Number(p.numberOfPeriod ?? 0); const startBps = C.feeNumeratorToBps(p.cliffFeeNumerator);
    const endNum = mode === 2 || !periods ? p.cliffFeeNumerator : mode <= 1 ? C.getFeeTimeMinBaseFeeNumerator(p.cliffFeeNumerator, periods, p.reductionFactor, mode) : C.getFeeMarketCapMinBaseFeeNumerator(p.cliffFeeNumerator, periods, p.reductionFactor, mode);
    return { mode, startBps, endBps: C.feeNumeratorToBps(endNum), scheduled: periods > 0 };
  } catch { return { mode: -1, startBps: NaN, endBps: NaN, scheduled: false }; }
}
const feeBpsOf = poolFees => feeInfoOf(poolFees).endBps;
const feeLabel = f => f.scheduled ? `${(f.startBps / 100).toFixed(2)}%→${(f.endBps / 100).toFixed(2)}%` : `${(f.endBps / 100).toFixed(2)}%`;
async function publicConfigs() {
  const all = await cpAmm().getStaticConfigs(); // configType static, no alpha vault, creator authority open: anyone can create a pool with these
  return all.map(c => { const a = c.account; const fee = feeInfoOf(a.poolFees); const fullRange = (!a.sqrtMinPrice || a.sqrtMinPrice.eq(C.MIN_SQRT_PRICE)) && (!a.sqrtMaxPrice || a.sqrtMaxPrice.eq(C.MAX_SQRT_PRICE)); return { address: c.publicKey.toBase58(), key: c.publicKey, fee, feeBps: fee.endBps, creatable: fee.mode !== 2, collectFeeMode: Number(a.collectFeeMode), quoteOnly: Number(a.collectFeeMode) === C.CollectFeeMode.OnlyB, dynamic: Boolean(a.poolFees?.dynamicFee && C.isDynamicFeeEnabled(a.poolFees.dynamicFee)), fullRange, activationType: Number(a.activationType ?? 1), account: a }; }).filter(c => Number.isFinite(c.feeBps));
}
if (listConfigs) {
  const cfgs = (await publicConfigs()).sort((x, y) => x.feeBps - y.feeBps || x.fee.startBps - y.fee.startBps);
  console.log(`${cfgs.length} public DAMM v2 configs (anyone can create a pool from these)\n  fee (start→settled)  fee token    dynamic  range   address`);
  for (const c of cfgs) console.log(`  ${feeLabel(c.fee).padEnd(19)}  ${(c.quoteOnly ? 'quote only' : c.collectFeeMode === 2 ? 'compounding' : 'both').padEnd(11)}  ${(c.dynamic ? 'yes' : 'no').padEnd(8)} ${(c.fullRange ? 'full' : 'ranged').padEnd(7)} ${c.address}${c.creatable ? '' : '  (rate limiter: new pools not allowed)'}`);
  console.log(`\nPick one with --config <address>, or let the script choose the closest settled fee to --fee-bps (quote-only fees, full range, no scheduler, no dynamic fee preferred).`); process.exit(0);
}

if (!quoteArg) { console.log('usage: npm run ember:pool -- --quote SOL|USDC|<mint> --ember <EMBER amount> [--quote-amount <amount>] [--fee-bps 30 | --config <addr>] [--go]   or   --configs'); process.exit(1); }
const byTicker = t => reg.find(x => String(x.ticker).toUpperCase() === t)?.mint; // SOL and USDC come from the quote registry, never a hand-typed mint
const quoteMintStr = /^sol$/i.test(quoteArg) ? D.SOL_MINT_ADDRESS : /^usdc$/i.test(quoteArg) ? (byTicker('USDC') || '') : quoteArg;
if (!quoteMintStr) { console.log(`${quoteArg} is not in the quote registry (npm run solana:quotes). Pass the mint address instead.`); process.exit(1); }
const q = reg.find(x => x.mint === quoteMintStr); const quoteTicker = q?.ticker || (/^sol$/i.test(quoteArg) ? 'SOL' : /^usdc$/i.test(quoteArg) ? 'USDC' : quoteMintStr.slice(0, 6));
const EMBER = new PublicKey(D.EMBER_MINT); const QUOTE = new PublicKey(quoteMintStr);
const all = D.listLaunches(); const emberLaunch = all.find(l => l.mint === D.EMBER_MINT);
if (!emberLaunch) { console.log(`$EMBER (${D.EMBER_MINT}) is not in the launches file, so there is no record to register the pool on. Nothing was done.`); process.exit(1); }

/** Put a pool on the $EMBER record so the keeper claims it every tick. Idempotent. */
function register(poolStr) {
  const list = Array.isArray(emberLaunch.extraDammPools) ? emberLaunch.extraDammPools : []; if (list.includes(poolStr)) { console.log(`already registered on $EMBER: ${poolStr}`); return; }
  emberLaunch.extraDammPools = [...list, poolStr]; D.saveLaunches(all); try { D.invalidateMarkets(); } catch {}
  console.log(`registered on $EMBER as an extra official pool: ${poolStr}\nThe keeper will claim its fees on every tick into the platform treasury pile (${quoteTicker}). Check with: npm run coin:fees -- ${D.EMBER_MINT}`);
}
if (registerOnly) { const st = await cpAmm().fetchPoolState(new PublicKey(registerOnly)).catch(() => null); if (!st) { console.log(`${registerOnly} is not a readable DAMM v2 pool. Nothing was done.`); process.exit(1); } const a = st.tokenAMint?.toBase58?.(), b = st.tokenBMint?.toBase58?.(); if (a !== D.EMBER_MINT) { console.log(`that pool's token A is ${a}, not $EMBER. Refusing to register it.`); process.exit(1); } console.log(`pool ${registerOnly}: $EMBER / ${reg.find(x => x.mint === b)?.ticker || b} · fee ${(feeBpsOf(st.poolFees) / 100).toFixed(2)}%`); register(registerOnly); process.exit(0); }
if (!(emberUi > 0)) { console.log('--ember <amount> is required (how much $EMBER to seed the pool with)'); process.exit(1); }

// ---------- 1. the config, and the pool address it implies (one pool per config per pair)
const cfgs = await publicConfigs();
let cfg;
if (configArg) { cfg = cfgs.find(c => c.address === configArg); if (!cfg) { console.log(`${configArg} is not a public static config (see --configs). Nothing was done.`); process.exit(1); } if (!cfg.creatable) { console.log(`${configArg} uses a rate-limiter base fee; Meteora no longer allows new pools on it. Pick another from --configs.`); process.exit(1); } }
else { const usable = cfgs.filter(c => c.creatable && c.fullRange && c.collectFeeMode !== 2 && Math.abs(c.feeBps - targetFeeBps) <= 15); if (!usable.length) { console.log(`no public config that settles within 0.15% of ${(targetFeeBps / 100).toFixed(2)}%. Run --configs and pick one with --config <addr>.`); process.exit(1); }
  usable.sort((x, y) => (Math.abs(x.feeBps - targetFeeBps) - Math.abs(y.feeBps - targetFeeBps)) || (Number(y.quoteOnly) - Number(x.quoteOnly)) || (Number(x.fee.scheduled) - Number(y.fee.scheduled)) || (Number(x.dynamic) - Number(y.dynamic))); cfg = usable[0]; }
const pool = C.derivePoolAddress(cfg.key, EMBER, QUOTE);
const existing = await cpAmm().fetchPoolState(pool).catch(() => null);
if (existing) { console.log(`A DAMM v2 pool for $EMBER / ${quoteTicker} on config ${cfg.address.slice(0, 8)}… already exists at ${pool.toBase58()} (fee ${(feeBpsOf(existing.poolFees) / 100).toFixed(2)}%). Nothing was created.\nIf it is yours: npm run ember:pool -- --quote ${quoteArg} --register ${pool.toBase58()}   · otherwise pick another config with --config.`); process.exit(2); }
// the squatted customizable pool, for the record
try { const sq = await cpAmm().fetchPoolState(C.deriveCustomizablePoolAddress(EMBER, QUOTE)).catch(() => null); if (sq) console.log(`(ignoring the customizable $EMBER/${quoteTicker} pool at ${C.deriveCustomizablePoolAddress(EMBER, QUOTE).toBase58().slice(0, 8)}…: fee ${(feeBpsOf(sq.poolFees) / 100).toFixed(2)}%, not ours; a config-based pool has its own address)`); } catch {}

// ---------- 2. decimals, token programs, market price
const mintInfo = async pk => { const info = await conn.getAccountInfo(pk); const program = info?.owner?.equals(T.TOKEN_2022_PROGRAM_ID) ? T.TOKEN_2022_PROGRAM_ID : T.TOKEN_PROGRAM_ID; const m = await T.getMint(conn, pk, 'confirmed', program); return { program, decimals: m.decimals }; };
const A = await mintInfo(EMBER), B = await mintInfo(QUOTE);
const [emberUsd, quoteUsd] = await Promise.all([D.jupiterUsdPrice(D.EMBER_MINT).catch(() => 0), D.jupiterUsdPrice(quoteMintStr).catch(() => 0)]);
if (!(emberUsd > 0) || !(quoteUsd > 0)) { console.log(`Could not get a market price (EMBER $${emberUsd}, ${quoteTicker} $${quoteUsd}). Refusing to seed a locked pool blind. Try again in a minute.`); process.exit(3); }
const marketPrice = emberUsd / quoteUsd; // quote per 1 EMBER
const quoteUi = quoteUiGiven !== null ? quoteUiGiven : emberUi * marketPrice;
const impliedPrice = quoteUi / emberUi; const offPct = Math.abs(impliedPrice / marketPrice - 1) * 100;
if (!(quoteUi > 0)) { console.log('the quote amount came out as zero; check --ember / --quote-amount'); process.exit(1); }

// ---------- 3. balances (the SDK wraps native SOL itself; USDC comes from the wallet's token account)
const emberAta = T.getAssociatedTokenAddressSync(EMBER, platform.publicKey, false, A.program); const emberBal = await T.getAccount(conn, emberAta, 'confirmed', A.program).then(a => Number(a.amount) / 10 ** A.decimals).catch(() => 0);
const solBal = (await conn.getBalance(platform.publicKey)) / 1e9;
const quoteBal = quoteMintStr === D.SOL_MINT_ADDRESS ? solBal : await T.getAccount(conn, T.getAssociatedTokenAddressSync(QUOTE, platform.publicKey, false, B.program), 'confirmed', B.program).then(a => Number(a.amount) / 10 ** B.decimals).catch(() => 0);
const solNeeded = (quoteMintStr === D.SOL_MINT_ADDRESS ? quoteUi : 0) + 0.05; // the seed (if SOL) plus rent for the pool, vaults, position NFT and fees

// ---------- 4. the plan
console.log(`\n$EMBER / ${quoteTicker} · official DAMM v2 pool · PERMANENTLY LOCKED · fee ${feeLabel(cfg.fee)}${cfg.fee.scheduled ? ' (scheduler, settles after its periods)' : ''}${cfg.dynamic ? ' + dynamic' : ''} · fees in ${cfg.quoteOnly ? `${quoteTicker} only` : 'both tokens'}`);
console.log(`config: ${cfg.address}  ·  pool address (fixed for this config + pair): ${pool.toBase58()}`);
console.log(`seed: ${fmt(emberUi, 0)} EMBER + ${fmt(quoteUi, 6)} ${quoteTicker}  (≈ $${fmt(emberUi * emberUsd, 0)} + $${fmt(quoteUi * quoteUsd, 0)} = $${fmt(emberUi * emberUsd + quoteUi * quoteUsd, 0)} of locked liquidity)`);
console.log(`price: seeding at ${impliedPrice.toPrecision(6)} ${quoteTicker} per EMBER · market ${marketPrice.toPrecision(6)} · ${offPct.toFixed(2)}% off market`);
console.log(`wallet: ${fmt(emberBal, 0)} EMBER · ${fmt(solBal, 4)} SOL${quoteMintStr !== D.SOL_MINT_ADDRESS ? ` · ${fmt(quoteBal, 4)} ${quoteTicker}` : ''}`);
const problems = [];
if (offPct > 3 && !force) problems.push(`the seed price is ${offPct.toFixed(2)}% off market (limit 3%). A locked pool at the wrong price is arbitraged the moment it opens and the lock is forever. Fix --quote-amount, or pass --force if you really mean it.`);
if (emberBal < emberUi) problems.push(`not enough EMBER in the platform wallet: have ${fmt(emberBal, 0)}, need ${fmt(emberUi, 0)}`);
if (quoteMintStr !== D.SOL_MINT_ADDRESS && quoteBal < quoteUi) problems.push(`not enough ${quoteTicker} in the platform wallet: have ${fmt(quoteBal, 4)}, need ${fmt(quoteUi, 4)}`);
if (solBal < solNeeded) problems.push(`not enough SOL for ${quoteMintStr === D.SOL_MINT_ADDRESS ? 'the seed plus' : ''} rent and fees: have ${fmt(solBal, 4)}, need about ${fmt(solNeeded, 4)}`);
if (!cfg.quoteOnly) problems.push(`config ${cfg.address.slice(0, 8)}… collects fees in BOTH tokens; the keeper books the quote side only, so the EMBER side would sit unbooked. Pick a quote-only config from --configs (or pass --force to accept that).`);
if (problems.length && !(problems.length === 1 && !cfg.quoteOnly && force)) { console.log(`\nREFUSING:\n  - ${problems.join('\n  - ')}\nNothing was done.`); process.exit(2); }
console.log(`\n⚠️  The position is locked PERMANENTLY in the same transaction. The liquidity can never be withdrawn; only its fees can be claimed. This cannot be undone.`);
if (!go) { console.log(`\nDRY RUN. Nothing was sent. Re-run with --go to create, seed, lock and register it.`); process.exit(0); }

// ---------- 5. build it: pool (from the config) + seed + permanent lock in ONE transaction
const toRaw = (ui, dec) => new BN(BigInt(Math.round(ui * 10 ** dec)).toString());
const tokenAAmount = toRaw(emberUi, A.decimals), tokenBAmount = toRaw(quoteUi, B.decimals);
const minSqrtPrice = cfg.account.sqrtMinPrice ?? C.MIN_SQRT_PRICE, maxSqrtPrice = cfg.account.sqrtMaxPrice ?? C.MAX_SQRT_PRICE;
const { initSqrtPrice, liquidityDelta } = cpAmm().preparePoolCreationParams({ tokenAAmount, tokenBAmount, minSqrtPrice, maxSqrtPrice, collectFeeMode: cfg.collectFeeMode });
const positionNft = Keypair.generate();
const tx = await cpAmm().createPool({ payer: platform.publicKey, creator: platform.publicKey, config: cfg.key, positionNft: positionNft.publicKey, tokenAMint: EMBER, tokenBMint: QUOTE, initSqrtPrice, liquidityDelta, tokenAAmount, tokenBAmount, activationPoint: null, tokenAProgram: A.program, tokenBProgram: B.program, isLockLiquidity: true });
D.withPriorityFee(tx); tx.feePayer = platform.publicKey; const bh = await conn.getLatestBlockhash('confirmed'); tx.recentBlockhash = bh.blockhash; tx.sign(platform, positionNft);
console.log(`\nsending: create + seed + permanent lock…`);
const sig = await D.sendRaw(tx.serialize(), { lastValidBlockHeight: bh.lastValidBlockHeight });
console.log(`✅ created and locked · pool ${pool.toBase58()} · https://solscan.io/tx/${sig}`);
console.log(`   https://app.meteora.ag/damm-v2/${pool.toBase58()}`);

// ---------- 6. register it so the keeper claims it from the next tick
register(pool.toBase58());
console.log(`\nDone. Jupiter picks the new pool up on its own once it indexes it (minutes). Fees start flowing to the platform treasury pile on the next keeper tick.`);
