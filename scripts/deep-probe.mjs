// Deep Pool smoke test against MAINNET without sending anything: reads the coin's DAMM v2 pool, the platform's position, the
// reward slot, then SIMULATES a zap (buy + add liquidity) and a reward funding with a small amount. Prints the program's verdicts.
//   npm run deep:probe -- <mint|symbol|pool>            simulate with $5
//   npm run deep:probe -- <mint|symbol|pool> --usd 20
//   npm run deep:probe -- <mint|symbol|pool> --live     really run one Deep Pool round with the coin's current pot (admin decision)
import { loadProjectEnv } from './load-env.mjs';
loadProjectEnv(['.env.deploy', '.env']);
const args = process.argv.slice(2); const id = args[0]; const usdAmt = Number(args[args.indexOf('--usd') + 1] || 0) || 5; const live = args.includes('--live');
if (!id || id.startsWith('--')) { console.log('usage: npm run deep:probe -- <mint|symbol|pool> [--usd 5] [--live]'); process.exit(1); }
const D = await import('../solana/dbc.mjs'); const DP = await import('../solana/deeppool.mjs');
const { pickLaunch } = await import('./pick-launch.mjs'); const l = pickLaunch(id, D.listLaunches());
console.log(`${l.symbol} · mode ${l.mode} · pair ${l.quoteTicker}`);
const tgt = await DP.deepTarget(l); if (!tgt) { console.log('✗ no DAMM v2 pool yet (not graduated) - on the curve the module pays holders'); process.exit(0); }
console.log(`pool ${tgt.poolPk.toBase58()} · token A ${tgt.aIsCoin ? l.symbol : l.quoteTicker} · platform position ${tgt.pos ? tgt.pos.position.toBase58() : '✗ NONE'} · pool creator ${tgt.st.creator.toBase58()}`);
const slot = await DP.rewardSlot(l); console.log(`reward slot ${DP.DEEP.rewardIndex}: ${slot.initialized ? `initialised · mint ${slot.mint.slice(0, 6)}… · funder ${slot.funder.slice(0, 6)}…${slot.funder === tgt.owner.publicKey.toBase58() ? ' (platform ✓)' : ' (NOT the platform ✗)'}` : `not initialised · needs one signature from the pool creator ${slot.platformIsCreator ? '(the platform → the keeper can do it)' : `(${slot.poolCreator.slice(0, 6)}… - the coin page shows them an "Activate LP rewards" button)`}`}`);
console.log(`depth from platform position: ${(await DP.depthShare(l)).toFixed(2)}% (target ${DP.DEEP.depthTargetPct}%)`);
const usd = await D.jupiterUsdPrice(l.quoteMint).catch(() => 0); const dec = l.quoteDecimals || 9; const quoteRaw = BigInt(Math.round(usdAmt / usd * 10 ** dec));
const coinPrice = Number(l.priceUsd || 0) || (await (async () => { try { const r = await D.jupiterQuote({ inputMint: l.quoteMint, outputMint: l.mint, amount: quoteRaw.toString() }); return usdAmt / (Number(r.outAmount) / 1e6); } catch { return 0; } })());
if (tgt.pos) { try { const coinRaw = coinPrice > 0 ? BigInt(Math.round(usdAmt / 2 / coinPrice * 1e6)) : 1_000_000n; const z = await DP.zapIntoPool(l, { coinRaw, quoteRaw: quoteRaw / 2n, dry: true }); console.log(`✅ zap simulation OK · would add ${Number(z.coin) / 1e6} ${l.symbol} + ${Number(z.quote) / 10 ** dec} ${l.quoteTicker} (liquidity Δ ${z.liquidity})`); } catch (e) { console.log(`✗ zap simulation: ${String(e?.message || e).slice(0, 200)}`); } }
if (slot.initialized) { try { const f = await DP.fundRewards(l, { quoteRaw: quoteRaw / 2n, dry: true }); console.log(f.skipped ? `· reward funding skipped: ${f.skipped}` : `✅ reward funding simulation OK · ${Number(f.amount) / 10 ** dec} ${l.quoteTicker}`); } catch (e) { console.log(`✗ reward funding simulation: ${String(e?.message || e).slice(0, 200)}`); } }
if (live) { const M = await import('../solana/modes.mjs'); const st = M.readModeState(); const ps = st[l.pool] || {}; console.log(`\nLIVE: running one Deep Pool round with the current pot (${Number(ps.pendingRaw || 0) / 10 ** dec} ${l.quoteTicker})…`); const r = await DP.runDeepRound(l, BigInt(ps.pendingRaw || '0'), { log: console.log }); console.log(JSON.stringify(r, (k, v) => (typeof v === 'bigint' ? v.toString() : v), 2).slice(0, 1500)); }
