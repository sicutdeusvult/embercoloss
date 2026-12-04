// ⚙️ ui.327 · white-label knobs. A second brand runs this same server with its own env, data dir and frontend; three env vars shape what it
// offers. Pure parsers, nothing from the chain and no import beyond node, so dbc.mjs, modes.mjs, policy.mjs, agent-launch.mjs, damm.mjs and
// server.mjs all read one answer. Unset, every helper answers exactly what Ember has always done.
//   SOLANA_FEE_BPS=200,300,400        the trading-fee options a launch may pick (bps, in this order); the first is the default unless
//   SOLANA_FEE_BPS_DEFAULT=300        names another entry of the list. Unset: 1% · 2% (default) · 2.5% · 3%.
//   SOLANA_MODES_ALLOWED=holders,burn the module ids offered here; any other module is refused at launch and left out of the economics.
//   SOLANA_LP_LOCK_DAYS=30            graduated liquidity is locked for N days (1..729) instead of forever: the DBC config vests the partner's
//                                     share of the migrated LP with an N-day cliff (the program enforces it; DBC 0.2.2 refuses a config that
//                                     leaves the LP unlocked), the platform claims the pool's fees meanwhile, and once the cliff has passed the
//                                     keeper hands the position NFT to the coin's creator (damm.mjs releaseLockedLiquidity).

// ---------------------------------------------------------------- SOLANA_FEE_BPS
export const EMBER_FEE_BPS = [100, 200, 250, 300]; export const EMBER_FEE_DEFAULT_BPS = 200;
/** Meteora's bounds on a curve's base fee (SDK MIN_FEE_BPS / MAX_FEE_BPS): 0.25% to 99%. */
export const FEE_BPS_MIN = 25, FEE_BPS_MAX = 9900;
/** The fee options SOLANA_FEE_BPS names, in bps, in the order given, deduplicated, anything that is not a whole number inside Meteora's bounds dropped;
 *  null when the variable is unset (or names nothing usable), which means Ember's four. Pure. */
export function feeBpsOptions(env = process.env.SOLANA_FEE_BPS) {
  const list = [...new Set(String(env ?? '').split(',').map(s => Number(s.trim())).filter(n => Number.isInteger(n) && n >= FEE_BPS_MIN && n <= FEE_BPS_MAX))];
  return list.length ? list : null;
}
/** The options on offer: the variable's list, else Ember's four. Pure. */
export const feeBpsList = (env = process.env.SOLANA_FEE_BPS) => feeBpsOptions(env) || [...EMBER_FEE_BPS];
/** The default option: SOLANA_FEE_BPS_DEFAULT when it names an entry of the list, else the list's first entry (2% on Ember's own list). Pure. */
export function feeBpsDefault(list = feeBpsList(), env = process.env.SOLANA_FEE_BPS_DEFAULT, fallback = list === null || list.join() === EMBER_FEE_BPS.join() ? EMBER_FEE_DEFAULT_BPS : list[0]) {
  const want = Number(String(env ?? '').trim()); return list.includes(want) ? want : (list.includes(fallback) ? fallback : list[0]);
}
/** SOLANA_ECON.feeModes: `[{ bps, label: '2% tax', default }]`; unset, exactly Ember's `1% · 2% (default) · 2.5% · 3%`. Pure. */
export function feeModesFor(env = process.env.SOLANA_FEE_BPS, defEnv = process.env.SOLANA_FEE_BPS_DEFAULT) {
  const own = feeBpsOptions(env); const list = own || [...EMBER_FEE_BPS]; const def = feeBpsDefault(list, defEnv, own ? own[0] : EMBER_FEE_DEFAULT_BPS);
  return list.map(bps => ({ bps, label: `${bps / 100}% tax`, default: bps === def }));
}
/** "100, 200, 250 or 300": the list as the refusal names it. Pure. */
export const feeListText = list => (list.length > 1 ? `${list.slice(0, -1).join(', ')} or ${list[list.length - 1]}` : String(list[0] ?? ''));

// ---------------------------------------------------------------- SOLANA_MODES_ALLOWED
/** The module ids this deployment offers, lowercased and deduplicated, or null when the variable is unset (every module Ember has). Pure. */
export function allowedModes(env = process.env.SOLANA_MODES_ALLOWED) {
  const ids = [...new Set(String(env ?? '').split(',').map(s => s.trim().toLowerCase()).filter(Boolean))];
  return ids.length ? ids : null;
}
/** 🅧 ui.329: the opt-in modules (MODES entries flagged `whitelabel: true`). They exist only where SOLANA_MODES_ALLOWED names them: a deployment with the
 *  variable unset (Ember) never offers, lists or routes them. */
