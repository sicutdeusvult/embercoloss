// 🌊 Every DAMM v2 pool of a coin as Ember sees them (ui.132), and the switch that points the keeper at another one. After graduation the keeper
// works on ONE pool per coin (`dammPool`): the Deep Pool zap adds to the platform's position there, own-pool buys trade there, the fee claims read
// it, the price and the trade feed follow it. By default that is the migration pool the curve moved into. When the market moved to another pool
// (one made by hand on Meteora, with more depth and all the volume), the keeper keeps deepening the empty one: this lists them side by side and
// --use pins the keeper to the pool you name. The pool it leaves stays on the coin as an extra official pool, so the fees on the platform's
// position there are still claimed every tick. Everything is read-only without --go.
//   npm run deep:pools -- <mint|symbol|pool>                  list the pools: in use, migration, others of the pair, extra; liquidity, fee, platform share, unclaimed, reward slot
//   npm run deep:pools -- <coin> --use <pool> [--go]          pin the keeper to that pool (it must trade coin/pair and the platform wallet must hold a position on it)
//   npm run deep:pools -- <coin> --use auto [--go]            unpin: back to the migration pool
//   npm run deep:pools -- <coin> --init-reward [--go]         initialise reward slot 0 on the pool in use, when the platform wallet created that pool
//                                                            (otherwise the pool creator does it from the coin page; for a pool Meteora's migrator created, Meteora)
//   npm run deep:pools -- <coin> --lock [--go]                permanently lock the platform's UNLOCKED liquidity on the pool in use (what the zap added). Cannot be undone.
// Needs SOLANA_PLATFORM_KEYPAIR for --init-reward / --lock --go. Run it in the Render shell, where the launch file lives.
import { loadProjectEnv } from './load-env.mjs';
loadProjectEnv(['.env.deploy', '.env']);
import { parseArgs } from './args.mjs';
const { id, flag, opt } = parseArgs(process.argv, ['use']); const go = flag('go'); const use = opt('use');
if (!id) { console.log('usage: npm run deep:pools -- <mint|symbol|pool> [--use <pool>|auto] [--init-reward] [--lock] [--go]'); process.exit(1); }
const D = await import('../solana/dbc.mjs'); const DM = await import('../solana/damm.mjs'); const DP = await import('../solana/deeppool.mjs');
const { pickLaunch } = await import('./pick-launch.mjs'); const l = pickLaunch(id, D.listLaunches());
const dec = l.quoteDecimals || 9; const quoteUsd = await D.jupiterUsdPrice(l.quoteMint).catch(() => 0); const platform = D.platformPubkey().toBase58();
const f = (n, d = 2) => Number(n || 0).toLocaleString('en-US', { maximumFractionDigits: d }); const short = a => `${String(a).slice(0, 6)}…${String(a).slice(-4)}`;
console.log(`${l.symbol} · mode ${l.mode} · pair ${l.quoteTicker} · platform wallet ${short(platform)}${l.dammPoolPinned ? ` · pinned by ${l.dammPoolPinned.by} on ${new Date(l.dammPoolPinned.at * 1000).toISOString().slice(0, 10)}` : ''}`);

if (use) {
  if (use.toLowerCase() === 'auto') { const r = await DM.pinDammPool(l, 'auto', { by: `shell:${process.env.USER || 'operator'}`, dry: !go }); console.log(`${go ? 'unpinned' : 'would unpin'} ${l.symbol}${r.was ? ` (was ${r.was})` : ''}: the keeper goes back to the migration pool on its next tick${go ? '' : ' · add --go'}`); process.exit(0); }
  try {
    const r = await DM.pinDammPool(l, use, { by: `shell:${process.env.USER || 'operator'}`, dry: !go });
    console.log(`${go ? 'pinned' : 'would pin'} ${l.symbol} to ${r.pool} · platform position(s) there: ${r.positions}${r.was ? `\n  ${r.was} ${go ? 'is now' : 'would be'} an extra official pool: its platform fees are still claimed every tick (to the platform treasury pile)` : ''}${r.bothTokens ? `\n  ⚠️ that pool collects fees in BOTH tokens: the ${l.symbol} side of a claim stays in the platform wallet (only the ${l.quoteTicker} side is routed by module)` : ''}`);
    if (go) console.log('  the keeper zaps into, buys in and claims from this pool from its next tick; the coin page, the price and the trade feed follow it'); else console.log('  add --go');
  } catch (e) { console.log(`✗ cannot pin: ${e?.message || e}`); process.exit(1); }
  process.exit(0);
}

