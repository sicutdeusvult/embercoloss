// One-shot health check for an Ember deployment. Read-only, safe to run any time:  npm run doctor
import { loadProjectEnv } from './load-env.mjs';
loadProjectEnv(['.env.deploy', '.env']);
import { PublicKey, LAMPORTS_PER_SOL } from '@solana/web3.js';
import fs from 'node:fs'; import path from 'node:path';
const ok = s => console.log(`  ✅ ${s}`), warn = s => console.log(`  ⚠️  ${s}`), bad = s => console.log(`  ❌ ${s}`);
const t0 = Date.now(); const ms = () => `${Date.now() - t0}ms`;
console.log('Ember doctor\n');

// 1. env
console.log('Config');
const env = k => String(process.env[k] || '').trim();
env('SOLANA_PLATFORM_KEYPAIR') ? ok('SOLANA_PLATFORM_KEYPAIR set') : bad('SOLANA_PLATFORM_KEYPAIR missing');
env('SOLANA_RPC_URL') ? ok('SOLANA_RPC_URL set') : bad('SOLANA_RPC_URL missing');
env('SOLANA_KEEPER_ENABLED') ? ok('keeper enabled') : warn('SOLANA_KEEPER_ENABLED not set - nobody is paying fees out unless cron runs solana:keeper');
/* 🟣 what a new launch runs on (solana/dlmm-launch.mjs launchEngine): Meteora DLMM Pro unless SOLANA_LAUNCH_ENGINE=dbc */
{ const { launchEngine } = await import('../solana/dlmm-launch.mjs'); launchEngine() === 'dlmm' ? ok('new launches run on Meteora DLMM Pro (nothing to switch on; SOLANA_LAUNCH_ENGINE=dbc sends them back to the curve program)') : warn('SOLANA_LAUNCH_ENGINE=dbc: new launches run on the curve program (DBC → DAMM v2), not on DLMM Pro'); }
env('SOLANA_ROUTER_ALT') ? ok(`router ALT ${env('SOLANA_ROUTER_ALT').slice(0, 8)}…`) : warn('SOLANA_ROUTER_ALT missing - SOL/USDC one-tx buys will fail on size');
env('PINATA_JWT') ? ok('Pinata JWT set') : warn('PINATA_JWT missing - images served from local disk only');
env('JUPITER_API_KEY') ? ok('Jupiter API key set (api.jup.ag)') : warn('no JUPITER_API_KEY - using lite-api.jup.ag, which rate-limits burns / SOL conversions / routed buys under load');
for (const f of ['SOLANA_LAUNCHES_FILE', 'SOLANA_QUOTES_FILE', 'DATA_DIR', 'IMAGE_DIR']) env(f) ? ok(`${f}=${env(f)}`) : warn(`${f} not set (defaults to the app folder - lost on redeploy)`);

// 2. rpc pool
console.log('\nRPC pool');
const { rpcEndpoints } = await import('../solana/rpc.mjs'); const { Connection } = await import('@solana/web3.js');
for (const e of rpcEndpoints()) { const t = Date.now(); try { const c = new Connection(e.url, { commitment: 'confirmed', disableRetryOnRateLimit: true }); const slot = await c.getSlot(); ok(`${e.host} · slot ${slot} · ${Date.now() - t}ms`); } catch (err) { bad(`${e.host} · ${String(err?.message || err).slice(0, 80)}`); } }

// 3. platform wallet
console.log('\nPlatform wallet');
const dbc = await import('../solana/dbc.mjs'); const conn = dbc.solanaConnection(); let platform;
try { platform = dbc.platformKeypair().publicKey; const bal = await conn.getBalance(platform) / LAMPORTS_PER_SOL; (bal < 0.15 ? bad : bal < 0.5 ? warn : ok)(`${platform.toBase58()} · ${bal.toFixed(4)} SOL (pays priority fees + ~0.002 SOL per new holder token account; keep ≥ 0.5)`); } catch (e) { bad(`keypair: ${e.message}`); }

