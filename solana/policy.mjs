// Single source of truth for "who gets what" on Ember pools. Used by the keeper, the launch validator, the fee dashboard
// and the pre-launch preview, so every surface agrees. Anchored to the ON-CHAIN creator, never to client-supplied data.
import { PublicKey } from '@solana/web3.js';
import { PROGRAM_ADDRESSES, POOL_AUTHORITIES, DBC_PROGRAM, DAMM_V2_PROGRAM } from './authorities.mjs';
import { DLMM_PRO_PROGRAM } from './authorities.mjs'; /* 🟣 */
import { platformKeypair, platformPubkey, FEATURED_MINTS } from './dbc.mjs';
import { parseSocial, isSocialRecipient } from './xid.mjs';
import { allowedModes, WHITELABEL_MODES, dividendSplit } from './whitelabel.mjs'; /* ⚙️ ui.327: SOLANA_MODES_ALLOWED narrows the economics' module list · 🅧 ui.329: the opt-in modules and the Dividend split */
export { allowedModes, WHITELABEL_MODES, dividendSplit };

/** Fee split, as shares of the trading tax. Meteora's protocol share (20%) is taken on-chain by Meteora automatically; Ember never
 *  touches it and only ever claims the rest (~80%), which it divides between the creator side (routed by the coin's module) and the
 *  platform. The three numbers below are shares of the TOTAL fee and must sum to 100, which is why Meteora's slice appears here.
 *  Default: creator 32 · platform 48, i.e. of the 80% Ember claims the creator gets 40% and the platform 60%.
 *  Set SOLANA_CREATOR_TAX_PCT / SOLANA_PLATFORM_TAX_PCT to change; they must sum to 100 − Meteora's share (so 32 + 48 = 80). */
export const METEORA_TAX_PCT = Number(process.env.SOLANA_METEORA_TAX_PCT || 20);
export const CREATOR_TAX_PCT = Number(process.env.SOLANA_CREATOR_TAX_PCT || 32);
export const PLATFORM_TAX_PCT = Number(process.env.SOLANA_PLATFORM_TAX_PCT || (100 - METEORA_TAX_PCT - CREATOR_TAX_PCT));
if (Math.abs(METEORA_TAX_PCT + CREATOR_TAX_PCT + PLATFORM_TAX_PCT - 100) > 0.001) throw new Error(`fee split must sum to 100 (meteora ${METEORA_TAX_PCT} + creator ${CREATOR_TAX_PCT} + platform ${PLATFORM_TAX_PCT})`);
/** Creator share of what Ember actually claims (Ember claims 100 − Meteora): 32 / 80 = 40% → 4000 bps (platform gets the other 60%). */
export const CREATOR_SHARE_BPS = process.env.SOLANA_CREATOR_SHARE_BPS ? Number(process.env.SOLANA_CREATOR_SHARE_BPS) : Math.round((CREATOR_TAX_PCT / (100 - METEORA_TAX_PCT)) * 10_000);
export const FEE_SPLIT = { meteoraPct: METEORA_TAX_PCT, creatorPct: CREATOR_TAX_PCT, platformPct: PLATFORM_TAX_PCT, creatorShareBps: CREATOR_SHARE_BPS };
/** Stock Basket coins have no creator side at all: of what Ember claims, 95% is the holders' pot and 5% the platform's (SOLANA_BASKET_HOLDERS_BPS), half the
 *  platform cut every other module carries. The keeper applies it at claim time, so it is global and takes effect on restart. */
export const BASKET_HOLDERS_BPS = Math.min(10_000, Math.max(0, Number(process.env.SOLANA_BASKET_HOLDERS_BPS || 9500)));
/** HOLDER MODULES get a bigger slice of what Ember claims than the creator's own wallet does. Of the 80% Ember claims: Keep it and Split (money
 *  to one person) keep the standard 40/60; every module whose money goes to the community (Holder rewards, Diamond Hands, SuperLotto, Sister,
 *  LP Farm, Milestone Vault, Deep Pool, Buyback & burn, Dip Defender, Top Buyer Bounty, Conviction, EMBER Booster) routes
 *  SOLANA_HOLDER_MODULE_SHARE_BPS (default 6000 = 60/40, i.e. 48% of the tax instead of 32%); Stock Basket keeps its 95/5. On Holder rewards
 *  and Top Buyer Bounty the creator picks how much of the side is the holders' (holdersBps), so the bonus scales with that pick: 100% to
 *  holders earns the full 60, 50/50 earns 50, and a coin that keeps everything for the creator stays at 40. Applied at claim time, so every
 *  coin on file gets it from the first claim after deploy. */
