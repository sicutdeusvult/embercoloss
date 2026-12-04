// 🪙 ui.321 · Any Solana token for agents. The PayBox plugin's second half: where agent-launch.mjs covers Ember's own coins, this
// module lets an agent BUY, SELL and SWAP any Solana token (Jupiter routes it: Raydium, Meteora, Orca, PumpSwap, the pump.fun
// curve, Token-2022 mints), SEND any token or SOL to an address or a .sns name (SNS, the 2026 form of .sol), RECEIVE (the address, the
// Solana Pay link), read a
// wallet's BALANCES and its recent HISTORY, and RESEARCH a token before touching it (program, extensions, authorities, holders,
// liquidity, Jupiter's audit and organic score, DexScreener's pair) with plain-language warnings. Every transaction is unsigned
// and built for the user's wallet; PayBox refreshes the blockhash, simulates, shows, signs and broadcasts. No key lives here.
//
// Resolution: a token is a mint, or a ticker. Tickers resolve in this order: SOL/USDC/USDT, Ember's pair registry (xStocks, JUP…),
// Ember's own coins, then Jupiter's token search (exact symbol, the deepest liquidity wins; a tie or a near miss is refused with the
// candidates listed, so the agent asks the user for the mint instead of guessing). Amounts are human decimals in and out.
//
// Env (all optional):  AGENT_SWAP_FEE_BPS       Ember's cut on any-token swaps through Jupiter's platform fee (0 = none)
//                      AGENT_SWAP_FEE_WALLET    the wallet that receives it, on the SOL / USDC / USDT side of the swap (its WSOL and USDC token accounts must exist)
//                      AGENT_HISTORY_LIMIT      how many recent transactions a history read parses (10)
import { PublicKey, SystemProgram, Transaction, TransactionInstruction, LAMPORTS_PER_SOL } from '@solana/web3.js';
import { TOKEN_PROGRAM_ID, TOKEN_2022_PROGRAM_ID, getAssociatedTokenAddressSync, createAssociatedTokenAccountIdempotentInstruction, createTransferCheckedInstruction, createTransferCheckedWithTransferHookInstruction, unpackMint, getExtensionTypes, ExtensionType, getTransferFeeConfig, getEpochFee, calculateFee, getTransferHook, getPermanentDelegate, getNonTransferable, getDefaultAccountState, AccountState } from '@solana/spl-token';
import { toRaw, fromRaw, clampSlippage, AGENT, WSOL, USDC, PLACEHOLDER_BLOCKHASH, MEMO_PROGRAM, demoAnyTradeRef } from './agent-launch.mjs';

const USDT = 'Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB'; // Tether's mainnet mint (the address that stood here ended in ...McCdmzSbHuYw, which is not a mint)
export const WELL_KNOWN = {
  SOL: { mint: WSOL, symbol: 'SOL', name: 'Solana', decimals: 9, program: 'spl', verified: true },
  USDC: { mint: USDC, symbol: 'USDC', name: 'USD Coin', decimals: 6, program: 'spl', verified: true },
  USDT: { mint: USDT, symbol: 'USDT', name: 'Tether USD', decimals: 6, program: 'spl', verified: true },
};
const n = v => { const x = Number(v); return Number.isFinite(x) ? x : 0; };
const isPubkey = s => { try { new PublicKey(String(s)); return /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(String(s)); } catch { return false; } };
const isSolName = s => /^(?:[a-z0-9_-]{1,63}\.)?[a-z0-9_-]{1,63}\.(sol|sns)$/i.test(String(s || '').trim()); /* SNS names (.sns, and .sol during the 2026 transition), one subdomain level at most */
export const pageOf = mint => `https://jup.ag/tokens/${mint}`;
const dexPage = mint => `https://dexscreener.com/solana/${mint}`;
const site = () => AGENT.site();
const timeout = (p, ms, what) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error(`${what} took over ${ms / 1000} s`)), ms))]);

// ---------------------------------------------------------------- the dependencies, swappable for tests (the demo and the smoke inject fakes)
export const _deps = {
  dbc: () => import('./dbc.mjs'),
  /** Jupiter's token search (Token API v2): an array of tokens with id, symbol, name, decimals, tokenProgram, liquidity, mcap, usdPrice, audit, organicScore… */
  jupSearch: async q => { const D = await _deps.dbc(); const r = await D.jupFetch(`/tokens/v2/search?query=${encodeURIComponent(q)}`); return Array.isArray(r) ? r : Array.isArray(r?.tokens) ? r.tokens : []; },
  /** Jupiter Shield (Ultra API): token warnings per mint, the same key. { warnings: { [mint]: [{ type, message, severity }] } }. */
  jupShield: async mint => { const D = await _deps.dbc(); const r = await D.jupFetch(`/ultra/v1/shield?mints=${mint}`, {}, 2); const list = r?.warnings?.[mint]; return Array.isArray(list) ? list.map(w => ({ type: String(w.type || ''), message: String(w.message || ''), severity: String(w.severity || 'info') })) : []; },
  dexscreener: async mint => { try { const r = await fetch(`https://api.dexscreener.com/latest/dex/tokens/${mint}`, { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(4000) }); return r.ok ? await r.json() : null; } catch { return null; } },
  /** SNS resolution with the official SDK (@bonfida/spl-name-service 4) over our own RPC, nothing third-party: the EFFECTIVE owner of a name, i.e. the holder of a tokenized
   *  domain's NFT, else a valid SOL record (V2 then V1), else the registry owner; a program-owned registry owner is refused (allowPda false). `.sol` follows the SDK's
   *  transition rule: SNS-backed until finalized slot 452,825,395, rejected after it until SRS-backed .sol resolution ships. '' when the name is not registered; the
   *  SDK's other refusals throw with a `type` (UnsupportedTld, PdaOwnerNotAllowed, CouldNotFindNftOwner…). */
  sns: async name => { const [{ resolve }, D] = await Promise.all([import('@bonfida/spl-name-service/domain'), _deps.dbc()]); try { return (await timeout(resolve(D.solanaConnection(), String(name).toLowerCase(), { allowPda: false }), 4500, 'the name read')).toBase58(); } catch (e) { if (e?.type === 'DomainDoesNotExist') return ''; throw e; } },
  now: () => Math.floor(Date.now() / 1000),
};

// ---------------------------------------------------------------- Ember's own registries, read lazily (the demo passes its own)
async function registries(ctx = {}) {
  if (ctx.quotes || ctx.launches) return { quotes: ctx.quotes || [], launches: ctx.launches || [] };
  const D = await _deps.dbc(); let quotes = [], launches = [];
  try { quotes = D.loadQuoteRegistry().quotes || []; } catch {} try { launches = D.listLaunchesAll ? D.listLaunchesAll() : D.listLaunches(); } catch {}
  return { quotes, launches };
}
const emberCoinOf = (launches, mint) => { const l = launches.find(x => x.mint === mint); return l ? { pool: l.pool, page: `${site()}/t/${l.mint}`, symbol: l.symbol, name: l.name } : null; };

