// 🅧 ui.329 · RESERVE ENGINE (the `reserve` module, opt-in through SOLANA_MODES_ALLOWED): a coin backed by up to five tokenized stocks, redeemable by burning.
// Every module slot the keeper claims the pool's fees as usual; `holdersBps` of the module side (default 100%) buys EQUAL slices of each reserve asset through
// Jupiter from the pair token and the bought amounts are added to the pool's reserve ledger; the rest of the module side goes to the creator wallet. The stocks
// sit in the PLATFORM wallet's token accounts (every held position lives on the keeper wallet), and every pool's ledger is an obligation: the treasury sweep,
// the basket pushes and the boosts never spend a reserve (keeper.obligationsBreakdown, basket.vaultHave).
// Redemption: a holder burns N coins and receives N / circulating of every asset in the reserve, where circulating = the mint's supply minus what the DBC pool,
// the DAMM v2 pool and the platform wallet hold. The site prepares ONE transaction the holder pays for: the holder's token accounts, the burn (owner authority),
// then the transfers from the platform's accounts (platform authority). The platform's signature is never handed out: the server keeps the message hash and
// the amounts in flight, and on submit co-signs only a transaction whose message is byte for byte the one it prepared and that the owner has already signed.
// State: .data/solana-reserve/<pool>.json { reserve: { [mint]: raw }, rounds, boughtUsd, redeemedUsd, redemptions: [...], lastRunAt, lastError }.
import fs from 'node:fs';
import path from 'node:path';
import { createHash, randomBytes } from 'node:crypto';
import nacl from 'tweetnacl';
import bs58 from 'bs58';
import { PublicKey, Transaction, Message } from '@solana/web3.js';
import { getAssociatedTokenAddressSync, createAssociatedTokenAccountIdempotentInstruction, createTransferCheckedInstruction, createBurnCheckedInstruction, getAccount, TOKEN_PROGRAM_ID, TOKEN_2022_PROGRAM_ID } from '@solana/spl-token';
import { solanaConnection, platformKeypair, platformPubkey, jupiterUsdPrice, jupiterUsdPrices, loadQuoteRegistry, listLaunches, poolState, tokenProgramFor, sendRaw, SOLANA_ECON } from './dbc.mjs';
import { assetMeta, assetLogo, tickerOf, probeTradable, markUntradable } from './basket.mjs';
import { recordPayout, recordWalletPayouts } from './ledger.mjs';
import { atomicWrite, readJsonSafe } from './fsutil.mjs';
import { emit } from './events.mjs';

export const RESERVE = {
  maxAssets: 5,
  minUsd: Number(process.env.SOLANA_RESERVE_MIN_USD || 10),                       // a round needs this much in the pot ...
  minPerAssetUsd: Number(process.env.SOLANA_RESERVE_MIN_PER_ASSET_USD || 1),      // ... and this much per asset (a 5-asset reserve waits for $10 either way)
  get minRedeemUsd() { return Math.max(0, Number(process.env.SOLANA_RESERVE_MIN_REDEEM_USD ?? 1) || 0); }, // a redemption under this is refused
  slippageBps: Number(process.env.SOLANA_RESERVE_SLIPPAGE_BPS || 300),
  maxImpactPct: Number(process.env.SOLANA_RESERVE_MAX_IMPACT_PCT || 3),           // a buy whose quote shows more impact is refused, the slice carried
  pendingTtlSec: 90,                                                              // a prepared redemption holds its outs this long
  providerRe: /xstocks|prestocks|ondo|tessera|backpack|trado|shift/i,
};
const b58 = v => (v && v.toBase58 ? v.toBase58() : String(v || ''));
const isStockQuote = q => q && (q.group === 'stock' || q.group === 'stocks' || RESERVE.providerRe.test(String(q.provider || '')));

// ---------------------------------------------------------------- the launch form
/** 1 to 5 distinct mints, each a tokenized stock on the pair list; `holdersBps` is the share of the module side that goes into the reserve (10% to 100%, default 100%). Pure over the registry. */
export function normalizeReserve(input, { quotes = null } = {}) {
  const errors = []; const reg = quotes || (() => { try { return loadQuoteRegistry().quotes; } catch { return []; } })();
  const raw = Array.isArray(input?.reserveAssets) ? input.reserveAssets : String(input?.reserveAssets || '').split(',');
  const assets = [...new Set(raw.map(s => String(s || '').trim()).filter(Boolean))];
  const bad = assets.filter(m => !isStockQuote(reg.find(q => q.mint === m && q.enabled !== false)));
  if (!assets.length || assets.length > RESERVE.maxAssets || bad.length) errors.push(`reserve assets must be tokenized stocks from the pair list (up to ${RESERVE.maxAssets})`);
  const bps = Math.round(Number(input?.holdersBps ?? 10_000)); if (!(bps >= 1000 && bps <= 10_000)) errors.push('holdersBps must be between 1000 (10%) and 10000 (100%): the share of the module side that goes into the reserve');
  return { reserveAssets: assets, holdersBps: Math.min(10_000, Math.max(1000, bps || 10_000)), errors };
}