const rows = await DM.dammPoolCandidates(l);
if (!rows.length) { console.log('no DAMM v2 pool trades this pair yet (not graduated, or the RPC could not read it)'); process.exit(0); }
console.log(`\n${rows.length} pool(s) of ${l.symbol}/${l.quoteTicker}:\n`);
for (const r of rows) {
  const v = DP.liquidityValue(r.state, r.liquidity, { aIsCoin: r.aIsCoin, quoteDecimals: dec, quoteUsd });
  const mine = r.platformPositions ? DP.liquidityValue(r.state, r.positions.reduce((a, p) => a + DP.positionLiquidity(p.positionState), 0n), { aIsCoin: r.aIsCoin, quoteDecimals: dec, quoteUsd }) : null;
  console.log(`${r.inUse ? '▶' : ' '} ${r.pool}${r.inUse ? (r.pinned ? '  ← IN USE (pinned)' : '  ← IN USE') : ''}${r.extra ? '  (extra official pool)' : ''}`);
  console.log(`    ${r.how.join(' · ')} · fee ${(r.feeBps / 100).toFixed(2)}% · fees in ${r.bothTokens ? 'both tokens' : l.quoteTicker} · created by ${r.platformIsCreator ? 'the platform wallet' : short(r.creator)}`);
  console.log(`    liquidity ≈ $${f(v.valueUsd, 0)} (${f(v.coinUi, 0)} ${l.symbol} + ${f(v.quoteUi, 4)} ${l.quoteTicker})`);
  console.log(`    platform: ${r.platformPositions ? `${r.platformPositions} position(s) · ${r.platformSharePct.toFixed(2)}% of the pool ≈ $${f(mine.valueUsd, 0)} · ${r.platformLockedPct.toFixed(0)}% of it permanently locked · unclaimed ${f(r.unclaimedQuote, 6)} ${l.quoteTicker} ($${f(r.unclaimedQuote * quoteUsd)})` : 'no position'}`);
  console.log(`    reward slot 0: ${r.rewardSlot ? `on · ${r.rewardSlot.mint === l.quoteMint ? l.quoteTicker : short(r.rewardSlot.mint)} · funder ${r.rewardSlot.platformFunds ? 'the platform ✓' : short(r.rewardSlot.funder) + ' (not the platform: Ember cannot fund it)'}` : `off${r.platformIsCreator ? ' · the platform created this pool: npm run deep:pools -- ' + l.symbol + ' --init-reward --go' : r.inUse ? ' · only the pool creator can initialise it (Meteora for a migration pool)' : ''}`}`);
  if (r.refusal && !r.inUse) console.log(`    cannot be used: ${r.refusal}`);
  console.log('');
}
const inUse = rows.find(r => r.inUse); const best = rows.filter(r => !r.refusal).sort((a, b) => (BigInt(b.liquidity) > BigInt(a.liquidity) ? 1 : -1))[0];
if (inUse && best && best.pool !== inUse.pool && BigInt(best.liquidity) > BigInt(inUse.liquidity)) console.log(`the keeper works on ${short(inUse.pool)} while ${short(best.pool)} is deeper and usable: npm run deep:pools -- ${l.symbol} --use ${best.pool} --go`);
else if (inUse) console.log(`the keeper works on ${short(inUse.pool)}${inUse.pinned ? ' (pinned)' : ''}${rows.some(r => !r.inUse && !r.refusal) ? ' · another usable pool is listed; --use <pool> --go moves the keeper' : ''}`);
if (inUse) console.log(`Deep Pool policy: ${inUse.rewardSlot?.platformFunds ? `${DP.DEEP.zapBps / 100}% of each round to depth, the rest to LP rewards; at ${DP.DEEP.depthTargetPct}% platform share everything goes to rewards` : 'no reward slot the platform can fund → 100% of each round goes to depth (the zap)'} · platform share now ${inUse.platformSharePct.toFixed(2)}%`);