// ---------------------------------------------------------------- resolution: a ticker or a mint → one token, or a refusal that lists the candidates
/** The Jupiter search row as the plugin reads it. */
function fromJup(t) {
  const mint = String(t.id || t.address || ''); const program = String(t.tokenProgram || '').includes('zQdY') ? 'token2022' : 'spl'; /* TokenzQdB… is Token-2022 */
  const a = t.audit || {};
  return {
    mint, symbol: String(t.symbol || '').slice(0, 20), name: String(t.name || '').slice(0, 60), decimals: n(t.decimals), program, icon: String(t.icon || t.logoURI || ''), verified: Boolean(t.isVerified || (t.tags || []).includes('verified')),
    priceUsd: n(t.usdPrice), mcapUsd: n(t.mcap || t.marketCap), fdvUsd: n(t.fdv), liquidityUsd: n(t.liquidity), holders: n(t.holderCount), organicScore: n(t.organicScore), organicLabel: String(t.organicScoreLabel || ''),
    audit: { mintAuthorityDisabled: a.mintAuthorityDisabled ?? null, freezeAuthorityDisabled: a.freezeAuthorityDisabled ?? null, topHoldersPct: a.topHoldersPercentage != null ? n(a.topHoldersPercentage) : null, devBalancePct: a.devBalancePercentage != null ? n(a.devBalancePercentage) : null },
    launchpad: String(t.launchpad || ''), bondingCurvePct: t.bondingCurve != null ? n(t.bondingCurve) : null, graduatedPool: String(t.graduatedPool || ''), graduatedAt: String(t.graduatedAt || ''),
    stats24h: t.stats24h ? { priceChangePct: n(t.stats24h.priceChange), volumeUsd: n(t.stats24h.buyVolume) + n(t.stats24h.sellVolume), buys: n(t.stats24h.numBuys), sells: n(t.stats24h.numSells), traders: n(t.stats24h.numTraders) } : null,
    tags: Array.isArray(t.tags) ? t.tags.slice(0, 8) : [], source: 'jupiter',
  };
}
/** Resolve `q` (a mint, SOL/USDC/USDT, an Ember pair ticker, an Ember coin symbol, or any symbol Jupiter knows) to one token. Throws with candidates when it cannot choose. */
export async function resolveToken(q, ctx = {}) {
  const s = String(q || '').trim(); if (!s) throw new Error('token: pass a mint address or a ticker (SOL, USDC, RAY, …)');
  const { quotes, launches } = await registries(ctx);
  if (isPubkey(s)) {
    const wk = Object.values(WELL_KNOWN).find(w => w.mint === s); if (wk) return { ...wk, ember: null, page: pageOf(s) };
    const l = launches.find(x => x.mint === s); const pq = quotes.find(x => x.mint === s);
    let j = null, searchDown = ''; try { j = (await timeout(_deps.jupSearch(s), 3500, 'the token search')).map(fromJup).find(t => t.mint === s) || null; } catch (e) { searchDown = String(e?.message || e).slice(0, 60); }
    if (j) return { ...j, ember: emberCoinOf(launches, s), page: l ? `${site()}/t/${s}` : pageOf(s) };
    if (l) return { mint: s, symbol: l.symbol, name: l.name, decimals: 6, program: 'spl', verified: false, ember: emberCoinOf(launches, s), page: `${site()}/t/${s}`, source: 'ember' };
    if (pq) return { mint: s, symbol: pq.ticker, name: pq.name || pq.ticker, decimals: n(pq.decimals), program: 'spl', verified: true, ember: null, page: pageOf(s), source: 'ember-pair' };
    const sheet = await onChainMint(s).catch(() => null); if (!sheet) throw new Error(`${s} is not a token mint on Solana mainnet (no mint account)`);
    return { mint: s, symbol: s.slice(0, 4) + '…', name: 'unknown token', decimals: sheet.decimals, program: sheet.program, verified: false, ember: null, page: pageOf(s), source: 'chain', warnings: [searchDown ? `Jupiter's token search did not answer (${searchDown}): name, price and audit are missing; try again` : 'Jupiter does not list this mint: it may have no market at all'] };
  }
  const U = s.toUpperCase().replace(/^\$/, '');
  if (WELL_KNOWN[U]) return { ...WELL_KNOWN[U], ember: null, page: pageOf(WELL_KNOWN[U].mint) };
  const pq = quotes.find(x => String(x.ticker || '').toUpperCase() === U && x.enabled !== false && !x.retired); if (pq) return { mint: pq.mint, symbol: pq.ticker, name: pq.name || pq.ticker, decimals: n(pq.decimals), program: 'spl', verified: true, ember: null, page: pageOf(pq.mint), source: 'ember-pair' };
  const l = launches.find(x => String(x.symbol || '').toUpperCase() === U); if (l) return { mint: l.mint, symbol: l.symbol, name: l.name, decimals: 6, program: 'spl', verified: false, ember: emberCoinOf(launches, l.mint), page: `${site()}/t/${l.mint}`, source: 'ember' };
  let rows = []; try { rows = (await timeout(_deps.jupSearch(s), 3500, 'the token search')).map(fromJup); } catch (e) { throw new Error(`token search failed (${String(e?.message || e).slice(0, 80)}); pass the mint address`); }
  const exact = rows.filter(t => t.symbol.toUpperCase() === U).sort((a, b) => b.liquidityUsd - a.liquidityUsd || b.mcapUsd - a.mcapUsd);
  const list = (xs, k = 5) => xs.slice(0, k).map(t => `${t.symbol} (${t.name}) ${t.mint}${t.liquidityUsd ? ` · liq $${Math.round(t.liquidityUsd).toLocaleString('en-US')}` : ''}${t.verified ? ' · verified' : ''}`).join('; ');
  if (!exact.length) throw new Error(rows.length ? `no token is called ${U} exactly; closest: ${list(rows)}. Pass the mint address.` : `no token called ${U} on Jupiter; pass the mint address`);
  const [best, second] = exact; const clear = best.verified && !second?.verified || !second || (best.liquidityUsd > 0 && best.liquidityUsd >= 10 * (second.liquidityUsd || 0));
  if (!clear) throw new Error(`${U} is ambiguous: ${list(exact)}. Pass the mint address of the one you mean.`);
  return { ...best, ember: emberCoinOf(launches, best.mint), page: pageOf(best.mint) };
}

// ---------------------------------------------------------------- on chain: the mint, its program, its extensions, its holders
const chainCache = new Map();
/** What the mint account says: program, decimals, supply, authorities and the Token-2022 extensions that change a transfer. Cached 5 min. */
export async function onChainMint(mint) {
  const hit = chainCache.get(mint); if (hit && Date.now() - hit.at < 300_000) return hit.value;
  const D = await _deps.dbc(); const conn = D.solanaConnection(); const pk = new PublicKey(mint);
  const info = await timeout(conn.getAccountInfo(pk), 3000, 'the mint read'); if (!info) throw new Error('no mint account');
  const program = info.owner.equals(TOKEN_2022_PROGRAM_ID) ? 'token2022' : info.owner.equals(TOKEN_PROGRAM_ID) ? 'spl' : 'other';
  if (program === 'other') throw new Error(`${mint} is not a token mint (owned by ${info.owner.toBase58()})`);
  const m = unpackMint(pk, info, info.owner);
  const ext = program === 'token2022' ? getExtensionTypes(m.tlvData).map(e => ExtensionType[e] || String(e)) : [];
  let transferFee = null, hook = '', permanentDelegate = '', nonTransferable = false, frozenByDefault = false;
  if (program === 'token2022') {
    const tf = getTransferFeeConfig(m); if (tf) { const f = getEpochFee(tf, BigInt(await timeout(conn.getEpochInfo(), 2500, 'the epoch read').then(e => e.epoch))); transferFee = { bps: Number(f.transferFeeBasisPoints), maxFee: f.maximumFee.toString() }; }
    hook = getTransferHook(m)?.programId?.toBase58?.() || ''; if (hook === PublicKey.default.toBase58()) hook = '';
    permanentDelegate = getPermanentDelegate(m)?.delegate?.toBase58?.() || ''; if (permanentDelegate === PublicKey.default.toBase58()) permanentDelegate = '';
    nonTransferable = Boolean(getNonTransferable(m)); const das = getDefaultAccountState(m); frozenByDefault = Boolean(das && das.state === AccountState.Frozen);
  }
  const value = { mint, program, decimals: m.decimals, supply: m.supply.toString(), mintAuthority: m.mintAuthority?.toBase58?.() || '', freezeAuthority: m.freezeAuthority?.toBase58?.() || '', extensions: ext, transferFee, hook, permanentDelegate, nonTransferable, frozenByDefault };
  chainCache.set(mint, { at: Date.now(), value }); return value;
}
/** USD prices for many mints in one Price V3 call through the keyed Jupiter client (50 ids a call; a token without a reliable price is simply absent). Bounded: a slow answer means no prices, never a failed read. */
export async function pricesFor(mints) {
  const D = await _deps.dbc(); const out = new Map(); const list = [...new Set(mints)];
  for (let i = 0; i < list.length; i += 50) { const chunk = list.slice(i, i + 50); try { const r = await timeout(D.jupFetch(`/price/v3?ids=${chunk.join(',')}`, {}, 2), 3500, 'the prices'); for (const m of chunk) { const p = n(r?.[m]?.usdPrice ?? r?.data?.[m]?.price); if (p > 0) out.set(m, p); } } catch {} }
  return out;
}
/** Symbols and names for many mints in one Tokens V2 search (comma-separated mints, at most 100). Bounded the same way. */
export async function namesFor(mints) {
  const out = new Map(); const list = [...new Set(mints)].filter(isPubkey); if (!list.length) return out;
  for (let i = 0; i < list.length; i += 100) { const chunk = list.slice(i, i + 100); try { const rows = await timeout(_deps.jupSearch(chunk.join(',')), 3500, 'the token names'); for (const t of rows.map(fromJup)) if (chunk.includes(t.mint)) out.set(t.mint, t); } catch {} }
  return out;
}
/** The twenty largest token accounts as a share of supply (the launchpad's curve and burn addresses included: the caller labels them). */
export async function largestAccounts(mint) { const D = await _deps.dbc(); const conn = D.solanaConnection(); const r = await timeout(conn.getTokenLargestAccounts(new PublicKey(mint)), 3000, 'the holders read'); return (r?.value || []).map(v => ({ address: v.address.toBase58(), amount: String(v.amount) })); }
export function holdersShare(list, supply, decimals) {
  const total = BigInt(supply || '0') || 1n;
  const rows = list.map(v => ({ account: v.address, amount: fromRaw(v.amount, decimals), pct: Math.round(Number(BigInt(v.amount) * 100_000n / total) / 1000 * 100) / 100 }));
  return { top: rows.slice(0, 10), top10Pct: Math.round(rows.slice(0, 10).reduce((s, x) => s + x.pct, 0) * 100) / 100, top20Pct: Math.round(rows.reduce((s, x) => s + x.pct, 0) * 100) / 100 };
}
export async function largestHolders(mint, supply, decimals) { return holdersShare(await largestAccounts(mint), supply, decimals); }

