// 🏛 PreStocks (ui.136): tokenized pre-IPO shares on Solana (Anthropic, SpaceX, OpenAI, Anduril, Kalshi, Neuralink, Polymarket, xAI, Figure AI)
// as pair tokens. The issuer's public metrics feed lists every PreStock with its mint, price and holder count; Jupiter's token search gives the
// name, logo, decimals and program. The registration script (npm run solana:prestocks) merges the two, verifies each mint against the DBC
// rules on chain (Token-2022 is fine without a badge unless the mint carries a transfer hook) and writes them to the pair registry under
// provider "PreStocks", so the pairs page shows them on their own tab with the issuer's mark. A feed that is down falls back to the list below.
export const PRESTOCKS_METRICS_URL = String(process.env.PRESTOCKS_METRICS_URL || 'https://prestocks.com/api/metrics');
export const PRESTOCKS_BRAND_LOGO = 'https://prestocks.com/ui/brand-logos/prestocks-logo.svg';
export const PRESTOCKS_PROVIDER = 'PreStocks';
/** The PreStocks known on 2026-09-28 (mint, symbol, company): the fallback when the feed cannot be read, never the only source. */
/* ui.280: SpaceX and xAI left the list (the issuer no longer carries them as pre-IPO); their rows are kept off by `npm run solana:pair-off -- SPACEX XAI` */
export const KNOWN_PRESTOCKS = [
  { symbol: 'ANDURIL', mint: 'PresTj4Yc2bAR197Er7wz4UUKSfqt6FryBEdAriBoQB', company: 'Anduril' },
  { symbol: 'ANTHROPIC', mint: 'Pren1FvFX6J3E4kXhJuCiAD5aDmGEb7qJRncwA8Lkhw', company: 'Anthropic' },
  { symbol: 'FIGUREAI', mint: 'PreZad18qfPtbxNpMtMuAuX2zVpvkEU8DnJx56faCWd', company: 'Figure AI' },
  { symbol: 'KALSHI', mint: 'PreLWGkkeqG1s4HEfFZSy9moCrJ7btsHuUtfcCeoRua', company: 'Kalshi' },
  { symbol: 'NEURALINK', mint: 'PrekqLJvJ3qVdXmBGDiexvwUTF4rLFDa6HWS4HJbw9S', company: 'Neuralink' },
  { symbol: 'OPENAI', mint: 'PreweJYECqtQwBtpxHL171nL2K6umo692gTm7Q3rpgF', company: 'OpenAI' },
  { symbol: 'POLYMARKET', mint: 'Pre8AREmFPtoJFT8mQSXQLh56cwJmM7CFDRuoGBZiUP', company: 'Polymarket' },
  { symbol: 'OURA', mint: 'Pre9atBqkocK1QngFy7Q7zvyQictEFpXdLi6bZ2qnYy', company: 'Oura' }, /* ui.257: on the issuer's board since October 2026 */
];
/** ui.257 · Tessera: a second issuer of tokenized pre-IPO shares on Solana. No public metrics feed is read yet: the three mints below are registered from
 *  Jupiter's token details (name, logo, decimals, program) and the chain (the transfer-fee state that decides whether a curve can open on them before or
 *  after DBC 0.2.2). The symbols here are placeholders until Jupiter answers; the mint is what matters. */
export const TESSERA_PROVIDER = 'Tessera';
export const KNOWN_TESSERA = [
  { symbol: 'TSPX', mint: 'TSPXcLV76s6V2zDiZQ18kBfcbnjaE2ZzNT3ga2Pd99v', company: '' },
  { symbol: 'TKLS', mint: 'TKLSidmLVt3cqGaaodG8tyRzoANfQwoh67AccjmubeZ', company: '' },
  { symbol: 'OPAI', mint: 'oPAiAikWTaFj9RYoRFD35ccfwhnMcB3ThgBZRHSkjTZ', company: '' },
];
export const isTessera = q => /^tessera$/i.test(String(q?.provider || '')) || KNOWN_TESSERA.some(k => k.mint === String(q?.mint || ''));
/** A pre-IPO pair of either issuer (what the IPO Bell module runs on and the Pre-IPO tab lists). Pure. */
export const isPreIpo = q => isPreStock(q) || isTessera(q);
/** Jupiter's details for every Tessera mint, merged with the fallback list: one row per mint, like mergePreStocks. */
export function mergeTessera(jupiterByMint = new Map()) {
  return KNOWN_TESSERA.map(k => { const j = jupiterByMint.get(k.mint) || null; const ticker = String(j?.symbol || k.symbol).toUpperCase(); const company = k.company || String(j?.name || ticker).replace(/\s*Tessera\s*$/i, '').trim() || ticker;
    return { mint: k.mint, ticker, name: j?.name || `${company} Tessera`, company, icon: j?.icon || '', usdPrice: j?.usdPrice || 0, holders: j?.holders || 0, liquidityUsd: j?.liquidityUsd || 0, decimals: Number.isFinite(j?.decimals) ? j.decimals : undefined, tokenProgram: j?.tokenProgram || '' }; });
}
/** The registry row for a Tessera mint (provider Tessera, group stock). Pure. */
export function tesseraRow(p, v) { return { ...preStockRow(p, v), provider: TESSERA_PROVIDER, name: p.name }; }
/** The issuer's own logo for a symbol (what Jupiter lists for these tokens). Pure. */
export const preStockLogo = symbol => `https://www.prestocks.com/logos/${String(symbol || '').toLowerCase()}.png`;
/** A registry row (or a market's quote) that is a PreStock: the provider says so, or a "Pre…" vanity mint with the issuer in its name. Pure. */
export const isPreStock = q => /^prestocks?$/i.test(String(q?.provider || '')) || (/^Pre[1-9A-HJ-NP-Za-km-z]{28,}$/.test(String(q?.mint || '')) && /prestock/i.test(String(q?.name || '')));

