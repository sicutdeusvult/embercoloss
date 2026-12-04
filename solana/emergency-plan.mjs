/**
 * Read-only preview of what Runner.dbcPool() would attempt for one pool, computed from the batched
 * discovery snapshot instead of three RPC round-trips per pool.
 *
 * This NEVER decides a claim. It only answers "is this pool certainly idle right now?" and "which pools first?".
 * Every pool that is not certainly idle still goes through dbcPool(), which re-reads pool and config state,
 * re-checks authority and simulates before signing. Any doubt (missing snapshot, decode error, unknown layout)
 * means "visit". The conditions below mirror dbcPool() one for one; tests pin dbcPool()'s source text so the two
 * cannot drift apart silently.
 */
import { migrationFeePolicy, partnerCreationFeeUnclaimed } from './emergency-model.mjs';

const key = v => v?.toBase58?.() || String(v || '');
const raw = v => { if (v === undefined || v === null || !/^\d+$/.test(String(v))) throw new Error('Missing or invalid on-chain integer field'); return BigInt(String(v)); };
const nonzero = v => v !== undefined && v !== null && raw(v) > 0n;

/** Claims that happen once per pool (journal ids are deterministic); typically the large ones. */
export const ONE_TIME_ACTIONS = Object.freeze(['dbc-partner-surplus', 'dbc-creator-surplus', 'dbc-partner-migration', 'dbc-creator-migration', 'dbc-leftover', 'dbc-pool-creation']);

export function dbcRoles(st, config, source) {
  return { partner: key(config.feeClaimer) === source, creator: key(st.creator) === source, leftover: key(config.leftoverReceiver) === source };
}

/** The claim actions dbcPool() would attempt for this state, in the same order. Throws where dbcPool() would. */
export function planDbcClaims(st, config, source) {
  const { partner, creator, leftover } = dbcRoles(st, config, source);
  const actions = [];
  if (partner && (raw(st.partnerBaseFee) > 0n || raw(st.partnerQuoteFee) > 0n)) actions.push('dbc-partner-trading');
  if (creator && (raw(st.creatorBaseFee) > 0n || raw(st.creatorQuoteFee) > 0n)) actions.push('dbc-creator-trading');
  const finished = nonzero(st.finishCurveTimestamp) || Number(st.isMigrated) !== 0;
  const surplus = finished && raw(st.quoteReserve) > raw(config.migrationQuoteThreshold);
  if (partner && surplus && Number(st.isPartnerWithdrawSurplus) === 0) actions.push('dbc-partner-surplus');
  if (creator && surplus && Number(config.creatorTradingFeePercentage) > 0 && Number(st.isCreatorWithdrawSurplus) === 0) actions.push('dbc-creator-surplus');
  const migrated = Number(st.migrationProgress) === 3;
  const migrationFees = migrationFeePolicy(config, st);
  if (migrated && migrationFees.percent > 0) {
    if (partner && migrationFees.partnerClaimable) actions.push('dbc-partner-migration');
    if (creator && migrationFees.creatorClaimable) actions.push('dbc-creator-migration');
  }
  if (migrated && leftover && Number(st.isWithdrawLeftover) === 0) actions.push('dbc-leftover');
  if (partner && nonzero(config.poolCreationFee) && partnerCreationFeeUnclaimed(st)) actions.push('dbc-pool-creation');
  return actions;
}

/** Same authority row and exclusions dbcPool() reports, for pools that are skipped as idle. */
export function dbcAuthorityReport(pool, st, config, source) {
  const { partner, creator, leftover } = dbcRoles(st, config, source);
  const authority = { pool, config: key(st.config), feeClaimer: key(config.feeClaimer), leftoverReceiver: key(config.leftoverReceiver), creator: key(st.creator), partnerControlled: partner, creatorControlled: creator, leftoverControlled: leftover, creatorTradingFeePercentage: Number(config.creatorTradingFeePercentage), creatorLockedLiquidityPercentage: Number(config.creatorPermanentLockedLiquidityPercentage || 0), migrationOption: Number(config.migrationOption), idle: true };
  const exclusions = [];
  if (!partner) exclusions.push({ pool, reason: 'Different DBC fee claimer', authority: key(config.feeClaimer) });
  if (!creator && (Number(config.creatorTradingFeePercentage) > 0 || nonzero(st.creatorBaseFee) || nonzero(st.creatorQuoteFee) || Number(config.creatorPermanentLockedLiquidityPercentage) > 0 || Number(config.creatorLiquidityPercentage) > 0 || Number(config.creatorMigrationFeePercentage ?? config.migrationFee?.creatorFeePercentage ?? 0) > 0)) exclusions.push({ pool, reason: 'Creator/creator LP allocation may be externally controlled; source feeClaimer cannot override it', authority: key(st.creator) });
  if (!leftover) exclusions.push({ pool, reason: 'Leftover receiver is not source', authority: key(config.leftoverReceiver) });
  if (Number(st.migrationProgress) === 3 && Number(config.migrationOption) !== 1) exclusions.push({ pool, reason: 'Migrated pool is not DAMM v2; DAMM v1 fee adapter is not included' });
  return { authority, exclusions };
}

