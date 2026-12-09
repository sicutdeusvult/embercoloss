// 🟣 npm run dlmm -- <command>: the operator's view of the DLMM Pro launch engine (solana/dlmm-launch.mjs, dlmm-engine.mjs).
//
//   npm run dlmm -- status [pool | mint | SYMBOL]   every DLMM Pro coin (or one): its stage, when it opened, how far its curve is, whether its
//                                                   pool says the target is reached, where its graduation stands, what its positions can claim
//   npm run dlmm -- pairs                           which registered pair tokens can carry a launch today (SOL and USDC always; any other needs
//                                                   Meteora's token badge), and whether the platform wallet holds the proof a pool's payer owes
//   npm run dlmm -- cost                            what a launch costs the creator, classic and shaped, at this server's priority fee
//   npm run dlmm -- resume                          finish every launch whose opening was interrupted (the keeper does this by itself)
//   npm run dlmm -- graduate <pool> [--dry]         run one coin's graduation now (the keeper does this by itself, seconds after the target);
//                                                   --dry prints the plan and sends nothing
// env: SOLANA_RPC_URL; resume and graduate also need SOLANA_PLATFORM_KEYPAIR. Reads are read-only.
import { loadProjectEnv } from './load-env.mjs';
loadProjectEnv(['.env.deploy', '.env']);
const [cmd = 'status', ...rest] = process.argv.slice(2); const dry = rest.includes('--dry'); const arg = rest.find(a => !a.startsWith('--')) || '';
const D = await import('../solana/dbc.mjs'); const L = await import('../solana/dlmm-launch.mjs'); const X = await import('../solana/dlmm-chain.mjs'); const E = await import('../solana/dlmm-engine.mjs');
const pick = () => D.listLaunches().filter(l => l.engine === 'dlmm' && (!arg || l.pool === arg || l.mint === arg || String(l.symbol).toLowerCase() === arg.toLowerCase()));
const ui = (raw, dec) => (Number(raw) / 10 ** dec).toLocaleString('en-US', { maximumFractionDigits: 6 });

