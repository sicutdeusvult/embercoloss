// Every module, every coin, at a glance - run on the server:   npm run modules:check   [-- --all] [-- --json]
// ui.197: shows not only failing / overdue rounds but WHY the keeper is not reaching a coin: parked on a repeated error, skipped by the
// market-cap floor, or waiting in the quiet gate - plus the live keeper / RPC / LaserStream health from the running server.
//   --all    list every module coin, not only the ones with a problem
//   --json   machine-readable output
import { loadProjectEnv } from './load-env.mjs';
loadProjectEnv(['.env.deploy', '.env']);
const args = process.argv.slice(2); const ALL = args.includes('--all'); const JSON_OUT = args.includes('--json');
const md = await import('../solana/modes.mjs'); const D = await import('../solana/dbc.mjs'); const S = await import('../solana/keeper-select.mjs');
const minMcap = Number(process.env.SOLANA_KEEPER_MIN_MCAP_USD || 10_000); const graceSec = Number(process.env.SOLANA_KEEPER_GRACE_MIN || 60) * 60;
const sweepSec = Math.max(300, Number(process.env.SOLANA_KEEPER_SWEEP_MIN || 30) * 60);
const now = Math.floor(Date.now() / 1000); const ago = t => (t ? `${Math.round((now - t) / 60)}m ago` : 'never'); const s = md.readModeState(); const vol = D.marketVolumeMap();
const POTS = ['pendingRaw', 'parkedRaw', 'jackpotRaw', 'carryRaw', 'owedRaw', 'carryPayRaw'];
const held = ps => { let n = 0n; try { for (const f of POTS) n += BigInt(String(ps?.[f] || '0')); n += S.moduleHeldRaw(ps); } catch {} return n; };

const stoppedCoins = D.listLaunchesAll().filter(l => l.stopped && !l.retired);
const rows = D.listLaunchesAll().filter(l => !l.retired && !l.stopped).map(l => {
  const ps = s[l.pool] || {}; let st = {}; try { st = md.modeStats(l.pool, l.mode, l); } catch {}
  let iv = 15; try { iv = Number(md.modeParams(l, l.mode)?.intervalMin || 15); } catch {}
  const featured = D.FEATURED_MINTS.includes(l.mint); const snap = vol.get(l.pool);
  const visits = S.keeperShouldVisit(l, ps, snap, minMcap, now, featured, graceSec);
  const parkedUntil = S.keeperParked(ps, now);
  const due = S.keeperDueNow(ps, now, iv);
  const quiet = visits && S.keeperIsQuiet(l, ps, snap, null, now, iv, sweepSec);
  const lastErr = String(ps.lastError || ''); const lastErrAt = Number(ps.lastErrorAt || 0);
  let status = 'ok';
  if (l.paused) status = 'PAUSED';
  else if (parkedUntil) status = 'PARKED';
  else if (lastErr && now - lastErrAt < 3600) status = 'FAILING';
  else if (!visits) status = held(ps) > 0n ? 'GATED+MONEY' : 'GATED';
  else if (st.overdueS) status = 'OVERDUE';
  else if (due) status = 'DUE';
  return { symbol: l.symbol, mode: l.mode || 'keep', pool: l.pool, status, intervalMin: iv, potRaw: held(ps).toString(), lastRunAt: Number(ps.lastRunAt || 0), keeperAt: Number(ps.keeperAt || 0), lastTradeAt: Number(snap?.lastTradeAt || 0), mcapUsd: Math.round(Number(snap?.marketCapUsd || 0)), errorStreak: Number(ps.errorStreak || 0), parkedUntil, quiet, lastError: lastErr.slice(0, 120), lastErrorAt: lastErrAt, graduated: Boolean(l.dammPool || l.graduatedAt) };
});

// live health from the running server (keeper tick, RPC pool budget, LaserStream), when PUBLIC_BASE_URL is set
let live = null; const base = String(process.env.PUBLIC_BASE_URL || '').replace(/\/$/, '');
if (base) { try { const r = await fetch(`${base}/api/solana/status`, { signal: AbortSignal.timeout(10_000) }); if (r.ok) live = await r.json(); } catch {} }

