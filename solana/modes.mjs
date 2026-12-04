import { emergencyEnabled, assertLegacyMoneyPath } from './emergency-policy.mjs';
import { machinePriceCached, gachaView as gachaViewSync0, GACHA, isMix } from './gacha.mjs';
const gachaViewSync = (l, s) => { try { return gachaViewSync0(l || {}, s, { quoteUsd: Number(s?.lastUsd || 0) }); } catch { return null; } }; /* 🎴 ui.160: the gacha floor is one pack (sync, from the cached machine table) */
import { fomoPaused } from './fomo.mjs';
// Ember fee modules: how the creator side (80%) of each pool's tax is routed by the platform keeper.
//   keep    → 100% to the creator wallet                                   every 15 min
//   split   → up to 5 wallets by weight                                    every 15 min
//   holders → `holdersBps` of the creator side to holders pro-rata by balance, the rest to the creator.
//             Paid in the pair token (e.g. NVDAx) or converted to SOL (`payInQuote`). Creator excluded.   every 15 min
//   burn    → buy the token back (curve, or Jupiter after graduation) and burn it                          every 15 min
//   lotto   → SuperLotto: the whole creator side fills a pot; every 30 min 10 holders win it, drawn with
//             weight ⌊√balance⌋+1 from a sha256(finalized blockhash ‖ pool ‖ round) seed. Requires the 3% tax.
// Rounds under `minUsd` accumulate; after MAX_EMPTY_ROUNDS empty rounds the dust is swept to the platform.
import fs from 'node:fs';
import path from 'node:path';
import { PublicKey, Transaction, TransactionInstruction, VersionedTransaction, SystemProgram, LAMPORTS_PER_SOL } from '@solana/web3.js';
import { createHash } from 'node:crypto';
import { getAssociatedTokenAddressSync, createAssociatedTokenAccountIdempotentInstruction, createTransferCheckedInstruction, createBurnCheckedInstruction, getAccount, TOKEN_PROGRAM_ID, TOKEN_2022_PROGRAM_ID } from '@solana/spl-token';
import { lastTradeAtOf, neverSellEmber, deepEmberZap, solanaConnection, platformKeypair, jupiterUsdPrice, prepareEntrySwap, listLaunches, listLaunchesAll, saveLaunches, loadQuoteRegistry, prepareSwap, poolState, SOL_MINT_ADDRESS, USDC_MINT, sendRaw, withPriorityFee, marketSnapshot, tradesBetween, FEATURED_MINTS, invalidateMarkets } from './dbc.mjs';
import { rpcEndpoints } from './rpc.mjs'; // ui.197: payout concurrency follows the RPC budget
import { moduleHeldRaw } from './keeper-select.mjs'; // ui.204: money a module holds beyond its pot (a Gacha coin's USDC) makes its round due
import { emit } from './events.mjs';
import * as NY from './nyclose.mjs'; /* ui.257: the New York close, the IPO Bell's clock */
import { recordPayout, recordWalletPayouts, payoutsFor, payoutsForPool } from './ledger.mjs';
import { PROGRAM_ADDRESSES, payable, aggregateHolders } from './authorities.mjs';
import { computeDistribution, validateSplits, shareBpsFor, routeBpsFor, BASKET_HOLDERS_BPS, FOMO_SHARE_BPS, isPubkey } from './policy.mjs';
import { HANDLE_RE as FOMO_HANDLE_RE, normHandle as normFomoHandle } from './fomo.mjs';
import { normalizePerp, PERP, publicCoin as perpView } from './perp.mjs';
import { PREDICT, CATEGORIES as PREDICT_CATEGORIES, summary as predictSummary } from './predict.mjs';
import { XMONEY, coinView as xmoneyView, normHandle as normXHandle, isHandle as isXHandle } from './xmoney.mjs';
import { normalizeBasket, basketEarmark, pushErrorText } from './basket.mjs';
import { atomicWrite, readJsonSafe } from './fsutil.mjs';
import { VEIL_NOTE_USD, normalizeVeilNote, veilView as veilViewSync } from './veil.mjs';
import { ghostCount } from './ghost.mjs';
import * as FL from './floor.mjs'; /* 🏛 ui.270: The Floor, four social modules for PreStocks pairs, paid at the New York close */
import * as TS from './tessera.mjs'; /* 🧩 ui.279: Tessera, three modules for Tessera pairs (Mosaic, Relay, Pulse), paid at the New York close */
import * as REF from './referrals.mjs'; /* 🏛 ui.270: the Roadshow reads the day's referrers */
import { allowedModes, modeAllowed, filterModes, dividendSplit, dividendSides } from './whitelabel.mjs'; /* ⚙️ ui.327: SOLANA_MODES_ALLOWED · 🅧 ui.329: the Dividend split */
import { normalizeReserve, RESERVE } from './reserve.mjs'; /* 🅧 ui.329: the Reserve Engine's launch form (the round and the redemptions are imported where they run) */
import { RINGS } from './rings.mjs';
import { SEALED, SEAL_DAYS, isSealedMode, normalizeSealDays, sealedView } from './sealed.mjs';
import { WINDOW, windowReady, normalizeWindow } from './window.mjs'; /* 🪟 the Discount Window: a Stock Basket behind Parity's gate (solana/parity.mjs) */
import { PRO } from './pro.mjs'; /* ⛏ the DLMM Pro modules: The Wall, Bedrock, Farm, Citadel (solana/pro.mjs is the engine, solana/pro-route.mjs the router's side) */
import { isProMode, PRO_EMOJI, PRO_POLICY, bookSummary as proSummary, hasWork as proHasWork } from './pro-core.mjs';
export { allowedModes, modeAllowed };
/** ⚙️ ui.327: the modules this deployment offers (`{ id: entry }`): MODES itself unless SOLANA_MODES_ALLOWED narrows it. What /quotes hands the studio. Pure. */
export function modesOffered(allowed = allowedModes()) { return filterModes(MODES, allowed); }
const ghostStatsSync = () => ({ ghosts: ghostCount() });

const CLOCK_MIN = Number(process.env.SOLANA_MODULE_MINUTES || 15);
// 👀 fomode can be PAUSED by the operator (shown as "paused", no new fomode launch is accepted); coins already launched keep paying the wallet pinned
// at their launch. OPEN by default since ui.66. FOMO_PAUSED is the env default a fresh server starts with (SOLANA_FOMO_PAUSED=1 pauses); the admin
// panel's toggle (solana/fomo.mjs setFomoPaused, kept in the registry file) wins over it: `fomoPaused()` is the truth.
export const FOMO_PAUSED = String(process.env.SOLANA_FOMO_PAUSED ?? '').trim() === '1';
export { fomoPaused } from './fomo.mjs';
const BURN_MIN = Number(process.env.SOLANA_BURN_MINUTES || 5);
/** 🔥 ui.124: the platform coin's own Buyback & burn runs on its own fast lane: every SOLANA_FEATURED_BURN_MINUTES (3) once the pot is worth
 *  SOLANA_FEATURED_BURN_MIN_USD ($1, two transactions cost cents), never parked, never swept as dust, never frozen. The keeper arms a timer
 *  for it beside the main tick (solana/keeper.mjs startKeeper). */
export const FEATURED_BURN = { get intervalMin() { return Math.max(1, Number(process.env.SOLANA_FEATURED_BURN_MINUTES || 3)); }, get minUsd() { return Math.max(0.1, Number(process.env.SOLANA_FEATURED_BURN_MIN_USD || 1)); } };
export const isFeaturedBurn = (l, mode = l?.mode) => Boolean(l) && FEATURED_MINTS.includes(l.mint) && mode === 'burn';
/** Dust that leaves a module goes to the platform treasury queue - never left as untracked balance. The keeper books it. */
export function bookDustToTreasury(l, raw, dec) { try { const st = readModeState(); const q = st['treasury#dust'] || { items: [] }; q.items = [...(q.items || []).slice(-500), { mint: l.quoteMint, ticker: l.quoteTicker, decimals: dec, raw: raw.toString(), pool: l.pool, at: Math.floor(Date.now() / 1000) }]; st['treasury#dust'] = q; writeModeState(st); } catch {} }
export function takeDustForTreasury() { const st = readModeState(); const q = st['treasury#dust']; if (!q?.items?.length) return []; const items = q.items; st['treasury#dust'] = { items: [] }; writeModeState(st); return items; }
export const STALE_HOURS = Number(process.env.SOLANA_STALE_HOURS || 12); export const STALE_FLOOR_USD = Number(process.env.SOLANA_STALE_FLOOR_USD || 5);
/** Global routing freeze: while now < this, the keeper claims fees into the platform wallet and books them, but pays NOTHING out -
 *  no holder rounds, draws, jackpots, creator payouts, splits, dips, bounties, vault releases, Conviction steps or treasury sweeps.
 *  Only the featured coin's Buyback & burn keeps running. SOLANA_ROUTING_FREEZE_UNTIL = ISO time (e.g. 2026-09-18T00:00:00Z) or
 *  SOLANA_ROUTING_FREEZE_HOURS = hours from the moment the service starts. Pots pay out in full when the window ends. */
const FREEZE_START = Math.floor(Date.now() / 1000);
export const ROUTING_FREEZE_UNTIL = () => { const iso = String(process.env.SOLANA_ROUTING_FREEZE_UNTIL || '').trim(); if (iso) { const t = Date.parse(iso); if (t > 0) return Math.floor(t / 1000); } const h = Number(process.env.SOLANA_ROUTING_FREEZE_HOURS || 0); return h > 0 ? FREEZE_START + Math.round(h * 3600) : 0; };
export const routingFrozen = () => emergencyEnabled() || ROUTING_FREEZE_UNTIL() > Math.floor(Date.now() / 1000); // buyback & burn runs on its own, faster clock
const LOTTO_MIN = Number(process.env.SOLANA_LOTTO_MINUTES || 30);
const BASKET_MIN = Number(process.env.SOLANA_BASKET_MINUTES || 60); const BASKET_MIN_USD = Number(process.env.SOLANA_BASKET_MIN_USD || 10); const BASKET_MIN_HOLD = Number(process.env.SOLANA_BASKET_MIN_HOLD || 100_000); const BASKET_MIN_PER_ASSET_USD = Number(process.env.SOLANA_BASKET_MIN_PER_ASSET_USD || 1);
const BOOSTER_MIN = Number(process.env.SOLANA_BOOSTER_MINUTES || 10); const BOOSTER_MIN_USD = Number(process.env.SOLANA_BOOSTER_MIN_USD || 5);
export const EMBER_MINT = process.env.EMBER_MINT || FEATURED_MINTS[0] || '5dvXTZ5qwgafnHtwu3Ls3QrWx1U4LQsFeCuJgkk4QEC6';
export const LOTTO_WINNERS = Number(process.env.SOLANA_LOTTO_WINNERS || 10);
export const LOTTO_FEE_BPS = 300;
export const MODES = {
  keep: { label: 'Keep it', intervalMin: CLOCK_MIN, minUsd: 1, blurb: 'Your 80% lands in your wallet every 15 minutes, in the pair token.' },
  split: { label: 'Split', intervalMin: CLOCK_MIN, minUsd: 1, blurb: 'Your 80% is forwarded to up to 5 wallets by weight every 15 minutes.' },
  holders: { label: 'Holder rewards', intervalMin: CLOCK_MIN, minUsd: 10, blurb: 'Choose how much of your 80% goes to holders (by balance) and how much to you. Paid every 30 minutes once the pot is worth $10, to the top 2,000 wallets holding at least 0.005% of supply, in the pair token or SOL.' },
  ghost: { label: '👻 Ghost', intervalMin: CLOCK_MIN, minUsd: 10, blurb: 'Holder rewards nobody can trace. Every 30 minutes the whole module side goes to holders by balance, in the pair token, but a holder who went ghost is paid at a fresh one-time address only they can find and spend: the chain never shows which wallet a reward went to. Holders who did not go ghost are paid as usual.' },
  veil: { label: '🕶️ Veil', intervalMin: CLOCK_MIN, minUsd: 10, get noteSizes() { return VEIL_NOTE_USD; }, blurb: 'Private mode. Rewards are cut into equal notes ($5, $10 or $25, picked at launch) and each note is sent on its own, at a random moment in the next half hour, to a fresh one-time address: no amount says which holder, no timing says which round, no address says who. Only ghost holders are paid; everyone else accrues until they go ghost.' },
  burn: { label: 'Buyback & burn', intervalMin: BURN_MIN, minUsd: 10, blurb: `Your 80% buys the token back and burns it every ${BURN_MIN} minutes.` },
  dip: { label: 'Dip Defender', intervalMin: CLOCK_MIN, minUsd: 10, blurb: 'Your 80% fills a war chest in the pair token. The keeper only buys and burns when the price is a chosen % below its 24h high. The coin buys its own dip.' },
  bounty: { label: 'Top Buyer Bounty', intervalMin: CLOCK_MIN, minUsd: 10, winners: 3, blurb: 'Every 15 minutes the 3 biggest net buyers of the round split your 80% (50 / 30 / 20), paid in the pair token. A volume engine.' },
  deep: { label: 'Deep Pool', intervalMin: CLOCK_MIN, minUsd: 20, blurb: 'Your 80% becomes your own liquidity. On the curve it pays holders; after graduation, 70% is zapped into your DAMM v2 pool as permanent depth and 30% funds a Meteora reward stream for anyone who adds liquidity next to it. Deeper book, more volume, more fees, back into the book.' },
  lp: { label: 'LP Farm', intervalMin: CLOCK_MIN, minUsd: 10, blurb: 'Your 80% goes to holders while the coin is on its curve; after graduation it goes to the liquidity providers of the DAMM v2 pool, pro-rata by liquidity, every 30 minutes. Deep liquidity, paid for by the coin itself.' },
  diamond: { label: 'Diamond Hands', intervalMin: Number(process.env.SOLANA_HOLDERS_MINUTES || 30), minUsd: Number(process.env.SOLANA_HOLDERS_MIN_USD || 10), maxRecipients: Number(process.env.SOLANA_HOLDERS_MAX_RECIPIENTS || 2000), blurb: 'Holder rewards that grow the longer you hold. Your share is weighted by balance × a tenure multiplier: 1× for the first day, 1.5× after 24 h, 2× after 3 days, 3× after 7 days. Sell any of your bag and your clock restarts at 1×. Same 30-minute round, paid in the pair token.' },
  vault: { label: 'Milestone Vault', intervalMin: 5, minUsd: 1, blurb: 'Fees are escrowed in a vault and released to holders only when the coin hits its milestones: a slice of the vault at each market-cap step (2×, 5×, 10× the graduation cap). Miss the deadline and the Council votes: pay it out, burn it, or extend. Fees that pay you when the coin wins.' },
  sister: { label: 'Sister coin', intervalMin: Number(process.env.SOLANA_HOLDERS_MINUTES || 30), minUsd: Number(process.env.SOLANA_HOLDERS_MIN_USD || 10), maxRecipients: Number(process.env.SOLANA_HOLDERS_MAX_RECIPIENTS || 2000), blurb: 'Your 80% goes to the holders of another Ember coin. A bigger community adopts your launch, or your coin rewards the one it grew out of. Same 30-minute holder round, paid in the pair token.' },
  perp: { label: 'Conviction', enabled: PERP.enabled, soon: !PERP.enabled, intervalMin: 5, minUsd: 1, blurb: 'Fees take a position. Your 80% opens a leveraged long or short on the asset your coin believes in: SOL, ETH or wBTC on Jupiter Perps. Profits are harvested every +25% and paid out: half to a holder round, 30% to buy & burn the coin, the rest to burn $EMBER. Base tiers 2× · 3× · 5×.' },
  predict: { label: 'Predict', get enabled() { return PREDICT.enabled; }, get soon() { return !PREDICT.enabled; }, intervalMin: Number(process.env.EMBER_PREDICT_ROUND_MINUTES || 60), minUsd: 10, get stakeBps() { return PREDICT.stakeBps; }, categories: PREDICT_CATEGORIES, blurb: 'Fees that bet on the world. Every hour half of your 80% pays the holders straight away and half is the stake: for 45 minutes the holders vote, signed and gas-free, on which Jupiter prediction market it goes to and whether YES or NO, then Ember buys the contracts. Sold at half its cost or at +80%, otherwise held to the result, where every right contract pays $1. Whatever comes back is the prize: 100% to the holders. Nobody voted? The stake waits for the next hour.' },
  booster: { label: 'EMBER Booster', intervalMin: BOOSTER_MIN, minUsd: BOOSTER_MIN_USD, blurb: `Your 80% buys $EMBER and burns it every ${BOOSTER_MIN} minutes, whatever the pair. Rounds under $${BOOSTER_MIN_USD} wait for the next one. Every trade of your coin makes $EMBER scarcer.` },
  lotto: { label: 'SuperLotto', intervalMin: LOTTO_MIN, minUsd: 10, winners: LOTTO_WINNERS, requiredFeeBps: LOTTO_FEE_BPS, blurb: `Your 80% fills a pot. Every ${LOTTO_MIN} minutes ${LOTTO_WINNERS} holders share four fifths of it. Odds scale with √balance, so small bags win too. The last fifth rolls into a Daily Jackpot: one holder takes it all at 00:00 UTC. Verifiable draws seeded by a finalized blockhash. 3% tax only.` },
  fomo: { label: 'fomode👀', get enabled() { return !fomoPaused(); }, soon: false, get paused() { return fomoPaused(); }, intervalMin: CLOCK_MIN, minUsd: 1, feeBps: 200, graduateUsd: 40_000, airdropPct: 10, flameAirdropPct: 60, flameAirdropPcts: [50, 60], shareBps: FOMO_SHARE_BPS, flameBlurb: `Flame: the same trader gets 50% or 60% of the supply at graduation instead of 10% (Flame 50 / Flame 60, your pick), and every fee goes to the holders, pro-rata, every 15 minutes. Nobody else is paid: not you, not the trader. Fixed: 2% tax, $40K graduation.`, blurb: `Nothing to you: ${FOMO_SHARE_BPS / 100}% of what Ember claims goes to one trader on the FOMO leaderboard, picked by X handle. Their wallet comes from fomo.family, not from a form, and is paid automatically every 15 minutes, on the curve and after graduation. At graduation 10% of the supply is airdropped to them. Fixed: 2% tax, $40K graduation.` },
  xmoney: { label: 'X Money', get enabled() { return XMONEY.enabled; }, get soon() { return !XMONEY.enabled; }, intervalMin: CLOCK_MIN, minUsd: 1, get cutBps() { return XMONEY.cutBps; }, get milestones() { return XMONEY.milestones; }, get sender() { return XMONEY.sender; }, get expiryDays() { return XMONEY.expiryDays; }, get paybox() { return XMONEY.paybox; }, blurb: 'Name any X handle. Your side is turned into USDC and booked to that person in dollars; at milestones ($5, $10, $20, $50, $100 …) the keeper sends it on-chain, straight to the wallet MoonPay\'s PayBox links to their X account, with the transaction as the public receipt. 70% is theirs, Ember keeps 30%. They claim by opening PayBox, connecting X and turning on "Let people pay me"; until then every cent waits, booked under their handle.' },
  gacha: { label: 'Gacha', get intervalMin() { return GACHA.intervalMin; }, get minUsd() { return GACHA.minUsd; }, /* ui.166: parsed once, in gacha.mjs: a pasted comment or unit after the number no longer makes the slot NaN */ blurb: `Nothing to you: ${routeBpsFor({ mode: 'gacha' }) / 100}% of what Ember claims buys Jupiter Gacha packs (Collector Crypt's machines: Pokémon, Dragon Ball, One Piece, Sport, Riftbound slabs and vaulted watches, tokenized on Solana; pick one machine or the roll across all of them). Every ${GACHA.intervalMin} minutes, as many packs as the pot affords are opened, one holder drawn per pack (odds by √balance, seed published), and the card lands straight in the winner's wallet: keep it, sell it back within 3 days, or ship it home.` },
  basket: { label: 'Stock Basket', intervalMin: BASKET_MIN, minUsd: BASKET_MIN_USD, holdersBps: BASKET_HOLDERS_BPS, quotes: ['SOL', 'USDC'], minHoldTokens: BASKET_MIN_HOLD, maxAssets: 30, blurb: `SOL or USDC pairs only, nothing to the creator: ${BASKET_HOLDERS_BPS / 100}% of what Ember claims fills a pot, ${100 - BASKET_HOLDERS_BPS / 100}% is the platform's. Every hour the pot buys the basket you pick at launch (up to 25 tokenized stocks plus ZEC, MET, JUP, HYPE or INJ, 30 at most) and the stocks go to every wallet holding 100,000+ of your coin, by balance. Pushed to wallets automatically, or claimed any time.` },
  /* 🪟 THE DISCOUNT WINDOW: launched as `window`, stored as a Stock Basket that carries `window: { capBps, sessions }` (solana/window.mjs). Open when EMBER_WINDOW=1 and the server has a Coingecko key. */
  window: { label: 'Discount Window', get enabled() { return windowReady().ready; }, get soon() { return !windowReady().ready; }, get why() { return windowReady().why; } /* what the studio says on the locked tile */, alias: 'basket', intervalMin: BASKET_MIN, minUsd: BASKET_MIN_USD, holdersBps: BASKET_HOLDERS_BPS, quotes: ['SOL', 'USDC'], minHoldTokens: BASKET_MIN_HOLD, maxAssets: 30, caps: WINDOW.caps, defaultCapBps: WINDOW.defaultCapBps, sessions: Object.keys(WINDOW.sessions), defaultSessions: WINDOW.defaultSessions, blurb: `A Stock Basket that only buys at or under par. SOL or USDC pairs only, nothing to the creator. Every hour the pot is cut into one slice per stock of your basket, and a stock is bought only when Parity puts its whole cost, the pool's gap to the real share plus the slice's own price impact, within the cap you pick (from half a percent under the share to one percent over). The swap itself is held to the same cap. A stock whose window is closed is skipped and its slice stays in the pot, which the next round cuts again; the stocks that are bought go to every wallet holding 100,000+ of your coin, by balance. Every round publishes what it saw and why it bought or waited. The gate needs the pools from the Coingecko API, the share's price and the token's multiplier read on chain: without all three it buys nothing.` },
  /* ui.257 · THE TOLL FAMILY (Meteora DBC 0.2.2, live since 2026-10-16): the coin itself carries a Token-2022 transfer fee, the toll, withheld on every transfer on every
     venue, forever (the fee authority is revoked at graduation). The keeper harvests it every 15 minutes and routes it; the module's pool-fee side is routed like
     its twin (burn, holders, lotto). toll.mjs moves the coin, this file moves the pair token. */
  tollgate: { label: 'Tollgate', intervalMin: Number(process.env.SOLANA_BURN_MINUTES || 15), minUsd: Number(process.env.SOLANA_BURN_MIN_USD || 1), toll: 'burn', twin: 'burn', blurb: 'A toll on every transfer, anywhere, forever. The coin carries a 1 to 10% Token-2022 transfer fee (yours to set at launch, fixed at graduation): every trade on Ember, Jupiter, Raydium or a plain wallet send withholds the toll in the coin, and every 15 minutes the keeper collects it and burns it. The pool fees buy the coin back and burn it too. Supply only ever shrinks, on every venue, long after graduation.' },
  reflection: { label: 'Reflection', intervalMin: Number(process.env.SOLANA_HOLDERS_MINUTES || 30), minUsd: Number(process.env.SOLANA_HOLDERS_MIN_USD || 10), maxRecipients: Number(process.env.SOLANA_HOLDERS_MAX_RECIPIENTS || 2000), toll: 'holders', twin: 'holders', blurb: 'The toll flows to the holders. The coin carries a 1 to 10% transfer fee withheld on every transfer on every venue; every 15 minutes the keeper collects it and sends it to every holder pro-rata, in the coin itself: hold, and the supply flows to you from every trade anyone makes, anywhere. The pool fees pay holders in the pair token on the usual 30-minute clock. Holding is the whole job.' },
  turnstile: { label: 'Turnstile', intervalMin: Number(process.env.SOLANA_LOTTO_MINUTES || 30), minUsd: Number(process.env.SOLANA_LOTTO_MIN_USD || 10), winners: 1, toll: 'lotto', twin: 'lotto', blurb: 'Every transfer pays the toll, one holder takes the pot. The coin carries a 1 to 10% transfer fee withheld on every transfer on every venue; every 15 minutes the keeper collects it and one holder wins all of it, drawn with weight floor(sqrt(balance)) + 1 from a finalized blockhash. The pool fees run the SuperLotto on top: ten winners every 30 minutes and the Daily Jackpot. 3% tax.' },
  /* ui.257 · IPO BELL (pre-IPO pairs only: PreStocks, Tessera): the pool fees wait all day in the pre-IPO share token and are paid to holders at the New York close */
  ipobell: { label: 'IPO Bell', intervalMin: 1440, minUsd: Number(process.env.SOLANA_HOLDERS_MIN_USD || 10), maxRecipients: Number(process.env.SOLANA_HOLDERS_MAX_RECIPIENTS || 2000), twin: 'holders', preIpo: true, blurb: 'Hold the meme, earn the pre-IPO stock. Pair with OpenAI, Anthropic, Anduril, Neuralink or any PreStocks / Tessera pre-IPO share: every fee of the day waits in that share token, and at the 4 pm New York closing bell the whole pot is paid to every holder pro-rata, in the pre-IPO share. One dividend a day, Monday to Friday; weekend fees ride into Monday. Nothing to the creator.' },
  /* 🏛 ui.270 · THE FLOOR (PreStocks pairs only): four social modules paid once a day at the New York close, in the pre-IPO share, to the people who did
     something for the coin that day. Campfire posts and votes, on-chain referrals, the issuer's price feed, the chain's holdings: everything is checkable. */
  earnings: { label: 'Earnings Call', intervalMin: 1440, minUsd: FL.FLOOR.minUsd, maxRecipients: FL.FLOOR.maxRecipients, floor: true, preStocks: true, blurb: 'Talk to earn. Every fee of the day waits in the pre-IPO share; at the 4 pm New York close it is paid to the holders who posted about the coin in Campfire that day ($SYMBOL in the post or the thread), weighted by holdings × heat. Heat is holder-weighted: a vote counts by the voter\u2019s bag, capped, so empty wallets move nothing. Quiet holders earn nothing (or 30%, your call). Nothing to the creator. PreStocks pairs only.' },
  roadshow: { label: 'Roadshow', intervalMin: 1440, minUsd: FL.FLOOR.minUsd, maxRecipients: FL.FLOOR.maxRecipients, floor: true, preStocks: true, blurb: 'Share to earn. Every wallet has a referral link to your coin; Meteora pays it 4% of the tax on every buy it brings, instantly, on-chain. At the New York close the whole fee side of the day is split among the day\u2019s referrers too, by the buy volume their links brought (or by the new wallets they brought, your call), in the pre-IPO share. Nothing to the creator. PreStocks pairs only.' },
  target: { label: 'Price Target', intervalMin: 1440, minUsd: FL.FLOOR.minUsd, maxRecipients: FL.FLOOR.maxRecipients, floor: true, preStocks: true, blurb: 'Call the close. Every holder makes one call a day on the pre-IPO share\u2019s price at the next 4 pm New York close (prestocks.com\u2019s own feed is the oracle). The closest call, the closest three, or the closest 10% of callers split the fee side of the day, by holdings, in the share. The calls are public on the coin page: the analyst room. Nothing to the creator. PreStocks pairs only.' },
  billboard: { label: 'Billboard', intervalMin: 1440, minUsd: FL.FLOOR.minUsd, maxRecipients: FL.FLOOR.maxRecipients, floor: true, preStocks: true, blurb: 'Ads. At the New York close a share of the day\u2019s fees (25, 50 or 75%) buys the coin\u2019s placement: the Billboard slot on Ember\u2019s home page, weighted by what each coin spent, and a post from @embercurve; that money becomes $EMBER and burns. The rest pays the three most-heated Campfire posts about the coin, 50 / 30 / 20, to whoever wrote them: the community makes the ads. Nothing to the creator. PreStocks pairs only.' },
  /* 🧩 ui.279 · TESSERA: three modules on Tessera pairs (T-SpaceX, T-Kalshi, T-OpenAI), paid once a day at the New York close in the share. Nothing to the creator. */
  mosaic: { label: 'Mosaic', intervalMin: 1440, minUsd: TS.TESSERA.minUsd, maxRecipients: TS.TESSERA.maxRecipients, tessera: true, blurb: 'Every tile counts. At the 4 pm New York close the day\u2019s fees are paid in the pre-IPO share in three tiles: the holders by balance, the day\u2019s net buyers by what they added (one wallet takes at most a quarter of that tile), and the newcomers who bought for the first time and still hold, equally. Pick the split: balanced (50 / 35 / 15), holders first (70 / 20 / 10) or traders first (30 / 50 / 20). An empty tile folds into the holders\u2019: the pot always pays. Nothing to the creator. Tessera pairs only.' },
  relay: { label: 'Relay', intervalMin: 1440, minUsd: TS.TESSERA.minUsd, maxRecipients: TS.TESSERA.maxRecipients, tessera: true, blurb: 'Keep the baton moving. A relay is a reply chain in Campfire about the coin ($SYMBOL): a post, a reply, a reply to the reply, each leg a different holder. At the 4 pm New York close the day\u2019s fees are paid in the pre-IPO share to the runners, by the longest relay each one ran: a four-leg relay pays its runners twice a two-leg one. Relays under the minimum (2 or 3 legs) do not count; nobody relayed, the pot carries. Nothing to the creator. Tessera pairs only.' },
  pulse: { label: 'Pulse', intervalMin: 1440, minUsd: TS.TESSERA.minUsd, maxRecipients: TS.TESSERA.maxRecipients, tessera: true, blurb: 'Show up every day. One post or comment about the coin in Campfire ($SYMBOL) a trading day keeps a holder\u2019s pulse; miss a day and the streak resets. At the 4 pm New York close the day\u2019s fees are paid in the pre-IPO share to the holders who pulsed, by streak length (capped at 7, 14 or 30 days): the 14th day pays fourteen times the first. Nobody pulsed, the pot carries. Nothing to the creator. Tessera pairs only.' },
  yolo: { label: 'YOLO', get enabled() { return yoloReadySync().ready; }, get soon() { return !yoloReadySync().ready; }, intervalMin: 60, minUsd: 5, twin: 'holders', blurb: 'Your fees trade on YOLO, Jupiter\u2019s 500x\u20131,000x venue on Solana, against the House, from the coin\u2019s own wallet: SOL, BTC or ETH, long or short, JupUSD as collateral. A round opens every hour by the coin\u2019s stance (coin flip, momentum, or a hedge of both sides); a bust ends it and the next one opens at once; a take-profit and a stop-loss the venue does not have close it early. Every win is paid by the House in JupUSD and goes to your holders (or compounds); every loss stays with the House. The coin\u2019s wallet, every trade and every payout are on the coin page. SOL, USDC or JupUSD pairs.' },
  friends: { label: 'Friends', get enabled() { return friendsReadySync().enabled; }, get soon() { return !friendsReadySync().enabled; }, intervalMin: Number(process.env.SOLANA_HOLDERS_MINUTES || 30), minUsd: Number(process.env.SOLANA_HOLDERS_MIN_USD || 10), maxRecipients: Number(process.env.SOLANA_HOLDERS_MAX_RECIPIENTS || 2000), toll: 'holders', twin: 'holders', blurb: '\ud83d\udc7e A coin paired with a pixel collection, every pixel on chain. Describe the collection in the studio and the agent draws it: a palette, up to 8 trait layers, rarities. At launch the collection mints into the vault\u2019s escrow in the open, the art is sealed on chain, and every Friend becomes the deed to a fixed slice of the supply: stake that many coins for a random Friend, hand one back for its coins, reroll for another. Friends trade on Tensor and Magic Eden like any NFT (4% royalty). The coin carries a 4% toll on every transfer, on the curve and after, on every venue, forever (to the holders or burned, your pick); the pool fees pay the holders.' },
  paper: { label: 'Paper Mill', get enabled() { return paperReadySync().ready; }, get soon() { return !paperReadySync().ready; }, intervalMin: 60, minUsd: 5, twin: 'holders', blurb: 'Your fees trade on Papertrade, 1000x synthetic BTC and ETH perps on Hyperliquid\u2019s chain, from the coin\u2019s own account. Every hour a round opens from the balance: coin flip, momentum, or a hedge of both sides. A LOSS mints $PAPER, the venue\u2019s token, which the coin stakes at once and never unstakes: staked $PAPER earns a share of every fee the whole venue collects, in USDC, forever. Those dividends are bridged home and paid to your holders every hour. SOL or USDC pairs only. The trading leg loses on average by the venue\u2019s design; the product is the staked $PAPER your fees buy.' },
  // 🧧🌑 The two modules that pay through Solana Privacy Rings (solana/sealed.mjs, solana/rings.mjs). Open for launches only when Rings are live on this server.
  redpacket: { label: 'Red Packet', get enabled() { return RINGS.enabled; }, get soon() { return !RINGS.enabled; }, get intervalMin() { return SEALED.redpacket.intervalMin; }, get minUsd() { return SEALED.redpacket.minUsd; }, get maxEnvelopes() { return SEALED.redpacket.maxEnvelopes; }, get luckBps() { return SEALED.redpacket.luckBps; }, get minSet() { return SEALED.minSet; }, sealDays: SEAL_DAYS, private: true,
    get blurb() { return `Sealed rewards on Solana Privacy Rings. Every ${SEALED.redpacket.intervalMin} minutes up to ${SEALED.redpacket.maxEnvelopes} holders in the Ring each get an envelope of SOL: ${100 - SEALED.redpacket.luckBps / 100}% of the pot by √balance, ${SEALED.redpacket.luckBps / 100}% by luck. The chain shows who got one, not what is inside. Every round is committed first and opened for everyone after 7, 30 or 90 days. With fewer than ${SEALED.minSet} holders in the Ring a round pays everyone in public.`; } },
  blackout: { label: 'Blackout', get enabled() { return RINGS.enabled; }, get soon() { return !RINGS.enabled; }, get intervalMin() { return SEALED.blackout.intervalMin; }, get minUsd() { return SEALED.blackout.minUsd; }, envelopes: SEALED.blackout.envelopes, get winnerBps() { return SEALED.blackout.winnerBps; }, get minSet() { return SEALED.minSet; }, sealDays: SEAL_DAYS, private: true,
    get blurb() { return `One hidden winner. Every ${SEALED.blackout.intervalMin / 60} hours ${SEALED.blackout.envelopes} sealed envelopes of SOL go out in one private transaction on Solana Privacy Rings: one holds ${SEALED.blackout.winnerBps / 100}% of the pot, and on chain all ${SEALED.blackout.envelopes} look the same. Nobody can tell who won until the winner withdraws or the round opens after 7, 30 or 90 days. With fewer than ${SEALED.minSet} holders in the Ring a round pays everyone in public.`; } },
  // ⛏ The four modules that live on Meteora DLMM Pro (solana/pro.mjs): the module side becomes orders and liquidity on the coin's own Pro pool, the coin
  // against SOL, created by the keeper on the coin's first round. Open for launches only when EMBER_DLMM_PRO=1; nothing goes to the creator.
  wall: { label: 'The Wall', pro: true, venue: 'Meteora DLMM Pro', get enabled() { return PRO.open; }, get soon() { return !PRO.open; }, get intervalMin() { return PRO.intervalMin; }, get minUsd() { return PRO.minUsd; }, get rungs() { return PRO_POLICY.wall.rungs; }, get guardMin() { return PRO_POLICY.guard.windowS / 60; },
    get blurb() { return `Your 80% becomes a wall of buy orders under the price. On the coin's own Meteora DLMM Pro pool (the coin against SOL, 0.5% fee) every round's fees stand as up to ${PRO_POLICY.wall.rungs} limit bids, about 1% apart, starting 1 to 2% under the lowest price of the last ${PRO_POLICY.guard.windowS / 60} minutes. Whoever sells into the wall is filled at the bid's exact price, on chain, in their own transaction; every ${PRO.intervalMin} minutes the keeper burns what the wall bought. A bid stays where it was placed until somebody sells into it: the wall never follows the price up, so pushing the price cannot lift it, and as the coin climbs its older bids become a floor beneath it. The SOL only ever leaves the wall by buying the coin. Nothing to the creator.`; } },
  bedrock: { label: 'Bedrock', pro: true, venue: 'Meteora DLMM Pro', get enabled() { return PRO.open; }, get soon() { return !PRO.open; }, get intervalMin() { return PRO.intervalMin; }, get minUsd() { return PRO.minUsd; }, get guardMin() { return PRO_POLICY.guard.windowS / 60; },
    get blurb() { return `Your 80% becomes liquidity under the price that nobody can ever pull. Every ${PRO.intervalMin} minutes the keeper adds SOL to the band just under the market on the coin's own Meteora DLMM Pro pool (about 10% wide) and locks it for good, on chain: it buys every dip that reaches it and sells again on the way back up, and no wallet, Ember's included, can withdraw it. The trading fees it earns come back in SOL and go under the price again. A floor that gets thicker with every fee. Nothing to the creator.`; } },
  farm: { label: 'Farm', pro: true, venue: 'Meteora DLMM Pro', get enabled() { return PRO.open; }, get soon() { return !PRO.open; }, get intervalMin() { return PRO.intervalMin; }, get minUsd() { return PRO.minUsd; },
    get blurb() { return `Your 80% pays whoever makes the market. The fees are streamed in SOL, 24 hours at a time, by Meteora's own program, to everyone whose liquidity is in range on the coin's own Meteora DLMM Pro pool, second by second, by liquidity. Add liquidity around the price from the coin page and the stream pays you on top of your share of the pool's trading fees. A day is funded once liquidity is there and sized on the liquidity that stays; what a day emits while nobody is in range comes back and joins the next day. A deeper book, paid for by the coin's own fees. Nothing to the creator.`; } },
  citadel: { label: 'Citadel', pro: true, venue: 'Meteora DLMM Pro', get enabled() { return PRO.open; }, get soon() { return !PRO.open; }, get intervalMin() { return PRO.intervalMin; }, get minUsd() { return PRO.minUsd; }, get split() { return PRO_POLICY.citadel; }, get rungs() { return PRO_POLICY.wall.rungs; }, get guardMin() { return PRO_POLICY.guard.windowS / 60; },
    /* the shares are written out in words: the site rewrites every "80%" and "20%" of a blurb to the deployment's own fee split (src/lib/i18n.tsx applySplit) */
    get blurb() { return 'All three, on one pool. Half of your 80% stands as The Wall (limit bids under the price; what they buy is burned), three tenths become Bedrock (liquidity locked under the price for good) and a fifth is the Farm (a daily SOL stream to liquidity in range), all on the coin\'s own Meteora DLMM Pro pool, the coin against SOL. Bids that burn, a floor nobody can pull, a book others are paid to deepen. Nothing to the creator.'; } },
  /* \ud83c\udd67 ui.329 \u00b7 the opt-in modules (`whitelabel: true`): offered only where SOLANA_MODES_ALLOWED names them; Ember never lists, launches or routes them. */
  dividend: { label: 'Dividend', whitelabel: true, intervalMin: BURN_MIN, minUsd: 10, get feeBps() { return dividendSplit().feeBps; }, get rules() { return dividendSplit(); }, blurb: 'A fixed 3% fee. Half of it buys the coin back and burns it, 17% goes to the deployer, 33% to the platform.' },
  reserve: { label: 'Reserve', whitelabel: true, intervalMin: CLOCK_MIN, minUsd: 10, maxAssets: 5, blurb: 'Fees buy up to five tokenized stocks into a reserve. Burn your coins to redeem your share of it, any time.' },
};
/** 🧧🌑 How long a sealed round's pot waits for an unreachable Ring before it is paid as a public holder round instead. */
const SEALED_WAIT_MAX_S = Math.max(1, Number(process.env.SOLANA_SEALED_WAIT_HOURS || 6)) * 3600;
export const DIP_IDLE_HOURS = Number(process.env.SOLANA_DIP_IDLE_HOURS || 48); // a chest that never triggers releases after this long
export const BOUNTY_SPLIT = [5000, 3000, 2000];
export const JACKPOT_BPS = Number(process.env.SOLANA_JACKPOT_BPS || 2000);      // share of every SuperLotto round that rolls into the coin's daily jackpot
export const JACKPOT_UTC_HOUR = Number(process.env.SOLANA_JACKPOT_UTC_HOUR || 0); // drawn once a day, first keeper tick after this UTC hour
export const utcDay = ts => Math.floor((ts - JACKPOT_UTC_HOUR * 3600) / 86400);
/* 🎟️ ui.236: the creator aims the machine. Per-coin jackpot share (10-50%), draw hour (the community's evening, not ours),
 * rollover odds (N% chance the pot does NOT draw and carries, the progressive-lottery itch) and the ticket model. Defaults = the envs. */
