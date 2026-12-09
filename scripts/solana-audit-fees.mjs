// Read-only audit of every DBC bucket that belongs to the platform wallet, across all Ember pools.
//   node scripts/solana-audit-fees.mjs            (works locally in read-only mode - nothing is signed or moved)
// Buckets per pool: unclaimed partner trading fee · graduation surplus (partner share) · leftover · DAMM v2 position fees.
// The keeper on Render claims the trading fee and DAMM fees every 5 min and (from 1.5.1) sweeps the surplus; this shows what's
// sitting there right now and what the ledger says has already been claimed.
import { loadProjectEnv } from './load-env.mjs';
loadProjectEnv(['.env.deploy', '.env']);
import { PublicKey } from '@solana/web3.js';
import { dbcClient, listLaunches, jupiterUsdPrices, platformPubkey, SOLANA_ECON, migrationFeeRaw } from '../solana/dbc.mjs';
import { listPayoutsAll as listPayouts } from '../solana/ledger.mjs';
const only = process.argv.includes('--pool') ? process.argv[process.argv.indexOf('--pool') + 1] : '';
const launches = listLaunches().filter(l => l.engine !== 'dlmm' /* 🟣 this audit reads the curve program's fee buckets; a DLMM Pro coin has none (npm run dlmm -- status <pool>) */ && (!only || l.pool === only || l.mint === only)); const c = dbcClient(); const platform = platformPubkey().toBase58();
console.log(`Auditing ${launches.length} pool(s) for fee claimer ${platform}\n`);
const prices = await jupiterUsdPrices([...new Set(launches.map(l => l.quoteMint))]); const ledger = listPayouts();
const rows = []; const cfgCache = new Map(); let i = 0;
for (const l of launches) {
  i++; try {
    const pool = await c.state.getPool(new PublicKey(l.pool)); const ps = pool?.poolState || pool; if (!ps) { rows.push({ l, error: 'pool not found' }); continue; }
    let cs = cfgCache.get(l.config); if (!cs) { const cfg = await c.state.getPoolConfig(new PublicKey(l.config)); cs = cfg?.poolConfig || cfg; cfgCache.set(l.config, cs); }
    const dec = l.quoteDecimals || 9; const usd = prices.get(l.quoteMint) || 0; const migrated = Number(ps.isMigrated || 0) !== 0;
    const feeQ = Number(ps.partnerQuoteFee?.toString?.() || 0) / 10 ** dec; // unclaimed partner trading fee
    const surplusRaw = migrated && Number(ps.isPartnerWithdrawSurplus || 0) === 0 ? Math.max(0, Number(ps.quoteReserve?.toString?.() || 0) - Number(cs.migrationQuoteThreshold?.toString?.() || 0)) : 0; const surplusQ = surplusRaw * 0.8 / 10 ** dec;
    const pre = Number(cs.preMigrationTokenSupply?.toString?.() || 0), swapB = Number(cs.swapBaseAmount?.toString?.() || 0), migB = Number(cs.migrationBaseThreshold?.toString?.() || 0); const leftoverBase = migrated && Number(ps.isWithdrawLeftover || 0) === 0 ? Math.max(0, pre - swapB - migB) / 10 ** SOLANA_ECON.baseDecimals : 0;
    // 💰 migration fee (ui.121): 10% of the threshold on every config since 1.28, withdrawable by the partner once the curve is complete; bit 2 of migrationFeeWithdrawStatus says it was
    const mfPct = Number(cs.migrationFeePercentage ?? cs.migrationFee?.feePercentage ?? 0); const curveComplete = migrated || Number(ps.migrationProgress || 0) > 0 || BigInt(String(ps.quoteReserve ?? '0')) >= BigInt(String(cs.migrationQuoteThreshold ?? '0'));
    const mfRaw = curveComplete ? migrationFeeRaw(String(cs.migrationQuoteThreshold ?? '0'), mfPct) : 0n; const mfDone = (Number(ps.migrationFeeWithdrawStatus || 0) & 0b100) !== 0; const migFeeQ = mfDone ? 0 : Number(mfRaw) / 10 ** dec;
    let damm = 0; if (migrated) { try { const { dammPendingFees } = await import('../solana/damm.mjs'); damm = (await dammPendingFees(l)).quote; } catch {} }
    const claimedQ = ledger.filter(r => r.kind === 'claim' && r.pool === l.pool).reduce((a, r) => a + Number(r.claimed || 0), 0);
    rows.push({ l, migrated, feeQ, surplusQ, leftoverBase, damm, claimedQ, usd, feeUsd: feeQ * usd, surplusUsd: surplusQ * usd, dammUsd: damm * usd, claimedUsd: claimedQ * usd, surplusDone: Number(ps.isPartnerWithdrawSurplus || 0) === 1, migFeeQ, migFeeUsd: migFeeQ * usd, migFeeDone: mfDone, mfPct, curveComplete });
    process.stdout.write(`\r  ${i}/${launches.length} ${l.symbol.padEnd(10)}`);
  } catch (e) { rows.push({ l, error: String(e?.message || e).slice(0, 60) }); }
}
console.log('\n');
const f = (n, d = 4) => (n >= 1000 ? n.toLocaleString(undefined, { maximumFractionDigits: 0 }) : n.toFixed(d));
const ok = rows.filter(r => !r.error).sort((a, b) => (b.feeUsd + b.surplusUsd + b.dammUsd + b.migFeeUsd) - (a.feeUsd + a.surplusUsd + a.dammUsd + a.migFeeUsd));
console.log('Coin        Pair     State     Unclaimed curve fee* Migration fee (10%)     Surplus (partner 80%)   DAMM v2 unclaimed     Claimed so far (ledger)   (*claimable even after graduation)');
for (const r of ok) { if (r.feeUsd + r.surplusUsd + r.dammUsd + r.migFeeUsd < 0.01 && r.claimedUsd < 0.01) continue; console.log(`${r.l.symbol.padEnd(11)} ${r.l.quoteTicker.padEnd(8)} ${(r.migrated ? 'DAMM v2' : 'curve').padEnd(9)} ${(f(r.feeQ) + ' ($' + r.feeUsd.toFixed(2) + ')').padEnd(20)} ${(r.curveComplete ? (r.migFeeDone ? 'withdrawn' : r.mfPct ? f(r.migFeeQ) + ' ($' + r.migFeeUsd.toFixed(2) + ')' : 'none (0% config)') : '-').padEnd(23)} ${(r.migrated ? (r.surplusDone ? 'withdrawn' : f(r.surplusQ) + ' ($' + r.surplusUsd.toFixed(2) + ')') : '-').padEnd(23)} ${(r.migrated ? f(r.damm) + ' ($' + r.dammUsd.toFixed(2) + ')' : '-').padEnd(21)} ${f(r.claimedQ)} ($${r.claimedUsd.toFixed(2)})`); }
const sum = k => ok.reduce((a, r) => a + r[k], 0);
console.log(`\nTOTALS  unclaimed trading fees $${sum('feeUsd').toFixed(2)} · MIGRATION FEES still in the curves $${sum('migFeeUsd').toFixed(2)} (${ok.filter(r => r.migFeeQ > 0).length} coins; npm run solana:migration-fees -- --go) · graduation surplus (unwithdrawn, partner 80%) $${sum('surplusUsd').toFixed(2)} · DAMM v2 unclaimed $${sum('dammUsd').toFixed(2)} · claimed so far $${sum('claimedUsd').toFixed(2)}`);
console.log(`${ok.filter(r => r.migrated).length} graduated · ${ok.filter(r => r.migrated && !r.surplusDone && r.surplusQ > 0).length} with surplus still in the curve · ${ok.filter(r => r.leftoverBase > 0).length} with leftover`);
for (const r of rows.filter(r => r.error)) console.log(`  ✗ ${r.l.symbol}: ${r.error}`);
console.log('\nThe keeper claims trading fees + DAMM fees every tick, withdraws each graduated coin\'s surplus once and routes it 80/20 like a fee, and (from ui.121) withdraws the migration fee of every graduated coin, a few per tick. Nothing is moved by this audit.');
process.exit(0);