// ---------------------------------------------------------------- the per-pool ledger
const dir = () => path.resolve(process.env.SOLANA_RESERVE_DIR || path.join(path.dirname(path.resolve(process.env.SOLANA_LAUNCHES_FILE || '.data/solana-launches.json')), 'solana-reserve'));
const fileOf = pool => path.join(dir(), `${pool}.json`);
export const emptyReserveState = () => ({ reserve: {}, rounds: 0, boughtUsd: 0, redeemedUsd: 0, redemptions: [], lastRunAt: 0, lastError: '', meta: {}, lastPrices: {}, lastValuedAt: 0, lastCirculatingRaw: '0', lastSupplyRaw: '0', roundLog: [], unsettled: [] });
const stateMem = new Map(); const stateMtime = pool => { try { return fs.statSync(fileOf(pool)).mtimeMs; } catch { return 0; } };
export function readReserveState(pool) { const mt = stateMtime(pool); const hit = stateMem.get(pool); if (hit && hit.mtime === mt && mt) return hit.state; const s = readJsonSafe(fileOf(pool), null); const state = s && typeof s === 'object' ? { ...emptyReserveState(), ...s } : emptyReserveState(); if (mt) stateMem.set(pool, { mtime: mt, state }); return state; }
export function writeReserveState(pool, s) { fs.mkdirSync(dir(), { recursive: true }); atomicWrite(fileOf(pool), JSON.stringify(s)); stateMem.set(pool, { mtime: stateMtime(pool), state: s }); }
export function listReservePools() { try { return fs.readdirSync(dir()).filter(f => f.endsWith('.json')).map(f => f.slice(0, -5)); } catch { return []; } }
const locks = new Map();
/** One writer per pool at a time inside this process (a keeper round and a redemption from the site can overlap). */
export async function withReserve(pool, fn) { const prev = locks.get(pool) || Promise.resolve(); let release; const next = new Promise(r => { release = r; }); locks.set(pool, prev.then(() => next)); await prev; try { return await fn(); } finally { release(); if (locks.get(pool) === next) locks.delete(pool); } }
const add = (obj, k, raw) => { obj[k] = (BigInt(obj[k] || '0') + raw).toString(); };
const sub = (obj, k, raw) => { const v = BigInt(obj[k] || '0') - raw; obj[k] = (v > 0n ? v : 0n).toString(); };
/** Every pool's reserve holdings, mint → raw: what the platform wallet holds for redeemers and nobody else may spend. */
export function reserveTotals() { const out = new Map(); for (const pool of listReservePools()) { const S = readReserveState(pool); for (const [m, raw] of Object.entries(S.reserve || {})) if (BigInt(raw || '0') > 0n) out.set(m, (out.get(m) || 0n) + BigInt(raw)); } return out; }
export const reserveHeldRaw = mint => reserveTotals().get(String(mint)) || 0n;

// ---------------------------------------------------------------- redemptions in flight (this process; a hold lives pendingTtlSec)
const pendingRedeems = new Map(); /* redeemId → { pool, owner, hash, outs: { [mint]: raw string }, amountRaw, usd, expiresAt, lastValidBlockHeight, submitting } */
export const _pendingForTest = () => pendingRedeems;
function sweepPending(now) { for (const [id, p] of pendingRedeems) if (!p.submitting && p.expiresAt <= now) pendingRedeems.delete(id); }
/** What prepared, unsettled redemptions already claim of one asset of one pool. */
export function inflightRaw(pool, mint, now = Math.floor(Date.now() / 1000)) { sweepPending(now); let raw = 0n; for (const p of pendingRedeems.values()) if (p.pool === pool && p.outs[mint]) raw += BigInt(p.outs[mint]); return raw; }
/** The ledger minus the holds: what a new redemption may still take of an asset. */
export function availableRaw(S, pool, mint, now) { const held = BigInt(S.reserve?.[mint] || '0') - inflightRaw(pool, mint, now); return held > 0n ? held : 0n; }

// ---------------------------------------------------------------- chain touch points, injectable (the suite runs every path offline)
export function realDeps() {
  return {
    platform: () => platformKeypair(), platformPk: () => platformPubkey(),
    quotePrice: mint => jupiterUsdPrice(mint), prices: mints => jupiterUsdPrices(mints), meta: mint => assetMeta(mint), probe: mint => probeTradable(mint), markUntradable: (mint, error) => markUntradable(mint, error),
    swap: async args => (await import('./modes.mjs')).swapResilient(args),
    balanceOf: async (mint, owner, program) => { try { return (await getAccount(solanaConnection(), getAssociatedTokenAddressSync(new PublicKey(mint), new PublicKey(owner), true, program), 'confirmed', program)).amount; } catch (e) { if (/TokenAccountNotFound|could not find account|Invalid param: could not find/i.test(`${e?.name} ${e?.message}`)) return 0n; throw e; } },
    supply: async mint => BigInt((await solanaConnection().getTokenSupply(new PublicKey(mint), 'confirmed')).value.amount),
    tokenAccountBalance: async acct => { try { return BigInt((await solanaConnection().getTokenAccountBalance(new PublicKey(acct), 'confirmed')).value.amount); } catch { return 0n; } },
    poolState: (pool, config) => poolState(pool, config, { maxAgeMs: 10_000 }),
    dammPool: async l => (await import('./damm.mjs')).dammPool(l),
    mintProgram: mint => tokenProgramFor(mint),
    blockhash: () => solanaConnection().getLatestBlockhash('confirmed'),
    sendRaw: (bytes, opts) => sendRaw(bytes, opts),
    statuses: async sigs => (await solanaConnection().getSignatureStatuses(sigs, { searchTransactionHistory: true })).value,
    recordPayout: row => recordPayout(row), recordWalletPayouts: rows => recordWalletPayouts(rows), emit: e => emit(e),
    launchOf: pool => listLaunches().find(x => x.pool === pool) || null,
    now: () => Math.floor(Date.now() / 1000), nowMs: () => Date.now(),
  };
}
const withDeps = d => ({ ...realDeps(), ...(d || {}) });
const routingError = msg => /no route|not tradable|COULD_NOT_FIND_ANY_ROUTE|TOKEN_NOT_TRADABLE|no quote/i.test(String(msg || ''));