export const JACKPOT_BPS_CHOICES = [1000, 2000, 3000, 4000, 5000];
export const JACKPOT_ROLL_CHOICES = [0, 25, 50];
export const jackpotBpsFor = l => (JACKPOT_BPS_CHOICES.includes(Number(l?.jackpotBps)) ? Number(l.jackpotBps) : JACKPOT_BPS);
export const jackpotHourFor = l => (Number.isInteger(Number(l?.jackpotHour)) && l.jackpotHour >= 0 && l.jackpotHour <= 23 ? Number(l.jackpotHour) : JACKPOT_UTC_HOUR);
export const jackpotRollFor = l => (JACKPOT_ROLL_CHOICES.includes(Number(l?.jackpotRoll)) ? Number(l.jackpotRoll) : 0);
export const jackpotDayFor = (l, ts) => Math.floor((ts - jackpotHourFor(l) * 3600) / 86400);
export const ticketModelFor = l => (['sqrt', 'linear', 'flat'].includes(String(l?.lottoTickets)) ? String(l.lottoTickets) : 'sqrt');
export const MAX_EMPTY_ROUNDS = 10; export const MAX_SPLIT_WALLETS = 5; export const MIN_ROUND_USD = 10; export const SWEEP_DUST_USD = Number(process.env.SOLANA_SWEEP_DUST_USD || 0.5); // only true dust is ever swept
const ATA_CREATE_MIN_USD = Number(process.env.SOLANA_ATA_CREATE_MIN_USD || 0.75); // create a recipient's quote ATA only when the payout covers the rent
const HOLDER_MIN_SHARE_PPM = 50; // ≥ 0.005% of eligible supply
const MAX_HOLDER_RECIPIENTS = 300;
// Holder rounds - `holders` mode and LP Farm / Deep Pool while on the curve - for every coin except the featured $EMBER: every
// 30 minutes, whenever the pot is worth at least $10, to the top 2,000 wallets holding ≥ 0.005% of supply. The floor used to be
// $100 on an hourly slot, which left pots sitting at $60-$97 for many hours without paying; $10 is the same floor $EMBER and
// SuperLotto already use, and it keeps a round from paying pure dust to hundreds of wallets. $EMBER keeps its 15-minute / $10 /
// 300-wallet cadence. Both are env-tunable (SOLANA_HOLDERS_MINUTES, SOLANA_HOLDERS_MIN_USD).
/** ui.178: a per-wallet floor on payouts made in $EMBER. A share under it is HELD on the wallet (owed, reason `below-minimum`), accrues round after
 *  round, and is sent the round it reaches the floor; nothing under the floor is ever sent. Coins that pay in $EMBER (paired with it and paying the
 *  quote, or paying holders in $EMBER from another pair) also run their payout rounds hourly, so the held shares are re-checked once an hour.
 *  SOLANA_EMBER_PAY_MIN_USD (2), SOLANA_EMBER_PAY_MINUTES (60); SOLANA_PAY_MIN_USD (0) is the same floor for every other token, off by default. */
export const PAY_MIN = { get emberUsd() { return Math.max(0, Number(process.env.SOLANA_EMBER_PAY_MIN_USD ?? 2) || 0); }, get anyUsd() { return Math.max(0, Number(process.env.SOLANA_PAY_MIN_USD || 0) || 0); }, get emberIntervalMin() { return Math.max(5, Number(process.env.SOLANA_EMBER_PAY_MINUTES || 60) || 60); } };
export const minPayUsdFor = mint => (String(mint || '') === EMBER_MINT ? PAY_MIN.emberUsd : PAY_MIN.anyUsd);
/** Pure: split recipients into those paid now and those held under the floor. `usd` 0 (no price) holds nobody: a price the oracle cannot give is not "dust". The signer's own share is never held. */
export function holdBelowMinimum(recipients, { usd = 0, decimals = 9, minUsd = 0, self = '' } = {}) {
  if (!(minUsd > 0) || !(usd > 0)) return { keep: recipients, held: [] }; const keep = [], held = [];
  for (const r of recipients) { const valueUsd = Number(r.raw) / 10 ** decimals * usd; if (r.owner !== self && valueUsd < minUsd) held.push({ ...r, reason: 'under-floor', valueUsd }); else keep.push(r); } return { keep, held };
}
/** Does this coin pay wallets in $EMBER? (the pair is $EMBER and the module pays the quote, or holders are paid in $EMBER from another pair) */
export const paysInEmber = (l, mode = l?.mode) => Boolean(l) && (String(l.payMint || '') === EMBER_MINT || (String(l.quoteMint || '') === EMBER_MINT && l.payInQuote !== false && !['burn', 'booster', 'dip', 'deep', 'gacha', 'basket', 'perp', 'predict', 'vault', 'xmoney', 'yolo'].includes(String(mode || ''))));
export const HOLDERS_ROUND = { intervalMin: Number(process.env.SOLANA_HOLDERS_MINUTES || 30), minUsd: Number(process.env.SOLANA_HOLDERS_MIN_USD || 10), maxRecipients: Number(process.env.SOLANA_HOLDERS_MAX_RECIPIENTS || 2000), minSharePct: HOLDER_MIN_SHARE_PPM / 10_000 };
export const isHolderRoundMode = mode => mode === 'holders' || mode === 'lp' || mode === 'deep' || mode === 'ghost' || mode === 'veil'; /* ui.187 👻🕶️: a Ghost or Veil round is a holder round: the same 30-minute clock, pot floor and recipient cap */
/** Cadence, minimum pot and recipient cap for one pool's module. */
export function modeParams(l, mode) {
  if (MODES[mode]?.twin && mode !== 'ipobell') mode = MODES[mode].twin; /* ui.257: a toll module keeps its twin's clock for the pool-fee side */
  const base = MODES[mode] || MODES.keep;
  if (isHolderRoundMode(mode) && l && !FEATURED_MINTS.includes(l.mint)) return { intervalMin: paysInEmber(l, mode) ? Math.max(HOLDERS_ROUND.intervalMin, PAY_MIN.emberIntervalMin) : HOLDERS_ROUND.intervalMin, minUsd: HOLDERS_ROUND.minUsd, maxRecipients: HOLDERS_ROUND.maxRecipients }; /* ui.178: $EMBER payouts hourly */
  if (l && paysInEmber(l, mode) && ['diamond', 'sister', 'bounty', 'lotto', 'holders', 'lp'].includes(mode)) return { intervalMin: Math.max(base.intervalMin, PAY_MIN.emberIntervalMin), minUsd: base.minUsd, maxRecipients: base.maxRecipients || MAX_HOLDER_RECIPIENTS };
  if (isFeaturedBurn(l, mode)) return { intervalMin: FEATURED_BURN.intervalMin, minUsd: FEATURED_BURN.minUsd, maxRecipients: MAX_HOLDER_RECIPIENTS }; /* 🔥 ui.124: $EMBER burns every 3 minutes from $1 */
  if (mode === 'gacha') return { intervalMin: base.intervalMin, minUsd: Math.max(base.minUsd, machinePriceCached(l?.gachaPack || process.env.SOLANA_GACHA_DEFAULT_PACK || 'pokemon_50') || 0), maxRecipients: MAX_HOLDER_RECIPIENTS }; /* 🎴 the floor is one pack */
  if (mode === 'basket') return { intervalMin: base.intervalMin, minUsd: Math.max(base.minUsd, (Array.isArray(l?.basketAssets) ? l.basketAssets.length : 1) * BASKET_MIN_PER_ASSET_USD), maxRecipients: Number(process.env.SOLANA_BASKET_MAX_RECIPIENTS || 2000) }; // one slice per asset: a 30-asset basket waits for $30
  if (mode === 'reserve') return { intervalMin: base.intervalMin, minUsd: Math.max(RESERVE.minUsd, base.minUsd, (Array.isArray(l?.reserveAssets) ? l.reserveAssets.length : 1) * RESERVE.minPerAssetUsd), maxRecipients: MAX_HOLDER_RECIPIENTS }; /* 🅧 ui.329: one slice per asset, a $10 floor */
  return { intervalMin: base.intervalMin, minUsd: base.minUsd, maxRecipients: MAX_HOLDER_RECIPIENTS };
}

/** Normalise a module config coming from the client. `prize` is accepted as an alias of `lotto`. */
/** ui.118: $EMBER as a pair token runs on Burn only, for every launch from now on (a coin launched under the rule carries `emberBurn: true`; the pairs
 *  launched before keep the module they have). Any other module pays fees out in $EMBER (holders sell them: sell pressure on the platform token);
 *  Burn spends the $EMBER fees INSIDE the coin's own pool, buying the coin and burning it, so the $EMBER stays locked as the coin's liquidity. '' when fine, else why not. */
export const EMBER_PAIR_MODE = 'burn';
export function emberPairRule(quoteMint, mode, { mint = '' } = {}) { if (String(quoteMint || '') !== EMBER_MINT) return ''; if (mint && FEATURED_MINTS.includes(mint)) return ''; const m = mode === 'prize' ? 'lotto' : String(mode || ''); return m === EMBER_PAIR_MODE ? '' : `$EMBER can be paired on Burn only: every fee buys the coin back with $EMBER inside its own pool and burns it, so nothing paired with $EMBER is ever sold${m ? ` (${MODES[m]?.label || m} is not available on an $EMBER pair)` : ''}`; }
export function normalizeMode(input) {
  const raw0 = input?.mode === 'prize' ? 'lotto' : input?.mode; const raw = raw0 === 'furnace' ? 'holders' : raw0; /* ui.318: a coin launched on the house module (removed) pays its holders */ const windowed = raw === 'window'; /* 🪟 a Discount Window is launched as `window` and is a Stock Basket with a gate from here on */ const mode = windowed ? 'basket' : MODES[raw] ? raw : 'keep';
  const out = { mode, splits: [], holdersBps: 0, payInQuote: true, errors: [] };
  if (mode === 'reflection' || mode === 'ipobell' || mode === 'friends') { out.holdersBps = 10_000; out.payInQuote = true; } /* ui.257: everything to holders, in the pair token (the toll side pays in the coin) */
  if (mode === 'turnstile') { const jb = input?.jackpotBps; if (jb !== undefined && jb !== null && jb !== '') { const v = Math.round(Number(jb)); if (JACKPOT_BPS_CHOICES.includes(v)) out.jackpotBps = v; } out.payInQuote = true; } /* ui.257: the pool-fee side is the SuperLotto */
  if (input?.enforceEmberPair !== false) { const why = emberPairRule(input?.quoteMint, mode, { mint: input?.mint }); if (why) out.errors.push(why); }
  if (mode === 'split') { const v = validateSplits(input?.splits, input?.creatorWallet); out.splits = v.splits; out.errors = [...out.errors, ...v.errors]; }
  if (mode === 'lp' || mode === 'deep') { out.holdersBps = 10_000; out.payInQuote = true; }
  if (mode === 'holders') { const bps = Math.round(Number(input?.holdersBps ?? 10_000)); if (!(bps >= 1000 && bps <= 10_000)) out.errors.push('holdersBps must be between 1000 (10%) and 10000 (100%)'); out.holdersBps = Math.min(10_000, Math.max(1000, bps || 10_000)); }
  if (mode === 'ghost' || mode === 'veil') { out.holdersBps = 10_000; out.payInQuote = true; if (mode === 'veil') out.veilNoteUsd = normalizeVeilNote(input?.veilNoteUsd); } /* ui.187 👻🕶️: everything to holders, in the pair token, paid the ghost way */
  if (mode === 'holders' || mode === 'lotto') out.payInQuote = input?.payInQuote === undefined ? true : Boolean(input.payInQuote);
  if (mode === 'lotto') { /* 🎟️ ui.236: the creator aims the machine */
    if (input?.jackpotBps !== undefined && input?.jackpotBps !== null && input?.jackpotBps !== '') { const jb = Math.round(Number(input.jackpotBps)); if (!JACKPOT_BPS_CHOICES.includes(jb)) out.errors.push('jackpotBps must be 1000, 2000, 3000, 4000 or 5000 (10% to 50% of every round into the daily jackpot)'); else out.jackpotBps = jb; }
    if (input?.jackpotHour !== undefined && input?.jackpotHour !== null && input?.jackpotHour !== '') { const jh = Number(input.jackpotHour); if (!Number.isInteger(jh) || jh < 0 || jh > 23) out.errors.push('jackpotHour must be 0 to 23 (the UTC hour the daily jackpot drops)'); else out.jackpotHour = jh; }
    if (input?.jackpotRoll !== undefined && input?.jackpotRoll !== null && input?.jackpotRoll !== '') { const jr = Number(input.jackpotRoll); if (!JACKPOT_ROLL_CHOICES.includes(jr)) out.errors.push('jackpotRoll must be 0, 25 or 50 (the odds a day rolls the whole pot into tomorrow)'); else out.jackpotRoll = jr; }
    if (input?.lottoTickets !== undefined && input?.lottoTickets !== null && input?.lottoTickets !== '') { const tm = String(input.lottoTickets); if (!TICKET_MODELS.includes(tm)) out.errors.push('lottoTickets must be sqrt, linear or flat'); else out.lottoTickets = tm; }
  }
  if (mode === 'perp') { const p = normalizePerp(input); out.errors.push(...p.errors); out.perp = p; }
  if (mode === 'predict') { out.predictCategory = 'all'; out.holdersBps = 10_000; out.payInQuote = true; if (!PREDICT.enabled) out.errors.push('Predict is not open for launches yet (this server has no Jupiter Prediction API key)');
    /* 🔮 ui.236: appetite, oracle, streak fire */
    if (input?.predictStake !== undefined && input?.predictStake !== null && input?.predictStake !== '') { const ps2 = String(input.predictStake); if (!['timid', 'standard', 'degen'].includes(ps2)) out.errors.push('predictStake must be timid, standard or degen'); else out.predictStake = ps2; }
    if (input?.predictOracle !== undefined && input?.predictOracle !== null && input?.predictOracle !== '') { const po = String(input.predictOracle); if (!['balance', 'sqrt', 'top50'].includes(po)) out.errors.push('predictOracle must be balance, sqrt or top50'); else out.predictOracle = po; }
    if (input?.predictStreak !== undefined) out.predictStreak = Boolean(input.predictStreak); } // 🔮 the vote picks the market every hour, from every market Jupiter has (ui.111: no shelf to pick at launch)
  if (isSealedMode(mode)) { out.holdersBps = 10_000; out.payInQuote = false; out.sealDays = normalizeSealDays(input?.sealDays); if (input?.enforceRings !== false && !RINGS.enabled) out.errors.push(`${MODES[mode].label} is not open for launches yet (Solana Privacy Rings are not switched on on this server)`); } // 🧧🌑 paid in SOL through the coin's Ring vault; the creator gets nothing
  if (isProMode(mode)) { out.holdersBps = 10_000; out.payInQuote = true; if (input?.enforcePro !== false && !PRO.enabled) out.errors.push(`${MODES[mode].label} is not open for launches yet (${PRO.why()})`); } // ⛏ the module side becomes orders and liquidity on the coin's DLMM Pro pool; the creator gets nothing
  if (mode === 'vault') { const caps = String(input?.vaultCaps || '2,5,10').split(',').map(Number).filter(n => n > 1 && n <= 1000).slice(0, 5); out.vaultCaps = caps.length ? [...new Set(caps)].sort((a, b) => a - b) : [2, 5, 10]; out.vaultDays = Math.min(365, Math.max(7, Number(input?.vaultDays || 30))); }
  if (mode === 'sister') { const m = String(input?.sisterMint || ''); const s = listLaunches().find(x => x.mint === m); if (!s) out.errors.push('sisterMint must be an Ember coin'); else if (input?.mint && input.mint === m) out.errors.push('a coin cannot be its own sister'); out.sisterMint = m; out.sisterSymbol = s?.symbol || ''; out.holdersBps = 10_000; out.payInQuote = input?.payInQuote !== false; }
  if (mode === 'dip') { const pct = Number(input?.dipPct ?? 25); out.dipPct = [15, 25, 40].includes(pct) ? pct : 25; }
  if (mode === 'bounty') { const bps = Math.round(Number(input?.holdersBps ?? 10_000)); out.holdersBps = bps >= 1000 && bps <= 10_000 ? bps : 10_000; }
  if (mode === 'gacha') { let code = String(input?.gachaPack || process.env.SOLANA_GACHA_DEFAULT_PACK || 'pokemon_50').trim(); if (isMix(code)) code = 'mix'; if (!isMix(code) && !/^[A-Za-z0-9][A-Za-z0-9_.-]{1,63}$/.test(code)) out.errors.push('gachaPack must be a Collector Crypt machine code (pokemon_50, dragonball_100, watches_500, …) or mix'); /* ui.173: any machine; prepareLaunch checks it against the live table. ui.174: the code keeps its case (the table's spelling is what the record gets) */ out.gachaPack = code; out.gachaTurbo = Boolean(input?.gachaTurbo); out.holdersBps = 10_000; out.payInQuote = true;
    /* ui.172: the roll. `mix` buys from every open Collector Crypt machine (all categories), the plan drawn from the round's blockhash. Operator-only knobs, stripped by the server for anyone else: gachaShareBps (the coin's module share of each claim, up to 100%) and gachaWhaleUsd (the pot at which a round buys one pack of the priciest machine and carries the rest). */
    if (input?.gachaShareBps !== undefined && input?.gachaShareBps !== null && input?.gachaShareBps !== '') { const bps = Number(input.gachaShareBps); if (!Number.isInteger(bps) || bps < 1000 || bps > 10_000) out.errors.push('gachaShareBps must be an integer between 1000 and 10000'); else out.gachaShareBps = bps; }
    if (input?.gachaWhaleUsd !== undefined && input?.gachaWhaleUsd !== null && input?.gachaWhaleUsd !== '') { const w = Number(input.gachaWhaleUsd); if (!Number.isFinite(w) || w < 0 || w > 1_000_000) out.errors.push('gachaWhaleUsd must be a number between 0 and 1000000'); else out.gachaWhaleUsd = w; } } /* 🎴 the whole routed side buys packs */
  if (mode === 'basket') { const b = normalizeBasket(input); out.errors.push(...b.errors); out.basketAssets = b.basketAssets; out.holdersBps = 10_000; out.payInQuote = true; } // the whole routed side is the holders' pot; the 90/10 is applied in the keeper (policy.shareBpsFor)
  if (windowed) { const w = normalizeWindow(input); out.errors.push(...w.errors); out.window = w.window; const ready = windowReady(); if (!ready.ready) out.errors.push(ready.why); } /* 🪟 the cap and the sessions of the gate; refused while the module is closed here */
  if (mode === 'reserve') { const r = normalizeReserve(input); out.errors.push(...r.errors); out.reserveAssets = r.reserveAssets; out.holdersBps = r.holdersBps; out.payInQuote = true; } /* 🅧 ui.329: up to five tokenized stocks; holdersBps = the share of the module side that goes into the reserve */
  if (mode === 'dividend') { out.holdersBps = 0; out.payInQuote = true; } /* 🅧 ui.329: a fixed fee split by dividendSplit(); nothing to pick */
  if (mode === 'xmoney') { out.holdersBps = 0; out.payInQuote = true; if (!XMONEY.enabled) out.errors.push('X Money is not open right now');
    /* 💵 ui.236: up to three handles with a bps split; one handle stays exactly the old shape */
    if (Array.isArray(input?.xHandles) && input.xHandles.length) {
      const rows = input.xHandles.slice(0, 3).map(r => ({ handle: normXHandle(r?.handle), bps: Math.round(Number(r?.bps || 0)) }));
      if (rows.some(r => !isXHandle(r.handle))) out.errors.push('xHandles: every handle must be 1 to 15 letters, digits or _');
      if (rows.reduce((a, r) => a + r.bps, 0) !== 10_000) out.errors.push('xHandles: the bps must add up to 10000');
      if (new Set(rows.map(r => r.handle)).size !== rows.length) out.errors.push('xHandles: a handle appears twice');
      out.xHandles = rows; out.xHandle = rows[0]?.handle || '';
    } else { const h = normXHandle(input?.xHandle); if (!isXHandle(h)) out.errors.push('xHandle: the X handle to pay, 1 to 15 letters, digits or _'); out.xHandle = h; out.xHandles = h ? [{ handle: h, bps: 10_000 }] : []; }
    const sp = String(input?.xSpeed || 'standard'); if (!['fast', 'standard', 'whale'].includes(sp)) out.errors.push('xSpeed must be fast, standard or whale'); else out.xSpeed = sp;
    out.xCharity = Boolean(input?.xCharity); } /* 💵 ui.119 */
  if (mode === 'friends') { /* 👾 ui.314: the coin paired with a pixel collection; the design is the studio's draft, validated here; the pool-fee side pays the holders */
    const F = FRIENDSMOD; if (!F) out.errors.push('Friends is still loading on this server; try again in a moment');
    else { const f = F.normalizeFriends({ ...input, creatorWallet: input?.creatorWallet }); out.errors.push(...f.errors); Object.assign(out, { friendsDesign: f.friendsDesign, friendsSupply: f.friendsSupply, friendsToll: f.friendsToll, friendsSize: f.friendsSize, friendsTraits: f.friendsTraits, friendsUnit: f.friendsUnit, friendsAtlasHash: f.friendsAtlasHash }); }
    out.holdersBps = 10_000; out.payInQuote = true;
  }
  if (mode === 'paper') { /* 🏭 ui.259: the pot trades on Papertrade; the staking dividends pay the holders in USDC */
    const P = PAPERMOD; if (!P) out.errors.push('The Paper Mill is still loading on this server; try again in a moment');
    else { const p = P.normalizePaper({ ...input, quoteMint: input?.quoteMint }); out.errors.push(...p.errors); Object.assign(out, { paperMarket: p.paperMarket, paperStance: p.paperStance, paperLev: p.paperLev, paperDeploy: p.paperDeploy, paperDividends: p.paperDividends, paperWins: p.paperWins, paperTakeProfit: p.paperTakeProfit }); const r = P.paperReady(); if (!r.ready) out.errors.push(r.enabled ? `The Paper Mill is not open for launches: the live rehearsal is ${r.rehearsal.at ? `${r.rehearsal.ageDays} days old` : 'missing'} (npm run mill -- rehearse)` : 'The Paper Mill is not open on this server (PAPER_ENABLED=1 after a passing rehearsal: npm run mill -- rehearse)'); }
    out.holdersBps = 10_000; out.payInQuote = true;
  }
  if (mode === 'yolo') { /* ui.271: the pot trades on YOLO against Jupiter's House; the wins pay the holders in JupUSD */
    const Y = YOLOMOD; if (!Y) out.errors.push('YOLO is still loading on this server; try again in a moment');
    else { const y = Y.normalizeYolo({ ...input, quoteMint: input?.quoteMint }); out.errors.push(...y.errors); Object.assign(out, { yoloMarket: y.yoloMarket, yoloStance: y.yoloStance, yoloLev: y.yoloLev, yoloDeploy: y.yoloDeploy, yoloWins: y.yoloWins, yoloTakeProfit: y.yoloTakeProfit, yoloStop: y.yoloStop }); const r = Y.yoloReady(); if (!r.ready) out.errors.push(r.enabled ? `YOLO is not open for launches: the live rehearsal is ${r.rehearsal.at ? `${r.rehearsal.ageDays} days old` : 'missing'} (npm run yolo -- rehearse)` : 'YOLO is not open on this server (YOLO_ENABLED=1 after a passing rehearsal: npm run yolo -- rehearse)'); }
    out.holdersBps = 10_000; out.payInQuote = true;
  }
  if (FL.isFloorMode(mode)) { /* 🏛 ui.270: the four Floor modules, PreStocks pairs only, everything to the day's people, in the share */
    Object.assign(out, FL.normalizeFloor(mode, input)); out.holdersBps = 10_000; out.payInQuote = true;
    if (input?.quoteMint) { const q = (() => { try { return loadQuoteRegistry().quotes.find(x => x.mint === String(input.quoteMint)) || null; } catch { return null; } })(); const why = FL.floorPairRule(input.quoteMint, q, mode); if (why) out.errors.push(why); }
  }
  if (TS.isTesseraMode(mode)) { /* 🧩 ui.279: the three Tessera modules, Tessera pairs only, everything to the day's tiles, in the share */
    Object.assign(out, TS.normalizeTessera(mode, input)); out.holdersBps = 10_000; out.payInQuote = true;
    if (input?.quoteMint) { const q = (() => { try { return loadQuoteRegistry().quotes.find(x => x.mint === String(input.quoteMint)) || null; } catch { return null; } })(); const why = TS.tesseraPairRule(input.quoteMint, q, mode); if (why) out.errors.push(why); }
  }
  if (mode === 'fomo') { // 👀 the handle is validated here; the WALLET is only ever what the server resolved from fomo.family (prepareLaunch) and pinned on the record
    const h = normFomoHandle(input?.fomoHandle); if (!FOMO_HANDLE_RE.test(h)) out.errors.push('fomoHandle: pick a trader from the FOMO leaderboard (an X handle)'); out.fomoHandle = h;
    const w = String(input?.fomoWallet || ''); out.fomoWallet = isPubkey(w) ? w : ''; out.holdersBps = 10_000; out.payInQuote = true; out.fomoFlame = Boolean(input?.fomoFlame); } // 🔥 Flame: 50% or 60% airdrop (addons.airdropPct, dbc.mjs decides), fees to holders
  return out;
}
const stateFile = () => path.resolve(process.env.SOLANA_MODES_FILE || path.join(path.dirname(path.resolve(process.env.SOLANA_LAUNCHES_FILE || '.data/solana-launches.json')), 'solana-modes.json'));
let modeMem = null, modeMtime = 0;
let modeSnapshot = {}; // what each pool looked like when we last read the file - lets a write merge instead of clobber
/* Each state OBJECT remembers what it looked like when IT was read. A round keeps its object across long awaits (swaps, RPC). Judged against the single global
   snapshot above, which any other read refreshes, every key that ANOTHER writer changed in the meantime looked like a change by this round, and the round wrote its
   stale copy back over it. Seen live in 1.34.3: a round for an unrelated coin undid what perp:unwind had just booked for X0X. */
