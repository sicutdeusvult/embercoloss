// "Where did this coin's money go?" - the full fee trace for ONE coin. Read-only. Run on the server (needs the RPC for the on-chain part):
//   npm run coin:fees -- <mint|pool>            (a ticker works too, but if it is not unique you will be asked for the mint)
// It shows the split every trade's tax goes through, how much Ember has CLAIMED all-time, how much is still UNCLAIMED on-chain,
// where the claimed money went (rewards side -> paid out + the pot now; platform side -> the treasury wallet), and a reconcile
// line so you can see nothing is missing. If RECOVERY MODE is on it says so loudly, because that is the one thing that diverts
// the rewards side away from the pot.
import { loadProjectEnv } from './load-env.mjs';
loadProjectEnv(['.env.deploy', '.env']);
import { pickLaunch } from './pick-launch.mjs';
const id = process.argv[2];
if (!id) { console.log('usage: npm run coin:fees -- <mint|pool|ticker>'); process.exit(1); }
const D = await import('../solana/dbc.mjs'); const M = await import('../solana/modes.mjs'); const L = await import('../solana/ledger.mjs'); const P = await import('../solana/policy.mjs');
const l = pickLaunch(id, D.listLaunchesAll());

const dec = l.quoteDecimals || 9;
const usd2 = v => `$${Number(v || 0).toFixed(2)}`;
const graduated = Boolean(l.dammPool || l.graduatedAt);
const shareBps = P.shareBpsFor(l); const creatorPctOfClaim = shareBps / 100; const platformPctOfClaim = 100 - creatorPctOfClaim; // a Stock Basket coin routes 90% to its holders' pot, 10% to the platform

// The on-chain read (claimed all-time, unclaimed sitting in the pool, pot now). Needs the RPC, so it degrades in a sandbox.
let f = null, feeErr = '';
try { f = await D.dbcPoolFees(l); } catch (e) { feeErr = String(e?.message || e).slice(0, 120); }
// The recorded truth (survives even without the RPC): claimed + the by-module breakdown of what was paid out.
let T = {}; try { T = L.allTimeTotals().byPool?.[l.pool] || {}; } catch {}
const quoteUsd = Number(f?.quoteUsd || 0) || await D.jupiterUsdPrice(l.quoteMint).catch(() => 0);

const claimedUsd = Number(f?.claimedUsd ?? T.claimedUsd ?? 0);
const claimedQuote = Number(f?.claimedByPlatform ?? T.claimedQuote ?? 0);
const unclaimedUsd = Number(f?.platformAccruedUsd ?? NaN);
const creatorSideUsd = claimedUsd * shareBps / 10_000;
const platformSideUsd = claimedUsd - creatorSideUsd;

const st = M.modeStats(l.pool, l.mode, l);
const potQuote = Number(st.pendingRaw || 0) / 10 ** dec; const potUsd = potQuote * quoteUsd;
const paidUsd = Number(T.paidUsd || 0); // everything paid out of the rewards side (holders, burn, lotto, bounty, creator payout, airdrop, lp, dust sweep)
const byKind = T.byKindUsd || {};

// accrued but not yet paid (small shares waiting on a token account, or a parked creator side)
let accruedUsd = 0; try { const s = M.readModeState()[l.pool] || {}; const owed = s.owed || s.owedPay || {}; for (const v of Object.values(owed)) accruedUsd += Number(v || 0) / 10 ** (s.owedPay ? 6 : dec) * quoteUsd; } catch {}

// recovery mode: the one thing that pulls the rewards side away from the pot
const recEnvOn = /^(1|true|yes)$/i.test(String(process.env.SOLANA_RECOVERY_MODE || ''));
const recShare = String(process.env.SOLANA_RECOVERY_SHARE || 'all').toLowerCase();
const recDivertsCreator = recEnvOn && recShare !== 'platform';
let recPotUsd = 0; try { const rp = M.readModeState()[`${l.pool}#recovery`]; recPotUsd = rp ? Number(rp.pendingRaw || 0) / 10 ** dec * quoteUsd : 0; } catch {}