export const HOLDER_MODULE_SHARE_BPS = Math.min(10_000, Math.max(CREATOR_SHARE_BPS, Number(process.env.SOLANA_HOLDER_MODULE_SHARE_BPS || 6000)));
/** ui.138: the module share AFTER graduation (the platform's DAMM v2 position claims the fees). Unset = the same share as on the curve. Set it lower
 *  when the platform is to keep more of a graduated coin's fees and fund its module from the rest (SOLANA_MODULE_SHARE_GRADUATED_BPS=5000 → 50/50);
 *  Keep it, Split and X Money (money to a person) are not touched by it: they keep CREATOR_SHARE_BPS before and after. Never below the creator share. */
export const MODULE_SHARE_GRADUATED_BPS = process.env.SOLANA_MODULE_SHARE_GRADUATED_BPS ? Math.min(10_000, Math.max(CREATOR_SHARE_BPS, Number(process.env.SOLANA_MODULE_SHARE_GRADUATED_BPS))) : null;
export const isGraduated = l => Boolean(l?.dammPool || l?.graduatedAt || l?.graduated);
/** 🔥 ui.319: the platform coin's own share. $EMBER's Buyback & burn (the featured coin, on Burn) takes this much of every fee claim and the
 *  platform's treasury pile gets the rest; every other coin keeps its module share. SOLANA_FEATURED_SHARE_BPS, default 8000 (80% buys and burns). */
export const FEATURED_SHARE_BPS = Math.min(10_000, Math.max(CREATOR_SHARE_BPS, Number(process.env.SOLANA_FEATURED_SHARE_BPS || 8000)));
export const isFeaturedCoin = l => Boolean(l?.mint) && FEATURED_MINTS.includes(String(l.mint));
export const CREATOR_MODES = ['keep', 'split', 'xmoney']; /* 💵 X Money pays one person too: the standard 40/60 (ui.119) */
export const HOLDER_PICK_MODES = ['holders', 'bounty', 'reserve']; /* 🅧 ui.329: on a Reserve coin holdersBps is the share of the module side that goes INTO the reserve, so the bonus scales with it like Holder rewards */
/** 👀 fomode: nothing to the creator; SOLANA_FOMO_SHARE_BPS (default 8000 = 80/20) of what Ember claims goes to the FOMO leaderboard trader picked at
 *  launch, on the curve and after graduation (the platform's DAMM v2 position claims the fees, the keeper forwards the share). Never below the creator share. */