// ---------------------------------------------------------------- the research sheet: everything an agent should read before a buy
const BURN_ADDRESSES = new Set(['1nc1nerator11111111111111111111111111111111', '11111111111111111111111111111111']);
/** The four reads that need only the mint, side by side and each cut off on its own: they finish in the time of the slowest, never their sum (the plugin has six seconds). */
const mintReads = mint => Promise.allSettled([timeout(onChainMint(mint), 3000, 'the mint read'), largestAccounts(mint), timeout(_deps.dexscreener(mint), 2500, 'DexScreener'), timeout(_deps.jupShield(mint), 2500, 'Jupiter Shield')]);
export async function tokenSheet(q, ctx = {}) {
  const s0 = String(q || '').trim(); const early = isPubkey(s0) ? mintReads(s0) : null; /* a mint needs no search before the chain is read: both run at once */
  const t = await resolveToken(q, ctx); const warnings = [...(t.warnings || [])]; const notes = [];
  const [chainR, largestR, dexR, shieldR] = await (early || mintReads(t.mint));
  const chain = chainR.status === 'fulfilled' ? chainR.value : null; if (!chain) warnings.push(`the mint could not be read on chain (${String(chainR.reason?.message || chainR.reason).slice(0, 80)})`);
  const holders = chain && largestR.status === 'fulfilled' ? holdersShare(largestR.value, chain.supply, chain.decimals) : null;
  let dex = null; try { const d = dexR.status === 'fulfilled' ? dexR.value : null; const pairs = (d?.pairs || []).filter(p => p.chainId === 'solana').sort((a, b) => n(b.liquidity?.usd) - n(a.liquidity?.usd)); const p = pairs[0]; if (p) dex = { dex: String(p.dexId || ''), pair: String(p.pairAddress || ''), quote: String(p.quoteToken?.symbol || ''), priceUsd: n(p.priceUsd), liquidityUsd: n(p.liquidity?.usd), volume24hUsd: n(p.volume?.h24), txns24h: n(p.txns?.h24?.buys) + n(p.txns?.h24?.sells), priceChange24hPct: n(p.priceChange?.h24), createdAt: p.pairCreatedAt ? Math.floor(n(p.pairCreatedAt) / 1000) : 0, url: String(p.url || dexPage(t.mint)), pairs: pairs.length }; } catch {}
  const shield = shieldR.status === 'fulfilled' && Array.isArray(shieldR.value) ? shieldR.value : [];
  const decimals = chain?.decimals ?? t.decimals; const priceUsd = t.priceUsd || dex?.priceUsd || 0; const liquidityUsd = Math.max(t.liquidityUsd || 0, dex?.liquidityUsd || 0);
  if (chain?.program === 'token2022') notes.push(`Token-2022 mint${chain.extensions.length ? ` with ${chain.extensions.join(', ')}` : ''}`);
  if (chain?.transferFee?.bps) warnings.push(`every transfer (and every swap leg) loses ${chain.transferFee.bps / 100}% to the token's transfer fee: the receiver gets that much less`);
  if (chain?.hook) warnings.push(`transfers run a transfer-hook program (${chain.hook.slice(0, 8)}…): the hook may refuse some transfers`);
  if (chain?.permanentDelegate) warnings.push(`a permanent delegate (${chain.permanentDelegate.slice(0, 8)}…) can move or burn these tokens from any wallet`);
  if (chain?.nonTransferable) warnings.push('non-transferable: the token cannot be sent or sold');
  if (chain?.frozenByDefault) warnings.push('new token accounts start frozen: the issuer must thaw yours before you can move the token');
  if (chain && chain.freezeAuthority) warnings.push(`a freeze authority is live (${chain.freezeAuthority.slice(0, 8)}…): the issuer can freeze any wallet's balance`);
  if (chain && chain.mintAuthority) warnings.push(`a mint authority is live (${chain.mintAuthority.slice(0, 8)}…): more supply can be minted`);
  if (holders && holders.top10Pct >= 50) warnings.push(`the ten largest accounts hold ${holders.top10Pct}% of the supply (a pool or a curve may be among them)`);
  if (!liquidityUsd && !t.ember) warnings.push('no liquidity found on Jupiter or DexScreener: a buy may have no route, a sell no exit');
  else if (liquidityUsd && liquidityUsd < 10_000) warnings.push(`thin liquidity ($${Math.round(liquidityUsd).toLocaleString('en-US')}): expect price impact; keep sizes small`);
  if (t.bondingCurvePct != null && t.bondingCurvePct < 100 && !t.graduatedPool) notes.push(`still on its launchpad curve (${t.bondingCurvePct}% filled${t.launchpad ? `, ${t.launchpad}` : ''})`);
  if (t.ember) notes.push(`an Ember coin: ${t.ember.page} (ember_coin has its module and fees)`);
  if (t.organicLabel) notes.push(`Jupiter organic score ${t.organicScore} (${t.organicLabel})`);
  if (t.verified) notes.push('verified on Jupiter');
  for (const w of shield) { /* a Shield warning that says what the chain read already said (freeze authority, transfer fee…) is not repeated */
    if (!w.message) continue; const sev = w.severity.toLowerCase(); const line = `${w.message}${w.type ? ` (${w.type})` : ''}`;
    const stems = w.type.toLowerCase().split(/[^a-z]+/).filter(x => x.length > 3 && !['token', 'tokens', 'with', 'from'].includes(x)).map(x => x.replace(/s$/, '')); const said = stems.length > 0 && warnings.some(x => stems.every(k => x.toLowerCase().includes(k)));
    if (said) continue; if (sev === 'critical' || sev === 'warning') warnings.push(`Jupiter Shield: ${line}`); else notes.push(`Jupiter Shield: ${line}`); }
  const holderRows = holders ? holders.top.map(h => ({ ...h, label: BURN_ADDRESSES.has(h.account) ? 'burn' : '' })) : [];
  return {
    token: { mint: t.mint, symbol: t.symbol, name: t.name, decimals, program: chain?.program || t.program, icon: t.icon || '', verified: Boolean(t.verified), page: t.page, dexscreener: dexPage(t.mint), ember: t.ember || null, launchpad: t.launchpad || '', tags: t.tags || [] },
    market: { priceUsd, mcapUsd: t.mcapUsd || 0, fdvUsd: t.fdvUsd || 0, liquidityUsd, holders: t.holders || 0, volume24hUsd: Math.max(t.stats24h?.volumeUsd || 0, dex?.volume24hUsd || 0), priceChange24hPct: t.stats24h?.priceChangePct ?? dex?.priceChange24hPct ?? 0, trades24h: Math.max((t.stats24h?.buys || 0) + (t.stats24h?.sells || 0), dex?.txns24h || 0), organicScore: t.organicScore || 0, organicLabel: t.organicLabel || '', bondingCurvePct: t.bondingCurvePct, graduatedPool: t.graduatedPool || '', dex },
    chain: chain ? { program: chain.program, supply: fromRaw(chain.supply, chain.decimals), mintAuthority: chain.mintAuthority || null, freezeAuthority: chain.freezeAuthority || null, extensions: chain.extensions, transferFeeBps: chain.transferFee?.bps || 0, transferHook: chain.hook || null, permanentDelegate: chain.permanentDelegate || null, nonTransferable: chain.nonTransferable, frozenByDefault: chain.frozenByDefault } : null,
    holders: holders ? { top10Pct: holders.top10Pct, top20Pct: holders.top20Pct, top: holderRows } : null,
    audit: t.audit || null, shield, warnings, notes, at: _deps.now(),
  };
}