/* 🟣 the wallet terminals know Ember's launches by: it signs the transaction that creates each coin and the one that creates its pool, with the memo ember-launchpad:<SYMBOL> */
const signerLine = () => { try { const s = D.launchSignerKeypair().publicKey.toBase58(); let platform = ''; try { platform = D.platformPubkey().toBase58(); } catch {} return `launch signer: ${s}${s === platform ? ' (the platform wallet: SOLANA_LAUNCH_SIGNER_KEYPAIR is not set)' : ' (SOLANA_LAUNCH_SIGNER_KEYPAIR)'} · signs every coin's creation and every pool's creation, memo ember-launchpad:<SYMBOL>`; } catch (e) { return `launch signer: not readable (${String(e?.message || e).slice(0, 80)})`; } };
if (cmd === 'cost') {
  console.log(`engine for new launches: ${L.launchEngine()} · trading opens ${L.openSlots()} slots (about ${Math.ceil(L.openSlots() * 0.4)} s) after the pool is created · ${L.lpDelayDays() > 0 ? `other liquidity kept out of a pool for its first ${L.lpDelayDays()} days` : 'pools open to other liquidity from graduation (SOLANA_DLMM_LP_DELAY_DAYS=0)'}`);
  console.log(signerLine());
  for (const [name, o] of [['classic', { bands: 1 }], ['shaped (16 bands)', { bands: 16 }], ['classic, toll coin', { bands: 1, toll: true }], ['shaped, with a reserved supply', { bands: 16, bag: true }]]) { const c = L.launchCostEstimate(o); console.log(`  ${name.padEnd(32)} ${c.sol.toFixed(4)} SOL from the creator (${(c.platformLamports / 1e9).toFixed(4)} to the platform for the pool, ${(c.mintLamports / 1e9).toFixed(4)} the coin's own rent) · ${(c.backLamports / 1e9).toFixed(4)} SOL back at graduation`); }
} else if (cmd === 'pairs') {
  const quotes = D.loadQuoteRegistry().quotes.filter(q => q.enabled !== false); const open = await X.pairSupportMany(quotes.map(q => q.mint)); let platform = ''; try { platform = D.platformPubkey().toBase58(); } catch {}
  const conn = D.solanaConnection(); let yes = 0;
  for (const q of quotes) { const s = open.get(q.mint); let proof = ''; if (s?.open && platform && q.mint !== X.WSOL_MINT) { try { const prog = await D.tokenProgramFor(q.mint); const { getAssociatedTokenAddressSync } = await import('@solana/spl-token'); const { PublicKey } = await import('@solana/web3.js'); const bal = await conn.getTokenAccountBalance(getAssociatedTokenAddressSync(new PublicKey(q.mint), new PublicKey(platform), true, prog)).then(r => BigInt(r.value.amount)).catch(() => 0n); proof = bal > 0n ? '' : ' · ⚠️ the platform wallet holds none of it: send it any amount (the program asks a pool\'s payer for proof of both tokens)'; } catch {} }
    if (s?.open) yes++; console.log(`  ${s?.open ? '✅' : '🔒'} ${String(q.ticker).padEnd(10)} ${q.mint}${s?.open ? (s.native ? ' · no badge needed' : ' · badge') : ' · needs Meteora\'s token badge'}${proof}`); }
  console.log(`${yes} of ${quotes.length} pairs can carry a DLMM Pro launch today`);
} else if (cmd === 'resume') {
  const r = await D.resumeDlmmLaunches({ log: console.log, graceSec: 0 }); console.log(`${r.resumed} launch(es) finished`);
} else if (cmd === 'graduate') {
  const l = pick()[0]; if (!l || !arg) { console.error('usage: npm run dlmm -- graduate <pool | mint | SYMBOL> [--dry]'); process.exit(1); }
  if (dry) { const g = await E.graduate(l, { vault: D.MIGRATION_FEE_VAULT, log: console.log, dry: true }); const dec = l.quoteDecimals ?? 9; if (g.plan) console.log(`${l.symbol}: would withdraw ${ui(g.plan.removedQuote, dec)} ${l.quoteTicker}${g.plan.removedTokens > 0n ? ` and ${ui(g.plan.removedTokens, 6)} ${l.symbol}` : ''}, send ${ui(g.plan.feeSent, dec)} ${l.quoteTicker} to the migration-fee vault, and lock ${ui(g.plan.bidRaw, dec)} ${l.quoteTicker} as bids in ${g.plan.deposits.length} range(s)${g.plan.expand.length ? ` (${g.plan.expand.length} new)` : ''}`); else console.log(`${l.symbol}: ${g.reason || (g.done ? 'already graduated' : 'nothing to do')}`); }
  else { const K = await import('../solana/keeper.mjs'); const r = await K.runPool(l, { log: console.log }); console.log(JSON.stringify(r, (k, v) => (typeof v === 'bigint' ? v.toString() : v))); }
} else {
  const rows = pick(); if (!rows.length) { console.log(arg ? `no DLMM Pro coin matches ${arg}` : 'no DLMM Pro coin yet'); process.exit(0); }
  const states = await E.poolStatesOf(rows); const now = Math.floor(Date.now() / 1000); console.log(signerLine());
  for (const l of rows) { const st = states.get(l.pool); const d = l.dlmm || {}; const dec = l.quoteDecimals ?? 9; const prog = st ? Number(st.quoteReserve) / Math.max(1, Number(st.migrationThreshold)) : 0;
    const opening = d.stage !== 'live' ? `opening interrupted at "${d.stage}" (npm run dlmm -- resume)` : now < Number(d.opensAt || 0) ? `opens in ${Number(d.opensAt) - now} s` : `open since ${new Date(Number(d.opensAt || d.liveAt || 0) * 1000).toISOString().slice(0, 19)}Z${d.missedOpening ? ' (its liquidity landed after the opening point)' : ''}`;
    const grad = l.graduatedAt ? `graduated ${new Date(l.graduatedAt * 1000).toISOString().slice(0, 19)}Z · ${ui(d.grad?.bidRaw || 0, dec)} ${l.quoteTicker} locked · fee ${ui(d.grad?.feeRaw || 0, dec)} ${l.quoteTicker}${d.grad?.done ? '' : ' · settling'}` : st?.dlmm?.reachedTarget ? 'TARGET REACHED, graduation due (the keeper runs it; or: npm run dlmm -- graduate)' : `curve ${(Math.min(1, prog) * 100).toFixed(1)}% · ${ui(st?.quoteReserve || 0, dec)} of ${ui(st?.migrationThreshold || 0, dec)} ${l.quoteTicker}`;
    let waiting = ''; if (arg) { try { const c = await E.claimable(l); waiting = ` · ${ui(c.feeY, dec)} ${l.quoteTicker} of fees to claim`; } catch (e) { waiting = ` · fees unreadable (${String(e?.message || e).slice(0, 60)})`; } }
    const lp = `${Number(d.lpOpensAt || 0) > now ? ` · other liquidity from ${new Date(Number(d.lpOpensAt) * 1000).toISOString().slice(0, 10)}` : d.stage === 'live' && !Number(d.lpOpensAt || 0) ? ' · open to other liquidity from graduation' : ''}${d.lpFallback ? ` (⚠ the program refused ${d.lpFallback.wanted} days: ${d.lpFallback.days})` : ''}`;
    console.log(`${String(l.symbol).padEnd(10)} ${l.pool} · ${l.quoteTicker} · ${l.mode} · ${opening} · ${grad}${lp}${waiting}`); }
}
process.exit(0);
