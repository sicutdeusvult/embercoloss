// 💰 Who earns what on Ember, from the numbers in THIS environment (ui.138). Pure arithmetic over solana/policy.mjs: no chain, no keys. Run it on
// Render to see the live policy, or locally with a .env to try one.
//   npm run fees:model                                   $1M of volume at the default 2% tax, graduation at $35k
//   npm run fees:model -- --volume 250000 --tax 1        other volume / tax (1, 2, 3)
//   npm run fees:model -- --grad 40000                   another graduation cap
// Columns: what Meteora keeps on chain, what the creator's wallet gets, what the coin's module gets (holders, burn, lotto, pool…), what the platform
// keeps. On the curve the partner claim is 100 − Meteora and Ember splits it; after graduation the platform's locked LP position claims the pool's
// fees (Meteora's protocol share taken first) and Ember splits those; a creator locked-LP share (SOLANA_LOCKED_CREATOR_PCT) is claimed by the
// creator on Meteora directly, on every coin whatever its module, and is shown as such.
import { loadProjectEnv } from './load-env.mjs';
loadProjectEnv(['.env.deploy', '.env']);
import { parseArgs } from './args.mjs';
const { opt } = parseArgs(process.argv, ['volume', 'tax', 'grad']);
const volume = Number(opt('volume') || 1_000_000); const taxPct = Number(opt('tax') || 2); const grad = Number(opt('grad') || process.env.SOLANA_GRADUATE_USD || 35_000);
const P = await import('../solana/policy.mjs'); const D = await import('../solana/dbc.mjs');
const usd = n => `$${Number(n || 0).toLocaleString('en-US', { maximumFractionDigits: 0 })}`; const pct = n => `${(Number(n) * 100).toFixed(1)}%`;
const fees = volume * taxPct / 100; const meteora = P.METEORA_TAX_PCT / 100; const claimable = fees * (1 - meteora);
const lk = D.SOLANA_ECON.lockedLiquidity; const creatorLp = Math.max(0, Math.min(100, Number(lk.creatorPct || 0))) / 100;
const modes = [['keep', 'Keep it / Split / X Money (money to a person)'], ['holders', 'Holder rewards (100% to holders)'], ['burn', 'Buyback & burn, Dip, Lotto, Deep Pool, LP, Vault, Diamond, Sister, Perp, Predict, Booster'], ['basket', 'Stock Basket'], ['fomo', 'fomode']];
console.log(`${usd(volume)} of volume at ${taxPct}% tax = ${usd(fees)} in trading fees · Meteora keeps ${P.METEORA_TAX_PCT}% on chain (${usd(fees * meteora)}) · Ember claims ${usd(claimable)}`);
console.log(`policy: creator share ${P.CREATOR_SHARE_BPS / 100}% of the claim (SOLANA_CREATOR_TAX_PCT=${P.CREATOR_TAX_PCT} / PLATFORM=${P.PLATFORM_TAX_PCT}) · module share ${P.HOLDER_MODULE_SHARE_BPS / 100}% (SOLANA_HOLDER_MODULE_SHARE_BPS)${P.MODULE_SHARE_GRADUATED_BPS !== null ? ` · after graduation ${P.MODULE_SHARE_GRADUATED_BPS / 100}% (SOLANA_MODULE_SHARE_GRADUATED_BPS)` : ' · the same after graduation (SOLANA_MODULE_SHARE_GRADUATED_BPS unset)'} · basket ${P.BASKET_HOLDERS_BPS / 100}% · fomode ${P.FOMO_SHARE_BPS / 100}% · locked LP platform ${lk.platformPct}% / creator ${lk.creatorPct}%\n`);
const row = (label, creatorWallet, module, platform, extra = '') => console.log(`  ${label.padEnd(30)} creator wallet ${usd(creatorWallet).padStart(9)} (${pct(creatorWallet / fees).padStart(5)})   module ${usd(module).padStart(9)} (${pct(module / fees).padStart(5)})   platform ${usd(platform).padStart(9)} (${pct(platform / fees).padStart(5)})${extra}`);
for (const [phase, graduated] of [['ON THE CURVE (DBC)', false], ['AFTER GRADUATION (DAMM v2)', true]]) {
  console.log(`${phase}: of every ${usd(fees)} in fees`);
  const platformClaim = graduated ? claimable * (1 - creatorLp) : claimable; const creatorLpUsd = graduated ? claimable * creatorLp : 0;
  for (const [mode, label] of modes) {
    const share = P.shareBpsFor({ mode, holdersBps: 10_000, ...(graduated ? { graduated: true } : {}) }) / 10_000; const routed = platformClaim * share; const platform = platformClaim - routed;
    const toCreator = P.CREATOR_MODES.includes(mode) ? routed : 0; const toModule = P.CREATOR_MODES.includes(mode) ? 0 : routed;
    row(label.length > 30 ? label.slice(0, 27) + '…' : label, toCreator + creatorLpUsd, toModule, platform, creatorLpUsd > 0 ? `   (of which ${usd(creatorLpUsd)} is the creator's own locked LP, on every module)` : '');
  }
  console.log('');
}
const migFee = grad * (D.MIGRATION_FEE_PCT / 100);
console.log(`AT GRADUATION: a coin graduating at ${usd(grad)} raises ${usd(grad)} of the pair token; ${D.MIGRATION_FEE_PCT}% (SOLANA_MIGRATION_FEE_PCT) = ${usd(migFee)} is the partner's migration fee → the platform wallet (SOLANA_MIGRATION_FEE_VAULT when set); the rest is locked as DAMM v2 liquidity, ${lk.platformPct}% under the platform's position, ${lk.creatorPct}% under the creator's.`);
if (creatorLp > 0) console.log(`\nnote: SOLANA_LOCKED_CREATOR_PCT=${lk.creatorPct} gives the creator ${pct(creatorLp)} of every graduated pool's LP fees directly on Meteora, whatever the coin's module. Set it to 0 (platform 100) for "the creator gets nothing after graduation unless Keep it / Split": it applies to launches after the change (the split is on chain in each coin's config; ui.138 keys configs by it).`);
if (Number(process.env.SOLANA_STALE_FLOOR_USD || 5) > 100) console.log(`\nnote: SOLANA_STALE_FLOOR_USD=${process.env.SOLANA_STALE_FLOOR_USD}: on the curve, a coin with no trade for ${process.env.SOLANA_STALE_HOURS || 12} h has its WHOLE pending pot (anything under that floor) swept to the platform treasury instead of paid. If that is not meant, set it back to 5.`);