// ---------------------------------------------------------------- swaps: any token to any token through Jupiter, with Ember's optional cut
const feeCfg = () => ({ bps: Math.max(0, Math.min(200, Math.round(n(process.env.AGENT_SWAP_FEE_BPS)))), wallet: String(process.env.AGENT_SWAP_FEE_WALLET || '').trim() });
const feeAcctCache = new Map();
/** The fee wallet's token account for a mint when it exists on chain (a missing account means no fee rather than a failed swap). */
async function feeAccountFor(mint, program) {
  const { bps, wallet } = feeCfg(); if (!bps || !isPubkey(wallet)) return null;
  const key = `${wallet}:${mint}`; const hit = feeAcctCache.get(key); if (hit && Date.now() - hit.at < 600_000) return hit.value;
  let value = null; try { const D = await _deps.dbc(); const conn = D.solanaConnection(); const ata = getAssociatedTokenAddressSync(new PublicKey(mint), new PublicKey(wallet), true, program === 'token2022' ? TOKEN_2022_PROGRAM_ID : TOKEN_PROGRAM_ID); const info = await timeout(conn.getAccountInfo(ata), 3000, 'the fee account read'); if (info) value = { account: ata.toBase58(), bps }; } catch {}
  feeAcctCache.set(key, { at: Date.now(), value }); return value;
}
/** Which side of a swap carries Ember's fee: the SOL / USDC / USDT side whenever there is one (plain SPL mints, one fee account each covers every token Jupiter routes, no dust in a hundred memecoin mints), else the output mint if it is a plain SPL mint. Never a Token-2022 mint: Jupiter's v1 fee path refuses those (error 6014) unless the swap is built with instructionVersion V2. */
const FEE_SIDE = new Set([WSOL, USDC, USDT]);
async function feeFor(a, b) {
  const { bps, wallet } = feeCfg(); if (!bps || !isPubkey(wallet)) return null;
  let pick = FEE_SIDE.has(a.mint) ? a : FEE_SIDE.has(b.mint) ? b : null;
  if (!pick) { const chainB = await onChainMint(b.mint).catch(() => null); if (chainB && chainB.program === 'spl') pick = b; }
  return pick ? feeAccountFor(pick.mint, 'spl') : null;
}
/** ⚖️ The same cut for a swap named by its two mints (Parity's guarded buy builds its swap on the engine directly): { account, bps } or null. */
export const swapFeeFor = (fromMint, toMint) => feeFor({ mint: String(fromMint) }, { mint: String(toMint) });
function tradeToken(t) { return { symbol: t.symbol, name: t.name, pool: t.ember?.pool || '', mint: t.mint, page: t.page, graduated: true, priceUsd: n(t.priceUsd) }; }
/** A quote for any pair of tokens: `amount` in `from` units. */
export async function quoteAny({ from, to, amount, slippageBps = 300 } = {}, ctx = {}) {
  const [a, b] = await Promise.all([resolveToken(from, ctx), resolveToken(to, ctx)]); if (a.mint === b.mint) throw new Error('from and to are the same token');
  const D = await _deps.dbc(); const sb = clampSlippage(slippageBps); const raw = toRaw(amount, a.decimals); const fee = await feeFor(a, b);
  const q = await D.jupiterQuote({ inputMint: a.mint, outputMint: b.mint, amountIn: raw, slippageBps: sb, platformFeeBps: fee?.bps || 0 });
  const chainB = await onChainMint(b.mint).catch(() => null); const warnings = []; if (chainB?.transferFee?.bps) warnings.push(`${b.symbol} charges a ${chainB.transferFee.bps / 100}% transfer fee: the amount that lands is after it`);
  return { venue: 'jupiter', from: tradeToken(a), to: tradeToken(b), quote: { amountIn: fromRaw(raw, a.decimals), amountOut: fromRaw(q.amountOut, b.decimals), minimumAmountOut: fromRaw(q.minimumAmountOut, b.decimals), priceImpactPct: n(q.priceImpactPct) * (n(q.priceImpactPct) < 1 ? 100 : 1), route: q.route, slippageBps: sb, platformFeeBps: fee?.bps || 0 }, warnings };
}
/** The unsigned swap transaction for `sender`: any token to any token. */
export async function prepareSwapAny({ sender, from, to, amount, slippageBps = 300 } = {}, ctx = {}) {
  if (!isPubkey(sender)) throw new Error('sender: the Solana address PayBox will sign with (base58)');
  const [a, b] = await Promise.all([resolveToken(from, ctx), resolveToken(to, ctx)]); if (a.mint === b.mint) throw new Error('from and to are the same token');
  const chainA = await onChainMint(a.mint).catch(() => null); if (chainA?.nonTransferable) throw new Error(`${a.symbol} is non-transferable: it cannot be swapped`);
  const D = await _deps.dbc(); const sb = clampSlippage(slippageBps); const raw = toRaw(amount, a.decimals); const fee = await feeFor(a, b);
  const r = await D.prepareEntrySwap({ owner: sender, inputMint: a.mint, outputMint: b.mint, amountIn: raw, slippageBps: sb, platformFeeBps: fee?.bps || 0, feeAccount: fee?.account || '' });
  const chainB = await onChainMint(b.mint).catch(() => null); const warnings = []; if (chainB?.transferFee?.bps) warnings.push(`${b.symbol} charges a ${chainB.transferFee.bps / 100}% transfer fee: the amount that lands is after it`); if (n(r.priceImpactPct) >= 5) warnings.push(`price impact ${n(r.priceImpactPct).toFixed(1)}%: a smaller size would get a better price`);
  return { transactionBase64: r.transaction, versioned: true, venue: 'jupiter', from: tradeToken(a), to: tradeToken(b), quote: { amountIn: fromRaw(raw, a.decimals), amountOut: fromRaw(r.outAmount, b.decimals), minimumAmountOut: fromRaw(r.minimumAmountOut, b.decimals), priceImpactPct: n(r.priceImpactPct), route: r.route, slippageBps: r.slippageBps || sb, platformFeeBps: fee?.bps || 0 }, warnings };
}
/** A buy or a sell of any token in the shape agent-launch's trades use (so ember_buy / ember_sell / ember_quote work on any mint). */
export async function prepareAnyTrade({ sender, side, token, amount, payWith = '', receive = '', slippageBps = 300 } = {}, ctx = {}) {
  const other = side === 'buy' ? (payWith || 'SOL') : (receive || payWith || 'SOL');
  const r = side === 'buy' ? await prepareSwapAny({ sender, from: other, to: token, amount, slippageBps }, ctx) : await prepareSwapAny({ sender, from: token, to: other, amount, slippageBps }, ctx);
  const coinT = side === 'buy' ? r.to : r.from, payT = side === 'buy' ? r.from : r.to;
  return { transactionBase64: r.transactionBase64, versioned: true, venue: 'jupiter', coin: coinT, pay: { ticker: payT.symbol, mint: payT.mint, decimals: side === 'buy' ? (await resolveToken(payT.mint, ctx)).decimals : (await resolveToken(payT.mint, ctx)).decimals }, quote: r.quote, warnings: r.warnings, anyToken: true };
}
export async function quoteAnyTrade({ side, token, amount, payWith = '', receive = '', slippageBps = 300 } = {}, ctx = {}) {
  const other = side === 'buy' ? (payWith || 'SOL') : (receive || payWith || 'SOL');
  const r = side === 'buy' ? await quoteAny({ from: other, to: token, amount, slippageBps }, ctx) : await quoteAny({ from: token, to: other, amount, slippageBps }, ctx);
  const coinT = side === 'buy' ? r.to : r.from, payT = side === 'buy' ? r.from : r.to; const payD = (await resolveToken(payT.mint, ctx)).decimals;
  return { venue: 'jupiter', coin: coinT, pay: { ticker: payT.symbol, mint: payT.mint, decimals: payD }, quote: r.quote, warnings: r.warnings, anyToken: true };
}

