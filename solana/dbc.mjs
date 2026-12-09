import { emergencyEnabled, EMERGENCY_DESTINATION, assertLegacyMoneyPath, guardEmergencyRaw } from './emergency-policy.mjs';
import { POOL_AUTHORITIES, isRealWallet, DBC_POOL_AUTHORITY, setEscrowTest } from './authorities.mjs';
import { envInt, marketsIntervalMs, createBackgroundQueue, rotatingWindow, createPacer } from './workload.mjs';
// Ember - launch engine on Meteora Dynamic Bonding Curve (graduates to DAMM v2). Solana only.
// Any SPL / Token-2022 mint that Jupiter knows can be the quote (SOL, USDC, tokenized stocks like NVDAx / SPYx …).
// Flow (prepare → sign → submit):
//   prepareLaunch()  → builds createConfigAndPool (config + pool in one tx), partially signed by the fresh config and
//                      base-mint keypairs; the creator's wallet signs as payer/poolCreator and we submit.
//   prepareSwap()    → builds a DBC swap tx for the wallet to sign (quote→base or base→quote) with a slippage-bound minOut.
//   quoteSwap()      → exact-input quote from the on-chain curve.
// Economics (per launch): $4K opening market cap (fixed), graduation at $25K / $35K / $40K (chosen at launch),
// 1% / 2% / 3% tax on the curve. 100% of the tax accrues to the platform partner; the keeper claims it and routes
// 80% by the pool's fee module (creator side), keeping 20%. Fees are collected in the QUOTE token, so a coin paired
// with NVDAx earns NVDAx. Graduated DAMM v2 liquidity is permanently locked (⚙️ ui.327: or vests for SOLANA_LP_LOCK_DAYS days and then goes to the creator). All USD figures are converted to the quote
// at launch time using Jupiter's price API, so a token opened against NVDAx is worth $4K in NVDAx, not "4,000 NVDAx".
import { curatedRow } from './curated.mjs';
import fs from 'node:fs';
import path from 'node:path';
import { Connection, Keypair, PublicKey, Transaction, TransactionInstruction, TransactionMessage, ComputeBudgetProgram, VersionedTransaction } from '@solana/web3.js';
import { createHash } from 'node:crypto';
import { getMint, getTransferHook, unpackMint, TOKEN_PROGRAM_ID, TOKEN_2022_PROGRAM_ID, getAssociatedTokenAddressSync, createAssociatedTokenAccountIdempotentInstruction } from '@solana/spl-token';
import bs58 from 'bs58';
import BN from 'bn.js';
import {
  DynamicBondingCurveClient, buildCurveWithMarketCap, buildCurveWithLiquidityWeights, deriveDbcPoolAddress, SwapMode, getCurrentPoint, getMigrationThresholdPrice,
  TokenType, TokenDecimal, TokenAuthorityOption, BaseFeeMode, CollectFeeMode, MigrationOption, MigrationFeeOption,
  MigratedCollectFeeMode, DammV2DynamicFeeMode, DammV2BaseFeeMode, ActivationType,
} from '@meteora-ag/dynamic-bonding-curve-sdk';
import * as SDKX from './dbc-sdk.mjs'; /* ui.257: the SDK behind one shape (1.5.x or 2.0; ui.278 runs 2.0.0, program 0.2.2 live since 2026-10-16): quotes, the curve walk, create_config2, transfer fees */
import { payoutsFor, payoutsForPool, ledger24h, allTimeTotals } from './ledger.mjs';
import { chainMetricsFor } from './chain-metrics.mjs';
import { BLOCK0_FEE_BPS, BLOCK0_MAX_TRIES, block0Policy, block0Rule, block0ScanOn, block0Waiting, block0Schedule, block0Tag, block0View, block0Counted, block0Prices, volumeWithBlock0, scanBlock0, block0ConfigKind, readSchedule } from './block0.mjs'; /* 0️⃣ Block 0: the creation block's fee and its record */
import { FEE_SPLIT, shareBpsFor, sharePctFor, routeBpsFor, routePctFor } from './policy.mjs';
import { GUARD, GUARD_MAX_BPS, initGuardInstruction, transferHookAccountsFor, guardStateOf, roomFor } from './guard.mjs';
import { rpcFetch, rpcPrimary, rpcEndpoints, heliusEndpoint, rpcRaw, rpcPoolSummary } from './rpc.mjs';
import { KNOWN_TESSERA } from './prestocks.mjs'; /* 🤝 ui.283: a config per module on a Tessera pair */
import { atomicWrite, readJsonSafe } from './fsutil.mjs';
import { fitCurveToProgram, programSupplyCheck } from './dbc-supply.mjs';
import { resolveFomoHandle, fomoRecord, fomoView } from './fomo.mjs';
import { emit } from './events.mjs';
import { feeModesFor, feeListText, allowedModes, modeAllowed, lpLockDays, lpLockDaysSafe, liquidityDistributionFor, lpLockView, dividendSplit } from './whitelabel.mjs'; /* ⚙️ ui.327: the white-label knobs (SOLANA_FEE_BPS, SOLANA_MODES_ALLOWED, SOLANA_LP_LOCK_DAYS) */

const SOL_MINT = 'So11111111111111111111111111111111111111112';
export const GRADUATE_OPTIONS = [15_000, 25_000, 35_000, 40_000, 69_000, 100_000]; /* ui.236: a sprint, the classics, a meme cap and a marathon */
/** The DAMM v2 pool fee a coin gets at graduation. Default: THE SAME TAX IT LAUNCHED WITH (1% → 1%, 3% → 3%), so the module keeps
 *  its fee flow after graduation instead of dropping to 1%. SOLANA_DAMM_FEE_BPS pins a fixed value for every launch instead.
 *  Meteora's Customizable option allows 10–1000 bps. Applies to pools created from now on - a config is immutable once written. */
export const dammRate = l => (Number(l?.dammFeeBps) > 0 ? Number(l.dammFeeBps) : SOLANA_ECON.dammFeeBps) / 10_000; // post-graduation fee rate for THIS coin
/** 🟣 The part of every fee a DLMM Pro launch pool pays to its liquidity: Meteora's program keeps the other fifth (for itself and for the swap's referrer) before a fee
 *  reaches any position (the SDK's MM_LAUNCH_POOL_PROTOCOL_FEE_BPS; dlmm-chain.mjs FEES). That liquidity is the platform's two positions, so what the keeper claims from
 *  them, over this share, is the fee the pool charged. */
export const DLMM_LIQUIDITY_FEE_SHARE = 0.8;
/** Migration fee: % of the quote raised at graduation, taken by the partner (Meteora `migrationFee.feePercentage`, 0–50) and forwarded to the vault. */
export const MIGRATION_FEE_PCT = Math.min(50, Math.max(0, Number(process.env.SOLANA_MIGRATION_FEE_PCT ?? 10))); // probe-verified: the program accepts it; a rounding retry in prepareLaunch handles the 6020 edge
export const MIGRATION_FEE_VAULT = String(process.env.SOLANA_MIGRATION_FEE_VAULT || '479EroZ5nm5pxXTUCSa9RJftq45tkmgYFY4C5fXbRwfp').trim();
export function migratedFeeBpsFor(feeBps) { const pinned = Number(process.env.SOLANA_DAMM_FEE_BPS || 0); const v = pinned > 0 ? pinned : Number(feeBps || 200); return Math.min(1000, Math.max(10, Math.round(v))); }
export const SOLANA_ECON = {
  get platformWallet() { try { return platformPubkey().toBase58(); } catch { return ''; } },
  openUsd: Number(process.env.SOLANA_OPEN_USD || 4_000),
  graduateUsd: Number(process.env.SOLANA_GRADUATE_USD || 35_000),          // default pick; per-launch choice below
  graduateOptions: GRADUATE_OPTIONS,
  feeModes: feeModesFor(), /* ⚙️ ui.327: SOLANA_FEE_BPS names the options (and SOLANA_FEE_BPS_DEFAULT the default); unset, exactly 1% · 2% (default) · 2.5% · 3% */
  get modesAllowed() { return allowedModes() || undefined; }, /* ⚙️ ui.327: the module ids SOLANA_MODES_ALLOWED offers; unset the key is absent from the JSON (undefined is not serialised) */
  get creatorFeePct() { return FEE_SPLIT.creatorShareBps / 100; },       // creator share of what Ember claims (62.5% by default = 50% of the tax)
  get feeSplit() { return FEE_SPLIT; },                                    // { meteoraPct, creatorPct, platformPct } - shares of the trading tax
  dammFeeBps: Number(process.env.SOLANA_DAMM_FEE_BPS || 100),           // legacy pools (before fee carry-over) run at this; new pools carry their own tax - see migratedFeeBpsFor / l.dammFeeBps
  // Graduated liquidity is permanently locked; the platform holds it so the keeper can claim its LP fees and keep routing 80% by
  // module. (Set 50/50 to give creators their own locked position - they then claim that half on Meteora themselves.)
  lockedLiquidity: { platformPct: Number(process.env.SOLANA_LOCKED_PLATFORM_PCT || 100), creatorPct: Number(process.env.SOLANA_LOCKED_CREATOR_PCT || 0) },
  // ⚙️ ui.327: SOLANA_LP_LOCK_DAYS=N locks the platform's share for N days instead (a vesting cliff in the DBC config, enforced by the program), after
  // which the keeper hands the DAMM v2 position to the creator (damm.mjs releaseLockedLiquidity). 0 = the permanent lock above.
  get lpLockDays() { return lpLockDaysSafe(); },
  totalSupply: 1_000_000_000,
  baseDecimals: 6,
  // 0️⃣ Block 0: buys that land in a coin's creation block pay this fee (90%), enforced by the pool's own config (block0.mjs). It is the rule: EVERY launch is a
  // Block 0 launch, whatever its module, pair or add-ons, from the studio, an agent or a side (`every`). SOLANA_BLOCK0=optin makes it the creator's choice, as it
  // first shipped; SOLANA_BLOCK0=0 turns it off (the studio hides it, prepareLaunch refuses it). Coins already launched keep what they were launched with: it is on chain.
  get block0() { const policy = block0Policy(); return { enabled: policy !== 'off', every: policy === 'all', policy, feeBps: BLOCK0_FEE_BPS }; },
};

let connection, client, platform;
/** ui.198: the token program that owns a mint, never guessed. A mint's owner never changes, so a good read is cached for the life of the process.
 *  An empty read (a lagging or load-balanced node, a rate limit) used to fall back to the legacy Token program: for a Token-2022 pair token (xStocks
 *  such as NVDAx or KOx) every payout transaction was then built with the wrong program and refused with "IncorrectProgramId", round after round.
 *  Now an empty read is retried on every endpoint of the pool, and if no node can show the mint, the call throws instead of building a bad transaction. */
const mintProgramCache = new Map();
export async function tokenProgramFor(mint) {
  const key = String(mint?.toBase58?.() || mint); if (mintProgramCache.has(key)) return mintProgramCache.get(key);
  const pk = new PublicKey(key); const pick = info => info?.owner?.equals?.(TOKEN_2022_PROGRAM_ID) ? TOKEN_2022_PROGRAM_ID : info?.owner?.equals?.(TOKEN_PROGRAM_ID) ? TOKEN_PROGRAM_ID : null;
  let prog = null; try { prog = pick(await solanaConnection().getAccountInfo(pk, 'confirmed')); } catch {}
  if (!prog) { const { rpcEndpoints } = await import('./rpc.mjs'); for (const e of rpcEndpoints()) { try { prog = pick(await new Connection(e.url, 'confirmed').getAccountInfo(pk, 'confirmed')); } catch {} if (prog) break; } }
  if (!prog) throw new Error(`cannot read the mint ${key.slice(0, 6)}… on any RPC node (or it is not a token mint): its token program is unknown, nothing sent`);
  mintProgramCache.set(key, prog); return prog;
}
export function solanaConnection() { if (!connection) { const url = rpcPrimary(); if (!url) throw new Error('SOLANA_RPC_URL missing'); const ws = String(process.env.SOLANA_RPC_WS_URL || '').trim(); connection = new Connection(url, { commitment: 'confirmed', fetch: rpcFetch, disableRetryOnRateLimit: true, ...(ws ? { wsEndpoint: ws } : {}) }); const emergencyOriginalSend = connection.sendRawTransaction.bind(connection); connection.sendRawTransaction = async (bytes, opts) => { guardEmergencyRaw(bytes); return emergencyOriginalSend(bytes, opts); }; console.log(`RPC pool: ${rpcPoolSummary()} (${rpcEndpoints().length} endpoint${rpcEndpoints().length === 1 ? '' : 's'})`); } return connection; }
/** Confirm by polling getSignatureStatuses - no websocket needed (many RPC providers/proxies don't speak WS on the HTTP URL,
 *  which shows up as "ws error: Unexpected server response: 200"). Resolves on confirmed/finalized, throws on error or timeout. */
export const PRIORITY_FEE_MICROLAMPORTS = Number(process.env.SOLANA_PRIORITY_FEE_MICROLAMPORTS || 100_000);
/** Prepend a compute-unit price to a legacy transaction unless it already carries a ComputeBudget instruction. */
export function withPriorityFee(tx, microLamports = PRIORITY_FEE_MICROLAMPORTS) {
  if (!(tx instanceof Transaction) || !(microLamports > 0)) return tx;
  if (tx.instructions.some(ix => ix.programId.equals(ComputeBudgetProgram.programId))) return tx;
  tx.instructions.unshift(ComputeBudgetProgram.setComputeUnitPrice({ microLamports })); return tx;
}
/** Send raw bytes and confirm; the raw transaction is re-broadcast every 4 s until it lands (standard Solana practice). */
export async function sendRaw(bytes, { lastValidBlockHeight, timeoutMs } = {}) {
  guardEmergencyRaw(bytes);
  const conn = solanaConnection();
  try { const { assertNotBlocked } = await import('./blacklist.mjs'); let tx; try { tx = VersionedTransaction.deserialize(bytes); } catch { tx = Transaction.from(bytes); } await assertNotBlocked(tx, { self: platformPubkey().toBase58(), conn }); } catch (e) { if (/^BLOCKED/.test(String(e?.message))) throw e; } const sig = await conn.sendRawTransaction(bytes, { skipPreflight: false, maxRetries: 0 });
  await confirmSignature(sig, { rawTx: bytes, lastValidBlockHeight, timeoutMs }); return sig;
}
export async function confirmSignature(sig, { timeoutMs = 90_000, lastValidBlockHeight, rawTx } = {}) {
  const conn = solanaConnection(); const start = Date.now(); let lastSend = Date.now();
  for (;;) {
    if (rawTx && Date.now() - lastSend > 4000) { lastSend = Date.now(); conn.sendRawTransaction(rawTx, { skipPreflight: true, maxRetries: 0 }).catch(() => undefined); }
    const st = (await conn.getSignatureStatuses([sig], { searchTransactionHistory: false })).value[0];
    if (st) { if (st.err) throw Object.assign(new Error(`transaction failed: ${JSON.stringify(st.err)}`), { sig, landed: false }); /* failed ON-CHAIN: nothing moved */ if (st.confirmationStatus === 'confirmed' || st.confirmationStatus === 'finalized') return sig; }
    if (Date.now() - start > timeoutMs) throw Object.assign(new Error(`confirmation timed out for ${sig}. Check it on Solscan before retrying`), { sig, landed: null, lastValidBlockHeight }); /* unknown: it may still land. The keeper looks it up later (solana/reconcile.mjs) */
    if (lastValidBlockHeight && (await conn.getBlockHeight('confirmed')) > lastValidBlockHeight + 150) { const again = (await conn.getSignatureStatuses([sig], { searchTransactionHistory: true })).value[0]; if (again && !again.err) return sig; throw Object.assign(new Error('transaction expired (blockhash too old), prepare again'), { landed: false }); /* can never land */ }
    await new Promise(r => setTimeout(r, 1500));
  }
}
export function dbcClient() { if (!client) client = new DynamicBondingCurveClient(solanaConnection(), 'confirmed'); return client; }
export function platformKeypair() {
  if (platform) return platform; const raw = String(process.env.SOLANA_PLATFORM_KEYPAIR || '').trim(); if (!raw) throw new Error('SOLANA_PLATFORM_KEYPAIR missing (base58 secret key or JSON array)');
  platform = raw.startsWith('[') ? Keypair.fromSecretKey(Uint8Array.from(JSON.parse(raw))) : Keypair.fromSecretKey(bs58.decode(raw)); return platform;
}
export const READ_ONLY = /^(1|true|yes|on)$/i.test(String(process.env.SOLANA_READ_ONLY || ''));
/** Platform wallet public key: from the keypair, or from SOLANA_PLATFORM_PUBKEY in read-only mode (no secret on the machine). */
export function platformPubkey() { try { return platformKeypair().publicKey; } catch (e) { const pk = String(process.env.SOLANA_PLATFORM_PUBKEY || '').trim(); if (pk) return new PublicKey(pk); throw e; } }
export const isSolanaConfigured = () => Boolean(rpcPrimary() && (String(process.env.SOLANA_PLATFORM_KEYPAIR || '').trim() || (READ_ONLY && String(process.env.SOLANA_PLATFORM_PUBKEY || '').trim())));