const snapOf = new WeakMap();
export function readModeState() { let mt = 0; try { mt = fs.statSync(stateFile()).mtimeMs; } catch {} if (!modeMem || (mt && mt !== modeMtime)) { modeMem = readJsonSafe(stateFile(), {}); modeMtime = mt; modeSnapshot = Object.fromEntries(Object.entries(modeMem).map(([k, v]) => [k, JSON.stringify(v)])); snapOf.set(modeMem, modeSnapshot); } return modeMem; }
/** Merge-write: pools this process changed win; everything else comes from disk (another process - e.g. the outgoing instance
 *  during a deploy - may have paid a round or a jackpot for a different pool in the meantime). */
export function writeModeState(s) {
  const disk = readJsonSafe(stateFile(), {}) || {}; const merged = { ...disk }; const base = snapOf.get(s) || modeSnapshot; const wrote = {};
  for (const [k, v] of Object.entries(s)) { const now = JSON.stringify(v); if (now !== base[k] || !(k in disk)) { merged[k] = v; wrote[k] = now; } }
  modeMem = merged; for (const k of Object.keys(s)) if (!(k in merged)) delete modeMem[k]; atomicWrite(stateFile(), JSON.stringify(merged, null, 2)); try { modeMtime = fs.statSync(stateFile()).mtimeMs; } catch {} modeSnapshot = Object.fromEntries(Object.entries(merged).map(([k, v]) => [k, JSON.stringify(v)])); snapOf.set(merged, modeSnapshot);
  if (s !== merged) snapOf.set(s, { ...base, ...wrote }); /* the caller may save again from the same object: it has now written these keys, and still has NOT touched the others */
}
export const programOf = async mint => (await import('./dbc.mjs')).tokenProgramFor(mint); /* ui.198: never guessed (see tokenProgramFor) */
/** `onSigned(signature, { lastValidBlockHeight })` is called once the transaction is signed and serialized and BEFORE it is broadcast: a caller that must never
 *  lose track of a transaction (the DLMM Pro steps, solana/pro.mjs) writes the signature down there, so that after a crash it can ask the chain what became of it. */
export async function send(tx, signers, { onSigned = null } = {}) { assertLegacyMoneyPath('legacy signing/sending'); const conn = solanaConnection(); let lastValidBlockHeight;
  { const { assertNotBlocked } = await import('./blacklist.mjs'); await assertNotBlocked(tx, { self: signers?.[0]?.publicKey?.toBase58?.() || '', conn }); } /* outbound blacklist - never to a blocked wallet, by any path */ if (tx instanceof VersionedTransaction) { tx.sign(signers); } else { withPriorityFee(tx); tx.feePayer = signers[0].publicKey; const bh = await conn.getLatestBlockhash('confirmed'); tx.recentBlockhash = bh.blockhash; lastValidBlockHeight = bh.lastValidBlockHeight; tx.sign(...signers); }
  const raw = tx.serialize(); /* before the hook: a transaction that cannot be serialized is never written down as sent */
  if (onSigned) { const bs58 = (await import('bs58')).default; await onSigned(bs58.encode(tx instanceof VersionedTransaction ? tx.signatures[0] : tx.signature), { lastValidBlockHeight }); }
  return sendRaw(raw, { lastValidBlockHeight }); }
const wait = ms => new Promise(r => setTimeout(r, ms));

/* ui.197: payout batches are sent several at a time (SOLANA_PAY_CONCURRENCY; default 4 on a pool with >= 50 rps, else 1). They used to go strictly one after another, each
   waiting for its confirmation: a 2,000-holder round is ~330 transactions, which held one keeper worker for 10-30 minutes and made every coin queued
   behind it late. Each batch keeps its own 3 tries. */
/* The default follows the RPC budget: 4 in flight when the pool has >= 50 rps, else 1 (each batch polls its confirmation, a 10 rps pool would time them out). */
const payConcurrency = () => { const set = Number(process.env.SOLANA_PAY_CONCURRENCY); if (set > 0) return Math.min(16, Math.floor(set)); try { const total = rpcEndpoints().reduce((a, e) => a + Number(e.rps || 0), 0); return total >= 50 ? 4 : 1; } catch { return 1; } };
/* A batch whose confirmation TIMED OUT may still land. It is re-sent ONLY once the chain proves it cannot: its blockhash has expired (block height past
   lastValidBlockHeight) and the signature is still unknown. Returns the signature when it landed, 'expired' when it provably never will, 'unknown' when
   neither could be proven (then the batch is carried, never re-sent blind). Other errors return 'retry'. */
async function landedAfterTimeout(e) {
  const sig = e?.sig; if (!sig || e?.landed !== null) return 'retry'; const conn = solanaConnection(); const lvbh = Number(e?.lastValidBlockHeight || 0); const deadline = Date.now() + 180_000;
  for (;;) {
    try { const st = (await conn.getSignatureStatuses([sig], { searchTransactionHistory: true })).value[0];
      if (st?.err) return 'expired'; /* failed on-chain: nothing moved */
      if (st && (st.confirmationStatus === 'confirmed' || st.confirmationStatus === 'finalized')) return sig;
      if (!st && lvbh && (await conn.getBlockHeight('confirmed')) > lvbh + 10) { const again = (await conn.getSignatureStatuses([sig], { searchTransactionHistory: true })).value[0]; if (!again) return 'expired'; if (again.err) return 'expired'; if (again.confirmationStatus === 'confirmed' || again.confirmationStatus === 'finalized') return sig; } } catch {}
    if (Date.now() > deadline) return 'unknown'; await wait(3000);
  }
}
async function sendChunks(valid, size, build, signer, paid, carried) {
  const chunks = []; for (let i = 0; i < valid.length; i += size) chunks.push(valid.slice(i, i + size)); let next = 0;
  const worker = async () => { for (;;) { const k = next++; if (k >= chunks.length) return; const chunk = chunks[k]; let ok = false;
    for (let attempt = 0; attempt < 3 && !ok; attempt++) { try { const sig = await send(build(chunk), [signer]); for (const r of chunk) paid.push({ ...r, signature: sig }); ok = true; } catch (e) { const v = await landedAfterTimeout(e);
        if (v !== 'retry' && v !== 'expired' && v !== 'unknown') { for (const r of chunk) paid.push({ ...r, signature: v }); ok = true; break; } /* it landed late: paid, not sent again */
        if (v === 'unknown') { for (const r of chunk) carried.push({ ...r, reason: `unconfirmed ${String(e.sig).slice(0, 12)}…: not re-sent, it may still land` }); ok = true; break; } /* never re-send what may still land */
        if (attempt === 2) for (const r of chunk) carried.push({ ...r, reason: `send-failed: ${pushErrorText(e)}` }); else await wait(1500); } } } };
  await Promise.all(Array.from({ length: Math.min(payConcurrency(), chunks.length) }, worker));
}
/** Pay SOL to many recipients safely: skip brand-new accounts under rent minimum (carried), batch 12/tx, retry each batch 3×. */
/** Close the keeper's wrapped-SOL account into native SOL (Jupiter and DBC claims leave SOL wrapped). */
export async function unwrapAllWsol(signer) { const T = await import('@solana/spl-token'); const conn = solanaConnection(); const ata = T.getAssociatedTokenAddressSync(T.NATIVE_MINT, signer.publicKey); const acct = await T.getAccount(conn, ata).catch(() => null); if (!acct || acct.amount <= 0n) return { closed: false }; const tx = new Transaction().add(T.createCloseAccountInstruction(ata, signer.publicKey, signer.publicKey)); const sig = await send(tx, [signer]); return { closed: true, sig, lamports: acct.amount }; }
const memoIx = (text, signer) => new TransactionInstruction({ programId: new PublicKey('MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr'), keys: signer ? [{ pubkey: signer, isSigner: true, isWritable: false }] : [], data: Buffer.from(text, 'utf8') });
async function payLamports(recipients, signer) {
  const conn = solanaConnection(); const rentMin = BigInt(await conn.getMinimumBalanceForRentExemption(0)); const paid = [], carried = [];
  const keys = recipients.map(r => new PublicKey(r.owner)); const infos = []; for (let i = 0; i < keys.length; i += 100) infos.push(...await conn.getMultipleAccountsInfo(keys.slice(i, i + 100)));
  const valid = []; recipients.forEach((r, i) => { const exists = Boolean(infos[i]); if (!payable(r.owner)) { carried.push({ ...r, reason: 'program-address' }); return; } /* ui.70: never a PDA or a program (the money would be gone) */ if (r.lamports <= 5000n) { carried.push({ ...r, reason: 'dust' }); return; } if (!exists && r.lamports < rentMin) { carried.push({ ...r, reason: 'below-rent-minimum' }); return; } if (infos[i] && !infos[i].owner.equals(SystemProgram.programId)) { carried.push({ ...r, reason: 'not-a-wallet' }); return; } valid.push(r); });
  await sendChunks(valid, 12, chunk => { const tx = new Transaction(); for (const r of chunk) { tx.add(SystemProgram.transfer({ fromPubkey: signer.publicKey, toPubkey: new PublicKey(r.owner), lamports: r.lamports })); if (r.memo) tx.add(memoIx(String(r.memo), signer.publicKey)); } return tx; }, signer, paid, carried);
  return { paid, carried };
}
/** Pay the QUOTE token (e.g. NVDAx) to many recipients: creates the recipient ATA when the payout covers the rent, batches 6/tx. */
export async function payQuote(l, recipients, signer, { forceAta = false, minUsd = 0 } = {}) {
  if (l.quoteMint === SOL_MINT_ADDRESS) { // SOL-paired coins: send NATIVE SOL. Claims arrive as wrapped SOL; unwrap what we hold first so the transfer can't come up short.
    try { await unwrapAllWsol(signer); } catch {}
    const r = await payLamports(recipients.map(x => ({ owner: x.owner, lamports: BigInt(x.raw) })), signer);
    return { paid: r.paid.map(x => ({ ...x, raw: x.lamports })), carried: r.carried.map(x => ({ ...x, raw: x.lamports })) };
  }
  const conn = solanaConnection(); const dec = l.quoteDecimals || 9; const usd = await jupiterUsdPrice(l.quoteMint); const program = await programOf(l.quoteMint); const quote = new PublicKey(l.quoteMint);
  const fromAta = getAssociatedTokenAddressSync(quote, signer.publicKey, false, program); const paid = [], carried = [];
  { const { isBlocked } = await import('./blacklist.mjs'); const me = signer.publicKey.toBase58(); for (const b of recipients.filter(r => isBlocked(r.owner) && r.owner !== me)) carried.push({ ...b, reason: 'blacklisted' }); recipients = recipients.filter(r => !isBlocked(r.owner) || r.owner === me); }
  { for (const b of recipients.filter(r => !payable(r.owner))) carried.push({ ...b, reason: 'program-address' }); recipients = recipients.filter(r => payable(r.owner)); } // ui.70: never a PDA or a program
  if (minUsd > 0) { const h = holdBelowMinimum(recipients, { usd, decimals: dec, minUsd, self: signer.publicKey.toBase58() }); for (const b of h.held) carried.push(b); recipients = h.keep; } /* ui.178: a share under the floor is held and accrues; only the holder rounds ask for it (their carried list is kept per wallet, a creator or a prize payout is not) */
  const atas = recipients.map(r => getAssociatedTokenAddressSync(quote, new PublicKey(r.owner), true, program)); const infos = []; for (let i = 0; i < atas.length; i += 100) infos.push(...await conn.getMultipleAccountsInfo(atas.slice(i, i + 100)));
  const self = signer.publicKey.toBase58();
  const valid = []; recipients.forEach((r, i) => { if (r.raw <= 0n) return; if (r.owner === self) { paid.push({ ...r, signature: '', self: true }); return; } /* creator is the platform wallet: the funds are already here */ const hasAta = Boolean(infos[i]); const valueUsd = Number(r.raw) / 10 ** dec * usd; if (!hasAta && !forceAta && usd > 0 && valueUsd < ATA_CREATE_MIN_USD) { carried.push({ ...r, reason: 'no-token-account' }); return; } /* ui.122: a price the oracle cannot give (usd 0) is not "dust"; the account is created and the share paid */ valid.push({ ...r, ata: atas[i], hasAta }); });
  await sendChunks(valid, 6, chunk => { const tx = new Transaction(); for (const r of chunk) { if (!r.hasAta) tx.add(createAssociatedTokenAccountIdempotentInstruction(signer.publicKey, r.ata, new PublicKey(r.owner), quote, program)); tx.add(createTransferCheckedInstruction(fromAta, quote, r.ata, signer.publicKey, r.raw, dec, [], program)); if (r.dustLamports > 0n) tx.add(SystemProgram.transfer({ fromPubkey: signer.publicKey, toPubkey: new PublicKey(r.owner), lamports: BigInt(r.dustLamports) })); if (r.memo) tx.add(memoIx(String(r.memo), signer.publicKey)); } /* ui.187 👻: a ghost row carries the fee lamports its one-time address will sweep with, and the memo (R) the holder detects it by */ return tx; }, signer, paid, carried);
  return { paid, carried };
}
/** Holders of a mint (owner + raw balance), excluding the given wallets, largest first. */
/** Helius API key, from HELIUS_API_KEY or any Helius URL in the RPC pool. */
const heliusKeyFor = () => { const k = String(process.env.HELIUS_API_KEY || '').trim(); if (k) return k; for (const u of [String(process.env.SOLANA_RPC_URL || ''), ...String(process.env.SOLANA_RPC_URLS || '').split(',').map(x => x.split('|')[0])]) { try { if (/helius/i.test(u)) { const v = new URL(u.trim()).searchParams.get('api-key'); if (v) return v; } } catch {} } return ''; };
export const holdersHealth = { lastOkAt: 0, lastSource: '', lastError: '' };
/** Every holder of a mint, aggregated by owner. Tries Helius DAS (exact, paginated), then getProgramAccounts on every RPC in the
 *  pool - some providers reject or silently cap token-program scans. Fails loudly with the fix when nothing works: every
 *  holder round and lotto draw depends on this. */
/** 🏭 ui.259: pay `raw` USDC from the platform wallet to a coin's holders, pro-rata, under the usual eligibility rule (0.005% of the supply, the
 *  creator and the platform never count). Returns what was paid and what could not be (no ATA, no eligible holder). The Paper Mill's
 *  dividends come through here. */
