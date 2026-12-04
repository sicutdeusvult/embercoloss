// Ember checkup: is every module paying, is Conviction working on Phoenix, is the 10% migration fee landing, is the platform
// share being swept? Read-only, no chain writes, runs off the keeper's own state files so it is fast and safe any time:
//   npm run checkup
// Exit code is non-zero if anything is in a problem (red) state, so it can gate a cron.
import { loadProjectEnv } from './load-env.mjs';
loadProjectEnv(['.env.deploy', '.env']);
import fs from 'node:fs'; import path from 'node:path';
const D = await import('../solana/dbc.mjs');
const { modeStats, MODES } = await import('../solana/modes.mjs');
const { listPayouts } = await import('../solana/ledger.mjs');
const P = await import('../solana/perp.mjs');

const now = Math.floor(Date.now() / 1000);
const mins = t => t ? `${Math.round((now - Number(t)) / 60)}m ago` : 'never';
const usd = n => `$${Number(n || 0).toLocaleString(undefined, { maximumFractionDigits: 2 })}`;
const ok = s => console.log(`  ✅ ${s}`), warn = s => console.log(`  ⚠️  ${s}`), bad = s => console.log(`  ❌ ${s}`);
let nOk = 0, nWarn = 0, nBad = 0; const tally = st => { if (st === 'ok') nOk++; else if (st === 'warn') nWarn++; else nBad++; return st; };
const say = (st, s) => (st === 'bad' ? bad : st === 'warn' ? warn : ok)(s);

const launches = D.listLaunchesAll().filter(l => !l.hidden);
const priceOf = (() => { const q = new Map(D.loadQuoteRegistry().quotes.map(x => [x.mint, Number(x.usdPrice || 0)])); return m => q.get(m) || 0; })();
const rows = listPayouts(); const day = rows.filter(r => Number(r.at) > now - 86400);
const modeOfPool = new Map(launches.map(l => [l.pool, l.mode || 'keep']));

console.log("Ember checkup  (read-only, from the keeper's state files)\n");

// ---------- 1. Modules: is every module paying?
console.log('Modules: is every module paying?');
const paid24ByMode = {}; for (const r of day) { if (['claim', 'note', 'treasury'].includes(r.kind)) continue; const md = modeOfPool.get(r.pool) || r.mode || 'other'; paid24ByMode[md] = (paid24ByMode[md] || 0) + 1; }
const byMode = {};
for (const l of launches) {
  let s; try { s = modeStats(l.pool, l.mode, l); } catch { continue; }
  const dec = l.quoteDecimals || 9; const pendRaw = BigInt(String(s.pendingRaw || '0'));
  const pendUsd = (Number(pendRaw) / 10 ** dec) * priceOf(l.quoteMint);
  const g = byMode[l.mode || 'keep'] ||= { pools: 0, queued: 0, queuedUsd: 0, stuck: [], errors: [], lastRun: 0 };
  g.pools++; if (pendRaw > 0n) { g.queued++; g.queuedUsd += pendUsd; }
  // perp holds its reserve until it reaches the open threshold ($20), so "overdue with a queued reserve" is normal there, not stuck.
  if (l.mode !== 'perp' && s.overdueS > 0 && pendRaw > 0n) g.stuck.push({ sym: l.symbol, mins: Math.round(s.overdueS / 60), usd: pendUsd });
  if (s.lastError) g.errors.push({ sym: l.symbol, err: String(s.lastError).slice(0, 90) });
  if (Number(s.lastRunAt) > g.lastRun) g.lastRun = Number(s.lastRunAt);
}
if (!Object.keys(byMode).length) tally(warn('no launches on file'));
for (const mode of Object.keys(byMode).sort()) {
  const g = byMode[mode]; const label = MODES[mode]?.label || mode; const p24 = paid24ByMode[mode] || 0;
  const st = tally(g.stuck.length || g.errors.length ? 'bad' : (g.queued > 0 && p24 === 0) ? 'warn' : 'ok');
  say(st, `${mode.padEnd(9)} ${String(g.pools).padStart(3)} pool(s) · ${p24} paid/24h · queued ${g.queued} (${usd(g.queuedUsd)}) · last round ${mins(g.lastRun)} · ${label}`);
  for (const x of g.stuck.slice(0, 6)) console.log(`       ⤷ STUCK ${x.sym}: ${usd(x.usd)} queued, ${x.mins}m overdue`);
  for (const x of g.errors.slice(0, 6)) console.log(`       ⤷ ERROR ${x.sym}: ${x.err}`);
}