console.log(`${l.symbol}${l.name && l.name !== l.symbol ? ` (${l.name})` : ''}  ${l.mint}`);
console.log(`pair ${l.quoteTicker} · module ${l.mode}${l.holdersBps ? ` ${l.holdersBps / 100}%` : ''} · ${graduated ? `graduated (DAMM v2${l.dammPool ? ` ${l.dammPool.slice(0, 6)}…` : ''})` : 'on the bonding curve'} · trading tax ${(Number(f?.taxBps || l.feeBps || 200) / 100).toFixed(2)}%`);
if (feeErr) console.log(`⚠️ could not reach the chain for the live numbers (${feeErr}). Showing the recorded ledger only - run this on Render for the on-chain part.`);
// Health: is the keeper actually reaching this coin, and is anything failing? A claim that throws is caught by the keeper so the tick
// looks fine; the pool's lastError (and a stale last-claim) is the only place it shows. Print both so a silent failure cannot hide.
{ const nowH = Math.floor(Date.now() / 1000); const lastClaim = (L.payoutsForPool ? L.payoutsForPool(l.pool, { limit: 200 }) : L.listPayoutsAll().filter(r => r.pool === l.pool)).find(r => r.kind === 'claim');
  const claimAge = lastClaim ? nowH - Number(lastClaim.at || 0) : null; const claimAgeStr = claimAge === null ? 'never' : claimAge < 3600 ? `${Math.round(claimAge / 60)}m ago` : `${(claimAge / 3600).toFixed(1)}h ago`;
  const unclaimedNow = Number(f?.platformAccruedUsd ?? 0);
  console.log(`last claim: ${claimAgeStr}${st.lastError ? `\n⚠️ last error (${st.lastErrorAt ? `${Math.round((nowH - st.lastErrorAt) / 60)}m ago` : 'recent'}): ${st.lastError}` : ''}`);
  if (claimAge !== null && claimAge > 6 * 3600 && unclaimedNow >= 1 && !st.lastError) console.log(`⚠️ nothing claimed for ${claimAgeStr} while $${unclaimedNow.toFixed(2)} sits unclaimed on-chain: the keeper is not reaching this coin, or its claim is failing silently. Run: npm run coin:kick -- ${l.mint}`); }

console.log(`\n── the split (every trade's tax) ──`);
console.log(`  Meteora ${P.METEORA_TAX_PCT}%  → taken on-chain automatically, Ember never touches it`);
console.log(`  Ember claims ${100 - P.METEORA_TAX_PCT}%, and of what it claims:`);
console.log(`    rewards side  ${creatorPctOfClaim}%  → this coin's ${l.mode} module (the pot, then holders/burns/etc)`);
console.log(`    platform      ${platformPctOfClaim}%  → the platform treasury wallet`);

console.log(`\n── money, all-time ──`);
console.log(`  claimed by Ember:      ${usd2(claimedUsd)}${claimedQuote ? `  (${claimedQuote.toFixed(4)} ${l.quoteTicker})` : ''}`);
if (Number.isFinite(unclaimedUsd)) console.log(`  unclaimed on-chain:    ${usd2(unclaimedUsd)}  ← fees sitting in the pool, not pulled yet (the keeper claims these)`);
console.log(`  ${'-'.repeat(52)}`);
console.log(`  rewards side (${creatorPctOfClaim}% of claimed):   ${usd2(creatorSideUsd)}`);
console.log(`     paid out so far:                 ${usd2(paidUsd)}`);
const kinds = Object.entries(byKind).filter(([, v]) => Number(v) > 0.005).sort((a, b) => b[1] - a[1]);
if (kinds.length) console.log(`        ${kinds.map(([k, v]) => `${k} ${usd2(v)}`).join(' · ')}`);
console.log(`     in the pot right now:            ${usd2(potUsd)}  (${potQuote.toFixed(4)} ${l.quoteTicker})`);
if (accruedUsd > 0.005) console.log(`     accrued, waiting to be paid:     ${usd2(accruedUsd)}`);
console.log(`  platform side (${platformPctOfClaim}% of claimed):  ${usd2(platformSideUsd)}  → booked to the treasury, swept to the platform wallet (see: npm run treasury:where)`);