export async function payHoldersUsdc(l, raw, { kind = 'paper', now = Math.floor(Date.now() / 1000) } = {}) { return payHoldersToken(l, raw, { mint: USDC_MINT, decimals: 6, ticker: 'USDC', usd: 1, kind, now }); }
/** ui.271: the same round in any token the platform wallet holds (JupUSD for YOLO): the holders of the coin, by balance, paid from the platform wallet. */
export async function payHoldersToken(l, raw, { mint, decimals = 6, ticker = 'USDC', usd = 1, kind = 'paper', now = Math.floor(Date.now() / 1000) } = {}) {
  raw = BigInt(raw); if (raw <= 0n) return { paidRaw: 0n, recipients: 0, carriedRaw: 0n };
  const platform = platformKeypair(); const FQ = { mint, decimals, ticker };
  const holders = await holdersOf(l.mint, excludedFor(l, platform)); const total = holders.reduce((a, h) => a + h.amount, 0n);
  const eligible = total > 0n ? holders.filter(h => h.amount * 1_000_000n / total >= BigInt(HOLDER_MIN_SHARE_PPM)).slice(0, HOLDERS_ROUND.maxRecipients) : [];
  const eTotal = eligible.reduce((a, h) => a + h.amount, 0n); if (!eligible.length || eTotal <= 0n) return { paidRaw: 0n, recipients: 0, carriedRaw: raw, note: 'no eligible holder yet' };
  const pl = { ...l, quoteMint: FQ.mint, quoteDecimals: FQ.decimals, quoteTicker: FQ.ticker };
  const recipients = eligible.map(h => ({ owner: h.owner, raw: raw * h.amount / eTotal })).filter(r => r.raw > 0n);
  const { paid, carried } = await payQuote(pl, recipients, platform, { forceAta: true });
  const paidRaw = paid.reduce((a, r) => a + r.raw, 0n); const carriedRaw = carried.reduce((a, r) => a + r.raw, 0n);
  if (paidRaw > 0n) {
    recordPayout({ ...baseLedger(l, l.mode), quoteMint: FQ.mint, quoteTicker: FQ.ticker, quoteDecimals: FQ.decimals, quoteUsd: usd, kind, amount: Number(raw) / 10 ** decimals, paidQuote: Number(paidRaw) / 10 ** decimals, payMint: FQ.mint, payTicker: FQ.ticker, recipients: paid.length, carriedRecipients: carried.length, at: now });
    recordWalletPayouts(paid.map(p => ({ wallet: p.owner, amount: Number(p.raw) / 10 ** decimals, usd: Number(p.raw) / 10 ** decimals * usd, unit: 'quote', kind, pool: l.pool, symbol: l.symbol, quoteTicker: FQ.ticker, signature: p.signature, at: now })));
  }
  return { paidRaw, recipients: paid.length, carriedRaw };
}
export async function holdersOf(mint, exclude) {
  const conn = solanaConnection(); const mintInfo = await conn.getAccountInfo(new PublicKey(mint)); const baseProgram = mintInfo?.owner?.equals(TOKEN_2022_PROGRAM_ID) ? TOKEN_2022_PROGRAM_ID : TOKEN_PROGRAM_ID;
  const accs = []; const errors = []; let source = '';
  const key = heliusKeyFor();
  if (key) { try { let cursor; for (let page = 0; page < 60; page++) { const r = await fetch(`https://mainnet.helius-rpc.com/?api-key=${key}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 'h', method: 'getTokenAccounts', params: { mint, limit: 1000, ...(cursor ? { cursor } : {}) } }), signal: AbortSignal.timeout(20_000) }); const j = await r.json(); if (j.error) throw new Error(j.error.message || 'DAS error'); const page_ = j.result?.token_accounts || []; for (const a of page_) accs.push({ owner: a.owner, amount: a.amount }); cursor = j.result?.cursor; if (!cursor || page_.length < 1000) break; } source = 'das'; } catch (e) { errors.push(`DAS: ${String(e?.message || e).slice(0, 80)}`); accs.length = 0; } }
  if (!source) { const { Connection } = await import('@solana/web3.js'); const { rpcEndpoints } = await import('./rpc.mjs'); const urls = [...new Set([conn.rpcEndpoint, ...rpcEndpoints().map(e => e.url)])].filter(Boolean);
    for (const url of urls) { try { const c = url === conn.rpcEndpoint ? conn : new Connection(url, 'confirmed'); const accounts = await c.getParsedProgramAccounts(baseProgram, { filters: [...(baseProgram.equals(TOKEN_2022_PROGRAM_ID) ? [] : [{ dataSize: 165 }]) /* ui.168: a Token-2022 account's size depends on its extensions (a guard coin's accounts carry TransferHookAccount), so the mint filter alone */, { memcmp: { offset: 0, bytes: mint } }] }); if (!accounts.length) { errors.push(`${new URL(url).hostname}: 0 accounts`); continue; } for (const a of accounts) accs.push({ owner: a.account.data.parsed?.info?.owner, amount: a.account.data.parsed?.info?.tokenAmount?.amount || '0' }); source = new URL(url).hostname; break; } catch (e) { errors.push(`${(() => { try { return new URL(url).hostname; } catch { return url; } })()}: ${String(e?.message || e).slice(0, 60)}`); } } }
  if (!source) { holdersHealth.lastError = errors.join(' · '); throw new Error(`cannot list holders. Add a Helius URL to the RPC pool or set HELIUS_API_KEY (DAS), or an RPC that allows getProgramAccounts on the token program · ${errors.join(' · ')}`); }
  holdersHealth.lastOkAt = Math.floor(Date.now() / 1000); holdersHealth.lastSource = source; holdersHealth.lastError = '';
  // ui.70: aggregateHolders drops excluded owners AND every off-curve owner (pool vaults, DEX and lending vaults are program PDAs, never people)
  return aggregateHolders(accs, exclude);
}
async function toSol(l, pendingRaw, platform) { const conn = solanaConnection(); if (l.quoteMint === SOL_MINT_ADDRESS) return pendingRaw; const before = await conn.getBalance(platform.publicKey); const e = await prepareEntrySwap({ owner: platform.publicKey.toBase58(), inputMint: l.quoteMint, outputMint: SOL_MINT_ADDRESS, amountIn: pendingRaw.toString(), slippageBps: 300 }); if (e.skip) throw new Error('no route'); await send(VersionedTransaction.deserialize(Buffer.from(e.transaction, 'base64')), [platform]); const after = await conn.getBalance(platform.publicKey); return BigInt(Math.max(0, after - before)); }
/** Swap `pendingRaw` of the pair token into `payMint` via Jupiter and return the raw amount received (ATA balance delta). */
async function toToken(l, pendingRaw, payMint, platform) {
  const conn = solanaConnection(); if (l.quoteMint === payMint) return pendingRaw;
  const mintPk = new PublicKey(payMint); const info = await conn.getAccountInfo(mintPk); const program = info?.owner?.equals(TOKEN_2022_PROGRAM_ID) ? TOKEN_2022_PROGRAM_ID : TOKEN_PROGRAM_ID; const ata = getAssociatedTokenAddressSync(mintPk, platform.publicKey, false, program);
  const bal = async () => { try { return (await getAccount(conn, ata, 'confirmed', program)).amount; } catch { return 0n; } };
  const before = await bal();
  // big pots (e.g. after a reset) don't fit one route: split into chunks; on a program error retry that chunk smaller with more slippage
  let remaining = BigInt(pendingRaw); let chunk = remaining; let slip = 300; let attempts = 0;
  while (remaining > 0n && attempts < 8) { attempts++; const amt = chunk < remaining ? chunk : remaining;
    try { const e = await prepareEntrySwap({ owner: platform.publicKey.toBase58(), inputMint: l.quoteMint, outputMint: payMint, amountIn: amt.toString(), slippageBps: slip }); if (e.skip) throw new Error('no route to pay token'); await send(VersionedTransaction.deserialize(Buffer.from(e.transaction, 'base64')), [platform]); remaining -= amt; }
    catch (e) { const msg = String(e?.message || e); if (/custom program error|slippage|0x17|Simulation failed/i.test(msg) && amt > 1_000_000n) { chunk = amt / 2n; slip = Math.min(1000, slip + 200); continue; } if (remaining < BigInt(pendingRaw)) break; throw e; } }
  const after = await bal(); return after > before ? after - before : 0n;
}
/** The token holders are paid in: the pair token (default), or `payMint` (e.g. $EMBER) after a swap. Returns a launch-like view for payQuote. */
export function payTokenOf(l) { if (!l.payMint || l.payMint === l.quoteMint) return null; const q = loadQuoteRegistry().quotes.find(x => x.mint === l.payMint); return { mint: l.payMint, decimals: q?.decimals ?? 6, ticker: q?.ticker || (l.payMint === '5dvXTZ5qwgafnHtwu3Ls3QrWx1U4LQsFeCuJgkk4QEC6' ? 'EMBER' : l.payMint.slice(0, 4)), program: q?.tokenProgram === 'token2022' ? 'token2022' : 'spl' }; }
// Wallets that must never be treated as holders: creator, platform, splits, and the PROGRAM authorities that own pool vaults
// (DBC pool authority on the curve, DAMM v2 pool authority after graduation - paying those is money lost forever).
export const PROGRAM_AUTHORITIES = [...PROGRAM_ADDRESSES]; // derived from the SDKs in authorities.mjs (ui.70): the DBC one was typed wrong for months and paid the curve's own vault
export const excludedFor = (l, platform) => new Set([l.creatorWallet, platform.publicKey.toBase58(), ...PROGRAM_AUTHORITIES, ...(l.splits || []).map(s => s.wallet)]);
/** ui.122: what a coin owes its holders from rounds that could not deliver (no token account and a share under the rent, a send that failed,
 *  a blacklisted or program address), with the reason and how long. Pure over the mode state. */
export function owedHolders(l, ps = readModeState()[l.pool] || {}) {
  const pay = ps.owedPay && Object.keys(ps.owedPay).length ? { map: ps.owedPay, mint: ps.owedPayMint || l.payMint, key: 'owedPay' } : { map: ps.owed || {}, mint: l.quoteMint, key: 'owed' };
  const tok = pay.key === 'owedPay' ? (payTokenOf({ ...l, payMint: pay.mint }) || { mint: pay.mint, decimals: 6, ticker: 'pay token' }) : { mint: l.quoteMint, decimals: l.quoteDecimals || 9, ticker: l.quoteTicker, program: l.quoteProgram };
  const why = ps.owedWhy || {};
  return { key: pay.key, token: tok, wallets: Object.entries(pay.map).filter(([, v]) => BigInt(v || '0') > 0n).map(([wallet, raw]) => ({ wallet, raw: String(raw), amount: Number(raw) / 10 ** tok.decimals, reason: why[wallet]?.reason || '', since: Number(why[wallet]?.since || 0), lastTry: Number(why[wallet]?.at || 0) })) };
}
/** ui.122: pay what a coin owes, now, without waiting for new fees. The money never left the platform wallet (a carried share is a transfer
 *  that was not made), so this is the platform handing over what it holds for those wallets. Every wallet in the owed map is tried, eligible
 *  today or not (it earned the share when it was): payQuote still refuses blacklisted and program addresses and still skips a share under the
 *  rent when the wallet has no token account, so those stay owed with their reason. Idempotent; `--dry` reads only. */
export async function settleOwedHolders(l, { dry = false, log = () => {}, wallets = null, force = false } = {}) {
  assertLegacyMoneyPath('legacy owed settlement'); const st = readModeState(); const ps = st[l.pool] || {}; const o = owedHolders(l, ps);
  let rows = o.wallets; if (wallets?.length) rows = rows.filter(r => wallets.includes(r.wallet));
  // ui.131: the hourly pass tries only what can be paid now. A wallet with no token account and a share under the rent gets it with its next
  // round (mergeOwed) the moment it holds any of the token; a program address or a blacklisted wallet never; a send the wallet could not fund
  // waits six hours. Trying 500 of those every hour cost a scan and a simulation each and paid nobody. `--force` (the script) tries them all.
  const nowS0 = Math.floor(Date.now() / 1000); const settleable = r => force || wallets?.length || !(/^(no-token-account|program-address|blacklisted|under-floor)/.test(r.reason || '') || (/insufficient funds/i.test(r.reason || '') && nowS0 - (r.lastTry || 0) < 6 * 3600));
  const skipped = rows.filter(r => !settleable(r)); rows = rows.filter(settleable); if (!rows.length) return { paid: [], carried: [], nothing: true, skipped: skipped.length };
  if (dry) return { paid: [], carried: [], dry: true, rows, skipped: skipped.length, token: o.token };
  const platform = platformKeypair(); const pl = o.key === 'owedPay' ? { ...l, quoteMint: o.token.mint, quoteDecimals: o.token.decimals, quoteTicker: o.token.ticker, quoteProgram: o.token.program } : l; const now = Math.floor(Date.now() / 1000);
  const { paid, carried } = await payQuote(pl, rows.map(r => ({ owner: r.wallet, raw: BigInt(r.raw), accrued: r.raw })), platform);
  const usd = await jupiterUsdPrice(pl.quoteMint).catch(() => 0); const dec = pl.quoteDecimals || 9; const paidRaw = paid.reduce((a, r) => a + r.raw, 0n);
  const fresh = readModeState(); const cur = fresh[l.pool] || {}; const acc = settleOwed(cur[o.key] || {}, paid, carried, cur.owedWhy, now);
  fresh[l.pool] = { ...cur, [o.key]: acc.owed, [o.key === 'owedPay' ? 'owedPayRaw' : 'owedRaw']: acc.owedRaw, owedWallets: acc.owedWallets, owedWhy: acc.owedWhy, owedSettledAt: now, ...(paidRaw > 0n ? { paidHoldersRaw: (BigInt(cur.paidHoldersRaw || '0') + (o.key === 'owed' ? paidRaw : 0n)).toString() } : {}) }; writeModeState(fresh);
  if (paid.length) {
    recordPayout({ ...baseLedger(l, 'holders'), kind: 'holders', amount: Number(paidRaw) / 10 ** dec, paidQuote: Number(paidRaw) / 10 ** dec, ...(o.key === 'owedPay' ? { payMint: pl.quoteMint, payTicker: pl.quoteTicker, paidPay: Number(paidRaw) / 10 ** dec, payUsd: usd } : {}), recipients: paid.length, carriedRecipients: carried.length, payInQuote: true, claimed: 0, signature: paid[0]?.signature, at: now, note: 'owed shares settled (carried rounds paid out)' });
    recordWalletPayouts(paid.map(p => ({ wallet: p.owner, amount: Number(p.raw) / 10 ** dec, usd: Number(p.raw) / 10 ** dec * usd, unit: 'quote', kind: 'holders', pool: l.pool, symbol: l.symbol, quoteTicker: pl.quoteTicker, signature: p.signature, at: now })));
    emit({ kind: 'holders', pool: l.pool, mint: l.mint, symbol: l.symbol, usd: Number(paidRaw) / 10 ** dec * usd, extra: { recipients: paid.length, owed: true } });
  }
  if (paid.length || carried.length) log(`  ${l.symbol}: owed shares · ${paid.length} paid (${(Number(paidRaw) / 10 ** dec).toFixed(6)} ${pl.quoteTicker})${carried.length ? ` · ${carried.length} still owed: ${carried.slice(0, 5).map(c => `${c.owner.slice(0, 4)}… ${c.reason}`).join(', ')}${carried.length > 5 ? ` and ${carried.length - 5} more` : ''}` : ''}`);
  return { paid, carried, token: o.token };
}
/** ui.131: write off owed shares that will never be delivered (a program address, a blacklisted wallet, a dust share to a wallet with no token
 *  account) or, with `all`, every owed share of the coin. The money stays in the platform wallet; a `writeoff` ledger row per coin says how much,
 *  to how many wallets and why, so the books explain it. Returns what was cleared. */
export function writeOffOwed(l, { reasons = ['program-address', 'blacklisted', 'no-token-account'], all = false, dry = false, by = 'operator' } = {}) {
  const st = readModeState(); const ps = st[l.pool]; if (!ps) return { cleared: 0, wallets: 0 }; const o = owedHolders(l, ps); const dec = o.token.decimals;
  const hit = o.wallets.filter(w => all || reasons.some(r => String(w.reason || '').startsWith(r)) || (reasons.includes('unknown') && !w.reason)); if (!hit.length) return { cleared: 0, wallets: 0, token: o.token };
  const clearedRaw = hit.reduce((a, w) => a + BigInt(w.raw), 0n); const cleared = Number(clearedRaw) / 10 ** dec;
  if (dry) return { cleared, wallets: hit.length, token: o.token, dry: true, byReason: hit.reduce((m, w) => { const k = (w.reason || 'unknown').split(':')[0]; m[k] = (m[k] || 0) + 1; return m; }, {}) };
  const map = { ...(ps[o.key] || {}) }; const why = { ...(ps.owedWhy || {}) }; for (const w of hit) { delete map[w.wallet]; delete why[w.wallet]; }
  const left = Object.values(map).reduce((a, v) => a + BigInt(v || '0'), 0n); const now = Math.floor(Date.now() / 1000);
  st[l.pool] = { ...ps, [o.key]: map, [o.key === 'owedPay' ? 'owedPayRaw' : 'owedRaw']: left.toString(), owedWallets: Object.keys(map).length, owedWhy: why, owedWrittenOff: { at: now, by, wallets: (ps.owedWrittenOff?.wallets || 0) + hit.length, amount: (ps.owedWrittenOff?.amount || 0) + cleared } }; writeModeState(st);
  try { recordPayout({ ...baseLedger(l, 'holders'), kind: 'writeoff', amount: cleared, claimed: 0, at: now, note: `owed holder shares written off: ${cleared.toFixed(6)} ${o.token.ticker} to ${hit.length} wallet(s) (${all ? 'all' : reasons.join(', ')}); the tokens stay in the platform wallet` }); } catch {}
  return { cleared, wallets: hit.length, token: o.token, byReason: hit.reduce((m, w) => { const k = (w.reason || 'unknown').split(':')[0]; m[k] = (m[k] || 0) + 1; return m; }, {}) };
}
/** The coins that owe something, for the keeper's pass and the script. */
export function owedCoins(list = listLaunches()) { /* the Meteora keeper's default; a caller may pass its own coin list (one settler per coin) */ const st = readModeState(); return list.filter(l => { if (l.hidden || l.stopped) return false; const ps = st[l.pool]; return Boolean(ps) && (BigInt(ps.owedRaw || '0') > 0n || BigInt(ps.owedPayRaw || '0') > 0n); }); }
let lastUsd = new Map(); const baseLedger = (l, mode) => ({ mode, pool: l.pool, symbol: l.symbol, quoteMint: l.quoteMint, quoteTicker: l.quoteTicker, quoteDecimals: l.quoteDecimals, quoteUsd: lastUsd.get(l.pool) || 0, ...(l.engine && l.engine !== 'dbc' ? { engine: l.engine } : {}) }); /* ui.305: a round carries its coin's engine when it is not the DBC rail's, so each ledger view finds its own rows */

/**
 * Verifiable SuperLotto draw: `n` distinct winners from `holders`, seeded by a finalized blockhash.
 * Pure - anyone can re-run it with the published inputs (blockhash, pool, round, holder snapshot, ticket model).
 * ui.236, the ticket model is the creator's: sqrt (⌊√balance⌋+1, the classic), linear (one ticket per token, whales rule),
 * flat (one wallet one ticket, pure raffle). Every other caller keeps sqrt.
 */
export const TICKET_MODELS = ['sqrt', 'linear', 'flat'];
export const ticketsOf = (amount, model = 'sqrt') => model === 'flat' ? 1n : model === 'linear' ? BigInt(Math.floor(Number(amount) / 1e6)) + 1n : BigInt(Math.floor(Math.sqrt(Number(amount) / 1e6))) + 1n;
export function drawWinners(holders, { blockhash, pool, round, n = LOTTO_WINNERS, model = 'sqrt' }) {
  let tickets = holders.map(h => ({ owner: h.owner, w: ticketsOf(h.amount, model) }));
  const totalTickets = tickets.reduce((a, t) => a + t.w, 0n); const seed = createHash('sha256').update(Buffer.concat([Buffer.from(blockhash), Buffer.from(pool), Buffer.from(String(round))])).digest();
  const winners = []; const count = Math.min(n, tickets.length); /* ui.157: fixed up front; the shrinking ticket list used to stop the draw at half the holders when fewer than 2n held the coin */
  for (let i = 0; i < count; i++) {
    const remaining = tickets.reduce((a, t) => a + t.w, 0n); const roll = BigInt('0x' + createHash('sha256').update(Buffer.concat([seed, Buffer.from(String(i))])).digest('hex')) % remaining;
    let acc = 0n, pick = tickets[tickets.length - 1]; for (const t of tickets) { acc += t.w; if (roll < acc) { pick = t; break; } }
    winners.push({ owner: pick.owner, tickets: pick.w.toString() }); tickets = tickets.filter(t => t.owner !== pick.owner);
  }
  return { winners, totalTickets: totalTickets.toString(), participants: holders.length, seed: seed.toString('hex') };
}

/** Pure: rank net buyers (buys − sells in quote units) over a set of trades, excluding given wallets. */
export function rankNetBuyers(trades, exclude = new Set(), n = BOUNTY_SPLIT.length) {
  const net = new Map(); for (const t of trades) { if (!t.trader || exclude.has(t.trader)) continue; net.set(t.trader, (net.get(t.trader) || 0) + (t.side === 'buy' ? 1 : -1) * Number(t.quoteAmount || 0)); }
  return [...net.entries()].filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]).slice(0, n).map(([wallet, netQ], i) => ({ wallet, net: netQ, rank: i + 1, bps: BOUNTY_SPLIT[i] }));
}
/** Pure: should the Dip Defender fire? Drawdown from the 24h high ≥ trigger, or the chest has been idle too long. */
export function dipDecision({ priceLog = [], price, dipPct, now, lastBuyAt = 0, firstPendingAt = 0, idleHours = DIP_IDLE_HOURS }) {
  const log = priceLog.filter(p => p.t >= now - 86400); const high = Math.max(price || 0, ...log.map(p => p.p)); const drawdown = high > 0 && price > 0 ? 1 - price / high : 0;
  const idle = firstPendingAt > 0 && now - (lastBuyAt || firstPendingAt) > idleHours * 3600;
  return { fire: drawdown >= dipPct / 100 || idle, reason: drawdown >= dipPct / 100 ? 'dip' : idle ? 'idle' : 'guarding', drawdown, high };
}
/** Buy the coin with `pending` quote (curve before graduation, Jupiter after) and burn everything the platform holds of it. */
async function buyAndBurn(l, pending, platform, conn, dec, now, ps, save, mode, { note = '' } = {}) { let unspentRaw = 0n;
  const st = await poolState(l.pool, l.config); const mintInfo = await conn.getAccountInfo(new PublicKey(l.mint)); const baseProgram = mintInfo?.owner?.equals(TOKEN_2022_PROGRAM_ID) ? TOKEN_2022_PROGRAM_ID : TOKEN_PROGRAM_ID; const baseAta = getAssociatedTokenAddressSync(new PublicKey(l.mint), platform.publicKey, false, baseProgram);
  const before = await getAccount(conn, baseAta, 'confirmed', baseProgram).then(a => a.amount).catch(() => 0n); let buySig;
  if (!st.isMigrated) {
    // On-curve buy, chunked. A big war chest (a dip chest, or a burn pot that fell behind) on a near-full curve overflows the
    // migration threshold and the DBC program rejects the WHOLE buy ("Transaction simulation failed: Error processing Instruction").
    // Firing it in one shot then threw and retried the same failing tx every round forever, stranding the pot (seen live: WEN, DIP).
    // Halve and retry like the graduated path (swapResilient), and keep the unbought remainder queued for the next round.
    let amt = pending, spent = 0n, tries = 0;
    for (; amt > 0n && tries < 6; tries++) {
      try { const sw = await prepareSwap({ owner: platform.publicKey.toBase58(), pool: l.pool, amountIn: amt.toString(), swapBaseForQuote: false, slippageBps: 500, config: l.config }); buySig = await send(Transaction.from(Buffer.from(sw.transaction, 'base64')), [platform]); spent = amt; break; }
      catch (e) { const msg = String(e?.message || e); if (amt > 1_000_000n && /simulation failed|custom program error|0x17|slippage|exceed|threshold|InvalidQuote|amount/i.test(msg)) { amt = amt / 2n; continue; } throw e; }
    }
    if (spent <= 0n) throw new Error('on-curve buyback: no buy fit under the curve capacity (chest kept, retried next round)');
    if (spent < pending) unspentRaw = pending - spent;
    pending = spent;
  }
  else if (l.quoteMint === EMBER_MINT && neverSellEmber()) { const { buyInOwnPool } = await import('./deeppool.mjs'); const r = await buyInOwnPool(l, { quoteRaw: pending, slippageBps: 500 }); if (r.skipped || !(r.quoteRaw > 0n)) throw new Error(`in-pool buyback: ${r.skipped || 'nothing bought'} (pot kept, retried next round)`); buySig = r.sig; if (r.quoteRaw < pending) { unspentRaw = pending - r.quoteRaw; pending = r.quoteRaw; } } /* ui.118: $EMBER pair after graduation: the buy happens inside the coin's own DAMM v2 pool, so the $EMBER stays there as liquidity; a router would sell it on the way */
  else { const r = await swapResilient({ inputMint: l.quoteMint, outputMint: l.mint, amountRaw: pending, platform, slippageBps: 500 }); if (r.spentRaw <= 0n) throw new Error('buyback swap: no chunk went through'); buySig = r.sig; if (r.leftRaw > 0n) { pending = r.spentRaw; unspentRaw = r.leftRaw; } }
  save({ pendingRaw: unspentRaw.toString(), lastRunAt: now }); // bought - never buy the same pending twice even if the burn below fails
  const after = await getAccount(conn, baseAta, 'confirmed', baseProgram).then(a => a.amount).catch(() => 0n);
  // Burn what this round bought plus anything an earlier round bought but failed to burn (carried in `unburnedRaw`) - never the wallet's
  // other holdings. On $EMBER (and any coin the platform holds for the burn campaign) "burn everything we hold" would
  // torch prize inventory; on a coin with no other holdings the two are identical.
  const reserved = BigInt(RESERVED_BASE[l.mint] || 0); const delta = after > before ? after - before : 0n; const carry = BigInt(ps.unburnedRaw || '0'); let bought = delta + carry; if (bought > after) bought = after; if (reserved > 0n && after - bought < 0n) bought = after;
  save({ pendingRaw: '0', lastRunAt: now, unburnedRaw: bought.toString() });
  let burnSig; if (bought > 0n) { const tx = new Transaction().add(createBurnCheckedInstruction(baseAta, new PublicKey(l.mint), platform.publicKey, bought, 6, [], baseProgram)); burnSig = await send(tx, [platform]); }
  recordPayout({ ...baseLedger(l, mode), kind: 'burn', amount: Number(pending) / 10 ** dec, burned: Number(bought) / 1e6, claimed: 0, signature: burnSig || buySig, buySignature: buySig || '', at: now, ...(note ? { note } : {}) });
  save({ pendingRaw: '0', emptyRounds: 0, lastRunAt: now, unburnedRaw: burnSig ? '0' : bought.toString(), burnedRaw: (BigInt(ps.burnedRaw || '0') + (burnSig ? bought : 0n)).toString(), rounds: Number(ps.rounds || 0) + 1 }); return { mode, action: 'burned', burned: bought.toString(), buySig, burnSig };
}

/** Exact-in swap between two mints through Jupiter from the platform wallet; returns the raw amount received. */
/** Jupiter swap that survives big pots: try whole; on a program error (0x17xx / slippage / simulation) halve the chunk and widen
 *  slippage (up to 10%), keep going until the amount is spent or 8 attempts are used. Returns the last signature and what was spent. */
export async function swapResilient({ inputMint, outputMint, amountRaw, platform, slippageBps = 300, maxImpactPct = 0 }) {
  let remaining = BigInt(amountRaw); let chunk = remaining; let slip = slippageBps; let attempts = 0; let lastSig = ''; const spentStart = remaining;
  while (remaining > 0n && attempts < 8) { attempts++; const amt = chunk < remaining ? chunk : remaining;
    try { const e = await prepareEntrySwap({ owner: platform.publicKey.toBase58(), inputMint, outputMint, amountIn: amt.toString(), slippageBps: slip }); if (e.skip) throw new Error('no route');
      /* slippage protects against the price MOVING after the quote, not against a quote that is already terrible: a thin pool quotes 0.000958 AMATx for $27.79 with a straight face. The caller sets a ceiling on the quoted impact and the buy is refused above it, nothing sent. */
      if (maxImpactPct > 0 && Number(e.priceImpactPct || 0) > maxImpactPct) throw new Error(`price impact ${Number(e.priceImpactPct).toFixed(1)}% is above the ${maxImpactPct}% limit for this buy, refused`);
      lastSig = await send(VersionedTransaction.deserialize(Buffer.from(e.transaction, 'base64')), [platform]); remaining -= amt; }
    catch (e) { const msg = String(e?.message || e); if (/custom program error|slippage|0x17|Simulation failed|no route/i.test(msg) && amt > 1_000_000n) { chunk = amt / 2n; slip = Math.min(1000, slip + 200); continue; } if (remaining < spentStart) break; throw e; } }
  return { sig: lastSig, spentRaw: spentStart - remaining, leftRaw: remaining };
}
/** What a confirmed swap paid into the wallet. Pure. A swap INTO SOL is unwrapped by Jupiter (wrapAndUnwrapSol), so its proceeds are lamports: the wrapped-SOL token
 *  account never moves. The wallet's own balance did (less the network fee, so this slightly understates). That wallet also receives fee claims, so for SOL never count
 *  more than the route quoted. */
export function swapProceeds(before, after, quoted, native) { const delta = after > before ? after - before : 0n; return native && quoted > 0n && delta > quoted ? quoted : delta; }
/** A swap from the platform wallet, with enough detail to know whether it may have been SENT. `stage` on a thrown error: 'quote' = nothing was sent (safe to retry) ·
 *  'send' = a transaction went out and may have landed even though it reported a failure (NEVER retry blindly). */
export async function swapExactDetailed(inputMint, outputMint, amountRaw, platform) {
  if (inputMint === outputMint) return { out: amountRaw, stage: 'same', sig: '' }; const conn = solanaConnection(); const native = outputMint === SOL_MINT_ADDRESS; let bal;
  if (native) bal = async () => BigInt(await conn.getBalance(platform.publicKey, 'confirmed'));
  else { const out = new PublicKey(outputMint); const info = await conn.getAccountInfo(out); const program = info?.owner?.equals(TOKEN_2022_PROGRAM_ID) ? TOKEN_2022_PROGRAM_ID : TOKEN_PROGRAM_ID; const ata = getAssociatedTokenAddressSync(out, platform.publicKey, false, program); bal = async () => { try { return (await getAccount(conn, ata, 'confirmed', program)).amount; } catch { return 0n; } }; }
  const before = await bal(); let e; try { e = await prepareEntrySwap({ owner: platform.publicKey.toBase58(), inputMint, outputMint, amountIn: amountRaw.toString(), slippageBps: 300 }); } catch (err) { throw Object.assign(err instanceof Error ? err : new Error(String(err)), { stage: 'quote' }); } if (e.skip) throw Object.assign(new Error('no route'), { stage: 'quote' });
  let sig = ''; try { const r = await send(VersionedTransaction.deserialize(Buffer.from(e.transaction, 'base64')), [platform]); sig = typeof r === 'string' ? r : String(r?.sig || r?.signature || ''); } catch (err) { const e2 = err instanceof Error ? err : new Error(String(err)); throw Object.assign(e2, { stage: e2.landed === false ? 'quote' : 'send' }); } /* failed on-chain or expired = nothing moved = as safe to retry as a missing quote. A timeout stays 'send' and carries e.sig */
  const after = await bal(); return { out: swapProceeds(before, after, BigInt(e.outAmount || '0'), native), stage: 'done', sig, quoted: String(e.outAmount || '0') };
}
async function swapExact(inputMint, outputMint, amountRaw, platform) { return (await swapExactDetailed(inputMint, outputMint, amountRaw, platform)).out; }
/** What `wallet` gained or lost of one asset in a confirmed transaction, in the asset's smallest unit (negative = spent). `mint` = SOL_MINT_ADDRESS reads lamports,
 *  net of the network fee the wallet paid. Pure: takes the object getTransaction returns. null when the wallet is not in it. */
export function walletDelta(tx, wallet, mint) {
  if (!tx?.meta) return null; const msg = tx.transaction?.message; const keys = [...(msg?.staticAccountKeys || msg?.accountKeys || []), ...(tx.meta.loadedAddresses?.writable || []), ...(tx.meta.loadedAddresses?.readonly || [])].map(k => String(k?.pubkey ?? k));
  if (mint === SOL_MINT_ADDRESS) { const i = keys.indexOf(wallet); return i < 0 ? null : BigInt(tx.meta.postBalances[i]) - BigInt(tx.meta.preBalances[i]); }
  const sum = list => (list || []).filter(b => b.owner === wallet && b.mint === mint).reduce((n, b) => n + BigInt(b.uiTokenAmount?.amount || '0'), 0n); const touched = [...(tx.meta.preTokenBalances || []), ...(tx.meta.postTokenBalances || [])].some(b => b.owner === wallet && b.mint === mint);
  return touched ? sum(tx.meta.postTokenBalances) - sum(tx.meta.preTokenBalances) : null;
}
/** From a token account's signature list (getSignaturesForAddress: newest first, each with blockTime), the ones that landed in the window after `t0` and did not
 *  fail. Used to find the platform wallet's swap that followed a Conviction withdrawal. Pure. */
export function signaturesInWindow(infos, t0, { before = 120, after = 1200 } = {}) { return (infos || []).filter(i => !i.err && Number(i.blockTime) >= t0 - before && Number(i.blockTime) <= t0 + after).sort((a, b) => Number(a.blockTime) - Number(b.blockTime)).map(i => i.signature); }
/** Credit a coin's pot by hand, once per reference (a transaction signature). Pure on `state`. */
export function creditPot(state, l, raw, ref) {
  const amt = BigInt(raw); if (amt <= 0n) return { ok: false, why: 'the amount must be positive' }; if (!ref) return { ok: false, why: 'a reference (the transaction signature) is required, so the same money is never credited twice' };
  const main = state[l.pool] || { pendingRaw: '0', emptyRounds: 0, lastRunAt: 0, rounds: 0 }; if (main.credits?.[ref]) return { ok: false, why: `${ref.slice(0, 16)}... was already credited (${main.credits[ref]})` };
  state[l.pool] = { ...main, pendingRaw: (BigInt(main.pendingRaw || '0') + amt).toString(), credits: { ...(main.credits || {}), [ref]: amt.toString() } }; return { ok: true, pendingRaw: state[l.pool].pendingRaw };
}
/** Realized Conviction profit (USDC in the platform wallet): 50% → the coin's holder pot (pair token), 30% → buy & burn the coin, 20% → buy & burn $EMBER. */
export async function routePerpHarvest(l, split, { paper = !PERP.live, control = '' } = {}) {
  const P = await import('./perp.mjs'); if (paper) { P.recordProfitRouting(l.pool, { holdersUsd: split.holders, burnUsd: split.burn, emberUsd: split.ember }); return { paper: true, ...split }; }
  const platform = platformKeypair(); const dec = l.quoteDecimals || 9; const usd = await jupiterUsdPrice(l.quoteMint); const out = await routeHarvest(l, split, platform, dec, usd, Math.floor(Date.now() / 1000), { control });
  out.holderRound = await payPerpHolderPot(l); return out;
}
/** A harvest, settled: route it, pay the holder pot, and write the ledger row. The ONE path for both places a harvest can happen: the keeper's upkeep pass, and
 *  a fee round (decide() harvests whenever profit crosses the step, including while new fees are being added). The fee round used to ignore it: the profit was
 *  withdrawn from the venue to the platform wallet and then routed to nobody. `step` is the result of perp.mjs step(). */
export async function settlePerpHarvest(l, step, { log = () => {} } = {}) {
  if (!step?.harvest) return null; const control = String((step.actions || []).find(a => a.type === 'harvest')?.withdrawSig || ''); const routed = await routePerpHarvest(l, step.harvest, { control }).catch(e => ({ error: String(e?.message || e).slice(0, 120) })); const paper = !PERP.live;
  recordPayout({ engine: 'dbc', pool: l.pool, mint: l.mint, symbol: l.symbol, quoteMint: l.quoteMint, quoteTicker: l.quoteTicker, mode: 'perp', kind: 'perp', amount: 0, claimed: 0, at: Math.floor(Date.now() / 1000), note: `harvest @ ${step.mark}${paper ? ' · paper' : ''}`, harvest: routed });
  const usd2 = v => `$${Number(v || 0).toFixed(2)}`; log(routed?.error ? `  🎯 ${l.symbol}: harvest could NOT be routed · ${routed.error}` : `  🎯 ${l.symbol}: harvested ${usd2((step.harvest.holders || 0) + (step.harvest.burn || 0) + (step.harvest.ember || 0))} → holders ${usd2(routed.holders)} · buyback & burn ${usd2(routed.burn)} · $EMBER burn ${usd2(routed.ember)}${paper ? ' (paper)' : ''}${routed.stuck?.length ? ` · ${routed.stuck.length} leg(s) need a look` : ''}${Object.keys(routed.owed || {}).length ? ' · part waits for the next harvest' : ''}`);
  return routed;
}
/** Pay a Conviction coin's holder pot (the non-position share of fees plus the holders' half of every harvest) on the normal holder rules. It used to be visited only
 *  when a fee round brought a non-position share with it, so on a coin set to 100% Conviction the harvested profit would have sat in the pot forever. */
export async function payPerpHolderPot(l, { dry = false, onChainCreator } = {}) { try { const side = BigInt(readModeState()[`${l.pool}#holders`]?.pendingRaw || '0'); if (side <= 0n) return { action: 'empty' }; return await routeShare({ ...l, mode: 'holders', holdersBps: 10_000, perpMarket: undefined }, '0', { dry, onChainCreator, stateKey: `${l.pool}#holders` }); } catch (e) { return { error: String(e?.message || e).slice(0, 100) }; } }
/** Money a coin that LEFT Conviction still has in the platform wallet: the parked position share (paper mode, or a failed USDC swap) and its
 *  side pot. Moves both into the coin's main pot so the NEW module pays them out. Pure on `state`; no venue, no chain. The Milestone Vault uses
 *  the same `#holders` side pot for its releases, so a coin that moved to the vault keeps it. */
export function releasePerpLeftovers(state, l) {
  const main = state[l.pool] || { pendingRaw: '0', emptyRounds: 0, lastRunAt: 0, rounds: 0 }; const sideKey = `${l.pool}#holders`; const side = state[sideKey];
  const parked = BigInt(main.parkedRaw || '0'); const sideRaw = l.mode === 'vault' ? 0n : BigInt(side?.pendingRaw || '0'); const total = parked + sideRaw;
  if (total <= 0n) return { releasedRaw: 0n, parkedRaw: 0n, sideRaw: 0n };
  state[l.pool] = { ...main, pendingRaw: (BigInt(main.pendingRaw || '0') + total).toString(), parkedRaw: '0' }; if (sideRaw > 0n) state[sideKey] = { ...side, pendingRaw: '0' };
  return { releasedRaw: total, parkedRaw: parked, sideRaw };
}
/** Of the USDC the venue adapter SAYS it withdrew, how much may be routed: never more than what verifiably arrived in the platform wallet. Pure. */
export function arrivedUsdc(beforeRaw, afterRaw, claimedUsd) { const claimed = BigInt(Math.max(0, Math.round(Number(claimedUsd || 0) * 1e6))); /* round, exactly as the venue adapter converts the amount it withdraws */ const delta = afterRaw > beforeRaw ? afterRaw - beforeRaw : 0n; return { arrived: delta < claimed ? delta : claimed, claimed, short: claimed > delta ? claimed - delta : 0n }; }
/** Does this coin (no longer on Conviction) still have anything to look after or hand over? */
/** 🔮 Predict upkeep, every keeper tick: place the parked stake once the vote closed, look after every open position, pay prizes to the holder pot.
 *  The parked stake is the module's `parkedRaw`; what the placement spent comes off it here, in the same state the round writes. */
export async function predictUpkeep(l, { log = () => {}, deps = {} } = {}) {
  const PR = await import('./predict.mjs'); const state = readModeState(); const ps = state[l.pool] || { pendingRaw: '0', emptyRounds: 0, lastRunAt: 0, rounds: 0 }; const parked = BigInt(ps.parkedRaw || '0'); const dec = l.quoteDecimals || 9;
  const usd = parked > 0n ? (Number(ps.lastUsd || 0) > 0 ? Number(ps.lastUsd) : await jupiterUsdPrice(l.quoteMint).catch(() => lastUsd.get(l.pool) || 0)) : 0; /* the price the round parked it at; a fresh read only when the round left none */
  const r = await PR.tick(l, { stakeRaw: parked, quoteUsd: usd, log, deps, placing: l.mode === 'predict' && !l.paused && !routingFrozen() });
  if (r.usedRaw > 0n) { const st2 = readModeState(); const ps2 = st2[l.pool] || ps; const left = BigInt(ps2.parkedRaw || '0') - r.usedRaw; makeSave(st2, l.pool, ps2)({ parkedRaw: (left < 0n ? 0n : left).toString(), lastUsd: usd }); }
  if (r.placed || r.closed.length) invalidateMarkets();
  return { ...r, usedUsd: Number(r.usedRaw) / 10 ** dec * usd };
}
export async function perpLeftovers(l) {
  if (l.mode === 'perp') return false; const P = await import('./perp.mjs'); const c = P.coinState(l.pool); if (!c) return false; const st = readModeState(); const main = st[l.pool] || {};
  return P.exposure(c).any || BigInt(main.parkedRaw || '0') > 0n || BigInt(main.unwindUsdcRaw || '0') > 0n || (l.mode !== 'vault' && BigInt(st[`${l.pool}#holders`]?.pendingRaw || '0') > 0n);
}
async function usdcBalance(owner) { try { return (await getAccount(solanaConnection(), getAssociatedTokenAddressSync(new PublicKey(USDC_MINT), owner.publicKey), 'confirmed', TOKEN_PROGRAM_ID)).amount; } catch { return 0n; } }
/** USDC that came back from a Conviction position: swap it into the pair token and credit the coin's pot. Rules as everywhere: a swap that was never sent waits
 *  (`unwindUsdcRaw`) and is retried; a swap that WAS sent but cannot be confirmed is never repeated and is recorded with its signature (`unwindUnbooked`), where the
 *  keeper's self-repair pass verifies it on-chain (solana/reconcile.mjs). Every credit is keyed by the swap's signature, so it can never be booked twice. */
export async function settleUnwindUsdc(l, usdcRaw, platform, { swap = swapExactDetailed, log = () => {}, note = () => {}, now = Math.floor(Date.now() / 1000), control = '' } = {}) {
  const out = {}; let q = 0n, err = '', stage = '', sig = ''; try { const r2 = await swap(USDC_MINT, l.quoteMint, usdcRaw, platform); q = r2.out; stage = r2.stage; sig = r2.sig || ''; } catch (e) { err = String(e?.message || e).slice(0, 100); stage = e?.stage === 'quote' ? 'quote' : 'send'; sig = String(e?.sig || ''); }
  const state = readModeState(); const main = state[l.pool] || { pendingRaw: '0', emptyRounds: 0, lastRunAt: 0, rounds: 0 }; const usd = Number(usdcRaw) / 1e6;
  if (q > 0n) { state[l.pool] = { ...main, pendingRaw: (BigInt(main.pendingRaw || '0') + q).toString(), unwindUsdcRaw: '0', ...(sig ? { credits: { ...(main.credits || {}), [sig]: q.toString() } } : {}) }; out.creditedRaw = q.toString(); out.swapSig = sig; log(`  🎯 ${l.symbol}: $${usd.toFixed(2)} from its Conviction position goes to the ${l.mode} pot${sig ? ` · swap ${sig}` : ''}`); note(`Conviction: $${usd.toFixed(2)} taken out of the position and handed to the ${l.mode} module`); }
  else if (stage === 'quote') { state[l.pool] = { ...main, unwindUsdcRaw: usdcRaw.toString() }; log(`  🎯 ${l.symbol}: $${usd.toFixed(2)} USDC waiting to be swapped for the ${l.mode} pot (nothing was sent)${err ? ` · ${err}` : ''}`); }
  else { state[l.pool] = { ...main, unwindUsdcRaw: '0', unwindUnbooked: [...(main.unwindUnbooked || []), { at: now, usd, sig, control, err }].slice(-20) }; out.unbookedUsd = usd; out.swapSig = sig; log(`  🎯 ${l.symbol}: a $${usd.toFixed(2)} swap was sent but is not confirmed yet${sig ? ` (${sig})` : ''}${err ? ` · ${err}` : ''}. It is NOT repeated; the keeper verifies it on-chain by itself`); note(`Conviction: a $${usd.toFixed(2)} swap was sent but could not be confirmed. Not repeated; the keeper verifies it on-chain`); }
  if (control) state[l.pool] = { ...state[l.pool], settledWithdrawals: { ...(state[l.pool].settledWithdrawals || {}), [control]: sig || stage || 'handled' } };
  writeModeState(state); return out;
}
/**
 * One tick for a coin that LEFT Conviction (a Council vote, or the three-liquidations fallback). The keeper calls it until nothing is left.
 *   1. wallet-side money (parked share, side pot) goes to the coin's pot right away: no venue involved
 *   2. the position: `manage` keeps harvesting and watching for liquidation · `close` exits and withdraws (see PERP.unwind)
 *   3. USDC that verifiably arrived is swapped to the pair token and credited to the pot, for the new module to pay out
 * A failed swap keeps the USDC booked (`unwindUsdcRaw`) and retries; nothing is ever routed that did not arrive.
 */
export async function unwindPerp(l, { log = () => {}, dry = false, mark = 0, deps = {} } = {}) {
  const P = await import('./perp.mjs'); const mode = P.unwindMode(); const now = Math.floor(Date.now() / 1000); const dec = l.quoteDecimals || 9; const live = PERP.live; const out = { mode, releasedRaw: '0', venueUsd: 0, creditedRaw: '0', shortUsd: 0 };
  const note = (text) => { if (!dry) recordPayout({ kind: 'note', pool: l.pool, symbol: l.symbol, quoteMint: l.quoteMint, quoteTicker: l.quoteTicker, amount: 0, claimed: 0, note: text, at: now }); };
  { const state = readModeState(); const rel = releasePerpLeftovers(dry ? JSON.parse(JSON.stringify(state)) : state, l); if (rel.releasedRaw > 0n) { if (!dry) writeModeState(state); out.releasedRaw = rel.releasedRaw.toString(); const ui = Number(rel.releasedRaw) / 10 ** dec; if (!dry) log(`  🎯 ${l.symbol}: left Conviction, ${ui} ${l.quoteTicker || ''} held for the position goes to the ${l.mode} pot`); note(`Conviction wind-down: ${ui} ${l.quoteTicker || ''} held for the position released to the ${l.mode} module`); } }
  if (dry) { const c = P.coinState(l.pool); return { ...out, dry: true, exposure: P.exposure(c), wouldDo: c ? P.decideUnwind(c, c.lastMark || 0, mode, now).actions.map(a => a.type) : [] }; }
  const swap = deps.swap || swapExactDetailed; const balance = deps.balance || usdcBalance; const platform = live ? (deps.platform || platformKeypair()) : null; const before = live ? await balance(platform) : 0n;
  const r = await P.step(l, 0, { log, unwind: mode, mark }); out.step = r?.error ? { error: r.error } : { actions: (r?.actions || []).map(a => a.type), done: r?.unwound?.done, ...(r?.skipped ? { skipped: r.skipped } : {}), ...(r?.liquidated ? { liquidated: true } : {}) };
  if (r?.harvest) out.harvest = await routePerpHarvest(l, r.harvest, { paper: !live }).catch(e => ({ error: String(e?.message || e) }));
  let usdcRaw = BigInt(readModeState()[l.pool]?.unwindUsdcRaw || '0');
  if (live && r?.unwound && (r.unwound.venueUsd > 0 || r.unwound.localUsd > 0)) { const a = arrivedUsdc(before, await balance(platform), r.unwound.venueUsd); usdcRaw += a.arrived + BigInt(Math.floor((r.unwound.localUsd || 0) * 1e6)); out.venueUsd = Number(a.arrived) / 1e6;
    if (a.short > 0n) { out.shortUsd = Number(a.short) / 1e6; log(`  🎯 ${l.symbol}: venue reported $${(Number(a.claimed) / 1e6).toFixed(2)} withdrawn but only $${out.venueUsd.toFixed(2)} reached the platform wallet. The rest is NOT routed (check the perp wallet)`); note(`Conviction wind-down: $${out.shortUsd.toFixed(2)} withdrawn from the venue has not reached the platform wallet and was not routed`); } }
  if (usdcRaw > 0n) Object.assign(out, await settleUnwindUsdc(l, usdcRaw, platform, { swap, log, note, now, control: String((r?.actions || []).find(a => a.withdrawSig)?.withdrawSig || '') }));
  return out;
}
/** Where a Conviction harvest goes. `split` is USD that verifiably left the venue (perp.mjs harvestRoutable): 50% to holders, 30% buys back and burns the coin,
 *  20% buys and burns $EMBER. Each leg stands alone, so one failed swap cannot sink the other two or make the profit vanish unrecorded.
 *   - a swap that was never SENT (no quote, no route) is owed and retried with the next harvest (`harvestOwed`)
 *   - a swap that WAS sent but could not be confirmed is never retried (it may have landed): it is recorded under `harvestStuck` with its signature
 *   - if the buyback cannot burn after its swap, the pair tokens go to the holders rather than sit in the wallet unbooked
 *  The holders' share joins the coin's holder pot (`<pool>#holders`), which pays on the normal holder rules. */
export async function routeHarvest(l, split, platform, dec, usd, now, deps = {}) {
  const swap = deps.swap || swapExactDetailed; const burnFn = deps.buyAndBurn || buyAndBurn; const boostFn = deps.boostAndBurn || boostAndBurn; const usdc = v => BigInt(Math.floor(Math.max(0, Number(v) || 0) * 1e6)); const sideKey = `${l.pool}#holders`;
  const owed = readModeState()[l.pool]?.harvestOwed || {}; const want = { holders: Number(split.holders || 0) + Number(owed.holders || 0), burn: Number(split.burn || 0) + Number(owed.burn || 0), ember: Number(split.ember || 0) + Number(owed.ember || 0) };
  const out = { holders: 0, burn: 0, ember: 0 }; const retry = {}; const stuck = [];
  const control = String(deps.control || ''); /* a transaction from the same harvest that certainly landed (the venue withdrawal): lets the keeper prove later that a node keeps history */
  const toPair = async (leg, amountUsd) => { try { const r = await swap(USDC_MINT, l.quoteMint, usdc(amountUsd), platform); if (r.out > 0n) return r.out; stuck.push({ at: now, leg, usd: amountUsd, sig: r.sig || '', control, err: 'sent, proceeds not confirmed' }); } catch (e) { if (e?.stage === 'quote') retry[leg] = amountUsd; else stuck.push({ at: now, leg, usd: amountUsd, sig: String(e?.sig || ''), control, err: String(e?.message || e).slice(0, 100) }); } return 0n; };
  const toHolders = q => { const state = readModeState(); const ps = state[sideKey] || { pendingRaw: '0', emptyRounds: 0, lastRunAt: 0, rounds: 0 }; state[sideKey] = { ...ps, pendingRaw: (BigInt(ps.pendingRaw || '0') + q).toString() }; writeModeState(state); };
  if (want.holders > 0) { const q = await toPair('holders', want.holders); if (q > 0n) { toHolders(q); out.holders = Number(q) / 10 ** dec * usd; } }
  if (want.burn > 0) { const q = await toPair('burn', want.burn); if (q > 0n) { try { const st = readModeState(); const ps = st[l.pool] ||= {}; await burnFn(l, q, platform, deps.conn || solanaConnection(), dec, now, ps, makeSave(st, l.pool, ps), 'perp', {}); out.burn = want.burn; } catch (e) { toHolders(q); out.holders += Number(q) / 10 ** dec * usd; stuck.push({ at: now, leg: 'burn', usd: want.burn, sig: '', err: `buyback failed, given to holders instead: ${String(e?.message || e).slice(0, 70)}` }); } } }
  if (want.ember > 0) { try { const st = readModeState(); const ps = st[l.pool] ||= {}; await boostFn({ ...l, quoteMint: USDC_MINT }, usdc(want.ember), platform, deps.conn || solanaConnection(), 6, now, ps, makeSave(st, l.pool, ps), 'perp'); out.ember = want.ember; } catch (e) { stuck.push({ at: now, leg: 'ember', usd: want.ember, sig: '', err: String(e?.message || e).slice(0, 100) }); } }
  { const st = readModeState(); const cur = st[l.pool] ||= {}; const next = { ...cur, harvestStuck: [...(cur.harvestStuck || []), ...stuck].slice(-20) }; if (Object.keys(retry).length) next.harvestOwed = retry; else delete next.harvestOwed; if (!next.harvestStuck.length) delete next.harvestStuck; st[l.pool] = next; writeModeState(st); }
  if (stuck.length || Object.keys(retry).length) recordPayout({ kind: 'note', pool: l.pool, symbol: l.symbol, quoteMint: l.quoteMint, quoteTicker: l.quoteTicker, amount: 0, claimed: 0, note: `Conviction profit: ${Object.entries(retry).map(([k, v]) => `$${Number(v).toFixed(2)} for ${k} waits for the next harvest`).concat(stuck.map(x => `$${Number(x.usd).toFixed(2)} for ${x.leg} needs a look (${x.err})`)).join(' · ')}`, at: now });
  const P = await import('./perp.mjs'); P.recordProfitRouting(l.pool, { holdersUsd: out.holders, burnUsd: out.burn, emberUsd: out.ember }); return { ...out, owed: retry, stuck };
}
/** Per-wallet accrual for holder rounds. A share too small to justify creating the recipient's token account (< $0.75) used to fall back
 *  into the pot for everyone else, so a holder without that token account was skipped forever. Now it accrues to THAT wallet and is
 *  paid - with the account created - the round it crosses the threshold. `owed` is keyed by wallet, raw units of the payout token. */
const mergeOwed = (recipients, owed) => { const seen = new Set(); const out = recipients.map(r => { seen.add(r.owner); const o = BigInt(owed[r.owner] || '0'); return o > 0n ? { ...r, raw: r.raw + o, accrued: o.toString() } : r; }); return out; };
export const _mergeOwed = (r, o) => mergeOwed(r, o); export const _settleOwed = (o, p, c, w, at) => settleOwed(o, p, c, w, at);
const settleOwed = (owed, paid, carried, why = {}, at = Math.floor(Date.now() / 1000)) => { const next = { ...owed }; const nextWhy = { ...(why || {}) }; for (const p of paid) { delete next[p.owner]; delete nextWhy[p.owner]; } for (const c of carried) { next[c.owner] = c.raw.toString(); nextWhy[c.owner] = { reason: String(c.reason || 'unknown').slice(0, 160), at, since: nextWhy[c.owner]?.since || at }; } for (const w of Object.keys(nextWhy)) if (!next[w]) delete nextWhy[w]; const total = Object.values(next).reduce((a, v) => a + BigInt(v), 0n); return { owed: next, owedRaw: total.toString(), owedWallets: Object.keys(next).length, owedWhy: nextWhy }; }; /* ui.122: why each wallet is owed (blacklisted, no-token-account, program-address, send-failed: …) travels with the amount */
/** Coins the platform wallet holds for other reasons (the scheduled burn campaign): a buyback round on these must never
 *  burn more than it bought. Keyed by mint; the value is informational. */
const RESERVED_BASE = { [EMBER_MINT]: 1 };
/** EMBER Booster: swap `pending` (the pair token) into $EMBER through Jupiter - no swap when the pair already is $EMBER - and burn it.
 *  Only the amount this round bought is burned (never the platform wallet's other $EMBER: scheduled burns). If a burn
 *  fails after a successful buy, the bought amount is carried in `unburnedRaw` and burned with the next round. */
async function boostAndBurn(l, pending, platform, conn, dec, now, ps, save, mode) {
  const ember = new PublicKey(EMBER_MINT); const info = await conn.getAccountInfo(ember); const program = info?.owner?.equals(TOKEN_2022_PROGRAM_ID) ? TOKEN_2022_PROGRAM_ID : TOKEN_PROGRAM_ID;
  const ata = getAssociatedTokenAddressSync(ember, platform.publicKey, false, program); const bal = async () => { try { return (await getAccount(conn, ata, 'confirmed', program)).amount; } catch { return 0n; } };
  let bought = 0n, buySig;
  if (l.quoteMint === EMBER_MINT) bought = pending;
  else { const before = await bal(); const e = await prepareEntrySwap({ owner: platform.publicKey.toBase58(), inputMint: l.quoteMint, outputMint: EMBER_MINT, amountIn: pending.toString(), slippageBps: 300 }); if (e.skip) throw new Error('no route to $EMBER'); buySig = await send(VersionedTransaction.deserialize(Buffer.from(e.transaction, 'base64')), [platform]); const after = await bal(); bought = after > before ? after - before : 0n; }
  save({ pendingRaw: '0', lastRunAt: now, unburnedRaw: (BigInt(ps.unburnedRaw || '0') + bought).toString() }); // bought - never spend the same pending twice, even if the burn below fails
  const toBurn = BigInt(ps.unburnedRaw || '0') + bought; let burnSig;
  if (toBurn > 0n) { const have = await bal(); const amt = toBurn > have ? have : toBurn; if (amt > 0n) { const tx = new Transaction().add(createBurnCheckedInstruction(ata, ember, platform.publicKey, amt, 6, [], program)); burnSig = await send(tx, [platform]); } }
  recordPayout({ ...baseLedger(l, mode), kind: 'burn', amount: Number(pending) / 10 ** dec, burned: Number(toBurn) / 1e6, burnMint: EMBER_MINT, burnSymbol: 'EMBER', claimed: 0, signature: burnSig || buySig, buySignature: buySig || '', at: now, note: 'EMBER Booster' });
  save({ pendingRaw: '0', emptyRounds: 0, lastRunAt: now, unburnedRaw: '0', burnedRaw: (BigInt(ps.burnedRaw || '0') + toBurn).toString(), rounds: Number(ps.rounds || 0) + 1 }); return { mode, action: 'boosted', burned: toBurn.toString(), buySig, burnSig };
}

/** Route `amountRaw` (raw quote units, the creator side of a claim) for one pool according to its module. Returns what happened for the ledger. */
/** The save a round uses for its coin's state. Exported so the rule that matters can be tested: every save in a round builds on the ones before it. */
export const makeSave = (state, key, ps, dry = false) => patch => { Object.assign(ps, patch); state[key] = ps; if (!dry) writeModeState(state); };
const slotOfNow = (now, intervalS) => Math.floor(now / intervalS);
/** ui.166: a round interval that is not a positive number (a malformed env value) would make the slot NaN, and NaN never equals the last slot: the round would fire on
 *  every tick. Seen live on Gacha. Fall back to the mode's default (60 minutes) and say so once. */
const badIntervals = new Set();
export function safeIntervalMin(v, mode = '') { const n = Number(v); if (Number.isFinite(n) && n > 0) return n; if (!badIntervals.has(mode)) { badIntervals.add(mode); console.warn(`[modes] ${mode || 'round'} interval is ${String(v)}; using 60 minutes`); } return 60; }
export async function routeShare(l0, amountRaw, { dry = false, onChainCreator = '', stateKey = '', minUsdOverride = 0, ignoreSlot = false } = {}) {
  assertLegacyMoneyPath('legacy creator/module allocation');
  let l = l0;
  const platform = platformKeypair(); const conn = solanaConnection(); const dec = l.quoteDecimals || 9; const usd = await jupiterUsdPrice(l.quoteMint); lastUsd.set(l.pool, usd); const solUsdNow = l.payInQuote === false ? await jupiterUsdPrice(SOL_MINT_ADDRESS).catch(() => 0) : 0;
  if (l.quoteMint === EMBER_MINT && neverSellEmber()) { // $EMBER-paired coin: never convert the pot. Pay in $EMBER; modules that must SPEND $EMBER on another asset pay holders instead.
    l = { ...l, payInQuote: true }; if (l.emberBurn) { if (l.mode !== 'burn' && !FEATURED_MINTS.includes(l.mint)) l = { ...l, mode: 'burn', _emberGuard: `${l.mode}→burn` }; } /* ui.118: launched under the rule: Burn, whatever the record says; the fees buy the coin inside its own pool (the curve, then its DAMM v2 pool) and burn it */
    else if (['burn', 'dip', 'perp', 'deep', 'basket', 'predict'].includes(l.mode) && !FEATURED_MINTS.includes(l.mint) && !(l.mode === 'deep' && deepEmberZap())) l = { ...l, mode: 'holders', holdersBps: 10_000, _emberGuard: `${l.mode}→holders` }; } /* the pairs from before the rule keep what they had: modules that would spend $EMBER on another asset pay holders in $EMBER instead (ui.92, ui.96) */ /* ui.96: with SOLANA_DEEP_EMBER_ZAP the Deep Pool zap buys the coin with $EMBER inside the coin's own pool only (no router), and both sides are locked there */ /* ui.92: Deep Pool and Stock Basket spend the pair token on other assets too (a coin buy, stocks), so on an $EMBER pair they pay holders in $EMBER like burn, dip and Conviction */
  if (isSealedMode(l.mode) && l.quoteMint === EMBER_MINT && neverSellEmber()) l = { ...l, mode: 'holders', holdersBps: 10_000, payInQuote: true, _emberGuard: `${l.mode}→holders` }; /* 🧧🌑 a sealed round is paid in SOL, which on an $EMBER pair would mean selling $EMBER, so such a coin pays its holders in $EMBER instead. New $EMBER pairs are Burn only and a Council cannot vote a coin into a sealed module: this is the backstop for a record edited by hand */
  if (isProMode(l.mode) && l.quoteMint === EMBER_MINT && neverSellEmber()) l = { ...l, mode: 'holders', holdersBps: 10_000, payInQuote: true, _emberGuard: `${l.mode}→holders` }; /* ⛏ a DLMM Pro module turns its pot into SOL too, which on an $EMBER pair would mean selling $EMBER: the same backstop */
  const creatorAnchor = onChainCreator || l.creatorWallet; const cfg = normalizeMode({ mode: l.mode, splits: l.splits, creatorWallet: creatorAnchor, holdersBps: l.holdersBps, payInQuote: l.payInQuote, sisterMint: l.sisterMint, mint: l.mint, vaultCaps: l.vaultCaps?.join(','), vaultDays: l.vaultDays, perpMarket: l.perpMarket, perpSide: l.perpSide, perpLev: l.perpLev, convictionBps: l.convictionBps, reserveAssets: l.reserveAssets /* 🅧 ui.329 */, basketAssets: l.basketAssets, quoteMint: l.quoteMint, fomoHandle: l.fomoHandle, fomoWallet: l.fomoWallet, fomoFlame: l.fomoFlame, predictCategory: l.predictCategory, enforceEmberPair: false }); let { mode } = cfg;
  if (mode === 'sister') { l = { ...l, holdersMint: cfg.sisterMint, holdersBps: 10_000, payInQuote: cfg.payInQuote }; cfg.holdersBps = 10_000; mode = 'holders'; }
  if (mode === 'diamond') { l = { ...l, tenureWeights: true, holdersBps: cfg.holdersBps || 10_000 }; cfg.holdersBps = cfg.holdersBps || 10_000; mode = 'holders'; }
  const bell = mode === 'ipobell' || FL.isFloorMode(mode) || TS.isTesseraMode(mode); /* ui.257: the round's clock is the New York close, not a grid; 🏛 ui.270: the Floor keeps the same bell; 🧩 ui.279: Tessera too */
  if (mode === 'tollgate') mode = 'burn'; else if (mode === 'reflection' || mode === 'ipobell' || mode === 'friends') { l = { ...l, holdersBps: 10_000, payInQuote: true, payMint: null }; cfg.holdersBps = 10_000; cfg.payInQuote = true; mode = 'holders'; } else if (mode === 'turnstile') mode = 'lotto'; /* 👾 ui.314: a Friends coin's pool-fee side is a holder round too */ /* ui.257: the toll family's pool-fee side is its twin; the toll itself is toll.mjs's (keeper lane) */
  if (mode === 'ghost' || mode === 'veil') { cfg.ghost = mode; l = { ...l, holdersBps: 10_000, payInQuote: true, payMint: null }; cfg.holdersBps = 10_000; cfg.payInQuote = true; mode = 'holders'; } /* ui.187 👻🕶️: a Ghost or Veil round IS a holder round paid to one-time addresses (Veil: as queued notes) */
  if (mode === 'fomo' && l.fomoFlame) { l = { ...l, holdersBps: 10_000, payInQuote: true, payMint: null }; cfg.holdersBps = 10_000; cfg.payInQuote = true; mode = 'holders'; } // 🔥 Flame: a fomode Flame round IS a holder round (100% of the module side, in the pair token); the trader is paid in supply at graduation, never in fees // a Diamond round IS a holder round with tenure multipliers // a Sister round IS a holder round, on the other coin's holders
  const key = stateKey || l.pool; const state = readModeState(); const ps = state[key] || { pendingRaw: '0', emptyRounds: 0, lastRunAt: 0, rounds: 0 };
  const now = Math.floor(Date.now() / 1000); const { intervalMin, minUsd: minUsdCfg, maxRecipients } = modeParams(l, mode);
  // STALE POT RULE: on the curve, no trade for STALE_HOURS → the round runs at a $5 floor so holders get what's there; anything still under
  // $5 after that is dust and is booked to the platform treasury instead of hanging forever.
  const stale = !l.dammPool && !l.graduatedAt && (() => { try { const lt = Number(lastTradeAtOf(l.pool) || l.lastTradeAt || l.createdAt || 0); return lt > 0 && now - lt > STALE_HOURS * 3600; } catch { return false; } })(); /* the row's own lastTradeAt is the fallback when the Meteora snapshot has no trade for the pool */
  const minUsd = minUsdOverride > 0 ? (mode === 'basket' ? Math.max(minUsdOverride, minUsdCfg) : minUsdOverride) : stale ? Math.min(minUsdCfg, STALE_FLOOR_USD) : minUsdCfg; const intervalS = ignoreSlot ? 1 : safeIntervalMin(intervalMin, mode) * 60; /* operator kick: lower floor, run now (a basket keeps its per-asset floor: a $0.30 stock buy is pointless) */
  let pending = BigInt(ps.pendingRaw || '0') + BigInt(amountRaw || '0'); const pendingUsd = Number(pending) / 10 ** dec * usd;
  const earmarkUsd = mode === 'basket' ? basketEarmark(l.pool).usd : 0; // stock a boost set aside from the vault for the next round: it runs the round even when the pot alone would not
  /* `ps` must stay CURRENT. It used to be spread as it was when the round STARTED, so a second save in the same round wrote the first one's fields back to their
     old values. Seen live: the Daily Jackpot paid, saved { jackpotRaw: '0', jackpotDay: today, jackpotsPaid + 1 }, and seconds later the SuperLotto draw in the same
     round saved again and restored the full pot, yesterday's day flag and jackpotsPaid 0, so the jackpot paid again on a later round. It also erased Diamond Hands'
     tenure clocks whenever a payout landed in the same tick. No branch writes a counter twice in one round, so keeping ps current cannot double-count. */
  const save = makeSave(state, key, ps, dry);
  { const until = ROUTING_FREEZE_UNTIL(); const exempt = FEATURED_MINTS.includes(l.mint) && mode === 'burn';
    if (until > now && !exempt) { const pend = (BigInt(ps.pendingRaw || '0') + BigInt(amountRaw)).toString(); save({ pendingRaw: pend, lastRunAt: now, frozenUntil: until }); return { mode, action: 'frozen', until, pendingRaw: pend }; } }
  if (l.paused) { const pend = (BigInt(ps.pendingRaw || '0') + BigInt(amountRaw)).toString(); save({ pendingRaw: pend, lastRunAt: Math.floor(Date.now() / 1000), lastError: 'PAUSED: a Council vote (or admin) paused the creator side; the pot keeps accumulating', lastErrorAt: Math.floor(Date.now() / 1000) }); return { mode, action: 'paused', pendingRaw: pend }; } // Council paused this coin: everything parks until a vote resumes it
  // 🛟 custody (ui.104): the creator left. The module side (this pot, and every side pot routed through here) is booked to the platform treasury, exactly the
  // way dust is: the keeper moves it to the treasury pile and the sweep sends it to SOLANA_PLATFORM_RECEIVER. A ledger row per booking; the coin row counts it.
  if (l.custody) { if (pending <= 0n) { if (slotOfNow(now, intervalS) !== Math.floor(Number(ps.lastRunAt || 0) / intervalS)) save({ lastRunAt: now }); return { mode, action: 'custody', amountUsd: 0 }; }
    const v = pendingUsd; if (dry) return { mode, action: 'would-custody', amountUsd: v };
    recordPayout({ ...baseLedger(l, mode), kind: 'treasury', amount: Number(pending) / 10 ** dec, claimed: 0, at: now, note: `custody: the module side ($${v.toFixed(2)}) booked to the Ember treasury; the creator left, held until a CTO${stateKey ? ` · side pot ${stateKey.split('#')[1] || ''}` : ''}` });
    bookDustToTreasury(l, pending, dec); save({ pendingRaw: '0', lastRunAt: now, emptyRounds: 0, custodyRaw: (BigInt(ps.custodyRaw || '0') + pending).toString(), custodyUsd: Number(ps.custodyUsd || 0) + v, custodyRounds: Number(ps.custodyRounds || 0) + 1, custodyLastAt: now });
    emit({ kind: 'custody', pool: l.pool, mint: l.mint, symbol: l.symbol, usd: v, extra: { total: Number(ps.custodyUsd || 0) + v } }); return { mode, action: 'custody', amountUsd: v }; }
  const slot = bell ? NY.lastClose(now) : Math.floor(now / intervalS), lastSlot = bell ? NY.lastClose(Number(ps.lastRunAt || 0)) : Math.floor(Number(ps.lastRunAt || 0) / intervalS); /* ui.257 IPO Bell: one slot per New York close */
  if (mode === 'dip') { const px = marketSnapshot(l.pool)?.priceUsd || 0; if (px > 0) { const log = (ps.priceLog || []).filter(p => p.t >= now - 86400); if (!log.length || now - log[log.length - 1].t >= 240) log.push({ t: now, p: px }); ps.priceLog = log.slice(-400); state[l.pool] = { ...ps, pendingRaw: pending.toString() }; if (!dry) writeModeState(state); } }
  /* ⛏ DLMM Pro: every visit writes the coin's price down for the guard (a round acts on the lowest price of the last 45 minutes, never on the price of the
     moment), and a book that has a wall, a pool or a transaction in flight is looked after every slot, pot or no pot. */
  let proDue = false; if (isProMode(mode) && !dry && PRO.enabled) { try { const PR = await import('./pro-route.mjs'); if (await PR.noteMarket(l, ps, { now })) { state[key] = ps; writeModeState(state); } } catch {} proDue = proHasWork(ps.pro); }
  let jackpot = null; if (mode === 'lotto' && !dry) { try { jackpot = await maybeDrawJackpot(l, ps, { now, dec, usd, platform, conn, creatorAnchor, cfg, save }); } catch (e) { jackpot = { action: 'jackpot-failed', error: String(e?.message || e).slice(0, 100) }; try { save({ jackpotTry: { at: now, day: jackpotDayFor(l, now), action: 'jackpot-failed', reason: jackpot.error } }); } catch {} } }
  /* ui.204, seen live (PACKZ): a Gacha coin whose pot had already been swapped to USDC (gacha.usdcRaw full, pendingRaw 0) returned 'nothing' here every
     slot and NEVER ran its round, so $100 of packs sat unbought for hours until an operator kicked it. Money a module holds beyond the pot counts as due. */
  const heldRaw = mode === 'gacha' ? moduleHeldRaw(ps) : 0n;
  /* ui.234, seen live on every Gacha coin: after a round (and a Common sold back) the pot sits almost entirely in gacha.usdcRaw with only
     a trickle of fresh fees, so the below-minimum gate ($3 of pending against a $50 pack) refused EVERY slot and the round only ever ran
     when an operator kicked it (the kick passes minUsdOverride + ignoreSlot past this gate). The USDC the module already holds counts
     toward one pack here exactly as the card above the draw counts it. usdcRaw is USDC, 6 decimals, $1. */
  const heldUsd = Number(heldRaw) / 1e6;
  if (pending <= 0n && !(earmarkUsd > 0) && heldRaw <= 0n) { if (!proDue) { if (slot !== lastSlot) save({ lastRunAt: now }); return { mode, action: 'nothing', nextRunAt: bell ? NY.nextClose(now) : (slot + 1) * intervalS, jackpot }; } } // mark the slot visited so the countdown restarts · ⛏ a DLMM Pro book with work is looked after with an empty pot too
  // Rounds fire on a wall-clock grid (every 15 min: :00 :15 :30 :45 - lotto :00 :30), at most once per slot. The keeper ticks
  // right after each boundary, so the UI countdown (modeStats.nextRunAt) and the actual payout line up.
  if (slot === lastSlot) { save({ pendingRaw: pending.toString() }); return { mode, action: 'waiting-interval', pendingUsd, nextRunAt: bell ? NY.nextClose(now) : (slot + 1) * intervalS }; }
  // Holder rounds pay up to 300 wallets, so they wait for $10; the creator's own share (holders mode < 100%) is paid from $1.
  const creatorShareUsd = mode === 'holders' ? pendingUsd * (10_000 - cfg.holdersBps) / 10_000 : 0; const holdersShareUsd = mode === 'holders' ? pendingUsd - creatorShareUsd : mode === 'basket' ? pendingUsd + earmarkUsd : mode === 'gacha' ? pendingUsd + heldUsd : pendingUsd;
  if (holdersShareUsd < minUsd && !(mode === 'holders' && creatorShareUsd >= 1) && !proDue) { /* ⛏ a Pro book with work runs its round below with the pot left waiting */
    const emptyRounds = Number(ps.emptyRounds || 0) + 1;
    if (!isFeaturedBurn(l, mode) && mode !== 'gacha' && ((emptyRounds >= MAX_EMPTY_ROUNDS && pendingUsd < SWEEP_DUST_USD) || (stale && pendingUsd < STALE_FLOOR_USD && pending > 0n))) { /* ui.234: a Gacha pot is a slow accumulator toward one pack by design; its trickle is never swept as dust */ /* ui.124: the platform coin's burn pot is never swept, it burns when it reaches $1 */ recordPayout({ ...baseLedger(l, mode), kind: 'sweep', amount: Number(pending) / 10 ** dec, claimed: 0, at: now, note: stale ? `no trade for ${STALE_HOURS}h and under $${STALE_FLOOR_USD}, dust booked to the platform treasury` : `${MAX_EMPTY_ROUNDS} rounds under $${SWEEP_DUST_USD}, dust booked to the platform treasury` }); bookDustToTreasury(l, pending, dec); save({ pendingRaw: '0', emptyRounds: 0, lastRunAt: now }); return { mode, action: 'swept-to-platform', amountUsd: pendingUsd }; }
    save({ pendingRaw: pending.toString(), emptyRounds, lastRunAt: now }); return { mode, action: 'below-minimum', pendingUsd, emptyRounds };
  }
  if (dry) { if (mode === 'basket') { try { const B = await import('./basket.mjs'); const r = await B.runBasketRound(l, pending, { dry: true }); return { mode, ...r, action: r.action === 'dry' ? 'would-basket' : r.action, pendingUsd, recipients: r.eligible }; } catch (e) { return { mode, action: 'would-basket', pendingUsd, error: String(e?.message || e) }; } } return { mode, action: `would-${mode}`, pendingUsd }; }
  save({ pendingRaw: pending.toString() }); // parked first: if anything below throws, the round is retried next tick with nothing lost

  if (mode === 'keep' || mode === 'split' || mode === 'fomo') {
    // The policy anchors recipients to the on-chain creator (fomode: to the FOMO wallet pinned at launch); invariants throw before any transfer.
    const plan = computeDistribution({ claimedRaw: pending, creatorRaw: pending, mode, splits: l.splits, onChainCreator: creatorAnchor, fomoWallet: cfg.fomoWallet });
    const self = platform.publicKey.toBase58();
    if (plan.recipients.every(r => r.wallet === self)) {
      // The creator IS the platform wallet: nothing moves. Book-keep idempotently from the ledger (claimed × 80% − already booked)
      // so re-runs, reconcile top-ups or parked amounts can never overstate what the creator side received (claimed × the module's share, 40% for Keep it / Split).
      const rows = payoutsFor(l.pool, 5000); const claimedUi = rows.filter(r => r.kind === 'claim').reduce((a, r) => a + Number(r.claimed || 0), 0); const bookedUi = rows.filter(r => r.kind === 'payout' && r.creator === self).reduce((a, r) => a + Number(r.amount || 0), 0);
      const owedUi = Math.max(0, claimedUi * shareBpsFor(l) / 10_000 - bookedUi); const amountUi = Math.min(Number(pending) / 10 ** dec, owedUi);
      if (amountUi > 0) { recordPayout({ ...baseLedger(l, mode), kind: 'payout', creator: self, amount: amountUi, claimed: 0, signature: '', at: now, note: 'creator is the platform wallet, kept in place' }); recordWalletPayouts([{ wallet: self, amount: amountUi, usd: amountUi * usd, unit: 'quote', kind: 'payout', pool: l.pool, symbol: l.symbol, quoteTicker: l.quoteTicker, signature: '', at: now, note: 'kept in place' }]); }
      save({ pendingRaw: '0', emptyRounds: 0, lastRunAt: now, rounds: Number(ps.rounds || 0) + 1, lastRecipients: 1, paidRaw: (BigInt(ps.paidRaw || '0') + BigInt(Math.round(amountUi * 10 ** dec))).toString() });
      return { mode, action: 'kept-in-place', results: [{ wallet: self, amountRaw: String(Math.round(amountUi * 10 ** dec)), signature: '' }] };
    }
    // @handle and provider:username recipients (ui.140): paid to the linked wallet when the person has signed in with that account (or any account of theirs
    // Ember knows), otherwise escrowed for them (per key, in the pair token) until they do
    const X = await import('./xid.mjs'); const direct = [], escrowed = [];
    for (const r of plan.recipients) { if (!X.isSocialRecipient(r.wallet)) { direct.push({ owner: r.wallet, raw: BigInt(r.raw), ...(mode === 'fomo' && l.fomoHandle ? { handle: `@${l.fomoHandle}` } : {}) }); continue; } /* a fomode payout carries the handle so the ledger reads "→ @unipcs" */ const id = X.byHandle(r.wallet); if (id?.wallet) direct.push({ owner: id.wallet, raw: BigInt(r.raw), handle: r.wallet }); else escrowed.push({ handle: r.wallet, raw: BigInt(r.raw) }); }
    for (const e of escrowed) { if (dry) continue; X.escrowAdd(e.handle, l.quoteMint, l.quoteTicker, dec, e.raw.toString(), { symbol: l.symbol }); recordPayout({ ...baseLedger(l, mode), kind: 'xescrow', creator: e.handle, amount: Number(e.raw) / 10 ** dec, claimed: 0, signature: '', at: now, note: `waiting for ${e.handle} to sign in` }); emit({ kind: 'xescrow', pool: l.pool, mint: l.mint, symbol: l.symbol, usd: Number(e.raw) / 10 ** dec * usd, extra: { handle: e.handle } }); }
    const { paid, carried } = await payQuote(l, direct, platform, { forceAta: true });
    if (paid.length) emit({ kind: 'payout', pool: l.pool, mint: l.mint, symbol: l.symbol, usd: Number(paid.reduce((a, r) => a + r.raw, 0n)) / 10 ** dec * usd });
    for (const p of paid) recordPayout({ ...baseLedger(l, mode), kind: 'payout', creator: p.owner, ...(p.handle ? { xHandle: p.handle } : {}), amount: Number(p.raw) / 10 ** dec, claimed: 0, signature: p.signature, at: now, ...(p.self ? { note: 'creator is the platform wallet, kept in place' } : {}) });
    recordWalletPayouts(paid.map(p => ({ wallet: p.owner, amount: Number(p.raw) / 10 ** dec, usd: Number(p.raw) / 10 ** dec * usd, unit: 'quote', kind: 'payout', pool: l.pool, symbol: l.symbol, quoteTicker: l.quoteTicker, signature: p.signature, at: now, ...(p.self ? { note: 'kept in place' } : {}) })));
    const carryRaw = carried.reduce((a, r) => a + r.raw, 0n);
    save({ pendingRaw: carryRaw.toString(), emptyRounds: 0, lastRunAt: now, rounds: Number(ps.rounds || 0) + 1, lastRecipients: paid.length, paidRaw: (BigInt(ps.paidRaw || '0') + paid.reduce((a, r) => a + r.raw, 0n)).toString() });
    return { mode, action: 'paid', results: [...paid.map(p => ({ wallet: p.owner, amountRaw: p.raw.toString(), signature: p.signature })), ...carried.map(c => ({ wallet: c.owner, amountRaw: c.raw.toString(), failed: c.reason }))] };
  }
  if (mode === 'dip') {
    const log = ps.priceLog || []; const px = marketSnapshot(l.pool)?.priceUsd || log[log.length - 1]?.p || 0; if (!ps.firstPendingAt) { ps.firstPendingAt = now; save({ firstPendingAt: now, pendingRaw: pending.toString() }); }
    const d = dipDecision({ priceLog: log, price: px, dipPct: cfg.dipPct, now, lastBuyAt: Number(ps.lastBuyAt || 0), firstPendingAt: Number(ps.firstPendingAt || 0) }); const { drawdown, high } = d;
    if (!d.fire) { save({ pendingRaw: pending.toString(), lastRunAt: now, emptyRounds: 0 }); return { mode, action: 'guarding', pendingUsd, drawdown, triggerPct: cfg.dipPct, high }; }
    const r = await buyAndBurn(l, pending, platform, conn, dec, now, ps, save, mode, { note: d.reason === 'idle' ? `no ${cfg.dipPct}% dip in ${DIP_IDLE_HOURS}h, scheduled release` : `bought the dip · ${(drawdown * 100).toFixed(1)}% below 24h high` });
    save({ lastBuyAt: now, firstPendingAt: 0, buys: Number(ps.buys || 0) + 1 }); emit({ kind: 'dip', pool: l.pool, mint: l.mint, symbol: l.symbol, usd: pendingUsd });
    return { ...r, drawdown, triggerPct: cfg.dipPct };
  }
  if (mode === 'burn') { const r = await buyAndBurn(l, pending, platform, conn, dec, now, ps, save, mode, {}); emit({ kind: 'burn', pool: l.pool, mint: l.mint, symbol: l.symbol, usd: pendingUsd }); return r; }
  if (mode === 'dividend') { /* 🅧 ui.329 Dividend: of the module side (67% of the claim) the deployer's part (17/67) goes to the creator wallet in the pair token, the rest (50/67) buys the coin back and burns it through burn's own path */
    const sp = dividendSplit(); const { deployerRaw, burnRaw } = dividendSides(pending, sp); let creatorSig = '', carriedRaw = 0n;
    if (deployerRaw > 0n) { const { paid, carried } = await payQuote(l, [{ owner: creatorAnchor, raw: deployerRaw }], platform, { forceAta: true }); carriedRaw = carried.reduce((a, r) => a + r.raw, 0n);
      if (paid[0]) { creatorSig = paid[0].signature || ''; recordPayout({ ...baseLedger(l, mode), kind: 'payout', creator: creatorAnchor, amount: Number(paid[0].raw) / 10 ** dec, claimed: 0, signature: creatorSig, at: now, note: `dividend: the deployer's ${sp.deployerBps / 100}% of the claim${paid[0].self ? ' (creator is the platform wallet, kept in place)' : ''}` }); recordWalletPayouts([{ wallet: creatorAnchor, amount: Number(paid[0].raw) / 10 ** dec, usd: Number(paid[0].raw) / 10 ** dec * usd, unit: 'quote', kind: 'payout', pool: l.pool, symbol: l.symbol, quoteTicker: l.quoteTicker, signature: creatorSig, at: now }]); save({ paidRaw: (BigInt(ps.paidRaw || '0') + paid[0].raw).toString(), lastRecipients: 1 }); } }
    save({ pendingRaw: (burnRaw + carriedRaw).toString() }); /* the deployer is paid: only the buyback side (and a share that could not be delivered) is still pending if the buy below throws */
    const r = await buyAndBurn(l, burnRaw, platform, conn, dec, now, ps, save, mode, { note: `dividend: ${sp.burnBps / 100}% of the claim bought back and burned` });
    if (carriedRaw > 0n) save({ pendingRaw: (BigInt(ps.pendingRaw || '0') + carriedRaw).toString() });
    emit({ kind: 'burn', pool: l.pool, mint: l.mint, symbol: l.symbol, usd: Number(burnRaw) / 10 ** dec * usd }); return { ...r, action: 'dividend', deployerRaw: deployerRaw.toString(), burnRaw: burnRaw.toString(), creatorSig, ...(carriedRaw > 0n ? { carriedRaw: carriedRaw.toString() } : {}) };
  }
  if (mode === 'reserve') { /* 🅧 ui.329 Reserve: holdersBps of the module side buys equal slices of the reserve assets (solana/reserve.mjs), the rest goes to the creator wallet in the pair token */
    const toReserve = pending * BigInt(cfg.holdersBps || 10_000) / 10_000n; const creatorRaw = pending - toReserve; let creatorSig = '', carriedCreator = 0n;
    if (creatorRaw > 0n) { const { paid } = await payQuote(l, [{ owner: creatorAnchor, raw: creatorRaw }], platform, { forceAta: true }); if (!paid[0]) carriedCreator = creatorRaw; if (paid[0]) { creatorSig = paid[0].signature || ''; recordPayout({ ...baseLedger(l, mode), kind: 'payout', creator: creatorAnchor, amount: Number(creatorRaw) / 10 ** dec, claimed: 0, signature: creatorSig, at: now, ...(paid[0].self ? { note: 'creator is the platform wallet, kept in place' } : {}) }); recordWalletPayouts([{ wallet: creatorAnchor, amount: Number(creatorRaw) / 10 ** dec, usd: Number(creatorRaw) / 10 ** dec * usd, unit: 'quote', kind: 'payout', pool: l.pool, symbol: l.symbol, quoteTicker: l.quoteTicker, signature: creatorSig, at: now }]); save({ paidRaw: (BigInt(ps.paidRaw || '0') + creatorRaw).toString(), pendingRaw: toReserve.toString() }); } }
    const R = await import('./reserve.mjs'); let r; try { r = await R.runReserveRound(l, toReserve, { dry, log: s => console.log(s) }); } catch (e) { save({ lastError: String(e?.message || e).slice(0, 160), lastErrorAt: now, pendingRaw: toReserve.toString(), lastRunAt: now }); return { mode, action: 'error', error: String(e?.message || e), creatorSig }; }
    const spent = BigInt(r.spentRaw || 0n); const left = toReserve - spent; const did = spent > 0n;
    save({ pendingRaw: (left + carriedCreator).toString(), lastRunAt: now, rounds: Number(ps.rounds || 0) + (did ? 1 : 0), emptyRounds: did ? 0 : Number(ps.emptyRounds || 0) + 1, lastError: did ? '' : String(r.reason || '').slice(0, 160), lastErrorAt: did ? 0 : now, lastUsd: usd, reserveSpentRaw: (BigInt(ps.reserveSpentRaw || '0') + spent).toString() }); /* a creator share that could not be delivered stays in the pot */
    return { mode, action: r.action, pendingUsd: Number(left) / 10 ** dec * usd, assets: r.assets || 0, reason: r.reason, creatorSig, bought: r.bought || {} };
  }
  if (mode === 'perp') {
    // Conviction share → the position; the rest → a normal holder round with its own pot (state key `<pool>#holders`).
    const P = await import('./perp.mjs'); const conv = pending * BigInt(cfg.perp.convictionBps) / 10_000n; const rest = pending - conv; let holdersRes = null;
    const sidePot = BigInt(readModeState()[`${l.pool}#holders`]?.pendingRaw || '0'); /* harvested profit waits here too */
    if ((rest > 0n || sidePot > 0n) && !dry) { try { holdersRes = await routeShare({ ...l, mode: 'holders', holdersBps: 10_000, perpMarket: undefined }, rest.toString(), { dry, onChainCreator, stateKey: `${l.pool}#holders` }); } catch (e) { holdersRes = { error: String(e?.message || e) }; } }
    const convUsd = Number(conv) / 10 ** dec * usd; let addUsd = 0, parked = BigInt(ps.parkedRaw || '0');
    if (conv > 0n) { if (PERP.live && !dry) { const deploy = conv + parked; try { const got = await swapExact(l.quoteMint, USDC_MINT, deploy, platform); addUsd = Number(got) / 1e6; parked = 0n; } catch (e) { parked = deploy; console.log(`  🎯 ${l.symbol}: USDC swap failed · ${String(e?.message || e).slice(0, 80)}`); } } else { parked += conv; addUsd = convUsd; } } // paper: real quote stays parked in the wallet, the position is simulated at live marks
    const r = dry ? { dry: true } : await P.step(l, addUsd); const harvestOut = dry ? null : await settlePerpHarvest(l, r, { log: console.log }); /* a harvest can fire during a fee round too */
    let routed = null; if (r?.harvest) routed = await routePerpHarvest(l, r.harvest, { paper: !PERP.live || dry }).catch(e => ({ error: String(e?.message || e) }));
    const action = r?.liquidated ? 'liquidated' : r?.fallback ? 'fallback' : r?.error ? 'error' : r?.actions?.map(a => a.type).join('+') || 'idle';
    if (!dry) { recordPayout({ ...baseLedger(l, mode), kind: 'perp', amount: Number(conv) / 10 ** dec, claimed: 0, at: now, note: `${action}${r?.mark ? ` @ ${r.mark}` : ''}${PERP.live ? '' : ' · paper'}`, harvest: routed || undefined, error: r?.error || undefined }); emit({ kind: 'perp', pool: l.pool, mint: l.mint, symbol: l.symbol, usd: convUsd, extra: { action, market: l.perpMarket, side: l.perpSide, lev: l.perpLev, harvest: routed?.holders || 0 } }); }
    save({ pendingRaw: '0', parkedRaw: parked.toString(), emptyRounds: 0, lastRunAt: now, rounds: Number(ps.rounds || 0) + 1 });
    if (r?.fallback && !dry) { try { const all = listLaunchesAll(); const row = all.find(x => x.pool === l.pool); if (row) { row.mode = 'holders'; row.holdersBps = 10_000; saveLaunches(all); } } catch {} }
    return { mode, action, addUsd, mark: r?.mark, harvest: routed, holders: holdersRes };
  }
  if (mode === 'xmoney') {
    // 💵 X Money (ui.119, live rail ui.205): the module side becomes USDC in the platform wallet and is BOOKED to the coin's X handle, net of the
    // platform's cut; at the handle's next milestone the keeper pays the balance ON-CHAIN to the wallet PayBox resolves for the handle
    // (solana/xmoney-pay.mjs, run from the keeper tail). An opted-out handle sends its coins' fees to the Ember treasury instead.
    if (pending <= 0n) { if (slotOfNow(now, intervalS) !== Math.floor(Number(ps.lastRunAt || 0) / intervalS)) save({ lastRunAt: now }); return { mode, action: 'xmoney', amountUsd: 0 }; }
    if (dry) return { mode, action: 'would-xmoney', amountUsd: pendingUsd, handle: l.xHandle };
    const XM = await import('./xmoney.mjs'); const handle = XM.normHandle(l.xHandle);
    if (XM.isOptedOut(handle)) { recordPayout({ ...baseLedger(l, mode), kind: 'treasury', amount: Number(pending) / 10 ** dec, claimed: 0, at: now, note: `X Money: @${handle} opted out; the module side ($${pendingUsd.toFixed(2)}) booked to the Ember treasury` }); bookDustToTreasury(l, pending, dec); save({ pendingRaw: '0', lastRunAt: now, emptyRounds: 0, rounds: Number(ps.rounds || 0) + 1 }); return { mode, action: 'xmoney-optout', amountUsd: pendingUsd, handle }; }
    let usdcRaw = pending, sig = ''; if (l.quoteMint !== USDC_MINT) { const q = await swapExactDetailed(l.quoteMint, USDC_MINT, pending, platform); usdcRaw = BigInt(q.out || 0n); sig = q.sig || ''; if (usdcRaw <= 0n) throw new Error('X Money: the swap to USDC returned nothing (pot kept, retried next round)'); }
    /* 💵 ui.236: up to three handles share the booking by their bps; a single-handle coin books exactly as before */
    const shares = Array.isArray(l.xHandles) && l.xHandles.length ? l.xHandles : [{ handle: l.xHandle, bps: 10_000 }];
    let bookedRaw = 0n; const books = [];
    for (let i = 0; i < shares.length; i++) { const r = shares[i]; const part = i === shares.length - 1 ? usdcRaw - bookedRaw : usdcRaw * BigInt(Math.round(Number(r.bps || 0))) / 10_000n; bookedRaw += part; if (part <= 0n) continue;
      books.push(XM.book({ ...l, xHandle: r.handle }, { usdcRaw: part, at: now, sig })); }
    const b = books[0] || { grossUsd: 0, cutUsd: 0, netUsd: 0, unpaidUsd: 0, next: 0 }; const due = XM.enqueueDue({ t: now });
    const label = books.map(x => `@${x.handle} $${x.netUsd.toFixed(2)}`).join(' + ');
    recordPayout({ ...baseLedger(l, mode), kind: 'xmoney', amount: books.reduce((a2, x) => a2 + x.grossUsd, 0), claimed: 0, at: now, signature: sig, handle, note: `X Money: ${label} booked (cut $${books.reduce((a2, x) => a2 + x.cutUsd, 0).toFixed(2)})${books.length === 1 ? ` · @${handle} now $${b.unpaidUsd.toFixed(2)} unpaid, next payout at $${b.next}` : ''}` });
    emit({ kind: 'xmoney', pool: l.pool, mint: l.mint, symbol: l.symbol, usd: books.reduce((a2, x) => a2 + x.netUsd, 0), extra: { action: 'booked', handle, handles: books.length, unpaidUsd: b.unpaidUsd, next: b.next, due: due.length > 0 } });
    save({ pendingRaw: '0', lastRunAt: now, emptyRounds: 0, rounds: Number(ps.rounds || 0) + 1, xmoneyUsd: Number(ps.xmoneyUsd || 0) + b.grossUsd, xmoneyNetUsd: Number(ps.xmoneyNetUsd || 0) + b.netUsd, xmoneyLastAt: now });
    return { mode, action: 'xmoney', amountUsd: b.grossUsd, handle, netUsd: b.netUsd, cutUsd: b.cutUsd, unpaidUsd: b.unpaidUsd, next: b.next, due: due.length, sig };
  }
  if (mode === 'predict') {
    // 🔮 Predict (ui.103): half the pot pays the holders now (a holder round on the side pot `<pool>#holders`, where every prize lands too); half is parked as
    // this hour's stake (`parkedRaw`, pair token, in the platform wallet). The keeper's upkeep pass (predictUpkeep) places it once the holders' vote closes.
    const { stakeBpsFor } = await import('./predict.mjs'); const stake = pending * BigInt(stakeBpsFor(l)) / 10_000n; const rest = pending - stake; let holdersRes = null; /* ui.236: timid / standard / degen */
    const sidePot = BigInt(readModeState()[`${l.pool}#holders`]?.pendingRaw || '0');
    if ((rest > 0n || sidePot > 0n) && !dry) { try { holdersRes = await routeShare({ ...l, mode: 'holders', holdersBps: 10_000 }, rest.toString(), { dry, onChainCreator, stateKey: `${l.pool}#holders` }); } catch (e) { holdersRes = { error: String(e?.message || e) }; } }
    const parked = BigInt(ps.parkedRaw || '0') + stake; const stakeUsd = Number(stake) / 10 ** dec * usd; const parkedUsd = Number(parked) / 10 ** dec * usd;
    if (!dry && stake > 0n) { recordPayout({ ...baseLedger(l, mode), kind: 'note', amount: 0, claimed: 0, at: now, note: `Predict: $${stakeUsd.toFixed(2)} set aside as the stake (now $${parkedUsd.toFixed(2)} waiting for the vote) · $${(Number(rest) / 10 ** dec * usd).toFixed(2)} to the holder pot` }); emit({ kind: 'predict', pool: l.pool, mint: l.mint, symbol: l.symbol, usd: stakeUsd, extra: { action: 'stake', stakeUsd: parkedUsd, holdersUsd: Number(rest) / 10 ** dec * usd } }); }
    save({ pendingRaw: '0', parkedRaw: parked.toString(), lastUsd: usd, emptyRounds: 0, lastRunAt: now, rounds: Number(ps.rounds || 0) + 1 });
    return { mode, action: 'staked', stakeUsd, parkedUsd, holders: holdersRes };
  }
  if (mode === 'vault') {
    const caps = cfg.vaultCaps || [2, 5, 10]; const snap = marketSnapshot(l.pool); const mcap = snap?.marketCapUsd || 0; const grad = Number(l.graduateUsd || 35_000);
    const hit = Number(ps.vaultHit || 0); const deadline = Number(ps.vaultDeadline || 0) || (Number(l.createdAt || now) + (cfg.vaultDays || 30) * 86400);
    const nextIdx = hit; const nextCap = caps[nextIdx] ? caps[nextIdx] * grad : 0;
    // release: at each milestone pay (1 / remaining milestones) of the vault to holders; the last milestone pays it all
    if (nextCap && mcap >= nextCap && pending > 0n) {
      const share = pending / BigInt(caps.length - nextIdx); const holdersRes = await routeShare({ ...l, mode: 'holders', holdersBps: 10_000 }, share.toString(), { dry, onChainCreator, stateKey: `${l.pool}#holders` }).catch(e => ({ error: String(e?.message || e) }));
      if (!dry) { recordPayout({ ...baseLedger(l, mode), kind: 'vault', amount: Number(share) / 10 ** dec, claimed: 0, at: now, note: `milestone ${caps[nextIdx]}× ($${Math.round(nextCap).toLocaleString()}) hit at mcap $${Math.round(mcap).toLocaleString()}, released to holders`, milestone: caps[nextIdx] }); emit({ kind: 'vault', pool: l.pool, mint: l.mint, symbol: l.symbol, usd: Number(share) / 10 ** dec * usd, extra: { milestone: caps[nextIdx] } }); }
      save({ pendingRaw: (pending - share).toString(), vaultHit: hit + 1, vaultDeadline: deadline, lastRunAt: now, rounds: Number(ps.rounds || 0) + 1, vaultReleasedRaw: (BigInt(ps.vaultReleasedRaw || '0') + share).toString() }); return { mode, action: 'released', milestone: caps[nextIdx], holders: holdersRes };
    }
    if (now >= deadline && pending > 0n && !ps.vaultExpiredAt) { save({ pendingRaw: pending.toString(), vaultDeadline: deadline, vaultExpiredAt: now, lastRunAt: now }); if (!dry) recordPayout({ ...baseLedger(l, mode), kind: 'note', amount: 0, claimed: 0, at: now, note: 'vault deadline reached, the Council decides: pay out, burn, or extend' }); return { mode, action: 'expired' }; }
    save({ pendingRaw: pending.toString(), vaultDeadline: deadline, lastRunAt: now }); return { mode, action: 'escrowed', pendingRaw: pending.toString(), nextCap };
  }
  if (mode === 'booster') { const r = await boostAndBurn(l, pending, platform, conn, dec, now, ps, save, mode); emit({ kind: 'booster', pool: l.pool, mint: l.mint, symbol: l.symbol, usd: pendingUsd, extra: { burned: Number(r.burned) / 1e6 } }); return r; }
  if (mode === 'bounty') {
    // net buyers since the previous round (quote units), excluding the creator/platform; top 3 split 50/30/20 of the bounty share
    const from = Number(ps.lastRunAt || 0) || now - intervalS; const top = rankNetBuyers(tradesBetween(l.pool, from, now), excludedFor(l, platform)).map(r => [r.wallet, r.net]);
    const bountyRaw = pending * BigInt(cfg.holdersBps) / 10_000n; const creatorRaw = pending - bountyRaw; let creatorSig;
    if (creatorRaw > 0n) { const { paid } = await payQuote(l, [{ owner: creatorAnchor, raw: creatorRaw }], platform, { forceAta: true }); creatorSig = paid[0]?.signature; if (paid[0]) { recordPayout({ ...baseLedger(l, mode), kind: 'payout', creator: creatorAnchor, amount: Number(creatorRaw) / 10 ** dec, claimed: 0, signature: creatorSig, at: now }); recordWalletPayouts([{ wallet: creatorAnchor, amount: Number(creatorRaw) / 10 ** dec, usd: Number(creatorRaw) / 10 ** dec * usd, unit: 'quote', kind: 'payout', pool: l.pool, symbol: l.symbol, quoteTicker: l.quoteTicker, signature: creatorSig, at: now }]); } }
    if (!top.length) { save({ pendingRaw: bountyRaw.toString(), lastRunAt: now, emptyRounds: Number(ps.emptyRounds || 0) + 1 }); return { mode, action: 'no-buyers-carried', pendingUsd: Number(bountyRaw) / 10 ** dec * usd, creatorSig }; }
    const totalBps = BOUNTY_SPLIT.slice(0, top.length).reduce((a, b) => a + b, 0); let left = bountyRaw;
    const recipients = top.map(([wallet, netQ], i) => { const raw = i === top.length - 1 ? left : bountyRaw * BigInt(BOUNTY_SPLIT[i]) / BigInt(totalBps); left -= raw; return { owner: wallet, raw, net: netQ, rank: i + 1 }; });
    const { paid, carried } = await payQuote(l, recipients, platform, { forceAta: true }); const paidRaw = paid.reduce((a, r) => a + r.raw, 0n); const carryRaw = carried.reduce((a, r) => a + r.raw, 0n);
    recordPayout({ ...baseLedger(l, mode), kind: 'bounty', amount: Number(bountyRaw) / 10 ** dec, paidQuote: Number(paidRaw) / 10 ** dec, round: Number(ps.rounds || 0) + 1, windowFrom: from, winners: paid.map(p => ({ wallet: p.owner, amount: Number(p.raw) / 10 ** dec, net: Number(p.net), rank: p.rank, signature: p.signature })), claimed: 0, signature: paid[0]?.signature, at: now });
    recordWalletPayouts(paid.map(p => ({ wallet: p.owner, amount: Number(p.raw) / 10 ** dec, usd: Number(p.raw) / 10 ** dec * usd, unit: 'quote', kind: 'bounty', round: Number(ps.rounds || 0) + 1, pool: l.pool, symbol: l.symbol, quoteTicker: l.quoteTicker, signature: p.signature, at: now })));
    save({ pendingRaw: carryRaw.toString(), emptyRounds: 0, lastRunAt: now, rounds: Number(ps.rounds || 0) + 1, lastWinners: paid.map(p => p.owner), lastRecipients: paid.length, paidBountyRaw: (BigInt(ps.paidBountyRaw || '0') + paidRaw).toString() });
    emit({ kind: 'bounty', pool: l.pool, mint: l.mint, symbol: l.symbol, usd: Number(paidRaw) / 10 ** dec * usd, extra: { winners: paid.length } });
    return { mode, action: 'bounty-paid', winners: paid.map(p => p.owner), quote: Number(paidRaw) / 10 ** dec, creatorSig };
  }
  if (mode === 'yolo') { /* ui.271: the pot becomes JupUSD in the platform wallet and the lane (keeper) moves it to the coin's wallet and trades it */
    if (!YOLOMOD) return { mode, action: 'yolo-loading' };
    if (dry) return { mode, action: 'would-yolo', pendingUsd };
    try { const raw = await toToken(l, pending, JUPUSD_MINT_ADDR, platform); YOLOMOD.creditPot(l.pool, raw); save({ pendingRaw: '0', emptyRounds: 0, lastRunAt: now, rounds: Number(ps.rounds || 0) + 1 });
      recordPayout({ ...baseLedger(l, mode), kind: 'note', amount: Number(pending) / 10 ** dec, claimed: 0, at: now, note: `YOLO: $${pendingUsd.toFixed(2)} became ${(Number(raw) / 1e6).toFixed(2)} JupUSD for the coin's wallet` }); emit({ kind: 'yolo', pool: l.pool, mint: l.mint, symbol: l.symbol, usd: pendingUsd, extra: { action: 'pot', usd: Number(raw) / 1e6 } });
      return { mode, action: 'yolo-pot', pendingUsd, jupUsd: Number(raw) / 1e6 }; }
    catch (e) { save({ pendingRaw: pending.toString(), lastRunAt: now, lastError: `YOLO: ${String(e?.message || e).slice(0, 160)}`, lastErrorAt: now }); return { mode, action: 'yolo-swap-failed', pendingUsd, error: String(e?.message || e).slice(0, 160) }; }
  }
  if (mode === 'paper') { // 🏭 ui.259: the pot becomes USDC in the platform wallet and waits for the hourly lane (solana/paper-mill.mjs), which bridges it to the coin's Papertrade account
    if (!PAPERMOD) return { mode, action: 'paper-loading' };
    if (pendingUsd < minUsd) { save({ pendingRaw: pending.toString() }); return { mode, action: 'pot-waits', pendingUsd }; }
    if (dry) return { mode, action: 'paper-pot', pendingUsd, dry: true };
    try { const usdcRaw = await toToken(l, pending, USDC_MINT, platform); PAPERMOD.creditPot(l.pool, usdcRaw); save({ pendingRaw: '0', emptyRounds: 0, lastRunAt: now, rounds: Number(ps.rounds || 0) + 1 });
      recordPayout({ ...baseLedger(l, mode), kind: 'paper', amount: Number(pending) / 10 ** dec, claimed: 0, at: now, note: `pot → $${(Number(usdcRaw) / 1e6).toFixed(2)} USDC for the Paper Mill` });
      return { mode, action: 'paper-pot', pendingUsd, usdc: Number(usdcRaw) / 1e6 }; }
    catch (e) { save({ pendingRaw: pending.toString(), lastError: `paper pot: ${String(e?.message || e).slice(0, 140)}`, lastErrorAt: now }); return { mode, action: 'error', error: String(e?.message || e) }; }
  }
  if (mode === 'gacha') { // 🎴 the pot buys packs, one drawn holder per pack, the card goes straight to the winner (solana/gacha.mjs)
    const G = await import('./gacha.mjs'); let r; try { r = await G.runGachaRound(l, pending, { dry, log: (s) => console.log(s), ps }); } catch (e) { save({ lastError: String(e?.message || e).slice(0, 160), lastErrorAt: now, pendingRaw: pending.toString(), lastRunAt: now }); return { mode, action: 'error', error: String(e?.message || e) }; }
    if (dry) return { mode, action: r.action === 'dry' ? 'would-gacha' : r.action, pendingUsd, packs: r.packs || 0, reason: r.reason };
    const spent = BigInt(r.spentRaw || 0n); const left = pending - spent; const did = Number(r.packs || 0) > 0; const waiting = r.action === 'waiting' || r.action === 'paper';
    if (r.action === 'busy') { save({ pendingRaw: pending.toString(), lastError: String(r.reason || '').slice(0, 160), lastErrorAt: now }); return { mode, action: 'busy', pendingUsd, reason: r.reason, nextRunAt: (slot + 1) * intervalS }; } /* ui.169: the slot is NOT consumed: the next tick runs this coin's round */
    save({ pendingRaw: left.toString(), lastRunAt: now, rounds: Number(ps.rounds || 0) + (did ? 1 : 0), emptyRounds: did || waiting ? 0 : Number(ps.emptyRounds || 0) + 1, lastRecipients: Number(r.packs || 0), lastWinners: r.winners || [], lastError: did ? '' : String(r.error || r.reason || '').slice(0, 160), lastErrorAt: did ? 0 : now, lastUsd: usd, gacha: r.state });
    return { mode, action: r.action, pendingUsd: Number(left) / 10 ** dec * usd, packs: r.packs || 0, winners: r.winners || [], cards: (r.cards || []).length, pending: r.pending || 0, reason: r.reason };
  }
  if (mode === 'basket') { // the pot buys the basket and books every eligible holder's share; what could not be bought stays in the pot
    const B = await import('./basket.mjs'); let r; try { r = await B.runBasketRound(l, pending, { dry, log: (s) => console.log(s) }); } catch (e) { save({ lastError: String(e?.message || e).slice(0, 160), lastErrorAt: now, pendingRaw: pending.toString(), lastRunAt: now }); return { mode, action: 'error', error: String(e?.message || e) }; }
    const spent = BigInt(r.spentRaw || 0n); const left = pending - spent; const did = spent > 0n || Number(r.vaultUsd || 0) > 0;
    save({ pendingRaw: left.toString(), lastRunAt: now, rounds: Number(ps.rounds || 0) + (did ? 1 : 0), emptyRounds: did ? 0 : Number(ps.emptyRounds || 0) + 1, lastRecipients: Number(r.eligible || 0), lastEligible: Number(r.eligible || 0), lastError: did ? '' : String(r.reason || '').slice(0, 160), lastErrorAt: did ? 0 : now, lastUsd: usd, basketSpentRaw: (BigInt(ps.basketSpentRaw || '0') + spent).toString(), basketPushed: Number(ps.basketPushed || 0) + Number(r.pushed || 0) });
    return { mode, action: r.action, pendingUsd: Number(left) / 10 ** dec * usd, recipients: Number(r.eligible || 0), assets: r.assets, pushed: r.pushed, vaultUsd: Number(r.vaultUsd || 0), reason: r.reason };
  }
  if (mode === 'deep') {
    let migrated = false; try { migrated = Boolean(await import('./damm.mjs').then(x => x.dammPool(l))); } catch {}
    if (migrated) {
    const DP = await import('./deeppool.mjs'); let r; try { r = await DP.runDeepRound(l, pending, { dry, log: (s) => console.log(s) }); } catch (e) { save({ lastError: String(e?.message || e).slice(0, 160), lastErrorAt: now, pendingRaw: pending.toString(), lastRunAt: now }); return { mode, action: 'error', error: String(e?.message || e) }; }
    if (r.action === 'waiting' && /position not found/.test(String(r.reason || ''))) { // ui.92: the platform holds no LP position on this pool (nothing to zap into), so the pot must not sit forever: pay holders, say why
      console.log(`  🌊 ${l.symbol}: ${r.reason}: paying holders in ${l.quoteTicker} instead`); save({ lastError: `no platform LP position on the DAMM v2 pool, paying holders instead`, lastErrorAt: now }); l = { ...l, holdersBps: 10_000, payInQuote: true, _deepFallback: 'no platform LP position' }; mode = 'holders'; cfg.holdersBps = 10_000; cfg.payInQuote = true; }
    else {
    if (dry) return { mode, action: 'dry', ...r };
    const spent = BigInt(r.spentRaw || 0n); const left = pending - spent; const zappedUsd = r.zap?.sig ? Number(r.zap.quote || 0n) * 2 / 10 ** dec * usd : 0; const rewardsUsd = r.fund?.sig ? Number(r.fund.amount || 0n) / 10 ** dec * usd : 0;
    save({ pendingRaw: left.toString(), lastRunAt: now, lastError: r.reason && !r.zap?.sig && !r.fund?.sig ? r.reason : '', deepZappedUsd: Number(ps.deepZappedUsd || 0) + zappedUsd, deepZaps: Number(ps.deepZaps || 0) + (r.zap?.sig ? 1 : 0), deepRewardsUsd: Number(ps.deepRewardsUsd || 0) + rewardsUsd, lastUsd: usd });
    if (r.zap?.sig) recordPayout({ ...baseLedger(l, mode), kind: 'deep-zap', amount: Number(r.zap.quote || 0n) * 2 / 10 ** dec, quoteUsd: usd, claimed: 0, signature: r.zap.sig, note: `zapped ${Number(r.zap.coin || 0n) / 1e6} ${l.symbol} + ${Number(r.zap.quote || 0n) / 10 ** dec} ${l.quoteTicker} into the pool` });
    if (r.fund?.sig) recordPayout({ ...baseLedger(l, mode), kind: 'deep-reward', amount: Number(r.fund.amount || 0n) / 10 ** dec, quoteUsd: usd, claimed: 0, signature: r.fund.sig, note: `funded the LP reward stream (${DP.DEEP.rewardDays}d)` });
    return { mode, action: r.action, pendingUsd: Number(left) / 10 ** dec * usd, zap: Boolean(r.zap?.sig), fund: Boolean(r.fund?.sig), reason: r.reason };
    } }
    else { mode = 'holders'; cfg.holdersBps = 10_000; cfg.payInQuote = true; } /* not migrated yet: a holders round, like LP Farm */
  }
  if (mode === 'lp') {
    let migrated = false; try { migrated = Boolean(await import('./damm.mjs').then(x => x.dammPool(l))); } catch {}
    if (migrated) { // pay DAMM v2 LPs pro-rata by liquidity (platform positions excluded); fall back to holders if nobody else LPs yet
      const { dammLiquidityProviders } = await import('./damm.mjs'); const { lps, totalLiquidity } = await dammLiquidityProviders(l);
      if (lps.length && totalLiquidity > 0n) { if (pendingUsd < minUsd) { save({ pendingRaw: pending.toString(), emptyRounds: Number(ps.emptyRounds || 0) + 1, lastRunAt: now }); return { mode, action: 'below-minimum', pendingUsd }; }
        const recipients = lps.map(x => ({ owner: x.owner, raw: pending * x.liquidity / totalLiquidity })).filter(r => r.raw > 0n); const { paid, carried } = await payQuote(l, recipients, platform, { forceAta: true }); const paidRaw = paid.reduce((a, r) => a + r.raw, 0n);
        recordPayout({ ...baseLedger(l, mode), kind: 'lp', amount: Number(pending) / 10 ** dec, paidQuote: Number(paidRaw) / 10 ** dec, recipients: paid.length, carriedRecipients: carried.length, claimed: 0, signature: paid[0]?.signature, at: now });
        recordWalletPayouts(paid.map(p => ({ wallet: p.owner, amount: Number(p.raw) / 10 ** dec, usd: Number(p.raw) / 10 ** dec * usd, unit: 'quote', kind: 'lp', pool: l.pool, symbol: l.symbol, quoteTicker: l.quoteTicker, signature: p.signature, at: now })));
        emit({ kind: 'lp', pool: l.pool, mint: l.mint, symbol: l.symbol, usd: Number(paidRaw) / 10 ** dec * usd, extra: { recipients: paid.length } });
        save({ pendingRaw: carried.reduce((a, r) => a + r.raw, 0n).toString(), emptyRounds: 0, lastRunAt: now, rounds: Number(ps.rounds || 0) + 1, lastRecipients: paid.length, lpCount: lps.length });
        return { mode, action: 'paid-lps', recipients: paid.length, quote: Number(paidRaw) / 10 ** dec, sigs: [...new Set(paid.map(p => p.signature))] }; }
    }
    mode = 'holders'; cfg.holdersBps = 10_000; cfg.payInQuote = true; // on the curve (or no outside LPs yet): behave as 100% holders
  }
  if (FL.isFloorMode(mode)) { // 🏛 ui.270 THE FLOOR: the day that just closed, (previous close, this close], paid to the people who did something for the coin in it
    const win = FL.windowFor(now); const dial = FL.dialOf(l); const fl = { silent: 0, closes: 0, paidUsd: 0, adUsd: 0, history: [], ...(ps.floor || {}) }; const excl = excludedFor(l, platform);
    const holders = await holdersOf(l.mint, excl); const eligible = FL.eligibleHolders(holders, maxRecipients);
    const F = mode === 'earnings' || mode === 'billboard' ? await import('./forum.mjs') : null; const items = F ? F.cashtagActivity(l.symbol, win.from, win.to) : [];
    const refs = mode === 'roadshow' ? REF.dayReferrals(l.pool, win.to) : []; const calls = mode === 'target' ? FL.callsFor(l.pool, win.to) : [];
    let closePrice = 0, oracle = ''; if (mode === 'target') { const px = await FL.preStockPrice(l.quoteMint); closePrice = px || usd; oracle = px ? 'prestocks.com' : usd ? 'jupiter' : ''; }
    let plan = FL.planFloor(mode, { pending, eligible, items, posts: items.filter(i => i.kind === 'post'), refs, calls, closePrice, excluded: excl, speakersBps: dial.earningsSpeakersBps, by: dial.roadshowBy, top: dial.targetTop, adBps: dial.billboardAdBps, dec, usd });
    const adRaw = mode === 'billboard' ? plan.adRaw : 0n; const payable = mode === 'billboard' ? plan.restRaw : pending; let fallback = false;
    if (plan.empty) { const silent = Number(fl.silent || 0) + 1; if (silent >= FL.FLOOR.silentCloses && eligible.length && payable > 0n) { plan = { ...plan, ...FL.planHolders({ pending: payable, eligible }) }; fallback = true; } else fl.silent = silent; }
    if (dry) return { mode, action: `would-${mode}`, pendingUsd, window: win, eligible: eligible.length, items: items.length, refs: refs.length, calls: calls.length, closePrice, plan: plan.summary, fallback, empty: plan.empty && !fallback };
    /* 🪧 the placement budget goes through the Booster on a side pot: swapped to $EMBER and burned, whatever happened to the posts */
    let ad = null; if (adRaw > 0n) { try { ad = await routeShare({ ...l, mode: 'booster' }, adRaw.toString(), { onChainCreator, stateKey: `${l.pool}#billboard`, ignoreSlot: true, minUsdOverride: 1 }); } catch (e) { ad = { error: String(e?.message || e).slice(0, 160) }; } }
    const adUsd = Number(adRaw) / 10 ** dec * usd; const stamp = { at: win.to, close: win.to, mode, ...(plan.summary || {}), ...(adRaw > 0n ? { adUsd, ad: ad?.action || ad?.error || '' } : {}) };
    if (plan.empty && !fallback) { /* nobody to pay today: the pot carries to the next close (the ad budget still ran) */
      fl.closes = Number(fl.closes || 0) + 1; fl.adUsd = Number(fl.adUsd || 0) + adUsd; fl.history = [...(fl.history || []).slice(-19), { ...stamp, action: 'carried', usd: Number(payable) / 10 ** dec * usd }]; fl.last = { ...stamp, action: 'carried', paidUsd: 0, recipients: 0 };
      save({ pendingRaw: payable.toString(), lastRunAt: now, emptyRounds: Number(ps.emptyRounds || 0) + 1, floor: fl });
      recordPayout({ ...baseLedger(l, mode), kind: 'note', amount: 0, claimed: 0, at: now, note: `${FL.FLOOR_LABELS[mode]}: nobody to pay at the close (${mode === 'earnings' ? 'no holder posted' : mode === 'roadshow' ? 'no referred buy' : mode === 'target' ? (closePrice ? 'no call from a holder' : 'no oracle price') : 'no heated post'}); $${(Number(payable) / 10 ** dec * usd).toFixed(2)} carries · silent close ${fl.silent} of ${FL.FLOOR.silentCloses}${adRaw > 0n ? ` · $${adUsd.toFixed(2)} to the Billboard` : ''}` });
      emit({ kind: 'floor', pool: l.pool, mint: l.mint, symbol: l.symbol, usd: Number(payable) / 10 ** dec * usd, extra: { mode, action: 'carried', silent: fl.silent, adUsd } });
      return { mode, action: `${mode}-carried`, pendingUsd: Number(payable) / 10 ** dec * usd, silent: fl.silent, ad };
    }
    const recipients = mergeOwed(plan.recipients.map(r => ({ owner: r.owner, raw: r.raw, roles: r.roles })), ps.owed || {});
    const { paid, carried } = await payQuote(l, recipients, platform, { minUsd: minPayUsdFor(l.quoteMint) }); const paidRaw = paid.reduce((a, r) => a + r.raw, 0n); const paidUsd = Number(paidRaw) / 10 ** dec * usd; const acc = settleOwed(ps.owed || {}, paid, carried, ps.owedWhy, now);
    const label = fallback ? `${FL.FLOOR_LABELS[mode]}: ${FL.FLOOR.silentCloses} silent closes, the pot went to every holder by balance` : mode === 'earnings' ? `🎤 Earnings Call: ${plan.summary.speakers} speaker(s) of ${plan.summary.talkers} who talked` : mode === 'roadshow' ? `📣 Roadshow: ${plan.summary.referrers} referrer(s), $${plan.summary.volumeUsd} referred, ${plan.summary.newBuyers} new wallet(s)` : mode === 'target' ? `🎯 Price Target: close $${closePrice} (${oracle}), ${plan.summary.callers} caller(s), ${plan.winners.length} winner(s)` : `🪧 Billboard: $${adUsd.toFixed(2)} to the placement, ${plan.top.length} post(s) paid`;
    recordPayout({ ...baseLedger(l, mode), kind: mode, amount: Number(pending) / 10 ** dec, paidQuote: Number(paidRaw) / 10 ** dec, recipients: paid.length, carriedRecipients: carried.length, holdersBps: 10_000, payInQuote: true, claimed: 0, signature: paid[0]?.signature, at: now, note: label, floor: { ...stamp, fallback, oracle: oracle || undefined, winners: (plan.summary?.winners || plan.summary?.top || []).slice(0, 10) } });
    recordWalletPayouts(paid.map(p => ({ wallet: p.owner, amount: Number(p.raw) / 10 ** dec, usd: Number(p.raw) / 10 ** dec * usd, unit: 'quote', kind: mode, pool: l.pool, symbol: l.symbol, quoteTicker: l.quoteTicker, signature: p.signature, at: now })));
    fl.silent = 0; fl.closes = Number(fl.closes || 0) + 1; fl.paidUsd = Number(fl.paidUsd || 0) + paidUsd; fl.adUsd = Number(fl.adUsd || 0) + adUsd; fl.last = { ...stamp, action: fallback ? 'fallback' : 'paid', paidUsd, recipients: paid.length, carried: carried.length, fallback }; fl.history = [...(fl.history || []).slice(-19), { ...stamp, action: fallback ? 'fallback' : 'paid', usd: paidUsd, recipients: paid.length }];
    if (mode === 'billboard' && FL.FLOOR.xPost) { try { const X = await import('./xpost.mjs'); if (X.xPostEnabled()) { const r = await X.postTweet(FL.billboardPost(l, { adUsd, winner: plan.top?.[0] || null })); fl.lastPost = { at: now, id: String(r?.id || r?.data?.id || ''), ok: true }; } } catch (e) { fl.lastPost = { at: now, ok: false, error: String(e?.message || e).slice(0, 120) }; } }
    save({ pendingRaw: '0', owed: acc.owed, owedRaw: acc.owedRaw, owedWallets: acc.owedWallets, owedWhy: acc.owedWhy, emptyRounds: 0, lastRunAt: now, paidFloorRaw: (BigInt(ps.paidFloorRaw || '0') + paidRaw).toString(), rounds: Number(ps.rounds || 0) + 1, lastRecipients: paid.length, lastCarried: carried.length, lastEligible: eligible.length, floor: fl });
    emit({ kind: 'floor', pool: l.pool, mint: l.mint, symbol: l.symbol, usd: paidUsd, extra: { mode, action: fallback ? 'fallback' : 'paid', recipients: paid.length, adUsd, ...(mode === 'target' ? { closePrice, callers: plan.callers } : {}), ...(mode === 'earnings' ? { speakers: plan.summary.speakers } : {}), ...(mode === 'roadshow' ? { referrers: plan.summary.referrers } : {}), ...(mode === 'billboard' ? { posts: plan.top.length } : {}) } });
    return { mode, action: fallback ? `${mode}-fallback-holders` : `${mode}-paid`, recipients: paid.length, carried: carried.length, quote: Number(paidRaw) / 10 ** dec, paidUsd, adUsd, ad, closePrice: closePrice || undefined, sigs: [...new Set(paid.map(p => p.signature))] };
  }
  if (TS.isTesseraMode(mode)) { // 🧩 ui.279 TESSERA: the day that just closed, (previous close, this close], paid to the coin's tiles in the share
    const win = TS.windowFor(now); const dial = TS.dialOf(l); const ts = { silent: 0, closes: 0, paidUsd: 0, history: [], seen: [], streaks: {}, lastClose: 0, ...(ps.tessera || {}) }; const excl = excludedFor(l, platform);
    const holders = await holdersOf(l.mint, excl); const eligible = TS.eligibleHolders(holders, maxRecipients);
    const F = mode !== 'mosaic' ? await import('./forum.mjs') : null; const items = F ? F.cashtagActivity(l.symbol, win.from, win.to) : []; const trades = mode === 'mosaic' ? tradesBetween(l.pool, win.from + 1, win.to) : [];
    const prevClose = Number(ts.lastClose || 0) || win.from;
    let plan = TS.planTessera(mode, { pending, eligible, holders, trades, items, seen: new Set(ts.seen || []), streaks: ts.streaks || {}, close: win.to, prevClose, split: dial.mosaicSplit, min: dial.relayMin, cap: dial.pulseCap, excluded: excl, dec, usd });
    let fallback = false;
    if (plan.empty) { const silent = Number(ts.silent || 0) + 1; if (silent >= TS.TESSERA.silentCloses && eligible.length && pending > 0n) { plan = { ...plan, ...TS.planHolders({ pending, eligible }) }; fallback = true; } else ts.silent = silent; }
    if (dry) return { mode, action: `would-${mode}`, pendingUsd, window: win, eligible: eligible.length, items: items.length, trades: trades.length, plan: plan.summary, fallback, empty: plan.empty && !fallback };
    /* the books that move whatever happened: the buyers this coin has now seen (🧩), the streaks after the day (💓), the close this day settled at */
    if (mode === 'mosaic') ts.seen = TS.seenAfter(ts.seen, trades); if (mode === 'pulse' && plan.streaks) ts.streaks = plan.streaks; ts.lastClose = win.to;
    const stamp = { at: win.to, close: win.to, mode, ...(plan.summary || {}) };
    if (plan.empty && !fallback) { /* nobody to pay today: the pot carries to the next close */
      ts.closes = Number(ts.closes || 0) + 1; ts.history = [...(ts.history || []).slice(-19), { ...stamp, action: 'carried', usd: pendingUsd }]; ts.last = { ...stamp, action: 'carried', paidUsd: 0, recipients: 0 };
      save({ pendingRaw: pending.toString(), lastRunAt: now, emptyRounds: Number(ps.emptyRounds || 0) + 1, tessera: ts });
      recordPayout({ ...baseLedger(l, mode), kind: 'note', amount: 0, claimed: 0, at: now, note: `${TS.TESSERA_EMOJI[mode]} ${TS.TESSERA_LABELS[mode]}: nobody to pay at the close (${mode === 'mosaic' ? 'no eligible holder' : mode === 'relay' ? `no relay of ${dial.relayMin}+ legs` : 'no holder pulsed'}); $${pendingUsd.toFixed(2)} carries · silent close ${ts.silent} of ${TS.TESSERA.silentCloses}` });
      emit({ kind: 'tessera', pool: l.pool, mint: l.mint, symbol: l.symbol, usd: pendingUsd, extra: { mode, action: 'carried', silent: ts.silent } });
      return { mode, action: `${mode}-carried`, pendingUsd, silent: ts.silent };
    }
    const recipients = mergeOwed(plan.recipients.map(r => ({ owner: r.owner, raw: r.raw, roles: r.roles })), ps.owed || {});
    const { paid, carried } = await payQuote(l, recipients, platform, { minUsd: minPayUsdFor(l.quoteMint) }); const paidRaw = paid.reduce((a, r) => a + r.raw, 0n); const paidUsd = Number(paidRaw) / 10 ** dec * usd; const acc = settleOwed(ps.owed || {}, paid, carried, ps.owedWhy, now);
    const sm = plan.summary || {};
    const label = fallback ? `${TS.TESSERA_LABELS[mode]}: ${TS.TESSERA.silentCloses} silent closes, the pot went to every holder by balance` : mode === 'mosaic' ? `🧩 Mosaic: ${sm.holders} holder(s) $${sm.holdersUsd}, ${sm.traders} trader(s) $${sm.tradersUsd}, ${sm.newcomers} newcomer(s) $${sm.newUsd}` : mode === 'relay' ? `🔁 Relay: ${sm.relays} relay(s), ${sm.runners} runner(s), the longest ${sm.longest?.legs || 0} legs` : `💓 Pulse: ${sm.pulsers} pulser(s) of ${sm.talkers} who talked, the longest streak ${sm.longest?.streak || 0} day(s)`;
    recordPayout({ ...baseLedger(l, mode), kind: mode, amount: Number(pending) / 10 ** dec, paidQuote: Number(paidRaw) / 10 ** dec, recipients: paid.length, carriedRecipients: carried.length, holdersBps: 10_000, payInQuote: true, claimed: 0, signature: paid[0]?.signature, at: now, note: label, tessera: { ...stamp, fallback, winners: (sm.top || []).slice(0, 10) } });
    recordWalletPayouts(paid.map(p => ({ wallet: p.owner, amount: Number(p.raw) / 10 ** dec, usd: Number(p.raw) / 10 ** dec * usd, unit: 'quote', kind: mode, pool: l.pool, symbol: l.symbol, quoteTicker: l.quoteTicker, signature: p.signature, at: now })));
    ts.silent = 0; ts.closes = Number(ts.closes || 0) + 1; ts.paidUsd = Number(ts.paidUsd || 0) + paidUsd; ts.last = { ...stamp, action: fallback ? 'fallback' : 'paid', paidUsd, recipients: paid.length, carried: carried.length, fallback }; ts.history = [...(ts.history || []).slice(-19), { ...stamp, action: fallback ? 'fallback' : 'paid', usd: paidUsd, recipients: paid.length }];
    save({ pendingRaw: '0', owed: acc.owed, owedRaw: acc.owedRaw, owedWallets: acc.owedWallets, owedWhy: acc.owedWhy, emptyRounds: 0, lastRunAt: now, paidTesseraRaw: (BigInt(ps.paidTesseraRaw || '0') + paidRaw).toString(), rounds: Number(ps.rounds || 0) + 1, lastRecipients: paid.length, lastCarried: carried.length, lastEligible: eligible.length, tessera: ts });
    emit({ kind: 'tessera', pool: l.pool, mint: l.mint, symbol: l.symbol, usd: paidUsd, extra: { mode, action: fallback ? 'fallback' : 'paid', recipients: paid.length, ...(mode === 'mosaic' ? { holders: sm.holders, traders: sm.traders, newcomers: sm.newcomers } : {}), ...(mode === 'relay' ? { relays: sm.relays, runners: sm.runners, legs: sm.longest?.legs || 0 } : {}), ...(mode === 'pulse' ? { pulsers: sm.pulsers, streak: sm.longest?.streak || 0 } : {}) } });
    return { mode, action: fallback ? `${mode}-fallback-holders` : `${mode}-paid`, recipients: paid.length, carried: carried.length, quote: Number(paidRaw) / 10 ** dec, paidUsd, sigs: [...new Set(paid.map(p => p.signature))] };
  }
  if (isSealedMode(mode)) {
    // 🧧 Red Packet / 🌑 Blackout: the pot becomes SOL, goes into the coin's Ring vault in one public deposit and comes out as private transfers (sealed.mjs).
    // A round among fewer than SEALED.minSet Ring members hides nothing, and a Ring that cannot be reached must not hold a pot hostage: both pay an ordinary
    // public holder round in the pair token instead, and the coin page says which and why.
    const S = await import('./sealed.mjs'); const sealedMode = mode; let publicWhy = '';
    if (!RINGS.enabled) publicWhy = `Privacy Rings are switched off on this server (${RINGS.why()})`;
    else {
      let plan; try { plan = await S.planRound(l, sealedMode, await holdersOf(l.mint, excludedFor(l, platform))); } catch (e) { save({ lastError: String(e?.message || e).slice(0, 160), lastErrorAt: now, pendingRaw: pending.toString(), lastRunAt: now }); return { mode, action: 'error', error: String(e?.message || e) }; }
      if (plan.reason === 'busy') { save({ pendingRaw: pending.toString(), lastRunAt: now }); return { mode, action: 'sealed-delivering', pendingUsd, round: plan.round }; } /* one round at a time: this pot waits for the next slot */
      if (!plan.ok) publicWhy = plan.reason === 'small-set' ? `${plan.registered} of the ${SEALED.minSet} Ring members a sealed round needs` : 'no eligible holder';
      else {
        let reach = ''; try { await S.preflight(l); } catch (e) { reach = String(e?.message || e).slice(0, 140); }
        if (reach) { const since = Number(ps.sealedWaitSince || 0) || now; if (now - since < SEALED_WAIT_MAX_S) { save({ pendingRaw: pending.toString(), lastRunAt: now, sealedWaitSince: since, lastError: `Privacy Rings unreachable, the pot waits: ${reach}`, lastErrorAt: now }); return { mode, action: 'sealed-wait', pendingUsd, error: reach }; } publicWhy = `Privacy Rings unreachable for ${Math.round(SEALED_WAIT_MAX_S / 3600)} hours`; }
        else {
          const got = await toSol(l, pending, platform); if (got <= 0n) throw new Error('conversion produced no SOL'); const lamports = got + BigInt(ps.carryLamports || '0');
          save({ pendingRaw: '0', carryLamports: lamports.toString(), sealedWaitSince: 0 }); /* SOL in the platform wallet, owed to this coin, until the round is written down by the engine */
          const solUsd = await jupiterUsdPrice(SOL_MINT_ADDRESS).catch(() => 0); let r;
          try { r = await S.openRound(l, sealedMode, { lamports, snapshot: plan.snapshot, solUsd, now, ledger: { ...baseLedger(l, mode), amount: Number(pending) / 10 ** dec }, log: console.log }); }
          catch (e) { if (!S.loadIndex(l.pool).open) { save({ lastError: `sealed round not opened: ${String(e?.message || e).slice(0, 120)}`, lastErrorAt: now, lastRunAt: now }); return { mode, action: 'error', error: String(e?.message || e) }; } r = { status: 'opened', round: S.loadIndex(l.pool).open }; } /* written down but the first step failed: the keeper's upkeep finishes it */
          save({ carryLamports: '0', emptyRounds: 0, lastRunAt: now, rounds: Number(ps.rounds || 0) + 1, lastRecipients: Number(r.envelopes || plan.registered), lastEligible: plan.eligible, lastError: '', lastErrorAt: 0, lastUsd: usd, paidSealedLamports: (BigInt(ps.paidSealedLamports || '0') + lamports).toString() });
          return { mode, action: r.status === 'sealed' ? 'sealed' : 'sealed-opened', round: r.round, recipients: Number(r.envelopes || plan.registered), sol: Number(lamports) / LAMPORTS_PER_SOL, status: r.status };
        }
      }
    }
    try { S.notePublicRound(l, sealedMode, publicWhy); } catch {}
    console.log(`  ${sealedMode === 'blackout' ? '🌑' : '🧧'} ${l.symbol}: public round instead of a sealed one · ${publicWhy}`); save({ lastError: '', lastErrorAt: 0, sealedWaitSince: 0 }); /* a round paid in public is not a failed round: the reason is on the coin's sealed card (notePublicRound above), never in lastError, which the coin page shows as "the last round failed" */
    l = { ...l, holdersBps: 10_000, payInQuote: true, payMint: null, _sealedFallback: publicWhy }; mode = 'holders'; cfg.holdersBps = 10_000; cfg.payInQuote = true;
  }
  if (isProMode(mode)) {
    // ⛏ The Wall / Bedrock / Farm / Citadel: the pot becomes SOL in the coin's book and the book's engines place it on the coin's DLMM Pro pool (pro-route.mjs).
    // Switched off, or a pool that cannot be used (somebody created the coin's launch pool with parameters that could trap money, or the program refuses the
    // mint): the pot pays the holders in the pair token instead, like a holder round, and the coin page says why.
    const PR = await import('./pro-route.mjs'); const proMode = mode; let r;
    try { r = await PR.routePro(l, proMode, { pending, pendingUsd, minUsd, ps, save, now, dec, usd, ledger: baseLedger(l, mode), log: console.log }); }
    catch (e) { save({ lastError: String(e?.message || e).slice(0, 160), lastErrorAt: now, lastRunAt: now }); return { mode, action: 'error', error: String(e?.message || e) }; }
    if (!r.fallback) return { mode, ...r };
    pending = BigInt(r.pendingRaw ?? pending); const worth = Number(pending) / 10 ** dec * usd;
    if (pending <= 0n || worth < minUsd) { save({ pendingRaw: pending.toString(), lastRunAt: now }); return { mode, action: pending <= 0n ? 'nothing' : 'below-minimum', pendingUsd: worth }; } /* a visit that only came to look after the book: the pot waits like any pot */
    console.log(`  ${PRO_EMOJI[proMode]} ${l.symbol}: holder round instead · ${r.fallback}`); save({ lastError: '', lastErrorAt: 0 }); /* a round paid to the holders is not a failed round: the reason is on the coin's card (proFallback), never in lastError */
    l = { ...l, holdersBps: 10_000, payInQuote: true, payMint: null, _proFallback: r.fallback }; mode = 'holders'; cfg.holdersBps = 10_000; cfg.payInQuote = true;
  }
  if (mode === 'holders') {
    const holdersRaw = pending * BigInt(cfg.holdersBps) / 10_000n; const creatorRaw = pending - holdersRaw; let creatorSig;
    if (creatorRaw > 0n) { const { paid } = await payQuote(l, [{ owner: creatorAnchor, raw: creatorRaw }], platform, { forceAta: true }); creatorSig = paid[0]?.signature; if (paid[0]) { recordPayout({ ...baseLedger(l, mode), kind: 'payout', creator: creatorAnchor, amount: Number(creatorRaw) / 10 ** dec, claimed: 0, signature: creatorSig, at: now, ...(paid[0].self ? { note: 'creator is the platform wallet, kept in place' } : {}) }); recordWalletPayouts([{ wallet: creatorAnchor, amount: Number(creatorRaw) / 10 ** dec, usd: Number(creatorRaw) / 10 ** dec * usd, unit: 'quote', kind: 'payout', pool: l.pool, symbol: l.symbol, quoteTicker: l.quoteTicker, signature: creatorSig, at: now, ...(paid[0].self ? { note: 'kept in place' } : {}) }]); } }
    if (holdersShareUsd < minUsd) { // creator paid; holder share keeps accumulating until it is worth a 300-wallet round
      save({ pendingRaw: holdersRaw.toString(), emptyRounds: Number(ps.emptyRounds || 0) + 1, lastRunAt: now, rounds: Number(ps.rounds || 0) + (creatorRaw > 0n ? 1 : 0) }); return { mode, action: 'creator-paid-holders-carried', pendingUsd: holdersShareUsd, creatorSig };
    }
    const holders = await holdersOf(l.holdersMint || l.mint, excludedFor(l, platform)); const total = holders.reduce((a, h) => a + h.amount, 0n); if (total <= 0n) throw new Error('no holders');
    let eligible = holders.filter(h => h.amount * 1_000_000n / total >= BigInt(HOLDER_MIN_SHARE_PPM)).slice(0, maxRecipients);
    if (l.tenureWeights) { // Diamond Hands: weight = balance × multiplier(hours held without selling). Clock per wallet lives in the module state.
      const clocks = { ...(ps.tenure || {}) }; const seenNow = new Set();
      eligible = eligible.map(h => { const c = clocks[h.owner]; const bal = h.amount.toString(); seenNow.add(h.owner); if (!c || BigInt(bal) < BigInt(c.bal)) clocks[h.owner] = { since: now, bal }; else clocks[h.owner] = { since: c.since, bal }; const hrs = (now - clocks[h.owner].since) / 3600; const mult = hrs >= 168 ? 3 : hrs >= 72 ? 2 : hrs >= 24 ? 1.5 : 1; return { ...h, amount: h.amount * BigInt(Math.round(mult * 100)) / 100n, mult, hrs }; });
      for (const w of Object.keys(clocks)) if (!seenNow.has(w)) delete clocks[w]; save({ tenure: clocks, tenureTiers: { '24h': 1.5, '72h': 2, '168h': 3 } });
    }
    const eligibleTotal = eligible.reduce((a, h) => a + h.amount, 0n);
    const payTok = cfg.payInQuote ? payTokenOf(l) : null;
    if (payTok) { // pay in another token (e.g. $EMBER): swap the whole holder share first, then distribute that token pro-rata
      const gotRaw = await toToken(l, holdersRaw, payTok.mint, platform) + BigInt(ps.carryPayRaw || '0'); // carryPayRaw: legacy pool-level carry, folded in once if (gotRaw <= 0n) throw new Error('conversion produced nothing');
      const pl = { ...l, quoteMint: payTok.mint, quoteDecimals: payTok.decimals, quoteTicker: payTok.ticker, quoteProgram: payTok.program }; const pUsd = await jupiterUsdPrice(payTok.mint).catch(() => 0); const pdec = payTok.decimals;
      const recipients = mergeOwed(eligible.map(h => ({ owner: h.owner, raw: gotRaw * h.amount / eligibleTotal, balance: h.amount.toString() })), ps.owedPay || {});
      const { paid, carried } = await payQuote(pl, recipients, platform, { minUsd: minPayUsdFor(payTok.mint) }); const paidRaw = paid.reduce((a, r) => a + r.raw, 0n); const acc = settleOwed(ps.owedPay || {}, paid, carried, ps.owedWhy, now); /* ui.178: $2 floor per wallet when paid in $EMBER */
      emit({ kind: 'holders', pool: l.pool, mint: l.mint, symbol: l.symbol, usd: Number(paidRaw) / 10 ** pdec * pUsd, extra: { recipients: paid.length, payTicker: payTok.ticker } });
      recordPayout({ ...baseLedger(l, mode), kind: 'holders', amount: Number(holdersRaw) / 10 ** dec, paidQuote: Number(holdersRaw) / 10 ** dec, payMint: payTok.mint, payTicker: payTok.ticker, paidPay: Number(paidRaw) / 10 ** pdec, payUsd: pUsd, recipients: paid.length, carriedRecipients: carried.length, holdersBps: cfg.holdersBps, payInQuote: true, claimed: 0, signature: paid[0]?.signature, at: now });
      recordWalletPayouts(paid.map(p => ({ wallet: p.owner, amount: Number(p.raw) / 10 ** pdec, usd: Number(p.raw) / 10 ** pdec * pUsd, unit: 'quote', kind: 'holders', pool: l.pool, symbol: l.symbol, quoteTicker: payTok.ticker, signature: p.signature, at: now })));
      save({ pendingRaw: '0', carryPayRaw: '0', owedPay: acc.owed, owedPayRaw: acc.owedRaw, owedPayMint: payTok.mint, owedWallets: acc.owedWallets, owedWhy: acc.owedWhy, emptyRounds: 0, lastRunAt: now, paidHoldersRaw: (BigInt(ps.paidHoldersRaw || '0') + holdersRaw).toString(), rounds: Number(ps.rounds || 0) + 1, lastRecipients: paid.length, lastCarried: carried.length, lastEligible: eligible.length });
      return { mode, action: 'paid-holders', recipients: paid.length, carried: carried.length, quote: Number(holdersRaw) / 10 ** dec, payTicker: payTok.ticker, creatorSig, sigs: [...new Set(paid.map(p => p.signature))] };
    }
    if (cfg.payInQuote) {
      let recipients = mergeOwed(eligible.map(h => ({ owner: h.owner, raw: holdersRaw * h.amount / eligibleTotal, balance: h.amount.toString() })), ps.owed || {});
      if (cfg.ghost === 'veil') { // 🕶️ ui.187: nothing is paid now: every ghost holder's share becomes notes on the queue, paid one by one at random moments; the rest carries
        const V = await import('./veil.mjs'); const Gh = await import('./ghost.mjs'); const noteUsd = normalizeVeilNote(l.veilNoteUsd); const noteRaw = usd > 0 ? BigInt(Math.round(noteUsd / usd * 10 ** dec)) : 0n; if (noteRaw <= 0n) throw new Error('no price for the pair token: notes cannot be sized');
        const plan = V.planRound(recipients, { noteRaw, now, intervalS: intervalMin * 60, metaOf: Gh.ghostMetaOf }); V.enqueue(l, plan.queued, { noteUsd }); const queuedRaw = plan.queued.reduce((a, n) => a + BigInt(n.raw), 0n); const carriedOwners = new Set(plan.carried.map(c => c.owner)); const acc = settleOwed(ps.owed || {}, recipients.filter(r => !carriedOwners.has(r.owner)).map(r => ({ owner: r.owner })), plan.carried, ps.owedWhy, now); /* a holder whose whole share became notes owes nothing more */
        emit({ kind: 'holders', pool: l.pool, mint: l.mint, symbol: l.symbol, usd: Number(queuedRaw) / 10 ** dec * usd, extra: { recipients: new Set(plan.queued.map(n => n.owner)).size, veil: true, notes: plan.queued.length } });
        recordPayout({ ...baseLedger(l, mode), kind: 'holders', amount: Number(holdersRaw) / 10 ** dec, paidQuote: Number(queuedRaw) / 10 ** dec, recipients: new Set(plan.queued.map(n => n.owner)).size, carriedRecipients: plan.carried.length, holdersBps: cfg.holdersBps, payInQuote: true, claimed: 0, signature: '', at: now, note: `veil: ${plan.queued.length} note(s) of $${noteUsd} queued` });
        save({ pendingRaw: '0', owed: acc.owed, owedRaw: acc.owedRaw, owedWallets: acc.owedWallets, owedWhy: acc.owedWhy, emptyRounds: 0, lastRunAt: now, paidHoldersRaw: (BigInt(ps.paidHoldersRaw || '0') + queuedRaw).toString(), rounds: Number(ps.rounds || 0) + 1, lastRecipients: new Set(plan.queued.map(n => n.owner)).size, lastCarried: plan.carried.length, lastEligible: eligible.length, veilNotes: plan.queued.length });
        return { mode: 'veil', action: 'veil-queued', notes: plan.queued.length, recipients: new Set(plan.queued.map(n => n.owner)).size, carried: plan.carried.length, quote: Number(queuedRaw) / 10 ** dec, creatorSig };
      }
      let Gh = null; if (cfg.ghost === 'ghost') { Gh = await import('./ghost.mjs'); recipients = Gh.ghostify(recipients).recipients; } /* 👻 ui.187: registered holders are paid at one-time addresses; the rest as usual */
      const paid0 = await payQuote(l, recipients, platform, { minUsd: minPayUsdFor(l.quoteMint) }); const { paid, carried } = Gh ? Gh.unghostify(paid0.paid, paid0.carried, { l, now }) : paid0; const paidRaw = paid.reduce((a, r) => a + r.raw, 0n); const acc = settleOwed(ps.owed || {}, paid, carried, ps.owedWhy, now); /* ui.178: $2 floor per wallet when the pair is $EMBER */
      emit({ kind: 'holders', pool: l.pool, mint: l.mint, symbol: l.symbol, usd: Number(paidRaw) / 10 ** dec * usd, extra: { recipients: paid.length, ...(Gh ? { ghosts: paid.filter(p => p.ghost).length } : {}) } });
      recordPayout({ ...baseLedger(l, mode), kind: 'holders', amount: Number(holdersRaw) / 10 ** dec, paidQuote: Number(paidRaw) / 10 ** dec, recipients: paid.length, carriedRecipients: carried.length, holdersBps: cfg.holdersBps, payInQuote: true, claimed: 0, signature: paid[0]?.signature, at: now, ...(Gh ? { ghosts: paid.filter(p => p.ghost).length } : {}) });
      recordWalletPayouts(paid.filter(p => !p.ghost).map(p => ({ wallet: p.owner, amount: Number(p.raw) / 10 ** dec, usd: Number(p.raw) / 10 ** dec * usd, unit: 'quote', kind: 'holders', pool: l.pool, symbol: l.symbol, quoteTicker: l.quoteTicker, signature: p.signature, at: now }))); /* a ghost payout is on no wallet's page: the public log has R and the one-time address, nothing else */
      save({ pendingRaw: '0', owed: acc.owed, owedRaw: acc.owedRaw, owedWallets: acc.owedWallets, owedWhy: acc.owedWhy, emptyRounds: 0, lastRunAt: now, paidHoldersRaw: (BigInt(ps.paidHoldersRaw || '0') + paidRaw).toString(), rounds: Number(ps.rounds || 0) + 1, lastRecipients: paid.length, lastCarried: carried.length, lastEligible: eligible.length });
      return { mode, action: 'paid-holders', recipients: paid.length, carried: carried.length, quote: Number(paidRaw) / 10 ** dec, creatorSig, sigs: [...new Set(paid.map(p => p.signature))], ...(Gh ? { ghosts: paid.filter(p => p.ghost).length } : {}) };
    }
    const lamports = await toSol(l, holdersRaw, platform) + BigInt(ps.carryLamports || '0'); if (lamports <= 0n) throw new Error('conversion produced no SOL');
    const recipients = eligible.map(h => ({ owner: h.owner, lamports: lamports * h.amount / eligibleTotal }));
    const { paid, carried } = await payLamports(recipients, platform); const paidLamports = paid.reduce((a, r) => a + r.lamports, 0n); const carryLamports = carried.reduce((a, r) => a + r.lamports, 0n);
    recordPayout({ ...baseLedger(l, mode), kind: 'holders', amount: Number(holdersRaw) / 10 ** dec, sol: Number(paidLamports) / LAMPORTS_PER_SOL, solUsd: await jupiterUsdPrice(SOL_MINT_ADDRESS).catch(() => 0), recipients: paid.length, carriedRecipients: carried.length, carriedSol: Number(carryLamports) / LAMPORTS_PER_SOL, holdersBps: cfg.holdersBps, payInQuote: false, claimed: 0, signature: paid[0]?.signature, at: now });
    recordWalletPayouts(paid.map(p => ({ wallet: p.owner, amount: Number(p.lamports) / LAMPORTS_PER_SOL, usd: Number(p.lamports) / LAMPORTS_PER_SOL * (solUsdNow || 0), unit: 'sol', kind: 'holders', pool: l.pool, symbol: l.symbol, quoteTicker: 'SOL', signature: p.signature, at: now })));
    save({ pendingRaw: '0', carryLamports: carryLamports.toString(), emptyRounds: 0, lastRunAt: now, paidHoldersLamports: (BigInt(ps.paidHoldersLamports || '0') + paidLamports).toString(), rounds: Number(ps.rounds || 0) + 1, lastRecipients: paid.length });
    return { mode, action: 'paid-holders', recipients: paid.length, carried: carried.length, sol: Number(paidLamports) / LAMPORTS_PER_SOL, creatorSig, sigs: [...new Set(paid.map(p => p.signature))] };
  }
  if (mode === 'lotto') {
    const jackpotCut = pending * BigInt(jackpotBpsFor(l)) / 10_000n; pending -= jackpotCut; const jackpotRaw = BigInt(ps.jackpotRaw || '0') + jackpotCut; ps.jackpotRaw = jackpotRaw.toString(); save({ jackpotRaw: ps.jackpotRaw, pendingRaw: pending.toString() });
    const holders = (await holdersOf(l.mint, excludedFor(l, platform))).slice(0, 5000); if (!holders.length) throw new Error('no holders');
    const { blockhash } = await conn.getLatestBlockhash('finalized'); const round = Number(ps.rounds || 0) + 1;
    const draw = drawWinners(holders, { blockhash, pool: l.pool, round, model: ticketModelFor(l) }); const n = BigInt(draw.winners.length);
    if (cfg.payInQuote) {
      const each = pending / n; const recipients = draw.winners.map((w, i) => ({ owner: w.owner, raw: i === draw.winners.length - 1 ? pending - each * (n - 1n) : each, tickets: w.tickets }));
      const { paid, carried } = await payQuote(l, recipients, platform, { forceAta: true }); const paidRaw = paid.reduce((a, r) => a + r.raw, 0n); const carryRaw = carried.reduce((a, r) => a + r.raw, 0n);
      emit({ kind: 'lotto', pool: l.pool, mint: l.mint, symbol: l.symbol, usd: Number(paidRaw) / 10 ** dec * usd, extra: { winners: paid.length } });
      recordPayout({ ...baseLedger(l, mode), kind: 'lotto', amount: Number(pending) / 10 ** dec, paidQuote: Number(paidRaw) / 10 ** dec, round, blockhash, seed: draw.seed, participants: draw.participants, totalTickets: draw.totalTickets, winners: paid.map(p => ({ wallet: p.owner, amount: Number(p.raw) / 10 ** dec, tickets: p.tickets, signature: p.signature })), payInQuote: true, claimed: 0, signature: paid[0]?.signature, at: now });
      recordWalletPayouts(paid.map(p => ({ wallet: p.owner, amount: Number(p.raw) / 10 ** dec, usd: Number(p.raw) / 10 ** dec * usd, unit: 'quote', kind: 'lotto', round, pool: l.pool, symbol: l.symbol, quoteTicker: l.quoteTicker, signature: p.signature, at: now })));
      save({ pendingRaw: carryRaw.toString(), emptyRounds: 0, lastRunAt: now, rounds: round, lastWinners: paid.map(p => p.owner), lastPrizeRaw: pending.toString(), paidLottoRaw: (BigInt(ps.paidLottoRaw || '0') + paidRaw).toString() });
      return { mode, action: 'lotto-paid', winners: paid.map(p => p.owner), quote: Number(paidRaw) / 10 ** dec, participants: draw.participants, round };
    }
    const lamports = await toSol(l, pending, platform) + BigInt(ps.carryLamports || '0'); if (lamports <= 0n) throw new Error('conversion produced no SOL');
    const each = lamports / n; const recipients = draw.winners.map((w, i) => ({ owner: w.owner, lamports: i === draw.winners.length - 1 ? lamports - each * (n - 1n) : each, tickets: w.tickets }));
    const { paid, carried } = await payLamports(recipients, platform); const paidLamports = paid.reduce((a, r) => a + r.lamports, 0n); const carryLamports = carried.reduce((a, r) => a + r.lamports, 0n);
    recordPayout({ ...baseLedger(l, mode), kind: 'lotto', amount: Number(pending) / 10 ** dec, sol: Number(paidLamports) / LAMPORTS_PER_SOL, solUsd: await jupiterUsdPrice(SOL_MINT_ADDRESS).catch(() => 0), round, blockhash, seed: draw.seed, participants: draw.participants, totalTickets: draw.totalTickets, winners: paid.map(p => ({ wallet: p.owner, sol: Number(p.lamports) / LAMPORTS_PER_SOL, tickets: p.tickets, signature: p.signature })), payInQuote: false, claimed: 0, signature: paid[0]?.signature, at: now });
    recordWalletPayouts(paid.map(p => ({ wallet: p.owner, amount: Number(p.lamports) / LAMPORTS_PER_SOL, usd: Number(p.lamports) / LAMPORTS_PER_SOL * (solUsdNow || 0), unit: 'sol', kind: 'lotto', round, pool: l.pool, symbol: l.symbol, quoteTicker: 'SOL', signature: p.signature, at: now })));
    save({ pendingRaw: '0', carryLamports: carryLamports.toString(), emptyRounds: 0, lastRunAt: now, rounds: round, lastWinners: paid.map(p => p.owner), lastPrizeLamports: lamports.toString(), paidLottoLamports: (BigInt(ps.paidLottoLamports || '0') + paidLamports).toString() });
    return { mode, action: 'lotto-paid', winners: paid.map(p => p.owner), sol: Number(paidLamports) / LAMPORTS_PER_SOL, participants: draw.participants, round };
  }
  return { mode, action: 'unknown' };
}
/** Daily Jackpot: once per UTC day (first keeper tick after JACKPOT_UTC_HOUR) one holder wins the whole rolled-over jackpot.
 *  Same √-weighted, blockhash-seeded draw as SuperLotto with a single winner. Rolls over if it's under $1 or no holders. */
async function maybeDrawJackpot(...args) { if (routingFrozen()) return null; return maybeDrawJackpotInner(...args); }
/** Jackpot rows the ledger holds for one UTC day. Pure. */
export function jackpotsPaidOn(rows, day) { return (rows || []).filter(r => r.kind === 'jackpot' && Number(r.day) === Number(day) && Number(r.amount) > 0); }
/** The ledger is append-only and lives on the disk: it survives restarts, deploys and any loss or rollback of the module state, so IT decides whether a day's jackpot was
 *  paid. When it shows a jackpot for `today` that the state does not know about, the state was lost: return the patch that makes it true again (null when it already
 *  is). The pot is only reduced when the day flag is wrong, i.e. when that payment was never taken out of it. Pure. */
export function reconcileJackpot(ps, rowsToday, today, dec, ledgerCount = 0) {
  if (!rowsToday?.length) return null; const last = rowsToday.reduce((a, b) => (Number(b.at || 0) >= Number(a.at || 0) ? b : a)); const known = Number(ps.jackpotDay || 0) === Number(today); const count = Math.max(Number(ps.jackpotsPaid || 0), Number(ledgerCount || 0));
  if (known && count === Number(ps.jackpotsPaid || 0)) return null;
  const patch = { jackpotDay: Number(today), jackpotsPaid: count, lastJackpot: { wallet: last.winners?.[0]?.wallet || '', amount: Number(last.paidQuote ?? last.sol ?? last.amount ?? 0), usd: Number(last.usd || 0) || Number(last.amount || 0) * Number(last.quoteUsd || 0), at: Number(last.at || 0), signature: last.signature || '' } };
  if (!known) { const paidRaw = rowsToday.reduce((n, r) => n + BigInt(Math.round(Number(r.amount || 0) * 10 ** dec)), 0n); const pot = BigInt(ps.jackpotRaw || '0'); patch.jackpotRaw = (pot > paidRaw ? pot - paidRaw : 0n).toString(); }
  return patch;
}
export const _maybeDrawJackpotForTest = (...a) => maybeDrawJackpotInner(...a);
const drawingJackpot = new Set(); /* one draw per pool per day at a time in this process: the keeper and a "Claim now" / admin round can overlap */
async function maybeDrawJackpotInner(l, ps, { now, dec, usd, platform, conn, creatorAnchor, cfg, save }) {
  const today = jackpotDayFor(l, now); if (Number(ps.jackpotDay || 0) === today) return null; // already drawn (or checked) today (ui.236: the coin's own draw hour)
  { const rows = payoutsForPool(l.pool, { limit: 500, kinds: ['jackpot'] }); const mine = jackpotsPaidOn(rows, today); if (mine.length) { const fix = reconcileJackpot(ps, mine, today, dec, rows.length); if (fix) save(fix); return { action: 'jackpot-already-paid', jackpotUsd: 0, payments: mine.length }; } }
  const lock = `${l.pool}:${today}`; if (drawingJackpot.has(lock)) return null; drawingJackpot.add(lock); try { return await drawJackpotOnce(l, ps, { now, today, dec, usd, platform, conn, creatorAnchor, cfg, save }); } finally { drawingJackpot.delete(lock); }
}
/** What the keeper wallet holds of a coin's pair token, raw (native SOL for a SOL pair). 0n when the account cannot be read. */
export async function pairBalanceRaw(l, owner) {
  const conn = solanaConnection(); const program = await programOf(l.quoteMint); const ata = getAssociatedTokenAddressSync(new PublicKey(l.quoteMint), owner, false, program);
  const inAta = (await getAccount(conn, ata, 'confirmed', program).catch(() => ({ amount: 0n }))).amount;
  if (l.quoteMint === SOL_MINT_ADDRESS) return BigInt(await conn.getBalance(owner).catch(() => 0)) + inAta; /* native + still wrapped (claims land wrapped, payQuote unwraps first) */
  return inAta;
}
/** The reason a jackpot draw ended without a payment, kept on the state (ui.133) so the coin page and jackpot:draw can say it: until now a failed
 *  draw left no trace when the round had nothing else to say, and a wallet short of the pair token burned the day and waited for the next. Pure. */
export const jackpotTryPatch = (now, today, action, reason, extra = {}) => ({ jackpotTry: { at: now, day: today, action, reason: String(reason || '').slice(0, 160), ...extra } });
async function drawJackpotOnce(l, ps, { now, today, dec, usd, platform, conn, creatorAnchor, cfg, save }) {
  const jackpotRaw = BigInt(ps.jackpotRaw || '0'); const jackpotUsd = Number(jackpotRaw) / 10 ** dec * usd;
  if (jackpotUsd < 1) { save({ jackpotDay: today, ...jackpotTryPatch(now, today, 'jackpot-rollover', `pot $${jackpotUsd.toFixed(2)} under $1`) }); return { action: 'jackpot-rollover', jackpotUsd }; }
  /* 🎰 ui.236, rollover odds: on a coin launched with them, the day's draw has an N% chance of NOT happening, verifiably (the same
   * finalized-blockhash seeding as the draw itself), and the whole pot carries into tomorrow. Progressive-lottery psychology:
   * some days the jackpot doubles instead of dropping, and everyone sees the seed that decided it. */
  const rollPct = jackpotRollFor(l);
  if (rollPct > 0) {
    const { blockhash: rollHash } = await conn.getLatestBlockhash('finalized');
    const roll = Number(BigInt('0x' + createHash('sha256').update(`${rollHash}:${l.pool}:roll:${today}`).digest('hex')) % 100n);
    if (roll < rollPct) {
      save({ jackpotDay: today, ...jackpotTryPatch(now, today, 'jackpot-rolled-over', `the ${rollPct}% rollover hit (roll ${roll} of 100): the pot carries into tomorrow`, { blockhash: rollHash }) });
      recordPayout({ ...baseLedger(l, 'lotto'), kind: 'jackpot', day: today, amount: 0, claimed: 0, seed: rollHash, note: `🎰 rollover: the daily jackpot ($${jackpotUsd.toFixed(2)}) rolled into tomorrow (${rollPct}% odds, roll ${roll}, seed ${rollHash.slice(0, 8)}…)`, at: now });
      emit({ kind: 'jackpot', pool: l.pool, mint: l.mint, symbol: l.symbol, usd: 0, extra: { rolled: true, potUsd: jackpotUsd, roll, rollPct }, text: `🎰 ${l.symbol}: the daily jackpot ROLLED OVER - $${jackpotUsd.toFixed(2)} carries into tomorrow (${rollPct}% odds, seed published)` });
      return { action: 'jackpot-rolled-over', jackpotUsd, roll };
    }
  }
  // ui.133: the pot is an entry in the state; the tokens must be in the wallet. Short of them, the day is NOT burned: the next tick after the wallet is topped up pays.
  { const held = await pairBalanceRaw(l, platform.publicKey); if (held < jackpotRaw) { const reason = `wallet holds ${Number(held) / 10 ** dec} ${l.quoteTicker}, the pot is ${Number(jackpotRaw) / 10 ** dec}: send the difference to the keeper wallet and the next tick pays`; const same = ps.jackpotTry?.action === 'jackpot-short' && ps.jackpotTry.heldRaw === held.toString(); if (!same) save(jackpotTryPatch(now, today, 'jackpot-short', reason, { heldRaw: held.toString() })); return { action: 'jackpot-short', jackpotUsd, error: reason, quiet: same }; } }
  const holders = (await holdersOf(l.mint, excludedFor(l, platform))).slice(0, 5000); if (!holders.length) { save({ jackpotDay: today, ...jackpotTryPatch(now, today, 'jackpot-rollover', 'no holders to draw from') }); return { action: 'jackpot-rollover', jackpotUsd }; }
  const { blockhash } = await conn.getLatestBlockhash('finalized'); const draw = drawWinners(holders, { blockhash, pool: l.pool, round: today, n: 1, model: ticketModelFor(l) }); const winner = draw.winners[0];
  let paidRaw = 0n, sig = '', unit = 'quote', amountUi = 0, carriedWhy = '';
  save({ jackpotDay: today }); /* AT MOST ONCE. Everything above can fail and be retried next tick; from here money may leave, and a send that reports an error can still have landed. If the payment below throws, today's draw is over and the pot rolls into tomorrow's: a day late is recoverable, paid twice is not */
  try {
    if (cfg.payInQuote) { const { paid, carried } = await payQuote(l, [{ owner: winner.owner, raw: jackpotRaw }], platform, { forceAta: true }); paidRaw = paid.reduce((a, r) => a + r.raw, 0n); sig = paid[0]?.signature || ''; amountUi = Number(paidRaw) / 10 ** dec; carriedWhy = carried[0]?.reason || ''; }
    else if (l.quoteMint === EMBER_MINT && neverSellEmber()) { const { paid, carried } = await payQuote(l, [{ owner: winner.owner, raw: jackpotRaw }], platform, { forceAta: true }); paidRaw = paid.length ? jackpotRaw : 0n; sig = paid[0]?.signature || ''; unit = 'quote'; carriedWhy = carried[0]?.reason || ''; }
    else { const lamports = await toSol(l, jackpotRaw, platform); const { paid, carried } = await payLamports([{ owner: winner.owner, lamports }], platform); paidRaw = paid.length ? jackpotRaw : 0n; sig = paid[0]?.signature || ''; unit = 'sol'; amountUi = Number(paid.reduce((a, r) => a + r.lamports, 0n)) / LAMPORTS_PER_SOL; carriedWhy = carried[0]?.reason || ''; }
  } catch (e) { save(jackpotTryPatch(now, today, 'jackpot-failed', String(e?.message || e), { winner: winner.owner })); throw e; }
  if (paidRaw === 0n) { save({ jackpotDay: today, ...jackpotTryPatch(now, today, 'jackpot-carried', carriedWhy || 'the payment was not made', { winner: winner.owner }) }); return { action: 'jackpot-carried', jackpotUsd, error: carriedWhy }; }
  recordPayout({ ...baseLedger(l, 'lotto'), kind: 'jackpot', amount: Number(jackpotRaw) / 10 ** dec, paidQuote: unit === 'quote' ? amountUi : undefined, sol: unit === 'sol' ? amountUi : undefined, day: today, blockhash, seed: draw.seed, participants: draw.participants, totalTickets: draw.totalTickets, winners: [{ wallet: winner.owner, amount: amountUi, tickets: winner.tickets, signature: sig }], payInQuote: unit === 'quote', claimed: 0, signature: sig, at: now });
  recordWalletPayouts([{ wallet: winner.owner, amount: amountUi, usd: unit === 'quote' ? amountUi * usd : jackpotUsd, unit, kind: 'jackpot', round: today, pool: l.pool, symbol: l.symbol, quoteTicker: unit === 'sol' ? 'SOL' : l.quoteTicker, signature: sig, at: now }]);
  save({ jackpotRaw: '0', jackpotDay: today, lastJackpot: { wallet: winner.owner, amount: amountUi, usd: jackpotUsd, at: now, signature: sig }, jackpotsPaid: Number(ps.jackpotsPaid || 0) + 1, jackpotTry: null });
  emit({ kind: 'jackpot', pool: l.pool, mint: l.mint, symbol: l.symbol, wallet: winner.owner, usd: jackpotUsd });
  return { action: 'jackpot-paid', winner: winner.owner, jackpotUsd, signature: sig };
}
/** ui.133: the operator's look at a coin's Daily Jackpot, and the draw on demand. Read-only by default: the pot, the day flag, the last payment and the last
 *  failed try, what the keeper wallet holds of the pair token against everything it owes in that token, the holders and the wallet today's seed would
 *  pick. With `go` it draws NOW, today's flag or not (the ledger still refuses a second payment for the same day), and pays exactly as the keeper does. */
export async function drawJackpotNow(l, { go = false, log = () => {} } = {}) {
  const platform = platformKeypair(); const conn = solanaConnection(); const dec = l.quoteDecimals || 9; const usd = await jupiterUsdPrice(l.quoteMint).catch(() => 0);
  const now = Math.floor(Date.now() / 1000); const today = utcDay(now); const state = readModeState(); const ps = state[l.pool] || { pendingRaw: '0' }; const save = makeSave(state, l.pool, ps, !go);
  const jackpotRaw = BigInt(ps.jackpotRaw || '0'); const jackpotUsd = Number(jackpotRaw) / 10 ** dec * usd;
  const rows = payoutsForPool(l.pool, { limit: 500, kinds: ['jackpot'] }); const paidToday = jackpotsPaidOn(rows, today);
  const held = await pairBalanceRaw(l, platform.publicKey); let owedRaw = 0n; try { const K = await import('./keeper.mjs'); owedRaw = await K.obligationsRaw(l.quoteMint, dec); } catch {}
  const holders = jackpotUsd >= 1 ? (await holdersOf(l.mint, excludedFor(l, platform)).catch(() => [])).slice(0, 5000) : [];
  let preview = null; if (holders.length) { const { blockhash } = await conn.getLatestBlockhash('finalized'); const d = drawWinners(holders, { blockhash, pool: l.pool, round: today, n: 1 }); preview = { wallet: d.winners[0].owner, tickets: d.winners[0].tickets, totalTickets: d.totalTickets, blockhash }; }
  const view = { symbol: l.symbol, pool: l.pool, ticker: l.quoteTicker, dec, usd, today, jackpotRaw: jackpotRaw.toString(), jackpotUsd, jackpotDay: Number(ps.jackpotDay || 0), drawnToday: Number(ps.jackpotDay || 0) === today, paidToday: paidToday.length, lastJackpot: ps.lastJackpot || null, jackpotTry: ps.jackpotTry || null, heldRaw: held.toString(), owedRaw: owedRaw.toString(), short: held < jackpotRaw, holders: holders.length, preview, paused: Boolean(l.paused), custody: Boolean(l.custody), frozen: routingFrozen() };
  if (!go) return { ...view, action: 'preview' };
  if (view.frozen) return { ...view, action: 'routing-frozen', error: 'the emergency freeze is on: nothing is paid while it holds' };
  if (paidToday.length) return { ...view, action: 'jackpot-already-paid' };
  if (jackpotUsd < 1) return { ...view, action: 'nothing-to-draw' };
  const cfg = normalizeMode({ mode: 'lotto', creatorWallet: l.creatorWallet, payInQuote: l.quoteMint === EMBER_MINT && neverSellEmber() ? true : l.payInQuote, mint: l.mint });
  ps.jackpotDay = 0; /* the operator's call: today's flag (a failed try) does not stand in the way; the ledger check above already refused a second payment */
  const r = await drawJackpotOnce(l, ps, { now, today, dec, usd, platform, conn, creatorAnchor: l.creatorWallet, cfg, save }); log(`${l.symbol}: ${r.action}${r.winner ? ` → ${r.winner}` : ''}${r.error ? ` · ${r.error}` : ''}${r.signature ? ` · ${r.signature}` : ''}`);
  return { ...view, ...r };
}
let TOLLMOD = null; import('./toll.mjs').then(m => { TOLLMOD = m; }).catch(() => {}); /* ui.257: toll.mjs imports this file, so it is loaded lazily */
let PAPERMOD = null; import('./paper-mill.mjs').then(m => { PAPERMOD = m; }).catch(() => {}); /* 🏭 ui.259: paper-mill.mjs imports this file too */
const paperReadySync = () => (PAPERMOD ? PAPERMOD.paperReady() : { ready: false, enabled: false });
const paperViewSync = l => (PAPERMOD ? PAPERMOD.paperView(l) : null);
let YOLOMOD = null; import('./yolo-mill.mjs').then(m => { YOLOMOD = m; }).catch(() => {}); /* ui.271: yolo-mill.mjs imports this file too */
let FRIENDSMOD = null; import('./friends.mjs').then(m => { FRIENDSMOD = m; }).catch(() => {}); /* 👾 ui.314: friends.mjs imports this file too */
const friendsReadySync = () => (FRIENDSMOD ? FRIENDSMOD.friendsReady() : { enabled: false });
const friendsViewSync = l => (FRIENDSMOD ? FRIENDSMOD.friendsView(l) : null);
const JUPUSD_MINT_ADDR = 'JuprjznTrTSp2UFa3ZBUFgwdAmtZCq4MQCwysN55USD';
const yoloReadySync = () => (YOLOMOD ? YOLOMOD.yoloReady() : { ready: false, enabled: false });
const yoloViewSync = l => (YOLOMOD ? YOLOMOD.yoloView(l) : null);
let FORUMMOD = null; import('./forum.mjs').then(m => { FORUMMOD = m; }).catch(() => {}); /* 🏛 ui.270: Campfire, read for the Floor's live standings */
/** 🏛 ui.270: the Floor ticket: today's standings from Campfire, the referral day bucket and the calls (no RPC; holdings weigh in at the close). */
function floorViewSync(l, s, now = Math.floor(Date.now() / 1000)) {
  const live = FL.liveWindow(now); const mode = String(l.mode || ''); const items = (mode === 'earnings' || mode === 'billboard') && FORUMMOD ? FORUMMOD.cashtagActivity(l.symbol, live.from, live.to) : [];
  const refs = mode === 'roadshow' ? REF.dayReferrals(l.pool, live.to) : []; const calls = mode === 'target' ? FL.callsFor(l.pool, live.to) : [];
  return FL.floorView(l, s, { now, items, posts: items.filter(i => i.kind === 'post'), refs, calls });
}
/** 🧩 ui.279: the Tessera ticket: today's standings from Campfire and the trade store (no RPC; holdings weigh in at the close). */
function tesseraViewSync(l, s, now = Math.floor(Date.now() / 1000)) {
  const live = TS.liveWindow(now); const mode = String(l.mode || ''); const items = mode !== 'mosaic' && FORUMMOD ? FORUMMOD.cashtagActivity(l.symbol, live.from, live.to) : [];
  const trades = mode === 'mosaic' ? tradesBetween(l.pool, live.from + 1, live.to) : []; let usd = 0; try { usd = Number(s?.lastUsd || 0) || lastUsd.get(l.pool) || 0; } catch {}
  let excluded; try { excluded = excludedFor(l, platformKeypair()); } catch { excluded = new Set([l.creatorWallet, ...PROGRAM_AUTHORITIES, ...(l.splits || []).map(x => x.wallet)]); } /* a read-only server has no platform key */
  return TS.tesseraView(l, s, { now, items, trades, usd, excluded });
}
const tollViewSync = l => (TOLLMOD ? TOLLMOD.tollView(l) : null);
/** 🧧🌑 How many of a sealed coin's holders are in the Ring, for the coin page. A holder scan and a registry read, so at most once per SEALED_CENSUS_S per coin
 *  (default 10 minutes) and never two at once for the same coin; a round that is being planned refreshes the same number for free. */
const censusBusy = new Map(); const SEALED_CENSUS_S = Math.max(60, Number(process.env.SOLANA_SEALED_CENSUS_S || 600));
/** SOL an operator took back out of a coin's Ring vault (sealed.mjs drainVault) is still owed to that coin: it joins the carry its next round paid in SOL starts
 *  from (a sealed round, Holder rewards in SOL, SuperLotto). Booked once per withdrawal signature, however often it is called. Returns false when already booked. */
export function creditSealedDrain(pool, signature, lamports) {
  const st = readModeState(); const ps = st[pool] || {}; const sig = String(signature || ''); if (!sig) throw new Error('creditSealedDrain needs the withdrawal signature'); if ((ps.sealedDrains || []).includes(sig)) return false;
  st[pool] = { ...ps, carryLamports: (BigInt(ps.carryLamports || '0') + BigInt(lamports)).toString(), sealedDrains: [...(ps.sealedDrains || []).slice(-19), sig] }; writeModeState(st); return true;
}
export async function sealedCensus(l, { force = false } = {}) {
  const S = await import('./sealed.mjs'); if (!l || !isSealedMode(l.mode) || !RINGS.enabled) return S.lastRingCount(l?.pool) || null;
  const last = S.lastRingCount(l.pool); if (!force && last && Math.floor(Date.now() / 1000) - last.at < SEALED_CENSUS_S) return last;
  if (censusBusy.has(l.pool)) return censusBusy.get(l.pool);
  const job = (async () => { try { const platform = platformKeypair(); return await S.ringCensus(l, await holdersOf(l.mint, excludedFor(l, platform))); } catch { return last || null; } finally { censusBusy.delete(l.pool); } })();
  censusBusy.set(l.pool, job); return job;
}
/** Public per-pool module stats, incl. the next scheduled run so the UI can count down. */
export function modeStats(pool, mode = 'keep', l = null) {
  if (!l) { try { l = listLaunchesAll().find(x => x.pool === pool) || null; } catch {} } if (l && mode === 'keep' && l.mode) mode = l.mode;
  const m = MODES[mode === 'prize' ? 'lotto' : mode] ? (mode === 'prize' ? 'lotto' : mode) : 'keep'; const s = readModeState()[pool] || {}; const p = modeParams(l, m); const intervalS = safeIntervalMin(p.intervalMin, m) * 60;
  const lastRunAt = Number(s.lastRunAt || 0); const now = Math.floor(Date.now() / 1000);
  const slot = Math.floor(now / intervalS); const nextRunAt = m === 'ipobell' || FL.isFloorMode(m) || TS.isTesseraMode(m) ? (lastRunAt >= NY.lastClose(now) ? NY.nextClose(now) : now) : !lastRunAt || Math.floor(lastRunAt / intervalS) === slot ? (slot + 1) * intervalS : now; // visited this slot → next boundary; an older slot means a round is due (keeper fires within a minute)
  const overdueS = lastRunAt && now - lastRunAt > intervalS * 2 + 600 ? now - lastRunAt : 0;
  let veil = null, ghost = null; if (m === 'veil' && l) { try { veil = veilViewSync(l); } catch {} } if ((m === 'ghost' || m === 'veil') && l) { try { ghost = ghostStatsSync(); } catch {} } /* ui.187 */
  let toll = null; if (l && MODES[m]?.toll) { try { toll = tollViewSync(l); } catch {} } /* ui.257 */
  let paper = null; if (l && m === 'paper') { try { paper = paperViewSync(l); } catch {} } /* 🏭 ui.259 */
  const bellNext = m === 'ipobell' || FL.isFloorMode(m) || TS.isTesseraMode(m) ? { nextRunAt: NY.nextClose(now), lastClose: NY.lastClose(now), open: NY.nyOpen(now) } : null;
  let yolo = null; if (l && m === 'yolo') { try { yolo = yoloViewSync(l); } catch {} } /* ui.271 */
  let friends = null; if (l && m === 'friends') { try { friends = friendsViewSync(l); } catch {} } /* 👾 ui.314 */
  let floor = null; if (l && FL.isFloorMode(m)) { try { floor = floorViewSync(l, s, now); } catch {} } /* 🏛 ui.270 */
  let tessera = null; if (l && TS.isTesseraMode(m)) { try { tessera = tesseraViewSync(l, s, now); } catch {} } /* 🧩 ui.279 */
  return { mode: m, ...(veil ? { veil } : {}), ...(ghost ? { ghost } : {}), ...(toll ? { toll } : {}), ...(paper ? { paper } : {}), ...(yolo ? { yolo } : {}), ...(friends ? { friends } : {}), ...(floor ? { floor } : {}), ...(tessera ? { tessera } : {}), ...(bellNext ? { bell: bellNext } : {}), ...(m === 'deep' ? { deepPs: { deepZappedUsd: s.deepZappedUsd, deepZaps: s.deepZaps, deepRewardsUsd: s.deepRewardsUsd, lastRunAt: s.lastRunAt, lastUsd: s.lastUsd, lastError: s.lastError } } : {}), recovery: /^(1|true|yes)$/i.test(String(process.env.SOLANA_RECOVERY_MODE || '')) && !/^platform$/i.test(String(process.env.SOLANA_RECOVERY_SHARE || '')), frozenUntil: routingFrozen() ? ROUTING_FREEZE_UNTIL() : 0, ...(m === 'perp' ? { perp: perpView(pool) } : {}), ...(m === 'gacha' ? { gacha: gachaViewSync(l, s) } : {}), ...(l?.custody ? { custody: { since: Number(l.custody.at || 0), reason: String(l.custody.reason || ''), usd: Number(s.custodyUsd || 0), rounds: Number(s.custodyRounds || 0), lastAt: Number(s.custodyLastAt || 0) } } : {}), ...(m === 'predict' ? { predict: predictSummary(pool, { parkedRaw: s.parkedRaw || '0', quoteUsd: Number(s.lastUsd || lastUsd.get(pool) || 0), quoteDecimals: l?.quoteDecimals || 9 }) } : {}), ...(m === 'xmoney' && l ? { xmoney: xmoneyView(l) } : {}), ...(m === 'fomo' && l?.fomoWallet ? { fomo: { handle: String(l.fomoHandle || ''), wallet: String(l.fomoWallet), flame: Boolean(l.fomoFlame), paidRaw: String(l.fomoFlame ? s.paidHoldersRaw || '0' : s.paidRaw || '0'), rounds: Number(s.rounds || 0) } } : {}), ...(m === 'basket' ? { basket: { assets: Array.isArray(l?.basketAssets) ? l.basketAssets.length : 0, holdersBps: BASKET_HOLDERS_BPS, bonusPct: Number(process.env.SOLANA_BASKET_BONUS_PCT ?? 25) || 0, minHoldTokens: BASKET_MIN_HOLD, spentRaw: s.basketSpentRaw || '0', pushed: Number(s.basketPushed || 0), lastUsd: Number(s.lastUsd || 0), ...(() => { const e = basketEarmark(pool); return { boostUsd: e.usd, boostAssets: e.assets, boostAt: e.at }; })() } } : {}), ...(m === 'vault' ? { vault: { hit: Number(s.vaultHit || 0), caps: l?.vaultCaps || [2, 5, 10], graduateUsd: Number(l?.graduateUsd || 35_000), deadline: Number(s.vaultDeadline || 0), expiredAt: Number(s.vaultExpiredAt || 0), releasedRaw: s.vaultReleasedRaw || '0' } } : {}), ...(isSealedMode(m) ? { sealed: (() => { try { const v = sealedView(pool, { limit: 1 }); return { rounds: v.rounds, envelopes: v.envelopes, sol: v.sol, usd: v.usd, unsealed: v.unsealed, publicRounds: v.publicRounds, minSet: v.minSet, ring: v.ring, open: v.open ? { round: v.open.round, status: v.open.status } : null, sealDays: normalizeSealDays(l?.sealDays), live: RINGS.enabled }; } catch { return null; } })() } : {}), ...(isProMode(m) ? { pro: (() => { try { return { ...proSummary(s.pro, m, { now, solUsd: Number(s.proSolUsd || 0) }), on: PRO.enabled, guardMin: PRO_POLICY.guard.windowS / 60, fallback: s.proFallback?.why ? { at: Number(s.proFallback.at || 0), why: String(s.proFallback.why) } : null }; } catch { return null; } })() } : {}), ...(m === 'diamond' ? { diamond: { tiers: s.tenureTiers || { '24h': 1.5, '72h': 2, '168h': 3 }, tracked: Object.keys(s.tenure || {}).length } } : {}), lastError: s.lastError || '', lastErrorAt: Number(s.lastErrorAt || 0), overdueS, intervalMin: p.intervalMin, minRoundUsd: p.minUsd, maxRecipients: p.maxRecipients, pendingRaw: s.pendingRaw || '0', carryLamports: s.carryLamports || '0', emptyRounds: Number(s.emptyRounds || 0), lastRunAt, nextRunAt, burnedRaw: s.burnedRaw || '0', paidRaw: s.paidRaw || '0', paidHoldersRaw: s.paidHoldersRaw || '0', paidHoldersLamports: s.paidHoldersLamports || '0', paidLottoRaw: s.paidLottoRaw || '0', paidLottoLamports: s.paidLottoLamports || '0', lastWinners: s.lastWinners || [], lastPrizeRaw: s.lastPrizeRaw || '0', lastPrizeLamports: s.lastPrizeLamports || '0', lastRecipients: Number(s.lastRecipients || 0), lastEligible: Number(s.lastEligible || 0), lastCarried: Number(s.lastCarried || 0), owedWallets: Number(s.owedWallets || 0), payMinUsd: l ? minPayUsdFor(l.payMint && l.payMint !== l.quoteMint ? l.payMint : l.quoteMint) : 0, heldWallets: Object.values(s.owedWhy || {}).filter(w => /^under-floor/.test(String(w?.reason || ''))).length, rounds: Number(s.rounds || 0), /* ui.178: the per-wallet floor and how many wallets are held under it */ ...(m === 'dip' ? { high24h: Math.max(0, ...(s.priceLog || []).filter(p => p.t >= now - 86400).map(p => p.p)), lastBuyAt: Number(s.lastBuyAt || 0), buys: Number(s.buys || 0), firstPendingAt: Number(s.firstPendingAt || 0) } : {}), ...(m === 'bounty' ? { paidBountyRaw: s.paidBountyRaw || '0' } : {}), ...(m === 'lotto' ? { jackpotRaw: s.jackpotRaw || '0', jackpotDay: Number(s.jackpotDay || 0), nextJackpotAt: (jackpotDayFor(l, now) + 1) * 86400 + jackpotHourFor(l) * 3600, lastJackpot: s.lastJackpot || null, jackpotTry: s.jackpotTry || null, jackpotsPaid: Number(s.jackpotsPaid || 0), jackpotBps: jackpotBpsFor(l), jackpotHour: jackpotHourFor(l), jackpotRoll: jackpotRollFor(l), tickets: ticketModelFor(l) } : {}) };
}
export { listLaunches };