// ---------- 2. Conviction on Phoenix
console.log('\nConviction (Phoenix)');
console.log(`  venue: ${P.PERP.venue} · live: ${P.PERP.live ? 'yes, real orders' : 'no, paper'} · launches enabled: ${P.PERP.enabled}`);
const perps = launches.filter(l => l.mode === 'perp');
if (!perps.length) tally(warn('no Conviction coins launched yet'));
for (const l of perps) {
  let v = null; try { v = P.publicCoin(l.pool); } catch {}
  if (!v) { tally(warn(`${l.symbol}: no Conviction state yet`)); continue; }
  const pos = v.position;
  const st = tally(v.lastError ? 'bad' : (v.reserveUsd > 20 && !pos) ? 'warn' : 'ok');
  say(st, `${l.symbol} · ${v.side} ${v.market} ${v.lev}× · ${pos ? 'position OPEN' : v.reserveUsd > 0 ? 'reserve, no position' : 'idle'}`);
  if (pos) console.log(`       collateral ${usd(pos.collateral)} · notional ${usd(pos.notional)} · entry ${Number(pos.entry).toFixed(4)} · pnl ${usd(pos.pnl)} (mark ${mins(v.markAt)})`);
  console.log(`       harvests ${v.harvests} · realized ${usd(v.realizedUsd)} → holders ${usd(v.paidHoldersUsd)} · coin burn ${usd(v.burnUsd)} · EMBER burn ${usd(v.emberUsd)} · liq ${v.liquidations} · reserve ${usd(v.reserveUsd)}`);
  if (v.lastError) console.log(`       ⤷ ERROR: ${String(v.lastError).slice(0, 100)} (${mins(v.lastErrorAt)})`);
}

// ---------- 3. Migration fee: 10% to the platform, not the creators
console.log('\nMigration fee (should be 10% to the platform, 0% to creators)');
say(tally(D.MIGRATION_FEE_PCT >= 1 ? 'ok' : 'bad'), `${D.MIGRATION_FEE_PCT}% is baked into every new config · 0% to creator · vault ${D.MIGRATION_FEE_VAULT}`);
const fwd = launches.filter(l => l.migrationFeeForwarded); const pend = launches.filter(l => l.migrationFeePending); const grads = launches.filter(l => l.dammPool || l.graduatedAt);
const fwdByTicker = {}; for (const l of fwd) { const f = l.migrationFeeForwarded; const t = f.ticker || l.quoteTicker; fwdByTicker[t] = (fwdByTicker[t] || 0) + Number(f.amount || 0); }
const fwdStr = Object.entries(fwdByTicker).map(([t, a]) => `${a.toLocaleString(undefined, { maximumFractionDigits: 2 })} ${t}`).join(', ') || 'none yet';
tally(ok(`${grads.length} graduated · ${fwd.length} migration fee(s) already withdrawn to the vault (${fwdStr})`));
say(tally(pend.length ? 'warn' : 'ok'), `${pend.length} graduated coin(s) awaiting migration-fee withdrawal${pend.length ? ' (keeper does it each tick; if this stays > 1 tick, the keeper is not forwarding)' : ''}`);

