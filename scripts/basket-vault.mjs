// 🧺 Stock Basket VAULT: the platform wallet's stock against every basket ledger, asset by asset. Read-only.
// For each asset any basket coin has ever booked: what the wallet holds, what the ledgers say is owed (undelivered shares + dust + claims
// in flight, per coin), what a boost has earmarked, what OTHER modules hold in the same token account (a stock that is also another coin's
// pair token has that coin's holder pot and the treasury pile sitting next to the basket stock), and the difference: FREE stock a boost
// could use, or a DEFICIT the wallet cannot cover. A deficit means stock left the wallet without the ledger knowing (or the ledger double-booked it); claims and pushes of that
// asset fail once the wallet runs dry, so it is worth chasing. --deficit shows only the assets in deficit, --coin <mint|symbol> only one coin's ledger.
//   npm run basket:vault
//   npm run basket:vault -- --deficit
//   npm run basket:vault -- --coin BASKET
import { loadProjectEnv } from './load-env.mjs';
loadProjectEnv(['.env.deploy', '.env']);
import { parseArgs } from './args.mjs';
const { opt, flag } = parseArgs(process.argv, ['coin']); const onlyDeficit = flag('deficit'); const coinFilter = String(opt('coin') || '');
const B = await import('../solana/basket.mjs'); const D = await import('../solana/dbc.mjs'); const K = await import('../solana/keeper.mjs'); const { getAccount, getAssociatedTokenAddressSync } = await import('@solana/spl-token'); const { PublicKey } = await import('@solana/web3.js');
const launches = D.listLaunchesAll(); const byPool = new Map(launches.map(l => [l.pool, l])); const platform = D.platformPubkey(); const conn = B.basketConnection();
const pools = B.listBasketPools().filter(p => !coinFilter || (byPool.get(p) && (byPool.get(p).mint === coinFilter || byPool.get(p).symbol === coinFilter || p === coinFilter)));
if (!pools.length) { console.log(coinFilter ? `no basket ledger for ${coinFilter}` : 'no basket ledgers on file'); process.exit(0); }
const money = v => `$${Number(v || 0).toFixed(2)}`; const ui = (raw, d) => Number(raw) / 10 ** d;
// 1. every ledger's obligations per asset, with the breakdown
const per = new Map(); const ledgerMeta = new Map(); // mint → { vault, earmark, coins: [{ symbol, owed, dust, inflight, vault, earmark }] }; the ledgers' own meta (ticker, decimals, program) comes first, the RPC second
for (const pool of pools) { const S = B.readBasketState(pool); const sym = byPool.get(pool)?.symbol || pool.slice(0, 8); const mints = new Set([...Object.keys(S.vault || {}), ...Object.keys(S.boost || {})]);
  for (const m of mints) { if (S.meta?.[m]?.decimals >= 0 && !ledgerMeta.has(m)) ledgerMeta.set(m, S.meta[m]); const row = per.get(m) || { vault: 0n, earmark: 0n, coins: [] }; const vault = BigInt(S.vault[m] || '0'); const earmark = BigInt(S.boost?.[m]?.raw || '0'); if (vault === 0n && earmark === 0n) continue;
    const owed = Object.values(S.owed || {}).reduce((a, o) => a + BigInt(o?.[m] || '0'), 0n); const dust = BigInt(S.dust?.[m] || '0'); let inflight = 0n; for (const c of Object.values(S.claims || {})) for (const t of c.txs || []) if (!t.landed && !t.expired) inflight += BigInt(t.assets?.[m] || '0');
    row.vault += vault; row.earmark += earmark; row.coins.push({ symbol: sym, vault, owed, dust, inflight, earmark, mismatch: vault !== owed + dust + inflight }); per.set(m, row); } }