if (JSON_OUT) { console.log(JSON.stringify({ at: now, live: live && { keeperTick: live.keeperTick, rpc: live.rpc, stream: live.stream, loopLagMs: live.loopLagMs }, rows }, null, 2)); process.exit(0); }

const count = k => rows.filter(r => r.status === k).length;
console.log(`${rows.length} live coin(s) · ok ${count('ok')} · due now ${count('DUE')} · OVERDUE ${count('OVERDUE')} · FAILING ${count('FAILING')} · PARKED ${count('PARKED')} · PAUSED ${count('PAUSED')} · under $${minMcap} floor ${count('GATED') + count('GATED+MONEY')} (${count('GATED+MONEY')} with money)`);
{ const gachaCoins = rows.filter(r => r.mode === 'gacha'); if (gachaCoins.length) { const G = await import('../solana/gacha.mjs'); const P = await import('../solana/policy.mjs'); console.log(`gacha: ${gachaCoins.length} coin(s) · a round every ${G.GACHA.intervalMin} min, the keeper visits each one every round${G.GACHA.intervalMin !== 15 ? ` · ⚠️ SOLANA_GACHA_MINUTES is set to ${G.GACHA.intervalMin}: set it to 15 (or remove it)` : ''} · platform boost ${P.GACHA_PLATFORM_BOOST_PCT}% of the platform share into each coin's pack pot`); } }
console.log(`holder listing: ${md.holdersHealth.lastOkAt ? `ok ${ago(md.holdersHealth.lastOkAt)} via ${md.holdersHealth.lastSource}` : 'not tested in this process'}${md.holdersHealth.lastError ? ` · last error: ${md.holdersHealth.lastError}` : ''}`);

if (live) {
  const k = live.keeperTick || {}; const tickAge = k.lastTickAt ? now - k.lastTickAt : null; const iv = Math.round((k.intervalMs || 300_000) / 1000);
  console.log(`\nKEEPER  last tick ${k.lastTickAt ? ago(k.lastTickAt) : 'never'} · took ${Math.round((k.lastTickMs || 0) / 1000)}s for ${k.lastPools ?? '?'} pool(s) · ${k.concurrency ?? '?'} workers · ${k.skippedBoundaries ?? 0} boundary(ies) skipped since boot${k.running ? ' · running now' : ''}`);
  if (tickAge !== null && tickAge > iv * 2 + 60) console.log(`  ⚠️  no tick finished for ${Math.round(tickAge / 60)} min - the keeper is stalled or every tick runs longer than the interval`);
  if (k.lastTickMs > (k.intervalMs || 300_000) * 0.8) console.log('  ⚠️  a tick takes most of the interval: raise SOLANA_KEEPER_CONCURRENCY and the RPC budget (SOLANA_RPC_PRIMARY_RPS), see docs/keeper-speed.md');
  const rpc = Array.isArray(live.rpc) ? live.rpc : []; const total = rpc.reduce((a, e) => a + Number(e.rps || 0), 0);
  console.log(`RPC     ${rpc.map(e => `${e.host} ${e.rps}rps ${e.roles?.join('+')}${e.cooling ? ' COOLING' : ''} (${e.calls ?? '?'} calls · 429 ${e.http429 ?? '?'} · 5xx ${e.http5xx ?? '?'} · timeouts ${e.timeouts ?? '?'} · network ${e.network ?? '?'} · refused ${e.refused ?? 0}${e.denied ? ` · key denied ${e.denied}` : ''}${e.slow?.n ? ` · ${e.slow.n} answers over 5 s (avg ${Math.round(e.slow.avgMs / 1000)} s)` : ''})`).join('\n        ') || 'no data'}`); /* 🩺 ui.311 */
  for (const e of rpc) if (e.worst?.length) console.log(`        ${e.host} fails most on: ${e.worst.map(w => `${w.method} ×${w.total} (${Object.entries(w).filter(([k]) => !['method', 'total'].includes(k)).map(([k, v]) => `${k} ${v}`).join(', ')})`).join(' · ')}`);
  { const bad = rpc.filter(e => (e.timeouts || 0) + (e.http5xx || 0) > 50 && (e.timeouts || 0) + (e.http5xx || 0) > (e.http429 || 0)); if (bad.length) console.log(`  ⚠️  ${bad.map(e => e.host).join(', ')}: the failures are timeouts/gateway errors, not rate limits. The node is too slow for what it is asked (usually the scan calls: getProgramAccounts, getSignaturesForAddress): move the scan role to an endpoint built for them (SOLANA_RPC_PRIMARY_ROLES=send+read and |rps|das+scan on the other), raise SOLANA_RPC_TIMEOUT_MS, or ask the provider about the node's performance tier.`); }
  if (total && total <= 20) console.log(`  ⚠️  the whole pool is paced at ${total} rps. A dedicated node is NOT used at its capacity until you set SOLANA_RPC_PRIMARY_RPS (or url|rps in SOLANA_RPC_URLS)`);
  const st = live.stream || {}; console.log(`STREAM  ${st.enabled ? `LaserStream on · ${st.pools} pool account(s) · last tx ${st.lastAt ? ago(st.lastAt) : 'never'} · ${st.trades} trades · ${st.reconnects} reconnects${st.error ? ' · last error: ' + st.error : ''}` : 'LaserStream OFF (LASERSTREAM_URL / LASERSTREAM_TOKEN not set) - the keeper only sees trades from the 20 s poller'}`);
} else console.log(`\n(set PUBLIC_BASE_URL to also see the running keeper's tick time, RPC budget and LaserStream health)`);