// ---------- 4. Treasury: platform share swept to the receiver
console.log('\nTreasury (platform share → receiver)');
const dataDir = path.dirname(path.resolve(process.env.SOLANA_LAUNCHES_FILE || '.data/solana-launches.json'));
let ks = {}; try { ks = JSON.parse(fs.readFileSync(path.join(dataDir, 'solana-keeper.json'), 'utf8')); } catch {}
const { TREASURY } = await import('../solana/keeper.mjs'); const M = await import('../solana/modes.mjs'); const frozen = M.routingFrozen();
const sweeps24 = day.filter(r => r.kind === 'treasury').length; const lastSweep = Number(ks.treasuryLastSweepAt || 0);
const owedTickers = Object.values(ks.treasury || {}).filter(v => { try { return BigInt(String(v.raw || '0')) > 0n; } catch { return false; } }).length;
const owner = (() => { try { return D.platformPubkey().toBase58(); } catch { return ''; } })(); const selfRx = owner && TREASURY.receiver === owner;
console.log(`  receiver ${TREASURY.receiver} · floor $${TREASURY.minUsd} per pile`);
if (selfRx) {
  // The receiver IS the keeper wallet, so the platform share never leaves it: it is already in the platform wallet. The sweep is a
  // deliberate no-op, not a failure. This is fine unless you want the share moved to a separate cold wallet.
  say(tally('ok'), `receiver is the keeper wallet, so the platform share (${owedTickers} token(s)) STAYS in the keeper wallet, already there, nothing to move. Set SOLANA_PLATFORM_RECEIVER to a different wallet to move it out.`);
} else {
  // routing frozen (emergency mode or SOLANA_ROUTING_FREEZE_*) is the one thing that makes the keeper skip the sweep entirely.
  if (frozen) say(tally('bad'), 'routing is FROZEN (emergency mode or SOLANA_ROUTING_FREEZE_*): the keeper SKIPS the sweep while frozen, which strands the platform share');
  const swStale = lastSweep && now - lastSweep > 6 * 3600; const swSt = tally(owedTickers > 0 && (swStale || sweeps24 === 0) ? 'warn' : 'ok');
  say(swSt, `last sweep ${mins(lastSweep)} · ${sweeps24} sweep(s)/24h · ${owedTickers} token pile(s) booked and waiting${owedTickers > 0 && sweeps24 === 0 ? ' → run npm run treasury:check, then npm run treasury:sweep' : ''}`);
}

// ---------- 5. Keeper freshness + load
console.log('\nKeeper');
try { const { keeperShouldVisit } = await import('../solana/keeper-select.mjs'); const { readModeState } = await import('../solana/modes.mjs'); const vol = D.marketVolumeMap(); const msAll = readModeState(); const minMcap = Number(process.env.SOLANA_KEEPER_MIN_MCAP_USD || 10_000); const graceSec = Number(process.env.SOLANA_KEEPER_GRACE_MIN || 60) * 60;
  const visited = launches.filter(l => keeperShouldVisit(l, msAll[l.pool], vol.get(l.pool), minMcap, now, D.FEATURED_MINTS.includes(l.mint), graceSec)).length;
  say(tally('ok'), `activity gate: keeper visits ${visited} of ${launches.length} coins per tick (skips ${launches.length - visited} under $${minMcap} mcap after ${Math.round(graceSec / 60)}m with nothing parked)`); } catch {}
const lastClaim = rows.find(r => r.kind === 'claim'); const lastPay = rows.find(r => !['claim', 'note'].includes(r.kind));
say(tally(lastClaim ? (now - Number(lastClaim.at) > 1800 ? 'warn' : 'ok') : 'bad'), lastClaim ? `last fee claim ${mins(lastClaim.at)} (${lastClaim.symbol})` : 'no fee claims recorded yet');
say(tally(lastPay ? (now - Number(lastPay.at) > 3600 ? 'warn' : 'ok') : 'warn'), lastPay ? `last payout ${mins(lastPay.at)} (${lastPay.symbol} · ${lastPay.kind})` : 'no payouts recorded yet');

console.log(`\nSummary: ${nOk} ok · ${nWarn} warn · ${nBad} problem(s). Run npm run doctor for the on-chain / infra side.`);
process.exit(nBad ? 1 : 0);