export const WHITELABEL_MODES = ['dividend', 'reserve'];
/** May a launch pick this module here? Unset: every module except the opt-in ones; set: the named ids only. Pure. */
export const modeAllowed = (mode, allowed = allowedModes()) => (allowed ? allowed.includes(String(mode || '')) : !WHITELABEL_MODES.includes(String(mode || '')));
/** `{ id: entry }` narrowed to what is offered: unset, every entry but the `whitelabel: true` ones; set, the named ids. Pure. */
export function filterModes(map, allowed = allowedModes()) { if (!map) return map; return Object.fromEntries(Object.entries(map).filter(([id, v]) => (allowed ? allowed.includes(id) : !v?.whitelabel && !WHITELABEL_MODES.includes(id)))); }

// ---------------------------------------------------------------- 🅧 ui.329 · the Dividend Engine's split
/** The `dividend` module's numbers, in bps of what the platform claims (the 80% after Meteora): the platform keeps `platformBps`, the deployer wallet gets
 *  `deployerBps`, the rest buys the coin back and burns it; `shareBps` is the module side (10000 - platformBps), what policy.shareBpsFor answers. The trade fee
 *  is fixed at `feeBps`. SOLANA_DIVIDEND_FEE_BPS (300), SOLANA_DIVIDEND_PLATFORM_BPS (3300), SOLANA_DIVIDEND_DEPLOYER_BPS (1700). Pure; throws on a split over 100%. */
export function dividendSplit(env = process.env) {
  const n = (k, d) => { const s = String(env[k] ?? '').trim(); if (!s) return d; const v = Number(s); return Number.isInteger(v) && v >= 0 ? v : d; };
  const feeBps = n('SOLANA_DIVIDEND_FEE_BPS', 300), platformBps = n('SOLANA_DIVIDEND_PLATFORM_BPS', 3300), deployerBps = n('SOLANA_DIVIDEND_DEPLOYER_BPS', 1700);
  if (platformBps + deployerBps > 10_000) throw new Error(`SOLANA_DIVIDEND_PLATFORM_BPS + SOLANA_DIVIDEND_DEPLOYER_BPS must not exceed 10000 (got ${platformBps} + ${deployerBps})`);
  if (!(feeBps >= FEE_BPS_MIN && feeBps <= FEE_BPS_MAX)) throw new Error(`SOLANA_DIVIDEND_FEE_BPS must be ${FEE_BPS_MIN} to ${FEE_BPS_MAX} bps (got ${feeBps})`);
  return { feeBps, platformBps, deployerBps, burnBps: 10_000 - platformBps - deployerBps, shareBps: 10_000 - platformBps };
}
/** The split of ONE routed module side (what routeShare receives): the deployer's part and the buyback part, as integers. Pure. */
export function dividendSides(pendingRaw, split = dividendSplit()) { const pending = BigInt(pendingRaw); const side = BigInt(split.deployerBps + split.burnBps); const deployerRaw = side > 0n ? pending * BigInt(split.deployerBps) / side : 0n; return { deployerRaw, burnRaw: pending - deployerRaw }; }

// ---------------------------------------------------------------- SOLANA_LP_LOCK_DAYS
/** DBC 0.2.2 (SDK 2.0): at least 10% of the migrated liquidity must still be locked a day after migration, and a vesting schedule runs two years at
 *  most (MAX_LOCK_DURATION_IN_SECONDS = 730 days; the one-second unlock period after the cliff takes the last day). */