// ---------------------------------------------------------------- transfers: SOL or any token, to an address or an SNS name
const SNS_PAUSE = '.sol names are paused while SNS upgrades them to .sns (October 2026: the official SDK rejects .sol reads from finalized slot 452,825,395 until SRS-backed .sol resolution ships)';
/** `to` as a wallet: an address as is; an SNS name through the SDK (the effective owner). A paused .sol name is refused with what its .sns twin resolves to, so the agent can confirm with the user instead of guessing. */
export async function resolveRecipient(to) {
  const s = String(to || '').trim(); if (isPubkey(s)) return { address: s, name: '' };
  if (!isSolName(s)) throw new Error('to: a Solana address (base58) or an SNS name (name.sns; .sol names are being upgraded to .sns)');
  const name = s.toLowerCase(); let owner = '';
  try { owner = await _deps.sns(name); }
  catch (e) {
    const type = String(e?.type || '');
    if (type === 'UnsupportedTld' && name.endsWith('.sol')) {
      const twin = name.replace(/\.sol$/, '.sns'); let hint = '';
      try { const o = await _deps.sns(twin); hint = o ? `. ${twin} resolves to ${o}: confirm that with the user, then send to ${twin} or to the address` : `. ${twin} is not registered either`; } catch {}
      throw new Error(`${name}: ${SNS_PAUSE}${hint}`);
    }
    if (type === 'UnsupportedTld') throw new Error(`${name}: only .sns names resolve here (and .sol while SNS's transition path lasts)`);
    if (type === 'PdaOwnerNotAllowed') throw new Error(`${name} is owned by a program account, not a wallet: sending there could lose the funds; ask the user for the address`);
    if (type === 'CouldNotFindNftOwner') throw new Error(`${name} is tokenized as an NFT and its holder could not be read; ask the user for the address`);
    throw new Error(`${name} could not be resolved (${String(e?.message || e).slice(0, 100)})`);
  }
  if (!owner) throw new Error(`${name} does not resolve to a wallet (the name is not registered)`);
  if (!PublicKey.isOnCurve(new PublicKey(owner).toBytes())) throw new Error(`${name} resolves to a program-derived address (${owner.slice(0, 8)}…), such as a marketplace escrow holding the domain's NFT: sending there could lose the funds; ask the user for the address`);
  return { address: owner, name };
}
const memoIx = text => new TransactionInstruction({ programId: MEMO_PROGRAM, keys: [], data: Buffer.from(String(text).slice(0, 200), 'utf8') });
/** The unsigned transfer for `sender`: `token` SOL or any mint/ticker; the recipient's token account is created when missing (the sender pays its rent). */
export async function prepareTransfer({ sender, to, token = 'SOL', amount, memo = '' } = {}, ctx = {}) {
  if (!isPubkey(sender)) throw new Error('sender: the Solana address PayBox will sign with (base58)');
  const rcpt = await resolveRecipient(to); if (rcpt.address === sender) throw new Error('to: that is the sender itself');
  const D = await _deps.dbc(); const conn = D.solanaConnection(); const from = new PublicKey(sender), dest = new PublicKey(rcpt.address);
  const tx = new Transaction({ feePayer: from, recentBlockhash: PLACEHOLDER_BLOCKHASH }); const warnings = [];
  const isSol = String(token || 'SOL').trim().toUpperCase() === 'SOL' || token === WSOL;
  if (isSol) {
    const lamports = BigInt(toRaw(amount, 9)); tx.add(SystemProgram.transfer({ fromPubkey: from, toPubkey: dest, lamports })); if (memo) tx.add(memoIx(memo));
    const destInfo = await timeout(conn.getAccountInfo(dest), 4000, 'the recipient read').catch(() => null); if (!destInfo && lamports < 890_880n) warnings.push('the recipient has no SOL yet: a transfer under 0.00089 SOL leaves it below rent exemption and fails');
    return { transactionBase64: tx.serialize({ requireAllSignatures: false, verifySignatures: false }).toString('base64'), versioned: false, kind: 'sol', to: rcpt.address, toName: rcpt.name, token: { symbol: 'SOL', mint: WSOL, decimals: 9, program: 'native' }, amount: fromRaw(lamports.toString(), 9), receives: fromRaw(lamports.toString(), 9), feeBps: 0, createsAccount: false, memo: memo || '', warnings };
  }
  const t = await resolveToken(token, ctx); const chain = await onChainMint(t.mint); if (chain.nonTransferable) throw new Error(`${t.symbol} is non-transferable`);
  const programId = chain.program === 'token2022' ? TOKEN_2022_PROGRAM_ID : TOKEN_PROGRAM_ID; const mint = new PublicKey(t.mint); const raw = BigInt(toRaw(amount, chain.decimals));
  const fromAta = getAssociatedTokenAddressSync(mint, from, true, programId), toAta = getAssociatedTokenAddressSync(mint, dest, true, programId);
  const [fromInfo, toInfo] = await Promise.all([timeout(conn.getTokenAccountBalance(fromAta), 4000, 'the balance read').catch(() => null), timeout(conn.getAccountInfo(toAta), 4000, 'the recipient account read').catch(() => null)]);
  const have = fromInfo?.value?.amount ? BigInt(fromInfo.value.amount) : null; if (have !== null && have < raw) throw new Error(`${sender.slice(0, 6)}… holds ${fromRaw(have.toString(), chain.decimals)} ${t.symbol}, less than ${fromRaw(raw.toString(), chain.decimals)}`);
  if (have === null) warnings.push(`${sender.slice(0, 6)}… has no ${t.symbol} account that this server can see; the transfer fails unless it does`);
  if (!toInfo) tx.add(createAssociatedTokenAccountIdempotentInstruction(from, toAta, dest, mint, programId));
  if (chain.hook) tx.add(await createTransferCheckedWithTransferHookInstruction(conn, fromAta, mint, toAta, from, raw, chain.decimals, [], undefined, programId));
  else tx.add(createTransferCheckedInstruction(fromAta, mint, toAta, from, raw, chain.decimals, [], programId));
  if (memo) tx.add(memoIx(memo));
  let fee = 0n; if (chain.transferFee?.bps) { const tfc = getTransferFeeConfig(unpackMint(mint, await conn.getAccountInfo(mint), programId)); const epoch = BigInt((await conn.getEpochInfo()).epoch); fee = calculateFee(getEpochFee(tfc, epoch), raw); warnings.push(`${t.symbol} keeps ${fromRaw(fee.toString(), chain.decimals)} as its transfer fee: ${rcpt.name || rcpt.address.slice(0, 6) + '…'} receives ${fromRaw((raw - fee).toString(), chain.decimals)}`); }
  if (chain.frozenByDefault) warnings.push('this token freezes new accounts by default: the recipient may need the issuer to thaw the account before using it');
  const bytes = tx.serialize({ requireAllSignatures: false, verifySignatures: false }); if (bytes.length > 1232) throw new Error('the transfer does not fit one transaction (a transfer hook needs too many accounts)');
  return { transactionBase64: bytes.toString('base64'), versioned: false, kind: chain.program, to: rcpt.address, toName: rcpt.name, token: { symbol: t.symbol, mint: t.mint, decimals: chain.decimals, program: chain.program, page: t.page }, amount: fromRaw(raw.toString(), chain.decimals), receives: fromRaw((raw - fee).toString(), chain.decimals), feeBps: chain.transferFee?.bps || 0, createsAccount: !toInfo, memo: memo || '', warnings };
}