if (flag('init-reward')) {
  if (!inUse) { console.log('✗ no pool in use'); process.exit(1); }
  if (inUse.rewardSlot) { console.log(`reward slot 0 is already on (funder ${inUse.rewardSlot.platformFunds ? 'the platform' : short(inUse.rewardSlot.funder)})`); process.exit(0); }
  if (!inUse.platformIsCreator) { console.log(`✗ the pool creator is ${inUse.creator}, not the platform wallet: that wallet initialises the slot from the coin page on embercurve.fun (Deep Pool card → "activate rewards"); for a pool Meteora's migrator created, Meteora has to do it`); process.exit(1); }
  const tx = await DP.buildInitRewardTx(l, platform); const conn = D.solanaConnection(); const kp = D.platformKeypair(); const bh = await conn.getLatestBlockhash('confirmed'); tx.recentBlockhash = bh.blockhash; tx.feePayer = kp.publicKey; tx.sign(kp);
  const sim = await conn.simulateTransaction(tx); if (sim.value.err) { console.log(`✗ simulation: ${JSON.stringify(sim.value.err)} ${(sim.value.logs || []).filter(x => /Error|failed/i.test(x)).slice(-2).join(' | ')}`); process.exit(1); }
  if (!go) { console.log(`✅ reward slot 0 (${l.quoteTicker}, ${DP.DEEP.rewardDays}-day window, funder = the platform) simulates fine on ${short(inUse.pool)} · add --go to initialise it`); process.exit(0); }
  const tx2 = await DP.buildInitRewardTx(l, platform); D.withPriorityFee(tx2); tx2.feePayer = kp.publicKey; const bh2 = await conn.getLatestBlockhash('confirmed'); tx2.recentBlockhash = bh2.blockhash; tx2.sign(kp);
  const sig = await D.sendRaw(tx2.serialize(), { lastValidBlockHeight: bh2.lastValidBlockHeight }); console.log(`✅ reward slot 0 initialised on ${inUse.pool} · ${sig}\n   from the next round ${100 - DP.DEEP.zapBps / 100}% of the pot streams to every LP of that pool, ${DP.DEEP.zapBps / 100}% deepens it`); process.exit(0);
}
if (flag('lock')) {
  if (!inUse) { console.log('✗ no pool in use'); process.exit(1); }
  const out = await DM.lockPlatformLiquidity(inUse.pool, { dry: !go }); let n = 0;
  for (const r of out) { if (r.skipped) { console.log(`  ${short(r.position)}: ${r.skipped}`); continue; } if (r.error) { console.log(`  ${short(r.position)}: ✗ ${r.error}`); continue; } n++; const v = DP.liquidityValue(inUse.state, r.unlocked, { aIsCoin: inUse.aIsCoin, quoteDecimals: dec, quoteUsd }); console.log(`  ${short(r.position)}: ${go ? 'LOCKED FOREVER' : 'would lock forever'} ≈ $${f(v.valueUsd, 0)} (${f(v.coinUi, 0)} ${l.symbol} + ${f(v.quoteUi, 4)} ${l.quoteTicker})${r.signature ? ` · ${r.signature}` : ''}`); }
  console.log(n ? (go ? `${n} position(s) locked: that liquidity can never be withdrawn` : `${n} position(s) to lock · this cannot be undone · add --go`) : 'nothing unlocked on the platform positions of this pool');
}