export const LP_LOCK_MIN_DAYS = 1, LP_LOCK_MAX_DAYS = 729;
/** `{ days, error }`: 0 and '' when unset; the error names the rule when the value is not a whole number of days inside the bounds. Pure. */
export function parseLpLockDays(env = process.env.SOLANA_LP_LOCK_DAYS) {
  const s = String(env ?? '').trim(); if (!s) return { days: 0, error: '' };
  const n = Number(s); if (!Number.isInteger(n) || n < LP_LOCK_MIN_DAYS || n > LP_LOCK_MAX_DAYS) return { days: 0, error: `SOLANA_LP_LOCK_DAYS must be a whole number of days from ${LP_LOCK_MIN_DAYS} to ${LP_LOCK_MAX_DAYS} (got "${s}"): Meteora vests a position for two years at most` };
  return { days: n, error: '' };
}
/** The lock in days (0 = Ember's permanent lock). Throws when the variable is set to something the program would refuse, so a launch fails loudly instead of locking forever. */
export function lpLockDays(env = process.env.SOLANA_LP_LOCK_DAYS) { const r = parseLpLockDays(env); if (r.error) throw new Error(r.error); return r.days; }
/** The same, never throwing (0 when invalid): for the economics object and the market rows. */
export const lpLockDaysSafe = (env = process.env.SOLANA_LP_LOCK_DAYS) => parseLpLockDays(env).days;
/** The DBC config's `liquidityDistribution` block. Without a lock: exactly Ember's (the platform's share permanently locked, the creator's too when
 *  SOLANA_LOCKED_CREATOR_PCT is set). With one: the platform's share VESTS instead, one period of one second after a cliff of `lockDays` days, so
 *  the whole of it unlocks at migration + N days + 1 s and nothing before; the creator's permanent share, if any, stays permanent. Pure. */
export function liquidityDistributionFor({ lockDays = 0, platformPct = 100, creatorPct = 0 } = {}) {
  const p = Number(platformPct), c = Number(creatorPct);
  if (!(lockDays > 0)) return { partnerLiquidityPercentage: 0, partnerPermanentLockedLiquidityPercentage: p, creatorLiquidityPercentage: 0, creatorPermanentLockedLiquidityPercentage: c };
  return { partnerLiquidityPercentage: 0, partnerPermanentLockedLiquidityPercentage: 0, creatorLiquidityPercentage: 0, creatorPermanentLockedLiquidityPercentage: c,
    partnerLiquidityVestingInfoParams: { vestingPercentage: p, bpsPerPeriod: 10_000, numberOfPeriods: 1, cliffDurationFromMigrationTime: lockDays * 86_400, totalDuration: 1 } };
}
/** When a launch's lock releases: the stamped moment, else graduation + N days (0 while the coin is on its curve). Pure. */
export function lpLockReleasesAt(l) { const lk = l?.lpLock; if (!(Number(lk?.days) > 0)) return 0; if (Number(lk.releasesAt) > 0) return Number(lk.releasesAt); const g = Number(l.graduatedAt || 0); return g > 0 ? g + Number(lk.days) * 86_400 : 0; }
/** Is this launch's lock due for the handover: a lock, graduated, the release moment passed, not released yet. Pure. */
export function lpLockDue(l, now = Math.floor(Date.now() / 1000)) { const at = lpLockReleasesAt(l); return at > 0 && !l?.lpLock?.released && Boolean(l?.dammPool || l?.graduatedAt) && at <= now; }
/** The lock as the market row shows it: `{ days, releasesAt, released, signature, releasedAt, to }`. Pure. */
export function lpLockView(l) { const lk = l?.lpLock; if (!(Number(lk?.days) > 0)) return null; return { days: Number(lk.days), releasesAt: lpLockReleasesAt(l), released: Boolean(lk.released), signature: String(lk.signature || ''), releasedAt: Number(lk.releasedAt || 0), to: String(lk.to || l.creatorWallet || '') }; }

/** One line for the boot log when any knob is set; '' when none is (Ember's log stays as it was). Pure. */
export function whitelabelSummary(env = process.env) {
  const parts = [];
  if (String(env.SOLANA_FEE_BPS || '').trim()) { const modes = feeModesFor(env.SOLANA_FEE_BPS, env.SOLANA_FEE_BPS_DEFAULT); parts.push(`fees ${modes.map(m => `${m.bps / 100}%`).join(' / ')} (default ${(modes.find(m => m.default) || modes[0]).bps / 100}%)`); }
  const modes = allowedModes(env.SOLANA_MODES_ALLOWED); if (modes) parts.push(`modules ${modes.join(', ')}`);
  if (String(env.SOLANA_LP_LOCK_DAYS || '').trim()) { const r = parseLpLockDays(env.SOLANA_LP_LOCK_DAYS); parts.push(r.error ? `LP lock INVALID (${r.error})` : `LP lock ${r.days} day${r.days === 1 ? '' : 's'} (vesting cliff, then the position goes to the creator)`); }
  return parts.length ? `[white-label] ${parts.join(' · ')}` : '';
}