export const FOMO_SHARE_BPS = Math.min(10_000, Math.max(CREATOR_SHARE_BPS, Number(process.env.SOLANA_FOMO_SHARE_BPS || 8000)));
export const ALL_MODES = ['keep', 'split', 'holders', 'burn', 'dip', 'bounty', 'deep', 'lp', 'diamond', 'vault', 'sister', 'perp', 'predict', 'booster', 'lotto', 'basket', 'window' /* 🪟 the Discount Window: a Stock Basket with a gate, the basket's share */, 'fomo', 'xmoney', 'gacha', 'ghost', 'veil', 'paper', 'tollgate', 'reflection', 'turnstile', 'ipobell', 'friends', 'redpacket', 'blackout', 'wall', 'bedrock', 'farm', 'citadel'] /* ⛏ the four DLMM Pro modules route the whole module side into the coin's own pool: the holder-module share */ /* 🧧🌑 the two Privacy Rings modules are holder modules: the holder-module share */ /* ui.257: the toll family and the IPO Bell, holder-module share */ /* 👾 ui.314: Friends pays the holders like Reflection */; /* ui.187 👻🕶️: holder modules paid to one-time addresses */
/** 🎴 Gacha (ui.160): like the basket, nothing to the creator; SOLANA_GACHA_SHARE_BPS of what Ember claims buys the packs (default 95%), the platform keeps the rest. */
export const GACHA_SHARE_BPS = Math.min(10_000, Math.max(0, Number(process.env.SOLANA_GACHA_SHARE_BPS || 9500)));
/** The share of a claim that is routed by the coin's module (the rest is the platform's). */
export function shareBpsFor(l) {
  const mode = String(l?.mode || 'keep'); if (isFeaturedCoin(l) && mode === 'burn') return FEATURED_SHARE_BPS; /* 🔥 ui.319: the platform coin's buyback takes 80% */ if (mode === 'basket' || mode === 'window') return BASKET_HOLDERS_BPS; if (mode === 'gacha') { const own = Number(l?.gachaShareBps); return Number.isInteger(own) && own >= 1000 && own <= 10_000 ? own : GACHA_SHARE_BPS; } /* ui.172: a per-coin share set at launch by an operator (the pull: 100%) */ if (mode === 'fomo') return FOMO_SHARE_BPS;
  if (mode === 'dividend') return dividendSplit().shareBps; /* 🅧 ui.329: the platform keeps SOLANA_DIVIDEND_PLATFORM_BPS (33%); the module side (67%) is the deployer's 17 and the buyback's 50 */
  if (CREATOR_MODES.includes(mode) || !(ALL_MODES.includes(mode) || WHITELABEL_MODES.includes(mode))) return CREATOR_SHARE_BPS;
  const moduleBps = MODULE_SHARE_GRADUATED_BPS !== null && isGraduated(l) ? MODULE_SHARE_GRADUATED_BPS : HOLDER_MODULE_SHARE_BPS; /* ui.138 */
  if (HOLDER_PICK_MODES.includes(mode)) { const h = Math.max(0, Math.min(10_000, Number(l?.holdersBps ?? 10_000))); return Math.round(CREATOR_SHARE_BPS + (moduleBps - CREATOR_SHARE_BPS) * h / 10_000); }
  return moduleBps;
}
/** ui.202 Gacha boost: on a Gacha coin the platform's own part of every fee claim is added to THAT coin's pack pot (the USDC that buys packs)
 *  instead of the treasury, so packs open sooner. SOLANA_GACHA_PLATFORM_BOOST_PCT = how much of the platform part goes to the pot (default 100,
 *  0 = off). routeBpsFor is what the keeper routes to the module and stamps on the claim row; shareBpsFor stays the coin's base share. */
export const GACHA_PLATFORM_BOOST_PCT = (() => { const v = Number(String(process.env.SOLANA_GACHA_PLATFORM_BOOST_PCT ?? '100').trim().split(/\s/)[0]); return Number.isFinite(v) ? Math.min(100, Math.max(0, v)) : 100; })();
export function routeBpsFor(l) { const base = shareBpsFor(l); if (String(l?.mode || '') !== 'gacha' || !(GACHA_PLATFORM_BOOST_PCT > 0)) return base; return Math.min(10_000, base + Math.round((10_000 - base) * GACHA_PLATFORM_BOOST_PCT / 100)); }
export const routePctFor = l => Math.round((100 - METEORA_TAX_PCT) * routeBpsFor(l) / 100) / 100;
/** The same as a percentage of the TAX (what the studio and the coin page show): 32 for Keep it, 48 for a holder module, 64 for fomode, 76 for Stock Basket. */
export const sharePctFor = l => Math.round((100 - METEORA_TAX_PCT) * shareBpsFor(l) / 100) / 100;
/** Every module's share, for the economics endpoint: { keep: { shareBps: 4000, pctOfTax: 32 }, holders: { shareBps: 6000, pctOfTax: 48 }, … } (holder-pick modes at 100% holders).
 *  ⚙️ ui.327: only the modules SOLANA_MODES_ALLOWED offers, when it is set. 🅧 ui.329: the opt-in modules (dividend, reserve) appear only when it names them. */