/**
 * Rough USD size of the waiting QUOTE-side trading fees, from the launch record's decimals and launch-time price.
 * A pool without a launch record (found by a scan) borrows the figures of another launch with the same quote mint.
 * Used ONLY to order work (largest first). Never used to skip, cap or size a claim.
 */
export function estimateWaitingUsd(st, launch, source, fallback) {
  try {
    const usable = m => Number.isInteger(Number(m?.quoteDecimals)) && Number(m?.quoteDecimals) >= 0 && Number(m?.quoteDecimals) <= 18 && Number(m?.quoteUsd) > 0 && m?.quoteDecimals !== '' && m?.quoteDecimals !== null;
    const meta = usable(launch) ? launch : usable(fallback) ? fallback : null; if (!meta) return 0;
    let units = raw(st.partnerQuoteFee);
    if (key(st.creator) === source) units += raw(st.creatorQuoteFee);
    return Number(units) / 10 ** Number(meta.quoteDecimals) * Number(meta.quoteUsd);
  } catch { return 0; }
}
/** quote mint -> { quoteDecimals, quoteUsd } of the most recent launch that recorded them. */
export function quoteMetaFromLaunches(rows) {
  const out = new Map();
  for (const row of rows) {
    if (!row?.quoteMint || !(Number(row.quoteUsd) > 0) || !Number.isInteger(Number(row.quoteDecimals)) || row.quoteDecimals === '' || row.quoteDecimals === null) continue;
    const old = out.get(row.quoteMint); if (!old || Number(row.createdAt || 0) >= Number(old.createdAt || 0)) out.set(row.quoteMint, { quoteDecimals: Number(row.quoteDecimals), quoteUsd: Number(row.quoteUsd), createdAt: Number(row.createdAt || 0) });
  }
  return out;
}

/**
 * Split pools into "visit" (ordered: one-time claims first, then largest waiting fees) and "idle" ({ row, authority, exclusions }).
 * `preview(row)` returns { st, config } from the snapshot, or null when there is none.
 */
export function orderDbcWork(rows, { preview, source, only = '', visitAll = false }) {
  const visit = [], idle = []; const quoteMeta = quoteMetaFromLaunches(rows);
  rows.forEach((row, index) => {
    if (only && ![row.pool, row.mint].includes(only)) return;
    let snapshot = null, actions = null;
    try { snapshot = preview(row); if (snapshot) actions = planDbcClaims(snapshot.st, snapshot.config, source); } catch { actions = null; }
    // An idle pool keeps only its small report rows; the decoded state is dropped right here.
    if (actions && !actions.length && !only && !visitAll) { try { idle.push({ row, ...dbcAuthorityReport(row.pool, snapshot.st, snapshot.config, source) }); return; } catch { actions = null; } }
    const oneTime = Boolean(actions?.some(a => ONE_TIME_ACTIONS.includes(a)));
    visit.push({ row, index, actions, known: Boolean(actions), oneTime, usd: actions ? estimateWaitingUsd(snapshot.st, row, source, quoteMeta.get(key(snapshot.config.quoteMint))) : 0 });
  });
  // Pools with a snapshot first (one-time claims, then by size); pools that could not be previewed last, in registry order.
  visit.sort((a, b) => Number(b.known) - Number(a.known) || Number(b.oneTime) - Number(a.oneTime) || b.usd - a.usd || a.index - b.index);
  return { visit, idle };
}