const show = (title, list, line) => { if (!list.length) return; console.log(`\n${title}`); for (const r of list.slice(0, 200)) console.log('  ' + line(r)); if (list.length > 200) console.log(`  … ${list.length - 200} more (--json for all)`); };
const pad = (x, n) => String(x).padEnd(n);
show('FAILING (last round ended with an error in the last hour)', rows.filter(r => r.status === 'FAILING'), r => `${pad(r.symbol, 10)} ${pad(r.mode, 8)} ${pad(ago(r.lastErrorAt), 9)} ${r.lastError}`);
show('PARKED (the keeper skips these until the park ends, a trade or a reset)', rows.filter(r => r.status === 'PARKED'), r => `${pad(r.symbol, 10)} ${pad(r.mode, 8)} until ${new Date(r.parkedUntil * 1000).toISOString().slice(11, 16)} UTC · streak ${r.errorStreak} · ${r.lastError}`);
show('OVERDUE (no error recorded - the keeper is not reaching it in time)', rows.filter(r => r.status === 'OVERDUE'), r => `${pad(r.symbol, 10)} ${pad(r.mode, 8)} last round ${ago(r.lastRunAt)} · keeper visit ${ago(r.keeperAt)} · last trade ${ago(r.lastTradeAt)} · pot ${r.potRaw}`);
show(`UNDER THE MARKET-CAP FLOOR WITH MONEY (should never happen - the floor lets these through)`, rows.filter(r => r.status === 'GATED+MONEY'), r => `${pad(r.symbol, 10)} ${pad(r.mode, 8)} mcap $${r.mcapUsd} · pot ${r.potRaw}`);
show('PAUSED (Council / admin)', rows.filter(r => r.status === 'PAUSED'), r => `${pad(r.symbol, 10)} ${pad(r.mode, 8)} pot ${r.potRaw}`);
if (ALL) show('EVERY COIN', rows, r => `${pad(r.status, 11)} ${pad(r.symbol, 10)} ${pad(r.mode, 8)} every ${r.intervalMin}m · round ${pad(ago(r.lastRunAt), 9)} · visit ${pad(ago(r.keeperAt), 9)} · trade ${pad(ago(r.lastTradeAt), 9)} · mcap $${r.mcapUsd}${r.quiet ? ' · quiet' : ''}${r.graduated ? ' · graduated' : ''}`);
if (stoppedCoins.length) console.log(`\n⛔ ${stoppedCoins.length} coin(s) stopped for good, never visited (npm run coins:stop -- --list): ${stoppedCoins.map(l => l.symbol).join(', ')}`);
const bad = count('FAILING') + count('PARKED') + count('OVERDUE') + count('GATED+MONEY');
console.log(bad ? `\n${bad} coin(s) need attention · fix: npm run modules:reset -- --pay-now` : '\nall modules on schedule ✅');