// 2. the wallet, priced
const { TOKEN_PROGRAM_ID, TOKEN_2022_PROGRAM_ID } = await import('@solana/spl-token');
const mints = [...per.keys()]; const metas = {}; for (const m of mints) { const lm = ledgerMeta.get(m); if (lm) { metas[m] = { ticker: lm.ticker || B.tickerOf(m), decimals: Number(lm.decimals), program: lm.program === TOKEN_2022_PROGRAM_ID.toBase58() ? TOKEN_2022_PROGRAM_ID : lm.program === TOKEN_PROGRAM_ID.toBase58() ? TOKEN_PROGRAM_ID : null }; if (metas[m].program) continue; } try { metas[m] = await B.assetMeta(m); } catch { metas[m] = { ticker: lm?.ticker || B.tickerOf(m), decimals: Number(lm?.decimals ?? 0), program: null }; } }
let prices = new Map(); try { prices = await D.jupiterUsdPrices(mints); } catch {}
const rows = []; for (const m of mints) { const meta = metas[m]; let bal = 0n; if (meta.program) { try { bal = (await getAccount(conn, getAssociatedTokenAddressSync(new PublicKey(m), platform, false, meta.program), 'confirmed', meta.program)).amount; } catch { bal = 0n; } }
  const r = per.get(m); let all = r.vault + r.earmark; try { all = await K.obligationsRaw(m, meta.decimals); } catch {} const pots = all > r.vault + r.earmark ? all - r.vault - r.earmark : 0n; const oblig = r.vault + r.earmark + pots; const diff = bal - oblig; const p = prices.get(m) || 0; rows.push({ mint: m, ticker: meta.ticker, d: meta.decimals, bal, vault: r.vault, earmark: r.earmark, pots, oblig, diff, usd: ui(diff, meta.decimals) * p, price: p, coins: r.coins }); }
rows.sort((a, b) => a.usd - b.usd);
const shown = onlyDeficit ? rows.filter(r => r.diff < 0n) : rows;
console.log(`platform wallet ${platform.toBase58()} · ${pools.length} basket ledger${pools.length === 1 ? '' : 's'} · ${rows.length} assets\n`);
console.log(`${'asset'.padEnd(8)} ${'wallet'.padStart(14)} ${'owed+dust+inflight'.padStart(19)} ${'earmarked'.padStart(12)} ${'other pots'.padStart(12)} ${'free / DEFICIT'.padStart(16)} ${'≈ usd'.padStart(10)}`);
for (const r of shown) { const f = v => ui(v, r.d).toFixed(6).padStart(14); console.log(`${r.ticker.padEnd(8)} ${f(r.bal)} ${f(r.vault).padStart(19)} ${f(r.earmark).padStart(12)} ${f(r.pots).padStart(12)} ${(r.diff < 0n ? `DEFICIT ${ui(-r.diff, r.d).toFixed(6)}` : ui(r.diff, r.d).toFixed(6)).padStart(16)} ${money(r.usd).padStart(10)}`); }
const deficits = rows.filter(r => r.diff < 0n), free = rows.filter(r => r.diff > 0n);
console.log(`\nfree stock a boost could use: ${money(free.reduce((a, r) => a + r.usd, 0))} across ${free.length} assets`);
if (deficits.length) { console.log(`DEFICIT: ${money(-deficits.reduce((a, r) => a + r.usd, 0))} across ${deficits.length} asset${deficits.length === 1 ? '' : 's'}: the wallet holds less than holders are owed. Per coin:`);
  for (const r of deficits) { console.log(`  ${r.ticker}: wallet ${ui(r.bal, r.d)} vs owed ${ui(r.vault, r.d)}${r.earmark ? ` + earmarked ${ui(r.earmark, r.d)}` : ''}${r.pots ? ` + other modules' pots ${ui(r.pots, r.d)}` : ''}`); for (const c of r.coins) console.log(`    ${c.symbol.padEnd(10)} vault ${ui(c.vault, r.d).toFixed(6)} = owed ${ui(c.owed, r.d).toFixed(6)} + dust ${ui(c.dust, r.d).toFixed(6)} + in-flight ${ui(c.inflight, r.d).toFixed(6)}${c.mismatch ? '  ⚠ ledger does not add up' : ''}${c.earmark ? ` · earmarked ${ui(c.earmark, r.d).toFixed(6)}` : ''}`); }
  const inflightUsd = deficits.reduce((a, r) => a + Math.min(ui(-r.diff, r.d), ui(r.coins.reduce((x, c) => x + c.inflight, 0n), r.d)) * r.price, 0); if (inflightUsd > 0.005) console.log(`  ${money(inflightUsd)} of it is claims or pushes still in flight: if they landed, the keeper books them within a tick and that part of the deficit disappears. Re-run in a few minutes.`);
  console.log(`  What remains was paid out twice or left the wallet unbooked. The clean fix is to top the wallet up with that much of each asset (buy it into ${platform.toBase58().slice(0, 6)}… or swap some free MET/JUP/ZEC into it); the ledger then reconciles on its own.`); }
else console.log('no deficit: every asset the ledgers owe is in the wallet.');
const bad = rows.flatMap(r => r.coins.filter(c => c.mismatch).map(c => `${c.symbol} ${r.ticker}`)); if (bad.length) console.log(`\n⚠ ledgers where vault ≠ owed + dust + in-flight: ${bad.join(', ')}`);