// 4. registry + launches
console.log('\nData');
const quotes = dbc.loadQuoteRegistry().quotes; (quotes.length ? ok : bad)(`${quotes.length} registered pairs (${quotes.filter(q => q.group === 'base').length} base, ${quotes.filter(q => q.group !== 'base').length} stocks/other)`);
const launches = dbc.listLaunches(); ok(`${launches.length} launches on file`);
const dataDir = path.dirname(path.resolve(env('SOLANA_LAUNCHES_FILE') || '.data/solana-launches.json'));
for (const f of ['solana-payouts.json', 'solana-modes.json', 'solana-wallet-payouts.json', 'solana-keeper.json']) { const p = path.join(dataDir, f); fs.existsSync(p) ? ok(`${f} · ${(fs.statSync(p).size / 1024).toFixed(0)} KB`) : warn(`${f} not created yet`); }
try { fs.accessSync(dataDir, fs.constants.W_OK); ok(`${dataDir} writable`); } catch { bad(`${dataDir} not writable`); }
const imgDir = path.resolve(env('IMAGE_DIR') || path.join(env('DATA_DIR') || '.data', 'images')); fs.existsSync(imgDir) ? ok(`images: ${fs.readdirSync(imgDir).length} files in ${imgDir}`) : warn(`image dir ${imgDir} missing`);

// 5. keeper state
console.log('\nKeeper');
const { listPayouts } = await import('../solana/ledger.mjs'); const { readModeState, MODES } = await import('../solana/modes.mjs');
const rows = listPayouts(); const now = Math.floor(Date.now() / 1000); const lastClaim = rows.find(r => r.kind === 'claim'); const lastPay = rows.find(r => r.kind !== 'claim');
lastClaim ? (now - lastClaim.at > 900 ? warn : ok)(`last claim ${Math.round((now - lastClaim.at) / 60)} min ago (${lastClaim.symbol})`) : warn('no claims in the ledger yet');
lastPay ? ok(`last payout ${Math.round((now - lastPay.at) / 60)} min ago (${lastPay.symbol} · ${lastPay.kind})`) : warn('no payouts in the ledger yet');
const day = rows.filter(r => r.at > now - 86400); ok(`24h: ${day.filter(r => r.kind === 'claim').length} claims · ${day.filter(r => r.kind === 'holders').length} holder rounds · ${day.filter(r => r.kind === 'lotto').length} lotto draws · ${day.filter(r => r.kind === 'burn').length} burns · ${day.filter(r => r.kind === 'payout').length} creator/split payouts · ${day.filter(r => r.kind === 'sweep').length} sweeps`);
const st = readModeState(); let parked = 0; const byMode = {}; for (const l of launches) { const s = st[l.pool]; if (!s) continue; const q = Number(s.pendingRaw || 0) / 10 ** (l.quoteDecimals || 9); if (q > 0) { parked++; byMode[l.mode] = (byMode[l.mode] || 0) + 1; } }
ok(`${parked} pools with parked (queued) funds ${JSON.stringify(byMode)} - paid at the next :00/:15/:30/:45 (lotto :00/:30)`);
const pend = (() => { try { return JSON.parse(fs.readFileSync(path.join(dataDir, 'solana-keeper.json'), 'utf8')).pending || {}; } catch { return {}; } })(); Object.keys(pend).length ? warn(`${Object.keys(pend).length} claim(s) awaiting confirmation - settled automatically next tick`) : ok('no unconfirmed claims');

// 6. graduated pools resolve + fee visibility
console.log('\nGraduated coins (DAMM v2)');
const { dammPool, dammPendingFees } = await import('../solana/damm.mjs'); let grads = 0, missing = 0;
for (const l of launches) { if (l.engine === 'dlmm') continue; /* 🟣 a DLMM Pro coin graduates inside its own pool: it has no DAMM v2 pool to find (its section is below) */ try { const s = await dbc.poolState(l.pool, l.config, { maxAgeMs: 60_000 }); if (!s.isMigrated) continue; grads++; const dp = await dammPool(l); if (!dp) { missing++; bad(`${l.symbol}: DAMM pool not found`); continue; } const f = await dammPendingFees(l); (f.positions ? ok : bad)(`${l.symbol}: pool ${dp.pool.slice(0, 8)}… · ${f.positions} platform position(s) · ${f.quote.toFixed(4)} ${l.quoteTicker} unclaimed`); } catch (e) { bad(`${l.symbol}: ${String(e?.message || e).slice(0, 80)}`); } }
grads ? ok(`${grads} graduated · ${missing} unresolved`) : ok('no graduated coins yet');