// ---------------------------------------------------------------- quote mints (registry file + verification)
const quotesFile = () => path.resolve(process.env.SOLANA_QUOTES_FILE || 'deployment.solana-mainnet.json');
const BASE_QUOTES = [
  { mint: 'So11111111111111111111111111111111111111112', ticker: 'SOL', name: 'Solana', decimals: 9, tokenProgram: 'spl', tokenBadge: '', engine: 'dbc', engines: ['dbc'], icon: 'https://raw.githubusercontent.com/solana-labs/token-list/main/assets/mainnet/So11111111111111111111111111111111111111112/logo.png', group: 'base', provider: 'Solana', enabled: true },
  { mint: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v', ticker: 'USDC', name: 'USD Coin', decimals: 6, tokenProgram: 'spl', tokenBadge: '', engine: 'dbc', engines: ['dbc'], icon: 'https://raw.githubusercontent.com/solana-labs/token-list/main/assets/mainnet/EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v/logo.png', group: 'base', provider: 'Solana', enabled: true },
];
export function loadQuoteRegistry() {
  let d; try { d = JSON.parse(fs.readFileSync(quotesFile(), 'utf8')); } catch { d = { chain: 'solana', quotes: [] }; }
  d.quotes ||= [];
  // SOL and USDC are always launchable: built in, never depending on a registry file or an import script
  for (const b of BASE_QUOTES) { const i = d.quotes.findIndex(q => q.mint === b.mint); if (i < 0) d.quotes.unshift({ ...b }); else d.quotes[i] = { ...b, ...d.quotes[i], enabled: true, engine: 'dbc', engines: ['dbc'], group: 'base', provider: 'Solana' }; }
  return { file: d, quotes: d.quotes.filter(q => q.enabled !== false && (q.engine === 'dbc' || (q.engines || []).includes('dbc'))).map(q => ({ ...q, engine: 'dbc', engines: ['dbc'] })) };
}
// Icon for a pair (quote) mint, so every market row can show the pair token's own badge (MET, ZEC, a meme) and not only the ones we
// ship a local logo for, plus an admin override (iconOverride) that wins over everything for that mint. The registry is indexed once and
// re-read only when the quotes file changes on disk. Pure lookups.
let quoteIconIndex = { at: -1, map: new Map() };
function quoteIconMap() {
  let mt = 0; try { mt = fs.statSync(quotesFile()).mtimeMs; } catch {}
  if (mt !== quoteIconIndex.at) { const map = new Map(); try { for (const q of loadQuoteRegistry().quotes) if (q.mint) map.set(q.mint, { icon: q.icon || '', override: q.iconOverride || '' }); } catch {} quoteIconIndex = { at: mt, map }; }
  return quoteIconIndex.map;
}
export function quoteIconOf(mint) { if (!mint) return ''; const e = quoteIconMap().get(mint); return e ? (e.override || e.icon) : ''; }
export function quoteIconOverrideOf(mint) { if (!mint) return ''; const e = quoteIconMap().get(mint); return e ? e.override : ''; }
/** Admin: set (or clear, with an empty icon) a pair token's logo override. Written to the registry, live within a minute, and
 *  immediately once the /quotes and /markets caches are busted. The solana:icons backfill only fills an empty icon and never touches
 *  iconOverride, so a manually set logo is never overwritten. Validates the URL shape. */
export function setQuoteIconOverride(mint, icon) {
  const reg = loadQuoteRegistry(); const q = (reg.file.quotes || []).find(x => x.mint === mint);
  if (!q) throw new Error('unknown pair token');
  const url = String(icon || '').trim();
  if (url && !/^(https?:\/\/|ipfs:\/\/|\/)/i.test(url)) throw new Error('logo must be an https, ipfs, or /path URL');
  if (url) q.iconOverride = url.slice(0, 400); else delete q.iconOverride;
  saveQuoteRegistry(reg.file);
  return { mint, ticker: q.ticker, iconOverride: q.iconOverride || '' };
}
// Meme is carried by provider "Meme" (what quoteKind and the Markets tabs read); the group field stays base/crypto/stock.
export const QUOTE_GROUPS = { meme: { group: 'crypto', provider: 'Meme' }, crypto: { group: 'crypto', provider: 'Crypto' }, stock: { group: 'stock', provider: 'Stocks' }, base: { group: 'base', provider: 'Stablecoin' } };
/** Register (or recategorize) ONE pair token. The single source of truth shared by the solana:pair script and the admin dashboard.
 *  Verifies the mint on-chain, requires 9 or fewer decimals (Meteora's 6-9 limit is on the base token the curve mints, not the pair, so a
 *  4-decimal meme like PEPE is fine), and with trust=true waives only the Jupiter price (never the Token-2022 badge, which only Meteora
 *  can create and without which a launch is rejected by the program). An optional logo is stored as the iconOverride. Async (reads the chain). */
export async function registerQuote({ mint, group = 'crypto', provider = '', ticker = '', name = '', trust = false, icon = '', disable = false } = {}) {
  const cls = QUOTE_GROUPS[String(group).toLowerCase()]; if (!cls) throw new Error(`group must be one of: ${Object.keys(QUOTE_GROUPS).join(', ')}`);
  const prov = String(group).toLowerCase() === 'meme' ? 'Meme' : (String(provider || '').trim() || cls.provider);
  if (!mint) throw new Error('a mint address is required');
  const v = await verifyQuoteMint(mint);
  const tick = (String(ticker || '').trim() || v.symbol || String(mint).slice(0, 5)); const nm = (String(name || '').trim() || v.name || tick);
  if (!(v.decimals >= 0)) throw new Error('could not read the mint account (decimals unknown)');
  if (!(v.decimals <= 9)) throw new Error(`${tick}: ${v.decimals} decimals. A pair token can have up to 9 decimals (Meteora's 6-9 limit is on the base token the curve mints, not the pair). This mint has more than 9.`);
  // A Token-2022 mint WITH a transfer hook (like $PUMP) needs a Meteora token badge and the transfer-hook launch path, which Ember's
  // SPL-base launch does not build, so it cannot be a pair here (a launch against it is rejected by the program, error 3007). Plain
  // Token-2022 (no hook) and classic SPL need nothing special and pair fine. Trust waives the Jupiter price, never this.
  if (v.transferHook) throw new Error(`${tick}: this is a Token-2022 token with a transfer hook (like $PUMP). Meteora needs a token badge for it and the launch must use the transfer-hook path, which Ember does not build yet, so it cannot be a pair token here. Plain SPL and non-hook Token-2022 tokens work.`);
  if (!v.ok && !trust) throw new Error(`${tick}: ${v.note}. Turn on trust to register without a Jupiter price.`);
  const ref = await routerUsdPrice(mint, v.decimals).catch(() => 0) || v.usdPrice || 0;
  const badge = v.tokenBadge;
  const iconUrl = String(icon || '').trim(); if (iconUrl && !/^(https?:\/\/|ipfs:\/\/|\/)/i.test(iconUrl)) throw new Error('logo must be an https, ipfs, or /path URL');
  const reg = loadQuoteRegistry(); const quotes = reg.file.quotes ||= []; const existing = quotes.find(q => q.mint === mint);
  const row = { ...(existing || {}), mint, ticker: tick, name: nm, decimals: v.decimals, usdPrice: ref, refAt: Math.floor(Date.now() / 1000), tokenProgram: v.tokenProgram, tokenBadge: badge, engine: 'dbc', engines: ['dbc'], icon: v.icon || existing?.icon || '', group: cls.group, provider: prov, enabled: !disable, transferFeeBps: v.transferFeeBps || 0, transferFeeAuthority: v.transferFeeAuthority || 'none', needsConfig2: Boolean(v.needsConfig2), hasBadge: Boolean(v.hasBadge) }; /* ui.257: the fee state travels with the row */
  if (iconUrl) row.iconOverride = iconUrl.slice(0, 400);
  if (existing) Object.assign(existing, row); else quotes.push(row);
  saveQuoteRegistry(reg.file);
  return { added: !existing, mint, ticker: tick, name: nm, decimals: v.decimals, group: cls.group, provider: prov, priced: ref > 0, trusted: Boolean(trust && !v.ok) };
}
/** Refresh every registered pair's reference price (registry.usdPrice) from the router; used by the sanity guard. */
/** Refresh each pair's reference price. Two independent sources must agree (router sell quote vs Jupiter price API, within 2×)
 *  or the new value must sit within 3× of the old reference - otherwise it's skipped and logged. Prices are computed first and
 *  applied to a FRESHLY re-read registry at the end, so a registration that happens meanwhile (solana:memes, solana:stocks) is
 *  never overwritten. */
export async function refreshQuoteRefs({ log = () => {} } = {}) {
  const snapshot = loadQuoteRegistry().quotes; const next = new Map(); const skipped = [];
  let jup = new Map(); try { jup = await jupiterUsdPrices(snapshot.map(q => q.mint)); } catch {}
  for (const q of snapshot) { try { const r = await routerUsdPrice(q.mint, q.decimals); if (!(r > 0)) continue; const j = jup.get(q.mint) || 0; const old = Number(q.usdPrice || 0);
      const agree = j > 0 && r / j < 2 && j / r < 2; const nearOld = old > 0 && r / old < 3 && old / r < 3;
      if (agree || nearOld || !(old > 0)) next.set(q.mint, r); else skipped.push(`${q.ticker} router $${r.toPrecision(4)} vs jupiter $${j.toPrecision(4)} vs ref $${old.toPrecision(4)}`); } catch {} }
  const reg = loadQuoteRegistry(); let n = 0; const at = Math.floor(Date.now() / 1000);
  for (const q of reg.file.quotes || []) { const p = next.get(q.mint); if (p) { q.usdPrice = p; q.refAt = at; n++; } }
  if (n) saveQuoteRegistry(reg.file); log(`[prices] refreshed reference price for ${n}/${(reg.file.quotes || []).length} pairs${skipped.length ? ` · skipped ${skipped.length}: ${skipped.slice(0, 3).join(' | ')}` : ''}`); return n;
}
export function saveQuoteRegistry(file) { for (const q of file?.quotes || []) if (q && q.operatorOff) q.enabled = false; /* ui.280: an operator's pair-off sticks through every register script's refresh until pair-off --on */ atomicWrite(quotesFile(), JSON.stringify(file, null, 2) + '\n'); }
const jupCache = new Map();
export async function jupiterToken(mint) {
  const hit = jupCache.get(mint); if (hit && Date.now() - hit.at < 600_000) return hit.value;
  let value = null;
  for (const url of [`https://lite-api.jup.ag/tokens/v2/search?query=${mint}`, `https://tokens.jup.ag/token/${mint}`]) { try { const b = await getJson(url); if (!b) continue; const t = Array.isArray(b) ? b.find(x => (x.id || x.address) === mint) || b[0] : b; if (t && (t.id || t.address)) { value = { mint, symbol: t.symbol, name: t.name, decimals: Number(t.decimals), icon: t.icon || t.logoURI || '', tags: t.tags || [], verified: Boolean(t.isVerified || (t.tags || []).includes('verified')), usdPrice: Number(t.usdPrice || 0) || 0 }; break; } } catch {} }
  jupCache.set(mint, { at: Date.now(), value }); return value;
}
const priceCache = new Map(); const sleepMs = ms => new Promise(r => setTimeout(r, ms));
async function getJson(url, tries = 3) { for (let i = 0; i < tries; i++) { try { const r = await fetch(url, { headers: { accept: 'application/json', 'user-agent': 'Mozilla/5.0' } }); if (r.status === 429) { await sleepMs(1200 * (i + 1)); continue; } if (!r.ok) return null; return await r.json(); } catch { await sleepMs(500); } } return null; }
/** USD price with fallbacks: Jupiter price v3 → Jupiter v2 → Jupiter token search → DexScreener best pair. Cached 60 s. */
const STABLES = new Set(['EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v', 'Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB']); // USDC, USDT
const routerCache = new Map();
/** Executable USD price: what the Jupiter router actually pays for this token in USDC right now. A manipulated pool or an
 *  aggregator glitch can't fake this - the router only routes through liquidity that would fill. Cached 60 s. */
export async function routerUsdPrice(mint, decimals) {
  if (STABLES.has(mint)) return 1;
  const hit = routerCache.get(mint); if (hit && Date.now() - hit.at < 60_000) return hit.value;
  let value = 0;
  for (const units of [1, 100, 10_000]) { try { const q = await jupiterQuote({ inputMint: mint, outputMint: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v', amountIn: (BigInt(units) * 10n ** BigInt(decimals)).toString(), slippageBps: 50 }); const out = Number(q.amountOut) / 1e6; if (out > 0.05) { value = out / units; break; } } catch {} }
  if (value > 0) routerCache.set(mint, { at: Date.now(), value }); return value;
}
const isQuoteMint = mint => { try { return mint === SOL_MINT || loadQuoteRegistry().quotes.some(q => q.mint === mint); } catch { return mint === SOL_MINT; } };
const quoteDecimals = mint => { if (mint === SOL_MINT) return 9; try { return Number(loadQuoteRegistry().quotes.find(q => q.mint === mint)?.decimals ?? 9); } catch { return 9; } };
// ---- price feed with sanity guards. A quote token's price is what every market cap, volume and payout USD figure hangs on,
// so one bad print (thin pool, aggregator glitch, wrong key in a batch reply) must not be allowed to multiply the whole site.
const lastGood = new Map(); // mint → { value, at } last price that passed the guards
const isSane = (mint, p) => { if (!(p > 0) || !Number.isFinite(p)) return false; const lg = lastGood.get(mint); const ref = lg && Date.now() - lg.at < 600_000 ? lg.value : refPrice(mint); return !(ref > 0 && (p > ref * 8 || p < ref / 8)); }; // registered quote tokens are always checked against their registry reference; other mints only against a value seen in the last 10 min
function refPrice(mint) { try { return Number(loadQuoteRegistry().quotes.find(q => q.mint === mint)?.usdPrice || 0) || 0; } catch { return 0; } }
export async function priceSources(mint) {
  const out = { mint, cache: priceCache.get(mint)?.value || 0, lastGood: lastGood.get(mint)?.value || 0, registry: refPrice(mint), v3: 0, v2: 0, token: 0, dexscreener: 0, dexPairs: [] };
  try { const v3 = await getJson(`https://lite-api.jup.ag/price/v3?ids=${mint}`); out.v3 = Number(v3?.[mint]?.usdPrice ?? v3?.data?.[mint]?.price ?? 0) || 0; } catch {}
  try { const v2 = await getJson(`https://lite-api.jup.ag/price/v2?ids=${mint}`); out.v2 = Number(v2?.data?.[mint]?.price ?? 0) || 0; } catch {}
  try { const t = await jupiterToken(mint); out.token = Number(t?.usdPrice || 0) || 0; } catch {}
  try { const dd = await getJson(`https://api.dexscreener.com/latest/dex/tokens/${mint}`); const pairs = (dd?.pairs || []).filter(x => x.chainId === 'solana' && Number(x.priceUsd) > 0).sort((a, b) => Number(b.liquidity?.usd || 0) - Number(a.liquidity?.usd || 0)); out.dexscreener = Number(pairs[0]?.priceUsd || 0) || 0; out.dexPairs = pairs.slice(0, 3).map(p => ({ dex: p.dexId, pair: p.pairAddress, quote: p.quoteToken?.symbol, priceUsd: Number(p.priceUsd), liquidityUsd: Number(p.liquidity?.usd || 0) })); } catch {}
  return out;
}
/** USD price: Jupiter v3 → v2 → token search → DexScreener (deepest pool). A reading more than 8× away from the last sane value
 *  (or the registry reference) is rejected and the previous value kept, with a log line so it can be investigated. Cached 60 s. */
export async function jupiterUsdPrice(mint) {
  const hit = priceCache.get(mint); if (hit && Date.now() - hit.at < 60_000) return hit.value;
  const candidates = [];
  // Pair tokens (SOL, USDC, stocks, MET, JUP…) are priced by the router first: every market cap on the site hangs on them.
  if (isQuoteMint(mint)) { const r = await routerUsdPrice(mint, quoteDecimals(mint)).catch(() => 0); if (r > 0) candidates.push(['router', r]); }
  const v3 = await getJson(`https://lite-api.jup.ag/price/v3?ids=${mint}`); const a = Number(v3?.[mint]?.usdPrice ?? v3?.data?.[mint]?.price ?? 0) || 0; if (a > 0) candidates.push(['v3', a]);
  if (!candidates.length) { const v2 = await getJson(`https://lite-api.jup.ag/price/v2?ids=${mint}`); const b = Number(v2?.data?.[mint]?.price ?? 0) || 0; if (b > 0) candidates.push(['v2', b]); }
  if (!candidates.length) { const t = await jupiterToken(mint); const c = Number(t?.usdPrice || 0) || 0; if (c > 0) candidates.push(['token', c]); }
  if (!candidates.length || !isSane(mint, candidates[0][1])) { const dd = await getJson(`https://api.dexscreener.com/latest/dex/tokens/${mint}`); const best = (dd?.pairs || []).filter(x => x.chainId === 'solana' && Number(x.priceUsd) > 0 && Number(x.liquidity?.usd || 0) > 1000).sort((x, y) => Number(y.liquidity?.usd || 0) - Number(x.liquidity?.usd || 0))[0]; const e = Number(best?.priceUsd || 0) || 0; if (e > 0) candidates.push(['dexscreener', e]); }
  const pick = candidates.find(([, p]) => isSane(mint, p) || (candidates[0][0] === 'router' && p === candidates[0][1]));
  if (candidates.length > 1 && candidates[0][0] === 'router' && Math.max(candidates[0][1], candidates[1][1]) / Math.min(candidates[0][1], candidates[1][1]) > 3) console.warn(`[price] ${mint.slice(0, 6)}… router=${candidates[0][1]} vs ${candidates[1][0]}=${candidates[1][1]}, using router`);
  if (!pick) { const prev = lastGood.get(mint)?.value || priceCache.get(mint)?.value || refPrice(mint) || 0; if (candidates.length) console.warn(`[price] rejected ${mint.slice(0, 6)}… ${candidates.map(([s, p]) => `${s}=${p}`).join(' ')} (keeping ${prev})`); if (prev > 0) priceCache.set(mint, { at: Date.now(), value: prev }); return prev; }
  priceCache.set(mint, { at: Date.now(), value: pick[1] }); lastGood.set(mint, { value: pick[1], at: Date.now() }); return pick[1];
}
/** Batched prices for many mints (Jupiter v3, 50 ids per call). Same guards; mints the batch cannot price fall back to the
 *  single-mint path for the first 40 (the vault only needs the ones worth showing). */
export async function jupiterUsdPrices(mints) {
  const out = new Map(); const need = [];
  for (const m of new Set(mints)) { const hit = priceCache.get(m); if (hit && Date.now() - hit.at < 60_000) out.set(m, hit.value); else need.push(m); }
  const missing = [];
  for (let i = 0; i < need.length; i += 50) { const chunk = need.slice(i, i + 50); const v3 = await getJson(`https://lite-api.jup.ag/price/v3?ids=${chunk.join(',')}`, 2); for (const m of chunk) { const p = Number(v3?.[m]?.usdPrice ?? v3?.data?.[m]?.price ?? 0) || 0; if (p > 0 && isSane(m, p)) { out.set(m, p); priceCache.set(m, { at: Date.now(), value: p }); lastGood.set(m, { value: p, at: Date.now() }); } else missing.push(m); } }
  for (const m of missing.slice(0, 40)) { try { out.set(m, await jupiterUsdPrice(m)); } catch { out.set(m, 0); } }
  return out;
}
const DBC_PROGRAM = new PublicKey('dbcij3LWUppWqq96dh6gJWwBifmcGfLSB5D4DuSMaqN');
/** DexScreener pair stats for a mint (24h volume / txns / price) - used as a floor for graduated coins. Cached 60 s. */
const dexCache = new Map();
export async function dexscreenerStats(mint, quoteMint) {
  const hit = dexCache.get(mint); if (hit && Date.now() - hit.at < 60_000) return hit.v;
  let v = null; try { const d = await getJson(`https://api.dexscreener.com/latest/dex/tokens/${mint}`, 1); const pairs = (d?.pairs || []).filter(p => p.chainId === 'solana'); const best = (pairs.filter(p => p.quoteToken?.address === quoteMint)[0]) || pairs.sort((a, b) => Number(b.liquidity?.usd || 0) - Number(a.liquidity?.usd || 0))[0];
    if (best) v = { pair: best.pairAddress, dex: best.dexId, priceUsd: Number(best.priceUsd || 0), volume24h: Number(best.volume?.h24 || 0), txns24h: Number(best.txns?.h24?.buys || 0) + Number(best.txns?.h24?.sells || 0), change24h: Number(best.priceChange?.h24 || 0), liquidityUsd: Number(best.liquidity?.usd || 0) }; } catch {}
  dexCache.set(mint, { at: Date.now(), v }); return v;
}
/** Meteora DBC needs a token badge only for a Token-2022 quote mint whose extensions it does not natively support, the common one being
 *  a TRANSFER HOOK (e.g. $PUMP). A plain Token-2022 mint (no hook) needs no badge, and a classic SPL mint never does. */
export async function tokenBadgeAddress(mintStr) { try { const { deriveTokenBadgeAddress } = await import('@meteora-ag/dynamic-bonding-curve-sdk'); return deriveTokenBadgeAddress(new PublicKey(mintStr)); } catch { const [pda] = PublicKey.findProgramAddressSync([Buffer.from('token_badge'), new PublicKey(mintStr).toBytes()], DBC_PROGRAM); return pda; } }
/** The custom error number inside a simulation / send error, or null. */
export function programErrorCode(err) { try { const j = typeof err === 'string' ? err : JSON.stringify(err); const m = j.match(/"Custom":\s*(\d+)/); return m ? Number(m[1]) : null; } catch { return null; } }
/** `6080 InvalidTokenBadge (Invalid token badge)` from the DBC IDL, or the raw error when it is not a program error. */
export async function dbcErrorText(codeOrErr) { const code = typeof codeOrErr === 'number' ? codeOrErr : programErrorCode(codeOrErr); if (code === null) return typeof codeOrErr === 'string' ? codeOrErr : JSON.stringify(codeOrErr); try { const sdk = await import('@meteora-ag/dynamic-bonding-curve-sdk'); const idl = sdk.DynamicBondingCurveIdl || sdk.IDL || sdk.default?.DynamicBondingCurveIdl; const e = (idl?.errors || []).find(x => x.code === code); if (e) return `${code} ${e.name} (${e.msg})`; } catch {} return `program error ${code}`; }
/** Take a pair out of the picker with a reason (the registry keeps the row; `enabled: false` hides it everywhere). Re-registering it (solana:pair) verifies it again. */
export function retireQuote(mintStr, reason) { try { const d = loadQuoteRegistry().file; const q = d.quotes.find(x => x.mint === mintStr); if (!q || BASE_QUOTES.some(b => b.mint === mintStr)) return false; q.enabled = false; q.retired = { at: Math.floor(Date.now() / 1000), reason: String(reason || '').slice(0, 160) }; saveQuoteRegistry(d); try { invalidateMarkets(); } catch {} console.log(`[quotes] ${q.ticker || mintStr.slice(0, 6)} retired from the pair list: ${reason}`); return true; } catch { return false; } }
/** ui.257: the pair token's transfer-fee state, read from its mint (ten-minute cache: a fee schedule changes per epoch at most). */
const quoteFeeCache = new Map();
export async function quoteFeeStateCached(mintStr, { maxAgeMs = 10 * 60_000 } = {}) { const hit = quoteFeeCache.get(mintStr); if (hit && Date.now() - hit.at < maxAgeMs) return hit.v; const v = await SDKX.quoteFeeState(solanaConnection(), mintStr); quoteFeeCache.set(mintStr, { at: Date.now(), v }); return v; }
/** ui.257: a pair the program refused for its transfer fee is not retired any more (0.2.2 accepts it through create_config2 + a badge): it is marked, stays listed, and the picker says since when. */
export function markQuoteNeedsV2(mintStr, reason) { try { const d = loadQuoteRegistry().file; const q = d.quotes.find(x => x.mint === mintStr); if (!q) return false; q.needsConfig2 = true; q.needsConfig2Note = String(reason || '').slice(0, 160); q.needsConfig2At = Math.floor(Date.now() / 1000); saveQuoteRegistry(d); try { invalidateMarkets(); } catch {} console.log(`[quotes] ${q.ticker || mintStr.slice(0, 6)} needs DBC 0.2.2 (create_config2 + token badge): ${reason}`); return true; } catch { return false; } }
export async function hasTokenBadge(mintStr) { const info = await solanaConnection().getAccountInfo(await tokenBadgeAddress(mintStr)); return Boolean(info); }
/** ui.258: the pairs that wait for a Meteora token badge (a fee-charging Token-2022 quote mint, 0.2.2). One read of their badge PDAs; a row whose
 *  badge appeared is unlocked in the registry, so the studio and the pairs page follow Meteora's whitelist without anyone re-running a script.
 *  Returns the mints unlocked this pass. */
export async function refreshQuoteBadges({ log = () => {}, conn = null } = {}) {
  const reg = loadQuoteRegistry(); const waiting = (reg.file.quotes || []).filter(q => q.needsConfig2 && !q.hasBadge && q.enabled !== false); if (!waiting.length) return [];
  const pdas = await Promise.all(waiting.map(q => tokenBadgeAddress(q.mint))); const infos = await (conn || solanaConnection()).getMultipleAccountsInfo(pdas); const unlocked = [];
  waiting.forEach((q, i) => { if (infos[i]) { q.hasBadge = true; q.tokenBadge = true; q.badgeAt = Math.floor(Date.now() / 1000); unlocked.push(q.mint); log(`🏷️ ${q.ticker}: Meteora token badge found, the pair is open`); } });
  if (unlocked.length) saveQuoteRegistry(reg.file); return unlocked;
}
let badgeTimer = null;
export function startBadgeWatch({ everyMs = 10 * 60_000, log = console.log } = {}) { if (badgeTimer) return; const tick = () => refreshQuoteBadges({ log }).catch(e => log(`badge watch: ${String(e?.message || e).slice(0, 120)}`)); badgeTimer = setInterval(tick, everyMs); badgeTimer.unref?.(); setTimeout(tick, 15_000).unref?.(); }
/** True only if the mint is Token-2022 AND carries an active transfer hook. That is the case Meteora requires a badge for, and that
 *  Ember's SPL-base launch path cannot build (the hook needs the transfer-hook init path + hook accounts on every swap). */
export async function quoteHasTransferHook(mintStr) {
  const conn = solanaConnection(); const mint = new PublicKey(mintStr); const info = await conn.getAccountInfo(mint);
  if (!info || !info.owner.equals(TOKEN_2022_PROGRAM_ID)) return false;
  try { const m = await getMint(conn, mint, 'confirmed', TOKEN_2022_PROGRAM_ID); const h = getTransferHook(m); return Boolean(h && h.programId && !h.programId.equals(PublicKey.default)); } catch { return false; }
}
/** On-chain + Jupiter verification of a candidate quote mint. */
export async function verifyQuoteMint(mintStr, { usdPrice: fallbackUsd = 0 } = {}) { /* ui.258: fallbackUsd is the issuer's own price for a mint Jupiter does not price yet (Oura on day one) */
  const mint = new PublicKey(mintStr); const conn = solanaConnection();
  const info = await conn.getAccountInfo(mint); if (!info) throw new Error('mint account not found');
  const program = info.owner.equals(TOKEN_2022_PROGRAM_ID) ? TOKEN_2022_PROGRAM_ID : TOKEN_PROGRAM_ID;
  const m = await getMint(conn, mint, 'confirmed', program);
  const jup = await jupiterToken(mintStr); const usd = (await jupiterUsdPrice(mintStr)) || Number(fallbackUsd) || 0;
  // A badge is needed only for a Token-2022 mint with a transfer hook (Meteora's unsupported-extension case, e.g. $PUMP). Plain
  // Token-2022 and classic SPL need none. `badge` here means "the badge requirement is satisfied", so it is true unless a hook mint lacks one.
  const is2022 = program.equals(TOKEN_2022_PROGRAM_ID);
  let hasHook = false; if (is2022) { try { const h = getTransferHook(m); hasHook = Boolean(h && h.programId && !h.programId.equals(PublicKey.default)); } catch {} }
  /* ui.257: the transfer-fee state decides the path (0.2.2): a non-zero fee or a live fee authority → create_config2 + a Meteora token badge; zero fee with the authority revoked → permissionless */
  const fee = SDKX.classifyQuoteFee(is2022 ? m : null); const hasBadge = is2022 ? await hasTokenBadge(mintStr).catch(() => false) : false;
  const badge = (is2022 && (hasHook || fee.needsConfig2)) ? hasBadge : true;
  // Meteora's 6-9 decimal limit is on the BASE token the curve mints (Ember always uses 6), NOT the pair (quote) token. A pair token just
  // needs to be a usable SPL mint with 9 or fewer decimals: PEPE (4), BONK (5), USDC (6), SOL (9) all qualify. Verified: the curve builds
  // for a 4-decimal quote. An earlier version wrongly required 6-9 here and refused valid low-decimal memes.
  const dbcOk = m.decimals <= 9 && usd > 0 && badge && !hasHook;
  const note = dbcOk ? (fee.needsConfig2 ? `charges a ${fee.fee.bps / 100}% transfer fee${fee.authority === 'live' ? ' (fee authority live)' : ''}: pairs through create_config2 + the Meteora badge (DBC 0.2.2, 2026-10-16)` : '') : usd <= 0 ? 'no Jupiter price' : hasHook ? (badge ? 'Token-2022 with a transfer hook (Ember does not pair with hook mints)' : 'Token-2022 with a transfer hook and no Meteora token badge') : (is2022 && fee.needsConfig2 && !badge) ? `charges a ${fee.fee.bps / 100}% transfer fee and has no Meteora token badge yet (theirs to create)` : 'more than 9 decimals (Meteora tops out at 9)';
  return { mint: mintStr, decimals: m.decimals, tokenProgram: is2022 ? 'token-2022' : 'spl', transferHook: hasHook, tokenBadge: badge, hasBadge, transferFeeBps: fee.fee.bps, transferFeeAuthority: fee.authority, needsConfig2: fee.needsConfig2, engines: dbcOk ? ['dbc'] : [], engine: dbcOk ? 'dbc' : '', supply: m.supply.toString(), symbol: jup?.symbol || '', name: jup?.name || '', icon: jup?.icon || '', verifiedOnJupiter: Boolean(jup?.verified), usdPrice: usd, ok: dbcOk, note };
}

// ---------------------------------------------------------------- curve
export function normalizeGraduateUsd(v) { const n = Number(v); return GRADUATE_OPTIONS.includes(n) ? n : SOLANA_ECON.graduateUsd; }
/** Launch add-ons (independent of the fee module), all enforced by the DBC program itself:
 *   shield   { peakBps, minutes }  fee scheduler: trading fee starts at peakBps and decays exponentially to the normal tax over `minutes`
 *   volatilityFee  boolean          Meteora dynamic fee (up to +20% of the base fee when price moves fast)
 *   airdropPct 0|5|10|15            reserve this % of supply as curve leftover; at graduation the keeper airdrops it (plus 80% of the
 *                                   quote surplus) pro-rata to everyone holding - see keeper.runAirdrop */
/** Current fee under an exponential shield (mirrors the on-chain scheduler closely enough for display). */
export function shieldFeeBps(l, now) { const s = l.shield; if (!s) return null; const t = Math.max(0, now - (l.createdAt || now)); const dur = s.minutes * 60; if (t >= dur) return { feeBps: l.feeBps || 200, active: false, endsAt: (l.createdAt || now) + dur }; const k = Math.floor(t / 60) / s.minutes; const fee = Math.round(s.peakBps * Math.pow((l.feeBps || 200) / s.peakBps, k)); return { feeBps: Math.max(l.feeBps || 200, fee), active: true, endsAt: (l.createdAt || now) + dur }; }
export const SHIELD_PEAKS = [5000, 7500, 9000], SHIELD_MINUTES = [10, 20, 30], AIRDROP_PCTS = [0, 5, 10, 15, 50, 60]; export const FLAME_AIRDROP_PCTS = [50, 60], FLAME_AIRDROP_PCT = 60; // 50 and 60 are fomode🔥 Flame only (Flame 50 / Flame 60; prepareLaunch refuses them elsewhere)
/** Curve shapes (ui.64). `classic` is the SDK's two-point constant-product curve, unchanged. The others are Meteora's 16-segment curves
 *  (`buildCurveWithLiquidityWeights`): the weight of each segment is how much liquidity sits at that price band, so a shape decides how
 *  much money it takes to move the price at each stage of the road from $4K to the cap. Same start, same cap, same supply; what changes
 *  is where the tokens are sold, and therefore how much quote the curve has raised when it graduates (the depth of the DAMM v2 pool).
 *  Measured on a $35K USDC coin (10% airdrop), a $1,000 first buy and the quote raised at graduation:
 *    classic  constant product                      $1K → 19.8% of supply, cap $6.1K · raises $8.2K
 *    steady   liquidity grows ×1.12 per band        $1K → 16.4%, cap $8.3K · raises $10.2K   a slightly livelier start, a deeper pool
 *    rocket   liquidity grows ×1.35 per band        $1K → 10.3%, cap $13.7K · raises $12.8K  thin at the start: the price jumps on little
 *             money (the first buyers get the fastest rise, fewer tokens per dollar), the last stretch is slow and the pool is the deepest
 *    wall     liquidity shrinks ×0.78 per band      $1K → 22.8%, cap $4.7K · raises $5.1K    thick at the start: a big early buy barely moves
 *             the price (the most tokens per dollar for the first buyers, no early pump), the last stretch is a sprint, the pool is thinnest
 *  Every shape is fitted to the program's supply check exactly like classic (dbc-supply.mjs). */
/** ui.236, four more shapes (same 16-band weighted builder; higher weight = more liquidity in that band = the price moves less there):
 *    stairs     four shelves, each thinner than the last           accumulation ledges: the price climbs, rests, climbs again
 *    slingshot  flat for half the curve, then a hard ramp          cheap and calm at the open (snipers get no early pump), brutal finish
 *    dome       liquidity thins gently from the start (×0.88)      early buyers do best, but the landing into graduation stays soft
 *    inferno    thin at both ends, thick in the middle             a hot open AND a hot finish, with a calm accumulation belly between */
export const CURVE_SHAPES = ['classic', 'steady', 'rocket', 'wall', 'stairs', 'slingshot', 'dome', 'inferno'];
export const CURVE_SHAPE_WEIGHTS = {
  steady: Array.from({ length: 16 }, (_, i) => Math.pow(1.12, i)),
  rocket: Array.from({ length: 16 }, (_, i) => Math.pow(1.35, i)),
  wall: Array.from({ length: 16 }, (_, i) => Math.pow(0.78, i)),
  stairs: Array.from({ length: 16 }, (_, i) => [1, 2.4, 5.8, 14][Math.floor(i / 4)]),
  slingshot: Array.from({ length: 16 }, (_, i) => (i < 8 ? Math.pow(1.05, i) : Math.pow(1.05, 8) * Math.pow(1.75, i - 8))),
  dome: Array.from({ length: 16 }, (_, i) => Math.pow(0.88, i)),
  inferno: Array.from({ length: 16 }, (_, i) => 0.6 + 3 * Math.exp(-((i - 7.5) ** 2) / 10)),
};
export const normalizeShape = s => (CURVE_SHAPES.includes(String(s || '')) ? String(s) : 'classic');
/** The weighted builder needs a leftover to absorb its per-segment rounding (`leftOverDelta must be less than totalLeftover`): with no airdrop a
 *  shaped curve keeps this many tokens (0.002% of the supply) as leftover. Measured: 10,000 passes every shape × pair × cap tried; 1,000 does not.
 *  It is never airdropped (airdropPct stays 0) and sits in the pool after migration, where the partner can withdraw it. */
export const SHAPE_MIN_LEFTOVER = 20_000;
/** ui.143 Gravity Fee: the graduated DAMM v2 pool runs Meteora's MARKET-CAP fee scheduler (cp-amm base fee mode 4, exponential). The fee
 *  starts at `peakBps` at the graduation price and falls, one step per `sqrt_price_step_bps` of √price above it, to the coin's own tax once
 *  the market cap has grown `multiple`× (GRAVITY_PERIODS steps); a dump back toward the graduation price puts the fee back up. After `days`
 *  the scheduler expires and the fee is the tax for good. All on chain (base_fee/fee_market_cap_scheduler.rs); the keeper only reads it. */
export const GRAVITY_PEAKS = [500, 750, 1000], GRAVITY_MULTIPLES = [2, 5, 10], GRAVITY_DAYS = [7, 30, 90], GRAVITY_PERIODS = 20; // peak ≤ 10%: the program caps a migrated pool's fee at 1000 bps
/** ui.143 Self-deepening: the graduated pool is a DAMM v2 COMPOUNDING pool (collect fee mode 2): this share of every LP fee is folded back into
 *  the reserves instead of being claimable, so the pool deepens with its own volume; the rest is claimed and routed like any other fee. */
export const COMPOUNDING_BPS = [2500, 5000, 7500];
/** ui.168 Finisher: this share of the supply is reserved as curve leftover and handed, at graduation, to the wallet whose buy completed the curve,
 *  with its handle engraved on the coin page. The completing buy is a DBC `swap2` in PartialFill mode: it takes only what the curve still
 *  needs and leaves the rest in the buyer's wallet (an exact-in buy over the end of the curve is refused by the program). In DBC 0.2 the
 *  quote surplus above the threshold is rounding dust, because PartialFill stops exactly at the threshold, so the prize is a supply slice. */
export const FINISHER_PCTS = [1, 2, 5];
/** ui.184 Gift: half, three quarters or nine tenths of the supply reserved as curve leftover and sent, the moment the coin graduates, to ONE wallet the
 *  launcher names (a public figure's, a treasury, a partner). The curve sells what is left; DBC never touches the leftover until migration, then the
 *  keeper withdraws it and transfers it in one go (solana/airdrop.mjs, the same path as a fomode trader's airdrop). The wallet is typed, so it is
 *  checked hard: a real on-curve wallet, never the creator, never the platform, never a program. Not with an airdrop, a Finisher or fomode. */
export const GIFT_PCTS = [50, 75, 90];
const isOnCurveWallet = w => { try { return PublicKey.isOnCurve(new PublicKey(String(w || '').trim()).toBytes()); } catch { return false; } };
/** ui.168 Founder's Buy: the creator's first buy rides in the launch transaction itself. DBC's `enable_first_swap_with_min_fee` (on in every
 *  Ember config) charges the FIRST swap of a pool the scheduler's floor fee instead of its starting fee when, and only when, that swap is in the
 *  same transaction as the pool's initialization, with no referral account and no CPI (process_swap.rs validate_contain_initialize_pool_ix_and_no_cpi).
 *  So with a Sniper Shield at 90% the launcher pays the tax (2%) and the sniper in the next slot pays 90%. Only meaningful with a Shield.
 *  0️⃣ CLOSED on a Block 0 coin, which under the rule is every new coin: that buy is a dev buy in block 0, so the flag is off in the config
 *  (curveFor) and a launch that sends one is refused in words (block0.mjs block0Rule). Coins launched with it before keep it. */
/** ui.257 · the toll: the transfer fee the coin itself carries (Token-2022 TransferFeeConfig, set by create_config2, program 0.2.2). 1, 2, 3, 4, 5 or 10% of every
 *  transfer anywhere, withheld in the coin and claimed by the partner (Ember's keeper routes it by the module). */
export const TOLL_BPS = [100, 200, 300, 400, 500, 1000]; /* 🤝 ui.310: 4%, the Ember Friends size */ export const TOLL_DEFAULT_BPS = 200; export const TOLL_MODES = ['tollgate', 'reflection', 'turnstile', 'friends']; export const TOLL_ROUTE_OF = { tollgate: 'burn', reflection: 'holders', turnstile: 'lotto' }; /* 👾 ui.314: a Friends coin is a toll coin at 4%, always; its route is the creator's dial (friendsToll) */
export function normalizeAddons(a = {}) {
  const shield = a.shield && SHIELD_PEAKS.includes(Number(a.shield.peakBps)) && SHIELD_MINUTES.includes(Number(a.shield.minutes)) ? { peakBps: Number(a.shield.peakBps), minutes: Number(a.shield.minutes) } : null;
  const gravity = a.gravity && GRAVITY_PEAKS.includes(Number(a.gravity.peakBps)) && GRAVITY_MULTIPLES.includes(Number(a.gravity.multiple)) && GRAVITY_DAYS.includes(Number(a.gravity.days)) ? { peakBps: Number(a.gravity.peakBps), multiple: Number(a.gravity.multiple), days: Number(a.gravity.days) } : null;
  const guard = a.guard && GUARD_MAX_BPS.includes(Number(a.guard.maxBps)) ? { maxBps: Number(a.guard.maxBps) } : null;
  const tollBps = Number(a.toll?.bps ?? a.tollBps ?? 0); const toll = TOLL_BPS.includes(tollBps) ? { bps: tollBps } : null; /* ui.257: the toll, a Token-2022 transfer fee on the coin itself (the Toll modules) */
  return { shield, volatilityFee: Boolean(a.volatilityFee), airdropPct: AIRDROP_PCTS.includes(Number(a.airdropPct)) ? Number(a.airdropPct) : 0, curveShape: normalizeShape(a.curveShape), gravity, compoundingBps: COMPOUNDING_BPS.includes(Number(a.compoundingBps)) ? Number(a.compoundingBps) : 0, toll,
    finisherPct: FINISHER_PCTS.includes(Number(a.finisherPct)) ? Number(a.finisherPct) : 0, founderBuy: Boolean(a.founderBuy) && Boolean(shield) && !a.block0 /* 0️⃣ a Block 0 coin has no floor-fee exception to ride on */, guard, block0: Boolean(a.block0) /* 0️⃣ Block 0: 90% in the creation block. A pool has one fee schedule, so beside a Sniper Shield the Shield's schedule carries it and must start at 90% (block0Rule says so in words; curveFor builds nothing less) */,
    gift: a.gift && GIFT_PCTS.includes(Number(a.gift.pct)) ? { pct: Number(a.gift.pct), wallet: isOnCurveWallet(a.gift.wallet) ? String(a.gift.wallet).trim() : '' } : null /* ui.184: the pct alone shapes the curve (previews pass no wallet); prepareLaunch insists on the wallet */ };
}
/** The share of the supply the curve never sells: the airdrop and the Finisher's bag, or the rounding leftover a shaped curve needs. */
export function leftoverFor(addons, shape = normalizeShape(addons.curveShape)) { return Math.max(shape === 'classic' ? 0 : SHAPE_MIN_LEFTOVER, Math.round(SOLANA_ECON.totalSupply * (Number(addons.airdropPct || 0) + Number(addons.finisherPct || 0) + Number(addons.gift?.pct || 0)) / 100)); }
/** The migrated (DAMM v2) pool's fee block for a launch: the coin's tax carried over, or Gravity's scheduler on top of it, on a plain or a compounding pool. Pure. */
export function migratedPoolFeeFor(feeBps, addons = normalizeAddons()) {
  const tax = migratedFeeBpsFor(feeBps); const g = addons.gravity;
  if (g && g.peakBps <= tax) throw new Error(`Gravity Fee needs a peak above the coin's graduated fee (${tax / 100}%): ${g.peakBps / 100}% is not`);
  /* ui.257: a toll coin, or a quote mint that charges a transfer fee (or keeps a live fee authority), must migrate in Compounding mode (program 0.2.2); with
     compoundingFeeBps 0 the trading fee is still collected in the quote token, so the keeper's claim is unchanged */
  const compounding = Boolean(addons.compoundingBps || addons.toll || addons.quoteFee);
  return { collectFeeMode: compounding ? MigratedCollectFeeMode.Compounding : MigratedCollectFeeMode.QuoteToken, dynamicFee: DammV2DynamicFeeMode.Disabled, poolFeeBps: g ? g.peakBps : tax,
    ...(compounding ? { compoundingFeeBps: Number(addons.compoundingBps || 0) } : {}),
    ...(g ? { baseFeeMode: DammV2BaseFeeMode.FeeMarketCapSchedulerExponential, marketCapFeeSchedulerParams: { endingBaseFeeBps: tax, numberOfPeriod: GRAVITY_PERIODS, priceMultiple: g.multiple, schedulerExpirationDuration: g.days * 86_400 } } : {}) };
}
export const _curveFor = (...a) => curveFor(...a);
export function curveFor(quoteDecimals, quoteUsd, feeBps, graduateUsd, addons = normalizeAddons(), migrationFeePct = MIGRATION_FEE_PCT, lockDays = lpLockDays() /* ⚙️ ui.327 */) {
  const toQuote = usd => usd / quoteUsd;
  if (addons.block0 && addons.shield && Number(addons.shield.peakBps) < BLOCK0_FEE_BPS) throw new Error(`a Block 0 coin's Sniper Shield starts at ${BLOCK0_FEE_BPS / 100}% (got ${addons.shield.peakBps / 100}%): what a Shield starts at is what the creation block pays`);
  const baseFeeParams = addons.shield
    ? { baseFeeMode: BaseFeeMode.FeeSchedulerExponential, feeSchedulerParam: { startingFeeBps: addons.shield.peakBps, endingFeeBps: feeBps, numberOfPeriod: addons.shield.minutes, totalDuration: addons.shield.minutes * 60 } } /* 0️⃣ on a Block 0 coin this starts at 90% (checked above): the creation block pays 90%, and the rest of the first minute with it */
    : addons.block0 ? { baseFeeMode: BaseFeeMode.FeeSchedulerLinear, feeSchedulerParam: block0Schedule(feeBps) } /* 0️⃣ 90% for one period of one slot, then the tax (block0.mjs) */
    : { baseFeeMode: BaseFeeMode.FeeSchedulerLinear, feeSchedulerParam: { startingFeeBps: feeBps, endingFeeBps: feeBps, numberOfPeriod: 0, totalDuration: 0 } };
  const shape = normalizeShape(addons.curveShape); const builder = shape === 'classic' ? buildCurveWithMarketCap : (p => buildCurveWithLiquidityWeights({ ...p, liquidityWeights: CURVE_SHAPE_WEIGHTS[shape] }));
  const build = gradUsd => builder({
    token: { tokenType: addons.guard || addons.toll ? TokenType.Token2022 : TokenType.SPLToken /* ui.168 Curve Guard: a Token-2022 mint whose transfer hook is the guard program; ui.257 the toll: a Token-2022 mint with a transfer fee */, tokenBaseDecimal: TokenDecimal.SIX, tokenQuoteDecimal: quoteDecimals, tokenAuthorityOption: TokenAuthorityOption.Immutable, totalTokenSupply: SOLANA_ECON.totalSupply, leftover: leftoverFor(addons, shape) },
    fee: { baseFeeParams, dynamicFeeEnabled: addons.volatilityFee, collectFeeMode: CollectFeeMode.QuoteToken, creatorTradingFeePercentage: 0 /* all fees to the platform partner; the keeper routes the creator side by module */, poolCreationFee: 0, enableFirstSwapWithMinFee: !addons.block0 /* 0️⃣ on a Block 0 coin, with or without a Shield, the program's one exception is closed: a buy inside the creation transaction pays 90% like every buy of that block */ },
    migration: { migrationOption: MigrationOption.MET_DAMM_V2, migrationFeeOption: MigrationFeeOption.Customizable, migrationFee: { feePercentage: migrationFeePct, creatorFeePercentage: 0 }, migratedPoolFee: migratedPoolFeeFor(feeBps, addons) },
    liquidityDistribution: liquidityDistributionFor({ lockDays, platformPct: SOLANA_ECON.lockedLiquidity.platformPct, creatorPct: SOLANA_ECON.lockedLiquidity.creatorPct }) /* ⚙️ ui.327: the platform's share permanently locked (Ember), or vesting for SOLANA_LP_LOCK_DAYS days and then handed to the creator */,
    lockedVesting: { totalLockedVestingAmount: 0, numberOfVestingPeriod: 0, cliffUnlockAmount: 0, totalVestingDuration: 0, cliffDurationFromMigrationTime: 0 },
    activationType: addons.block0 && !addons.shield ? ActivationType.Slot : ActivationType.Timestamp, /* 0️⃣ a Block 0 coin's fee schedule counts slots, so its one period is exactly the creation block; the cluster clock moves in whole seconds that two or three blocks share. A Shield's schedule is minutes long and stays on the timestamp clock. Only the fee scheduler reads this clock, and the graduated pool is opened on the timestamp clock either way */
    initialMarketCap: toQuote(SOLANA_ECON.openUsd),
    migrationMarketCap: toQuote(gradUsd),
  });
  // The SDK sizes the curve to its OWN supply arithmetic with zero margin, and the program's arithmetic differs by rounding: it CEILS the
  // migration quote amount (threshold × (100 − migration fee) / 100) where the SDK floors it. With a migration fee on, every fresh config
  // whose threshold is not a multiple of 10 is therefore a few base units over the supply on chain and create_config answers 6020
  // InvalidTokenSupply; on a pair whose threshold is a small number of raw units (WBTC: 0.1 BTC = 10.7M units) the overshoot is millions
  // of base units and no $1 cap nudge lands on a good threshold. dbc-supply.mjs mirrors the program's check exactly, so it is settled
  // HERE, before anything is sent: rebuild the curve for a cap a hair different (steps of about one threshold unit, under a cent) until
  // the program's own sum fits, which keeps the migration exactly at the curve's segment boundary, as the SDK designed it. If no such
  // cap turns up (it always does within a few tries: one threshold in ten is a multiple of 10) fall back to raising the threshold by
  // the fewest units that fit. `curveFit` records what happened: { capUsd, moved } (moved = threshold units added by the fallback, 0 normally).
  let built = build(graduateUsd); let capUsd = graduateUsd; let check = programSupplyCheck(built);
  if (!check.ok) { const T = Number(check.threshold); for (let k = 1; k <= 300 && !check.ok; k++) { const cap = graduateUsd * (1 + 2 * k / Math.max(1, T)); const b = build(cap); const c = programSupplyCheck(b); if (c.ok) { built = b; capUsd = cap; check = c; } } }
  const withFit = (params, fit) => Object.defineProperty(params, 'curveFit', { value: fit, enumerable: false, configurable: true }); // not enumerable: never spread into the SDK call
  if (check.ok) return withFit(built, { capUsd, moved: 0n, threshold: check.threshold, migrationBase: check.migrationBase, swapBase: check.swapBase, shape });
  const fit = fitCurveToProgram(built); return withFit(fit.params, { capUsd, moved: fit.moved, threshold: fit.check.threshold, migrationBase: fit.check.migrationBase, swapBase: fit.check.swapBase, shape });
}

// ---------------------------------------------------------------- launch (prepare / submit)
const MEMO_PROGRAM_ID = new PublicKey('MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr');
/** The wallet that co-signs every launch for indexers (Jupiter launchpad screener, terminals). SOLANA_LAUNCH_SIGNER_KEYPAIR makes it a
 *  dedicated key with no funds and no other role; without it the platform wallet signs. Either way the fee claimer stays the platform. */
let launchSignerKp = null;
export function launchSignerKeypair() { if (launchSignerKp) return launchSignerKp; const s = String(process.env.SOLANA_LAUNCH_SIGNER_KEYPAIR || '').trim(); if (s) { launchSignerKp = s.startsWith('[') ? Keypair.fromSecretKey(Uint8Array.from(JSON.parse(s))) : Keypair.fromSecretKey(bs58.decode(s)); return launchSignerKp; } return platformKeypair(); }
const configsFile = () => path.resolve(process.env.SOLANA_CONFIGS_FILE || path.join(path.dirname(path.resolve(process.env.SOLANA_LAUNCHES_FILE || '.data/solana-launches.json')), 'solana-configs.json'));
/** 🤝 ui.283: a config per module. A DBC config is shared by every launch with the same curve parameters, whatever its module (the module is Ember's,
 *  routed by the keeper; the chain never sees it). A partner indexing a pair by config key cannot tell the modules apart that way, so on a Tessera
 *  pair the module is part of the key (one config per module and parameter set, a one-off 0.01 SOL rent each), and SOLANA_CONFIG_PER_MODULE=1
 *  does the same on every pair. */
export const CONFIG_PER_MODULE = /^(1|true|yes|on)$/i.test(String(process.env.SOLANA_CONFIG_PER_MODULE || ''));
export function configKeyedByModule(quoteMint) { if (CONFIG_PER_MODULE) return true; try { return KNOWN_TESSERA.some(k => k.mint === String(quoteMint || '')) || Boolean(loadQuoteRegistry().quotes.find(q => q.mint === String(quoteMint || '') && /^tessera$/i.test(String(q.provider || '')))); } catch { return false; } }
export function configKeyFor({ quoteMint, feeBps, gradQuote, addons, dammFeeBps, mode = '', lockDays = lpLockDays() /* ⚙️ ui.327 */ }) { const a = addons || {}; const lk = SOLANA_ECON.lockedLiquidity; return createHash('sha256').update(JSON.stringify({ quoteMint, feeBps, gradQuote, dammFeeBps, migrationFeePct: MIGRATION_FEE_PCT, ...(mode && configKeyedByModule(quoteMint) ? { mode: String(mode) } : {}) /* ui.283 */, locked: `${lk.platformPct}/${lk.creatorPct}` /* ui.138: the LP split is on chain in the config; a change of SOLANA_LOCKED_*_PCT must make a new one, so the split is part of the key (every combination gets a fresh config once after this deploy) */, ...(Number(lockDays) > 0 ? { lockDays: Number(lockDays) } : {}) /* ⚙️ ui.327: a timed lock is a vesting block in the config; only a locking deployment's keys carry it, Ember's never change */, shield: a.shield || null, ...(a.block0 ? { block0: BLOCK0_FEE_BPS } : {}) /* 0️⃣ another fee schedule and another clock: its own config (keys without it never change) */, vol: Boolean(a.volatilityFee), airdrop: Number(a.airdropPct || 0), ...(normalizeShape(a.curveShape) !== 'classic' ? { shape: normalizeShape(a.curveShape) } : {}), ...(a.gravity ? { gravity: a.gravity } : {}), ...(Number(a.compoundingBps) > 0 ? { compounding: Number(a.compoundingBps) } : {}), ...(a.toll ? { toll: Number(a.toll.bps) } : {}), ...(a.quoteFee ? { quoteFee: true } : {}) /* ui.257 */ /* ui.143: both live in the config's migrated-pool block */, ...(Number(a.gift?.pct) > 0 ? { gift: Number(a.gift.pct) } : {}) /* ui.184: the leftover shapes the curve; the wallet does not */, ...(Number(a.finisherPct) > 0 ? { finisher: Number(a.finisherPct) } : {}) /* ui.168: more leftover */, ...(a.guard ? { guard: a.guard.maxBps, hook: GUARD.program } : {}) /* ui.168: a Token-2022 config with the guard hook */ })).digest('hex').slice(0, 16); }
export function knownConfigs() { return readJsonSafe(configsFile(), null) || []; }
function rememberConfig(c) { const all = knownConfigs(); if (!all.some(x => x.config === c.config)) { all.push({ ...c, createdAt: Math.floor(Date.now() / 1000) }); try { atomicWrite(configsFile(), JSON.stringify(all)); } catch {} } }
export function confirmConfig(config) { const all = knownConfigs(); const c = all.find(x => x.config === config); if (c && !c.confirmed) { c.confirmed = true; try { atomicWrite(configsFile(), JSON.stringify(all)); } catch {} } }
/** Public: every DBC config Ember launches with, the partner (fee claimer) and the common signer. Terminals index on these. */
export function configsForIndexers() { const platform = platformPubkey().toBase58(); const signer = launchSignerKeypair().publicKey.toBase58(); const byCfg = new Map(); for (const l of listLaunches()) if (l.config) byCfg.set(l.config, (byCfg.get(l.config) || 0) + 1); /* 🟣 a DLMM Pro coin has no config: see `dlmm` below */ const known = new Map(knownConfigs().map(c => [c.config, c]));
  const configs = [...byCfg.entries()].map(([config, pools]) => { const k = known.get(config); const l = listLaunches().find(x => x.config === config); return { config, pools, quoteMint: k?.quoteMint || l?.quoteMint, quoteTicker: k?.quoteTicker || l?.quoteTicker, feeBps: k?.feeBps || l?.feeBps, reusable: Boolean(k?.confirmed) }; }).sort((a, b) => b.pools - a.pools);
  return { program: 'dbcij3LWUppWqq96dh6gJWwBifmcGfLSB5D4DuSMaqN', partner: platform, feeClaimer: platform, commonSigner: signer, launchSigner: signer, memo: 'ember-launchpad:<SYMBOL>', configs, count: configs.length, updatedAt: Math.floor(Date.now() / 1000),
    /* 🟣 launches on Meteora DLMM Pro: one launch pool per coin (no config). The platform wallet pays for and creates every pool and owns its two positions; the pool's `creator` field is the coin's creator; the creator's own transaction (the mint) carries the same signed memo. */
    dlmm: { program: 'dPro1D5wiqnGMH8vMDG23jh35btTHoWdyqXjqkqxe8n', engine: 'dlmm', poolPayer: platform, positionOwner: platform, launchSigner: signer, memo: 'ember-launchpad:<SYMBOL>', signerOn: ['the transaction that creates the mint (the creator pays it)', 'the transaction that creates the pool (the platform wallet pays it)'] /* 🟣 a DLMM Pro launch is two transactions: the launch signer signs both, with the memo in each */, tickSpacing: 100, pools: listLaunches().filter(l => l.engine === 'dlmm').length } }; }
// ---------------------------------------------------------------- 🟣 launches on Meteora DLMM Pro (solana/dlmm-launch.mjs, dlmm-engine.mjs)
/* The DLMM Pro coins by pool address and by mint, rebuilt when the list changes. Every function below that used to mean "the curve" asks this first. */
let dlmmIndex = { list: null, n: -1, byPool: new Map(), byMint: new Map() };
function dlmmRows() { const list = listLaunches(); if (dlmmIndex.list !== list || dlmmIndex.n !== list.length) { const byPool = new Map(), byMint = new Map(), escrows = new Set(); for (const l of list) if (l.engine === 'dlmm') { byPool.set(l.pool, l); byMint.set(l.mint, l); if (l.dlmm?.escrow) escrows.add(l.dlmm.escrow); } dlmmIndex = { list, n: list.length, byPool, byMint, escrows }; } return dlmmIndex; }
setEscrowTest(owner => (launchesMem ? dlmmRows().escrows?.has(owner) : false) || false); /* an escrow of reserved supply is never a holder and never paid (authorities.mjs payable). Asked only of a list that is already in memory: a process that never read its launches has none to pay on, and must not start reading (and logging) them here */
export const dlmmRowOf = pool => dlmmRows().byPool.get(String(pool || '')) || null;
export const dlmmCoinOf = mint => dlmmRows().byMint.get(String(mint || '')) || null;
/* The router's two doors (jupiterQuote, prepareEntrySwap) ask the index only when the launches are already in memory: a tool that prices something through the router
   and never read a launch (the desks' doctors) must not start reading, and logging, the launches file because of this question. Every process that trades a coin has. */
const launchesLoaded = () => Boolean(launchesMem);
/** The DLMM Pro coin whose own pair these two mints are (in either direction), or null: such a swap goes to the coin's pool itself, never to a router. */
export function dlmmPairOf(inputMint, outputMint) { const a = dlmmCoinOf(outputMint); if (a && a.quoteMint === String(inputMint)) return { l: a, sell: false }; const b = dlmmCoinOf(inputMint); if (b && b.quoteMint === String(outputMint)) return { l: b, sell: true }; return null; }
/** What a DLMM Pro launch cannot carry, said in words before anything is built; then the creator's transaction and the plan of the launch.
 *  Returns what prepareLaunch needs in the places a curve launch has its config: { tx, curve (the threshold, for the record), meta, answer }. */
async function prepareDlmmLaunch({ creator, custodialFor, mint, name, symbol, uri, quoteMint, q, dec, usd, feeBps, grad, ad, modeCfg, lockDays, asked }) {
  const LX = await import('./dlmm-launch.mjs'); const X = await import('./dlmm-chain.mjs'); const P = await import('./pro-core.mjs');
  if (ad.guard || asked?.guard) throw new Error('Curve Guard is not available on a DLMM Pro launch: its transfer hook would need a Meteora token badge for every single coin. Launch without it (Block 0 and the Sniper Shield guard the opening as before).');
  if (ad.gravity) throw new Error('Gravity Fee is not available on a DLMM Pro launch: the pool keeps one fee schedule for its whole life, and the opening block and the Sniper Shield are that schedule.');
  if (ad.compoundingBps) throw new Error('Self-deepening liquidity is not available on a DLMM Pro launch: the locked liquidity earns its fees in the pair token and all of them are routed by the coin\'s module.');
  if (ad.founderBuy) throw new Error("Founder's Buy is not available on a DLMM Pro launch: nobody trades before the opening, the creator included. Buy once the coin is live.");
  if (lockDays > 0) throw new Error(`this server releases the liquidity after ${lockDays} days (SOLANA_LP_LOCK_DAYS), which a DLMM Pro launch cannot do: its liquidity is locked for good. Unset it, or launch on the curve program (SOLANA_LAUNCH_ENGINE=dbc).`);
  if (Number(SOLANA_ECON.lockedLiquidity.creatorPct) > 0) throw new Error("SOLANA_LOCKED_CREATOR_PCT is above zero: on DLMM Pro the locked liquidity is the platform's position and the creator's side is paid out by the keeper. Set it to 0, or launch on the curve program (SOLANA_LAUNCH_ENGINE=dbc).");
  if (modeCfg.mode === 'deep' || modeCfg.mode === 'lp') throw new Error(`${modeCfg.mode === 'deep' ? 'Deep Pool' : 'LP rewards'} is built on the DAMM v2 pool a curve graduated into, which a DLMM Pro coin never has (it graduates inside its own pool): pick another module.`);
  if (P.isProMode(modeCfg.mode) && quoteMint === SOL_MINT) throw new Error(`${P.PRO_LABELS?.[modeCfg.mode] || modeCfg.mode} keeps its own DLMM Pro book of the coin against SOL, and a SOL-paired coin's launch pool already is that pool: pick another pair for this module, or another module on SOL.`);
  const pair = await X.pairSupport(quoteMint); if (!pair.open) throw new Error(`${q.ticker} cannot carry a launch yet: ${pair.why} Pick SOL, USDC or a pair marked open.`);
  const quoteProgram = q.tokenProgram === 'token-2022' ? 'token-2022' : 'spl-token';
  if (quoteMint !== SOL_MINT) { /* the program asks the pool's payer (the platform) for proof that it holds both tokens: any balance of the pair token will do */
    const ata = getAssociatedTokenAddressSync(new PublicKey(quoteMint), platformPubkey(), true, quoteProgram === 'token-2022' ? TOKEN_2022_PROGRAM_ID : TOKEN_PROGRAM_ID); let have = 0n; try { have = BigInt((await solanaConnection().getTokenAccountBalance(ata, 'confirmed')).value.amount); } catch {}
    if (have <= 0n) throw new Error(`${q.ticker} cannot carry a launch right now: the platform wallet holds none of it, and Meteora's program asks whoever opens a pool to hold both tokens. (Operator: send any amount of ${q.ticker} to ${platformPubkey().toBase58()}.)`); }
  const unit = 10n ** BigInt(SOLANA_ECON.baseDecimals); const supplyRaw = BigInt(SOLANA_ECON.totalSupply) * unit; const shape = normalizeShape(ad.curveShape);
  const bagPct = Number(ad.airdropPct || 0) + Number(ad.finisherPct || 0) + Number(ad.gift?.pct || 0); const bagRaw = BigInt(Math.round(SOLANA_ECON.totalSupply * bagPct / 100)) * unit; /* the supply an add-on reserves: a curve's leftover, here an escrow until graduation */
  const built = await LX.buildLaunch({ creator: custodialFor || creator, payer: creator, mint, name, symbol, uri, quoteMint, quoteDecimals: dec, quoteUsd: usd, quoteProgram, feeBps, graduateUsd: grad, openUsd: SOLANA_ECON.openUsd, supplyRaw, baseDecimals: SOLANA_ECON.baseDecimals, bagRaw, migrationFeeBps: Math.round(MIGRATION_FEE_PCT * 100), weights: shape === 'classic' ? null : CURVE_SHAPE_WEIGHTS[shape], addons: ad, tollBps: ad.toll ? ad.toll.bps : 0 });
  const plan = built.plan; const accounts = 2_100_000 * (plan.bagRaw > 0n ? 2 : 1); const total = built.costLamports + built.mintRentLamports + accounts + 15_000; const back = LX.launchCostEstimate({ bands: plan.ranges.length }).backLamports;
  const slots = built.dlmm.openSlots; const threshold = Number(plan.thresholdRaw) / 10 ** dec;
  return { tx: built.tx, curve: { migrationQuoteThreshold: { toString: () => plan.thresholdRaw.toString() } },
    meta: { engine: 'dlmm', pool: built.pool, config: '', baseProgram: built.baseProgram, quoteProgram, dammFeeBps: Number(feeBps) /* the fee after graduation is the pool's own: the same tax */, migrationThreshold: threshold, dlmm: built.dlmm },
    answer: { engine: 'dlmm', pool: built.pool, config: '', launchCost: { lamports: total, sol: total / 1e9, toPlatformLamports: built.costLamports, mintLamports: built.mintRentLamports, backAtGraduationLamports: back, note: 'the rent of the coin, of its pool and of the pool\'s positions; the part for the curve position returns to the creator wallet at graduation' },
      opening: { slots, seconds: Math.ceil(slots * 0.4), clock: built.dlmm.clock, note: 'trading opens for everyone at the same instant, a few seconds after the launch transaction' }, raise: { quote: Number(plan.raiseRaw) / 10 ** dec, threshold, curvePct: Number(plan.curveTokens * 10_000n / plan.supplyRaw) / 100, reservePct: Number(plan.reserveTokens * 10_000n / plan.supplyRaw) / 100 } } };
}
/** The launch studio's drawing for a DLMM Pro launch, in the shape solana/curve-preview.mjs has always answered (points, buys, start, threshold, end), from the same plan a launch is built from. Pure. */
export async function dlmmCurvePreview({ quoteDecimals, quoteUsd, feeBps, graduateUsd, addons, points = 48 }) {
  const LX = await import('./dlmm-launch.mjs'); const C = await import('./dlmm-curve.mjs'); const unit = 10n ** BigInt(SOLANA_ECON.baseDecimals); const shape = normalizeShape(addons.curveShape);
  const bagPct = Number(addons.airdropPct || 0) + Number(addons.finisherPct || 0) + Number(addons.gift?.pct || 0); const bagRaw = BigInt(Math.round(SOLANA_ECON.totalSupply * bagPct / 100)) * unit;
  const { plan } = LX.launchPlan({ quoteDecimals, quoteUsd, openUsd: SOLANA_ECON.openUsd, graduateUsd, supplyRaw: BigInt(SOLANA_ECON.totalSupply) * unit, bagRaw, migrationFeeBps: Math.round(MIGRATION_FEE_PCT * 100), weights: shape === 'classic' ? null : CURVE_SHAPE_WEIGHTS[shape], tollBps: addons.toll ? addons.toll.bps : 0 });
  return { ...C.sampleCurve(plan, { quoteDecimals, quoteUsd, feeBps, points, graduateUsd, leftoverPct: bagPct, baseDecimals: SOLANA_ECON.baseDecimals }), cost: LX.launchCostEstimate({ bands: plan.ranges.length, toll: Boolean(addons.toll), bag: bagRaw > 0n }) };
}
/** How long submitLaunch waits for the platform's part before it answers (the opening goes on in the background either way). */
const DLMM_OPEN_WAIT_MS = Math.max(5_000, Number(process.env.SOLANA_DLMM_OPEN_WAIT_MS || 45_000));
/** The platform's part of a DLMM Pro launch, right after the creator's transaction: pool, positions, liquidity, lock. Answers { opening: { stage,
 *  opensAt, ... } }; an interruption is logged and picked up again by the keeper (dlmm-launch.mjs completeLaunch decides every step from the chain). */
async function openDlmmLaunch(pool) {
  const l = listLaunches().find(x => x.pool === pool); if (!l) return { opening: { stage: 'unknown' } };
  const LX = await import('./dlmm-launch.mjs'); const E = await import('./dlmm-engine.mjs');
  const run = LX.completeOnce(l, { save: patch => E.patchLaunch(l, patch), log: console.log }).then(r => { marketsCache.at = 0; poolStateCache.delete(l.pool); console.log(`[dlmm] ${l.symbol}: live · trading opens ${r.clock === 'slot' ? `at slot ${r.openPoint}` : `at ${new Date(Number(r.openPoint) * 1000).toISOString()}`}${r.missedOpening ? ' (the liquidity landed after the opening point)' : ''}`); return { opening: { stage: r.stage, opensAt: r.opensAt, openPoint: r.openPoint, clock: r.clock, ...(r.missedOpening ? { missedOpening: true } : {}) } }; })
    .catch(e => { console.error(`[dlmm] ${l.symbol}: opening interrupted · ${String(e?.message || e).slice(0, 200)} (the keeper picks it up again)`); return { opening: { stage: l.dlmm?.stage || 'new', error: String(e?.message || e).slice(0, 200) } }; });
  let timer; const late = new Promise(res => { timer = setTimeout(() => res({ opening: { stage: l.dlmm?.stage || 'new', pending: true } }), DLMM_OPEN_WAIT_MS); timer.unref?.(); });
  return Promise.race([run, late]).finally(() => clearTimeout(timer));
}
/** DLMM Pro launches whose opening did not finish (a restart in the seconds after a launch, an RPC that went quiet): finish them. The keeper calls this every tick; a
 *  launch younger than `graceSec` is left to the request that is still opening it. */
export async function resumeDlmmLaunches({ log = console.log, graceSec = 90, maxAgeSec = 7 * 86_400 } = {}) {
  const now = Math.floor(Date.now() / 1000); const due = listLaunches().filter(l => l.engine === 'dlmm' && l.dlmm && l.dlmm.stage !== 'live' && !l.stopped && now - Number(l.createdAt || 0) > graceSec && now - Number(l.createdAt || 0) < maxAgeSec); if (!due.length) return { resumed: 0 };
  const LX = await import('./dlmm-launch.mjs'); const E = await import('./dlmm-engine.mjs'); let resumed = 0;
  for (const l of due.slice(0, 5)) { try { const r = await LX.completeOnce(l, { save: patch => E.patchLaunch(l, patch), log }); resumed++; marketsCache.at = 0; poolStateCache.delete(l.pool); log(`[dlmm] ${l.symbol}: opening finished on a later pass (${r.signatures.length} transaction(s))${r.missedOpening ? ' · the liquidity landed after the opening point' : ''}`); } catch (e) { log(`[dlmm] ${l.symbol}: opening still interrupted · ${String(e?.message || e).slice(0, 160)}`); } }
  return { resumed };
}
/** The fields a market row adds for a DLMM Pro coin (the same as dlmm-engine.mjs rowFields; here so the static row needs no import). Pure. */
const dlmmRowFields = l => { const d = l.dlmm || {}; return { engine: 'dlmm', dlmm: { stage: String(d.stage || ''), opensAt: Number(d.opensAt || 0), clock: String(d.clock || 'slot'), ...(d.lpOpensAt ? { lpOpensAt: Number(d.lpOpensAt) } /* 🟣 until then the pool takes liquidity from the platform only */ : {}), ...(d.missedOpening ? { missedOpening: true } : {}), ...(d.completedBy ? { completedBy: d.completedBy } : {}), ...(d.grad?.migrateSig ? { migratedAt: Number(d.grad.migratedAt || 0), migrateSig: String(d.grad.migrateSig) } : {}) } }; };
const pending = new Map(); // launchId → { configKp, baseMintKp, expiresAt, meta }
const pendingFile = () => path.resolve(process.env.SOLANA_PENDING_FILE || path.join(path.dirname(path.resolve(process.env.SOLANA_LAUNCHES_FILE || '.data/solana-launches.json')), 'solana-pending-launches.json'));
function persistPending() { try { const o = {}; for (const [k, v] of pending) o[k] = { expiresAt: v.expiresAt, lastValidBlockHeight: v.lastValidBlockHeight, meta: v.meta }; atomicWrite(pendingFile(), JSON.stringify(o)); } catch {} }
function loadPending() { try { const o = readJsonSafe(pendingFile(), null) || {}; for (const [k, v] of Object.entries(o)) if (!pending.has(k) && v.expiresAt > Date.now()) pending.set(k, v); } catch {} }
/**
 * @param p { creatorWallet, name, symbol, uri, quoteMint, feeBps, graduateUsd, mode, splits, holdersBps, payInQuote }
 *   mode: 'keep' | 'split' | 'holders' | 'burn' | 'lotto' (see modes.mjs). Lotto forces a 3% tax.
 */
export async function prepareLaunch({ creatorWallet, custodialFor = '' /* 🤖 ui.289: the wallet the record names as the creator when the platform signs the launch for an agent's user (PayBox) */, custodialVia = 'paybox' /* 📱 ui.325: paybox | seeker, the badge the coin wears */, polyTicket = '' /* 🔵 ui.330: the ticket a POLY draft carries; verified, the coin wears her mark (via: 'poly') */, side = '' /* 🏰 a side project's coin (solana/side.mjs): only the side's own route hands this in, the public launch route drops it */, name, symbol, uri, image = '', description = '', links = {}, quoteMint, feeBps = 200, graduateUsd, mode = 'keep', splits = [], holdersBps, payInQuote, payMint, dipPct, addons, initialBuy, perpMarket, perpSide, perpLev, convictionBps, sisterMint, vaultCaps, vaultDays, sealDays, reserveAssets /* 🅧 ui.329 */, windowCapBps, windowSessions /* 🪟 the Discount Window's cap and sessions */, basketAssets, fomoHandle, fomoFlame, predictCategory, xHandle, gachaPack, gachaTurbo, gachaShareBps, gachaWhaleUsd, veilNoteUsd, jackpotBps, jackpotHour, jackpotRoll, lottoTickets, perpHarvest, perpProfit, predictStake, predictOracle, predictStreak, xHandles, xSpeed, xCharity, throneSplit, throneDecay, huntTarget, midasOneIn, midasSplit, warSpoils, summitMargin, minesOneIn, paperMarket, paperStance, paperLev, paperDeploy, paperDividends, paperWins, paperTakeProfit, earningsSpeakersBps, roadshowBy, targetTop, billboardAdBps, yoloMarket, yoloStance, yoloLev, yoloDeploy, yoloWins, yoloTakeProfit, yoloStop, mosaicSplit, relayMin, pulseCap, friendsDesign, friendsSupply, friendsToll }) {
  assertLegacyMoneyPath('new launches during emergency routing');
  /* 0️⃣ Block 0 is the rule of this door: every launch that comes through here, from the studio, an agent, a side or a script, charges 90% in its creation block
     (SOLANA_BLOCK0: optin makes it the creator's choice, 0 turns it off). Said in words before anything is read or built: such a coin has no Founder's Buy, and
     its Sniper Shield starts at 90% (block0.mjs block0Rule). The add-ons the launch is built with come from the same call below. */
  block0Rule(normalizeAddons(addons || {}), addons || {}, { buy: initialBuy });
  const { normalizeMode } = await import('./modes.mjs');
  const modeCfg = normalizeMode({ mode, splits, creatorWallet, holdersBps, payInQuote, dipPct, perpMarket, perpSide, perpLev, convictionBps, sisterMint, vaultCaps, vaultDays, sealDays, reserveAssets, basketAssets, windowCapBps, windowSessions, quoteMint, fomoHandle, fomoFlame, predictCategory, xHandle, gachaPack, gachaTurbo, gachaShareBps, gachaWhaleUsd, veilNoteUsd, jackpotBps, jackpotHour, jackpotRoll, lottoTickets, perpHarvest, perpProfit, predictStake, predictOracle, predictStreak, xHandles, xSpeed, xCharity, throneSplit, throneDecay, huntTarget, midasOneIn, midasSplit, warSpoils, summitMargin, minesOneIn, paperMarket, paperStance, paperLev, paperDeploy, paperDividends, paperWins, paperTakeProfit, earningsSpeakersBps, roadshowBy, targetTop, billboardAdBps, yoloMarket, yoloStance, yoloLev, yoloDeploy, yoloWins, yoloTakeProfit, yoloStop, mosaicSplit, relayMin, pulseCap, friendsDesign, friendsSupply, friendsToll });
  /* ⚙️ ui.327 white-label: SOLANA_MODES_ALLOWED narrows the modules on offer (any other is refused here, whatever a form sent); SOLANA_LP_LOCK_DAYS is read once, so a value the
     program would refuse fails the launch in words instead of locking the liquidity forever. Deep Pool permanently locks what it zaps next to the migrated position, which
     contradicts a timed lock, so it is not offered on a locking deployment. */
  { const offered = allowedModes(); if (modeCfg.window && !modeAllowed('window', offered)) throw new Error(`module window is not offered here${offered ? `: pick one of ${offered.join(', ')}` : ''}`); /* 🪟 a Discount Window launch is stored as a basket, and it is the window that has to be on offer: a list that names `basket` alone does not let one through, and a list that names `window` alone does */ if (!modeCfg.window && !modeAllowed(modeCfg.mode, offered)) throw new Error(`module ${modeCfg.mode} is not offered here${offered ? `: pick one of ${offered.join(', ')}` : ''}`); } /* 🅧 ui.329: the opt-in modules (dividend, reserve) are refused where SOLANA_MODES_ALLOWED does not name them, before their settings are judged */
  if (modeCfg.errors?.length) throw new Error(`module settings rejected: ${modeCfg.errors.join('; ')}`);
  const lockDays = lpLockDays(); if (lockDays > 0 && modeCfg.mode === 'deep') throw new Error(`Deep Pool permanently locks the liquidity it adds to the pool, which this server's ${lockDays}-day LP lock contradicts: pick another module`);
  // 👀 fomode: the recipient is looked up on the FOMO leaderboard NOW, by handle, and the wallet FOMO publishes for it is pinned into the record.
  // Fixed shape: 2% tax, $40K graduation, 10% of the supply reserved and airdropped to that same wallet at graduation. The creator gets nothing.
  // 🔥 Flame (ui.61): the same trader gets 60% of the supply at graduation instead, and every fee goes to the HOLDERS (the keeper runs holder
  // rounds on the module side; the trader gets nothing from fees, the creator still nothing).
  let fomo = null;
  if (modeCfg.mode === 'fomo') { const { fomoPaused } = await import('./fomo.mjs'); if (fomoPaused()) throw new Error('fomode👀 is paused by the operator: no new fomode launch is accepted right now. Pick another module for now.'); const m = await resolveFomoHandle(modeCfg.fomoHandle, { forLaunch: true }); if (!m) throw new Error(`@${modeCfg.fomoHandle} is not on the FOMO leaderboard right now (the top members of the top clans on fomo.family). Pick a handle from the list.`);
    if (m.wallet === String(creatorWallet)) throw new Error('fomode: you cannot pick yourself as the recipient'); fomo = { ...fomoRecord(m), fomoFlame: Boolean(modeCfg.fomoFlame) }; modeCfg.fomoWallet = m.wallet; feeBps = 200; graduateUsd = 40_000; const want = Number(addons?.airdropPct); addons = { ...(addons || {}), airdropPct: modeCfg.fomoFlame ? (FLAME_AIRDROP_PCTS.includes(want) ? want : FLAME_AIRDROP_PCT) : 10 }; } // 🔥 Flame 50 / Flame 60: the deployer picks the trader's share of the supply; anything else on Flame is 60
  if (FLAME_AIRDROP_PCTS.includes(Number(addons?.airdropPct)) && !fomo?.fomoFlame) throw new Error(`a ${FLAME_AIRDROP_PCTS.join('% or ')}% airdrop is only available on fomode🔥 Flame`);
  if (modeCfg.mode === 'gacha') { const G = await import('./gacha.mjs'); if (G.isMix(modeCfg.gachaPack)) { const open = await G.openMachines().catch(() => []); if (!open.length) throw new Error('no Collector Crypt machine is open right now (see /api/solana/gacha/machines?all=1)'); } else { const m = await G.machineOf(modeCfg.gachaPack).catch(() => null); if (!m) throw new Error(`${modeCfg.gachaPack} is not a machine on Collector Crypt right now (see /api/solana/gacha/machines)`); if (m.open === false) throw new Error(`${m.name} is closed on Collector Crypt right now`); modeCfg.gachaPack = m.code; /* ui.174: the table's spelling */ } } /* 🎴 ui.160 · ui.172 mix · ui.173 every machine */
  if (modeCfg.mode === 'basket') { const B = await import('./basket.mjs'); await B.assertBasketAssetsTransferable(modeCfg.basketAssets); await B.assertBasketAssetsTradable(modeCfg.basketAssets); } // a stock with a transfer hook could be bought but never delivered; one Jupiter cannot route into could never be bought
  if (modeCfg.window) await (await import('./window.mjs')).assertWindowAssets(modeCfg.basketAssets); /* 🪟 every stock of a Discount Window basket has to be on Parity's desk: a token without a share has no par to be bought under */
  if (modeCfg.mode === 'lotto' || modeCfg.mode === 'turnstile') feeBps = 300; // SuperLotto only runs on the 3% tax (ui.257: Turnstile's pool-fee side is the SuperLotto)
  if (modeCfg.mode === 'dividend') feeBps = dividendSplit().feeBps; /* 🅧 ui.329: the Dividend Engine's fee is fixed (SOLANA_DIVIDEND_FEE_BPS, 3%); a list without it refuses the module below, in words */
  if (!SOLANA_ECON.feeModes.some(m => m.bps === Number(feeBps))) { const forced = modeCfg.mode === 'lotto' || modeCfg.mode === 'turnstile' || modeCfg.mode === 'dividend'; throw new Error(`feeBps must be ${feeListText(SOLANA_ECON.feeModes.map(m => m.bps))}${forced ? ` (${modeCfg.mode} runs on the ${Number(feeBps) / 100}% tax only, which this server does not offer)` : ''}`); } /* ⚙️ ui.327: the list follows SOLANA_FEE_BPS; unset it reads "100, 200, 250 or 300" as before */
  const grad = normalizeGraduateUsd(graduateUsd);
  if (!name || !symbol) throw new Error('name and symbol are required'); if (String(symbol).length > 10) throw new Error('symbol must be ≤ 10 characters');
  const creator = new PublicKey(creatorWallet); const quote = new PublicKey(quoteMint);
  const reg = loadQuoteRegistry(); const q = reg.quotes.find(x => x.mint === quoteMint); if (!q) throw new Error('quote mint not registered');
  if (modeCfg.mode === 'paper') { const PP = await import('./paper-mill.mjs'); const why = PP.paperPairRule(quoteMint); if (why) throw new Error(why); } /* 🏭 ui.259 */
  if (modeCfg.mode === 'ipobell') { const PI = await import('./prestocks.mjs'); if (!PI.isPreIpo(q)) throw new Error(`IPO Bell runs on a pre-IPO pair only (PreStocks or Tessera: OpenAI, Anthropic, Anduril, Neuralink…); ${q.ticker} is not one. Pick one on the Pre-IPO tab.`); } /* ui.257 */
  if (modeCfg.mode === 'yolo') { const Y = await import('./yolo-mill.mjs'); const why = Y.yoloPairRule(quoteMint); if (why) throw new Error(why); } /* 🎰 ui.271 */
  if (['earnings', 'roadshow', 'target', 'billboard'].includes(modeCfg.mode)) { const FL = await import('./floor.mjs'); const why = FL.floorPairRule(quoteMint, q, modeCfg.mode); if (why) throw new Error(`${why} (${q.ticker} is not one)`); } /* 🏛 ui.270 */
  const usd = await jupiterUsdPrice(quoteMint); if (!(usd > 0)) throw new Error('quote price unavailable');
  const dec = q.decimals; if (!(dec >= 0 && dec <= 9)) throw new Error('quote decimals unsupported (a pair token can have up to 9; the 6-9 limit is on the base token, not the pair)');
  const configKp = Keypair.generate(), baseMintKp = Keypair.generate();
  const ad = block0Rule(normalizeAddons(addons || {}), addons || {}, { buy: initialBuy }); /* 0️⃣ the rule: block0 on, no Founder's Buy, a Shield from 90% */
  /* ui.257 · the toll family: Tollgate, Reflection and Turnstile carry a transfer fee on the coin (default 2%, pick 1/2/3/5/10%); no other module does. A toll coin is
     Token-2022 with the fee, made by create_config2, which program 0.2.2 answers (live since 2026-10-16) and SDK 2.0 builds. Refused in words on an older SDK. */
  if (modeCfg.mode === 'friends') ad.toll = { bps: 400 }; /* 👾 ui.314: always 4%, whatever the form sent: the vault's deposit math and the collection's promise are written for it */
  else if (TOLL_MODES.includes(modeCfg.mode)) { if (!ad.toll) ad.toll = { bps: TOLL_DEFAULT_BPS }; if (addons?.toll && !ad.toll) throw new Error(`the toll must be one of ${TOLL_BPS.map(b => b / 100 + '%').join(', ')}`); }
  else if (ad.toll) throw new Error('the toll is a module setting: pick Tollgate, Reflection or Turnstile to launch a coin with a transfer fee');
  if (ad.toll && addons?.guard) throw new Error('a toll coin cannot also carry a Curve Guard (Meteora: a transfer-hook config takes no transfer fee)');
  if (ad.toll && !SDKX.hasCreateConfig2(dbcClient())) throw new Error('the Toll modules need Meteora DBC 0.2.2 (live since 2026-10-16): this server still runs SDK 1.5 (bump @meteora-ag/dynamic-bonding-curve-sdk to 2.0.0)');
  /* ui.257 · the pair token's own transfer fee (PreStocks, Tessera): a non-zero fee or a live fee authority means create_config2 + a Meteora token badge (program 0.2.2) */
  const qfee = await quoteFeeStateCached(quoteMint).catch(() => null); const quoteNeedsV2 = Boolean(qfee?.needsConfig2); if (quoteNeedsV2) ad.quoteFee = true;
  if (quoteNeedsV2 && addons?.guard) throw new Error(`${q.ticker} charges a transfer fee, and Meteora refuses a transfer-hook coin on such a pair: launch without a Curve Guard, or pick another pair`);
  if (quoteNeedsV2 && !SDKX.hasCreateConfig2(dbcClient())) throw new Error(`${q.ticker} charges a transfer fee${qfee?.fee?.bps ? ` (${qfee.fee.bps / 100}%)` : ' authority'}: pairing with it needs Meteora DBC 0.2.2 (live since 2026-10-16) and SDK 2.0 (this server runs SDK 1.5: bump @meteora-ag/dynamic-bonding-curve-sdk to 2.0.0). Pick another pair until then.`);
  if (addons?.guard && !ad.guard) throw new Error(`Curve Guard: the cap must be one of ${GUARD_MAX_BPS.map(b => b / 100 + '%').join(', ')} of the supply`);
  if (ad.guard && !GUARD.enabled) throw new Error('Curve Guard is not available on this server: SOLANA_CURVE_GUARD_PROGRAM is not set (deploy programs/curve-guard first)');
  if (ad.guard) await assertGuardProgram();
  if (addons?.founderBuy && !ad.founderBuy && !ad.block0) throw new Error("Founder's Buy needs a Sniper Shield: without a shield the first swap already pays the tax"); /* 0️⃣ on a Block 0 launch the flag was dropped by the rule (an amount sent with it was refused above) */
  if (addons?.gift) { /* ui.184 Gift */ if (!ad.gift) throw new Error(`Gift: pick ${GIFT_PCTS.join(', ')}% of the supply`); if (!ad.gift.wallet) throw new Error('Gift: the wallet must be a real Solana wallet address (base58, on the curve)');
    if (ad.gift.wallet === String(creatorWallet)) throw new Error('Gift: the creator cannot gift the supply to their own wallet'); const { forbiddenRecipients } = await import('./policy.mjs'); if (forbiddenRecipients().has(ad.gift.wallet) || ad.gift.wallet === launchSignerKeypair().publicKey.toBase58()) throw new Error('Gift: the platform wallet, a program or a pool authority cannot receive the gift');
    if (ad.airdropPct > 0 || ad.finisherPct > 0) throw new Error('Gift: not together with a Graduation Airdrop or the Finisher (the gift already takes most of the supply)'); if (modeCfg.mode === 'fomo') throw new Error('Gift: not on fomode (there the supply goes to the FOMO trader)'); }
  /* 🟣 every new launch is a DLMM Pro launch (SOLANA_LAUNCH_ENGINE=dbc is the way back to the curve program). The creator signs one transaction, as before: it makes the
     coin and pays the pool's rent; the platform creates the pool and seeds it in the seconds after (solana/dlmm-launch.mjs). What follows down to the memo is the curve
     program's own preparation and is passed over. */
  const dl = (await import('./dlmm-launch.mjs')).launchEngine() === 'dlmm' ? await prepareDlmmLaunch({ creator, custodialFor, mint: baseMintKp.publicKey, name, symbol, uri, quoteMint, q, dec, usd, feeBps: Number(feeBps), grad, ad, modeCfg, lockDays, asked: addons || {} }) : null; const onDlmm = Boolean(dl);
  const curve = onDlmm ? dl.curve : curveFor(dec, usd, Number(feeBps), grad, ad);
  // ui.168 Founder's Buy: the creator's first buy rides in the launch transaction, so the program charges it the scheduler's FLOOR fee (the
  // tax) instead of the shield's starting fee. Sized here from the curve itself: nobody can trade before the pool exists in the same
  // transaction, so the fill is deterministic; minimumAmountOut keeps 1.5% for the scheduler's floor being a hair above the tax.
  let founder = null;
  if (ad.founderBuy) { let raw = 0n; try { raw = BigInt(String(initialBuy || '0').trim() || '0'); } catch { throw new Error('initialBuy must be a raw integer amount of the pair token'); }
    if (raw > 0n) { const net = raw - (raw * BigInt(feeBps) + 9999n) / 10000n; const w = walkCurve(curve, net); if (w.amountLeft > 0n) throw new Error(`Founder's Buy: ${Number(raw) / 10 ** dec} ${q.ticker} is more than the whole curve takes; the first buy cannot complete the curve`); founder = { amountIn: raw, expectedOut: w.baseOut, minOut: w.baseOut * 985n / 1000n, feeBps: Number(feeBps), shieldBps: ad.shield.peakBps }; if (ad.guard) { const cap = BigInt(Math.round(SOLANA_ECON.totalSupply * ad.guard.maxBps / 10_000)) * 10n ** BigInt(SOLANA_ECON.baseDecimals); if (w.baseOut > cap) throw new Error(`Founder's Buy: ${Number(raw) / 10 ** dec} ${q.ticker} would buy ${(Number(w.baseOut) / 10 ** SOLANA_ECON.baseDecimals).toLocaleString()} ${symbol}, over the Curve Guard cap of ${ad.guard.maxBps / 100}% of the supply`); } } }
  // A Token-2022 quote WITH a transfer hook (like $PUMP) needs a Meteora token badge and the transfer-hook launch path, which this
  // SPL-base launch does not build, so refuse it with a clear message rather than the program's cryptic 3007. A plain Token-2022 quote
  // (no hook) needs no badge: the SDK's createPool reads the quote's real program and uses the Token-2022 path automatically. SPL skips all this.
  let badge;
  if (q.tokenProgram === 'token-2022' && await quoteHasTransferHook(quoteMint).catch(() => false)) {
    throw new Error(`${q.ticker} is a Token-2022 token with a transfer hook (like $PUMP). It needs a Meteora token badge and the transfer-hook launch path, which Ember does not build, so it cannot be paired here. Plain SPL and non-hook Token-2022 tokens pair fine.`);
  }
  // A Token-2022 quote whose extensions Meteora only allows behind a TOKEN BADGE (a whitelist account Meteora creates per mint) must pass
  // that badge to create_config, or the program answers 6080 InvalidTokenBadge. Pass it whenever Meteora has one; a mint that needs one and
  // has none is caught below by the simulation and taken out of the picker.
  if (q.tokenProgram === 'token-2022') { try { if (await hasTokenBadge(quoteMint)) badge = await tokenBadgeAddress(quoteMint); } catch {} }
  if (onDlmm && !badge) badge = PublicKey.default; /* 🟣 the curve program's badge is not what a DLMM Pro launch needs: its pair was checked against Meteora's access registry above (prepareDlmmLaunch), and `badge` is not read again on that path */
  if (quoteNeedsV2 && !badge) throw new Error(`${q.ticker} charges a transfer fee, so Meteora must whitelist it with a token badge before a curve can open on it. There is no badge for this mint yet: ask Meteora (the badge is theirs to create), or pick another pair.`);
  // Stable config keys: launches with identical curve parameters share one DBC config (that is how DBC is meant to be used -
  // one config, many pools). The config is created with the first such launch and reused after; the set stays small and
  // indexable (see /api/solana/configs). Graduation is bucketed to 2 significant digits of quote so price drift doesn't spawn keys.
  const gradQuoteBucket = Number(Number(curve.migrationQuoteThreshold?.toString?.() ? Number(curve.migrationQuoteThreshold.toString()) / 10 ** dec : grad / usd).toPrecision(2));
  const configKey = configKeyFor({ quoteMint, feeBps: Number(feeBps), gradQuote: gradQuoteBucket, addons: ad, dammFeeBps: migratedFeeBpsFor(feeBps), mode: modeCfg.mode });
  const reuse = knownConfigs().find(c => c.key === configKey && c.confirmed);
  const platform = platformKeypair(); let tx; let configPk;
  // The pool transaction: pool init (+ the guard arming the mint, + the Founder's Buy) as one transaction (buildLaunchTx).
  const buildPoolTx = () => buildLaunchTx({ client: dbcClient(), creator, configPk, baseMint: baseMintKp.publicKey, name, symbol, uri, badge, addons: ad, founder });
  if (onDlmm) { configPk = PublicKey.default; tx = dl.tx; /* 🟣 no config, no curve program: the creator's transaction is the coin itself */ }
  else if (reuse) {
    configPk = new PublicKey(reuse.config);
    tx = await buildPoolTx();
  } else {
    // First launch with these parameters: create the config NOW, server-side, paid and signed by the platform (~0.01 SOL rent),
    // confirmed before the user signs anything. The user's transaction is then pool + memo only - well under the 1,232-byte limit
    // even with the dedicated launch signer - and the config is reusable for every later launch with the same parameters.
    configPk = configKp.publicKey;
    // curveFor already fits every curve to the program's own supply check (dbc-supply.mjs), so the simulation is expected to pass first
    // time; the $1 cap nudges stay as a last resort for anything the model does not know about. Only a simulated-clean config is ever sent.
    let ctx, bh, curveUsed = curve, configVia = 'config'; for (let attempt = 0; attempt < 8; attempt++) {
      const cfgParams = { payer: platform.publicKey, config: configKp.publicKey, feeClaimer: platform.publicKey, leftoverReceiver: platform.publicKey, quoteMint: quote, ...(badge ? { tokenBadge: badge } : {}), ...curveUsed };
      const built = await SDKX.buildConfigTx(dbcClient(), cfgParams, { hookProgram: ad.guard ? GUARD.programKey : null, transferFeeBps: ad.toll ? ad.toll.bps : 0, quoteNeedsV2 }); ctx = built.tx; configVia = built.via; // ui.168: a guard coin's config is a ConfigWithTransferHook (Token-2022 base, the hook program pinned in the config); ui.257: create_config2 for a toll or a fee quote (and for everything else once the program answers it)
      bh = await solanaConnection().getLatestBlockhash('confirmed'); ctx.recentBlockhash = bh.blockhash; ctx.feePayer = platform.publicKey; ctx.sign(platform, configKp);
      const sim = await solanaConnection().simulateTransaction(ctx).catch(() => ({ value: { err: 'sim-failed' } })); const err = sim?.value?.err; if (!err) { if (configVia === 'config2') SDKX.rememberConfig2(true); break; }
      if (configVia === 'config2' && SDKX.looksLikeUnknownInstruction(err)) { SDKX.rememberConfig2(false); if (ad.toll || quoteNeedsV2) throw new Error(`Meteora DBC 0.2.2 is not live on this cluster yet (the program does not know create_config2): ${ad.toll ? 'the Toll modules open' : `pairing with ${q.ticker} opens`} on 2026-10-16, 11:00 UTC+8`); continue; } /* the program is still 0.2.1: the next attempt builds the legacy create_config */
      const is6020 = JSON.stringify(err).includes('6020'); if (!is6020 || attempt === 7) { const code = programErrorCode(err); const named = await dbcErrorText(code); if (code === 6081) { markQuoteNeedsV2(quoteMint, named); throw new Error(`${q.ticker} charges a transfer fee (${named}). A curve on it needs Meteora DBC 0.2.2 (create_config2, live 2026-10-16 11:00 UTC+8) with SDK 2.0 and a Meteora token badge; pick another pair until then.`); } if (code === 6080) { retireQuote(quoteMint, named); throw new Error(`${q.ticker} cannot be a pair right now: Meteora's program refused a curve on it (${named}). It is a Token-2022 token Meteora has not whitelisted (no token badge). It has been taken out of the pair list; pick another pair.`); } if (code === 6008) throw new Error(`${q.ticker} cannot be a pair right now: ${named}. ${quoteNeedsV2 ? 'It charges a transfer fee and needs a Meteora token badge (theirs to create).' : 'Meteora\'s program does not accept this mint as a quote.'}`); throw new Error(`config rejected by the program: ${named}${is6020 ? ` (supply rounding: the curve was fitted to the program's supply check before sending and 8 caps were tried; ${q.ticker} ${dec} decimals at $${usd}, threshold ${curveUsed.migrationQuoteThreshold?.toString?.()}. Run config:probe -- --quote ${quoteMint})` : ''}`); }
      curveUsed = curveFor(dec, usd, Number(feeBps), grad + (attempt + 1) * 1, ad);
    }
    await sendRaw(ctx.serialize(), { lastValidBlockHeight: bh.lastValidBlockHeight });
    rememberConfig({ key: configKey, config: configPk.toBase58(), quoteMint, quoteTicker: q.ticker, feeBps: Number(feeBps), gradQuote: gradQuoteBucket, dammFeeBps: migratedFeeBpsFor(feeBps), addons: ad, locked: { ...SOLANA_ECON.lockedLiquidity }, migrationFeePct: MIGRATION_FEE_PCT, confirmed: true, ...(lockDays > 0 ? { lockDays } : {}) /* ⚙️ ui.327 */, ...(configKeyedByModule(quoteMint) ? { mode: modeCfg.mode } : {}) /* ui.283 */, ...(ad.guard ? { transferHook: GUARD.program } : {}), via: configVia, ...(ad.toll ? { toll: ad.toll.bps } : {}) });
    tx = await buildPoolTx();
  }
  // Common signer: the platform wallet co-signs every launch through a signed memo, so terminals can attribute Ember launches by
  // one fixed address (in addition to the fee claimer on every config). The creator stays the payer and pool creator.
  const signer = launchSignerKeypair();
  let friendsFee = 0; if (modeCfg.mode === 'friends') { /* 👾 ui.314: the creator pays the mint rent of the collection to the platform wallet, which mints; the amount is printed in the studio before the signature */
    const FR = await import('./friends.mjs'); const d = FR.loadDesign(modeCfg.friendsDesign); friendsFee = FR.mintFeeLamports({ supply: modeCfg.friendsSupply, atlasBytes: d?.atlasBytes || 0 });
    const FC = await import('./friends-core.mjs'); if (friendsFee > 0) tx.add(FC.mintFeeInstruction({ creator, platform: platformPubkey(), lamports: friendsFee })); }
  tx.add(new TransactionInstruction({ programId: MEMO_PROGRAM_ID, keys: [{ pubkey: signer.publicKey, isSigner: true, isWritable: false }], data: Buffer.from(`ember-launchpad:${symbol}`) }));
  const { blockhash, lastValidBlockHeight } = await solanaConnection().getLatestBlockhash('confirmed');
  tx.recentBlockhash = blockhash; tx.feePayer = creator; tx.partialSign(baseMintKp, signer); // the config already exists on-chain either way
  let serialized = legacyBytes(tx), versioned = false;
  if (!serialized) { // ui.168: a guard launch with a Founder's Buy carries ~30 accounts; as a v0 transaction over the router lookup tables it fits
    const v0 = await compileLaunchV0(tx, [baseMintKp, signer]); if (!v0) throw new Error(onDlmm ? `launch transaction too large (${legacySize(tx)} bytes of 1232): the metadata address is ${Buffer.byteLength(String(uri || ''), 'utf8')} bytes long and is written into the coin. Use a shorter one (ipfs://<cid> is the shortest), or set SOLANA_ROUTER_ALT (npm run solana:alt) so the launch can use a lookup table` /* 🟣 a toll coin with a reserved supply and an address near the 200-byte limit */ : `launch transaction too large (${legacySize(tx)} bytes). Set SOLANA_ROUTER_ALT (npm run solana:alt) so launches can use a lookup table, or launch without the Founder's Buy`);
    serialized = v0; versioned = true; }
  const pool = deriveDbcPoolAddress(quote, baseMintKp.publicKey, configPk);
  const launchId = bs58.encode(baseMintKp.publicKey.toBytes()).slice(0, 16) + Date.now().toString(36);
  const clean = v => String(v || '').trim().slice(0, 300); if (custodialFor && !/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(String(custodialFor))) throw new Error('custodialFor must be a Solana address'); let polyDraft = null; if (polyTicket) { try { const PB = await import('./poly-brain.mjs'); if (PB.verifyDraftTicket(polyTicket)) polyDraft = { at: PB.draftAtOf(polyTicket) }; } catch {} } /* 🔵 ui.330: a forged or stale ticket simply earns no mark */
  const meta = { engine: 'dbc', ...(side ? { side: String(side).slice(0, 32) } : {}) /* 🏰 the record that carries a side's name is that side's coin */, ...(custodialFor ? { custodial: { via: ['paybox', 'seeker'].includes(String(custodialVia)) ? String(custodialVia) : 'paybox', signer: String(creatorWallet) } } : {}), ...(polyDraft ? { via: 'poly', polyDraftAt: polyDraft.at } : {}), ...(ad.finisherPct ? { finisherPct: ad.finisherPct } : {}), ...(ad.gift ? { giftPct: ad.gift.pct, giftWallet: ad.gift.wallet } : {}), ...(founder ? { founderBuy: { amountIn: founder.amountIn.toString(), expectedOut: founder.expectedOut.toString(), feeBps: founder.feeBps, shieldBps: founder.shieldBps } } : {}), ...(ad.guard ? { guard: { maxBps: ad.guard.maxBps, program: GUARD.program } } : {}), ...(lockDays > 0 ? { lpLock: { days: lockDays } } : {}) /* ⚙️ ui.327: releasesAt is stamped at graduation (damm.mjs) and read as graduatedAt + days meanwhile */, ...(ad.toll ? { toll: { bps: ad.toll.bps, route: modeCfg.mode === 'friends' ? modeCfg.friendsToll : TOLL_ROUTE_OF[modeCfg.mode] || 'burn', via: 'config2' } } : {}) /* ui.257 */, ...(modeCfg.mode === 'friends' ? { friendsDesign: modeCfg.friendsDesign, friendsSupply: modeCfg.friendsSupply, friendsToll: modeCfg.friendsToll, friendsUnit: modeCfg.friendsUnit, friendsSize: modeCfg.friendsSize, friendsTraits: modeCfg.friendsTraits, friendsAtlasHash: modeCfg.friendsAtlasHash, friendsFeeLamports: friendsFee } : {}) /* 👾 ui.314 */, creatorWallet: custodialFor || creatorWallet, name, symbol, uri, image: clean(image), description: String(description || '').slice(0, 1000), links: { website: clean(links?.website), x: clean(links?.x), telegram: clean(links?.telegram), discord: clean(links?.discord) }, quoteMint, quoteTicker: q.ticker, quoteDecimals: dec, feeBps: Number(feeBps), graduateUsd: grad, mode: modeCfg.mode, splits: modeCfg.splits, holdersBps: modeCfg.holdersBps, payInQuote: modeCfg.payInQuote, dammFeeBps: migratedFeeBpsFor(feeBps), dipPct: modeCfg.dipPct, ...(modeCfg.vaultCaps ? { vaultCaps: modeCfg.vaultCaps, vaultDays: modeCfg.vaultDays } : {}), ...(modeCfg.sisterMint ? { sisterMint: modeCfg.sisterMint, sisterSymbol: modeCfg.sisterSymbol } : {}), ...(modeCfg.basketAssets ? { basketAssets: modeCfg.basketAssets } : {}), ...(modeCfg.window ? { window: modeCfg.window } : {}) /* 🪟 */, ...(modeCfg.mode === 'reserve' ? { reserveAssets: modeCfg.reserveAssets } : {}) /* 🅧 ui.329 */, ...(modeCfg.gachaPack ? { gachaPack: modeCfg.gachaPack, gachaTurbo: Boolean(modeCfg.gachaTurbo), ...(modeCfg.gachaShareBps ? { gachaShareBps: modeCfg.gachaShareBps } : {}), ...(modeCfg.gachaWhaleUsd ? { gachaWhaleUsd: modeCfg.gachaWhaleUsd } : {}) } : {}), ...(modeCfg.predictCategory ? { predictCategory: modeCfg.predictCategory } : {}), ...(modeCfg.mode === 'lotto' ? { ...(modeCfg.jackpotBps ? { jackpotBps: modeCfg.jackpotBps } : {}), ...(modeCfg.jackpotHour !== undefined ? { jackpotHour: modeCfg.jackpotHour } : {}), ...(modeCfg.jackpotRoll ? { jackpotRoll: modeCfg.jackpotRoll } : {}), ...(modeCfg.lottoTickets && modeCfg.lottoTickets !== 'sqrt' ? { lottoTickets: modeCfg.lottoTickets } : {}) } : {}), ...(modeCfg.mode === 'predict' ? { ...(modeCfg.predictStake && modeCfg.predictStake !== 'standard' ? { predictStake: modeCfg.predictStake } : {}), ...(modeCfg.predictOracle && modeCfg.predictOracle !== 'balance' ? { predictOracle: modeCfg.predictOracle } : {}), ...(modeCfg.predictStreak ? { predictStreak: true } : {}) } : {}), ...(modeCfg.veilNoteUsd ? { veilNoteUsd: modeCfg.veilNoteUsd } : {}), ...(modeCfg.mode === 'paper' ? { paperMarket: modeCfg.paperMarket, paperStance: modeCfg.paperStance, paperLev: modeCfg.paperLev, paperDeploy: modeCfg.paperDeploy, paperDividends: modeCfg.paperDividends, paperWins: modeCfg.paperWins, paperTakeProfit: modeCfg.paperTakeProfit } : {}) /* 🏭 ui.259 */, ...(modeCfg.mode === 'yolo' ? { yoloMarket: modeCfg.yoloMarket, yoloStance: modeCfg.yoloStance, yoloLev: modeCfg.yoloLev, yoloDeploy: modeCfg.yoloDeploy, yoloWins: modeCfg.yoloWins, yoloTakeProfit: modeCfg.yoloTakeProfit, yoloStop: modeCfg.yoloStop } : {}) /* 🎰 ui.271 */, ...(modeCfg.earningsSpeakersBps !== undefined ? { earningsSpeakersBps: modeCfg.earningsSpeakersBps } : {}), ...(modeCfg.roadshowBy !== undefined ? { roadshowBy: modeCfg.roadshowBy } : {}), ...(modeCfg.targetTop !== undefined ? { targetTop: modeCfg.targetTop } : {}), ...(modeCfg.billboardAdBps !== undefined ? { billboardAdBps: modeCfg.billboardAdBps } : {}) /* 🏛 ui.270 */, ...(modeCfg.mosaicSplit !== undefined ? { mosaicSplit: modeCfg.mosaicSplit } : {}), ...(modeCfg.relayMin !== undefined ? { relayMin: modeCfg.relayMin } : {}), ...(modeCfg.pulseCap !== undefined ? { pulseCap: modeCfg.pulseCap } : {}) /* 🧩 ui.279 */, ...(modeCfg.sealDays ? { sealDays: modeCfg.sealDays } : {}) /* 🧧🌑 Red Packet / Blackout: how long a round stays sealed */, ...(quoteMint === EMBER_MINT ? { emberBurn: true } : {}), ...(modeCfg.mode === 'xmoney' ? { xHandle: modeCfg.xHandle, ...(Array.isArray(modeCfg.xHandles) && modeCfg.xHandles.length > 1 ? { xHandles: modeCfg.xHandles } : {}), ...(modeCfg.xSpeed && modeCfg.xSpeed !== 'standard' ? { xSpeed: modeCfg.xSpeed } : {}), ...(modeCfg.xCharity ? { xCharity: true } : {}) } : {}), ...(fomo || {}), ...(modeCfg.perp ? { perpMarket: modeCfg.perp.perpMarket, perpSide: modeCfg.perp.perpSide, perpLev: modeCfg.perp.perpLev, convictionBps: modeCfg.perp.convictionBps, ...(modeCfg.perp.perpHarvest && modeCfg.perp.perpHarvest !== 'standard' ? { perpHarvest: modeCfg.perp.perpHarvest } : {}), ...(modeCfg.perp.perpProfit && modeCfg.perp.perpProfit !== 'standard' ? { perpProfit: modeCfg.perp.perpProfit } : {}) } : {}), payMint: mode === 'holders' && payMint && payMint !== quoteMint && loadQuoteRegistry().quotes.some(q => q.mint === payMint) ? String(payMint) : null, shield: ad.shield, block0: { on: Boolean(ad.block0), ...(ad.block0 ? { feeBps: BLOCK0_FEE_BPS } : {}) } /* 0️⃣ the fee, when the coin carries it; the creation block's record is added to this once it is read (refreshBlock0) */, volatilityFee: ad.volatilityFee, airdropPct: ad.airdropPct, curveShape: ad.curveShape, ...(ad.gravity ? { gravity: ad.gravity } : {}), ...(ad.compoundingBps ? { compoundingBps: ad.compoundingBps } : {}), pool: pool.toBase58(), mint: baseMintKp.publicKey.toBase58(), config: configPk.toBase58(), quoteUsd: usd, openQuote: SOLANA_ECON.openUsd / usd, graduateQuote: grad / usd };
  meta.config = configPk.toBase58(); meta.pool = deriveDbcPoolAddress(quote, baseMintKp.publicKey, configPk).toBase58();
  if (onDlmm) Object.assign(meta, dl.meta); /* 🟣 engine 'dlmm', the launch pool's address, no config, and the plan of the launch (meta.dlmm) */
  pending.set(launchId, { configKp, baseMintKp, expiresAt: Date.now() + 900_000, lastValidBlockHeight, meta });
  for (const [k, v] of pending) if (v.expiresAt < Date.now()) pending.delete(k); persistPending();
  return { launchId, engine: 'dbc', transaction: Buffer.from(serialized).toString('base64'), versioned, mint: meta.mint, pool: meta.pool, config: meta.config, quoteUsd: usd, ...(friendsFee ? { friendsFeeLamports: friendsFee } : {}), openQuote: meta.openQuote, graduateQuote: meta.graduateQuote, graduateUsd: grad, feeBps: Number(feeBps), mode: modeCfg.mode, expiresAt: Math.floor((Date.now() + 600_000) / 1000), founderBuy: meta.founderBuy || null, finisherPct: ad.finisherPct || 0, guard: meta.guard || null, gift: ad.gift ? { pct: ad.gift.pct, wallet: ad.gift.wallet } : null, block0: ad.block0 ? { feeBps: BLOCK0_FEE_BPS } : null /* 0️⃣ */, ...(onDlmm ? dl.answer : {}) /* 🟣 engine, pool, the launch cost and the opening */ };
}
const DBC_PROGRAM_ID = 'dbcij3LWUppWqq96dh6gJWwBifmcGfLSB5D4DuSMaqN';
/** ui.168: the launch transaction's instruction set, from the SDK: pool init (SPL or Token-2022 + transfer hook), then for a guard coin the
 *  instruction that arms the guard (right after the mint exists, before anything moves it), then the Founder's Buy (the SDK appends the
 *  ATA / wrap / swap / unwrap instructions). The memo and the signatures are added by prepareLaunch. Takes the client so the tests can run it on a fake chain. */
export async function buildLaunchTx({ client, creator, configPk, baseMint, name, symbol, uri, badge, addons, founder }) {
  const ad = addons; const hookProgram = ad.guard ? GUARD.programKey : null; const poolParam = { payer: creator, poolCreator: creator, config: configPk, baseMint, name, symbol, uri, ...(badge ? { tokenBadge: badge } : {}), ...(hookProgram ? { transferHookProgram: hookProgram } : {}) };
  const hook = ad.guard ? transferHookAccountsFor(baseMint) : null; /* ui.168: the guard's remaining accounts, resolved from the mint */
  const firstBuyParam = founder ? { buyer: creator, buyAmount: new BN(founder.amountIn.toString()), minimumAmountOut: new BN(founder.minOut.toString()), referralTokenAccount: null /* the program refuses a referral on the min-fee first swap */, ...(hook ? { transferHookAccountsInfo: hook.info, transferHookAccounts: hook.accounts } : {}) } : null;
  const cr = client.creator;
  const t = founder ? (hookProgram ? await cr.createPoolWithFirstBuyWithTransferHook({ createPoolParam: poolParam, firstBuyParam }) : await cr.createPoolWithFirstBuy({ createPoolParam: poolParam, firstBuyParam })) : (hookProgram ? await cr.createPoolWithTransferHook(poolParam) : await cr.createPool(poolParam));
  if (hookProgram) { const at = t.instructions.findIndex(ix => ix.programId.toBase58() === DBC_PROGRAM_ID); if (at < 0) throw new Error('pool initialization instruction not found'); t.instructions.splice(at + 1, 0, initGuardInstruction({ payer: creator, mint: baseMint, maxBps: ad.guard.maxBps })); }
  return t;
}
/** The wire size of a legacy transaction (web3.js refuses to serialize one over 1,232 bytes, so measure first). Pure. */
export function legacySize(tx) { const msg = tx.serializeMessage(); const sigs = tx.signatures?.length || msg[0] || 1; return 1 + 64 * sigs + msg.length; }
/** The serialized legacy transaction when it fits the 1,232-byte packet, else null. Pure. */
export function legacyBytes(tx) { if (legacySize(tx) > 1232) return null; return tx.serialize({ requireAllSignatures: false, verifySignatures: false }); }
/** A legacy transaction recompiled as v0 over lookup tables and signed by the partial signers; null when it still does not fit. Pure. */
export function compileV0(tx, signers, tables) {
  const msg = new TransactionMessage({ payerKey: tx.feePayer, recentBlockhash: tx.recentBlockhash, instructions: tx.instructions }).compileToV0Message(tables);
  const v0 = new VersionedTransaction(msg); if (signers.length) v0.sign(signers); const bytes = v0.serialize(); return bytes.length <= 1232 ? bytes : null;
}
/** Walk `netRaw` of the pair token (fee already off) into a fresh curve from its start, exactly as the program does: { baseOut, nextSqrtPrice, amountLeft } as BigInt. */
export function walkCurve(params, netRaw) { const stop = getMigrationThresholdPrice(params.migrationQuoteThreshold, params.sqrtStartPrice, params.curve); /* the price the curve completes at (the program's migration_sqrt_price), not the curve's last point */ const r = SDKX.quoteToBaseFromAmountIn({ curve: params.curve }, params.sqrtStartPrice, new BN(netRaw.toString()), stop); return { baseOut: BigInt(r.outputAmount.toString()), nextSqrtPrice: BigInt(r.nextSqrtPrice.toString()), amountLeft: BigInt((r.amountLeft ?? 0).toString()) }; }
let guardChecked = 0;
/** The guard program must exist and be executable on this cluster (checked once an hour; a typo in SOLANA_CURVE_GUARD_PROGRAM must not create configs that no pool can ever use). */
async function assertGuardProgram() { if (Date.now() - guardChecked < 3_600_000) return; const ok = await SDKX.transferHookProgramExecutable(solanaConnection(), GUARD.programKey).catch(() => false); /* ui.257: the helper left the SDK root in 2.0 */ if (!ok) throw new Error(`Curve Guard: ${GUARD.program} is not an executable program on this RPC's cluster`); guardChecked = Date.now(); }
/** A legacy launch transaction recompiled as v0 over the router lookup tables (SOLANA_ROUTER_ALT), signed by the mint and the launch signer; null when no table is configured. */
async function compileLaunchV0(tx, signers) {
  const alts = String(process.env.SOLANA_ROUTER_ALT || '').split(',').map(x => x.trim()).filter(Boolean); if (!alts.length) return null;
  const { loadAlts } = await import('./router.mjs'); const tables = await loadAlts(alts); if (!tables.length) return null;
  return compileV0(tx, signers, tables);
}
export async function submitLaunch({ launchId, signedTransaction }) {
  loadPending(); const p = pending.get(launchId); if (!p) throw new Error('launch expired or unknown, prepare again');
  const bytes = Buffer.from(signedTransaction, 'base64'); let tx; try { tx = VersionedTransaction.deserialize(bytes); } catch { tx = Transaction.from(bytes); } // ui.168: a launch may be v0 (lookup tables) when it carries a Founder's Buy and the guard
  const sigBytes = tx instanceof VersionedTransaction ? tx.signatures?.[0] : tx.signature; const expectedSig = sigBytes && sigBytes.some(b => b !== 0) ? bs58.encode(sigBytes) : '';
  let sig;
  try { sig = await sendRaw(tx.serialize(), { lastValidBlockHeight: p.lastValidBlockHeight }); }
  catch (e) {
    // the send call failing does not mean the transaction failed: check the chain before giving up (deploy races, RPC hiccups)
    let landed = false; if (expectedSig) { for (let i = 0; i < 6 && !landed; i++) { await new Promise(r => setTimeout(r, 2500)); try { const st = await solanaConnection().getSignatureStatuses([expectedSig], { searchTransactionHistory: true }); const v = st.value?.[0]; landed = Boolean(v && !v.err && (v.confirmationStatus === 'confirmed' || v.confirmationStatus === 'finalized')); } catch {} } }
    if (!landed) throw e; sig = expectedSig;
  }
  pending.delete(launchId); persistPending(); recordLaunch({ ...p.meta, signature: sig, createdAt: Math.floor(Date.now() / 1000) }); marketsCache.at = 0; confirmConfig(p.meta.config); watchBlock0(p.meta.pool); /* 0️⃣ the creation block is read a few seconds from now, and again until it is final */
  if (p.meta.mode === 'friends') { try { const FR = await import('./friends.mjs'); FR.bindDesign({ designId: p.meta.friendsDesign, mint: p.meta.mint, pool: p.meta.pool, symbol: p.meta.symbol, supply: p.meta.friendsSupply }); } catch (e) { console.error(`[friends] bind design for ${p.meta.symbol}: ${String(e?.message || e)}`); } } /* 👾 ui.314: the gallery is known from here on; the keeper builds from the next visit */
  if (p.meta.engine === 'dlmm') return { signature: sig, mint: p.meta.mint, pool: p.meta.pool, engine: 'dlmm', ...(await openDlmmLaunch(p.meta.pool)) }; /* 🟣 pool, liquidity, lock: done by the platform key now; the answer says when trading opens */
  return { signature: sig, mint: p.meta.mint, pool: p.meta.pool, engine: 'dbc' };
}
const b58 = v => (v && v.toBase58 ? v.toBase58() : String(v || ''));
/** The partner's migration fee of one pool, exactly as the program computes it (config.rs get_migration_quote_amount): the quote that
 *  migrates is ceil(threshold × (100 − pct) / 100), the fee is the rest. Pure, BigInt in, BigInt out. */
export function migrationFeeRaw(thresholdRaw, pct) {
  const t = BigInt(thresholdRaw || 0); const p = BigInt(Math.max(0, Math.min(100, Math.round(Number(pct) || 0)))); if (t <= 0n || p <= 0n) return 0n;
  const quote = (t * (100n - p) + 99n) / 100n; return t - quote;
}
const PARTNER_MIGRATION_FEE_MASK = 0b100; /* virtual_pool.rs: bit 2 partner, bit 1 creator */
/** What the chain says about one pool's migration fee: the percentage baked into its config, the amount, whether the curve is complete
 *  (the program lets the partner withdraw from that moment, migrated or not) and whether the partner already withdrew it. */
export async function migrationFeeOf(l) {
  const st = await poolState(l.pool, l.config); const cfg = st.raw.cfg?.poolConfig || st.raw.cfg; const inner = st.raw.st.poolState;
  const pct = Number(cfg.migrationFeePercentage ?? cfg.migrationFee?.feePercentage ?? 0); const thresholdRaw = BigInt(String(cfg.migrationQuoteThreshold ?? '0'));
  const feeRaw = migrationFeeRaw(thresholdRaw, pct); const status = Number(inner.migrationFeeWithdrawStatus ?? 0);
  const curveComplete = st.isMigrated || Number(inner.migrationProgress ?? 0) > 0 || BigInt(st.quoteReserve || '0') >= thresholdRaw;
  return { pct, thresholdRaw, feeRaw, partnerWithdrawn: (status & PARTNER_MIGRATION_FEE_MASK) !== 0, curveComplete, isMigrated: st.isMigrated, feeClaimer: b58(cfg.feeClaimer) };
}
/** Migration fee → the platform, then the vault. The partner (the platform wallet, fee claimer of every Ember config) withdraws the migration
 *  fee in the pair token once the curve is complete and forwards it to SOLANA_MIGRATION_FEE_VAULT (kept in the platform wallet when the
 *  vault is the platform wallet or unset). Driven by the chain, not by a flag: every graduated coin the row has not stamped as
 *  `migrationFeeForwarded` / `migrationFeeDone` is read, whoever cranked the migration (until ui.121 the keeper only looked at coins it had
 *  migrated itself, and read the amount from a field the pool state does not have, so the fee was never withdrawn from any pool).
 *  Idempotent: `migrationFeeDone` is stamped when there is nothing to withdraw (0% config, already withdrawn), `migrationFeeForwarded` when it moved. */
export async function forwardMigrationFee(l, { log = () => {}, dry = false } = {}) {
  assertLegacyMoneyPath('legacy migration-fee forwarding');
  if (l?.engine === 'dlmm') return { skipped: 'a DLMM Pro coin pays its migration fee inside its graduation transaction (solana/dlmm-engine.mjs)' };
  const platform = platformKeypair(); const poolPk = new PublicKey(l.pool); const all = listLaunches(); const row = all.find(x => x.pool === l.pool);
  const stamp = patch => { if (row) { Object.assign(row, patch); saveLaunches(all); } };
  const f = await migrationFeeOf(l); const dec = l.quoteDecimals || 9; const ui = Number(f.feeRaw) / 10 ** dec;
  if (f.pct <= 0 || f.feeRaw <= 0n) { stamp({ migrationFeePending: false, migrationFeeDone: 'no fee on this config' }); return { skipped: 'no migration fee on this pool (0% config)' }; }
  if (f.feeClaimer && f.feeClaimer !== platform.publicKey.toBase58()) { stamp({ migrationFeePending: false, migrationFeeDone: `fee claimer ${f.feeClaimer.slice(0, 6)}…` }); return { skipped: `the fee claimer is ${f.feeClaimer}, not the platform` }; }
  if (f.partnerWithdrawn) { stamp({ migrationFeePending: false, migrationFeeDone: 'withdrawn' }); return { skipped: 'already withdrawn', amount: ui }; }
  if (!f.curveComplete) return { skipped: 'curve not complete yet', amount: ui };
  if (dry) return { dry: true, amount: ui, ticker: l.quoteTicker };
  const { send } = await import('./modes.mjs'); const T = await import('@solana/spl-token'); const mintPk = new PublicKey(l.quoteMint);
  const info = await solanaConnection().getAccountInfo(mintPk); const program = info?.owner?.equals(T.TOKEN_2022_PROGRAM_ID) ? T.TOKEN_2022_PROGRAM_ID : T.TOKEN_PROGRAM_ID;
  const from = T.getAssociatedTokenAddressSync(mintPk, platform.publicKey, false, program);
  const before = await T.getAccount(solanaConnection(), from, 'confirmed', program).then(a => a.amount).catch(() => 0n);
  const tx1 = await dbcClient().partner.partnerWithdrawMigrationFee({ pool: poolPk, sender: platform.publicKey }); const sig1 = await send(tx1, [platform]);
  const after = await T.getAccount(solanaConnection(), from, 'confirmed', program).then(a => a.amount).catch(() => 0n); const got = after > before ? after - before : f.feeRaw; const gotUi = Number(got) / 10 ** dec;
  const vault = String(MIGRATION_FEE_VAULT || '').trim(); const toVault = vault && vault !== platform.publicKey.toBase58(); let sig2 = '';
  if (toVault) { const to = T.getAssociatedTokenAddressSync(mintPk, new PublicKey(vault), true, program); const tx2 = new Transaction().add(T.createAssociatedTokenAccountIdempotentInstruction(platform.publicKey, to, new PublicKey(vault), mintPk, program), T.createTransferCheckedInstruction(from, mintPk, to, platform.publicKey, got, dec, [], program)); sig2 = await send(tx2, [platform]); }
  stamp({ migrationFeePending: false, migrationFeeDone: 'withdrawn', migrationFeeForwarded: { amount: gotUi, ticker: l.quoteTicker, vault: toVault ? vault : platform.publicKey.toBase58(), sig: sig2 || sig1, withdrawSig: sig1, at: Math.floor(Date.now() / 1000) } });
  try { const { recordPayout } = await import('./ledger.mjs'); const usd = await jupiterUsdPrice(l.quoteMint).catch(() => 0); recordPayout({ kind: 'note', mode: l.mode, pool: l.pool, symbol: l.symbol, quoteMint: l.quoteMint, quoteTicker: l.quoteTicker, quoteUsd: usd, amount: 0, claimed: 0, at: Math.floor(Date.now() / 1000), signature: sig2 || sig1, note: `migration fee ${gotUi} ${l.quoteTicker}${usd ? ` ($${(gotUi * usd).toFixed(2)})` : ''} ${toVault ? `→ vault ${vault.slice(0, 6)}…` : 'kept in the platform wallet'}` }); } catch {}
  log(`  ${l.symbol}: migration fee ${gotUi} ${l.quoteTicker} ${toVault ? `→ vault · withdraw ${sig1} · forward ${sig2}` : `→ platform wallet · ${sig1}`}`); return { amount: gotUi, sig1, sig2 };
}
/** The graduated coins whose migration fee has not been dealt with, for the keeper (a few per tick) and the script (all). */
export function migrationFeeCandidates(list = listLaunches()) { return list.filter(l => !l.hidden && !l.stopped && !l.migrationFeeForwarded && !l.migrationFeeDone && (l.migrationFeePending || l.dammPool || l.graduatedAt || l.graduated)); }
/** ui.144: a launch-shaped row for a coin that is not on the launch file, read from the chain by base mint or DBC pool address (not saved:
 *  adoptLaunch does that). Enough for migrationFeeOf / forwardMigrationFee: pool, config, mint, quote mint + decimals + ticker, symbol. */
export async function launchRowFromChain(mintOrPool) {
  const pk = new PublicKey(mintOrPool); let acc = await dbcClient().state.getPoolByBaseMint(pk).catch(() => null); let pool, st;
  if (acc) { pool = acc.publicKey.toBase58(); st = acc.account; } else { st = await dbcClient().state.getPool(pk).catch(() => null); if (!st) throw new Error('no Dynamic Bonding Curve pool found for this mint or pool address'); pool = pk.toBase58(); }
  const config = b58(st.config); const cfgS = await dbcClient().state.getPoolConfig(new PublicKey(config)); const cfg = cfgS?.poolConfig || cfgS; const quoteMint = b58(cfg.quoteMint);
  const q = loadQuoteRegistry().quotes.find(x => x.mint === quoteMint); const dec = q?.decimals ?? Number((await getMint(solanaConnection(), new PublicKey(quoteMint)).catch(() => ({ decimals: 9 }))).decimals);
  const mint = b58(st.baseMint); const jt = await jupiterToken(mint).catch(() => null);
  return { engine: 'dbc', offFile: true, pool, config, mint, quoteMint, quoteTicker: q?.ticker || jt?.symbol || quoteMint.slice(0, 4), quoteDecimals: dec, symbol: jt?.symbol || mint.slice(0, 6), name: jt?.name || mint.slice(0, 6), creatorWallet: b58(st.creator), feeBps: Math.round(Number(cfg.poolFees?.baseFee?.cliffFeeNumerator?.toString?.() || 0) / 1e9 * 10_000) || 200 };
}
/** Adopt a pool that exists on-chain but is missing from the launch file (a submit that errored after the transaction landed). */
export async function adoptLaunch({ mint, mode = 'keep', holdersBps = 10_000, name, symbol, image, description, links, payInQuote = true }) {
  if (listLaunches().some(l => l.mint === mint)) throw new Error('already on Ember');
  const acc = await dbcClient().state.getPoolByBaseMint(new PublicKey(mint)); if (!acc) throw new Error('no Dynamic Bonding Curve pool found for this mint');
  const pool = acc.publicKey.toBase58(); const st = acc.account; const config = b58(st.config); const cfgS = await dbcClient().state.getPoolConfig(new PublicKey(config)); const cfg = cfgS?.poolConfig || cfgS;
  const quoteMint = b58(cfg.quoteMint); const q = loadQuoteRegistry().quotes.find(x => x.mint === quoteMint); if (!q) throw new Error(`quote ${quoteMint} is not in the registry`);
  const sched = readSchedule(cfg.poolFees?.baseFee); const feeBps = sched.endBps || sched.startBps || 200; /* 0️⃣ the tax is where a fee schedule ENDS: a Block 0 coin starts at 90% for one block and a Shield coin at its peak, and neither is the coin's tax */ const onSlots = Number(cfg.activationType) === 0; const b0Kind = block0ConfigKind(cfg); const quoteUsd = await jupiterUsdPrice(quoteMint).catch(() => 0); const migrationQuote = Number(cfg.migrationQuoteThreshold?.toString?.() || 0) / 10 ** (q.decimals || 9);
  const jt = await jupiterToken(mint).catch(() => null); const creatorWallet = b58(st.creator);
  const row = { engine: 'dbc', creatorWallet, name: name || jt?.name || symbol || mint.slice(0, 6), symbol: symbol || jt?.symbol || mint.slice(0, 4).toUpperCase(), uri: '', image: image || jt?.icon || '', description: String(description || ''), links: { website: '', x: '', telegram: '', discord: '', ...(links || {}) }, quoteMint, quoteTicker: q.ticker, quoteDecimals: q.decimals || 9, feeBps, graduateUsd: Math.round(migrationQuote * quoteUsd) || 35_000, mode, splits: [], holdersBps, payInQuote, dammFeeBps: Number(cfg.migratedPoolFeeBps || cfg.migratedPoolFee?.poolFeeBps || SOLANA_ECON.dammFeeBps) || SOLANA_ECON.dammFeeBps, mint, pool, config, signature: '', adopted: true, ...(b0Kind ? { block0: { on: true, feeBps: BLOCK0_FEE_BPS } } : {}) /* 0️⃣ read from the config itself */, ...(b0Kind === 'shield' ? { shield: { peakBps: sched.startBps, minutes: Math.max(1, Math.round(sched.periods * sched.every / 60)) } } : {}) /* 0️⃣ a Block 0 coin on a Shield's schedule: the record says so, and its activation point is then a time, never read as a slot */, createdAt: (onSlots ? 0 : Number(st.activationPoint?.toString?.() || 0)) || Math.floor(Date.now() / 1000) /* on the slot clock the activation point is a slot number, not a time */ };
  recordLaunch(row); marketsCache.at = 0; return row;
}
const launchesFile = () => path.resolve(process.env.SOLANA_LAUNCHES_FILE || '.data/solana-launches.json');
// The launches list lives in memory (this process is the only writer) and is written through atomically. A torn read can
// therefore never turn into an empty list - which previously could make the keeper skip a tick, or worse, let a new launch
// overwrite the file with a single row.
let launchesMem = null;
let launchesMtime = 0; const launchesStat = () => { try { return fs.statSync(launchesFile()).mtimeMs; } catch { return 0; } };
/** Launch records. In-memory, but re-merged with the file whenever it changed under us (another process, an overlapping
 *  deploy, a script) - by pool, union of both - so a coin registered by one writer can never be dropped by another. */
/* ui.309: a rail whose coins run the Solana modules may register its rows here, so every module board, admin op and ops script that walks
   "the coins" sees them too. listLaunches() stays the Meteora rail's own list (its keeper, its claims, its stream). No rail registers today. */
const launchSources = [];
/** `{ name, list, save }`: list() returns the rail's rows (each with its `engine`), save() writes the rail's own file after an op edited a row in place. */
export function registerLaunchSource(src) { const s = typeof src === 'function' ? { list: src } : src; if (!s || typeof s.list !== 'function') return; if (!launchSources.some(x => x.list === s.list)) launchSources.push(s); }
export function listLaunchesAll() { let out = listLaunches(); for (const s of launchSources) { try { const more = s.list(); if (Array.isArray(more) && more.length) out = out.concat(more); } catch {} } return out; }
export const isOwnLaunch = l => !l?.engine || l.engine === 'dbc' || l.engine === 'dlmm'; /* 🟣 a coin launched on DLMM Pro (solana/dlmm-launch.mjs) lives in the same file as a curve coin */
/* ui.318: a coin launched on the house module (removed) is a Holder rewards coin from the moment its row is read: every board, the keeper and the pages see `holders` */
const legacyModeRow = l => (l?.mode === 'furnace' ? { ...l, mode: 'holders', holdersBps: 10_000, payInQuote: true } : l);
export function listLaunches() {
  const m = launchesStat();
  if (!launchesMem) { launchesMem = readJsonSafe(launchesFile(), []).filter(isOwnLaunch).map(legacyModeRow); launchesMtime = m; console.log(`[launches] ${launchesMem.length} on file`); }
  else if (m && m !== launchesMtime) { // the file changed under us: disk rows win (fresh fields - mode, payMint, creator…), memory-only rows are kept
    const disk = readJsonSafe(launchesFile(), []).filter(isOwnLaunch).map(legacyModeRow); const onDisk = new Set(disk.map(l => l.pool)); const memOnly = launchesMem.filter(l => !onDisk.has(l.pool)); const changedRows = disk.filter(l => { const cur = launchesMem.find(x => x.pool === l.pool); return !cur || JSON.stringify(cur) !== JSON.stringify(l); }); const changed = changedRows.length;
    launchesMem = [...disk, ...memOnly].sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0)); launchesMtime = m; if (changed) { console.log(`[launches] reloaded ${changed} row(s) changed by another process`); try { const changedPools = new Set(changedRows.map(l => l.pool)); marketsCache.rows = (marketsCache.rows || []).filter(r => !changedPools.has(r.pool)); marketsCache.last?.forEach?.((v, k) => { if (changedPools.has(k)) marketsCache.last.delete(k); }); marketsCache.at = 0; } catch {} } }
  return launchesMem;
}
export function saveLaunches(list, { force = false } = {}) {
  /* ui.309: an op that walked listLaunchesAll() may hand back another rail's rows too; those were edited in place and are saved by their own store, never written into the Meteora file */
  if (list.some(l => !isOwnLaunch(l))) { for (const s of launchSources) { try { s.save?.(); } catch (e) { console.error(`[launches] ${s.name || 'source'} save failed: ${String(e?.message || e).slice(0, 120)}`); } } list = list.filter(isOwnLaunch); }
  const current = listLaunches(); if (!force && list.length < current.length) { console.error(`[launches] refused to save ${list.length} rows over ${current.length} (pass force to shrink)`); return false; }
  // union with whatever is on disk right now, so we never overwrite a row another writer added meanwhile
  if (!force) { const disk = readJsonSafe(launchesFile(), []).filter(isOwnLaunch); const have = new Set(list.map(l => l.pool)); const extra = disk.filter(l => !have.has(l.pool)); if (extra.length) list = [...list, ...extra].sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0)); }
  launchesMem = list; atomicWrite(launchesFile(), JSON.stringify(list, null, 2)); launchesMtime = launchesStat(); return true;
}
function recordLaunch(row) { const list = [row, ...listLaunches()]; saveLaunches(list); void primeMarketRow(row); emit({ kind: 'launch', pool: row.pool, mint: row.mint, symbol: row.symbol, ticker: row.quoteTicker, wallet: row.creatorWallet /* ✨ ui.323: the points ledger credits the creator on record */, extra: { handle: creatorXOf(row.creatorWallet)?.handle || '', mode: row.mode } }); }
// ---------------------------------------------------------------- trading
const sleep = ms => new Promise(r => setTimeout(r, ms));
/** Pool + config state. Retries briefly (fresh pools can be served half-indexed by a lagging RPC node); `knownConfig` lets a
 *  caller that created the pool bypass a missing `config` field. */
const poolStateCache = new Map(); const configCache = new Map(); const b58c = v => (v && v.toBase58 ? v.toBase58() : String(v || ''));
export async function poolState(poolStr, knownConfig, { maxAgeMs = 0 } = {}) {
  const hit = poolStateCache.get(poolStr); if (maxAgeMs && hit && Date.now() - hit.at < maxAgeMs) return hit.v;
  const v = await poolStateUncached(poolStr, knownConfig); poolStateCache.set(poolStr, { at: Date.now(), v }); return v;
}
async function poolStateUncached(poolStr, knownConfig) {
  { const dl = dlmmRowOf(poolStr); if (dl) return (await import('./dlmm-engine.mjs')).poolStateOf(dl); } /* 🟣 a DLMM Pro coin: the same shape, read from its launch pool */
  const c = dbcClient(); const pool = new PublicKey(poolStr); let st;
  // The SDK returns the account either bare or wrapped as { poolState }. Quote functions expect the wrapper.
  let inner;
  for (let i = 0; i < 6; i++) { st = await c.state.getPool(pool).catch(() => null); inner = st?.poolState || st; if (inner && inner.config) break; await sleep(1500); }
  if (!st || !inner) throw new Error('pool not found');
  const configKey = inner.config || (knownConfig ? new PublicKey(knownConfig) : null);
  if (!configKey) throw new Error(`pool state has no config field (keys: ${Object.keys(inner).join(',')})`);
  const cfgKey = b58c(configKey); let cfg = configCache.get(cfgKey); if (!cfg) { cfg = await c.state.getPoolConfig(configKey); configCache.set(cfgKey, cfg); }
  const wrapped = st.poolState ? st : { poolState: st };
  const b58 = v => (v && v.toBase58 ? v.toBase58() : String(v || ''));
  return { pool: poolStr, config: b58(configKey), baseMint: b58(inner.baseMint), quoteMint: b58(cfg.quoteMint), quoteReserve: String(inner.quoteReserve ?? '0'), baseReserve: String(inner.baseReserve ?? '0'), migrationThreshold: String(cfg.migrationQuoteThreshold ?? '0'), isMigrated: Number(inner.isMigrated || 0) !== 0, creator: b58(inner.creator), sqrtPrice: String(inner.sqrtPrice ?? ''), raw: { st: wrapped, cfg } };
}
/** Batch-load pool states for many pools (100 per RPC call via Anchor fetchMultiple) into the same cache `poolState()` reads.
 *  With a thousand-plus coins, one round-trip per pool per refresh/tick was the dominant cost. */
export async function prefetchPoolStates(launches, { maxAgeMs = 10_000 } = {}) {
  { const dl = launches.filter(l => l.engine === 'dlmm' && !(poolStateCache.get(l.pool) && Date.now() - poolStateCache.get(l.pool).at < maxAgeMs)); /* 🟣 DLMM Pro pools, 100 per round trip */
    if (dl.length) { try { const E = await import('./dlmm-engine.mjs'); for (const [pool, v] of await E.poolStatesOf(dl)) poolStateCache.set(pool, { at: Date.now(), v }); } catch {} } launches = launches.filter(l => l.engine !== 'dlmm'); if (!launches.length) return 0; }
  const c = dbcClient(); const prog = c.state?.program; if (!prog?.account?.virtualPool?.fetchMultiple) return 0;
  const todo = launches.filter(l => { const hit = poolStateCache.get(l.pool); return !(hit && Date.now() - hit.at < maxAgeMs); }); let n = 0;
  for (let i = 0; i < todo.length; i += 100) {
    const chunk = todo.slice(i, i + 100); let accounts; try { accounts = await prog.account.virtualPool.fetchMultiple(chunk.map(l => new PublicKey(l.pool))); } catch { continue; }
    for (let j = 0; j < chunk.length; j++) { const acc = accounts[j]; if (!acc) continue; const inner = acc.poolState || acc; if (!inner?.config) continue; const l = chunk[j]; // Anchor returns the VirtualPool wrapper { poolState } - unwrap it
      try { const configKey = inner.config || new PublicKey(l.config); const cfgKey = b58c(configKey); let cfg = configCache.get(cfgKey); if (!cfg) { cfg = await c.state.getPoolConfig(configKey); configCache.set(cfgKey, cfg); }
        const b58 = v => (v && v.toBase58 ? v.toBase58() : String(v || ''));
        const v = { pool: l.pool, config: b58(configKey), baseMint: b58(inner.baseMint), quoteMint: b58(cfg.quoteMint), quoteReserve: String(inner.quoteReserve ?? '0'), baseReserve: String(inner.baseReserve ?? '0'), migrationThreshold: String(cfg.migrationQuoteThreshold ?? '0'), isMigrated: Number(inner.isMigrated || 0) !== 0, creator: b58(inner.creator), sqrtPrice: String(inner.sqrtPrice ?? ''), raw: { st: { poolState: inner }, cfg } };
        poolStateCache.set(l.pool, { at: Date.now(), v }); n++; } catch {} }
  }
  return n;
}
/** ui.143 Cashback: a swap that carries no referrer carries the trader's OWN quote account as the referral account, so Meteora's program pays
 *  the trader 20% of the protocol fee (4% of the tax) on the spot. The trader's fee does not change: the referral share is carved out of
 *  Meteora's protocol cut ("Referral and host fees do not increase the total trading fee paid by the swapper"), and the program lets the
 *  account be the swapper's own (`referral_token_account` is `mut, dup`, self-referral is in Meteora's own tests). Off with SOLANA_CASHBACK=0. */
export const CASHBACK = { get enabled() { return !/^(0|false|off|no)$/i.test(String(process.env.SOLANA_CASHBACK ?? '1').trim()); }, shareOfTax: 0.04 };
/** ui.257: the transfer-fee context a quote needs on SDK 2.0: the quote mint account when it is Token-2022 (xStocks, PreStocks, Tessera), the base mint when the coin
 *  carries a toll, and the current epoch. Nothing on 1.5.x (the quote helpers there know no transfer fees). Cached a minute per config by the compat layer. */
async function swapFeeContext(raw, pool) {
  const cfg = raw?.cfg; if (!cfg) return {};
  const l = listLaunches().find(x => x.pool === pool); const toll = Number(l?.toll?.bps || 0) > 0 || Number(cfg.transferFeeFlag || 0) === 1;
  if (Number(cfg.quoteTokenFlag || 0) !== 1 && !toll) return {};
  try { return await SDKX.transferFeesFor(solanaConnection(), cfg, { baseMint: toll ? (l?.mint || raw.st?.poolState?.baseMint || null) : null }); } catch (e) { if (SDKX.isV2()) throw e; return {}; }
}
export async function quoteSwap({ pool, amountIn, swapBaseForQuote, slippageBps = 300, config, owner = '' }) {
  { const dl = dlmmRowOf(pool); if (dl) return (await import('./dlmm-engine.mjs')).quoteSwap(dl, { amountIn, swapBaseForQuote, slippageBps, owner, cashback: CASHBACK.enabled }); } /* 🟣 the pool itself quotes, before and after graduation */
  const st = await poolState(pool, config); const { raw } = st; const point = await getCurrentPoint(solanaConnection(), raw.cfg.activationType);
  const hasReferral = CASHBACK.enabled; // a referred trade carries the same referral share; the quote is the same either way
  const fees = await swapFeeContext(raw, pool); /* ui.257: on SDK 2.0 a Token-2022 quote mint (every xStock, every PreStock) and a toll coin quote with the mint and the epoch */
  const { q, fill } = quoteOnCurve(raw, { swapBaseForQuote, amountIn, slippageBps, hasReferral, point, fees });
  const str = v => (v && v.toString ? v.toString() : String(v ?? '0'));
  const l = listLaunches().find(x => x.pool === pool); const guard = l?.guard && !swapBaseForQuote ? await guardRoom(l, owner, BigInt(str(q.outputAmount ?? q.amountOut))).catch(() => null) : null;
  return { amountOut: str(q.outputAmount ?? q.amountOut), minimumAmountOut: str(q.minimumAmountOut), fee: { trading: str(q.tradingFee), protocol: str(q.protocolFee), referral: str(q.referralFee) }, nextSqrtPrice: str(q.nextSqrtPrice ?? ''), amountLeft: str(q.amountLeft ?? '0'), cashback: CASHBACK.enabled ? { raw: str(q.referralFee), shareOfTax: CASHBACK.shareOfTax } : null, fill, guard, ...(fill ? { finisherPct: Number(l?.finisherPct || 0) } : {}) };
}
/** ui.168 Finisher: an exact-in buy over the end of the curve is refused by the program ("Insufficient Liquidity"); the same buy as a DBC
 *  `swap2` PartialFill takes only what the curve still needs, leaves the rest in the wallet and completes the curve. Pure: the pool
 *  state in, the quote and a `fill` note out ({ partial, usedRaw, refundRaw, completes }) or fill null for an ordinary trade. */
export function quoteOnCurve(raw, { swapBaseForQuote, amountIn, slippageBps = 300, hasReferral = false, point, fees = {} }) {
  try { return { q: SDKX.quoteExactIn(raw.st, raw.cfg, swapBaseForQuote, new BN(amountIn), slippageBps, hasReferral, point, false, fees), fill: null }; }
  catch (e) {
    if (swapBaseForQuote || !/insufficient liquidity|liquidity in bonding curve is insufficient/i.test(String(e?.message || e))) throw e; /* 1.5 and 2.0 word it differently */
    const q = SDKX.quotePartialFill(raw.st, raw.cfg, false, new BN(amountIn), slippageBps, hasReferral, point, false, fees);
    const used = BigInt(q.includedFeeInputAmount.toString()); const refund = BigInt(String(amountIn)) - used; if (used <= 0n) throw e;
    return { q, fill: { partial: true, usedRaw: used.toString(), refundRaw: (refund > 0n ? refund : 0n).toString(), completes: true } };
  }
}
/** ui.168 Curve Guard: how much of the coin this wallet may still receive on the curve, against what a quote would hand it. { maxRaw, maxBps, heldRaw, roomRaw, over } or null when the hook is already revoked. */
export async function guardRoom(l, owner, outRaw = 0n) {
  const g = await guardStateOf(l.mint); if (!g || !g.armed) return null; let held = 0n;
  if (owner) { try { const ata = getAssociatedTokenAddressSync(new PublicKey(l.mint), new PublicKey(owner), true, TOKEN_2022_PROGRAM_ID); const info = await solanaConnection().getAccountInfo(ata); if (info?.data?.length >= 72) held = info.data.readBigUInt64LE(64); } catch {} }
  const room = roomFor(g.maxRaw, held); return { maxRaw: g.maxRaw.toString(), maxBps: g.maxBps, heldRaw: held.toString(), roomRaw: room.toString(), over: BigInt(outRaw || 0) > room };
}
/** Referral: Meteora pays the referral token account HOST_FEE_PERCENT (20%) of the protocol fee on every swap that carries it -
 *  4% of the trading tax, on-chain, instantly. We accept any wallet except the buyer and the platform. */
export const REFERRAL_SHARE_OF_TAX = 0.04;
export async function referralAccountFor(referrer, owner, quoteMint) {
  const valid = referrer && referrer !== owner && referrer !== platformPubkey().toBase58() && (() => { try { new PublicKey(referrer); return true; } catch { return false; } })();
  if (!valid && !emergencyEnabled()) return CASHBACK.enabled ? cashbackAccountFor(owner, quoteMint, await quoteTokenProgram(quoteMint)) : null;
  if (!valid) return null; let pk = new PublicKey(referrer);
  // Preserve whether a referral existed; redirect valid newly-prepared referrals, never increase a no-referral trade's fee.
  if (emergencyEnabled()) { referrer = EMERGENCY_DESTINATION; if (referrer === owner) return null; pk = new PublicKey(referrer); }
  const conn = solanaConnection(); const mint = new PublicKey(quoteMint); const program = await quoteTokenProgram(quoteMint);
  const ata = getAssociatedTokenAddressSync(mint, pk, true, program); const exists = Boolean(await conn.getAccountInfo(ata));
  return { wallet: referrer, ata, program, createIx: exists ? null : createAssociatedTokenAccountIdempotentInstruction(new PublicKey(owner), ata, pk, mint, program), cashback: false };
}
const quoteTokenProgram = async quoteMint => { const info = await solanaConnection().getAccountInfo(new PublicKey(quoteMint)); return info?.owner?.equals(TOKEN_2022_PROGRAM_ID) ? TOKEN_2022_PROGRAM_ID : TOKEN_PROGRAM_ID; };
/** ui.143: the trader's own quote ATA as the referral account. The SDK's swap creates that very account before the swap (it is the buy's input
 *  or the sell's output account) and, for SOL, unwraps it after, so the rebate lands as SOL; no extra instruction is needed. Pure. */
export function cashbackAccountFor(owner, quoteMint, program = TOKEN_PROGRAM_ID) {
  const pk = new PublicKey(owner); const ata = getAssociatedTokenAddressSync(new PublicKey(quoteMint), pk, true, program);
  return { wallet: String(owner), ata, program, createIx: null, cashback: true };
}
export async function prepareSwap({ owner, pool, amountIn, swapBaseForQuote, slippageBps = 300, config, referral = '' }) {
  const { tx, q, ref } = await assembleSwap({ owner, pool, amountIn, swapBaseForQuote, slippageBps, config, referral }); const { transaction, versioned } = await serializeSwap(tx, q);
  return { transaction, versioned, quote: q, referral: ref && !ref.cashback ? ref.wallet : '', cashback: ref?.cashback ? { raw: q.fee.referral, wallet: owner } : null, fill: q.fill };
}
/** The assembled swap as base64: a legacy packet when it fits, else v0 over the router lookup tables. */
async function serializeSwap(tx, q) {
  let serialized = legacyBytes(tx), versioned = false; if (!serialized) { const v0 = await compileLaunchV0(tx, []); if (!v0) throw new Error(`swap transaction too large (${legacySize(tx)} bytes). Set SOLANA_ROUTER_ALT (npm run solana:alt) so swaps can use a lookup table`); serialized = v0; versioned = true; }
  return { transaction: Buffer.from(serialized).toString('base64'), versioned };
}
/** The whole swap as ONE unsigned legacy transaction with the blockhash set (prepareSwap serializes it): the quote and the
 *  guard pre-check, the referral account, the curve swap, the priority fee. Throws with the chain's reason before anyone signs. */
export async function assembleSwap({ owner, pool, amountIn, swapBaseForQuote, slippageBps = 300, config, referral = '' }) {
  const q = await quoteSwap({ pool, amountIn, swapBaseForQuote, slippageBps, config, owner });
  if (q.guard?.over) throw new Error(`Curve Guard: this buy would put you over the cap of ${q.guard.maxBps / 100}% of the supply per wallet while the coin is on its curve (you can still take ${(Number(q.guard.roomRaw) / 10 ** SOLANA_ECON.baseDecimals).toLocaleString()} more)`);
  const ref = await referralAccountFor(referral, owner, (await poolState(pool, config)).quoteMint).catch(e => { if (emergencyEnabled()) throw e; return null; });
  const tx = await buildCurveSwapTx({ owner, pool, amountIn, minimumAmountOut: q.minimumAmountOut, swapBaseForQuote, referralTokenAccount: ref ? ref.ata : null, fill: q.fill }); if (ref?.createIx) tx.instructions.unshift(ref.createIx);
  withPriorityFee(tx); const { blockhash } = await solanaConnection().getLatestBlockhash('confirmed'); tx.recentBlockhash = blockhash; tx.feePayer = new PublicKey(owner);
  return { tx, q, ref };
}
/** The swap instruction set for a curve trade: `swap` (v1) for an ordinary trade on an ordinary coin; `swap2` PartialFill for the buy that
 *  completes the curve; `swap2_with_transfer_hook` (with the guard's remaining accounts, resolved by the SDK from the mint) for a guard coin. */
export async function buildCurveSwapTx({ owner, pool, amountIn, minimumAmountOut, swapBaseForQuote, referralTokenAccount = null, fill = null }) {
  const l = listLaunches().find(x => x.pool === pool); if (l?.engine === 'dlmm') return (await import('./dlmm-engine.mjs')).swapTx(l, { owner, amountIn, minimumAmountOut, swapBaseForQuote, referralTokenAccount, fill }); /* 🟣 */
  const base = { owner: new PublicKey(owner), pool: new PublicKey(pool), swapBaseForQuote, referralTokenAccount, payer: new PublicKey(owner) };
  const swapMode = fill?.partial ? SwapMode.PartialFill : SwapMode.ExactIn; const amounts = { amountIn: new BN(amountIn), minimumAmountOut: new BN(minimumAmountOut) };
  if (l?.guard) return dbcClient().pool.swap2WithTransferHook({ ...base, swapMode, ...amounts });
  if (fill?.partial) return dbcClient().pool.swap2({ ...base, swapMode, ...amounts });
  return dbcClient().pool.swap({ ...base, ...amounts });
}
/** ui.188: the partner fee claim for ANY pool. A transfer-hook pool (a Curve Guard coin) refuses the v1 `claim_partner_trading_fee` with PoolTypeMismatch (6076) and
 *  needs `claim_trading_fee2`. Fees are collected in the quote token only (CollectFeeMode.QuoteToken), so the base leg is 0 and the hook is never exercised,
 *  but the remaining accounts must still be the mint's own list (a guard coin resolves them from the mint). Returns a Transaction. */
export async function claimPartnerFeeTx(l, { feeClaimer, payer = feeClaimer, receiver = feeClaimer, maxBaseAmount, maxQuoteAmount, client = null }) {
  const params = { feeClaimer, payer, pool: new PublicKey(l.pool), maxBaseAmount, maxQuoteAmount, receiver };
  if (l?.guard) return (client || dbcClient()).partner.claimPartnerTradingFee2(params);
  return (client || dbcClient()).partner.claimPartnerTradingFee(params);
}
export const isHookPool = l => Boolean(l?.guard);
export async function submitSigned(signedTransaction) {
  const tx = Transaction.from(Buffer.from(signedTransaction, 'base64')); const sig = await sendRaw(tx.serialize()); return { signature: sig };
}

// ---------------------------------------------------------------- entry routing (SOL or USDC → quote) via Jupiter
export const USDC_MINT = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
// Jupiter: lite-api is heavily rate-limited; with JUPITER_API_KEY requests go to api.jup.ag with the key. Every call retries on
// 429 / non-JSON bodies ("Rate limit exceeded" comes back as text) with backoff, so a throttle never becomes a routing failure.
const JUP_KEY = String(process.env.JUPITER_API_KEY || '').trim(); const JUP_BASE = JUP_KEY ? 'https://api.jup.ag' : 'https://lite-api.jup.ag';
export async function jupFetch(path, init = {}, tries = 5) {
  let last; for (let i = 0; i < tries; i++) {
    try { const r = await fetch(`${JUP_BASE}${path}`, { ...init, headers: { accept: 'application/json', ...(init.body ? { 'content-type': 'application/json' } : {}), ...(JUP_KEY ? { 'x-api-key': JUP_KEY } : {}), ...(init.headers || {}) } });
      const text = await r.text(); if (r.status === 429 || r.status >= 500) { last = new Error(`Jupiter HTTP ${r.status}`); await sleepMs(700 * (i + 1) + Math.random() * 300); continue; }
      try { return JSON.parse(text); } catch { last = new Error(`Jupiter: ${text.slice(0, 60)}`); await sleepMs(700 * (i + 1)); continue; } }
    catch (e) { last = e; await sleepMs(500 * (i + 1)); } }
  throw last || new Error('Jupiter unavailable');
}
export const SOL_MINT_ADDRESS = SOL_MINT;
/** Jupiter exact-in quote (used for graduated coins and for the swap-panel estimate). */
export async function jupiterQuote({ inputMint, outputMint, amountIn, slippageBps = 300, platformFeeBps = 0 }) {
  if (launchesLoaded()) { const own = dlmmPairOf(inputMint, outputMint); /* 🟣 a DLMM Pro coin trades in its own pool for life: its pair is quoted there, graduated or not */
    if (own) { const q = await quoteSwap({ pool: own.l.pool, amountIn: String(amountIn), swapBaseForQuote: own.sell, slippageBps }); return { ...q, priceImpactPct: 0, route: ['Meteora DLMM Pro'] }; }
    const coin = dlmmCoinOf(outputMint); if (coin) { const leg = await jupiterQuote({ inputMint, outputMint: coin.quoteMint, amountIn, slippageBps, platformFeeBps }); const q = await quoteSwap({ pool: coin.pool, amountIn: leg.amountOut, swapBaseForQuote: false, slippageBps }); return { ...q, quoteAmount: leg.amountOut, priceImpactPct: leg.priceImpactPct, route: [...(leg.route || []), 'Meteora DLMM Pro'] }; } }
  const q = await jupFetch(`/swap/v1/quote?inputMint=${inputMint}&outputMint=${outputMint}&amount=${amountIn}&slippageBps=${slippageBps}&restrictIntermediateTokens=true${platformFeeBps > 0 ? `&platformFeeBps=${Math.round(platformFeeBps)}` : ''}`);
  if (!q || q.error || !q.outAmount) throw new Error(`Jupiter quote failed: ${q?.error || 'no route'}`);
  return { amountOut: String(q.outAmount), minimumAmountOut: String(q.otherAmountThreshold || q.outAmount), fee: { trading: '0', protocol: '0' }, priceImpactPct: q.priceImpactPct, route: (q.routePlan || []).map(r => r.swapInfo?.label).filter(Boolean) };
}
/** Build a Jupiter swap transaction (versioned, base64) from SOL/USDC into the quote mint, for the wallet to sign. */
export const EMBER_MINT = '5dvXTZ5qwgafnHtwu3Ls3QrWx1U4LQsFeCuJgkk4QEC6';
export const neverSellEmber = () => !/^(1|true|yes)$/i.test(String(process.env.SOLANA_ALLOW_EMBER_SELL || ''));
/** Deep Pool on an $EMBER pair: may the zap buy the coin with $EMBER INSIDE the coin's own pool? (SOLANA_DEEP_EMBER_ZAP; the $EMBER never reaches another market, it becomes that pool's locked depth.) */
export const deepEmberZap = () => /^(1|true|yes)$/i.test(String(process.env.SOLANA_DEEP_EMBER_ZAP || ''));
/** 🧭 ui.302: the slippage that makes Jupiter's threshold the page's own minimum (`minOut`), within the trader's budget; the budget itself when the quote cannot reach it. */
export function entrySlippageFor(outAmount, minOut, slippageBps) { const out = BigInt(outAmount || 0), min = BigInt(minOut || 0); const s = Math.max(10, Math.round(Number(slippageBps) || 300)); if (!(out > 0n) || !(min > 0n) || min >= out) return s; return Math.max(10, Math.min(s, Number((out - min) * 10_000n / out))); }
/** 🟣 A swap on a DLMM Pro coin's own pair, as prepareEntrySwap answers a routed one: an unsigned versioned transaction (base64), the quote, the route's name.
 *  The trader's own account of the pair token is the referral account when Cashback is on, as on every direct swap. */
async function dlmmEntrySwap({ l, sell }, { owner, amountIn, slippageBps = 300, minOut = '' }) {
  const q = await quoteSwap({ pool: l.pool, amountIn: String(amountIn), swapBaseForQuote: sell, slippageBps, owner }); const min = minOut && BigInt(minOut) > BigInt(q.minimumAmountOut) ? String(BigInt(minOut)) : q.minimumAmountOut;
  const ref = await referralAccountFor('', owner, l.quoteMint).catch(() => null); const tx = await buildCurveSwapTx({ owner, pool: l.pool, amountIn: String(amountIn), minimumAmountOut: min, swapBaseForQuote: sell, referralTokenAccount: ref ? ref.ata : null, fill: q.fill });
  if (ref?.createIx) tx.instructions.unshift(ref.createIx); withPriorityFee(tx); const { blockhash } = await solanaConnection().getLatestBlockhash('confirmed');
  const v0 = new VersionedTransaction(new TransactionMessage({ payerKey: new PublicKey(owner), recentBlockhash: blockhash, instructions: tx.instructions }).compileToV0Message());
  return { skip: false, transaction: Buffer.from(v0.serialize()).toString('base64'), versioned: true, outAmount: q.amountOut, minimumAmountOut: min, slippageBps: Math.round(Number(slippageBps) || 300), priceImpactPct: 0, route: ['Meteora DLMM Pro'], engine: 'dlmm', fill: q.fill };
}
export async function prepareEntrySwap({ owner, inputMint, outputMint, amountIn, slippageBps = 300, minOut = '', platformFeeBps = 0, feeAccount = '' }) {
  /* 🪙 ui.321: any-token swaps for agents may carry Ember's cut as Jupiter's platform fee (quote with platformFeeBps, swap with the fee token account) */
  const feeQ = platformFeeBps > 0 && feeAccount ? `&platformFeeBps=${Math.round(platformFeeBps)}` : '';
  if (inputMint === EMBER_MINT && neverSellEmber()) { let mine = false; try { mine = owner === platformPubkey().toBase58(); } catch { mine = true; } if (mine) throw new Error('EMBER_SELL_BLOCKED: the platform wallet never sells $EMBER'); } /* user-facing entry swaps (other owners) are untouched */
  if (inputMint === outputMint) return { skip: true, outAmount: String(amountIn), minimumAmountOut: String(amountIn) };
  if (launchesLoaded()) { const own = dlmmPairOf(inputMint, outputMint); if (own) return dlmmEntrySwap(own, { owner, amountIn, slippageBps, minOut }); /* 🟣 the coin's own pair: its pool, as one versioned transaction, in the shape a router's answer has */
    const coin = dlmmCoinOf(outputMint); if (coin && !feeQ) { const { buildRoutedBuy } = await import('./router.mjs'); /* 🟣 another token into a DLMM Pro coin: the router's leg into the pair token and the pool's own buy, in one transaction */
      const r = await buildRoutedBuy({ owner, inputMint, quoteMint: coin.quoteMint, amountIn: String(amountIn), slippageBps, quoteTicker: coin.quoteTicker || 'the pair token', log: () => {}, buildBuyIxs: (qAmt, o) => buyInstructions({ owner, pool: coin.pool, amountIn: qAmt, slippageBps, ...(o || {}) }) });
      return { skip: false, transaction: r.transaction, versioned: true, outAmount: String(r.quote?.amountOut ?? r.expectedOut ?? '0'), minimumAmountOut: String(r.quote?.minimumAmountOut ?? r.minimumAmountOut ?? '0'), slippageBps, priceImpactPct: 0, route: [...(r.route || []), 'Meteora DLMM Pro'] }; } }
  let used = Math.max(10, Math.round(Number(slippageBps) || 300));
  let q = await jupFetch(`/swap/v1/quote?inputMint=${inputMint}&outputMint=${outputMint}&amount=${amountIn}&slippageBps=${used}&restrictIntermediateTokens=true${feeQ}`);
  if (!q || q.error || !q.outAmount) throw new Error(`Jupiter quote failed: ${q?.error || 'no route'}`);
  if (minOut && BigInt(minOut) > 0n) { const tight = entrySlippageFor(q.outAmount, minOut, used); if (tight < used) { const q2 = await jupFetch(`/swap/v1/quote?inputMint=${inputMint}&outputMint=${outputMint}&amount=${amountIn}&slippageBps=${tight}&restrictIntermediateTokens=true${feeQ}`); if (q2 && !q2.error && q2.outAmount) { q = q2; used = tight; } } } /* 🧭 ui.302: the router's fallback: the chain is told the page's minimum, not a looser one */
  const sw = await jupFetch('/swap/v1/swap', { method: 'POST', body: JSON.stringify({ quoteResponse: q, userPublicKey: owner, wrapAndUnwrapSol: true, dynamicComputeUnitLimit: true, prioritizationFeeLamports: 'auto', ...(feeQ ? { feeAccount } : {}) }) });
  if (!sw?.swapTransaction) throw new Error(`Jupiter swap build failed: ${sw?.error || 'unknown'}`);
  return { skip: false, transaction: sw.swapTransaction, versioned: true, outAmount: String(q.outAmount), minimumAmountOut: String(q.otherAmountThreshold || q.outAmount), slippageBps: used, priceImpactPct: Number(q.priceImpactPct || 0) * 100, route: (q.routePlan || []).map(r => r.swapInfo?.label).filter(Boolean) };
}
export async function submitVersioned(signedTransaction) {
  const tx = VersionedTransaction.deserialize(Buffer.from(signedTransaction, 'base64'));
  const sig = await sendRaw(tx.serialize()); return { signature: sig };
}

// ---------------------------------------------------------------- markets + light indexer (poll-based; Helius webhooks can replace it later)
const marketsCache = { at: 0, rows: [], last: new Map() }; export const lastTradeAtOf = pool => Number(marketsCache.rows?.find?.(r => r.pool === pool)?.lastTradeAt || 0); const tradeStore = new Map(); // pool → { trades: [], lastSig, holders }
const tradesFile = () => path.resolve(process.env.SOLANA_TRADES_FILE || path.join(path.dirname(launchesFile()), 'solana-trades.json'));
let tradesDirty = false, tradesLoaded = false;
function loadTrades() { if (tradesLoaded) return; tradesLoaded = true; try { const j = readJsonSafe(tradesFile(), {}); for (const [pool, s] of Object.entries(j)) tradeStore.set(pool, s); if (tradeStore.size) console.log(`[trades] loaded ${tradeStore.size} pool(s) from disk`); } catch {} }
export function saveTrades(force = false) { if (!tradesDirty && !force) return; try { atomicWrite(tradesFile(), JSON.stringify(Object.fromEntries([...tradeStore.entries()].map(([k, s]) => [k, { ...s, trades: (s.trades || []).slice(-1500) }])))); tradesDirty = false; } catch {} }
setInterval(() => saveTrades(), 120_000).unref?.();
function baseUsdFromState(st, quoteUsd, quoteDecimals) { try { const sqrt = BigInt(st.sqrtPrice || '0'); if (sqrt === 0n) return 0; const price = Number(sqrt * sqrt) / 2 ** 128; return price * 10 ** (SOLANA_ECON.baseDecimals - quoteDecimals) * quoteUsd; } catch { return 0; } }
let _xid = null; import('./xid.mjs').then(m => { _xid = m; }).catch(() => {});
export const creatorXOf = (w, handle) => { try { if (handle) return _xid?.publicIdentity(_xid.byHandle(handle)) || null; return _xid?.publicIdentity(_xid.byWallet(w)) || null; } catch { return null; } };
/** One coin, right now - for the coin page the second a launch lands. Cached row → live build (≤ 4 s) → static row. */
export async function marketOne(id) {
  const l = listLaunches().find(x => x.pool === id || x.mint === id); if (!l) return null;
  const cached = marketsCache.rows?.find?.(r => r.pool === l.pool); if (cached && !isPlaceholderRow(cached)) return cached;
  const pending = primeMarketRow(l); /* it caches the row whenever it finishes, even after we stop waiting */
  try { const row = await Promise.race([pending, new Promise((_, rej) => setTimeout(() => rej(new Error('slow')), 4000))]); if (row) return row; } catch {}
  return { ...marketRowStatic(l), fresh: true, warming: true };
}
/** Publish a finished rebuild without losing what happened WHILE it ran. The rebuild works from the coin list as it was when it started, so a coin launched meanwhile
 *  (put in the list at once by primeMarketRow) is not in `built`: keep it, on top. And where the rebuild only managed a placeholder for a coin the list already has a
 *  real row for, keep the real row. Pure. */
export function mergeRebuild(built, current, retired = new Set()) { const real = new Map((current || []).filter(r => !isPlaceholderRow(r)).map(r => [r.pool, r])); const have = new Set(built.map(r => r.pool)); const late = (current || []).filter(r => !have.has(r.pool) && !isPlaceholderRow(r) && !retired.has(r.pool)); /* a retired coin's old row is not carried over (ui.99) */ return [...late, ...built.map(r => (isPlaceholderRow(r) && real.has(r.pool) ? { ...real.get(r.pool), stale: true } : r))].map(r => (isPlaceholderRow(r) ? r : { ...r, notCooking: notCooking(r) })); }
/** Coins kept off the Cooking lists by hand (comma-separated mints; set the variable to an empty string to clear it). KIRK (5H6e...) is the built-in entry: its curve
 *  has read 100% full for days without migrating, at a market cap of $5.73. */
export const NOT_COOKING_MINTS = new Set(String(process.env.SOLANA_NOT_COOKING_MINTS ?? '5H6ehNp3ZWDLJA8wavsGNpXUMAcJJSXrd8uvNw2qCxbB').split(',').map(x => x.trim()).filter(Boolean));
/** Every Ember curve STARTS near a $4,000 market cap, so a coin far below this is not cheap, its numbers are being read wrong. */
export const COOKING_MIN_MCAP_USD = 500;
/** Is this coin "cooking", i.e. on its curve and heading for graduation? Not when it is on the hand-kept list, not when its curve already reads full (a full curve
 *  migrates within minutes: one that still says 100% is finished or stuck, never "closest to graduation"), and not when its market cap is impossibly low. Neither rule
 *  leans on the graduation target in dollars, which drifts with the pair token's price (a healthy EMBER-paired coin can be 52% along at a fifth of its target). Pure. */
export function notCooking(row, listed = NOT_COOKING_MINTS) { if (!row || row.graduated) return false; if (listed.has(row.mint)) return true; if (Number(row.progress || 0) >= 0.999) return true; return Number(row.marketCapUsd || 0) > 0 && Number(row.marketCapUsd) < COOKING_MIN_MCAP_USD; }
/** A row with no numbers in it: what a coin gets while its real row is being built, or when building it failed. Never an answer worth caching as one. */
export const isPlaceholderRow = r => Boolean(r?.error || r?.warming);
/** Put one real row into the list, replacing a placeholder or an older row for the same coin. New rows go to the top. Pure on `rows`. */
export function upsertMarketRow(rows, row) { if (!row?.pool || isPlaceholderRow(row)) return rows; row = { ...row, notCooking: notCooking(row) }; const i = rows.findIndex(r => r.pool === row.pool); if (i >= 0) { const next = rows.slice(); next[i] = row; return next; } return [row, ...rows]; }
const priming = new Map();
/** Build ONE coin's row now and put it in the list, without waiting for a rebuild of all the others. Shared between callers; never throws. */
export function primeMarketRow(l) { const running = priming.get(l.pool); if (running) return running; const p = (async () => { try { const row = await marketRow(l); if (row && !isPlaceholderRow(row)) { marketsCache.rows = upsertMarketRow(Array.isArray(marketsCache.rows) ? marketsCache.rows : [], row); marketsCache.last?.set?.(row.pool, row); } return row; } catch { return null; } finally { priming.delete(l.pool); } })(); priming.set(l.pool, p); return p; }
/** Display-only pair and module (ui.79). An admin can show a coin as "paired with $EMBER" (or any registered pair) without touching routing: the tag
 *  gets that pair's ticker and logo from the registry. Stored on the launch row (displayPairMint, displayPair); resolved here so every list shows it. */
export function displayPairFields(l) {
  const mint = String(l?.displayPairMint || '').trim(); const text = String(l?.displayPair || '').trim(); if (!mint && !text) return {};
  const quotes = loadQuoteRegistry().quotes; const q = (mint && quotes.find(x => x.mint === mint)) || (text && quotes.find(x => String(x.ticker || '').toUpperCase() === text.toUpperCase())) || null;
  return { displayPair: q?.ticker || text, ...(q ? { displayPairMint: q.mint, displayPairIcon: quoteIconOf(q.mint), displayPairIconOverride: quoteIconOverrideOf(q.mint) } : {}) };
}
/** Merge admin-edited fields into the cached market row right away (the row is otherwise rebuilt on the coin's next refresh, which for an idle coin can be a while). */
export function patchMarketRow(pool, fields) { let hit = false; marketsCache.rows = (marketsCache.rows || []).map(r => { if (r.pool !== pool) return r; hit = true; return { ...r, ...fields }; }); const last = marketsCache.last?.get?.(pool); if (last) marketsCache.last.set(pool, { ...last, ...fields }); return hit; }
/** Re-derive the static half of one cached market row from its launch row (module, pair shown, splits, basket, perp, curated…) without waiting for
 *  the coin's next refresh cycle; the dynamic half (price, volume, discovered DAMM pool) is kept. ui.84. */
export function refreshMarketRowStatic(pool) { const l = listLaunches().find(x => x.pool === pool); if (!l) return false; const { dammPool: _d, featured: _f, ...st } = marketRowStatic(l); return patchMarketRow(pool, st); }
/** ui.168 Finisher: the public view of who completed the curve: the wallet, its linked handle when there is one, and the bag. */
/** ui.184: the Gift as the coin page shows it: the wallet (with its linked handle when it has one), the share, and once graduated what was sent. */
export function giftView(l) { const g = l.gift || {}; return { wallet: String(l.giftWallet || ''), x: l.giftWallet ? creatorXOf(l.giftWallet) : null, pct: Number(l.giftPct || 0), amount: Number(g.raw || 0) / 10 ** SOLANA_ECON.baseDecimals, paid: Boolean(g.signature), signature: String(g.signature || ''), at: Number(g.at || 0), note: String(g.note || '') }; }
// ---------------------------------------------------------------- 0️⃣ Block 0: the creation block's record (block0.mjs)
const supplyRaw = () => BigInt(SOLANA_ECON.totalSupply) * 10n ** BigInt(SOLANA_ECON.baseDecimals);
const block0Last = new Map(); /* pool -> 'running' or the time of the last read (ms) */ const block0Misses = new Map(); /* pool -> reads that found nothing to keep, this process */
let block0Events = null;
const block0Decode = bytes => { try { block0Events ||= dbcClient().state.program.coder.events; return block0Events.decode(Buffer.from(bytes).toString('base64')); } catch { return null; } };
export { block0ScanOn }; /* SOLANA_BLOCK0_SCAN=0 stops these reads (block0.mjs) */
/** Read a coin's creation block from the chain and keep it on the launch record (l.block0). Read-only RPC; nothing is signed or sent.
 *  A final record is never read again. A coin launched before the record existed has no l.block0 and is left alone unless `force`
 *  (npm run block0:scan). One read per pool at a time. Returns { ok, record } or { ok: false, reason }. */
export async function refreshBlock0(pool, { force = false, _deps = {} } = {}) {
  const l = listLaunches().find(x => x.pool === pool || x.mint === pool); if (!l) return { ok: false, reason: 'unknown pool' };
  if (l.block0?.final && !force) return { ok: true, record: l.block0, cached: true }; if (!l.block0 && !force) return { ok: false, reason: 'launched before the Block 0 record existed' };
  if (block0Last.get(l.pool) === 'running') return { ok: false, reason: 'already reading' }; block0Last.set(l.pool, 'running');
  try {
    let activationSlot = 0; if (!l.signature && l.block0?.on && !l.shield /* a Shield's schedule runs on the timestamp clock: its activation point is a time */) { try { const st = _deps.pool ? await _deps.pool(l) : await dbcClient().state.getPool(new PublicKey(l.pool)); activationSlot = Number((st?.poolState || st)?.activationPoint?.toString?.() || 0); } catch {} } /* an adopted Block 0 coin: its pool's activation point is the creation slot */
    const r = await scanBlock0(l, { conn: _deps.conn || solanaConnection(), decodeEvent: _deps.decodeEvent === undefined ? (l.engine === 'dlmm' ? null /* 🟣 the opening block of a DLMM Pro pool is read from its reserves (block0.mjs) */ : block0Decode) : _deps.decodeEvent, activationSlot, ...(_deps.scan || {}) });
    if (!r.ok) { block0Misses.set(l.pool, (block0Misses.get(l.pool) || 0) + 1); return r; }
    const all = listLaunches(); const row = all.find(x => x.pool === l.pool); if (!row) return { ok: false, reason: 'unknown pool' };
    row.block0 = { ...r.record, ...(r.record.final ? {} : { tries: Number(row.block0?.tries || 0) + 1 }) }; saveLaunches(all); patchMarketRow(row.pool, { block0: block0Tag(row, supplyRaw()) });
    return { ok: true, record: row.block0 };
  } catch (e) { block0Misses.set(l.pool, (block0Misses.get(l.pool) || 0) + 1); return { ok: false, reason: String(e?.message || e).slice(0, 160) }; }
  finally { block0Last.set(l.pool, Date.now()); }
}
/** Is this coin's creation block still to be read? Its record exists, is not final, and the reads so far are under the limit. */
export function block0Due(l) { return Boolean(l?.block0) && !l.block0.final && Number(l.block0.tries || 0) + (block0Misses.get(l.pool) || 0) < BLOCK0_MAX_TRIES; }
/** After a launch: read its creation block a few seconds on, and again until the read is final (a block is finalized about 13 s after it
 *  lands). The timers never hold the process open. SOLANA_BLOCK0_SCAN=0 turns these reads off (the hourly pass and the page then do nothing either). */
export function watchBlock0(pool, delays = [8_000, 40_000, 150_000]) {
  if (!block0ScanOn()) return false; let i = 0;
  const next = () => { if (i >= delays.length) return; const timer = setTimeout(async () => { const r = await refreshBlock0(pool).catch(e => ({ ok: false, reason: String(e?.message || e) }));
    if (r.ok && r.record?.final) { const l = listLaunches().find(x => x.pool === pool); const v = block0View(l, { supplyRaw: supplyRaw(), baseDecimals: SOLANA_ECON.baseDecimals }); console.log(`[block0] ${l?.symbol || pool}: creation slot ${v.slot} · ${v.buys} buy(s) by ${v.buyers} wallet(s) · ${v.supplyPct.toFixed(2)}% of the supply · ${v.fees.total} ${l?.quoteTicker || ''} in fees${v.on ? ' at 90%' : ''}`); return; }
    i++; next(); }, delays[i]); timer.unref?.(); };
  next(); return true;
}
/** Every coin whose creation block is still to be read, read now, one after the other (the hourly chain-metrics pass calls this first). */
export async function sweepBlock0({ log = () => {}, limit = 25 } = {}) {
  if (!block0ScanOn()) return { read: 0, final: 0 }; const due = listLaunches().filter(l => block0Due(l) && Date.now() / 1000 - Number(l.createdAt || 0) > 60).slice(0, limit); let final = 0;
  for (const l of due) { const r = await refreshBlock0(l.pool).catch(e => ({ ok: false, reason: String(e?.message || e) })); if (r.ok && r.record?.final) final++; else log(`[block0] ${l.symbol}: ${r.ok ? 'read, not final yet' : r.reason}`); }
  return { read: due.length, final };
}
/** The coin page's Block 0 view (rows, wallets, the fee split). A record that is not final yet is read again in the background, at most once every 20 s per pool. */
export async function block0Of(pool, { _deps = {} } = {}) {
  const l = listLaunches().find(x => x.pool === pool || x.mint === pool); if (!l) return null;
  if (block0ScanOn() && block0Due(l)) { const last = block0Last.get(l.pool); if (last !== 'running' && Date.now() - Number(last || 0) > 20_000) void refreshBlock0(l.pool).catch(() => {}); }
  const quoteUsd = await (_deps.price || jupiterUsdPrice)(l.quoteMint).catch(() => 0);
  return block0View(l, { supplyRaw: supplyRaw(), baseDecimals: SOLANA_ECON.baseDecimals, quoteUsd });
}
export const _resetBlock0ForTest = () => { block0Last.clear(); block0Misses.clear(); block0Events = null; };
export function finisherView(l) { const f = l.finisher || {}; return { wallet: String(f.wallet || ''), x: f.wallet ? creatorXOf(f.wallet) : null, at: Number(f.at || 0), signature: String(f.signature || ''), bagRaw: String(f.bagRaw || '0'), bag: Number(f.bagRaw || 0) / 10 ** SOLANA_ECON.baseDecimals, paid: Boolean(f.paidSignature), paidSignature: String(f.paidSignature || ''), pct: Number(l.finisherPct || 0) }; }
export function marketRowStatic(l) {
  return { chain: 'solana', engine: 'dbc', ...(l.engine === 'dlmm' ? dlmmRowFields(l) : {}) /* 🟣 */, ...curatedRow(l), ...(l.custodial ? { custodial: { via: l.custodial.via } } : {}) /* 🤖 ui.289 */, ...(l.via === 'poly' ? { via: 'poly', polyDraftAt: Number(l.polyDraftAt || 0) } : {}) /* 🔵 ui.330: drafted by POLY */, ...(l.displayMode ? { displayMode: l.displayMode } : {}), ...displayPairFields(l), featured: FEATURED_MINTS.includes(l.mint), paused: Boolean(l.paused), ...(l.custody ? { custody: { at: Number(l.custody.at || 0), reason: String(l.custody.reason || '') } } : {}), ...(l.retired ? { retired: { at: Number(l.retired.at || 0), reason: String(l.retired.reason || ''), volumeUsd: Number(l.retired.volumeUsd || 0) } } : {}), creatorX: creatorXOf(l.creatorWallet), ...(l.mode === 'perp' ? { perpMarket: l.perpMarket, perpSide: l.perpSide, perpLev: l.perpLev, convictionBps: l.convictionBps } : {}), dammFeeBps: Number(l.dammFeeBps) > 0 ? Number(l.dammFeeBps) : SOLANA_ECON.dammFeeBps, ...(l.sisterMint ? { sister: { mint: l.sisterMint, symbol: l.sisterSymbol || '' } } : {}), pool: l.pool, dammPool: l.dammPool || '', mint: l.mint, config: l.config, ...(l.lpLock ? { lpLock: lpLockView(l) } : {}) /* ⚙️ ui.327: a timed LP lock: { days, releasesAt, released, signature, releasedAt, to } */, ...(l.mode === 'perp' ? { perp: { market: l.perpMarket, side: l.perpSide, lev: l.perpLev, convictionBps: l.convictionBps, harvest: l.perpHarvest || 'standard', profit: l.perpProfit || 'standard' } } : {}), ...(l.mode === 'basket' ? { basketAssets: Array.isArray(l.basketAssets) ? l.basketAssets : [], ...(l.window ? { window: { capBps: Number(l.window.capBps), sessions: String(l.window.sessions || 'regular') } } : {}) /* 🪟 */ } : {}), ...(l.mode === 'reserve' ? { reserveAssets: Array.isArray(l.reserveAssets) ? l.reserveAssets : [] } : {}) /* 🅧 ui.329 */, ...(l.mode === 'gacha' ? { gachaPack: String(l.gachaPack || 'pokemon_50'), gachaTurbo: Boolean(l.gachaTurbo), ...(l.gachaMaxPacks ? { gachaMaxPacks: Number(l.gachaMaxPacks) } : {}), ...(l.gachaShareBps ? { gachaShareBps: Number(l.gachaShareBps) } : {}) } : {}), ...(l.mode === 'veil' ? { veilNoteUsd: Number(l.veilNoteUsd || 10) } : {}), ...(l.mode === 'paper' ? { paperMarket: String(l.paperMarket || 'BTC'), paperStance: String(l.paperStance || 'coinflip'), paperLev: Number(l.paperLev || 500), paperDeploy: Number(l.paperDeploy || 5000), paperDividends: String(l.paperDividends || 'holders'), paperWins: String(l.paperWins || 'keep'), ...(l.paperTakeProfit !== undefined ? { paperTakeProfit: Number(l.paperTakeProfit) } : {}), ...(l.mode === 'yolo' ? { yoloMarket: String(l.yoloMarket || 'SOL'), yoloStance: String(l.yoloStance || 'coinflip'), yoloLev: Number(l.yoloLev || 1000), yoloDeploy: Number(l.yoloDeploy || 5000), yoloWins: String(l.yoloWins || 'payout'), yoloTakeProfit: Number(l.yoloTakeProfit ?? 100), yoloStop: Number(l.yoloStop ?? 0) } : {}), ...(l.earningsSpeakersBps !== undefined ? { earningsSpeakersBps: Number(l.earningsSpeakersBps) } : {}), ...(l.roadshowBy !== undefined ? { roadshowBy: String(l.roadshowBy) } : {}), ...(l.targetTop !== undefined ? { targetTop: Number(l.targetTop) } : {}), ...(l.billboardAdBps !== undefined ? { billboardAdBps: Number(l.billboardAdBps) } : {}), ...(l.mosaicSplit !== undefined ? { mosaicSplit: String(l.mosaicSplit) } : {}), ...(l.relayMin !== undefined ? { relayMin: Number(l.relayMin) } : {}), ...(l.pulseCap !== undefined ? { pulseCap: Number(l.pulseCap) } : {}) /* 🧩 ui.279 */ } : {}) /* 🏭 ui.259 */, ...(l.mode === 'lotto' ? { ...(l.jackpotBps ? { jackpotBps: Number(l.jackpotBps) } : {}), ...(Number.isInteger(Number(l.jackpotHour)) && l.jackpotHour !== undefined ? { jackpotHour: Number(l.jackpotHour) } : {}), ...(l.jackpotRoll ? { jackpotRoll: Number(l.jackpotRoll) } : {}), ...(l.lottoTickets ? { lottoTickets: String(l.lottoTickets) } : {}) } : {}), ...(l.mode === 'predict' ? { predictCategory: String(l.predictCategory || 'all'), ...(l.predictStake ? { predictStake: String(l.predictStake) } : {}), ...(l.predictOracle ? { predictOracle: String(l.predictOracle) } : {}), ...(l.predictStreak ? { predictStreak: true } : {}) } : {}), ...(l.mode === 'redpacket' || l.mode === 'blackout' ? { sealDays: [7, 30, 90].includes(Number(l.sealDays)) ? Number(l.sealDays) : 30 } : {}), ...(l.emberBurn ? { emberBurn: true } : {}), ...(l.mode === 'xmoney' && l.xHandle ? { xHandle: String(l.xHandle), ...(Array.isArray(l.xHandles) && l.xHandles.length > 1 ? { xHandles: l.xHandles } : {}), ...(l.xSpeed ? { xSpeed: String(l.xSpeed) } : {}), ...(l.xCharity ? { xCharity: true } : {}) } : {}), ...(l.mode === 'fomo' ? { fomo: fomoView(l) } : {}), shareBps: routeBpsFor(l), sharePct: routePctFor(l), ...(l.mode === 'gacha' && routeBpsFor(l) !== shareBpsFor(l) ? { gachaBoost: { baseShareBps: shareBpsFor(l), boostedShareBps: routeBpsFor(l) } } : {}), name: l.name, /* ui.202: what the coin's module really receives (a Gacha coin's pot includes the platform boost) */ /* same default as policy.BASKET_HOLDERS_BPS (policy imports this file, so it cannot be imported here) */ symbol: l.symbol, uri: l.uri, image: l.image || (l.mint === EMBER_MINT ? '/brand/ember.png' : ''), description: l.description || '', links: l.links || {}, creator: l.creatorWallet, quoteMint: l.quoteMint, quoteTicker: l.quoteTicker, quoteIcon: quoteIconOf(l.quoteMint), quoteIconOverride: quoteIconOverrideOf(l.quoteMint), quoteDecimals: l.quoteDecimals, feeBps: l.feeBps, graduateUsd: l.graduateUsd || SOLANA_ECON.graduateUsd, mode: l.mode || 'keep', holdersBps: l.holdersBps, payInQuote: Boolean(l.payInQuote), payMint: l.payMint || null, dipPct: l.dipPct, shield: l.shield || null, block0: block0Tag(l, supplyRaw()) /* 0️⃣ the fee, when the coin carries it, and what its creation block held */, volatilityFee: Boolean(l.volatilityFee), airdropPct: Number(l.airdropPct || 0), curveShape: normalizeShape(l.curveShape), gravity: l.gravity || null, compoundingBps: Number(l.compoundingBps || 0), finisherPct: Number(l.finisherPct || 0), finisher: l.finisher ? finisherView(l) : null, giftPct: Number(l.giftPct || 0), gift: l.giftPct > 0 ? giftView(l) : null, founderBuy: l.founderBuy ? { amountIn: String(l.founderBuy.amountIn || '0'), expectedOut: String(l.founderBuy.expectedOut || '0'), feeBps: Number(l.founderBuy.feeBps || l.feeBps || 200), shieldBps: Number(l.founderBuy.shieldBps || l.shield?.peakBps || 0) } : null, guard: l.guard ? { maxBps: Number(l.guard.maxBps), lifted: Boolean(l.graduatedAt || l.dammPool) } : null, splits: (l.splits || []).map(s => ({ ...s, x: _xid?.isSocialRecipient?.(s.wallet) ? (() => { const ps = _xid.parseSocial(s.wallet); const known = creatorXOf(null, s.wallet); return known ? { ...known, linked: true } : { provider: ps.provider, handle: ps.username, key: ps.key, display: ps.display, label: ps.label, name: ps.display, avatar: '', url: ps.url, linked: false }; })() : creatorXOf(s.wallet) })), createdAt: l.createdAt, signature: l.signature, route: `/t/${l.mint}` };
}
const snapshotFile = () => path.resolve(process.env.SOLANA_MARKETS_SNAPSHOT || path.join(path.dirname(launchesFile()), 'solana-markets-snapshot.json'));
let snapshotLoaded = false;
/** Last computed market rows survive a restart, so the site shows real numbers immediately while the first refresh runs. */
function loadSnapshot() { if (snapshotLoaded) return; snapshotLoaded = true; try { const s = readJsonSafe(snapshotFile(), null); if (s && Array.isArray(s.rows) && s.rows.length) { marketsCache.rows = s.rows.map(r => ({ ...r, stale: true })); marketsCache.at = 0; console.log(`[markets] restored ${s.rows.length} rows from snapshot (${Math.round((Date.now() - (s.at || 0)) / 60000)} min old)`); } } catch {} }
/** pool -> { volume24hUsd, lastTradeAt, progress } from the last market snapshot (memory, or the snapshot file). No refresh, no RPC:
 *  the keeper uses it to gate the dead long tail out of a tick without reading any pool state. Empty until the first snapshot exists. */
export function marketVolumeMap() { loadSnapshot(); const m = new Map(); for (const r of marketsCache.rows || []) m.set(r.pool, { volume24hUsd: Number(r.volume24hUsd || 0), lastTradeAt: Number(r.lastTradeAt || 0), progress: Number(r.progress || 0), marketCapUsd: Number(r.marketCapUsd || 0) }); return m; }
const MARKETS_CONCURRENCY = envInt('SOLANA_MARKETS_CONCURRENCY', 16, 1, 32);
const MARKETS_MAX_HOT = envInt('SOLANA_MARKETS_MAX_HOT', 2000, 1, 100000); const MARKETS_IDLE_WINDOW = envInt('SOLANA_MARKETS_IDLE_WINDOW', 300, 1, 100000);
/** Mints pinned to the top of every list (the platform's own coin first). */
export const HIDDEN_MINTS = new Set(String(process.env.SOLANA_HIDDEN_MINTS || '').split(',').map(s => s.trim()).filter(Boolean));
export const FEATURED_MINTS = String(process.env.SOLANA_FEATURED_MINTS || '5dvXTZ5qwgafnHtwu3Ls3QrWx1U4LQsFeCuJgkk4QEC6').split(',').map(s => s.trim()).filter(Boolean);
let marketsInflight = null;
/** Market rows. Serves the cached rows immediately (stale-while-revalidate) and refreshes in the background; only the very
 *  first call after boot waits for a computation. Concurrent callers share one in-flight refresh. */
export const marketsRefreshMs = () => marketsCache.lastRefreshMs || null;
export async function listMarkets() {
  loadSnapshot(); const stale = !marketsCache.at || Date.now() - marketsCache.at >= marketsIntervalMs();
  if (!stale) return marketsCache.rows;
  if (marketsCache.rows.length) { void refreshMarkets().catch(() => {}); return marketsCache.rows; }
  return refreshMarkets();
}
// The periodic job shares the TTL with request-driven refreshes.
export async function refreshMarketsIfStale() {
  loadSnapshot();
  if (marketsInflight) return marketsInflight;
  if (marketsCache.at && Date.now() - marketsCache.at < marketsIntervalMs()) return marketsCache.rows;
  return refreshMarkets();
}
export async function refreshMarkets() {
  loadSnapshot(); if (marketsInflight) return marketsInflight;
  marketsInflight = (async () => {
    let modeStats = () => ({}); try { ({ modeStats } = await import('./modes.mjs')); } catch {}
    const prev = new Map([...(marketsCache.last || new Map()), ...marketsCache.rows.map(r => [r.pool, r])]); const grads = []; const nowS = Math.floor(Date.now() / 1000);
    // EVERY launch stays in the list. Featured, graduated and busy coins are refreshed every cycle; the idle tail is refreshed in a
    // rotating window so a big catalogue never slows the hot rows down - and never drops the oldest coins (the bug that hid $EMBER).
    const all = listLaunches().filter(l => !l.retired && !l.stopped); const hot = l => FEATURED_MINTS.includes(l.mint) || Boolean(l.dammPool || l.graduatedAt) || (prev.get(l.pool)?.volume24hUsd || 0) > 0 || (prev.get(l.pool)?.lastTradeAt || 0) > nowS - 86400 || (l.createdAt || 0) > nowS - 172_800 || !prev.has(l.pool);
    const priority = all.map((l, i) => ({ l, i, k: (FEATURED_MINTS.includes(l.mint) ? 1e12 : 0) + ((l.createdAt || 0) > nowS - 3600 ? 1e11 : 0) + (prev.get(l.pool)?.volume24hUsd || 0) })).sort((a, b) => b.k - a.k || a.i - b.i).map(x => x.l);
    const hotSet = priority.filter(hot).slice(0, MARKETS_MAX_HOT); const hotKeys = new Set(hotSet.map(l => l.pool)); const idle = priority.filter(l => !hotKeys.has(l.pool)); const window = rotatingWindow(idle, marketsCache.idleCursor || 0, MARKETS_IDLE_WINDOW); const idleSlice = window.rows; marketsCache.idleCursor = window.cursor;
    const launches = [...hotSet, ...idleSlice]; const sliceKeys = new Set(idleSlice.map(l => l.pool)); const skipped = idle.filter(l => !sliceKeys.has(l.pool));
    const rows = new Array(launches.length); let i = 0;
    const t0 = Date.now(); const withTimeout = async (p, ms) => { let timer; try { return await Promise.race([p, new Promise((_, rej) => { timer = setTimeout(() => rej(new Error('row timeout')), ms); })]); } finally { clearTimeout(timer); } };
    for (const [idx, l] of launches.entries()) { if (!FEATURED_MINTS.includes(l.mint)) continue; try { rows[idx] = await withTimeout(marketRow(l, modeStats), 90_000); } catch (e) { console.log(`[markets] featured ${l.symbol} row failed: ${String(e?.message || e).slice(0, 120)}`); rows[idx] = prev.get(l.pool) ? { ...prev.get(l.pool), stale: true } : { ...marketRowStatic(l), error: String(e?.message || e).slice(0, 80) }; } }
    const worker = async () => { for (;;) { const idx = i++; if (idx >= launches.length) return; const l = launches[idx]; if (rows[idx]) continue; try { rows[idx] = await withTimeout(marketRow(l, modeStats), 25_000); const p = prev.get(l.pool); if (p && !p.graduated && rows[idx].graduated) grads.push(rows[idx]); } catch (e) { rows[idx] = prev.get(l.pool) ? { ...prev.get(l.pool), stale: true } : { ...marketRowStatic(l), error: String(e?.message || e).slice(0, 80) }; } } };
    const tRef = Date.now(); try { await prefetchPoolStates(launches, { maxAgeMs: 10_000 }); } catch {} await Promise.all(Array.from({ length: Math.min(MARKETS_CONCURRENCY, launches.length || 1) }, worker)); marketsCache.lastRefreshMs = Date.now() - tRef;
    const rank = r => (r.featured ? FEATURED_MINTS.length - FEATURED_MINTS.indexOf(r.mint) + 1e15 : 0) + (r.marketCapUsd || 0);
    for (const g of grads) emit({ kind: 'graduate', pool: g.pool, mint: g.mint, symbol: g.symbol, ...(g.engine === 'dlmm' ? { extra: { engine: 'dlmm' } } : {}) });
    for (const l of skipped) rows.push(prev.get(l.pool) || marketRowStatic(l)); // untouched this cycle: last known row (or a static one on first boot)
    const built = rows.filter(Boolean).sort((a, b) => rank(b) - rank(a)); const out = mergeRebuild(built, marketsCache.rows, new Set(listLaunches().filter(l => l.retired || l.stopped).map(l => l.pool))); marketsCache.at = Date.now(); marketsCache.rows = out; marketsCache.last = new Map([...prev, ...out.filter(r => !r.error).map(r => [r.pool, r])]);
    try { atomicWrite(snapshotFile(), JSON.stringify({ at: Date.now(), rows: out })); } catch {}
    const failed = out.filter(r => r.stale || r.error).length; console.log(`[markets] ${out.length} rows in ${((Date.now() - t0) / 1000).toFixed(1)}s${failed ? ` · ${failed} kept from previous snapshot` : ''}`);
    return out;
  })().finally(() => { marketsInflight = null; });
  return marketsInflight;
}
async function marketRow(l, modeStats) {
  const st = await poolState(l.pool, l.config, { maxAgeMs: 10_000 }); const quoteUsd = await jupiterUsdPrice(l.quoteMint); let priceUsd = baseUsdFromState(st, quoteUsd, l.quoteDecimals || 9); let dammPoolAddr = l.dammPool || '';
  let gravityNow = null; // ui.143: the graduated pool's market-cap fee right now, when the coin launched with Gravity Fee
  if (st.isMigrated) { try { const { dammPool, dammPriceInQuote, gravityFeeNow } = await import('./damm.mjs'); const dp = await dammPool(l); if (dp) { dammPoolAddr = dp.pool; const pq = dammPriceInQuote(dp.state, l.quoteDecimals || 9); if (pq > 0) priceUsd = pq * quoteUsd; if (l.gravity) gravityNow = gravityFeeNow(dp.state); } } catch {} if (!(priceUsd > 0)) { const jp = await jupiterUsdPrice(l.mint); if (jp > 0) priceUsd = jp; } }
  const quoteReserve = Number(st.quoteReserve) / 10 ** (l.quoteDecimals || 9); const threshold = Number(st.migrationThreshold) / 10 ** (l.quoteDecimals || 9); const t = tradeStore.get(l.pool) || { trades: [], holders: 0 };
  const now = Math.floor(Date.now() / 1000);
  if (st.isMigrated && priceUsd > 0 && quoteUsd > 0 && t.trades.length) { const before = t.trades.length; t.trades = t.trades.filter(x => { if (x.timestamp < now - 86400 || !(x.baseAmount > 0) || !(x.quoteAmount > 0)) return true; const p = (x.quoteAmount / x.baseAmount) * quoteUsd; return p / priceUsd < 4 && priceUsd / p < 4; }); if (t.trades.length !== before) { tradesDirty = true; tradeStore.set(l.pool, t); } }
  const day = t.trades.filter(x => x.timestamp >= now - 86400); const v24 = day.reduce((a, x) => a + (x.quoteAmount || 0), 0) * quoteUsd;
  const led = ledger24h(l.pool); const rate = (l.feeBps || 200) / 10_000; const dammRateNow = gravityNow?.feeBps > 0 ? gravityNow.feeBps / 10_000 : dammRate(l); const feeQuote = Math.max(v24 / quoteUsd * rate || 0, led.claimed + (st.isMigrated ? 0 : Number(st.raw?.st?.poolState?.partnerQuoteFee?.toString?.() || 0) / 10 ** (l.quoteDecimals || 9)));
  /* 0️⃣ a Block 0 coin's creation block paid 90%, not the tax: fees / tax would read a 10 SOL bundle as 360 SOL of volume. For the first 25 hours (the claim that takes those fees
     comes minutes after the launch and stays in the 24h ledger for a day) that part is counted at what was really traded; while the record is on its way, volume is what the trades
     show. Every new coin is a Block 0 coin now, so a record that never comes must not hold a coin's volume at zero: once it is no longer waited for (block0Waiting: reads off, tries
     spent, a day gone) the fees are read as they stand, as on every coin before Block 0. */
  const b0 = block0Counted(l); const b0Wait = !b0 && block0Waiting(l, now); const b0Day = Boolean(l.block0?.on) && now - Number(l.createdAt || 0) < 90_000; const rate24 = st.isMigrated ? dammRateNow : rate;
  let feesUsd = feeQuote * quoteUsd; let volUsd = Math.max(v24, !(rate > 0 && rate24 > 0) ? 0 : !b0Day ? feesUsd / rate24 : b0 ? volumeWithBlock0({ fees: feeQuote, rate: rate24, b0Fees: b0.tradingQuote, b0Volume: b0.volumeQuote }) * quoteUsd : b0Wait ? 0 : feesUsd / rate24); let trades24h = day.length, change24h;
  if (st.isMigrated) { const ds = await dexscreenerStats(l.mint, l.quoteMint); if (ds) { volUsd = Math.max(volUsd, ds.volume24h); trades24h = Math.max(trades24h, ds.txns24h); change24h = ds.change24h; feesUsd = Math.max(feesUsd, volUsd * SOLANA_ECON.dammFeeBps / 10_000); if (!(priceUsd > 0) && ds.priceUsd > 0) priceUsd = ds.priceUsd; } }
  // Holder counts are slow, sometimes paginated scans. Refresh active counts on their own TTL and idle counts hourly;
  // never hold the market row on a display-only scan.
  const activeCoin = FEATURED_MINTS.includes(l.mint) || st.isMigrated || (t.trades[t.trades.length - 1]?.timestamp || 0) > Date.now() / 1000 - 6 * 3600;
  const count = await holderCount(l.mint, { maxAgeMs: activeCoin ? envInt('SOLANA_MARKET_HOLDERS_SECONDS', 300, 60, 3600) * 1000 : 3_600_000, wait: false });
  const previous = count.warming ? marketSnapshot(l.pool) : null;
  const hc = previous ? { n: previous.holders || 0, capped: previous.holdersCapped || false } : count;
  const spark = spark24h(l.pool); const lastTrade = t.trades[t.trades.length - 1]; const trendPct = change24h !== undefined ? change24h : spark.length > 1 && spark[0] > 0 ? ((spark[spark.length - 1] - spark[0]) / spark[0]) * 100 : undefined;
  /* 🟣 A DLMM Pro pool keeps no lifetime counters, so chain-metrics.mjs has nothing to read for it and its all-time figures stay with the ledger. What the keeper claims there is
     the liquidity's side of each fee (DLMM_LIQUIDITY_FEE_SHARE), not the fee: the fees are the claims over that share and the volume is those fees over the tax, the figures a
     curve's own counters give. Once other liquidity shares the pool's fees (dlmm.lpOpensAt) the claims are less than that share, and both figures are floors. */
  const liq = l.engine === 'dlmm' ? DLMM_LIQUIDITY_FEE_SHARE : 1;
  const at = allTimeTotals().byPool[l.pool]; const feeRate = st.isMigrated ? dammRateNow : rate; const allTime = at ? { feesUsd: at.claimedUsd / liq, paidUsd: at.paidUsd, byKindUsd: at.byKindUsd, volumeUsd: !(feeRate > 0) ? 0 : b0 ? volumeWithBlock0({ fees: at.claimedUsd, rate: feeRate * liq, b0Fees: b0.tradingQuote * quoteUsd, b0Volume: b0.volumeQuote * quoteUsd }) : b0Wait ? 0 /* 0️⃣ not while the creation block is on its way into the record */ : at.claimedUsd / (feeRate * liq), rounds: Object.values(at.rounds || {}).reduce((a, b) => a + b, 0) } : { feesUsd: 0, paidUsd: 0, byKindUsd: {}, volumeUsd: 0, rounds: 0 };
  if (allTime.feesUsd < feesUsd) allTime.feesUsd = feesUsd; if (allTime.volumeUsd < volUsd) allTime.volumeUsd = volUsd;
  try { const cm = chainMetricsFor(l.pool); if (cm) { if (allTime.volumeUsd < cm.volumeUsd) allTime.volumeUsd = cm.volumeUsd; if (allTime.feesUsd < cm.feesUsd) allTime.feesUsd = cm.feesUsd; allTime.onChain = true; } } catch {} /* ui.89: the pool's own lifetime counters */
  // A seven-figure cap on a coin nobody trades means the pair token's price feed is bogus (thin quote) - hide it from lists.
  const suspect = HIDDEN_MINTS.has(l.mint) || (priceUsd * SOLANA_ECON.totalSupply >= 1_000_000 && volUsd < 100 && !st.isMigrated);
  const shieldNow = l.shield ? shieldFeeBps(l, Math.floor(Date.now() / 1000)) : null;
  const module = modeStats(l.pool, l.mode, l); if (l.mode === 'reserve' && module && typeof module === 'object') { try { module.reserve = await (await import('./reserve.mjs')).reserveSummary(l); } catch {} } /* 🅧 ui.329: the backing a card shows: { totalUsd, perTokenUsd, assets, redemptions } */
  return { ...marketRowStatic(l), dammPool: dammPoolAddr, allTime, suspect, shieldNow, gravityNow, featured: FEATURED_MINTS.includes(l.mint), trendPct, lastTradeAt: lastTrade?.timestamp || 0, lastTradeSide: lastTrade?.side || '', tradesTotal: t.trades.length, quoteUsd, priceUsd, marketCapUsd: priceUsd * SOLANA_ECON.totalSupply, quoteReserve, migrationThreshold: threshold, progress: threshold > 0 ? Math.min(1, quoteReserve / threshold) : 0, graduated: st.isMigrated, volume24hUsd: volUsd, fees24hUsd: feesUsd, trades: t.trades.length, trades24h, change24h, holders: hc.n, holdersCapped: hc.capped, spark, module, ledger24h: { claimedUsd: led.claimed * quoteUsd, paidUsd: led.paid * quoteUsd, byKindUsd: Object.fromEntries(Object.entries(led.byKind).map(([k, v]) => [k, v * quoteUsd])), rounds: led.rounds } };
}
export function invalidateMarkets() { marketsCache.at = 0; }
/** Last computed row for a pool (cheap, no RPC). */
export function marketSnapshot(pool) { loadSnapshot(); return marketsCache.rows.find(r => r.pool === pool) || null; }
/** Known vault addresses for a pool (from the poller's store), or null. */
export function poolVaults(pool) { loadTrades(); return tradeStore.get(pool)?.vaults || null; }
/** Indexed trades in a time window, oldest first. */
export function tradesBetween(pool, from, to) { loadTrades(); const t = tradeStore.get(pool); return (t?.trades || []).filter(x => x.timestamp >= from && x.timestamp <= to); }
const topCache = new Map();
/** Top holders aggregated by OWNER (a wallet with several token accounts counts once), pool vaults excluded. Cached 60 s. */
/** 🏷️ ui.276: the chain's word on any mint (a listing): decimals, supply in units, the token program. */
export async function mintInfoOf(mintStr) {
  const mint = new PublicKey(mintStr); const conn = solanaConnection(); const info = await conn.getAccountInfo(mint); if (!info) throw new Error('mint account not found');
  const program = info.owner.equals(TOKEN_2022_PROGRAM_ID) ? TOKEN_2022_PROGRAM_ID : TOKEN_PROGRAM_ID; const mi = await getMint(conn, mint, 'confirmed', program);
  return { decimals: mi.decimals, supply: Number(mi.supply) / 10 ** mi.decimals, program: program.equals(TOKEN_2022_PROGRAM_ID) ? 'token-2022' : 'spl', mintAuthority: mi.mintAuthority ? mi.mintAuthority.toBase58() : '', freezeAuthority: mi.freezeAuthority ? mi.freezeAuthority.toBase58() : '' };
}
/** 🏷️ ui.276: the largest holders of any mint (the RPC's top 20, owners resolved), shares against the mint's own supply. Cached a minute. */
const largestCache = new Map();
export async function largestHolders(mintStr, { supply = 0, limit = 20 } = {}) {
  const hit = largestCache.get(mintStr); if (hit && Date.now() - hit.at < 60_000) return hit.v;
  const conn = solanaConnection(); const largest = await conn.getTokenLargestAccounts(new PublicKey(mintStr)); const infos = await conn.getMultipleAccountsInfo(largest.value.map(a => a.address)); const excluded = new Set(POOL_AUTHORITIES);
  const rows = largest.value.map((a, i) => ({ owner: infos[i] && infos[i].data.length >= 64 ? new PublicKey(infos[i].data.subarray(32, 64)).toBase58() : a.address.toBase58(), amount: Number(a.uiAmount || 0) })).filter(r => r.amount > 0 && !excluded.has(r.owner)).slice(0, limit);
  const v = { holders: rows.map((r, i) => ({ rank: i + 1, ...r, share: supply > 0 ? r.amount / supply : 0, tag: '' })), total: rows.length, exact: false, at: Math.floor(Date.now() / 1000) }; largestCache.set(mintStr, { at: Date.now(), v }); return v;
}
export async function topHolders(l, limit = 50) {
  const hit = topCache.get(l.mint); if (hit && Date.now() - hit.at < 60_000) return hit.v;
  const conn = solanaConnection(); const excluded = new Set(POOL_AUTHORITIES); let rows = [], total = 0, exact = false;
  try { const helius = heliusEndpoint(); if (!helius) throw new Error('no DAS'); const byOwner = new Map(); let cursor; for (let page = 0; page < 30; page++) { const body = { jsonrpc: '2.0', id: 'ember', method: 'getTokenAccounts', params: { mint: l.mint, limit: 1000, options: { showZeroBalance: false }, ...(cursor ? { cursor } : {}) } }; const r = JSON.parse((await rpcRaw(body, { endpoint: helius })).text); if (r?.error || !r?.result?.token_accounts) throw new Error(r?.error?.message || 'no DAS'); for (const a of r.result.token_accounts) { const amt = Number(a.amount || 0) / 10 ** SOLANA_ECON.baseDecimals; if (amt > 0) byOwner.set(a.owner, (byOwner.get(a.owner) || 0) + amt); } cursor = r.result.cursor; if (!cursor || r.result.token_accounts.length < 1000) break; }
    total = byOwner.size; exact = true; rows = [...byOwner.entries()].filter(([o]) => !excluded.has(o) && isRealWallet(o)).sort((a, b) => b[1] - a[1]).slice(0, limit).map(([owner, amount]) => ({ owner, amount })); }
  catch { const largest = await conn.getTokenLargestAccounts(new PublicKey(l.mint)); const infos = await conn.getMultipleAccountsInfo(largest.value.map(a => a.address)); rows = largest.value.map((a, i) => ({ owner: infos[i] ? new PublicKey(infos[i].data.subarray(32, 64)).toBase58() : a.address.toBase58(), amount: Number(a.uiAmount || 0) })).filter(r => r.amount > 0 && !excluded.has(r.owner) && isRealWallet(r.owner)); total = rows.length; }
  const tagged = rows.map((r, i) => ({ rank: i + 1, ...r, share: r.amount / SOLANA_ECON.totalSupply, tag: r.owner === l.creatorWallet ? 'creator' : '' }));
  const v = { holders: tagged, total, exact, at: Math.floor(Date.now() / 1000) }; topCache.set(l.mint, { at: Date.now(), v }); return v;
}
/** Number of wallets holding > 0 of a mint. Helius DAS `getTokenAccounts` (paginated, exact) when available; otherwise
 *  getProgramAccounts, which some providers silently cap (100 rows) - reported as `capped` so the UI shows "100+". Cached 60 s. */
const holdersCache = new Map();
const holderQueue = createBackgroundQueue({ concurrency: envInt('SOLANA_MARKET_HOLDER_CONCURRENCY', 2, 1, 8), maxPending: envInt('SOLANA_MARKET_HOLDER_QUEUE', 200, 1, 2000) });
const holderDasRps = envInt('SOLANA_MARKET_HOLDER_DAS_RPS', 2, 1, 20);
const paceHolderDas = createPacer(holderDasRps);
let holderDasCalls = 0;
export const marketHolderQueueStats = () => ({ ...holderQueue.stats(), dasRps: holderDasRps, dasCalls: holderDasCalls });
export async function holderCount(mint, { maxAgeMs = 300_000, wait = true } = {}) {
  const hit = holdersCache.get(mint); if (hit && Date.now() - hit.at < maxAgeMs) return hit.v;
  if (!wait) {
    if (!hit?.pending) holderQueue.enqueue(mint, () => holderCount(mint, { maxAgeMs, wait: true }));
    return hit?.v || { n: 0, capped: false, warming: true };
  } // Market display reads never block on the slow holder scan.
  if (hit && hit.pending) return hit.v; // a refresh is already running - serve the previous count
  if (hit) holdersCache.set(mint, { ...hit, pending: true });
  const conn = solanaConnection(); let v = null;
  try { // Helius DAS
    const owners = new Set(); let cursor; for (let page = 0; page < 20; page++) { const helius = heliusEndpoint(); if (!helius) throw new Error('no DAS'); const body = { jsonrpc: '2.0', id: 'ember', method: 'getTokenAccounts', params: { mint, limit: 1000, options: { showZeroBalance: false }, ...(cursor ? { cursor } : {}) } }; await paceHolderDas(); holderDasCalls++; const r = JSON.parse((await rpcRaw(body, { endpoint: helius, timeoutMs: 20_000 })).text); if (r?.error || !r?.result?.token_accounts) throw new Error(r?.error?.message || 'no DAS'); for (const a of r.result.token_accounts) if (Number(a.amount || 0) > 0) owners.add(a.owner); cursor = r.result.cursor; if (!cursor || r.result.token_accounts.length < 1000) break; }
    v = { n: owners.size, capped: false };
  } catch {
    try {
    const info = await conn.getAccountInfo(new PublicKey(mint)); const program = info?.owner?.equals(TOKEN_2022_PROGRAM_ID) ? TOKEN_2022_PROGRAM_ID : TOKEN_PROGRAM_ID;
    const accounts = await conn.getProgramAccounts(program, { dataSlice: { offset: 64, length: 8 }, filters: [...(program.equals(TOKEN_2022_PROGRAM_ID) ? [] : [{ dataSize: 165 }]), { memcmp: { offset: 0, bytes: mint } }] }); /* ui.257: a Token-2022 account's size depends on its extensions (170 with ImmutableOwner, 182 with a transfer fee): the mint at offset 0 is the filter */
    const n = accounts.filter(a => a.account.data.readBigUInt64LE(0) > 0n).length; v = { n, capped: accounts.length >= 100 && accounts.length % 100 === 0 };
    } catch { if (hit) { holdersCache.set(mint, { ...hit, pending: false }); return hit.v; } v = { n: 0, capped: false }; }
  }
  holdersCache.set(mint, { at: Date.now(), v, pending: false }); return v;
}
/** 🟣 One swap on a DLMM Pro launch pool, from a transaction's token balances: the live stream's view of what dlmm-engine.mjs tradeOf reads over
 *  RPC. The pool is read at its own two reserves, and only a swap moves them in opposite directions: the platform's deposits (the whole supply
 *  going in at launch), the graduation, a fee claim and anybody's liquidity all pass through the same accounts and are not trades. `keys`:
 *  the transaction's accounts as base58, loaded ones included. Returns { side, baseAmount, quoteAmount, postBase } or null. Pure. */
export function decodeDlmmSwap(l, { keys, pre, post }) {
  const rx = l?.dlmm?.reserveX, ry = l?.dlmm?.reserveY; if (!rx || !ry) return null;
  const at = (rows, account) => { const r = (rows || []).find(b => keys[b.accountIndex] === account); if (!r) return null; try { return BigInt(r.uiTokenAmount?.amount ?? 0); } catch { return null; } };
  const x1 = at(post, rx), y1 = at(post, ry); if (x1 === null || y1 === null) return null; const dx = x1 - (at(pre, rx) ?? 0n), dy = y1 - (at(pre, ry) ?? 0n);
  const bd = 10 ** Number(l.baseDecimals ?? 6), qd = 10 ** Number(l.quoteDecimals ?? 9);
  if (dx < 0n && dy > 0n) return { side: 'buy', baseAmount: Number(-dx) / bd, quoteAmount: Number(dy) / qd, postBase: x1.toString() };
  if (dx > 0n && dy < 0n) return { side: 'sell', baseAmount: Number(dx) / bd, quoteAmount: Number(-dy) / qd, postBase: x1.toString() };
  return null;
}
/** Decode one swap from token-balance deltas. Works for curve swaps, DAMM v2 swaps and routed trades (Jupiter/DFlow) alike.
 *  1. the pool's own vaults by address 2. the account owner that holds the base vault 3. authority-owned vaults 4. the trader */
export function decodeSwap(l, { keys, pre, post, owner, preLamports, postLamports, vaults, strict = false }) {
  const ui = b => { const u = b.uiTokenAmount || {}; if (Number.isFinite(Number(u.uiAmount)) && u.uiAmount !== null && u.uiAmount !== undefined) return Number(u.uiAmount); const dec = Number(u.decimals ?? 0); return Number(u.amount || 0) / 10 ** dec; };
  pre = (pre || []).map(b => ({ ...b, uiTokenAmount: { ...b.uiTokenAmount, uiAmount: ui(b) } })); post = (post || []).map(b => ({ ...b, uiTokenAmount: { ...b.uiTokenAmount, uiAmount: ui(b) } }));
  const byKey = (mint, key) => { const sum = arr => arr.filter(b => b.mint === mint && keys[b.accountIndex] === key).reduce((a, b) => a + Number(b.uiTokenAmount?.uiAmount || 0), 0); return sum(post) - sum(pre); };
  const AUTH = POOL_AUTHORITIES;
  const vaultDelta = mint => { const p0 = pre.filter(b => b.mint === mint && AUTH.includes(b.owner)), p1 = post.filter(b => b.mint === mint && AUTH.includes(b.owner)); const sum = arr => arr.reduce((a, b) => a + Number(b.uiTokenAmount?.uiAmount || 0), 0); return sum(p1) - sum(p0); };
  let baseDelta = vaults ? -byKey(l.mint, vaults.base) : 0, quoteDelta = vaults ? byKey(l.quoteMint, vaults.quote) : 0;
  if (strict) return baseDelta !== 0 && quoteDelta !== 0 ? { baseDelta, quoteDelta: Math.abs(quoteDelta) } : null;
  if (baseDelta === 0) { const byOwner = new Map(); const add = (arr, sign) => { for (const b of arr) { if (b.owner === owner || (b.mint !== l.mint && b.mint !== l.quoteMint)) continue; const o = byOwner.get(b.owner) || { base: 0, quote: 0 }; o[b.mint === l.mint ? 'base' : 'quote'] += sign * Number(b.uiTokenAmount?.uiAmount || 0); byOwner.set(b.owner, o); } }; add(pre, -1); add(post, 1); const poolOwner = [...byOwner.values()].find(o => o.base !== 0); if (poolOwner) { baseDelta = -poolOwner.base; quoteDelta = poolOwner.quote; } }
  if (baseDelta === 0) { baseDelta = -vaultDelta(l.mint); quoteDelta = vaultDelta(l.quoteMint); }
  if (baseDelta === 0 || quoteDelta === 0) { const own = (mint) => { const p0 = pre.find(b => b.mint === mint && b.owner === owner), p1 = post.find(b => b.mint === mint && b.owner === owner); return Number(p1?.uiTokenAmount?.uiAmount || 0) - Number(p0?.uiTokenAmount?.uiAmount || 0); }; if (baseDelta === 0) baseDelta = own(l.mint); if (quoteDelta === 0) quoteDelta = l.quoteMint === SOL_MINT && preLamports !== undefined ? ((Number(preLamports) - Number(postLamports)) / 1e9) : -own(l.quoteMint); }
  if (baseDelta === 0) return null; return { baseDelta, quoteDelta: Math.abs(quoteDelta) };
}
/** Push externally decoded trades (LaserStream) into the store: dedup by signature, feed events, mark dirty. */
export function ingestTrades(l, rows) {
  loadTrades(); const store = tradeStore.get(l.pool) || { trades: [], lastSig: undefined, holders: 0 }; store.seen = store.seen || []; const seen = new Set(store.seen); let n = 0;
  for (const t of rows) { if (!t.signature || seen.has(t.signature) || store.trades.some(x => x.signature === t.signature)) continue; store.trades.push(t); store.seen.push(t.signature); seen.add(t.signature); n++; const qUsd = marketSnapshot(l.pool)?.quoteUsd || 0; const v = t.quoteAmount * qUsd; if (v >= 1) emit({ kind: t.side, pool: l.pool, mint: l.mint, symbol: l.symbol, wallet: t.trader, usd: v, at: t.timestamp }); }
  if (n) { store.trades = store.trades.slice(-2000); store.seen = store.seen.slice(-800); store.lastSig = rows[rows.length - 1]?.signature || store.lastSig; tradesDirty = true; tradeStore.set(l.pool, store);
    // patch the cached market row with the last trade's price so caps/prices are live between refreshes
    /* ui.197: the keeper's quiet gate reads lastTradeAt from this row. It used to move only for curve coins whose price passed the sanity check, so a
       graduated coin (or a big move) streamed live by LaserStream still looked idle until the next full market refresh, and the keeper skipped it for up
       to SOLANA_KEEPER_SWEEP_MIN. The trade TIME is always true, whatever the price: record it for every coin. */
    try { const newest = rows.reduce((a, t) => Math.max(a, Number(t.timestamp || 0)), 0); const row0 = marketsCache.rows.find(r => r.pool === l.pool); if (row0 && newest > Number(row0.lastTradeAt || 0)) { row0.lastTradeAt = newest; row0.lastTradeSide = rows.find(t => Number(t.timestamp || 0) === newest)?.side || row0.lastTradeSide; } } catch {}
    try { const last = [...rows].reverse().find(t => t.baseAmount > 0 && t.quoteAmount > 0); const row = marketsCache.rows.find(r => r.pool === l.pool); if (last && row && row.quoteUsd > 0 && !row.graduated) { const priceUsd = (last.quoteAmount / last.baseAmount) * row.quoteUsd; if (priceUsd > 0 && Number.isFinite(priceUsd) && priceUsd / (row.priceUsd || priceUsd) < 2 && (row.priceUsd || priceUsd) / priceUsd < 2) { row.priceUsd = priceUsd; row.marketCapUsd = priceUsd * SOLANA_ECON.totalSupply; row.lastTradeAt = Math.max(Number(row.lastTradeAt || 0), Number(last.timestamp || 0)); row.lastTradeSide = last.side; row.live = true; } } } catch {} }
  return n;
}
/** 🟣 The same for a DLMM Pro coin: its launch pool is the one account to watch for its whole life, and a swap is read from what the pool's two reserves gained
 *  and lost (dlmm-engine.mjs tradeOf: a deposit or a claim never reads as a trade). Rows carry the pool's coin balance after them, which names the buy that graduated the coin. */
async function indexDlmmPool(l, store) {
  const conn = solanaConnection(); const E = await import('./dlmm-engine.mjs'); if (store.lastSig === undefined && !store.trades.length) store.firstPass = true;
  const r = await E.tradesSince(l, { until: store.lastSig, limit: 25, conn }); if (!r.count) { store.firstPass = false; tradeStore.set(l.pool, store); return store; }
  const seen = new Set(store.seen || []); const fresh = r.rows.filter(t => !seen.has(t.signature) && !store.trades.some(x => x.signature === t.signature));
  store.trades = [...store.trades, ...fresh].slice(-2000); store.lastSig = r.newest || store.lastSig; if (fresh.length) tradesDirty = true;
  if (fresh.length && !store.firstPass) { const qUsd = marketSnapshot(l.pool)?.quoteUsd || 0; for (const t of fresh.slice(-5)) { const v = t.quoteAmount * qUsd; if (v >= 1) emit({ kind: t.side, pool: l.pool, mint: l.mint, symbol: l.symbol, wallet: t.trader, usd: v, at: t.timestamp }); } } store.firstPass = false;
  if (Date.now() - (store.topAt || 0) > 45_000) { store.topAt = Date.now(); try { const largest = await conn.getTokenLargestAccounts(new PublicKey(l.mint)); store.holders = largest.value.filter(a => Number(a.uiAmount || 0) > 0).length; store.topHolders = largest.value.slice(0, 10).map(a => ({ account: a.address.toBase58(), amount: Number(a.uiAmount || 0) })); } catch {} }
  tradeStore.set(l.pool, store); const latest = fresh.reduce((last, t) => (!last || t.timestamp > last.timestamp ? t : last), null); const row = latest && marketSnapshot(l.pool);
  if (row && latest.timestamp > Number(row.lastTradeAt || 0)) { row.lastTradeAt = latest.timestamp; row.lastTradeSide = latest.side; }
  return store;
}
/** Poll recent signatures on a pool and decode swaps from token balance deltas (quote in/out, base in/out). */
export async function indexPool(l) {
  const conn = solanaConnection(); const store = tradeStore.get(l.pool) || { trades: [], lastSig: undefined, holders: 0 };
  if (l.engine === 'dlmm') return indexDlmmPool(l, store); /* 🟣 */
  const b58 = v => (v && v.toBase58 ? v.toBase58() : String(v || ''));
  // Which account to watch: the curve until graduation, then the DAMM v2 pool (its swaps never touch the DBC pool).
  if (!store.graduated && Date.now() - (store.checkedAt || 0) > 60_000) { store.checkedAt = Date.now(); try { const st = await dbcClient().state.getPool(new PublicKey(l.pool)); const inner = st?.poolState || st; if (Number(inner?.isMigrated || 0) !== 0) { store.graduated = true; store.lastSig = undefined; store.vaults = undefined; } else if (!store.vaults && inner?.baseVault && inner?.quoteVault) store.vaults = { base: b58(inner.baseVault), quote: b58(inner.quoteVault) }; } catch {} }
  // ui.132: when the operator pins another pool (pinDammPool) the watcher moves with it: fresh cursor, first pass silent.
  if (store.graduated && (!store.dammPool || !store.dammVaults || (l.dammPool && store.dammPool !== l.dammPool))) { try { const { dammPool } = await import('./damm.mjs'); const dp = await dammPool(l); if (dp) { if (store.dammPool && store.dammPool !== dp.pool) { store.lastSig = undefined; store.firstPass = true; } store.dammPool = dp.pool; store.vaults = dp.vaults; store.dammVaults = true; } } catch {} }
  const watch = new PublicKey(store.graduated && store.dammPool ? store.dammPool : l.pool); const vaults = store.vaults; const strict = Boolean(store.graduated); if (strict && !store.dammVaults) return store;
  if (store.lastSig === undefined && !store.trades.length) store.firstPass = true; // backfill pass: don't replay history into the live feed
  const sigs = await conn.getSignaturesForAddress(watch, { limit: 25, until: store.lastSig }, 'confirmed'); if (!sigs.length) { store.firstPass = false; tradeStore.set(l.pool, store); return store; }
  const fresh = []; const parsed = async sig => { for (let i = 0; i < 3; i++) { try { return await conn.getParsedTransaction(sig, { maxSupportedTransactionVersion: 255, commitment: 'confirmed' }); } catch (e) { if (!/429|Too many|rate/i.test(String(e?.message || e)) || i === 2) throw e; await sleep(800 * (i + 1)); } } };
  for (const s of sigs.reverse()) { if (s.err) continue; try { const tx = await parsed(s.signature); if (!tx?.meta) continue;
    const pre = tx.meta.preTokenBalances || [], post = tx.meta.postTokenBalances || []; const owner = tx.transaction.message.accountKeys[0]?.pubkey?.toBase58?.() || String(tx.transaction.message.accountKeys[0]?.pubkey || '');
    // Measure by the curve's own vaults (owned by the DBC authority): base vault down = buy, up = sell. Works for
    // routed trades too, where the quote passes through the trader's wallet inside the same transaction (net zero).
    const dec = decodeSwap(l, { keys: tx.transaction.message.accountKeys.map(k => k.pubkey?.toBase58?.() || String(k.pubkey || k)), pre, post, owner, preLamports: tx.meta.preBalances?.[0], postLamports: tx.meta.postBalances?.[0], vaults, strict }); if (!dec) continue; const { baseDelta, quoteDelta } = dec;
    if (baseDelta === 0) continue; const side = baseDelta > 0 ? 'buy' : 'sell';
    if ((store.seen || []).includes(s.signature)) continue; fresh.push({ signature: s.signature, timestamp: Number(s.blockTime || tx.blockTime || 0), side, trader: owner, baseAmount: Math.abs(baseDelta), quoteAmount: Math.abs(quoteDelta) }); } catch {} }
  store.trades = [...store.trades, ...fresh].slice(-2000); store.lastSig = sigs[sigs.length - 1]?.signature || store.lastSig; if (fresh.length) tradesDirty = true;
  if (fresh.length && store.lastSig !== undefined && !store.firstPass) { const qUsd = marketSnapshot(l.pool)?.quoteUsd || 0; for (const t of fresh.slice(-5)) { const v = t.quoteAmount * qUsd; if (v >= 1) emit({ kind: t.side, pool: l.pool, mint: l.mint, symbol: l.symbol, wallet: t.trader, usd: v, at: t.timestamp }); } } store.firstPass = false;
  if (Date.now() - (store.topAt || 0) > 45_000) { store.topAt = Date.now(); try { const largest = await conn.getTokenLargestAccounts(new PublicKey(l.mint)); store.holders = largest.value.filter(a => Number(a.uiAmount || 0) > 0).length; store.topHolders = largest.value.slice(0, 10).map(a => ({ account: a.address.toBase58(), amount: Number(a.uiAmount || 0) })); } catch {} }
  tradeStore.set(l.pool, store);
  // Keep the keeper's activity gate current without invalidating the entire market list.
  const latest = fresh.reduce((last, t) => !last || t.timestamp > last.timestamp ? t : last, null);
  const row = latest && marketSnapshot(l.pool);
  if (row && latest.timestamp > Number(row.lastTradeAt || 0)) { row.lastTradeAt = latest.timestamp; row.lastTradeSide = latest.side; }
  return store;
}
let indexerGeneration = 0;
export async function runIndexerOnce() { if (indexerGeneration === 0) { loadTrades(); indexerGeneration = 1; } for (const l of listLaunches().filter(x => !x.stopped).slice(0, 100)) { try { await indexPool(l); } catch {} } }
export function poolTrades(pool) { loadTrades(); const t = tradeStore.get(pool) || { trades: [], holders: 0, topHolders: [] }; return { trades: [...t.trades].reverse().slice(0, 200), holders: t.holders, topHolders: t.topHolders || [] }; }
export function candlesFor(pool, intervalSeconds = 300, limit = 200, quoteUsd = 1) {
  const t = tradeStore.get(pool); if (!t) return []; const buckets = new Map();
  /* 0️⃣ a trade is priced from the vaults' balances, and a swap of the creation block that paid 90% reads there as ten times the price (a sale as a tenth of it): the first
     candle would open on a spike and the day would read -90%. Those swaps are priced from the coin's Block 0 record instead (what reached the curve over the tokens). In the
     seconds before a Block 0 coin's record is read, the trades up to the moment the launch was recorded are left out of the chart rather than drawn at the wrong price
     (only while that record is on its way: block0Waiting). */
  const l = listLaunches().find(x => x.pool === pool); const b0 = l?.block0?.on && l.block0.rows?.length ? block0Prices(l, SOLANA_ECON.baseDecimals) : null; /* only on a coin that carries the fee: every other coin's chart is drawn exactly as before */ const hold = l?.block0?.on && !l.block0.slot && block0Waiting(l) ? (l.engine === 'dlmm' ? Number(l.dlmm?.opensAt || 0) + 2 /* 🟣 the block that paid 90% is the opening block */ : Number(l.createdAt || 0)) : 0;
  for (const x of t.trades) { if (!x.baseAmount || !x.quoteAmount) continue; if (hold && x.timestamp <= hold) continue; const price = (b0?.get(x.signature) ?? x.quoteAmount / x.baseAmount) * quoteUsd; const b = Math.floor(x.timestamp / intervalSeconds) * intervalSeconds; const c = buckets.get(b) || { time: b, open: price, high: price, low: price, close: price, volume: 0 }; c.high = Math.max(c.high, price); c.low = Math.min(c.low, price); c.close = price; c.volume += x.quoteAmount * quoteUsd; buckets.set(b, c); }
  return [...buckets.values()].sort((a, b) => a.time - b.time).slice(-limit);
}
/** Full-history candles from GeckoTerminal (free, indexes Meteora DBC + DAMM v2). interval in seconds. Cached 60 s per pool/interval. */
const geckoCache = new Map();
export async function geckoCandles(poolAddress, intervalSeconds = 300, limit = 300) {
  const tf = intervalSeconds >= 86400 ? ['day', 1] : intervalSeconds >= 3600 ? ['hour', Math.max(1, Math.round(intervalSeconds / 3600))] : ['minute', Math.max(1, Math.round(intervalSeconds / 60))];
  const agg = tf[0] === 'minute' ? [1, 5, 15].reduce((a, b) => (Math.abs(b - tf[1]) < Math.abs(a - tf[1]) ? b : a)) : tf[0] === 'hour' ? [1, 4, 12].reduce((a, b) => (Math.abs(b - tf[1]) < Math.abs(a - tf[1]) ? b : a)) : 1;
  const key = `${poolAddress}:${tf[0]}:${agg}`; const hit = geckoCache.get(key); if (hit && Date.now() - hit.at < 60_000) return hit.v;
  let v = null;
  try { const r = await fetch(`https://api.geckoterminal.com/api/v2/networks/solana/pools/${poolAddress}/ohlcv/${tf[0]}?aggregate=${agg}&limit=${Math.min(1000, limit)}&currency=usd`, { headers: { accept: 'application/json;version=20230302' } });
    if (r.ok) { const j = await r.json(); const list = j?.data?.attributes?.ohlcv_list; if (Array.isArray(list) && list.length) v = list.map(([t, o, h, l, c, vol]) => ({ time: Number(t), open: Number(o), high: Number(h), low: Number(l), close: Number(c), volume: Number(vol) })).sort((a, b) => a.time - b.time); } }
  catch {}
  geckoCache.set(key, { at: Date.now(), v }); return v;
}
/** 24 hourly closes (USD) for the last day, for sparklines. */
export function spark24h(pool) { const c = candlesFor(pool, 3600, 24); return c.map(x => Number(x.close.toFixed(10))); }

/** Description + social links from the token's metadata JSON (ipfs:// or https). Cached on the launch record after first read. */
const metaInflight = new Map();
export async function metadataFor(l) {
  if (l.links && l.description !== undefined) return { description: l.description, links: l.links };
  if (!l.uri) return { description: '', links: {} };
  if (metaInflight.has(l.pool)) return metaInflight.get(l.pool);
  const p = (async () => {
    let j = null; const key = String(l.uri).match(/^ipfs:\/\/(?:ipfs\/)?(.+)$/)?.[1];
    const urls = key ? [`${String(process.env.PINATA_PUBLIC_GATEWAY_URL || 'https://gateway.pinata.cloud/ipfs').replace(/\/+$/, '')}/${key}`, `https://ipfs.io/ipfs/${key}`, `https://dweb.link/ipfs/${key}`] : [l.uri];
    for (const u of urls) { try { const r = await fetch(u, { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(8000) }); if (r.ok) { j = await r.json(); break; } } catch {} }
    const pick = (...vals) => vals.map(v => String(v || '').trim()).find(v => /^https?:\/\//i.test(v) || /^@?[\w.]{2,}$/.test(v)) || '';
    const norm = (v, base) => (!v ? '' : /^https?:\/\//i.test(v) ? v : `${base}${v.replace(/^@/, '')}`);
    const links = j ? { website: pick(j.website, j.extensions?.website, j.properties?.website, j.external_url), x: norm(pick(j.x, j.twitter, j.extensions?.twitter, j.extensions?.x, j.properties?.twitter), 'https://x.com/'), telegram: norm(pick(j.telegram, j.extensions?.telegram, j.properties?.telegram), 'https://t.me/'), discord: pick(j.discord, j.extensions?.discord) } : {};
    const description = String(j?.description || '').slice(0, 1000); const image = String(j?.image || '');
    const all = listLaunches(); const row = all.find(x => x.pool === l.pool); if (row) { row.links = links; row.description = description; if (!row.image && image) row.image = image; saveLaunches(all); } l.links = links; l.description = description; if (!l.image && image) l.image = image;
    return { description, links };
  })().finally(() => metaInflight.delete(l.pool));
  metaInflight.set(l.pool, p); return p;
}
/** Instructions for a DBC buy (for single-transaction routing). */
export async function buyInstructions({ owner, pool, amountIn, slippageBps = 300, config, referral = '', minimumAmountOut = '' }) {
  const q = await quoteSwap({ pool, amountIn, swapBaseForQuote: false, slippageBps, config, owner });
  if (q.guard?.over) throw new Error(`Curve Guard: this buy would put you over the cap of ${q.guard.maxBps / 100}% of the supply per wallet while the coin is on its curve`);
  const ref = await referralAccountFor(referral, owner, (await poolState(pool, config)).quoteMint).catch(e => { if (emergencyEnabled()) throw e; return null; });
  const minOut = minimumAmountOut && BigInt(minimumAmountOut) > BigInt(q.minimumAmountOut) ? String(BigInt(minimumAmountOut)) : q.minimumAmountOut; /* 🧭 ui.302: the router hands the page's own minimum; the curve is told the higher of the two, never less than its own */
  const tx = await buildCurveSwapTx({ owner, pool, amountIn, minimumAmountOut: minOut, swapBaseForQuote: false, referralTokenAccount: ref ? ref.ata : null, fill: q.fill });
  return { instructions: [...(ref?.createIx ? [ref.createIx] : []), ...tx.instructions], alts: [], signers: [], expectedOut: q.amountOut, minimumAmountOut: minOut, referral: ref && !ref.cashback ? ref.wallet : '', cashback: ref?.cashback ? { raw: q.fee.referral, wallet: owner } : null, fill: q.fill };
}

/** Fee view for a Meteora DBC pool: partner (platform) fees accrue in the pool; the keeper claims them and routes 80% by the
 *  pool's module. No on-chain creator share (creatorTradingFeePercentage = 0). */
const feesCache = new Map();
export async function dbcPoolFees(l) {
  const hit = feesCache.get(l.pool); if (hit && Date.now() - hit.at < 10_000) return hit.v;
  const v = await dbcPoolFeesUncached(l); feesCache.set(l.pool, { at: Date.now(), v }); return v;
}
async function dbcPoolFeesUncached(l) {
  const dec = l.quoteDecimals || 9; const usd = await jupiterUsdPrice(l.quoteMint); const onDlmm = l.engine === 'dlmm'; /* 🟣 the same view from the launch pool: what its positions can claim stands where the partner bucket stood */ const st = onDlmm ? (await poolState(l.pool, l.config, { maxAgeMs: 5_000 })).raw.st : await dbcClient().state.getPool(new PublicKey(l.pool)); const inner = st?.poolState || st;
  const migrated = Number(inner?.isMigrated || 0) !== 0; let dammPending = 0, dammPoolAddr = l.dammPool || '';
  if (migrated && !onDlmm) { try { const { dammPendingFees } = await import('./damm.mjs'); const f = await dammPendingFees(l); dammPending = f.quote; dammPoolAddr = f.pool || dammPoolAddr; } catch {} }
  const partnerQuote = (migrated && !onDlmm ? 0 : Number(inner?.partnerQuoteFee?.toString?.() || 0) / 10 ** dec) + dammPending; const protocolQuote = Number(inner?.protocolQuoteFee?.toString?.() || 0) / 10 ** dec;
  const payouts = payoutsForPool(l.pool, { limit: 100 });
  // All-time figures come from the totals ledger (the payout list is capped); what reached the CREATOR is read from the creator
  // wallet's own ledger, so holder rounds / burns / lotto pots on the same pool are never mistaken for creator income.
  let T = {}; try { T = allTimeTotals().byPool?.[l.pool] || {}; } catch {}
  const claimed = Number(T.claimedQuote || 0) || payouts.reduce((a, x) => a + Number(x.claimed || 0), 0); const claimedUsd = Number(T.claimedUsd || 0) || claimed * usd;
  let paid = 0, paidUsdHist = 0; try { const { walletPayouts, walletEntries } = await import('./ledger.mjs'); for (const r of walletEntries(walletPayouts(l.creatorWallet))) if (r.pool === l.pool && r.unit !== 'base') { paid += Number(r.amount || 0); paidUsdHist += Number(r.usd || 0) || Number(r.amount || 0) * usd; } } catch {}
  const routedUsd = Math.max(0, Number(T.paidUsd || 0) - paidUsdHist);
  let modeState = {}; try { const { modeStats } = await import('./modes.mjs'); modeState = modeStats(l.pool, l.mode, l); } catch {}
  const share = l.mode === 'basket' ? 0 : shareBpsFor(l) / 10_000; /* the coin's own routed share (32% of the tax on Keep it, 48% on a holder module); a Stock Basket coin has NO creator side: its routed share is the holders' pot */ const basketBps = Number(process.env.SOLANA_BASKET_HOLDERS_BPS || 9500);
  const routedPending = Number(modeState.pendingRaw || 0) / 10 ** dec; const creatorPending = partnerQuote * share + routedPending;
  return { engine: 'dbc', pool: l.pool, dammPool: dammPoolAddr, graduated: migrated, feeSource: migrated ? 'damm-v2-locked-lp' : 'curve', dammFeeBps: Number(l.dammFeeBps) > 0 ? Number(l.dammFeeBps) : SOLANA_ECON.dammFeeBps, quoteTicker: l.quoteTicker, quoteDecimals: dec, quoteUsd: usd, taxBps: migrated ? SOLANA_ECON.dammFeeBps : (l.feeBps || 200), creatorOnChainBps: 0,
    platformAccrued: partnerQuote, platformAccruedUsd: partnerQuote * usd, protocolAccrued: protocolQuote, claimedByPlatform: claimed, claimedUsd, creatorSideUsd: claimedUsd * share, creatorSideBps: shareBpsFor(l), creatorSidePct: sharePctFor(l), ...(l.mode === 'basket' ? { potSideUsd: claimedUsd * basketBps / 10_000, potSideBps: basketBps } : {}), routedUsd,
    creatorPendingFromPlatform: creatorPending, creatorPendingFromPlatformUsd: creatorPending * usd, paidToCreator: paid, paidToCreatorUsd: paidUsdHist,
    raised: Number(inner?.quoteReserve?.toString?.() || 0) / 10 ** dec, target: Number(l.migrationThreshold || 0), status: Number(inner?.isMigrated || 0), payouts: payouts.slice(0, 30), ...(onDlmm ? { engine: 'dlmm', dammPool: '', feeSource: migrated ? 'dlmm-pro-locked-liquidity' : 'dlmm-pro-curve', taxBps: l.feeBps || 200, dammFeeBps: l.feeBps || 200 } : {}) };
}