export const shareByMode = (allowed = allowedModes()) => Object.fromEntries([...ALL_MODES, ...WHITELABEL_MODES.filter(m => allowed?.includes(m))].filter(m => !allowed || allowed.includes(m)).map(m => [m, { shareBps: shareBpsFor({ mode: m, holdersBps: 10_000 }), pctOfTax: sharePctFor({ mode: m, holdersBps: 10_000 }), ...(MODULE_SHARE_GRADUATED_BPS !== null ? { graduatedShareBps: shareBpsFor({ mode: m, holdersBps: 10_000, graduated: true }), graduatedPctOfTax: sharePctFor({ mode: m, holdersBps: 10_000, graduated: true }) } : {}) }]));
export const MAX_SPLIT_WALLETS = 5;
const PROGRAMS = [...PROGRAM_ADDRESSES];

/** Addresses that may never receive a creator-side payout: platform wallet, programs/authorities (derived from the SDKs, ui.70). */
export const PROGRAM_AUTHORITIES = [...POOL_AUTHORITIES, DBC_PROGRAM, DAMM_V2_PROGRAM, DLMM_PRO_PROGRAM];
export function forbiddenRecipients() {
  const set = new Set([...PROGRAMS, ...PROGRAM_AUTHORITIES]);
  try { set.add(platformPubkey().toBase58()); } catch {}
  for (const k of String(process.env.SOLANA_FORBIDDEN_RECIPIENTS || '').split(',')) if (k.trim()) set.add(k.trim());
  return set;
}

export const isWallet = w => { try { return PublicKey.isOnCurve(new PublicKey(String(w)).toBytes()); } catch { return false; } };
/** Any valid 32-byte address, on the curve or not (a program-derived smart wallet can own token accounts and receive SOL). Only fomode uses it: those wallets come from FOMO, never from a form. */
export const isPubkey = w => { try { return new PublicKey(String(w)).toBytes().length === 32; } catch { return false; } };
/** `@handle` (X), `github:username` or `twitch:username` (ui.140): a person as a fee recipient. Normalised to lowercase, `@` kept for X. */
export const isXHandle = w => isSocialRecipient(w);
export const normX = w => { const p = parseSocial(w); return p ? p.display : '@' + String(w || '').trim().replace(/^@/, '').toLowerCase(); };
/** True when `w` is the platform's own wallet - a coin launched from it pays its creator side to itself (no transfer needed). */
export const isPlatformWallet = w => { try { return String(w) === platformPubkey().toBase58(); } catch { return false; } };

/**
 * Validate and normalise split instructions. Returns { ok, splits, errors }.
 * - ≤ 5 unique on-curve wallets, none forbidden, weights normalised to exactly 10 000 bps.
 * - Empty input ⇒ 100% to `creator` (the launching/on-chain creator wallet).
 */
export function validateSplits(input, creator) {
  const errors = []; const forbidden = forbiddenRecipients(); const rows = Array.isArray(input) ? input : [];
  const seen = new Set(); const splits = [];
  for (const r of rows) { let wallet = String(r?.wallet || '').trim(); const bps = Math.round(Number(r?.bps || 0)); if (!wallet && !bps) continue;
    if (isXHandle(wallet)) wallet = normX(wallet); else if (!isWallet(wallet)) { errors.push(`${wallet || '(empty)'}: not a wallet address, @handle, github:username or twitch:username`); continue; }
    if (forbidden.has(wallet)) { errors.push(`${wallet.slice(0, 6)}…: platform or program address cannot receive creator fees`); continue; }
    if (seen.has(wallet)) { errors.push(`${wallet.slice(0, 6)}…: listed twice`); continue; }
    if (!(bps > 0)) { errors.push(`${wallet.slice(0, 6)}…: weight must be > 0`); continue; }
    seen.add(wallet); splits.push({ wallet, bps }); }
  if (splits.length > MAX_SPLIT_WALLETS) errors.push(`at most ${MAX_SPLIT_WALLETS} wallets`);
  if (!splits.length) { if (!isWallet(creator)) errors.push('creator wallet invalid'); else if (forbidden.has(creator) && !isPlatformWallet(creator)) errors.push('creator wallet is a program address'); return { ok: errors.length === 0, splits: errors.length ? [] : [{ wallet: creator, bps: 10_000 }], errors }; }
  const total = splits.reduce((a, s) => a + s.bps, 0); let acc = 0; const norm = splits.map((s, i) => { const b = i === splits.length - 1 ? 10_000 - acc : Math.floor(s.bps * 10_000 / total); acc += b; return { wallet: s.wallet, bps: b }; });
  return { ok: errors.length === 0, splits: errors.length ? [] : norm, errors };
}

