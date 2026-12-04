// 🧺 Refill the Stock Basket VAULT from the platform wallet's USDC. The vault is the operator's to fill; the site hands out whatever it holds.
// Default: buy a flat $3 of EVERY asset any basket ledger owes or holds (every claim needs some of each), and never stop: an asset with no
// route, no price or not enough USDC left is skipped and the next one is bought. `--deficit` instead sizes each buy to what the wallet holds
// less than every ledger owes (module pots, treasury reserves, earmarks and every basket ledger count as owed), 2% over.
// Dry by default: prints what it would buy and for how much.
//   npm run basket:refill                                $3 of every asset (dry run)
//   npm run basket:refill -- --go                        buy it
//   npm run basket:refill -- --each 5 --go               $5 of every asset
//   npm run basket:refill -- --asset HYPE,INJ --each 20 --go   only these
//   npm run basket:refill -- --missing --go              only assets the wallet holds NONE of (or under $0.50 worth)
//   npm run basket:refill -- --max-usd 150 --go          spend at most $150 in this run
//   npm run basket:refill -- --deficit [--go]            the shortfall math instead of a flat amount (largest deficits first)
//   npm run basket:refill -- --pay SOL --go              pay with SOL instead of USDC
// Needs SOLANA_PLATFORM_KEYPAIR and the RPC (the Render shell). Every buy is one Jupiter swap signed by the platform key, printed with its signature.
import { loadProjectEnv } from './load-env.mjs';
loadProjectEnv(['.env.deploy', '.env']);
import { parseArgs } from './args.mjs';
const { opt, flag } = parseArgs(process.argv, ['asset', 'max-usd', 'pay', 'margin', 'each']); const go = flag('go'); const deficitMode = flag('deficit'); const missingOnly = flag('missing'); const only = new Set(String(opt('asset') || '').split(',').map(x => x.trim().toUpperCase()).filter(Boolean)); const maxUsd = Number(opt('max-usd')) || 0; const margin = Math.min(0.2, Math.max(0, Number(opt('margin') || 0.02))); const each = Math.max(0.5, Number(opt('each')) || 3);
const B = await import('../solana/basket.mjs'); const D = await import('../solana/dbc.mjs'); const K = await import('../solana/keeper.mjs'); const md = await import('../solana/modes.mjs'); const { getAccount, getAssociatedTokenAddressSync, TOKEN_PROGRAM_ID, TOKEN_2022_PROGRAM_ID } = await import('@solana/spl-token'); const { PublicKey } = await import('@solana/web3.js');
const platform = D.platformKeypair(); const conn = B.basketConnection(); const SOL = 'So11111111111111111111111111111111111111112'; const payMint = String(opt('pay') || 'USDC').toUpperCase() === 'SOL' ? SOL : D.USDC_MINT; const payDec = payMint === SOL ? 9 : 6;
const money = v => `$${Number(v || 0).toFixed(2)}`; const ui = (raw, d) => (Number(raw) / 10 ** d).toFixed(6);
// 1. every asset any basket ledger owes or holds, with its meta
const ledgerMeta = new Map(); const mints = new Set();
for (const pool of B.listBasketPools()) { const S = B.readBasketState(pool); for (const m of [...Object.keys(S.vault || {}), ...Object.keys(S.boost || {}), ...Object.keys(S.vaultShort || {}), ...Object.values(S.owed || {}).flatMap(o => Object.keys(o || {}))]) { mints.add(m); if (S.meta?.[m]?.decimals >= 0 && !ledgerMeta.has(m)) ledgerMeta.set(m, S.meta[m]); } }
const programOf = m => (m === TOKEN_2022_PROGRAM_ID.toBase58() ? TOKEN_2022_PROGRAM_ID : m === TOKEN_PROGRAM_ID.toBase58() ? TOKEN_PROGRAM_ID : null);
const metas = {}; for (const m of mints) { const lm = ledgerMeta.get(m); if (lm && programOf(lm.program)) { metas[m] = { ticker: lm.ticker || B.tickerOf(m), decimals: Number(lm.decimals), program: programOf(lm.program) }; continue; } try { metas[m] = await B.assetMeta(m); } catch { console.log(`  ${B.tickerOf(m)}: no metadata, skipped`); } }
let prices = new Map(); try { prices = await D.jupiterUsdPrices([...Object.keys(metas), payMint]); } catch {}
const balanceOf = async (m, meta) => { try { return (await getAccount(conn, getAssociatedTokenAddressSync(new PublicKey(m), platform.publicKey, false, meta.program), 'confirmed', meta.program)).amount; } catch { return 0n; } };
// 2. the plan: a flat amount of everything (default), only what is missing, or the deficit
const rows = [];
for (const [m, meta] of Object.entries(metas)) { if (only.size && !only.has(String(meta.ticker).toUpperCase())) continue; const price = prices.get(m) || 0; const bal = await balanceOf(m, meta); const haveUsd = Number(bal) / 10 ** meta.decimals * price;
  if (deficitMode) { const owed = await K.obligationsRaw(m, meta.decimals); if (bal >= owed) continue; const deficit = owed - bal; const buyRaw = deficit + deficit * BigInt(Math.round(margin * 10_000)) / 10_000n; rows.push({ mint: m, meta, bal, haveUsd, price, usd: Number(buyRaw) / 10 ** meta.decimals * price, note: `deficit ${ui(deficit, meta.decimals)}` }); }
  else { if (missingOnly && haveUsd >= 0.5) continue; rows.push({ mint: m, meta, bal, haveUsd, price, usd: each, note: haveUsd < 0.5 ? 'none in the wallet' : `holds ≈ ${money(haveUsd)}` }); } }