// ---------------------------------------------------------------- circulating supply (what a redemption is a share of)
const circCache = new Map();
/** The coins that can be redeemed: the mint's supply minus the DBC pool's base vault (the curve's unsold coins and the leftover), minus the DAMM v2 pool's base vault
 *  once graduated, minus the platform wallet's own balance (coins bought for a burn, never redeemable). Raw BigInts, cached 10 s. */
export async function circulatingRaw(l, deps = {}, { maxAgeMs = 10_000 } = {}) {
  const D = withDeps(deps); const hit = circCache.get(l.mint); if (hit && D.nowMs() - hit.at < maxAgeMs) return hit.v;
  const supplyRaw = BigInt(await D.supply(l.mint)); let inCurveRaw = 0n, inDammRaw = 0n, platformRaw = 0n;
  try { const st = await D.poolState(l.pool, l.config); const vault = st?.raw?.st?.poolState?.baseVault; inCurveRaw = vault ? await D.tokenAccountBalance(b58(vault)) : BigInt(st?.baseReserve || '0'); } catch {} /* the vault's own balance: after migration the state's baseReserve may lag */
  if (l.engine === 'dlmm' && l.dlmm?.escrow) { try { inCurveRaw += BigInt(await D.balanceOf(l.mint, l.dlmm.escrow, await D.mintProgram(l.mint))); } catch {} } /* 🟣 a coin launched on DLMM Pro: a reserved supply (airdrop, gift, finisher) waits in its escrow until graduation, where a curve kept it in its own vault. Nobody can redeem it from there. */
  if (l.dammPool || l.graduatedAt) { try { const dp = await D.dammPool(l); if (dp) { const vault = b58(dp.state?.tokenAMint) === l.mint ? dp.vaults.base : dp.vaults.quote; inDammRaw = await D.tokenAccountBalance(vault); } } catch {} }
  try { platformRaw = BigInt(await D.balanceOf(l.mint, D.platformPk(), await D.mintProgram(l.mint))); } catch {}
  const circ = supplyRaw - inCurveRaw - inDammRaw - platformRaw; const v = { supplyRaw, inCurveRaw, inDammRaw, platformRaw, circulatingRaw: circ > 0n ? circ : 0n, at: D.now() };
  circCache.set(l.mint, { at: D.nowMs(), v }); return v;
}
export const _resetCirculatingCacheForTest = () => circCache.clear();

// ---------------------------------------------------------------- the round
/** Buy equal slices of every reserve asset with `pendingRaw` of the pair token (already in the platform wallet) and add what was bought to the ledger. An asset with no
 *  price or no Jupiter route sits out and its slice stays in the pot (carried to the round it routes again), so the reserve stays balanced; an asset that IS the pair token takes its slice without a swap.
 *  Returns { action, spentRaw, leftRaw, bought, failed, potUsd }. The module state (pendingRaw, rounds) is the caller's; this writes the reserve ledger. */