// ---------------------------------------------------------------- receive: the address, the token account, a Solana Pay link
export async function receiveView({ address, token = '', amount = '' } = {}, ctx = {}) {
  if (!isPubkey(address)) throw new Error('address: the wallet to receive into (base58)');
  const out = { address, solanaPay: `solana:${address}${amount ? `?amount=${encodeURIComponent(String(amount))}` : ''}`, token: null, tokenAccount: '', note: 'Anyone can send SOL or any token to this address; the sender creates the token account when it is missing. Share the address or the Solana Pay link (wallets read it as a QR).' };
  if (token && String(token).toUpperCase() !== 'SOL') {
    const t = await resolveToken(token, ctx); const chain = await onChainMint(t.mint).catch(() => null); const programId = chain?.program === 'token2022' ? TOKEN_2022_PROGRAM_ID : TOKEN_PROGRAM_ID;
    out.token = { symbol: t.symbol, mint: t.mint, decimals: chain?.decimals ?? t.decimals, program: chain?.program || t.program }; out.tokenAccount = getAssociatedTokenAddressSync(new PublicKey(t.mint), new PublicKey(address), true, programId).toBase58();
    out.solanaPay = `solana:${address}?spl-token=${t.mint}${amount ? `&amount=${encodeURIComponent(String(amount))}` : ''}`;
  }
  return out;
}

// ---------------------------------------------------------------- balances: SOL and every token account, priced
export async function walletView(address, ctx = {}) {
  if (!isPubkey(address)) throw new Error('address: a Solana wallet (base58)');
  const D = await _deps.dbc(); const conn = D.solanaConnection(); const owner = new PublicKey(address); const { quotes, launches } = await registries(ctx);
  const [lamports, spl, t22] = await Promise.all([timeout(conn.getBalance(owner), 5000, 'the SOL balance'), timeout(conn.getParsedTokenAccountsByOwner(owner, { programId: TOKEN_PROGRAM_ID }), 6000, 'the token accounts'), timeout(conn.getParsedTokenAccountsByOwner(owner, { programId: TOKEN_2022_PROGRAM_ID }), 6000, 'the Token-2022 accounts').catch(() => ({ value: [] }))]);
  const rows = [];
  for (const [program, list] of [['spl', spl.value], ['token2022', t22.value]]) for (const a of list) { const info = a.account.data?.parsed?.info; const amt = info?.tokenAmount; if (!info || !amt || !(Number(amt.amount) > 0)) continue; rows.push({ mint: String(info.mint), amount: String(amt.uiAmountString || amt.uiAmount || '0'), raw: String(amt.amount), decimals: n(amt.decimals), program, account: a.pubkey.toBase58() }); }
  for (const r of rows) { const wk = Object.values(WELL_KNOWN).find(w => w.mint === r.mint); const pq = quotes.find(q => q.mint === r.mint); const l = launches.find(x => x.mint === r.mint); r.symbol = wk?.symbol || pq?.ticker || l?.symbol || ''; r.name = wk?.name || pq?.name || l?.name || ''; if (l) r.ember = { pool: l.pool, page: `${site()}/t/${l.mint}` }; }
  const mints = rows.map(r => r.mint); /* prices and names in parallel, each bounded: the whole read stays inside the plugin's six seconds */
  const [prices, names] = await Promise.all([pricesFor([WSOL, ...mints]), namesFor(rows.filter(r => !r.symbol).slice(0, 100).map(r => r.mint))]);
  const solUsd = n(prices.get(WSOL)); const sol = lamports / LAMPORTS_PER_SOL;
  for (const r of rows) { const j = names.get(r.mint); if (j && !r.symbol) { r.symbol = j.symbol || ''; r.name = j.name || ''; r.verified = Boolean(j.verified); } r.priceUsd = n(prices.get(r.mint)) || n(j?.priceUsd); r.usd = r.priceUsd * Number(r.amount); }
  rows.sort((a, b) => b.usd - a.usd || Number(b.amount) - Number(a.amount));
  for (const r of rows) { if (!r.symbol) r.symbol = `${r.mint.slice(0, 4)}…`; r.page = r.ember?.page || pageOf(r.mint); delete r.raw; }
  const totalUsd = sol * solUsd + rows.reduce((s, r) => s + r.usd, 0);
  return { address, sol: { amount: sol, usd: sol * solUsd, priceUsd: solUsd }, tokens: rows.slice(0, 60), count: rows.length, truncated: rows.length > 60, totalUsd, at: _deps.now() };
}

// ---------------------------------------------------------------- history: the wallet's recent transactions as balance changes
export async function historyView(address, { limit = 10 } = {}) {
  if (!isPubkey(address)) throw new Error('address: a Solana wallet (base58)');
  const D = await _deps.dbc(); const conn = D.solanaConnection(); const owner = new PublicKey(address); const lim = Math.max(1, Math.min(25, Math.round(n(limit) || n(process.env.AGENT_HISTORY_LIMIT) || 10)));
  const sigs = await timeout(conn.getSignaturesForAddress(owner, { limit: lim }), 3500, 'the signature list');
  const txs = sigs.length ? await timeout(conn.getParsedTransactions(sigs.map(s => s.signature), { maxSupportedTransactionVersion: 0 }), 4500, 'the transactions') : [];
  const mints = new Set(); const rows = sigs.map((s, i) => {
    const tx = txs[i]; const meta = tx?.meta; const keys = tx?.transaction?.message?.accountKeys || []; const idx = keys.findIndex(k => (k.pubkey?.toBase58?.() || String(k.pubkey || k)) === address);
    const solDelta = meta && idx >= 0 ? (n(meta.postBalances?.[idx]) - n(meta.preBalances?.[idx]) + (idx === 0 ? n(meta.fee) : 0)) / LAMPORTS_PER_SOL : 0; /* the fee is shown apart */
    const tok = new Map(); const tally = (list, sign) => { for (const b of list || []) if (b.owner === address) { const k = b.mint; const v = n(b.uiTokenAmount?.uiAmount); tok.set(k, (tok.get(k) || 0) + sign * v); } };
    tally(meta?.preTokenBalances, -1); tally(meta?.postTokenBalances, 1);
    const tokens = [...tok.entries()].filter(([, d]) => Math.abs(d) > 0).map(([mint, delta]) => { mints.add(mint); return { mint, delta }; });
    const outs = tokens.filter(t => t.delta < 0).length + (solDelta < -0.000001 ? 1 : 0), ins = tokens.filter(t => t.delta > 0).length + (solDelta > 0.000001 ? 1 : 0);
    const kind = !meta ? 'unknown' : meta.err ? 'failed' : outs && ins ? 'swap' : outs ? 'send' : ins ? 'receive' : 'other';
    return { signature: s.signature, at: n(s.blockTime || tx?.blockTime), ok: !meta?.err && !s.err, feeSol: idx === 0 ? n(meta?.fee) / LAMPORTS_PER_SOL : 0, solDelta: Math.round(solDelta * 1e9) / 1e9, tokens, kind, memo: String(s.memo || '').slice(0, 80), explorer: `https://solscan.io/tx/${s.signature}` };
  });
  const names = new Map(); const ask = []; for (const m of mints) { const wk = Object.values(WELL_KNOWN).find(w => w.mint === m); if (wk) names.set(m, wk.symbol); else ask.push(m); }
  const found = await namesFor(ask.slice(0, 100)); for (const [m, t] of found) if (t.symbol) names.set(m, t.symbol);
  for (const r of rows) for (const t of r.tokens) t.symbol = names.get(t.mint) || `${t.mint.slice(0, 4)}…`;
  return { address, rows, at: _deps.now() };
}

