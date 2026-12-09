import { emergencyEnabled, assertLegacyMoneyPath } from './emergency-policy.mjs';
// Council - holders can change a coin's fee module by vote. "Set once, runs forever" protects communities from creators; the
// Council lets the community itself decide, on the record.
//   propose: the on-chain creator, or a holder with ≥ PROPOSE_MIN_PCT of supply. One open proposal per coin.
//   vote:    signed message (no gas). Weight = balance at CLOSE, so a bag must still be held when the window ends.
//   pass:    votes ≥ QUORUM_PCT of circulating supply AND yes > 50% by weight. Applied at the next keeper tick.
//   limits:  one change per coin per COOLDOWN days (3 since ui.72); the tax is on-chain and cannot change (lotto only on 3% coins).
//   ui.72:   fomode👀 coins vote too: leave fomode for any module, change the trader (fomoTrader), send the fees to the holders or back to
//            the trader (fomoFees). Every proposal can carry a reason; the proposer can withdraw it while nobody else has voted.
import fs from 'node:fs';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import nacl from 'tweetnacl';
import bs58 from 'bs58';
import { PublicKey } from '@solana/web3.js';
import { coinState as perpCoin, exposure as perpExposure, moduleChangeBlocked, unwindMode } from './perp.mjs';
import { TOKEN_PROGRAM_ID, TOKEN_2022_PROGRAM_ID, getAssociatedTokenAddressSync } from '@solana/spl-token';
import { solanaConnection, listLaunches, saveLaunches, platformPubkey, dbcClient, invalidateMarkets, SOLANA_ECON } from './dbc.mjs';
import { validateSplits } from './policy.mjs';
import { dlmmModeRule } from './pro-core.mjs'; /* 🟣 what a coin in a DLMM Pro launch pool cannot be voted into */
import { recordPayout } from './ledger.mjs';
import { readJsonSafe, atomicWrite } from './fsutil.mjs';
import { emit } from './events.mjs';
import { isFloorMode } from './floor.mjs'; import { isTesseraMode } from './tessera.mjs'; /* 🏛🧩 ui.279: the Floor and the Tessera modules are fixed at launch */
import { BASKET_QUOTES, normalizeBasket, assertBasketAssetsTransferable, assertBasketAssetsTradable, tickerOf } from './basket.mjs';
import { emberPairRule, MODES as MODES_TABLE } from './modes.mjs';
import { normHandle as normXHandle, isHandle as isXHandle } from './xid.mjs';
import { PREDICT as PREDICT_CFG, setCategory as setPredictCategory } from './predict.mjs';

export const COUNCIL = { windowHours: Number(process.env.SOLANA_COUNCIL_WINDOW_HOURS || 24), quorumPct: Number(process.env.SOLANA_COUNCIL_QUORUM_PCT || 10), proposeMinPct: Number(process.env.SOLANA_COUNCIL_PROPOSE_MIN_PCT || 0.5), cooldownDays: Number(process.env.SOLANA_COUNCIL_COOLDOWN_DAYS || 3) };
const MODES = ['keep', 'holders', 'burn', 'lotto', 'split', 'dip', 'bounty', 'lp', 'deep', 'booster', 'sister', 'diamond', 'vault', 'basket', 'predict', 'xmoney', 'ghost', 'veil']; /* ui.187 👻🕶️: votable; a switch into Veil takes $10 notes */ /* every module except Conviction: 'perp' needs market/side/leverage, so a Council can switch AWAY from it, not into it. Stock Basket can be voted in (SOL/USDC pairs only, with a picked basket) and a basket coin can vote its basket changed. Keep in step with MODES in src/components/Council.tsx (a check enforces it) */
export const COUNCIL_MODES = MODES;
/** Proposal types beyond a module switch. `emergency` types close in 6 h with a 15% quorum and have no cooldown. */
export const TYPES = { module: { hours: COUNCIL.windowHours, quorumPct: COUNCIL.quorumPct, cooldownDays: COUNCIL.cooldownDays }, creator: { hours: 6, quorumPct: 15, cooldownDays: 0, emergency: true }, pause: { hours: 6, quorumPct: 15, cooldownDays: 0, emergency: true }, resume: { hours: 6, quorumPct: 15, cooldownDays: 0, emergency: true }, meta: { hours: 24, quorumPct: 10, cooldownDays: 1 }, fomoTrader: { hours: COUNCIL.windowHours, quorumPct: COUNCIL.quorumPct, cooldownDays: COUNCIL.cooldownDays, fomo: true }, fomoFees: { hours: COUNCIL.windowHours, quorumPct: COUNCIL.quorumPct, cooldownDays: COUNCIL.cooldownDays, fomo: true }, xHandle: { hours: COUNCIL.windowHours, quorumPct: COUNCIL.quorumPct, cooldownDays: COUNCIL.cooldownDays }, perpFlip: { hours: COUNCIL.windowHours, quorumPct: COUNCIL.quorumPct, cooldownDays: 3 } /* 🎯 ui.236 The Flip */, custody: { hours: 0, quorumPct: 0, cooldownDays: 0, admin: true } }; /* 🛟 custody (ui.104): admin only, never a community proposal; a CTO vote ends it */
export const REASON_MAX = 280; const cleanReason = r => String(r || '').replace(/\s+/g, ' ').trim().slice(0, REASON_MAX);
const FOMO_HANDLE_RE = /^[A-Za-z0-9_]{1,30}$/; const normHandle = h => String(h || '').trim().replace(/^@/, '');
const file = () => path.resolve(process.env.SOLANA_COUNCIL_FILE || path.join(path.dirname(path.resolve(process.env.SOLANA_LAUNCHES_FILE || '.data/solana-launches.json')), 'solana-council.json'));
let state = null, mtime = 0;
function load() { let m = 0; try { m = fs.statSync(file()).mtimeMs; } catch {} if (!state || (m && m !== mtime)) { state = readJsonSafe(file(), null) || { pools: {}, nonces: {} }; mtime = m; } return state; }
function save() { atomicWrite(file(), JSON.stringify(state)); try { mtime = fs.statSync(file()).mtimeMs; } catch {} }
const now = () => Math.floor(Date.now() / 1000);