// 6a. 🟣 DLMM Pro launches: a coin opens, trades and graduates in one pool. `npm run dlmm -- status` has each coin's detail.
{ const dl = launches.filter(l => l.engine === 'dlmm'); console.log('\nDLMM Pro launches');
  if (!dl.length) ok('none on file yet');
  else { const opening = dl.filter(l => l.dlmm?.stage !== 'live' && !l.retired && !l.stopped); const reached = dl.filter(l => l.dlmm?.grad && !l.dlmm.grad.done);
    ok(`${dl.length} on file · ${dl.filter(l => l.dlmm?.stage === 'live').length} open for trading · ${dl.filter(l => l.graduatedAt).length} graduated (inside their own pool)`);
    for (const l of opening) { const min = Math.round((now - Number(l.createdAt || 0)) / 60); (min > 5 ? bad : warn)(`${l.symbol}: its opening is not finished (stage "${l.dlmm?.stage || 'none'}", launched ${min} min ago) - the server picks it up on its own; npm run dlmm -- resume does it now`); }
    for (const l of reached) warn(`${l.symbol}: reached its target and its graduation is in progress - the keeper finishes it on its next visit; npm run dlmm -- graduate ${l.mint} does it now`);
  } }

// 6aa. Stuck graduations
try { const { stuckPools } = await import('../solana/migrate.mjs'); const st = await stuckPools({ olderThanSec: 0, all: true }); console.log('\nGraduations'); (st.length ? warn : ok)(`${st.length} curve(s) complete but not migrated${st.length ? ' - the keeper cranks them after 2 min, or run npm run solana:migrate -- --all' : ''}`); for (const x of st.slice(0, 8)) console.log(`     ${x.l.symbol} · ${Math.round((Date.now() / 1000 - x.since) / 60)} min`); } catch {}

// 6ab. Scheduled burn
if (process.env.EMBER_BURN_ENABLED === '1') { console.log('\nScheduled $EMBER burn'); try { const B = await import('../solana/burnplan.mjs'); const s = B.publicState(); const { PublicKey } = await import('@solana/web3.js'); const { getAssociatedTokenAddressSync, getAccount } = await import('@solana/spl-token'); const bal = Number((await getAccount(conn, getAssociatedTokenAddressSync(new PublicKey(s.mint), platform))).amount) / 1e6; (bal >= s.remaining ? ok : bad)(`${s.burned.toLocaleString()} / ${s.total.toLocaleString()} burned · ${s.burns}/${s.slots} slots · wallet holds ${Math.floor(bal).toLocaleString()} $EMBER for ${s.remaining.toLocaleString()} remaining${s.due ? ` · ${s.due} slot(s) overdue` : ''}`); } catch (e) { warn(`burn: ${String(e?.message || e).slice(0, 80)}`); } }

// 6b. LaserStream
console.log('\nLaserStream (gRPC)');
if (env('LASERSTREAM_URL') && env('LASERSTREAM_TOKEN')) ok(`configured · ${env('LASERSTREAM_URL')} - check /api/solana/status → stream.txs increasing`); else warn('LASERSTREAM_URL / LASERSTREAM_TOKEN not set - trades come from the HTTP poller only (slower, samples 25 signatures per pass)');

// 7. external APIs
console.log('\nExternal');
try { const p = await dbc.jupiterUsdPrice('So11111111111111111111111111111111111111112'); (p > 0 ? ok : bad)(`Jupiter price API · SOL $${p.toFixed(2)}`); } catch (e) { bad(`Jupiter: ${e.message}`); }
try { const q = await dbc.jupiterQuote({ inputMint: 'So11111111111111111111111111111111111111112', outputMint: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v', amountIn: '10000000', slippageBps: 50 }); ok(`Jupiter swap API · 0.01 SOL → ${(Number(q.amountOut) / 1e6).toFixed(3)} USDC`); } catch (e) { bad(`Jupiter swap API: ${e.message}`); }
try { const d = await dbc.dexscreenerStats('So11111111111111111111111111111111111111112', ''); d ? ok('DexScreener reachable') : warn('DexScreener returned nothing'); } catch { warn('DexScreener unreachable'); }
console.log(`\nDone in ${ms()}.`);
process.exit(0);