export async function runReserveRound(l, pendingRaw, { dry = false, log = () => {}, deps } = {}) {
  const D = withDeps(deps); const platform = D.platform(); const dec = l.quoteDecimals || 9; const usd = await D.quotePrice(l.quoteMint).catch(() => 0); const pending = BigInt(pendingRaw); const potUsd = Number(pending) / 10 ** dec * usd;
  const assets = [...new Set((l.reserveAssets || []).map(String))].slice(0, RESERVE.maxAssets); if (!assets.length) return { action: 'no-assets', reason: 'this coin has no reserve assets', spentRaw: 0n, leftRaw: pending, potUsd };
  const floor = Math.max(RESERVE.minUsd, assets.length * RESERVE.minPerAssetUsd); if (!(pending > 0n) || potUsd < floor) return { action: 'below-minimum', reason: `pot $${potUsd.toFixed(2)} under the $${floor} floor`, spentRaw: 0n, leftRaw: pending, potUsd };
  const metas = {}; for (const a of assets) { try { metas[a] = await D.meta(a); } catch (e) { log(`  🏦 ${l.symbol}: ${a.slice(0, 6)}… unreadable mint, skipped this round · ${String(e?.message || e).slice(0, 80)}`); } }
  let prices = new Map(); try { prices = await D.prices(Object.keys(metas)); } catch {}
  const failed = [], buyable = [];
  for (const a of Object.keys(metas)) { const m = metas[a]; if (a !== l.quoteMint && !(prices.get(a) > 0)) { failed.push({ mint: a, ticker: m.ticker, error: 'no price' }); continue; } if (a !== l.quoteMint) { let t = null; try { t = await D.probe(a); } catch {} if (t && t.ok === false) { failed.push({ mint: a, ticker: m.ticker, error: `no Jupiter route (${t.error || 'not tradable'})` }); continue; } } buyable.push(a); }
  if (!buyable.length) { log(`  🏦 ${l.symbol}: none of the ${assets.length} reserve assets is routable on Jupiter right now, pot carried`); return { action: 'nothing-buyable', reason: failed.map(f => `${f.ticker}: ${f.error}`).join(' · ').slice(0, 200), spentRaw: 0n, leftRaw: pending, failed, potUsd }; }
  if (dry) return { action: 'dry', spentRaw: 0n, leftRaw: pending, potUsd, assets: buyable.length, perAssetUsd: potUsd / assets.length, failed };
  const slice = pending / BigInt(assets.length); /* one equal slice per asset; an asset that sits out keeps its slice in the pot for the round it routes again */ const bought = {}; let spent = 0n;
  for (const a of buyable) { const m = metas[a];
    if (a === l.quoteMint) { bought[a] = { raw: slice, spentRaw: slice, sig: '' }; spent += slice; log(`  🏦 ${l.symbol}: ${Number(slice) / 10 ** dec} ${m.ticker} set aside (the pair token is a reserve asset: no swap)`); continue; }
    const before = await D.balanceOf(a, platform.publicKey, m.program);
    try { const r = await D.swap({ inputMint: l.quoteMint, outputMint: a, amountRaw: slice, platform, slippageBps: RESERVE.slippageBps, maxImpactPct: RESERVE.maxImpactPct }); const after = await D.balanceOf(a, platform.publicKey, m.program); const got = after > before ? after - before : 0n;
      if (r.spentRaw > 0n && got > 0n) { spent += r.spentRaw; bought[a] = { raw: got, spentRaw: r.spentRaw, sig: r.sig }; log(`  🏦 ${l.symbol}: bought ${Number(got) / 10 ** m.decimals} ${m.ticker} for ${Number(r.spentRaw) / 10 ** dec} ${l.quoteTicker} · ${r.sig}`); } else failed.push({ mint: a, ticker: m.ticker, error: r.spentRaw > 0n ? 'spent but nothing arrived' : 'nothing spent' }); }
    catch (e) { const msg = String(e?.message || e); failed.push({ mint: a, ticker: m.ticker, error: msg.slice(0, 100) }); if (routingError(msg)) { try { D.markUntradable(a, msg); } catch {} } log(`  🏦 ${l.symbol}: ${m.ticker} buy failed, slice carried${routingError(msg) ? ', asset paused until it routes again' : ''} · ${msg.slice(0, 100)}`); } }
  const now = D.now();
  await withReserve(l.pool, async () => { const S = readReserveState(l.pool); let boughtUsd = 0;
    for (const [a, b] of Object.entries(bought)) { if (b.raw <= 0n) continue; add(S.reserve, a, b.raw); const m = metas[a]; S.meta[a] = { ticker: m.ticker, decimals: m.decimals, program: m.programId || b58(m.program), icon: m.icon || assetLogo(loadQuoteRegistry().quotes.find(q => q.mint === a), m.ticker) }; const px = a === l.quoteMint ? usd : (prices.get(a) || 0); if (px > 0) { S.lastPrices[a] = px; boughtUsd += Number(b.raw) / 10 ** m.decimals * px; } }
    S.rounds = Number(S.rounds || 0) + (spent > 0n ? 1 : 0); S.boughtUsd = Number(S.boughtUsd || 0) + boughtUsd; S.lastRunAt = now; S.lastError = spent > 0n ? '' : failed.map(f => `${f.ticker}: ${f.error}`).join(' · ').slice(0, 200);
    S.roundLog = [...(S.roundLog || []).slice(-47), { at: now, potRaw: pending.toString(), spentRaw: spent.toString(), potUsd, quoteUsd: usd, bought: Object.fromEntries(Object.entries(bought).map(([a, b]) => [a, { raw: b.raw.toString(), spentRaw: b.spentRaw.toString(), sig: b.sig, ticker: metas[a].ticker }])), failed: failed.map(f => `${f.ticker}: ${f.error}`) }];
    writeReserveState(l.pool, S); });
  if (spent > 0n) { try { D.recordPayout({ mode: 'reserve', pool: l.pool, symbol: l.symbol, quoteMint: l.quoteMint, quoteTicker: l.quoteTicker, quoteDecimals: dec, quoteUsd: usd, kind: 'reserve', amount: Number(spent) / 10 ** dec, paidQuote: Number(spent) / 10 ** dec, assets: Object.keys(bought).length, claimed: 0, signature: Object.values(bought).find(b => b.sig)?.sig || '', at: now, note: `bought ${Object.keys(bought).length} of ${assets.length} reserve assets (${buyable.length} routable)${failed.length ? ` · skipped ${failed.map(f => f.ticker).join(', ')}` : ''}` }); } catch {} try { D.emit({ kind: 'reserve', pool: l.pool, mint: l.mint, symbol: l.symbol, usd: Number(spent) / 10 ** dec * usd, extra: { assets: Object.keys(bought).length } }); } catch {} }
  return { action: spent > 0n ? 'reserve-round' : 'nothing-bought', reason: spent > 0n ? '' : failed.map(f => `${f.ticker}: ${f.error}`).join(' · ').slice(0, 200), spentRaw: spent, leftRaw: pending - spent, bought: Object.fromEntries(Object.entries(bought).map(([a, b]) => [a, b.raw.toString()])), assets: Object.keys(bought).length, failed, potUsd };
}