rows.sort((a, b) => (deficitMode ? b.usd - a.usd : a.haveUsd - b.haveUsd)); /* the emptiest first: a claim of an asset the wallet has none of is the one that fails */
if (!rows.length) { console.log(`nothing to buy${only.size ? ` (of ${[...only].join(', ')})` : ''}${missingOnly ? ': the wallet holds some of every asset' : ''}`); process.exit(0); }
const payPrice = payMint === SOL ? (prices.get(SOL) || 0) : 1; let payBal = 0n; try { payBal = payMint === SOL ? BigInt(await conn.getBalance(platform.publicKey)) : (await getAccount(conn, getAssociatedTokenAddressSync(new PublicKey(payMint), platform.publicKey, false, TOKEN_PROGRAM_ID), 'confirmed', TOKEN_PROGRAM_ID)).amount; } catch { payBal = 0n; }
const payUsd = Number(payBal) / 10 ** payDec * payPrice; const total = rows.reduce((a, r) => a + (r.price > 0 ? r.usd : 0), 0);
console.log(`platform wallet ${platform.publicKey.toBase58()} · ${rows.length} asset${rows.length === 1 ? '' : 's'} · ${deficitMode ? 'the shortfall, +2%' : `${money(each)} of each`} · paying with ${payMint === SOL ? 'SOL' : 'USDC'} (${money(payUsd)} in the wallet) · ${go ? 'BUYING' : 'dry run'}\n`);
console.log(`${'asset'.padEnd(8)} ${'wallet'.padStart(14)} ${'≈ held'.padStart(10)} ${'buy ≈ usd'.padStart(10)}  note`);
for (const r of rows) console.log(`${r.meta.ticker.padEnd(8)} ${ui(r.bal, r.meta.decimals).padStart(14)} ${money(r.haveUsd).padStart(10)} ${(r.price > 0 ? money(r.usd) : 'no price').padStart(10)}  ${r.note}`);
console.log(`\ntotal ≈ ${money(total)}${maxUsd > 0 ? ` · this run capped at ${money(maxUsd)}` : ''}${total > payUsd ? ` · the wallet covers ${money(payUsd)} of it: the rest is skipped, run again after topping up` : ''}`);
if (!go) { console.log('\nAdd --go to buy. One Jupiter swap per asset; an asset that fails (no route, no price, USDC out) is skipped and the next one is bought.'); process.exit(0); }
if (!(payPrice > 0)) { console.log('✗ no price for the pay token; refusing to size the buys'); process.exit(2); }
let spent = 0, bought = 0, done = 0, skipped = 0;
for (const r of rows) { if (!(r.price > 0)) { console.log(`  ${r.meta.ticker}: no price, skipped`); skipped++; continue; }
  const usd = r.usd; if (maxUsd > 0 && spent + usd > maxUsd) { console.log(`  ${r.meta.ticker}: ${money(usd)} would pass the ${money(maxUsd)} cap (spent ${money(spent)}), skipped`); skipped++; continue; }
  const payRaw = BigInt(Math.ceil(usd / payPrice * 10 ** payDec)); if (payRaw > payBal) { console.log(`  ${r.meta.ticker}: needs ${ui(payRaw, payDec)} to pay, the wallet has ${ui(payBal, payDec)}; skipped`); skipped++; continue; }
  process.stdout.write(`  ${r.meta.ticker}: buying ≈ ${money(usd)} … `);
  try { const s = await md.swapResilient({ inputMint: payMint, outputMint: r.mint, amountRaw: payRaw, platform, slippageBps: B.BASKET.slippageBps, maxImpactPct: B.BASKET.maxImpactPct }); spent += usd; payBal -= payRaw; const after = await balanceOf(r.mint, r.meta); const got = after > r.bal ? after - r.bal : 0n; bought += Number(got) / 10 ** r.meta.decimals * r.price; done++; console.log(`got ${ui(got, r.meta.decimals)} · ${String(s?.sig || s?.signature || s || '').slice(0, 20)}…`); }
  catch (e) { skipped++; console.log(`✗ ${String(e?.message || e).slice(0, 140)} · skipped`); } }
console.log(`\n${done ? '✅' : '✗'} ${done} bought, ${skipped} skipped · spent ≈ ${money(spent)}, received ≈ ${money(bought)} of stock. Claims and pushes take from the vault as it stands; npm run basket:vault shows it.`);