/**
 * Distribution of a claimed amount (raw quote units) for one pool.
 * @param {object} p { claimedRaw (bigint|string), creatorRaw?, mode, splits, onChainCreator }
 * Returns { platformRaw, creatorRaw, recipients:[{wallet, raw}], mode } and throws if any invariant fails.
 */
export function computeDistribution({ claimedRaw, creatorRaw: creatorOverride, mode = 'keep', holdersBps, splits = [], onChainCreator, fomoWallet }) {
  const claimed = BigInt(String(claimedRaw || '0')); if (claimed < 0n) throw new Error('negative claim');
  const creatorRaw = creatorOverride !== undefined ? BigInt(String(creatorOverride)) : claimed * BigInt(shareBpsFor({ mode, holdersBps })) / 10_000n; /* the module's share of the claim: 40% Keep it / Split, 60% holder modules, 95% Stock Basket */ if (creatorRaw > claimed) throw new Error('creator share exceeds claim'); const platformRaw = claimed - creatorRaw;
  const forbidden = forbiddenRecipients();
  if (mode === 'fomo') { // 👀 the whole side to the FOMO trader pinned at launch: never the creator, never a program or platform address, never a typed wallet
    const w = String(fomoWallet || ''); if (!isPubkey(w)) throw new Error('fomode: no verified FOMO wallet on this coin'); if (forbidden.has(w)) throw new Error(`invariant: forbidden recipient ${w}`); if (onChainCreator && w === String(onChainCreator)) throw new Error('fomode: the recipient cannot be the creator');
    return { mode, claimedRaw: claimed.toString(), platformRaw: platformRaw.toString(), creatorRaw: creatorRaw.toString(), recipients: creatorRaw > 0n ? [{ wallet: w, raw: creatorRaw.toString() }] : [] };
  }
  if (mode !== 'split' && mode !== 'keep') { // burn / holders / lotto / lp route the creator side through the module; no direct recipients here
    return { mode, claimedRaw: claimed.toString(), platformRaw: platformRaw.toString(), creatorRaw: creatorRaw.toString(), recipients: [] };
  }
  const v = validateSplits(mode === 'keep' ? [] : splits, onChainCreator); if (!v.ok) throw new Error(`invalid splits: ${v.errors.join('; ')}`);
  let remaining = creatorRaw; const recipients = v.splits.map((s, i) => { const raw = i === v.splits.length - 1 ? remaining : creatorRaw * BigInt(s.bps) / 10_000n; remaining -= raw; return { wallet: s.wallet, raw: raw.toString() }; });
  // invariants
  const sum = recipients.reduce((a, r) => a + BigInt(r.raw), 0n); if (sum !== creatorRaw) throw new Error(`invariant: recipients ${sum} ≠ creator share ${creatorRaw}`);
  for (const r of recipients) { if (forbidden.has(r.wallet) && !isPlatformWallet(r.wallet)) throw new Error(`invariant: forbidden recipient ${r.wallet}`); if (!isWallet(r.wallet) && !isXHandle(r.wallet)) throw new Error(`invariant: not a wallet ${r.wallet}`); }
  if (sum + platformRaw !== claimed) throw new Error('invariant: total mismatch');
  return { mode, claimedRaw: claimed.toString(), platformRaw: platformRaw.toString(), creatorRaw: creatorRaw.toString(), recipients };
}