// ---------------------------------------------------------------- the view, the quote
async function valued(l, S, D, { maxAgeMs = 60_000 } = {}) {
  const mints = [...new Set([...Object.keys(S.reserve || {}), ...(l.reserveAssets || [])])]; let prices = null; try { prices = await D.prices(mints); } catch {}
  const metaOf = async m => { if (S.meta[m]?.decimals !== undefined) return S.meta[m]; try { const x = await D.meta(m); S.meta[m] = { ticker: x.ticker, decimals: x.decimals, program: x.programId || b58(x.program), icon: x.icon || '' }; } catch { S.meta[m] = { ticker: tickerOf(m), decimals: 0, program: '', icon: '' }; } return S.meta[m]; };
  const assets = []; let totalUsd = 0;
  for (const m of mints) { const meta = await metaOf(m); const raw = BigInt(S.reserve?.[m] || '0'); const px = prices?.get?.(m) > 0 ? prices.get(m) : Number(S.lastPrices?.[m] || 0); if (prices?.get?.(m) > 0) S.lastPrices[m] = prices.get(m); const amount = Number(raw) / 10 ** Number(meta.decimals || 0); const usd = amount * px; totalUsd += usd;
    assets.push({ mint: m, ticker: meta.ticker || tickerOf(m), name: loadQuoteRegistryName(m), icon: meta.icon || '', decimals: Number(meta.decimals || 0), raw: raw.toString(), amount, usd }); }
  let circ = null; try { circ = await circulatingRaw(l, D, { maxAgeMs }); S.lastCirculatingRaw = circ.circulatingRaw.toString(); S.lastSupplyRaw = circ.supplyRaw.toString(); } catch {}
  const base = SOLANA_ECON.baseDecimals; const circulatingRaw_ = BigInt(circ ? circ.circulatingRaw : S.lastCirculatingRaw || '0'); const circulating = Number(circulatingRaw_) / 10 ** base; const supply = Number(BigInt(circ ? circ.supplyRaw : S.lastSupplyRaw || '0')) / 10 ** base;
  S.lastValuedAt = D.now();
  return { assets, totalUsd, circulatingRaw: circulatingRaw_, circulating, supply, perTokenUsd: circulating > 0 ? totalUsd / circulating : 0, live: Boolean(circ && prices) };
}
const loadQuoteRegistryName = m => { try { return String(loadQuoteRegistry().quotes.find(q => q.mint === m)?.name || ''); } catch { return ''; } };
/** `GET /api/solana/reserve/:pool`: the reserve as the coin page shows it. */
export async function reserveView(l, deps = {}) {
  const D = withDeps(deps); return withReserve(l.pool, async () => { const S = readReserveState(l.pool); await settleUnsettled(l, S, D).catch(() => {}); const v = await valued(l, S, D); writeReserveState(l.pool, S);
    return { pool: l.pool, mint: l.mint, symbol: l.symbol, assets: v.assets, totalUsd: v.totalUsd, circulating: v.circulating, supply: v.supply, perTokenUsd: v.perTokenUsd, rounds: Number(S.rounds || 0), boughtUsd: Number(S.boughtUsd || 0), redeemedUsd: Number(S.redeemedUsd || 0), redemptions: redemptionsView(S), minRedeemUsd: RESERVE.minRedeemUsd, maxAssets: RESERVE.maxAssets, reserveBps: Number(l.holdersBps || 10_000), lastRunAt: Number(S.lastRunAt || 0), lastError: String(S.lastError || ''), live: v.live }; });
}
export const redemptionsView = (S, n = 20) => [...(S.redemptions || [])].slice(-n).reverse();
/** The market row's `module.reserve` block: backing in USD, per token, the assets, how many redemptions. Cached a minute per pool. */
const summaryCache = new Map();
export async function reserveSummary(l, deps = {}, { maxAgeMs = 60_000 } = {}) {
  const D = withDeps(deps); const hit = summaryCache.get(l.pool); if (hit && D.nowMs() - hit.at < maxAgeMs) return hit.v;
  const S = readReserveState(l.pool); const v = await valued(l, S, D, { maxAgeMs }); try { writeReserveState(l.pool, S); } catch {}
  const out = { totalUsd: v.totalUsd, perTokenUsd: v.perTokenUsd, assets: v.assets.map(a => ({ mint: a.mint, ticker: a.ticker, icon: a.icon })), redemptions: (S.redemptions || []).length, boughtUsd: Number(S.boughtUsd || 0), redeemedUsd: Number(S.redeemedUsd || 0) };
  summaryCache.set(l.pool, { at: D.nowMs(), v: out }); return out;
}
/** The outs for burning `amountRaw` coins: each asset's available ledger (holds excluded) × amount / circulating, floored. Pure given the state and the circulating supply. */
export function redeemOuts(S, pool, amountRaw, circulatingRaw_, now) {
  const amount = BigInt(amountRaw); const circ = BigInt(circulatingRaw_); if (amount <= 0n || circ <= 0n || amount > circ) return null;
  const outs = {}; for (const m of Object.keys(S.reserve || {})) { const avail = availableRaw(S, pool, m, now); const out = avail * amount / circ; if (out > 0n) outs[m] = out.toString(); }
  return outs;
}
/** `GET /api/solana/reserve/:pool/quote?amount=<raw>`. */
export async function reserveQuote(l, amountRaw, deps = {}) {
  const D = withDeps(deps); const S = readReserveState(l.pool); const v = await valued(l, S, D); let amount; try { amount = BigInt(String(amountRaw)); } catch { throw new Error('amount must be a raw integer amount of the coin'); } if (amount <= 0n) throw new Error('amount must be above zero');
  if (!(v.circulatingRaw > 0n)) throw new Error('the circulating supply could not be read right now, try again');
  if (amount > v.circulatingRaw) throw new Error('amount is more than the circulating supply');
  const outs = redeemOuts(S, l.pool, amount, v.circulatingRaw, D.now()) || {}; const rows = []; let usd = 0;
  for (const a of v.assets) { const raw = BigInt(outs[a.mint] || '0'); if (raw <= 0n) continue; const amt = Number(raw) / 10 ** a.decimals; const px = a.amount > 0 ? a.usd / a.amount : 0; rows.push({ mint: a.mint, ticker: a.ticker, decimals: a.decimals, raw: raw.toString(), amount: amt, usd: amt * px }); usd += amt * px; }
  const shareBps = Number(amount * 1_000_000n / v.circulatingRaw) / 100; /* bps with two decimals */
  return { amountRaw: amount.toString(), amount: Number(amount) / 10 ** SOLANA_ECON.baseDecimals, shareBps, outs: rows, usd, minRedeemUsd: RESERVE.minRedeemUsd };
}

