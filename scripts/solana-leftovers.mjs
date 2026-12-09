// After a coin graduates, Meteora's program keeps two things in the OLD curve pool for the partner: the LEFTOVER (base tokens that
// were neither sold on the curve nor moved into DAMM v2 liquidity - goes to the config's leftover_receiver, i.e. the platform) and the
// partner SURPLUS (quote raised above the migration threshold). Trading fees are a separate bucket the keeper already claims.
// This walks every migrated pool, reads what the vaults still hold, and withdraws both to the platform wallet.
//   npm run solana:leftovers               claim everything
//   npm run solana:leftovers -- --dry      list what each migrated pool still holds, change nothing
//   npm run solana:leftovers -- --pool <mint|pool>   one coin
import { loadProjectEnv } from './load-env.mjs';
loadProjectEnv(['.env.deploy', '.env']);
import { PublicKey } from '@solana/web3.js';
const args = process.argv.slice(2); const dry = args.includes('--dry'); const only = args[args.indexOf('--pool') + 1] && args.includes('--pool') ? args[args.indexOf('--pool') + 1] : '';
const D = await import('../solana/dbc.mjs'); const M = await import('../solana/modes.mjs'); const L = await import('../solana/ledger.mjs');
const platform = D.platformKeypair(); const conn = D.solanaConnection(); const client = D.dbcClient();
const launches = D.listLaunches().filter(l => l.engine !== 'dlmm' /* 🟣 a DLMM Pro coin has no leftover to withdraw: its reserved supply leaves its escrow inside the graduation */ && (!only || l.pool === only || l.mint === only) && (only || l.dammPool || l.graduatedAt || l.graduated));
console.log(`${launches.length} graduated coin(s) on file`);
let claimedBase = 0, claimedQuote = 0, pools = 0, errors = 0; const out = [];
for (const l of launches) {
  let ps; try { ps = await D.poolState(l.pool, l.config); } catch (e) { console.log(`${l.symbol.padEnd(10)} ✗ could not read pool: ${String(e?.message || e).slice(0, 80)}`); errors++; continue; } if (!ps?.isMigrated) { console.log(`${l.symbol.padEnd(10)} · not migrated on-chain (skipped)`); continue; } pools++;
  const inner = ps.raw?.st?.poolState || ps.raw?.st || {}; const baseVault = inner.baseVault, quoteVault = inner.quoteVault; if (!baseVault || !quoteVault) { console.log(`${l.symbol.padEnd(10)} ✗ pool state has no vault addresses`); errors++; continue; } const [b, q] = await Promise.all([conn.getTokenAccountBalance(baseVault).catch(() => null), conn.getTokenAccountBalance(quoteVault).catch(() => null)]);
  const baseLeft = Number(b?.value?.uiAmount || 0), quoteLeft = Number(q?.value?.uiAmount || 0); if (baseLeft < 1 && quoteLeft <= 0) continue;
  const price = Number(l.priceUsd || 0); const quoteUsd = await D.jupiterUsdPrice(l.quoteMint).catch(() => 0);
  console.log(`${l.symbol.padEnd(10)} leftover ${baseLeft.toLocaleString()} ${l.symbol}${price ? ` (≈$${(baseLeft * price).toFixed(0)})` : ''} · surplus ${quoteLeft} ${l.quoteTicker}${quoteUsd ? ` (≈$${(quoteLeft * quoteUsd).toFixed(2)})` : ''}`);
  if (dry) continue;
  if (baseLeft >= 1) { try { const tx = await client.migration.withdrawLeftover({ payer: platform.publicKey, pool: new PublicKey(l.pool) }); const sig = await M.send(tx, [platform]); console.log(`   ✅ leftover → platform · ${sig}`); claimedBase += baseLeft * price; L.recordPayout({ kind: 'note', mode: l.mode, pool: l.pool, symbol: l.symbol, quoteMint: l.mint, quoteTicker: l.symbol, amount: 0, claimed: 0, at: Math.floor(Date.now() / 1000), signature: sig, note: `leftover ${baseLeft.toLocaleString()} ${l.symbol} withdrawn from the curve pool to the platform wallet` }); } catch (e) { errors++; console.log(`   ✗ leftover: ${String(e?.message || e).slice(0, 120)}`); } }
  if (l.migrationFeePending || args.includes('--migration-fee')) { try { const r = await D.forwardMigrationFee(l, { log: console.log }); if (r?.skipped) console.log(`   · migration fee: ${r.skipped}`); } catch (e) { errors++; console.log(`   ✗ migration fee: ${String(e?.message || e).slice(0, 120)}`); } }
  if (quoteLeft > 0) { try { const tx = await client.partner.partnerWithdrawSurplus({ feeClaimer: platform.publicKey, pool: new PublicKey(l.pool) }); const sig = await M.send(tx, [platform]); console.log(`   ✅ surplus → platform · ${sig}`); claimedQuote += quoteLeft * quoteUsd; } catch (e) { const m = String(e?.message || e); if (/0x1783|already|nothing|surplus/i.test(m)) console.log(`   · surplus: none claimable (${m.slice(0, 60)})`); else { errors++; console.log(`   ✗ surplus: ${m.slice(0, 120)}`); } } }
}
console.log(`\n${pools} migrated pool(s) · ${dry ? 'dry run' : `claimed ≈ $${claimedBase.toFixed(0)} in leftover coins + ≈ $${claimedQuote.toFixed(2)} surplus`}${errors ? ` · ${errors} error(s)` : ''}`);
if (!dry && claimedBase > 0) console.log('leftover coins sit in the platform wallet as inventory - sell, hold, or use them for bounty prizes; the treasury sweep leaves them alone (SOLANA_TREASURY_RESERVE) unless you say otherwise');