/** Balance of `wallet` in `mint`, ui units (both token programs). */
export async function balanceOf(mint, wallet, decimals = SOLANA_ECON.baseDecimals) {
  const conn = solanaConnection(); let raw = 0n;
  for (const programId of [TOKEN_PROGRAM_ID, TOKEN_2022_PROGRAM_ID]) { try { const r = await conn.getParsedTokenAccountsByOwner(new PublicKey(wallet), { mint: new PublicKey(mint), programId }); for (const a of r.value) raw += BigInt(a.account.data.parsed?.info?.tokenAmount?.amount || 0); } catch {} }
  return Number(raw) / 10 ** decimals;
}
/** Circulating supply ≈ total − what still sits in the curve / DAMM vaults (read from chain). */
export async function circulatingOf(l) {
  const conn = solanaConnection(); const total = SOLANA_ECON.totalSupply; let inPools = 0;
  if (l.engine === 'dlmm') { /* 🟣 a coin in a DLMM Pro launch pool: what sits in the pool's own coin account (the curve's unsold coins, the reserve above the graduation price) and, until graduation, a reserved supply in its escrow. The curve program knows nothing of this pool: asked, it answers nothing, and the quorum would be counted against the whole supply. */
    const held = async account => { try { return Number((await conn.getTokenAccountBalance(new PublicKey(account), 'confirmed')).value.uiAmount || 0); } catch { return 0; } };
    if (l.dlmm?.reserveX) inPools += await held(l.dlmm.reserveX);
    if (l.dlmm?.escrow) { try { const program = String(l.baseProgram?.toBase58?.() || l.baseProgram || '') === TOKEN_2022_PROGRAM_ID.toBase58() ? TOKEN_2022_PROGRAM_ID : TOKEN_PROGRAM_ID; inPools += await held(getAssociatedTokenAddressSync(new PublicKey(l.mint), new PublicKey(l.dlmm.escrow), true, program)); } catch {} } }
  else try { const st = await dbcClient().state.getPool(new PublicKey(l.pool)); const ps = st?.poolState || st; inPools += Number(ps?.baseReserve?.toString?.() || 0) / 10 ** SOLANA_ECON.baseDecimals; } catch {}
  return Math.max(total * 0.05, total - inPools);
}
export const messageFor = (kind, pool, wallet, nonce) => `Ember Council · ${kind} · pool ${pool} · wallet ${wallet} · nonce ${nonce}`;
function nonceFor(wallet) { const st = load(); const n = randomBytes(8).toString('hex'); st.nonces[wallet] = { nonce: n, at: now() }; save(); return n; }
function verify(kind, pool, wallet, signature, message) {
  const st = load(); const n = st.nonces[wallet]; if (!n || !message || message !== messageFor(kind, pool, wallet, n.nonce) || now() - n.at > 600) throw new Error('Signature challenge expired. Refresh and try again.');
  let ok = false; try { ok = nacl.sign.detached.verify(Buffer.from(message, 'utf8'), bs58.decode(signature), new PublicKey(wallet).toBytes()); } catch {} if (!ok) throw new Error('Signature did not verify.');
  delete st.nonces[wallet]; save();
}
export function normalizeChange(l, change, { admin = false } = {}) {
  const type = String(change?.type || 'module'); if (!TYPES[type]) throw new Error('Unknown proposal type.');
  if (type === 'creator') { const w = String(change.wallet || ''); try { new PublicKey(w); } catch { throw new Error('Bad wallet.'); } if (w === l.creatorWallet) throw new Error('That wallet is already the creator.'); let plat = ''; try { plat = platformPubkey().toBase58(); } catch {} if (plat && w === plat) throw new Error('Not the platform wallet.'); return { type, wallet: w }; }
  if (type === 'pause') { if (l.paused) throw new Error('Already paused.'); return { type }; }
  if (type === 'resume') { if (!l.paused) throw new Error('Not paused.'); return { type }; }
  // 🛟 custody (ui.104): the creator left. While on, the module side of every claim is booked to the platform treasury instead of being routed; the platform's
  // own share is unchanged. Ends by hand, or the moment a CTO passes (a `creator` change). `resetPay` (default) also puts a holders coin back on its pair token.
  if (type === 'custody') { const on = change.on !== false; if (on && l.custody) throw new Error('Already in custody.'); if (!on && !l.custody) throw new Error('Not in custody.');
    if (on) return { type, on, resetPay: change.resetPay !== false, reason: cleanReason(change.reason) };
    // release (ui.123): the coin continues where it was. The pay token custody reset comes back by itself when custody recorded it (prevPay); an
    // older custody row did not, so --pay-mint names it (the $EMBER mint for a coin that paid its holders in $EMBER).
    const payMint = change.payMint && change.payMint !== l.quoteMint ? String(change.payMint) : null; if (payMint) { try { new PublicKey(payMint); } catch { throw new Error('Bad pay token.'); } }
    return { type, on: false, restorePay: change.restorePay !== false, ...(payMint ? { payMint } : {}), reason: cleanReason(change.reason) }; }
  if (type === 'perpFlip') { /* 🎯 ui.236: holders turn the coin's conviction around; the keeper closes and reopens the other way */
    if (l.mode !== 'perp') throw new Error('The Flip is a Conviction vote: this coin does not run Conviction.');
    const side = String(change.side || '').toLowerCase(); if (!['long', 'short'].includes(side)) throw new Error('side must be long or short.');
    if (side === String(l.perpSide || 'long').toLowerCase()) throw new Error(`The conviction is already ${side.toUpperCase()}.`);
    return { type, side, market: String(l.perpMarket || '') }; }
  if (type === 'meta') { const clean = s => String(s || '').trim().slice(0, 300); const out = { type, website: clean(change.website), x: clean(change.x), telegram: clean(change.telegram), description: clean(change.description).slice(0, 600) }; for (const k of ['website', 'x', 'telegram']) if (out[k] && !/^https?:\/\//.test(out[k])) throw new Error(`${k} must be a full https:// link.`); return out; }
  // 👀 fomode (ui.72): the trader can be changed by vote (wallet from the directory, never typed), and the fees can go to the holders or back to the trader
  if (type === 'xHandle') { if (l.mode !== 'xmoney') throw new Error('Only an X Money coin has a handle to change.'); const X = normXHandle(change.handle); if (!isXHandle(X)) throw new Error('handle: an X handle, 1 to 15 letters, digits or _'); if (X === normXHandle(l.xHandle)) throw new Error(`@${X} is already paid by this coin.`); return { type, handle: X }; } /* 💵 ui.119 */
  if (type === 'fomoTrader') { if (l.mode !== 'fomo') throw new Error('Only a fomode👀 coin has a trader to change.'); const h = normHandle(change.handle); if (!FOMO_HANDLE_RE.test(h)) throw new Error('handle: the FOMO username, 1 to 30 letters, digits or _'); if (h.toLowerCase() === normHandle(l.fomoHandle).toLowerCase()) throw new Error(`@${h} is already the trader of this coin.`); return { type, handle: h }; }
  if (type === 'fomoFees') { if (l.mode !== 'fomo') throw new Error('Only a fomode👀 coin can route its fees this way.'); const holders = Boolean(change.holders); if (holders === Boolean(l.fomoFlame)) throw new Error(holders ? 'The fees already go to the holders.' : 'The fees already go to the trader.'); return { type, holders }; }
  if (l.mode === 'perp') { const why = moduleChangeBlocked(perpCoin(l.pool)); if (why) throw new Error(why); }
  const mode = String(change?.mode || ''); if (!MODES.includes(mode)) throw new Error('Unknown module.'); { const why = dlmmModeRule(l, mode); if (why) throw new Error(why); } /* 🟣 by vote or by admin: Deep Pool and LP rewards need the DAMM v2 pool of a graduated curve */ if (mode === l.mode && !['holders', 'bounty', 'dip', 'split', 'basket', 'xmoney'].includes(mode)) throw new Error('That is already the module.');
  if (l.emberBurn) { const why = emberPairRule(l.quoteMint, mode, { mint: l.mint }); if (why) throw new Error(why); } /* ui.118: a coin launched under the rule runs Burn only, by vote or by admin; the pairs from before vote as they always did */
  if (Number(l.toll?.bps) > 0 && !admin) throw new Error('A Toll coin keeps its module: the toll is part of the mint, and its route (burned, to the holders, to one winner) is what the holders bought. The Council can change its creator, its links, or pause it.'); /* 🛂 ui.257 */
  if ((isFloorMode(l.mode) || isTesseraMode(l.mode)) && !admin) throw new Error(`${isTesseraMode(l.mode) ? 'A Tessera module' : 'A Floor module'} is fixed at launch: the day's people are paid at every New York close in the pre-IPO share, and that is what the holders bought. The Council can change its creator, its links, or pause it.`); /* 🏛🧩 ui.279 */
  if (l.mode === 'ipobell' && !admin) throw new Error('IPO Bell is fixed at launch: the coin rings with its pre-IPO pair at every New York close. The Council can change its creator, its links, or pause it.'); /* 🔔 ui.257 */
  if (l.mode === 'predict' && mode !== 'predict' && !admin) throw new Error('A Predict coin stays on Predict: the module is fixed at launch. The Council can change its shelf (category), its creator, its links, or pause it.'); /* 🔮 ui.107: the stake and the positions belong to the hourly vote; nobody votes them away */
  if (mode === 'lotto' && (l.feeBps || 200) !== 300) throw new Error('SuperLotto needs the 3% tax, which is fixed on-chain for this coin.');
  const out = { mode }; if (mode !== 'holders' && mode !== 'bounty' && (l.payMint || l.payInQuote === false)) { out.payMint = null; out.payInQuote = true; } /* ui.171: a pay token (holders paid in $EMBER) or a pay-in-SOL flag belongs to the holder modules; leaving them clears it so the record and the row read clean (seen on $EMBERCAT: holders in $EMBER → EMBER Booster) */
  if (mode === 'holders' || mode === 'bounty') { out.holdersBps = Math.max(1000, Math.min(10000, Math.round(Number(change.holdersBps ?? 10000)))); out.payInQuote = change.payInQuote !== false; out.payMint = mode === 'holders' && change.payMint && change.payMint !== l.quoteMint ? String(change.payMint) : null; if (out.payMint) { try { new PublicKey(out.payMint); } catch { throw new Error('Bad pay token.'); } } }
  if (mode === 'dip') { out.dipPct = [10, 15, 20, 25, 30, 40, 50].includes(Number(change.dipPct)) ? Number(change.dipPct) : 25; }
  if (mode === 'split') { const v = validateSplits(change.splits || [], l.creatorWallet); if (!v.ok) throw new Error(v.errors?.[0] || 'Invalid split.'); out.splits = v.splits; }
  if (mode === 'vault') { const caps = String(change.vaultCaps || '2,5,10').split(',').map(Number).filter(n => n > 1 && n <= 1000).slice(0, 5); out.vaultCaps = caps.length ? [...new Set(caps)].sort((a, b) => a - b) : [2, 5, 10]; out.vaultDays = Math.min(365, Math.max(7, Number(change.vaultDays || 30))); }
  if (mode === 'sister') { const m = String(change.sisterMint || ''); const s = listLaunches().find(x => x.mint === m); if (!s) throw new Error('The sister coin must be an Ember coin.'); if (s.mint === l.mint) throw new Error('A coin cannot be its own sister.'); out.sisterMint = m; out.sisterSymbol = s.symbol; }
  if (mode === 'predict') { if (!PREDICT_CFG.enabled) throw new Error('Predict is not open on this server yet (no Jupiter Prediction API key).'); out.predictCategory = 'all'; if (l.mode === 'predict') throw new Error('That is already the module.'); }
  if (mode === 'xmoney') { if (!MODES_TABLE.xmoney?.enabled) throw new Error('X Money is paused right now.'); const X = normXHandle(change.xHandle); if (!isXHandle(X)) throw new Error('xHandle: the X handle to pay, 1 to 15 letters, digits or _'); out.xHandle = X; out.holdersBps = 0; out.payInQuote = true; } /* 💵 ui.119 · paused unless XMONEY_ENABLED=1 (ui.120) */ // 🔮 a vote can bring a coin to Predict (any pair); every Predict coin sees every market (ui.111)
  if (mode === 'basket') { if (!BASKET_QUOTES.includes(l.quoteMint)) throw new Error('Stock Basket needs a SOL or USDC pair, which is fixed on-chain for this coin.'); const b = normalizeBasket({ quoteMint: l.quoteMint, basketAssets: change.basketAssets }); if (b.errors.length) throw new Error(b.errors[0]); const same = l.mode === 'basket' && JSON.stringify([...(l.basketAssets || [])].sort()) === JSON.stringify([...b.basketAssets].sort()); if (same) throw new Error('That is already the basket.'); out.basketAssets = b.basketAssets; }
  return out;
}
export function describeChange(c) { if (c.type === 'creator') return `new creator ${c.wallet.slice(0, 4)}…${c.wallet.slice(-4)} (CTO)`; if (c.type === 'pause') return 'pause the creator side'; if (c.type === 'resume') return 'resume the creator side'; if (c.type === 'meta') return 'update the coin\'s links'; if (c.type === 'fomoTrader') return `fomode👀 trader → @${c.handle}${c.name ? ` (${c.name})` : ''}`; if (c.type === 'xHandle') return `X Money → @${c.handle}`; if (c.type === 'perpFlip') return `The Flip: Conviction turns ${String(c.side || '').toUpperCase()}${c.market ? ' on ' + c.market : ''}`; if (c.mode === 'xmoney') return `X Money${c.xHandle ? ` · @${c.xHandle}` : ''}`; if (c.type === 'fomoFees') return c.holders ? 'fomode👀: every fee to the holders' : 'fomode👀: the fees back to the trader'; if (c.type === 'custody') return c.on ? `custody: the module side goes to the Ember treasury until a CTO${c.resetPay ? ' · pay token reset to the pair' : ''}` : `custody released: the module pays out again${c.payMint ? ' · pays in ' + (c.payMint === '5dvXTZ5qwgafnHtwu3Ls3QrWx1U4LQsFeCuJgkk4QEC6' ? '$EMBER' : c.payMint.slice(0, 4) + '…') + ' again' : ''}`; if (c.mode === 'fomo') return `fomode👀${c.fomoHandle ? ` · @${c.fomoHandle}` : ''}${c.fomoFlame ? ' · fees to holders' : ''}`; if (c.mode === 'booster') return 'EMBER Booster'; if (c.mode === 'diamond') return 'Diamond Hands'; if (c.mode === 'vault') return `Milestone Vault (${(c.vaultCaps || [2, 5, 10]).join('× / ')}×)`; if (c.mode === 'sister') return `Sister coin → ${c.sisterSymbol || c.sisterMint?.slice(0, 4)} holders`; if (c.mode === 'predict') return 'Predict'; if (c.mode === 'basket') { const a = c.basketAssets || []; return `Stock Basket (${a.length} asset${a.length === 1 ? '' : 's'}: ${a.slice(0, 5).map(m => { try { return tickerOf(m); } catch { return m.slice(0, 4); } }).join(', ')}${a.length > 5 ? ', …' : ''})`; } return c.mode === 'holders' ? `Holders ${c.holdersBps / 100}% (${c.payInQuote === false ? 'SOL' : c.payMint === '5dvXTZ5qwgafnHtwu3Ls3QrWx1U4LQsFeCuJgkk4QEC6' ? '$EMBER' : c.payMint ? c.payMint.slice(0, 4) + '…' : 'pair'})` : c.mode === 'bounty' ? `Top Buyer Bounty ${c.holdersBps / 100}%` : c.mode === 'dip' ? `Dip Defender −${c.dipPct}%` : c.mode === 'split' ? `Split ${c.splits?.length || 0} ways` : c.mode === 'burn' ? 'Buyback & burn' : c.mode === 'lotto' ? 'SuperLotto' : c.mode === 'lp' ? 'LP Farm' : c.mode === 'deep' ? 'Deep Pool' : c.mode === 'keep' ? 'Keep it' : String(c.mode); } /* never fall through to 'Keep it': a passed vote is announced with this text */
export function poolState(pool) { void closeIfDue(pool).catch(() => {}); const st = load(); const p = st.pools[pool] || { active: null, history: [] }; return { active: p.active, history: p.history.slice(-10).reverse(), cooldownUntil: p.lastChangeAt ? p.lastChangeAt + COUNCIL.cooldownDays * 86400 : 0, rules: COUNCIL, conviction: convictionInfo(pool) }; }
/** null unless the coin has (or had) a Conviction position with something still at stake. */
export function convictionInfo(pool) { const c = perpCoin(pool); const e = perpExposure(c); if (!c || !e.any) return null; const l = listLaunches().find(x => x.pool === pool); if (!l) return null; return l.mode === 'perp' ? { state: 'open', onVote: moduleChangeBlocked(c) ? 'blocked' : unwindMode(), positionOpen: e.open } : { state: 'winding', onVote: unwindMode(), positionOpen: e.open }; }
/** Close one pool's proposal now if its window has ended (called on every read so results are instant, not tick-bound). */
export async function closeIfDue(pool) { const st = load(); const a = st.pools[pool]?.active; if (a && now() >= a.closesAt) { const r = await closeDue({ only: pool }); return r[0] || null; } return null; }
/** Every open proposal across the site + the last 20 results. */
export function allProposals() { const st = load(); const ls = new Map(listLaunches().map(l => [l.pool, l])); const open = [], recent = []; for (const [pool, p] of Object.entries(st.pools)) { const l = ls.get(pool); if (!l) continue; const base = { pool, mint: l.mint, symbol: l.symbol, name: l.name, image: l.image, route: `/t/${l.mint}` }; if (p.active) open.push({ ...base, ...p.active, voters: Object.keys(p.active.votes).length, to: { ...p.active.to, label: describeChange(p.active.to) } }); for (const h of (p.history || []).slice(-3)) recent.push({ ...base, id: h.id, type: h.type || 'module', to: { ...h.to, label: describeChange(h.to) }, passed: h.passed, withdrawn: Boolean(h.withdrawn), applyError: h.applyError || undefined, turnout: h.turnout, closedAt: h.closedAt }); } open.sort((a, b) => a.closesAt - b.closesAt); recent.sort((a, b) => b.closedAt - a.closedAt); return { open, recent: recent.slice(0, 20), types: TYPES }; }
export async function me(pool, wallet) {
  const l = listLaunches().find(x => x.pool === pool); if (!l) throw new Error('Unknown coin.');
  const bal = await balanceOf(l.mint, wallet); const circ = await circulatingOf(l); const pct = circ ? (bal / circ) * 100 : 0; const p = load().pools[pool] || {};
  const isCreator = wallet === l.creatorWallet; const canPropose = !p.active && (isCreator || pct >= COUNCIL.proposeMinPct) && !(p.lastChangeAt && now() < p.lastChangeAt + COUNCIL.cooldownDays * 86400);
  const voted = p.active?.votes?.[wallet] || null; const nonce = nonceFor(wallet); const canCancel = Boolean(p.active) && p.active.by === wallet && Object.keys(p.active.votes || {}).every(w => w === wallet);
  return { wallet, balance: bal, pct, isCreator, canPropose, canVote: Boolean(p.active) && bal > 0 && !voted, voted, canCancel, nonce, proposeMessage: messageFor('propose', pool, wallet, nonce), voteMessage: messageFor('vote', pool, wallet, nonce), cancelMessage: messageFor('cancel', pool, wallet, nonce) };
}
export async function propose({ pool, wallet, signature, message, change, reason = '' }) { assertLegacyMoneyPath('propose during emergency');
  const l = listLaunches().find(x => x.pool === pool); if (!l) throw new Error('Unknown coin.'); if (TYPES[String(change?.type || 'module')]?.admin) throw new Error('Only Ember can set that.'); if (l.creatorWallet === platformPubkey().toBase58()) throw new Error('Platform coins are managed by the platform.');
  const st = load(); const p = st.pools[pool] ||= { active: null, history: [] }; if (p.active) throw new Error('There is already an open proposal.');
  const type = String(change?.type || 'module'); const T = TYPES[type] || TYPES.module; const lastAt = (p.lastChangeBy || {})[type] || (type === 'module' ? p.lastChangeAt : 0);
  if (T.cooldownDays && lastAt && now() < lastAt + T.cooldownDays * 86400) throw new Error(`Changed recently. Next ${type} change possible after ${new Date((lastAt + T.cooldownDays * 86400) * 1000).toUTCString()}.`);
  verify('propose', pool, wallet, signature, message);
  const bal = await balanceOf(l.mint, wallet); const circ = await circulatingOf(l); const isCreator = wallet === l.creatorWallet;
  if (!isCreator && (bal / circ) * 100 < COUNCIL.proposeMinPct) throw new Error(`Proposing needs ${COUNCIL.proposeMinPct}% of supply (you hold ${((bal / circ) * 100).toFixed(3)}%).`);
  const c = normalizeChange(l, change); if (c.mode === 'basket') { await assertBasketAssetsTransferable(c.basketAssets); await assertBasketAssetsTradable(c.basketAssets); } /* a basket a vote could pass but the keeper could never buy is refused up front */ if (c.mode === 'basket' && l.window) await (await import('./window.mjs')).assertWindowAssets(c.basketAssets); /* 🪟 a Discount Window coin keeps its window through a vote: its new basket holds only stocks Parity carries */ const t = now();
  if (c.type === 'fomoTrader') { const F = await import('./fomo.mjs'); const m = await F.resolveFomoHandle(c.handle, { forLaunch: true }); if (!m) throw new Error(`@${c.handle} is not on the FOMO leaderboard right now. Pick a handle from the list.`); if (m.wallet === l.creatorWallet) throw new Error('fomode: the creator cannot be the recipient.'); const { forbiddenRecipients } = await import('./policy.mjs'); if (forbiddenRecipients().has(m.wallet)) throw new Error('fomode: that wallet can never be a recipient.'); c.handle = m.handleDisplay || c.handle; c.name = String(m.name || ''); c.pic = String(m.pic || ''); c.wallet = m.wallet; } /* the wallet is read from the directory AGAIN when the vote closes; this one is for the record and the display */
  p.active = { id: `${pool.slice(0, 6)}-${t}`, type, by: wallet, byCreator: isCreator, reason: cleanReason(reason), from: { mode: l.mode, holdersBps: l.holdersBps, payInQuote: l.payInQuote, payMint: l.payMint || null, dipPct: l.dipPct, creatorWallet: l.creatorWallet, paused: Boolean(l.paused), ...(l.mode === 'fomo' ? { fomoHandle: String(l.fomoHandle || ''), fomoFlame: Boolean(l.fomoFlame) } : {}) }, to: c, at: t, closesAt: t + T.hours * 3600, quorumPct: T.quorumPct, votes: { [wallet]: 'yes' }, votedBal: { [wallet]: bal }, circ }; save();
  emit({ kind: 'council', pool, mint: l.mint, symbol: l.symbol, wallet, usd: 0, extra: { phase: 'open', to: describeChange(c) }, text: `🏛️ ${l.symbol} Council: proposal to switch to ${describeChange(c)}. Voting open for ${T.hours}h` });
  return p.active;
}
/** The proposer takes an open proposal back, as long as nobody else has voted yet (a mistaken pick costs the coin nothing). */
export async function cancel({ pool, wallet, signature, message }) {
  const l = listLaunches().find(x => x.pool === pool); if (!l) throw new Error('Unknown coin.'); const st = load(); const p = st.pools[pool]; const a = p?.active; if (!a) throw new Error('No open proposal.');
  if (a.by !== wallet) throw new Error('Only the proposer can withdraw it.'); if (!Object.keys(a.votes || {}).every(w => w === wallet)) throw new Error('Others have voted already: the proposal runs to the end.');
  verify('cancel', pool, wallet, signature, message);
  p.history.push({ ...a, withdrawn: true, yes: 0, no: 0, turnout: 0, passed: false, closedAt: now() }); p.active = null; save();
  emit({ kind: 'council', pool, mint: l.mint, symbol: l.symbol, wallet, usd: 0, extra: { phase: 'withdrawn', to: describeChange(a.to) }, text: `🏛️ ${l.symbol} Council: the proposal to ${describeChange(a.to)} was withdrawn by its proposer` });
  return { ok: true, withdrawn: true };
}
export async function vote({ pool, wallet, signature, message, choice }) { assertLegacyMoneyPath('vote during emergency');
  const l = listLaunches().find(x => x.pool === pool); if (!l) throw new Error('Unknown coin.'); const st = load(); const p = st.pools[pool]; if (!p?.active) throw new Error('No open proposal.'); if (now() >= p.active.closesAt) throw new Error('Voting has closed.');
  if (!['yes', 'no'].includes(choice)) throw new Error('Vote yes or no.'); verify('vote', pool, wallet, signature, message);
  const bal = await balanceOf(l.mint, wallet); if (!(bal > 0)) throw new Error('You need to hold the coin to vote.');
  p.active.votes[wallet] = choice; (p.active.votedBal ||= {})[wallet] = bal; save(); return { ok: true, voters: Object.keys(p.active.votes).length };
}
/** Tally a closed proposal with balances read now (weight at close), apply if it passed. Called by the keeper / loop. */
/** Apply a passed proposal `a` to the launch row: the ONE place a Council decision changes a coin, shared by the vote close and the admin
 *  override (ui.84). Writes the launch row, busts the market row, runs the keeper on the pool right away, and leaves a ledger note and a feed
 *  line. Returns the apply error ('' when applied). `who` is 'Council' for a vote, 'Admin' for an override (with the wallet). */
export async function applyPassed(pool, l, a, { yes = 0, no = 0, turnout = 0, t = now(), log = () => {}, who = 'Council', by = '' } = {}) {
  const all = listLaunches(); const row = all.find(x => x.pool === pool); const type = a.type || 'module'; let applyError = ''; const tag = who === 'Council' ? `council:${a.id}` : `admin:${by.slice(0, 6)}`;
  if (row) { if (type === 'creator') { row.creatorWallet = a.to.wallet; row.ctoHistory = [...(row.ctoHistory || []), { at: t, from: a.from.creatorWallet, to: a.to.wallet, council: a.id }]; if (row.custody) { row.custodyHistory = [...(row.custodyHistory || []), { ...row.custody, endedAt: t, endedBy: tag, endedWhy: 'CTO' }].slice(-10); row.custody = null; } } /* 🛟 a CTO ends custody: the new creator's module pays out from the next round */
    else if (type === 'custody') { if (a.to.on) { row.custody = { at: t, by: tag, reason: a.reason || a.to.reason || '' }; if (a.to.resetPay && (row.mode === 'holders' || row.mode === 'lotto' || row.mode === 'sister')) { row.custody.prevPay = { payMint: row.payMint || null, payInQuote: row.payInQuote !== false }; row.payMint = null; row.payInQuote = true; row.payHistory = [...(row.payHistory || []), { at: t, by: tag, payMint: null, payInQuote: true, note: 'custody: pay token reset to the pair' }].slice(-10); } }
      else { const prev = a.to.payMint ? { payMint: a.to.payMint, payInQuote: true } : a.to.restorePay !== false && row.custody?.prevPay ? row.custody.prevPay : null; row.custodyHistory = [...(row.custodyHistory || []), { ...(row.custody || {}), endedAt: t, endedBy: tag, endedWhy: 'released', ...(prev ? { payRestored: prev.payMint || 'pair' } : {}) }].slice(-10); row.custody = null;
        if (prev && (prev.payMint !== (row.payMint || null) || prev.payInQuote !== (row.payInQuote !== false))) { row.payMint = prev.payMint || null; row.payInQuote = prev.payInQuote !== false; row.payHistory = [...(row.payHistory || []), { at: t, by: tag, payMint: row.payMint, payInQuote: row.payInQuote, note: 'released from custody: pay token restored' }].slice(-10); } } } else if (type === 'pause') row.paused = true; else if (type === 'resume') row.paused = false; else if (type === 'meta') { row.links = { ...(row.links || {}), website: a.to.website, x: a.to.x, telegram: a.to.telegram }; if (a.to.description !== undefined) row.description = a.to.description; }
    else if (type === 'fomoTrader') { // the wallet comes from the directory at CLOSE (an admin may have corrected it since the proposal); a trader removed from the directory cannot be pinned
      try { const F = await import('./fomo.mjs'); const m = await F.resolveFomoHandle(a.to.handle, { forLaunch: true }); if (!m) throw new Error(`@${a.to.handle} is no longer on the FOMO leaderboard`); if (m.wallet === row.creatorWallet) throw new Error('the creator cannot be the recipient'); const from = String(row.fomoWallet || ''); Object.assign(row, F.fomoRecord(m)); row.fomoWalletHistory = [...(row.fomoWalletHistory || []).slice(-9), { from, to: m.wallet, at: t, by: tag }]; row.fomoTraderHistory = [...(row.fomoTraderHistory || []), { at: t, from: a.from.fomoHandle, to: m.handleDisplay, council: a.id, yes, no, turnout }]; }
      catch (e) { applyError = String(e?.message || e); } }
    else if (type === 'xHandle') { row.xHandleHistory = [...(row.xHandleHistory || []), { at: t, from: String(row.xHandle || ''), to: a.to.handle, council: a.id, yes, no, turnout }].slice(-20); row.xHandle = a.to.handle; }
    else if (type === 'fomoFees') { row.fomoFlame = Boolean(a.to.holders); row.fomoFeesHistory = [...(row.fomoFeesHistory || []), { at: t, holders: row.fomoFlame, council: a.id, yes, no, turnout }]; }
    else if (type === 'perpFlip') { /* 🎯 ui.236: the record turns now; the keeper's perp lane closes and reopens at its next tick */
      if (row.mode !== 'perp') applyError = 'the coin no longer runs Conviction';
      else { try { const P = await import('./perp.mjs'); P.requestFlip(pool, a.to.side, { by: tag }); row.perpSide = a.to.side; row.perpFlipHistory = [...(row.perpFlipHistory || []), { at: t, to: a.to.side, council: a.id, yes, no, turnout }].slice(-10); } catch (e) { applyError = String(e?.message || e); } } }
    else { const { type: _t, sisterSymbol: _s, ...mod } = a.to; Object.assign(row, mod); if (a.to.mode === 'predict') { try { setPredictCategory(pool); } catch {} } row.modeChangedAt = t; row.modeHistory = [...(row.modeHistory || []), { at: t, from: a.from.mode, to: a.to.mode, council: a.id, yes, no, turnout, ...(who !== 'Council' ? { admin: by } : {}) }]; if (a.from.mode === 'fomo' && a.to.mode !== 'fomo') { row.fomoLeftAt = t; row.fomoFlame = false; } /* the trader record stays for the history; the mode decides who is paid */ }
    if (!applyError) { saveLaunches(all); invalidateMarkets(); try { const { refreshMarketRowStatic } = await import('./dbc.mjs'); refreshMarketRowStatic?.(pool); } catch {} /* the tag, the card and the lists show the new module at once, idle coin or not */ } }
  else applyError = 'coin not on file';
  // instant: the new rule runs on this pool right away instead of waiting for the next keeper tick
  if (!applyError && type !== 'meta' && type !== 'custody') import('./keeper.mjs').then(k => k.runKeeperOnce({ only: pool, log }).catch(() => {})).catch(() => {}); /* custody changes what the next round does; the round itself waits for the keeper's clock */
  const votes = who === 'Council' ? `yes ${yes.toFixed(0)} / no ${no.toFixed(0)} · turnout ${turnout.toFixed(1)}%` : `admin override${a.reason ? ` · ${a.reason}` : ''}`;
  recordPayout({ kind: 'note', pool, symbol: l.symbol, quoteMint: l.quoteMint, quoteTicker: l.quoteTicker, amount: 0, claimed: 0, note: `${who}: ${a.from.mode} → ${describeChange(a.to)} · ${votes}${applyError ? ` · NOT APPLIED: ${applyError}` : ''}`, at: t });
  emit({ kind: 'council', pool, mint: l.mint, symbol: l.symbol, usd: 0, extra: { phase: 'passed', to: describeChange(a.to), admin: who !== 'Council' || undefined }, text: applyError ? `🏛️ ${l.symbol} ${who} passed the proposal to ${describeChange(a.to)}, but it could not be applied: ${applyError}` : type === 'custody' ? (a.to.on ? `🛟 ${l.symbol}: the creator left. Ember holds the module side in its treasury until the community votes a CTO (Council → new creator)` : `🛟 ${l.symbol}: custody released, the module pays out again`) : who === 'Council' ? `🏛️ ${l.symbol} Council passed: ${type === 'module' ? 'module is now ' : ''}${describeChange(a.to)} (${turnout.toFixed(1)}% turnout)` : `🏛️ ${l.symbol}: ${type === 'module' ? 'module is now ' : ''}${describeChange(a.to)} (set by Ember)` });
  log(`  ${l.symbol} · ${who} → ${describeChange(a.to)} (${votes})${applyError ? ` · NOT APPLIED: ${applyError}` : ''}`);
  return applyError;
}
export async function closeDue({ log = () => {}, only = '' } = {}) {
  if (emergencyEnabled()) return [];
  const st = load(); const t = now(); const results = [];
  for (const [pool, p] of Object.entries(st.pools)) {
    if (only && pool !== only) continue; const a = p.active; if (!a || t < a.closesAt) continue; const l = listLaunches().find(x => x.pool === pool); if (!l) { p.active = null; continue; }
    let yes = 0, no = 0; const weights = {}; for (const [w, c] of Object.entries(a.votes)) { const nowB = await balanceOf(l.mint, w).catch(() => 0); const b = a.votedBal?.[w] !== undefined ? Math.min(nowB, Number(a.votedBal[w])) : nowB; weights[w] = b; if (c === 'yes') yes += b; else no += b; }
    const quorum = Number(a.quorumPct || COUNCIL.quorumPct); const circ = await circulatingOf(l).catch(() => a.circ || SOLANA_ECON.totalSupply); const turnout = ((yes + no) / circ) * 100; const passed = turnout >= quorum && yes > no;
    const result = { ...a, yes, no, weights, turnout, passed, closedAt: t };
    if (passed) { const type = a.type || 'module'; const applyError = await applyPassed(pool, l, a, { yes, no, turnout, t, log }); result.applyError = applyError || undefined; p.lastChangeBy = { ...(p.lastChangeBy || {}), [type]: t }; if (type === 'module') p.lastChangeAt = t; }
    else { emit({ kind: 'council', pool, mint: l.mint, symbol: l.symbol, usd: 0, extra: { phase: 'failed', to: describeChange(a.to) }, text: `🏛️ ${l.symbol} Council: proposal to ${describeChange(a.to)} did not pass (${turnout.toFixed(1)}% turnout)` }); log(`  ${l.symbol} · council failed (yes ${yes.toFixed(0)} / no ${no.toFixed(0)} / turnout ${turnout.toFixed(1)}% of ${COUNCIL.quorumPct}%)`); }
    p.history.push(result); p.active = null; results.push(result);
  }
  if (results.length) save(); return results;
}
/** Admin override (ui.84): pass the coin's OPEN proposal now, whatever the tally, and apply it. The history entry says so (`forced`, the admin wallet),
 *  so the card shows "passed · by Ember" rather than a vote count that never happened. The Council cooldown is not started: the community can propose again. */
export async function adminPass({ pool, by = '', log = () => {} }) {
  if (emergencyEnabled()) throw new Error('emergency mode: no module changes');
  const st = load(); const p = st.pools[pool]; const a = p?.active; if (!a) throw new Error('no open proposal on this coin'); const l = listLaunches().find(x => x.pool === pool); if (!l) throw new Error('unknown coin');
  const t = now(); let yes = 0, no = 0; for (const [w, c] of Object.entries(a.votes || {})) { const b = Number(a.votedBal?.[w] || 0); if (c === 'yes') yes += b; else no += b; } const turnout = a.circ ? ((yes + no) / a.circ) * 100 : 0;
  const applyError = await applyPassed(pool, l, a, { yes, no, turnout, t, log, who: 'Admin', by });
  const result = { ...a, yes, no, turnout, passed: true, forced: true, forcedBy: by, closedAt: t, applyError: applyError || undefined }; p.history.push(result); p.active = null; p.lastChangeBy = { ...(p.lastChangeBy || {}), [a.type || 'module']: t }; save();
  if (applyError) throw new Error(applyError); return result;
}
/** Admin override (ui.84): change a coin's module (or creator, pause, links, fomode trader) without a vote. The change is validated exactly like a
 *  proposal (same rules: SOL/USDC for a basket, the 3% tax for SuperLotto, a Conviction coin with money on the venue is refused, a basket must
 *  route) and applied through the same path a passed vote takes, so the side pots, the airdrop, fomode and the history all behave the same. */
export async function adminSet({ pool, change, reason = '', by = '', log = () => {} }) {
  if (emergencyEnabled()) throw new Error('emergency mode: no module changes');
  const l = listLaunches().find(x => x.pool === pool || x.mint === pool); if (!l) throw new Error('unknown coin'); const st = load(); const p = st.pools[l.pool] ||= { active: null, history: [] };
  if (p.active) throw new Error(`a proposal is open on this coin (${describeChange(p.active.to)}); pass it (council:pass) or wait for it to close first`);
  const c = normalizeChange(l, change, { admin: true }); if (c.mode === 'basket') { await assertBasketAssetsTransferable(c.basketAssets); await assertBasketAssetsTradable(c.basketAssets); } if (c.mode === 'basket' && l.window) await (await import('./window.mjs')).assertWindowAssets(c.basketAssets); /* 🪟 */
  if (c.type === 'fomoTrader') { const F = await import('./fomo.mjs'); const m = await F.resolveFomoHandle(c.handle, { forLaunch: true }); if (!m) throw new Error(`@${c.handle} is not on the FOMO leaderboard right now`); c.handle = m.handleDisplay || c.handle; c.name = String(m.name || ''); c.pic = String(m.pic || ''); c.wallet = m.wallet; }
  const t = now(); const a = { id: `admin-${l.pool.slice(0, 6)}-${t}`, type: c.type || 'module', by, byCreator: false, reason: cleanReason(reason), from: { mode: l.mode, holdersBps: l.holdersBps, payInQuote: l.payInQuote, payMint: l.payMint || null, dipPct: l.dipPct, creatorWallet: l.creatorWallet, paused: Boolean(l.paused), ...(l.mode === 'fomo' ? { fomoHandle: String(l.fomoHandle || ''), fomoFlame: Boolean(l.fomoFlame) } : {}) }, to: c, at: t, closesAt: t, quorumPct: 0, votes: {}, votedBal: {}, circ: 0 };
  const applyError = await applyPassed(l.pool, l, a, { t, log, who: 'Admin', by });
  const result = { ...a, yes: 0, no: 0, turnout: 0, passed: true, forced: true, forcedBy: by, closedAt: t, applyError: applyError || undefined }; p.history.push(result); p.lastChangeBy = { ...(p.lastChangeBy || {}), [a.type]: t }; save();
  if (applyError) throw new Error(applyError); return result;
}
export function startCouncilLoop({ log = console.log } = {}) { const tick = async () => { try { await closeDue({ log }); } catch (e) { log(`[council] ${String(e?.message || e)}`); } const t = setTimeout(tick, 60_000); t.unref?.(); }; const f = setTimeout(tick, 30_000); f.unref?.(); return () => clearTimeout(f); }
/** Pure tally for tests. */
export function tally(votes, weights, circ, quorumPct = COUNCIL.quorumPct) { let yes = 0, no = 0; for (const [w, c] of Object.entries(votes)) { const b = weights[w] || 0; if (c === 'yes') yes += b; else no += b; } const turnout = ((yes + no) / circ) * 100; return { yes, no, turnout, passed: turnout >= quorumPct && yes > no }; }