// reconcile the rewards side: claimed rewards side ≈ paid + pot + accrued
const accounted = paidUsd + potUsd + accruedUsd + (recDivertsCreator ? recPotUsd : 0);
const gap = creatorSideUsd - accounted; const tol = Math.max(1, creatorSideUsd * 0.1);
console.log(`\n── reconcile (rewards side) ──`);
console.log(`  ${usd2(creatorSideUsd)} rewards side  ≈  ${usd2(paidUsd)} paid + ${usd2(potUsd)} in the pot${accruedUsd > 0.005 ? ` + ${usd2(accruedUsd)} accrued` : ''}${recDivertsCreator && recPotUsd > 0.005 ? ` + ${usd2(recPotUsd)} in recovery` : ''}`);
if (Math.abs(gap) <= tol) console.log(`  ✅ it balances - none of this coin's rewards side is unaccounted for.`);
else if (gap > 0) console.log(`  ⚠️ ${usd2(gap)} of the rewards side is not yet paid or in the pot. Usual causes: it was claimed but a round has not run, timing across a split change, or (if the line below fires) recovery diverted it.`);
else console.log(`  note: paid + pot exceeds the ${creatorPctOfClaim}% rewards share by ${usd2(-gap)} - normal if the split was higher earlier, or a round paid a parked pot.`);

if (recDivertsCreator) {
  console.log(`\n🛟 RECOVERY MODE IS ON (SOLANA_RECOVERY_MODE=1, share="${recShare}").`);
  console.log(`   The rewards side is being diverted into the $EMBER pool, so THIS is why the pots are not filling.`);
  console.log(`   ${recPotUsd > 0.005 ? `${usd2(recPotUsd)} of this coin is waiting in its recovery pot. ` : ''}Set SOLANA_RECOVERY_SHARE=platform to divert only the platform's share, or turn recovery off to send the rewards side back to the pots.`);
} else if (recEnvOn) {
  console.log(`\nℹ️ Recovery mode is on but only for the PLATFORM share (share="${recShare}"), so the rewards side still funds this coin's pot. Good.`);
}

// why the pot looks small - the arithmetic, from this coin's actual tax
const taxBps = Number(f?.taxBps || l.feeBps || 200);
const rewardFracOfVol = (1 - P.METEORA_TAX_PCT / 100) * (shareBps / 10_000) * (taxBps / 10_000);
if (rewardFracOfVol > 0) console.log(`\nwhy a pot fills slowly: only the rewards side funds it - ${(rewardFracOfVol * 100).toFixed(3)}% of traded volume at this tax. A $${st.minRoundUsd || 100} round therefore needs about $${Math.round((st.minRoundUsd || 100) / rewardFracOfVol).toLocaleString()} of volume. If the reconcile line balances, no money is missing - the pot is just this share of volume.`);

// extra official pools (the hand-made, locked $EMBER/SOL and /USDC pools): their unclaimed fees, in each pool's own quote token
if (Array.isArray(l.extraDammPools) && l.extraDammPools.length) {
  console.log(`\n── extra official pools (${l.extraDammPools.length}) ──`);
  try { const { extraPoolsPending } = await import('../solana/damm.mjs'); const regQ = D.loadQuoteRegistry().quotes;
    for (const r of await extraPoolsPending(l)) { const q = regQ.find(x => x.mint === r.quoteMint); const dec = q?.decimals ?? 9; const ui = Number(r.quoteRaw) / 10 ** dec; const px = await D.jupiterUsdPrice(r.quoteMint).catch(() => 0); console.log(`  ${r.pool.slice(0, 8)}… · ${q?.ticker || r.quoteMint.slice(0, 6)} · ${r.positions} position(s) · unclaimed ${ui.toFixed(6)} ${q?.ticker || ''} ≈ $${(ui * px).toFixed(2)}  (claimed by the keeper each tick → platform treasury)`); }
  } catch (e) { console.log(`  could not read the extra pools: ${String(e?.message || e).slice(0, 100)}`); }
}
// recent ledger rows for this coin
const rows = L.payoutsForPool ? L.payoutsForPool(l.pool, { limit: 12 }) : (L.listPayoutsAll().filter(r => r.pool === l.pool).slice(0, 12));
const now = Math.floor(Date.now() / 1000); const ago = t => (t ? `${Math.round((now - t) / 60)}m ago` : '');
console.log(`\n── recent rows for ${l.symbol} ──`);
if (!rows.length) console.log('  none recorded yet');
for (const r of rows.slice(0, 12)) console.log(`  ${ago(r.at).padEnd(9)} ${String(r.kind).padEnd(8)} ${r.kind === 'claim' ? `claimed ${Number(r.claimed || 0).toFixed(4)} ${l.quoteTicker}` : `${Number(r.amount || 0).toFixed(4)} ${l.quoteTicker}${r.recipients ? ` · ${r.recipients} paid` : ''}${r.burned ? ` · burned ${Number(r.burned).toLocaleString()}` : ''}`}${r.note ? ` · ${String(r.note).slice(0, 60)}` : ''}`);