// ---------------------------------------------------------------- the wire: a legacy transaction's bytes, split and joined without recompiling
const decodeLength = (b, i0 = 0) => { let n = 0, shift = 0, i = i0; for (;;) { const c = b[i++]; n |= (c & 0x7f) << shift; if ((c & 0x80) === 0) break; shift += 7; } return { n, next: i }; };
const encodeLength = n => { const out = []; let v = n; for (;;) { let e = v & 0x7f; v >>= 7; if (v === 0) { out.push(e); break; } e |= 0x80; out.push(e); } return Buffer.from(out); };
/** The signatures and the message of a serialized legacy transaction, as bytes: `{ sigs: Buffer[], message: Buffer }`. Pure. */
export function splitWire(bytes) { const b = Buffer.from(bytes); const { n, next } = decodeLength(b, 0); const sigs = []; for (let k = 0; k < n; k++) sigs.push(b.subarray(next + 64 * k, next + 64 * (k + 1))); return { sigs, message: b.subarray(next + 64 * n) }; }
/** The wire bytes back from signatures and a message. Pure. */
export function joinWire(sigs, message) { return Buffer.concat([encodeLength(sigs.length), ...sigs.map(s => Buffer.from(s)), Buffer.from(message)]); }
export const messageHash = message => createHash('sha256').update(Buffer.from(message)).digest('hex');
const EMPTY_SIG = Buffer.alloc(64);
/** Check the owner's signature over the message and co-sign it with the platform key; the platform's slot must be empty or already correct. Returns the wire bytes ready to send. Pure given the keys. */
export function cosignWire(bytes, { owner, platform }) {
  const { sigs, message } = splitWire(bytes); const msg = Message.from(message); const n = msg.header.numRequiredSignatures; const keys = msg.accountKeys.slice(0, n).map(k => k.toBase58());
  const oi = keys.indexOf(b58(owner)), pi = keys.indexOf(platform.publicKey.toBase58()); if (oi < 0) throw new Error('the owner is not a signer of this transaction'); if (pi < 0) throw new Error('the platform is not a signer of this transaction');
  if (sigs.length !== n) throw new Error('malformed transaction (signature count)');
  const ownerSig = sigs[oi]; if (!ownerSig || ownerSig.equals(EMPTY_SIG) || !nacl.sign.detached.verify(message, ownerSig, new PublicKey(owner).toBytes())) throw new Error('the owner has not signed this transaction (or the signature does not match the message)');
  const platformSig = Buffer.from(nacl.sign.detached(message, platform.secretKey)); if (!sigs[pi].equals(EMPTY_SIG) && !sigs[pi].equals(platformSig)) throw new Error('the platform slot carries a foreign signature');
  const out = sigs.map((s, i) => (i === pi ? platformSig : s)); return { bytes: joinWire(out, message), signature: bs58.encode(out[0]) };
}