// ---------------------------------------------------------------- the demo (SOLANA_DEMO=1): the same shapes over canned figures, no network
export const DEMO_TOKENS = [
  { mint: 'pumpCmXqMfrsAkQ5r49WcJnRayYRqmXz6ae8H7H9Dfn', symbol: 'PUMP', name: 'Pump', decimals: 6, program: 'spl', verified: true, priceUsd: 0.0052, mcapUsd: 1_830_000_000, liquidityUsd: 42_000_000, holders: 210_000 },
  { mint: '4k3Dyjzvzp8eMZWUXbBCjEvwSkkk59S5iCNLY3QrkX6R', symbol: 'RAY', name: 'Raydium', decimals: 6, program: 'spl', verified: true, priceUsd: 2.41, mcapUsd: 700_000_000, liquidityUsd: 31_000_000, holders: 320_000 },
  { mint: '6GmAFSYs4gk3FDao5FzzySQpPZaWsa4rUJHacpMpUNgx', symbol: 'DEMO6', name: 'Demo Six', decimals: 6, program: 'spl', verified: false, priceUsd: 0.00031, mcapUsd: 310_000, liquidityUsd: 48_000, holders: 1_900 },
  { mint: 'Ai66LHZG9MCzg1WKdawwqduVAXpNDUuV8M3uyq5ppump', symbol: 'AIPUMP', name: 'Pump Coin A', decimals: 6, program: 'spl', verified: false, priceUsd: 0.000012, mcapUsd: 12_000, liquidityUsd: 6_500, holders: 210, launchpad: 'pump.fun', bondingCurvePct: 38 },
  { mint: 'C5xph2yL6gMdxmuLGxJBkGpmuDFfyi5fqkBNhvL6pump', symbol: 'CPUMP', name: 'Pump Coin C', decimals: 6, program: 'spl', verified: false, priceUsd: 0.00041, mcapUsd: 410_000, liquidityUsd: 95_000, holders: 3_400, launchpad: 'pump.fun', graduatedPool: 'DemoPumpSwapPool0000000000000000000000000000' },
  { mint: 'oreoU2P8bN6jkk3jbaiVxYnG1dCXcYxwhwyK9jSybcp', symbol: 'ORE', name: 'ORE', decimals: 11, program: 'token2022', verified: true, priceUsd: 61.2, mcapUsd: 190_000_000, liquidityUsd: 2_900_000, holders: 14_000, transferFeeBps: 0 },
];
const demoRow = t => ({ ...t, icon: '', fdvUsd: t.mcapUsd, organicScore: t.verified ? 82 : 41, organicLabel: t.verified ? 'high' : 'medium', audit: { mintAuthorityDisabled: true, freezeAuthorityDisabled: t.symbol !== 'DEMO6', topHoldersPct: t.verified ? 18 : 44, devBalancePct: 0 }, stats24h: { priceChangePct: 3.2, volumeUsd: t.liquidityUsd * 2, buys: 1200, sells: 900, traders: 640 }, tags: t.verified ? ['verified'] : [], source: 'demo', ember: null, page: pageOf(t.mint) });
export function demoResolve(q, rows = []) {
  const s = String(q || '').trim(); const U = s.toUpperCase().replace(/^\$/, '');
  if (WELL_KNOWN[U] || Object.values(WELL_KNOWN).some(w => w.mint === s)) { const w = WELL_KNOWN[U] || Object.values(WELL_KNOWN).find(w => w.mint === s); return { ...w, ember: null, page: pageOf(w.mint), source: 'demo' }; }
  const e = rows.find(r => r.mint === s || String(r.symbol || '').toUpperCase() === U); if (e) return { mint: e.mint, symbol: e.symbol, name: e.name, decimals: 6, program: 'spl', verified: false, priceUsd: n(e.priceUsd), mcapUsd: n(e.marketCapUsd), liquidityUsd: 20_000, holders: n(e.holders), ember: { pool: e.pool, page: `${site()}/t/${e.mint}`, symbol: e.symbol, name: e.name }, page: `${site()}/t/${e.mint}`, source: 'demo' };
  const t = DEMO_TOKENS.find(x => x.mint === s || x.symbol === U); if (t) return demoRow(t);
  if (isPubkey(s)) throw new Error(`${s} is not a token mint on Solana mainnet (no mint account)`); throw new Error(`no token called ${U} on Jupiter; pass the mint address`);
}
export function demoSheet(q, rows = []) {
  const t = demoResolve(q, rows); const warnings = [], notes = []; const tf = n(t.transferFeeBps);
  if (t.program === 'token2022') notes.push(`Token-2022 mint${tf ? ' with TransferFeeConfig' : ''}`); if (tf) warnings.push(`every transfer (and every swap leg) loses ${tf / 100}% to the token's transfer fee: the receiver gets that much less`);
  if (t.audit && t.audit.freezeAuthorityDisabled === false) warnings.push('a freeze authority is live (Demo1234…): the issuer can freeze any wallet\'s balance'); if (t.liquidityUsd && t.liquidityUsd < 10_000) warnings.push(`thin liquidity ($${Math.round(t.liquidityUsd).toLocaleString('en-US')}): expect price impact; keep sizes small`);
  if (t.bondingCurvePct != null && !t.graduatedPool) notes.push(`still on its launchpad curve (${t.bondingCurvePct}% filled, ${t.launchpad})`); if (t.ember) notes.push(`an Ember coin: ${t.ember.page} (ember_coin has its module and fees)`); if (t.verified) notes.push('verified on Jupiter');
  return { token: { mint: t.mint, symbol: t.symbol, name: t.name, decimals: t.decimals, program: t.program, icon: '', verified: Boolean(t.verified), page: t.page, dexscreener: dexPage(t.mint), ember: t.ember || null, launchpad: t.launchpad || '', tags: t.tags || [] }, market: { priceUsd: n(t.priceUsd), mcapUsd: n(t.mcapUsd), fdvUsd: n(t.fdvUsd || t.mcapUsd), liquidityUsd: n(t.liquidityUsd), holders: n(t.holders), volume24hUsd: n(t.liquidityUsd) * 2, priceChange24hPct: 3.2, trades24h: 2100, organicScore: n(t.organicScore), organicLabel: t.organicLabel || '', bondingCurvePct: t.bondingCurvePct ?? null, graduatedPool: t.graduatedPool || '', dex: { dex: t.launchpad ? 'pumpswap' : 'raydium', pair: 'DemoPair00000000000000000000000000000000000', quote: 'SOL', priceUsd: n(t.priceUsd), liquidityUsd: n(t.liquidityUsd), volume24hUsd: n(t.liquidityUsd) * 2, txns24h: 2100, priceChange24hPct: 3.2, createdAt: _deps.now() - 86_400 * 30, url: dexPage(t.mint), pairs: 1 } }, chain: { program: t.program, supply: '1000000000', mintAuthority: null, freezeAuthority: t.audit?.freezeAuthorityDisabled === false ? 'Demo1234567890123456789012345678901234567' : null, extensions: t.program === 'token2022' ? ['TransferFeeConfig'] : [], transferFeeBps: tf, transferHook: null, permanentDelegate: null, nonTransferable: false, frozenByDefault: false }, holders: { top10Pct: t.audit?.topHoldersPct || 20, top20Pct: (t.audit?.topHoldersPct || 20) + 6, top: [{ account: 'DemoPool00000000000000000000000000000000000', amount: '120000000', pct: 12, label: '' }] }, audit: t.audit || null, warnings, notes, at: _deps.now(), demo: true };
}
const demoTx = (sender, text) => { const tx = new Transaction({ feePayer: new PublicKey(sender), recentBlockhash: PLACEHOLDER_BLOCKHASH }); tx.add(memoIx(text)); return tx.serialize({ requireAllSignatures: false, verifySignatures: false }).toString('base64'); };
const demoUsd = t => (t.mint === WSOL ? 212.4 : t.mint === USDC || t.mint === USDT ? 1 : n(t.priceUsd) || 1e-5);
export function demoQuoteAny({ from, to, amount, slippageBps = 300 } = {}, rows = []) {
  const a = demoResolve(from, rows), b = demoResolve(to, rows); if (a.mint === b.mint) throw new Error('from and to are the same token'); const sb = clampSlippage(slippageBps); toRaw(amount, a.decimals);
  const out = Number(amount) * demoUsd(a) / demoUsd(b) * 0.997; const d = Math.min(9, b.decimals);
  return { venue: 'jupiter', from: tradeToken(a), to: tradeToken(b), quote: { amountIn: String(amount), amountOut: out.toFixed(d), minimumAmountOut: (out * (1 - sb / 10_000)).toFixed(d), priceImpactPct: 0.12, route: ['Raydium CLMM'], slippageBps: sb, platformFeeBps: 0 }, warnings: n(b.transferFeeBps) ? [`${b.symbol} charges a ${n(b.transferFeeBps) / 100}% transfer fee`] : [], demo: true };
}
export function demoSwapAny({ sender, from, to, amount, slippageBps = 300 } = {}, rows = []) { if (!isPubkey(sender)) throw new Error('sender: the Solana address PayBox will sign with (base58)'); const q = demoQuoteAny({ from, to, amount, slippageBps }, rows); return { transactionBase64: demoTx(sender, `ember demo swap ${q.from.symbol}->${q.to.symbol}`), versioned: false, ...q }; }
export function demoAnyTrade({ sender, side, token, amount, payWith = '', receive = '', slippageBps = 300 } = {}, rows = []) {
  const other = side === 'buy' ? (payWith || 'SOL') : (receive || payWith || 'SOL'); const r = side === 'buy' ? demoSwapAny({ sender, from: other, to: token, amount, slippageBps }, rows) : demoSwapAny({ sender, from: token, to: other, amount, slippageBps }, rows);
  const coinT = side === 'buy' ? r.to : r.from, payT = side === 'buy' ? r.from : r.to; const payR = demoResolve(payT.mint, rows);
  return { transactionBase64: r.transactionBase64, versioned: false, venue: 'jupiter', coin: coinT, pay: { ticker: payT.symbol, mint: payT.mint, decimals: payR.decimals }, quote: r.quote, warnings: r.warnings, anyToken: true, demo: true, note: 'demo figures: the transaction is a memo, nothing trades' };
}
export function demoQuoteAnyTrade(args, rows = []) { const r = demoAnyTrade({ ...args, sender: '7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU' }, rows); const { transactionBase64: _o, versioned: _v, ...q } = r; void _o; void _v; return q; }
export async function demoTransfer({ sender, to, token = 'SOL', amount, memo = '' } = {}, rows = []) {
  if (!isPubkey(sender)) throw new Error('sender: the Solana address PayBox will sign with (base58)'); const s = String(to || '').trim(); const rcpt = isPubkey(s) ? { address: s, name: '' } : isSolName(s) ? { address: '7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU', name: s.toLowerCase() } : null; if (!rcpt) throw new Error('to: a Solana address (base58) or a .sol name'); if (rcpt.address === sender) throw new Error('to: that is the sender itself');
  const isSol = String(token || 'SOL').toUpperCase() === 'SOL' || token === WSOL; const t = isSol ? { symbol: 'SOL', mint: WSOL, decimals: 9, program: 'native' } : demoResolve(token, rows); const raw = toRaw(amount, t.decimals); const fee = n(t.transferFeeBps) ? BigInt(raw) * BigInt(n(t.transferFeeBps)) / 10_000n : 0n;
  return { transactionBase64: demoTx(sender, `ember demo send ${amount} ${t.symbol} to ${rcpt.address}`), versioned: false, kind: isSol ? 'sol' : t.program, to: rcpt.address, toName: rcpt.name, token: { symbol: t.symbol, mint: t.mint, decimals: t.decimals, program: t.program, page: t.page || '' }, amount: fromRaw(raw, t.decimals), receives: fromRaw((BigInt(raw) - fee).toString(), t.decimals), feeBps: n(t.transferFeeBps), createsAccount: !isSol, memo: memo || '', warnings: fee ? [`${t.symbol} keeps ${fromRaw(fee.toString(), t.decimals)} as its transfer fee`] : [], demo: true };
}
export function demoWallet(address, rows = []) {
  if (!isPubkey(address)) throw new Error('address: a Solana wallet (base58)'); const first = rows[0];
  const tokens = [{ mint: USDC, symbol: 'USDC', name: 'USD Coin', amount: '250', decimals: 6, program: 'spl', account: 'DemoAta000000000000000000000000000000000001', priceUsd: 1, usd: 250, page: pageOf(USDC) }, ...DEMO_TOKENS.slice(0, 2).map((t, i) => ({ mint: t.mint, symbol: t.symbol, name: t.name, amount: i ? '40' : '12000', decimals: t.decimals, program: t.program, account: `DemoAta00000000000000000000000000000000000${i + 2}`, priceUsd: t.priceUsd, usd: (i ? 40 : 12000) * t.priceUsd, page: pageOf(t.mint) })), ...(first ? [{ mint: first.mint, symbol: first.symbol, name: first.name, amount: '1500000', decimals: 6, program: 'spl', account: 'DemoAta000000000000000000000000000000000009', priceUsd: n(first.priceUsd), usd: 1_500_000 * n(first.priceUsd), ember: { pool: first.pool, page: `${site()}/t/${first.mint}` }, page: `${site()}/t/${first.mint}` }] : [])].sort((a, b) => b.usd - a.usd);
  const sol = 1.75; return { address, sol: { amount: sol, usd: sol * 212.4, priceUsd: 212.4 }, tokens, count: tokens.length, truncated: false, totalUsd: sol * 212.4 + tokens.reduce((s, t) => s + t.usd, 0), at: _deps.now(), demo: true };
}
export function demoHistory(address) {
  if (!isPubkey(address)) throw new Error('address: a Solana wallet (base58)'); const now = _deps.now();
  return { address, rows: [{ signature: 'DemoSig1' + '1'.repeat(80), at: now - 120, ok: true, feeSol: 0.000005, solDelta: -0.25, tokens: [{ mint: DEMO_TOKENS[1].mint, symbol: 'RAY', delta: 22.1 }], kind: 'swap', memo: '', explorer: 'https://solscan.io/tx/DemoSig1' }, { signature: 'DemoSig2' + '2'.repeat(80), at: now - 3600, ok: true, feeSol: 0.000005, solDelta: -1, tokens: [], kind: 'send', memo: 'rent', explorer: 'https://solscan.io/tx/DemoSig2' }, { signature: 'DemoSig3' + '3'.repeat(80), at: now - 7200, ok: true, feeSol: 0, solDelta: 3, tokens: [], kind: 'receive', memo: '', explorer: 'https://solscan.io/tx/DemoSig3' }], at: now, demo: true };
}

demoAnyTradeRef.fn = (args, rows) => demoAnyTrade(args, rows); /* agent-launch's demoTrade hands unknown coins here */
