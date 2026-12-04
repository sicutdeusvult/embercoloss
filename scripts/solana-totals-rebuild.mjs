// Rebuild all-time totals from EVERY ledger row (live + archives) without moving `since` later.   npm run totals:rebuild
import { loadProjectEnv } from './load-env.mjs';
loadProjectEnv(['.env.deploy', '.env']);
import { backfillTotals, allTimeTotals, listPayoutsAll, setTotalsSince } from '../solana/ledger.mjs';
import { jupiterUsdPrices } from '../solana/dbc.mjs';
const before = allTimeTotals(); const rows = listPayoutsAll(); const mints = [...new Set(rows.map(r => r.quoteMint).filter(Boolean))]; const prices = await jupiterUsdPrices(mints).catch(() => new Map());
const T = backfillTotals(m => prices.get(m) || 0, { force: true }); if (before.since) setTotalsSince(before.since);
console.log(`totals: collected $${before.all.claimedUsd.toFixed(0)} → $${T.all.claimedUsd.toFixed(0)} · paid $${before.all.paidUsd.toFixed(0)} → $${T.all.paidUsd.toFixed(0)} · since ${new Date(T.since * 1000).toISOString().slice(0, 10)} · from ${rows.length.toLocaleString()} rows`);
process.exit(0);