// ---------------------------------------------------------------- redemption: prepare, submit
/** `POST /api/solana/reserve/redeem { action: 'prepare', owner, pool, amount }`: ONE legacy transaction the owner pays for and signs. The owner's token accounts for the
 *  assets (idempotent, owner pays), the burn of `amount` coins from the owner's account (owner authority), then one checked transfer per asset from the platform's
 *  account to the owner's (platform authority). The platform's signature is NOT in it: the server keeps the message hash and holds the outs against the reserve for
 *  pendingTtlSec; `submitRedeem` co-signs only that exact message. Refused under RESERVE.minRedeemUsd or when every out is 0. */
export async function prepareRedeem(l, { owner, amount }, deps = {}) {
  const D = withDeps(deps); const now = D.now(); let ownerPk; try { ownerPk = new PublicKey(String(owner || '')); } catch { throw new Error('owner must be a wallet address'); }
  let amountRaw; try { amountRaw = BigInt(String(amount)); } catch { throw new Error('amount must be a raw integer amount of the coin'); } if (amountRaw <= 0n) throw new Error('amount must be above zero');
  const platform = D.platform(); if (ownerPk.equals(platform.publicKey)) throw new Error('the platform wallet cannot redeem');
  return withReserve(l.pool, async () => {
    const S = readReserveState(l.pool); await settleUnsettled(l, S, D).catch(() => {}); const v = await valued(l, S, D); writeReserveState(l.pool, S);
    if (!(v.circulatingRaw > 0n)) throw new Error('the circulating supply could not be read right now, try again'); if (amountRaw > v.circulatingRaw) throw new Error('amount is more than the circulating supply');
    const outs = redeemOuts(S, l.pool, amountRaw, v.circulatingRaw, now) || {}; const mints = Object.keys(outs); if (!mints.length) throw new Error('that amount redeems nothing: the reserve is empty or the share rounds to zero');
    let usd = 0; const rows = []; for (const m of mints) { const a = v.assets.find(x => x.mint === m); const raw = BigInt(outs[m]); const amt = Number(raw) / 10 ** Number(a?.decimals || 0); const px = a && a.amount > 0 ? a.usd / a.amount : 0; usd += amt * px; rows.push({ mint: m, ticker: a?.ticker || tickerOf(m), decimals: Number(a?.decimals || 0), raw: raw.toString(), amount: amt, usd: amt * px }); }
    if (usd < RESERVE.minRedeemUsd) throw new Error(`a redemption needs to be worth at least $${RESERVE.minRedeemUsd.toFixed(2)}; this one is $${usd.toFixed(2)}`);
    const coinProgram = await D.mintProgram(l.mint); const coinMint = new PublicKey(l.mint); const ownerCoin = getAssociatedTokenAddressSync(coinMint, ownerPk, true, coinProgram);
    const tx = new Transaction(); const transfers = [];
    for (const m of mints) { const meta = S.meta[m] || await D.meta(m); const program = meta.program ? new PublicKey(meta.program) : (meta.programId ? new PublicKey(meta.programId) : await D.mintProgram(m)); const mintPk = new PublicKey(m); const to = getAssociatedTokenAddressSync(mintPk, ownerPk, true, program); const from = getAssociatedTokenAddressSync(mintPk, platform.publicKey, false, program);
      const have = await D.balanceOf(m, platform.publicKey, program); if (have < BigInt(outs[m])) throw new Error(`the reserve wallet is short on ${meta.ticker || tickerOf(m)} right now (${have} of ${outs[m]} raw); try again after the next round`);
      tx.add(createAssociatedTokenAccountIdempotentInstruction(ownerPk, to, ownerPk, mintPk, program)); transfers.push(createTransferCheckedInstruction(from, mintPk, to, platform.publicKey, BigInt(outs[m]), Number(meta.decimals), [], program)); }
    tx.add(createBurnCheckedInstruction(ownerCoin, coinMint, ownerPk, amountRaw, SOLANA_ECON.baseDecimals, [], coinProgram)); /* the burn first, then the transfers */
    for (const ix of transfers) tx.add(ix);
    const bh = await D.blockhash(); tx.recentBlockhash = bh.blockhash; tx.feePayer = ownerPk; const message = tx.serializeMessage(); const hash = messageHash(message);
    const redeemId = randomBytes(12).toString('hex'); const expiresAt = now + RESERVE.pendingTtlSec; sweepPending(now);
    pendingRedeems.set(redeemId, { pool: l.pool, owner: ownerPk.toBase58(), hash, outs, rows, amountRaw: amountRaw.toString(), usd, expiresAt, lastValidBlockHeight: bh.lastValidBlockHeight, at: now, submitting: false });
    return { redeemId, transaction: tx.serialize({ requireAllSignatures: false, verifySignatures: false }).toString('base64'), versioned: false, outs: rows, usd, amountRaw: amountRaw.toString(), expiresAt, messageHash: hash };
  });
}
/** `{ action: 'submit', redeemId, signedTransaction }`: the message must be byte for byte the prepared one and signed by the owner; then the platform co-signs, sends and
 *  confirms. On confirmation the outs leave the ledger and the redemption is written; on any failure the hold is released and nothing is subtracted. A send whose
 *  confirmation timed out (it may still land) is kept on `unsettled` and settled against the chain by the next round or view. */
