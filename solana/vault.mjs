// Ember Vault: what the platform wallet holds - the 20% side of every fee, in every pair token, plus anything parked for modules.
// Reads token accounts (SPL + Token-2022) of the keeper wallet, prices them via Jupiter, resolves symbols/logos from our own
// launches first and Jupiter's token list second. Excludes MET (the platform's own pair token stays out of the vault view).
import { PublicKey, LAMPORTS_PER_SOL } from '@solana/web3.js';
import { TOKEN_PROGRAM_ID, TOKEN_2022_PROGRAM_ID } from '@solana/spl-token';
import path from 'node:path';
import { solanaConnection, platformPubkey, jupiterUsdPrices, jupiterToken, listLaunches, loadQuoteRegistry, listMarkets, SOL_MINT_ADDRESS } from './dbc.mjs';
import { atomicWrite, readJsonSafe } from './fsutil.mjs';
import { vaultIntervalMs } from './workload.mjs';

export const VAULT_EXCLUDE = new Set(String(process.env.SOLANA_VAULT_EXCLUDE || 'METvsvVRapdj9cFLzq4Tr43xK4tAjQfwX76z3n6mWQL').split(',').map(s => s.trim()).filter(Boolean));
const MIN_USD = Number(process.env.SOLANA_VAULT_MIN_USD || 1);
const snapFile = () => path.resolve(process.env.SOLANA_VAULT_SNAPSHOT || path.join(path.dirname(path.resolve(process.env.SOLANA_LAUNCHES_FILE || '.data/solana-launches.json')), 'solana-vault-snapshot.json'));
let cache = { at: 0, v: null }, inflight = null, loaded = false;
function loadSnap() { if (loaded) return; loaded = true; const s = readJsonSafe(snapFile(), null); if (s?.holdings) cache = { at: 0, v: { ...s, stale: true } }; }
/** Last computed vault snapshot, instantly (stale-while-revalidate). `null` only before the very first computation. */
export function vaultSnapshot() { loadSnap(); if (!inflight && Date.now() - cache.at >= vaultIntervalMs()) void refreshVault().catch(() => {}); return cache.v; }
/** Recompute: balances → one batched price call → filter ≥ $1 → resolve names/logos (own launches, registry, Jupiter for the rest). */
export async function refreshVaultIfStale() {
  loadSnap();
  if (inflight) return inflight;
  if (cache.at && Date.now() - cache.at < vaultIntervalMs()) return cache.v;
  return refreshVault();
}
export async function refreshVault() {
  if (inflight) return inflight;
  inflight = (async () => {
    const conn = solanaConnection(); const owner = platformPubkey();
    const [lamports, spl, t22] = await Promise.all([conn.getBalance(owner), conn.getParsedTokenAccountsByOwner(owner, { programId: TOKEN_PROGRAM_ID }).catch(() => ({ value: [] })), conn.getParsedTokenAccountsByOwner(owner, { programId: TOKEN_2022_PROGRAM_ID }).catch(() => ({ value: [] }))]);
    const byMint = new Map(); for (const a of [...spl.value, ...t22.value]) { const i = a.account.data.parsed?.info; if (!i?.mint) continue; const ui = Number(i.tokenAmount?.uiAmount || 0); if (ui > 0) byMint.set(i.mint, (byMint.get(i.mint) || 0) + ui); }
    byMint.set(SOL_MINT_ADDRESS, lamports / LAMPORTS_PER_SOL);
    for (const m of VAULT_EXCLUDE) byMint.delete(m);
    // Prices. The wallet holds ~1,600 mints (airdrop dust included); pricing them one chunk at a time on a rate-limited public API
    // silently dropped real holdings. Order: (1) Helius DAS gives balance + USD price for every fungible in a page or two;
    // (2) prices the site already knows (pair tokens, launched coins); (3) Jupiter for a bounded tail of unknown mints.
    const prices = new Map(); const known = new Set([SOL_MINT_ADDRESS, ...loadQuoteRegistry().quotes.map(q => q.mint), ...listLaunches().map(l => l.mint)]);
    const heliusKey = (() => { const k = String(process.env.HELIUS_API_KEY || '').trim(); if (k) return k; for (const u of [String(process.env.SOLANA_RPC_URL || ''), ...String(process.env.SOLANA_RPC_URLS || '').split(',').map(x => x.split('|')[0])]) { try { if (/helius/i.test(u)) { const v = new URL(u.trim()).searchParams.get('api-key'); if (v) return v; } } catch {} } return ''; })();
    if (heliusKey) { try { for (let page = 1; page <= 5; page++) { const r = await fetch(`https://mainnet.helius-rpc.com/?api-key=${heliusKey}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 'v', method: 'getAssetsByOwner', params: { ownerAddress: owner.toBase58(), page, limit: 1000, displayOptions: { showFungible: true, showNativeBalance: true, showZeroBalance: false } } }), signal: AbortSignal.timeout(20_000) }); const j = await r.json(); const items = j.result?.items || []; for (const it of items) { const ti = it.token_info; if (!ti || !it.id) continue; const bal = Number(ti.balance || 0) / 10 ** Number(ti.decimals || 0); const px = Number(ti.price_info?.price_per_token || 0); if (bal > 0 && !byMint.has(it.id)) byMint.set(it.id, bal); if (px > 0) prices.set(it.id, px); } if (page === 1 && j.result?.nativeBalance?.price_per_sol) prices.set(SOL_MINT_ADDRESS, Number(j.result.nativeBalance.price_per_sol)); if (items.length < 1000) break; } } catch {} }
    try { const rows0 = await listMarkets(); for (const r of rows0) { if (r.quoteMint && r.quoteUsd > 0 && !prices.has(r.quoteMint)) prices.set(r.quoteMint, r.quoteUsd); if (r.mint && r.priceUsd > 0 && !prices.has(r.mint)) prices.set(r.mint, r.priceUsd); } } catch {}
    const unpriced = [...byMint.keys()].filter(m => !prices.has(m)); const tail = [...unpriced.filter(m => known.has(m)), ...unpriced.filter(m => !known.has(m))].slice(0, 150);
    if (tail.length) { try { const jp = await jupiterUsdPrices(tail); for (const [m, p] of jp) if (p > 0) prices.set(m, p); } catch {} }
    for (const m of VAULT_EXCLUDE) byMint.delete(m);
    const launches = listLaunches(); const quotes = loadQuoteRegistry().quotes; const rows = [];
    for (const [mint, amount] of byMint) { const price = prices.get(mint) || 0; const usd = amount * price; if (usd < MIN_USD) continue; const own = launches.find(l => l.mint === mint); const q = quotes.find(x => x.mint === mint); rows.push({ mint, amount, price, usd, symbol: own?.symbol || q?.ticker || '', name: own?.name || q?.name || '', image: own?.image || q?.icon || (mint === SOL_MINT_ADDRESS ? '/quote-logos/sol.svg' : ''), kind: own ? 'launched' : q ? (q.group === 'base' ? 'base' : 'pair') : mint === SOL_MINT_ADDRESS ? 'base' : 'other', route: own ? `/t/${own.mint}` : '' }); }
    rows.sort((a, b) => b.usd - a.usd);
    for (const r of rows.slice(0, 60)) if (!r.symbol) { const jt = await jupiterToken(r.mint).catch(() => null); r.symbol = jt?.symbol || r.mint.slice(0, 4); r.name = jt?.name || ''; r.image = r.image || jt?.icon || ''; }
    for (const r of rows) if (!r.symbol) r.symbol = r.mint.slice(0, 4);
    const v = { wallet: owner.toBase58(), totalUsd: rows.reduce((a, r) => a + r.usd, 0), count: rows.length, holdings: rows, at: Math.floor(Date.now() / 1000), minUsd: MIN_USD };
    cache = { at: Date.now(), v }; try { atomicWrite(snapFile(), JSON.stringify(v)); } catch {} return v;
  })().finally(() => { inflight = null; });
  return inflight;
}
/** Compatibility wrapper: waits for the first computation, serves the snapshot afterwards. */
export async function vaultHoldings({ refresh = false } = {}) { loadSnap(); if (refresh || !cache.v) return refreshVault(); return vaultSnapshot(); }
