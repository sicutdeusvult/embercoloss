// Prove a launch's on-chain config matches what the studio promised.   node scripts/solana-verify-launch.mjs <pool-or-mint>
import { loadProjectEnv } from './load-env.mjs';
import { leave } from './leave.mjs';
loadProjectEnv(['.env.deploy', '.env']);
import { PublicKey } from '@solana/web3.js';
import { dbcClient, listLaunches, SOLANA_ECON, shieldFeeBps } from '../solana/dbc.mjs';
import { block0ConfigKind, readSchedule } from '../solana/block0.mjs'; /* 0️⃣ */
const key = process.argv[2]; if (!key) { console.error('usage: node scripts/solana-verify-launch.mjs <pool-or-mint>'); process.exit(1); }
const l = listLaunches().find(x => x.pool === key || x.mint === key); if (!l) { console.error('not an Ember launch'); process.exit(1); }
if (l.engine === 'dlmm') { console.log(`${l.symbol} is a DLMM Pro launch: it has no curve config to verify. Its pool, its opening and its graduation: npm run dlmm -- status ${l.pool}`); process.exit(0); } /* 🟣 */
const c = dbcClient(); const pool = await c.state.getPool(new PublicKey(l.pool)); const ps = pool?.poolState || pool; const cfg = await c.state.getPoolConfig(new PublicKey(l.config)); const cs = cfg?.poolConfig || cfg;
const bf = cs.poolFees.baseFee; const cliff = Number(bf.cliffFeeNumerator.toString()) / 1e7; const periods = Number(bf.firstFactor || bf.numberOfPeriod || 0); const freq = Number((bf.secondFactor || bf.periodFrequency || 0).toString()); const red = Number((bf.thirdFactor || bf.reductionFactor || 0).toString()); const mode = Number(bf.baseFeeMode);
const now = Math.floor(Date.now() / 1000); const act = Number(ps.activationPoint?.toString?.() || 0); const elapsed = act ? now - act : 0; const period = freq ? Math.min(periods, Math.floor(elapsed / freq)) : 0;
const feeNow = mode === 1 ? cliff * Math.pow(1 - red / 10000, period) : Math.max(0, cliff - (red / 1e7) * period);
console.log(`${l.name} ($${l.symbol}) · pool ${l.pool}\n`);
const b0 = block0ConfigKind(cs); /* 0️⃣ 'slot': one period of one SLOT (the activation point is a slot, not a time, and there is no Shield). 'shield': a Sniper Shield's own schedule from 90%. Either way no floor fee for a buy inside the creation */
console.log(`Block 0         ${b0 === 'slot' ? `✅ ON   90% in the creation slot (${act.toLocaleString('en-US')}) and ${readSchedule(bf).endBps / 100}% from the next slot on · slot clock · no floor fee for a buy inside the creation` : b0 === 'shield' ? '✅ ON   90% in the creation block, carried by the Sniper Shield below (its schedule starts at 90%) · no floor fee for a buy inside the creation' : '-  off'}${l.block0 ? `   (studio: ${l.block0.on ? 'on' : 'off'})` : ''}`);
if (b0 === 'slot') console.log('Sniper Shield   -  off   (a pool has one fee schedule, and this one is the one-slot Block 0 schedule)'); else
console.log(`Sniper Shield   ${periods ? '✅ ON' : '-  off'}   cliff ${cliff}% · ${periods} periods × ${freq}s · ${mode === 1 ? 'exponential' : 'linear'} · reduction ${red}${periods ? ` · fee NOW ≈ ${feeNow.toFixed(2)}% (period ${period}/${periods})` : ''}${l.shield ? `   (studio: ${l.shield.peakBps / 100}% → ${(l.feeBps || 200) / 100}% over ${l.shield.minutes} min; site shows ${shieldFeeBps(l, now)?.feeBps / 100}%)` : ''}`);
console.log(`Volatility fee  ${cs.poolFees.dynamicFee?.initialized ? '✅ ON' : '-  off'}${l.volatilityFee !== undefined ? `   (studio: ${l.volatilityFee ? 'on' : 'off'})` : ''}`);
const pre = Number(cs.preMigrationTokenSupply?.toString?.() || 0) / 10 ** SOLANA_ECON.baseDecimals; const swapBase = Number(cs.swapBaseAmount?.toString?.() || 0) / 10 ** SOLANA_ECON.baseDecimals; const migBase = Number(cs.migrationBaseThreshold?.toString?.() || 0) / 10 ** SOLANA_ECON.baseDecimals; const vest = Number(cs.lockedVestingConfig?.amountPerPeriod?.toString?.() || 0) * Number(cs.lockedVestingConfig?.numberOfPeriod || 0) / 10 ** SOLANA_ECON.baseDecimals + Number(cs.lockedVestingConfig?.cliffUnlockAmount?.toString?.() || 0) / 10 ** SOLANA_ECON.baseDecimals; const leftover = pre - swapBase - migBase - vest;
console.log(`Airdrop reserve ${leftover > 1 ? '✅ ' : '-  '}${leftover.toLocaleString(undefined, { maximumFractionDigits: 0 })} ${l.symbol} left over after the curve (${(leftover / pre * 100).toFixed(1)}% of supply)${l.airdropPct ? `   (studio: ${l.airdropPct}%)` : ''}`);
console.log(`Migration       ${Number(ps.isMigrated || 0) ? '✅ graduated' : `curve · ${(Number(ps.quoteReserve?.toString?.() || 0) / Number(cs.migrationQuoteThreshold?.toString?.() || 1) * 100).toFixed(1)}% to threshold`}`);
console.log(`Fee claimer     ${cs.feeClaimer?.toBase58?.()}  · leftover receiver ${cs.leftoverReceiver?.toBase58?.()}`);
leave(0); /* not process.exit(): see scripts/leave.mjs (Windows, Node 23+) */