export async function submitRedeem({ redeemId, signedTransaction }, deps = {}) {
  const D = withDeps(deps); const p = pendingRedeems.get(String(redeemId || '')); if (!p) throw new Error('unknown or expired redemption: prepare again');
  if (p.submitting) throw new Error('this redemption is already being submitted'); const now = D.now(); if (p.expiresAt <= now) { pendingRedeems.delete(redeemId); throw new Error('this redemption expired: prepare again'); }
  let bytes; try { bytes = Buffer.from(String(signedTransaction || ''), 'base64'); if (!bytes.length) throw new Error('empty'); } catch { throw new Error('signedTransaction must be the signed transaction, base64'); }
  const { message } = splitWire(bytes); if (messageHash(message) !== p.hash) throw new Error('the signed transaction is not the one prepared for this redemption (message mismatch): nothing co-signed');
  const platform = D.platform(); const wire = cosignWire(bytes, { owner: p.owner, platform }); /* verifies the owner's signature, refuses a foreign one in the platform slot */
  p.submitting = true; p.expiresAt = now + 180; const l = D.launchOf(p.pool) || { pool: p.pool, symbol: '', mint: '', quoteMint: '', quoteTicker: '' };
  let sig; try { sig = await D.sendRaw(wire.bytes, { lastValidBlockHeight: p.lastValidBlockHeight }); }
  catch (e) { const unknown = e?.landed === null || /timed out/i.test(String(e?.message || e)); pendingRedeems.delete(redeemId);
    if (unknown) { await withReserve(p.pool, async () => { const S = readReserveState(p.pool); S.unsettled = [...(S.unsettled || []), { signature: String(e?.sig || wire.signature), owner: p.owner, outs: p.outs, amountRaw: p.amountRaw, usd: p.usd, at: now }]; writeReserveState(p.pool, S); }); } /* it may still land: settled against the chain later, the hold released meanwhile */
    throw e; }
  await withReserve(p.pool, async () => { const S = readReserveState(p.pool); bookRedemption(S, l, { signature: sig, owner: p.owner, outs: p.outs, amountRaw: p.amountRaw, usd: p.usd, at: now }, D); writeReserveState(p.pool, S); });
  pendingRedeems.delete(redeemId);
  return { signature: sig, outs: p.rows || Object.entries(p.outs).map(([mint, raw]) => ({ mint, raw })), usd: p.usd, amountRaw: p.amountRaw, pool: p.pool };
}
function bookRedemption(S, l, r, D) {
  for (const [m, raw] of Object.entries(r.outs)) sub(S.reserve, m, BigInt(raw));
  S.redemptions = [...(S.redemptions || []).slice(-199), { at: r.at, owner: r.owner, burnedRaw: r.amountRaw, outs: Object.entries(r.outs).map(([mint, raw]) => ({ mint, raw })), usd: r.usd, signature: r.signature }]; S.redeemedUsd = Number(S.redeemedUsd || 0) + Number(r.usd || 0);
  try { D.recordPayout({ mode: 'reserve', pool: l.pool, symbol: l.symbol, quoteMint: l.quoteMint, quoteTicker: l.quoteTicker, kind: 'redeem', amount: 0, claimed: 0, signature: r.signature, at: r.at, creator: r.owner, note: `redeemed ${Number(r.amountRaw) / 10 ** SOLANA_ECON.baseDecimals} ${l.symbol} for ${Object.keys(r.outs).length} asset(s) ≈ $${Number(r.usd || 0).toFixed(2)}` }); } catch {}
  try { D.recordWalletPayouts([{ wallet: r.owner, amount: Number(r.usd || 0), usd: Number(r.usd || 0), unit: 'USD', kind: 'redeem', pool: l.pool, symbol: l.symbol, quoteTicker: 'USD', signature: r.signature, at: r.at, note: 'reserve redemption' }]); } catch {}
  try { D.emit({ kind: 'redeem', pool: l.pool, mint: l.mint, symbol: l.symbol, usd: Number(r.usd || 0), wallet: r.owner, extra: { assets: Object.keys(r.outs).length } }); } catch {}
  circCache.delete(l.mint); summaryCache.delete(l.pool);
}
/** A redemption whose confirmation timed out is checked against the chain: landed → booked; failed or expired → forgotten. Mutates S. */
export async function settleUnsettled(l, S, D) {
  const list = S.unsettled || []; if (!list.length) return { landed: 0, dropped: 0 }; let landed = 0, dropped = 0; const keep = [];
  const st = await D.statuses(list.map(u => u.signature));
  list.forEach((u, i) => { const s = st?.[i]; if (s && !s.err && (s.confirmationStatus === 'confirmed' || s.confirmationStatus === 'finalized')) { bookRedemption(S, l, u, D); landed++; } else if ((s && s.err) || D.now() - Number(u.at || 0) > 900) dropped++; else keep.push(u); });
  S.unsettled = keep; return { landed, dropped };
}