const getJson = async (url, fetchImpl) => { const r = await fetchImpl(url, { headers: { accept: 'application/json', 'user-agent': 'Mozilla/5.0 (compatible; Ember/1.0)' }, signal: AbortSignal.timeout(15_000) }); if (!r.ok) throw new Error(`HTTP ${r.status}`); return r.json(); };
/** The issuer's metrics feed: [{ symbol, mint, usdPrice, holders, marketCapUsd, supply, volumeUsd }]. Throws when it cannot be read. */
export async function fetchPreStockMetrics({ fetchImpl = fetch, url = PRESTOCKS_METRICS_URL } = {}) {
  const body = await getJson(url, fetchImpl); const rows = Array.isArray(body?.metrics) ? body.metrics : [];
  return rows.filter(m => m && m.splMint && m.symbol).map(m => ({ symbol: String(m.symbol).toUpperCase(), mint: String(m.splMint), usdPrice: Number(m.tokenPrice) || 0, holders: Number(m.holderCount) || 0, marketCapUsd: Number(m.marketCapUSD) || 0, supply: Number(m.circulatingSupply) || 0, volumeUsd: Number(m.cumulativeVolumeUSD) || 0 }));
}
/** Jupiter's token search for one mint (name, icon, decimals, program, price, liquidity, holders). Null when it does not answer. */
export async function fetchJupiterToken(mint, { fetchImpl = fetch } = {}) {
  for (const url of [`https://datapi.jup.ag/v2/search?query=${mint}&tokenExactCaseInsensitive=false&tokenVerified=false&includeStocks=true`, `https://lite-api.jup.ag/tokens/v2/search?query=${mint}`]) {
    try { const b = await getJson(url, fetchImpl); const list = Array.isArray(b) ? b : Array.isArray(b?.results) ? b.results : Array.isArray(b?.tokens) ? b.tokens : []; const hit = list.map(x => x?.token || x).find(t => t && (t.id || t.address) === mint); if (hit) return { name: String(hit.name || ''), symbol: String(hit.symbol || ''), icon: String(hit.icon || ''), decimals: Number(hit.decimals), tokenProgram: String(hit.tokenProgram || ''), usdPrice: Number(hit.usdPrice) || 0, liquidityUsd: Number(hit.liquidity) || 0, holders: Number(hit.holderCount) || 0, website: String(hit.website || '') }; } catch {}
  }
  return null;
}
/** Merge the feed (or the fallback list) with Jupiter's details into one row per PreStock. Pure over the two inputs. */
export function mergePreStocks(metrics, jupiterByMint = new Map()) {
  const seed = new Map(KNOWN_PRESTOCKS.map(k => [k.mint, k])); const out = [];
  for (const m of metrics.length ? metrics : KNOWN_PRESTOCKS.map(k => ({ symbol: k.symbol, mint: k.mint, usdPrice: 0, holders: 0 }))) {
    const j = jupiterByMint.get(m.mint) || null; const k = seed.get(m.mint); const company = k?.company || String(j?.name || m.symbol).replace(/\s*PreStocks?\s*$/i, '').trim() || m.symbol;
    out.push({ mint: m.mint, ticker: m.symbol, name: j?.name || `${company} PreStocks`, company, icon: j?.icon || preStockLogo(m.symbol), usdPrice: m.usdPrice || j?.usdPrice || 0, holders: m.holders || j?.holders || 0, liquidityUsd: j?.liquidityUsd || 0, decimals: Number.isFinite(j?.decimals) ? j.decimals : undefined, tokenProgram: j?.tokenProgram || '', website: j?.website || `https://www.prestocks.com/${company.toLowerCase().replace(/[^a-z0-9]+/g, '')}`, marketCapUsd: m.marketCapUsd || 0 });
  }
  return out;
}
/** The registry row for a merged PreStock and its on-chain verification (verifyQuoteMint's answer). Pure. */
export function preStockRow(p, v) {
  return { mint: p.mint, ticker: p.ticker, name: p.name, decimals: v.decimals, usdPrice: p.usdPrice > 0 ? p.usdPrice : v.usdPrice, refAt: Math.floor(Date.now() / 1000), tokenProgram: v.tokenProgram, tokenBadge: v.tokenBadge, transferFeeBps: v.transferFeeBps || 0, transferFeeAuthority: v.transferFeeAuthority || 'none', needsConfig2: Boolean(v.needsConfig2), hasBadge: Boolean(v.hasBadge), engine: 'dbc', engines: ['dbc'], icon: p.icon, provider: PRESTOCKS_PROVIDER, group: 'stock', kind: 'stock', underlying: p.company, holders: p.holders || undefined, liquidityUsd: p.liquidityUsd || undefined, website: p.website, enabled: true };
}
