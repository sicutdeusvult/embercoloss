// 👾 ui.314 · FRIENDS: a coin paired with a pixel collection, on Ember.
//
// The creator describes the collection in the studio; the agent designs it (solana/friends-art.mjs); the coin launches as a 4% toll coin
// (Token-2022 transfer fee, written by Meteora, immutable: on the curve and after, on every venue) and pays the mint rent in the launch
// transaction. From the first keeper visit the module builds the collection on chain, in the open, where the coin page shows every step:
//   collection  the Metaplex Core collection (Royalties 4%, the marketplace allowlist + the vault program)
//   atlas       the art bytes into ["atlas", config] (the vault program's account), chunk by chunk, then sealed forever
//   vault       the escrow's token account and Initialize (unit coins per Friend, the deposit grossed up for the toll)
//   mint        the Friends, batches of 4 into the escrow, each named "SYMBOL #n" with its mirror URL
//   register    every Friend into the registry with its 8 trait indices (the same bytes the image is drawn from)
//   open        the shelf is full: stake `deposit` coins for a random Friend, hand one back for `unit`, reroll for another
// Every Friend's traits come from `assignTraits(atlas, supply, mint)`: deterministic, so the gallery is known the moment the coin exists
// and the chain carries the proof. Draws are fulfilled by the keeper's watch within seconds (or by the holder from the page, it is
// permissionless). The toll routes to the holders (or burns, the creator's pick); the pool-fee side pays the coin's holders.
// Every outside call sits behind `io` (fakeIo for the suite and `npm run friends -- smoke`, liveIo for the chain), state in `${pool}#friends`.
import fs from 'node:fs';
import path from 'node:path';
import { createHash, randomBytes } from 'node:crypto';
import { PublicKey } from '@solana/web3.js';
import { readModeState, writeModeState } from './modes.mjs';
import { emit } from './events.mjs';
import { recordPayout } from './ledger.mjs';
import { readJsonSafe, atomicWrite } from './fsutil.mjs';
import * as V from './friends-vault.mjs';
import * as A from './friends-art.mjs';

const env = k => String(process.env[k] || '').trim(); const on = v => /^(1|true|yes|on)$/i.test(String(v || ''));
const nowS = () => Math.floor(Date.now() / 1000);
const clip = (s, n = 160) => String(s?.message || s).slice(0, n);
export const FRIENDS = {
  programId: () => env('FRIENDS_PROGRAM_ID'),
  demo: () => on(env('SOLANA_DEMO')), /* the demo server: the studio and the shelf open on the mock, no program, no transactions */
  get enabled() { return (Boolean(env('FRIENDS_PROGRAM_ID')) || on(env('SOLANA_DEMO'))) && !on(env('FRIENDS_OFF')); },
  tollBps: 400, delaySlots: 2, royaltyBps: 400,
  royaltyTo: () => (env('FRIENDS_ROYALTY_TO') === 'platform' ? 'platform' : 'creator'),
  lamportsPerFriend: () => Math.max(0, Number(env('FRIENDS_MINT_LAMPORTS_PER_NFT') || 5_500_000)),
  atlasLamportsPerByte: 6_960, atlasBaseLamports: 900_000,
  fees: () => ({ stakeSol: Number(env('FRIENDS_STAKE_FEE_SOL') || 0), unstakeSol: Number(env('FRIENDS_UNSTAKE_FEE_SOL') || 0), rerollSol: Number(env('FRIENDS_REROLL_FEE_SOL') || 0.01) }),
  /* the marketplaces whose programs may move a Friend (the Royalties allowlist): Tensor (TSWAP, TCOMP) and Magic Eden (M2, MMM); the System program and the vault program are added by the module */
  allowlist: () => (env('FRIENDS_ROYALTY_ALLOWLIST') ? env('FRIENDS_ROYALTY_ALLOWLIST').split(',').map(s => s.trim()).filter(Boolean) : ['TSWAPaqyCSx2KABk68Shruf4rp7CxcNi8hAsbdwmHbN', 'TCMPhJdwDryooaGtiocG1u3xcYbRpiJzb283XfCZsDp', 'M2mx93ekt1fmXSVkTrUL9xVFHkmME8HTUi5Cyc5aF7K', 'mmm3XBJg5gk8XJxEKBvdgptZz6SgK4tXvn36sodowMc']),
  txPerVisit: () => Math.max(1, Math.min(40, Number(env('FRIENDS_TX_PER_VISIT') || 8))),
  mintBatch: 4, registerBatch: 6,
  designsPerWalletDay: () => Math.max(1, Number(env('FRIENDS_DESIGNS_PER_WALLET_DAY') || 5)),
  designsPerDay: () => Math.max(1, Number(env('FRIENDS_DESIGNS_PER_DAY') || 100)),
  designTtlH: 72,
  site: () => (env('SITE_URL') || env('PUBLIC_URL') || 'https://embercurve.fun').replace(/\/$/, ''),
  watchSec: () => Math.max(5, Number(env('FRIENDS_WATCH_SEC') || 10)),
  tollRoutes: ['holders', 'burn'],
};
export const friendsReady = () => ({ enabled: FRIENDS.enabled, program: FRIENDS.programId(), agent: Boolean(A.ART.key()) || A.ART.mock(), mock: A.ART.mock(), demo: FRIENDS.demo() });

// ------------------------------------------------------------------------------------------------ the designs (the studio's drafts)
const dataDir = () => path.dirname(path.resolve(process.env.SOLANA_LAUNCHES_FILE || '.data/solana-launches.json'));
const designDir = () => path.join(dataDir(), 'friends-designs');
const designFile = id => path.join(designDir(), `${String(id).replace(/[^a-z0-9]/gi, '')}.json`);
export const isDesignId = id => /^[a-f0-9]{16}$/.test(String(id || ''));
export function loadDesign(id) { if (!isDesignId(id)) return null; return readJsonSafe(designFile(id), null); }
export function saveDesign(d) { fs.mkdirSync(designDir(), { recursive: true }); atomicWrite(designFile(d.id), JSON.stringify(d)); return d; }
export function listDesigns() { try { return fs.readdirSync(designDir()).filter(f => /^[a-f0-9]{16}\.json$/.test(f)).map(f => readJsonSafe(path.join(designDir(), f), null)).filter(Boolean); } catch { return []; } }
/** Drafts older than the TTL that never launched are dropped. Returns how many. */
export function pruneDesigns(now = nowS()) { let n = 0; for (const d of listDesigns()) { if (!d.launch && now - Number(d.createdAt || 0) > FRIENDS.designTtlH * 3600) { try { fs.unlinkSync(designFile(d.id)); n++; } catch {} } } return n; }
const quotaFile = () => path.join(designDir(), 'quota.json');
export const utcDay = now => new Date(now * 1000).toISOString().slice(0, 10);
/** The design quota: so many a wallet a day, so many in all a day (the agent is billed per call). Pure over the file. */
export function quotaCheck(wallet, now = nowS()) {
  const q = readJsonSafe(quotaFile(), { day: '', total: 0, byWallet: {} }); const day = utcDay(now); const cur = q.day === day ? q : { day, total: 0, byWallet: {} };
  const mine = Number(cur.byWallet[wallet] || 0);
  if (cur.total >= FRIENDS.designsPerDay()) return { ok: false, why: 'the agent has designed enough collections for today; try tomorrow', mine, total: cur.total };
  if (mine >= FRIENDS.designsPerWalletDay()) return { ok: false, why: `this wallet has used its ${FRIENDS.designsPerWalletDay()} designs for today`, mine, total: cur.total };
  return { ok: true, mine, total: cur.total, left: FRIENDS.designsPerWalletDay() - mine };
}
export function quotaSpend(wallet, now = nowS()) { fs.mkdirSync(designDir(), { recursive: true }); const q = readJsonSafe(quotaFile(), { day: '', total: 0, byWallet: {} }); const day = utcDay(now); const cur = q.day === day ? q : { day, total: 0, byWallet: {} }; cur.total++; cur.byWallet[wallet] = Number(cur.byWallet[wallet] || 0) + 1; atomicWrite(quotaFile(), JSON.stringify(cur)); return cur; }
/** The studio's call: the agent designs, the draft is saved with its samples, the quota is spent (only on success). Returns the design (public shape). */
export async function createDesign({ creatorWallet, description, traits, size, supply, log = () => {}, now = nowS() }) {
  const wallet = String(creatorWallet || ''); if (!/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(wallet)) throw new Error('creatorWallet must be a Solana address');
  const q = quotaCheck(wallet, now); if (!q.ok) throw Object.assign(new Error(q.why), { status: 429 });
  const n = Math.max(A.ART.supplyMin, Math.min(A.ART.supplyMax, Math.floor(Number(supply) || A.ART.defaultSupply)));
  const { atlas, meta } = await A.designCollection({ description, traits, size, log });
  const id = createHash('sha256').update(`${wallet}:${now}:${randomBytes(8).toString('hex')}`).digest('hex').slice(0, 16);
  const bytes = A.encodeAtlas(atlas); const preview = A.assignTraits(atlas, Math.min(n, 24), `preview:${id}`);
  const d = { id, creatorWallet: wallet, description: String(description || '').trim().slice(0, A.ART.descriptionMax), createdAt: now, supply: n, atlas, atlasHash: A.atlasHash(atlas), atlasBytes: bytes.length, meta, samples: preview.assignments.slice(0, 5) /* ui.317: five is enough */, launch: null };
  saveDesign(d); quotaSpend(wallet, now);
  return publicDesign(d);
}
/** What the studio and the coin page get: the atlas (for drawing), the numbers, the rarity table, never the agent's usage. */
export function publicDesign(d, { assignments = null } = {}) {
  if (!d) return null; const counts = assignments ? A.assignTraits(d.atlas, d.supply, assignments).counts : null;
  const nums = A.collectionNumbers({ supply: d.supply, atlasBytes: d.atlasBytes, lamportsPerFriend: FRIENDS.lamportsPerFriend(), atlasLamportsPerByte: FRIENDS.atlasLamportsPerByte, atlasBaseLamports: FRIENDS.atlasBaseLamports });
  return { id: d.id, creatorWallet: d.creatorWallet, description: d.description, createdAt: d.createdAt, supply: d.supply, size: d.atlas.size, traits: d.atlas.traits.length, atlas: d.atlas, atlasHash: d.atlasHash, atlasBytes: d.atlasBytes, mock: Boolean(d.meta?.mock), model: d.meta?.model || '', samples: d.samples, rarity: A.rarityTable(d.atlas, counts), numbers: nums ? { unitCoins: nums.unitCoins, depositCoins: nums.depositCoins, lockedPct: nums.lockedPct, mintSol: Math.round(nums.mintSol * 1000) / 1000, mintLamports: nums.mintLamports } : null, launch: d.launch ? { mint: d.launch.mint, pool: d.launch.pool, symbol: d.launch.symbol, at: d.launch.at } : null };
}

// ------------------------------------------------------------------------------------------------ the launch
/** The module's dials at launch, validated against the saved design. Pure over the design store. */
export function normalizeFriends(input = {}) {
  const errors = []; const out = { friendsDesign: '', friendsSupply: 0, friendsToll: 'holders', friendsSize: 0, friendsTraits: 0, friendsUnit: 0, friendsAtlasHash: '' };
  if (!FRIENDS.enabled) errors.push('Friends is not open on this server (FRIENDS_PROGRAM_ID is not set: deploy programs/friends-vault first)');
  const id = String(input.friendsDesign || ''); const d = isDesignId(id) ? loadDesign(id) : null;
  if (!d) errors.push('friendsDesign: describe the collection in the studio and let the agent draw it first');
  else {
    if (input.creatorWallet && d.creatorWallet !== String(input.creatorWallet)) errors.push('friendsDesign: this design belongs to another wallet');
    if (d.launch) errors.push('friendsDesign: this design already launched a coin; ask the agent for a new one');
    const supply = Math.floor(Number(input.friendsSupply ?? d.supply) || 0); if (supply < A.ART.supplyMin || supply > A.ART.supplyMax) errors.push(`friendsSupply: ${A.ART.supplyMin} to ${A.ART.supplyMax} Friends`);
    const nums = A.collectionNumbers({ supply, atlasBytes: d.atlasBytes, lamportsPerFriend: FRIENDS.lamportsPerFriend() });
    Object.assign(out, { friendsDesign: d.id, friendsSupply: supply, friendsSize: d.atlas.size, friendsTraits: d.atlas.traits.length, friendsUnit: nums?.unitCoins || 0, friendsAtlasHash: d.atlasHash });
  }
  const route = String(input.friendsToll || 'holders'); if (!FRIENDS.tollRoutes.includes(route)) errors.push(`friendsToll must be ${FRIENDS.tollRoutes.join(' or ')}`); else out.friendsToll = route;
  return { ...out, errors };
}
/** The mint rent the creator pays in the launch transaction (to the platform wallet, which mints): every Friend's accounts, the atlas, a margin. Pure. */
export function mintFeeLamports({ supply, atlasBytes }) { const n = A.collectionNumbers({ supply, atlasBytes, lamportsPerFriend: FRIENDS.lamportsPerFriend(), atlasLamportsPerByte: FRIENDS.atlasLamportsPerByte, atlasBaseLamports: FRIENDS.atlasBaseLamports }); return n ? n.mintLamports : 0; }
/** The launch landed: the design is pinned to the coin with the whole assignment (the gallery is known from here on). */
export function bindDesign({ designId, mint, pool, symbol, supply, now = nowS() }) {
  const d = loadDesign(designId); if (!d) throw new Error(`design ${designId} not found`);
  const as = A.assignTraits(d.atlas, supply, mint);
  d.launch = { mint, pool, symbol, supply, at: now, assignments: as.assignments, counts: as.counts, duplicates: as.duplicates, space: as.space }; saveDesign(d); return d;
}
/** The design of a launched coin, by its launch row. */
export const designOf = l => (l?.friendsDesign ? loadDesign(l.friendsDesign) : null);

// ------------------------------------------------------------------------------------------------ metadata (the mirror of the chain)
const siteFor = () => FRIENDS.site();
export const friendUri = (mint, n) => `${siteFor()}/f/${mint}/${n}.json`;
export const friendImage = (mint, n, ext = 'png') => `${siteFor()}/f/${mint}/${n}.${ext}`;
export const collectionUri = mint => `${siteFor()}/f/${mint}/collection.json`;
export const friendName = (symbol, n) => `${String(symbol || 'FRIEND').slice(0, 20)} #${n}`;
/** The collection's metadata JSON (the Core collection's uri). Pure. */
export function collectionMeta(l, d) {
  return { name: `${l.name || l.symbol} Friends`, symbol: String(l.symbol || '').slice(0, 10), description: `${d?.description || ''} · ${d?.launch?.supply || d?.supply || 0} Friends paired with $${l.symbol} on Ember: every Friend in a wallet is the deed to ${(l.friendsUnit || 0).toLocaleString('en-US')} $${l.symbol} locked in the vault. The art is on chain: the atlas (sha256 ${d?.atlasHash || ''}) and each Friend's traits live in the vault program; this file mirrors them.`, image: `${siteFor()}/f/${l.mint}/1.png`, external_url: `${siteFor()}/t/${l.pool}`, properties: { category: 'image', ember: { module: 'friends', mint: l.mint, pool: l.pool, program: FRIENDS.programId(), atlasHash: d?.atlasHash || '', atlasBytes: d?.atlasBytes || 0, size: d?.atlas?.size || 0 } } };
}
/** One Friend's metadata JSON (the Core asset's uri): name, the PNG, the SVG, the attributes from its on-chain traits. Pure. */
export function friendMeta(l, d, n) {
  const i = Number(n) - 1; const traits = d?.launch?.assignments?.[i]; if (!d || !traits) return null;
  return { name: friendName(l.symbol, n), symbol: String(l.symbol || '').slice(0, 10), description: `Friend #${n} of ${d.launch.supply}: the deed to ${(l.friendsUnit || 0).toLocaleString('en-US')} $${l.symbol} in the vault. Drawn from the on-chain atlas (sha256 ${d.atlasHash}) with its on-chain traits.`, image: friendImage(l.mint, n, 'png'), external_url: `${siteFor()}/t/${l.pool}`, attributes: A.attributesOf(d.atlas, traits), properties: { files: [{ uri: friendImage(l.mint, n, 'png'), type: 'image/png' }, { uri: friendImage(l.mint, n, 'svg'), type: 'image/svg+xml' }], category: 'image', ember: { module: 'friends', mint: l.mint, index: i, traits } } };
}
export const friendSvg = (d, n, opts) => { const traits = d?.launch?.assignments?.[Number(n) - 1]; return traits ? A.renderSvg(d.atlas, traits, opts) : null; };
export const friendPng = (d, n, opts) => { const traits = d?.launch?.assignments?.[Number(n) - 1]; return traits ? A.renderPng(d.atlas, traits, opts) : null; };

// ------------------------------------------------------------------------------------------------ state
const key = pool => `${pool}#friends`;
const EMPTY = { stage: 'collection', collection: '', atlas: { size: 0, written: [], sealed: false }, vault: false, minted: [], registered: 0, fulfilled: 0, rounds: 0, history: [], lastRunAt: 0, lastError: '', lastErrorAt: 0, doneAt: 0, txs: 0 };
export function friendsStateOf(pool, state = readModeState()) { const x = state[key(pool)] || {}; return { ...EMPTY, ...x, atlas: { ...EMPTY.atlas, ...(x.atlas || {}), written: [...(x.atlas?.written || [])] }, minted: [...(x.minted || [])], history: [...(x.history || [])] }; }
export const STAGES = ['collection', 'atlas', 'vault', 'mint', 'register', 'open'];
/** The public block of a Friends coin (the coin page, /markets). Pure over the state and the design. */
export function friendsView(l, state = readModeState(), now = nowS(), design = undefined) {
  if (l?.mode !== 'friends') return null; const s = friendsStateOf(l.pool, state); const d = design === undefined ? designOf(l) : design; const supply = Number(d?.launch?.supply || l.friendsSupply || 0);
  let a = null; try { a = FRIENDS.programId() ? V.addresses(FRIENDS.programId(), l.mint) : null; } catch { a = null; } /* ui.331: a mint that is not an address (the demo's) has no vault addresses; the view still renders */
  const atlasChunks = d ? V.atlasChunks(A.encodeAtlas(d.atlas)).length : 0;
  return { stage: s.stage, stages: STAGES, done: s.stage === 'open', supply, minted: s.minted.length, registered: s.registered, atlas: { bytes: d?.atlasBytes || 0, hash: d?.atlasHash || '', chunks: atlasChunks, written: s.atlas.written.length, sealed: s.atlas.sealed, size: d?.atlas?.size || 0, traits: d?.atlas?.traits?.length || 0 }, collection: s.collection, program: FRIENDS.programId(), addresses: a ? { config: a.config.toBase58(), escrow: a.escrow.toBase58(), registry: a.registry.toBase58(), atlas: a.atlas.toBase58(), vault: a.vault.toBase58() } : null, unitCoins: Number(l.friendsUnit || 0), depositCoins: d ? A.collectionNumbers({ supply, lamportsPerFriend: 0 })?.depositCoins || 0 : 0, tollBps: Number(l.toll?.bps || FRIENDS.tollBps), tollRoute: l.friendsToll || 'holders', royaltyBps: FRIENDS.royaltyBps, fees: FRIENDS.fees(), rarity: d ? A.rarityTable(d.atlas, d.launch?.counts || null) : [], design: d ? { id: d.id, description: d.description, size: d.atlas.size, mock: Boolean(d.meta?.mock), duplicates: d.launch?.duplicates || 0, space: d.launch?.space || 0 } : null, fulfilled: s.fulfilled, rounds: s.rounds, txs: s.txs, lastRunAt: s.lastRunAt, lastError: s.lastError, lastErrorAt: s.lastErrorAt, doneAt: s.doneAt, history: s.history.slice(-12), site: siteFor(), now };
}

// ------------------------------------------------------------------------------------------------ the demo server
/** The demo's collection: one mock design bound to the demo coin, a full shelf, a believable spread of staked and available Friends. Memoised per mint. */
let demoMem = null;
export function demoFriends(l) {
  if (demoMem && demoMem.mint === l.mint) return demoMem.design;
  const atlas = A.mockAtlas('a tribe of tiny volcano spirits with lava eyes and basalt crowns', { size: 24, traits: 6 }); const supply = Number(l.friendsSupply || 120); const as = A.assignTraits(atlas, supply, l.mint); const t = nowS() - 86_400;
  const design = { id: 'demo0000demo0000', creatorWallet: l.creatorWallet || '', description: 'A tribe of tiny volcano spirits with lava eyes and basalt crowns, drawn by the agent for the demo.', createdAt: t, supply, atlas, atlasHash: A.atlasHash(atlas), atlasBytes: A.encodeAtlas(atlas).length, meta: { mock: true, model: 'mock' }, samples: as.assignments.slice(0, 12), launch: { mint: l.mint, pool: l.pool, symbol: l.symbol, supply, at: t + 300, assignments: as.assignments, counts: as.counts, duplicates: as.duplicates, space: as.space } };
  demoMem = { mint: l.mint, design }; return design;
}
const demoOwner = k => { const b = Buffer.alloc(32, 0); b.writeUInt32LE(0x1000 + k, 0); return new PublicKey(b).toBase58(); };
/** The demo's chain: about half the Friends out in wallets. Deterministic. */
export function demoSnapshot(l) {
  const d = demoFriends(l); const supply = d.launch.supply; const friends = []; let staked = 0;
  for (let i = 0; i < supply; i++) { const h = createHash('sha256').update(`demo:${l.mint}:${i}`).digest(); const out = h[0] % 100 < 55; if (out) staked++; friends.push({ index: i, asset: demoOwner(10_000 + i), state: out ? 'staked' : 'available', owner: out ? demoOwner(h[1] % 23) : null, inEscrow: !out, timesStaked: out ? 1 + (h[2] % 4) : h[2] % 3, traits: d.launch.assignments[i] }); }
  return { initialized: true, config: { available: supply - staked, staked, pending: 1, total: supply, paused: false, decimals: 6, deposit: BigInt(Math.ceil(Number(l.friendsUnit || 0) / 0.96)) * 1_000_000n, unit: BigInt(l.friendsUnit || 0) * 1_000_000n, collection: new PublicKey(demoOwner(1)), authority: new PublicKey(demoOwner(2)), stakeFee: 0n, unstakeFee: 0n, rerollFee: 10_000_000n, stakes: BigInt(staked + 34), unstakes: 34n, rerolls: 11n }, vaultBalance: BigInt(staked) * BigInt(l.friendsUnit || 0) * 1_000_000n, tickets: [{}], atlas: { sealed: true, len: d.atlasBytes, size: d.atlasBytes, bytes: A.encodeAtlas(d.atlas) }, friends };
}
export function demoFriendsView(l, now = nowS()) {
  const d = demoFriends(l); const supply = d.launch.supply; const chunks = V.atlasChunks(A.encodeAtlas(d.atlas)).map(c => c.offset);
  const state = { [key(l.pool)]: { stage: 'open', collection: demoOwner(1), atlas: { size: d.atlasBytes, written: chunks, sealed: true }, vault: true, minted: Array.from({ length: supply }, (_, i) => ({ index: i, asset: demoOwner(10_000 + i) })), registered: supply, fulfilled: 77, rounds: 60, txs: 5 + chunks.length + Math.ceil(supply / 4) + Math.ceil(supply / 6) + 77, history: [{ at: now - 86_000, action: 'collection' }, { at: now - 85_900, action: 'vault' }, { at: now - 85_700, action: 'atlas-sealed', hash: d.atlasHash }, { at: now - 85_000, action: 'minted', supply }, { at: now - 84_600, action: 'open', supply }, { at: now - 420, action: 'drawn', index: 17, owner: demoOwner(3), kind: 'stake' }], lastRunAt: now - 9, doneAt: now - 84_600 } };
  return friendsView(l, state, now, d);
}

// ------------------------------------------------------------------------------------------------ the lane
/** One visit to one coin: the next bounded step of the build, then the draws. Never throws into the keeper: the result carries the error. */
export async function friendsTick(l, { io, dry = false, log = () => {}, now = nowS(), budget = FRIENDS.txPerVisit() } = {}) {
  if (l?.mode !== 'friends') return { action: 'not-a-friends-coin' }; if (!io) throw new Error('friendsTick needs io');
  const d = designOf(l); if (!d?.launch) return { action: 'no-design', error: `no launched design for ${l.symbol}` };
  const st0 = readModeState(); const s = friendsStateOf(l.pool, st0); const did = []; let spent = 0; s.lastError = '';
  const save = () => { if (dry) return; const st = readModeState(); st[key(l.pool)] = s; writeModeState(st); };
  const note = (action, extra = {}) => { s.history = [...s.history.slice(-23), { at: now, action, ...extra }]; };
  const fail = (where, e) => { s.lastError = `${where}: ${clip(e)}`; s.lastErrorAt = now; log(`  👾 ${l.symbol}: ${s.lastError}`); };
  const ev = (action, extra = {}) => emit({ kind: 'friends', pool: l.pool, mint: l.mint, symbol: l.symbol, usd: 0, extra: { action, ...extra } });
  const supply = d.launch.supply; const bytes = A.encodeAtlas(d.atlas); const chunks = V.atlasChunks(bytes);
  try {
    if (dry) return { action: `at ${s.stage}`, stage: s.stage, minted: s.minted.length, registered: s.registered };
    // 1. the collection (one transaction)
    if (s.stage === 'collection' && spent < budget) {
      const r = await io.createCollection(l, { uri: collectionUri(l.mint), royaltyBps: FRIENDS.royaltyBps, royaltyTo: FRIENDS.royaltyTo() === 'platform' ? io.platform() : l.creatorWallet, allowlist: FRIENDS.allowlist() }); spent++; s.txs++;
      s.collection = r.collection; s.stage = 'atlas'; did.push(`collection ${r.collection.slice(0, 6)}…`); note('collection', { collection: r.collection }); ev('collection', { collection: r.collection }); save();
    }
    // 2. the vault (the atlas account hangs off the config, so Initialize comes first)
    if (s.stage === 'atlas' && !s.vault && spent < budget) {
      const nums = A.collectionNumbers({ supply, lamportsPerFriend: 0 });
      await io.initVault(l, { collection: s.collection, unit: nums.unit, deposit: nums.deposit, total: supply, delaySlots: FRIENDS.delaySlots, fees: FRIENDS.fees() }); spent++; s.txs++;
      s.vault = true; did.push(`vault: ${nums.unitCoins.toLocaleString('en-US')} ${l.symbol} a Friend`); note('vault', { unit: nums.unitCoins, deposit: nums.depositCoins, total: supply }); ev('vault', { unit: nums.unitCoins, total: supply }); save();
    }
    // 3. the atlas: create, write every chunk (any order, each once), seal
    if (s.stage === 'atlas' && s.vault) {
      if (!s.atlas.size && spent < budget) { await io.createAtlas(l, { size: bytes.length }); spent++; s.txs++; s.atlas.size = bytes.length; did.push(`atlas ${bytes.length} bytes reserved`); note('atlas-created', { bytes: bytes.length }); save(); }
      if (s.atlas.size) {
        const todo = chunks.filter(c => !s.atlas.written.includes(c.offset));
        for (const c of todo) { if (spent >= budget) break; await io.writeAtlas(l, { offset: c.offset, bytes: c.bytes }); spent++; s.txs++; s.atlas.written.push(c.offset); save(); }
        const left = chunks.length - s.atlas.written.length; if (todo.length) did.push(`atlas ${s.atlas.written.length}/${chunks.length} chunks`);
        if (!left && !s.atlas.sealed && spent < budget) { await io.sealAtlas(l); spent++; s.txs++; s.atlas.sealed = true; s.stage = 'mint'; did.push(`atlas sealed · sha256 ${d.atlasHash.slice(0, 12)}…`); note('atlas-sealed', { hash: d.atlasHash, bytes: bytes.length }); ev('atlas', { hash: d.atlasHash, bytes: bytes.length }); save(); }
      }
    }
    // 4. the mint: batches into the escrow, each Friend named and pointed at its mirror; the assignment decides nothing here (traits go on at registration)
    if (s.stage === 'mint') {
      let mintedNow = 0;
      while (s.minted.length < supply && spent < budget) {
        const from = s.minted.length; const items = []; for (let i = from; i < Math.min(supply, from + FRIENDS.mintBatch); i++) items.push({ index: i, name: friendName(l.symbol, i + 1), uri: friendUri(l.mint, i + 1) });
        const r = await io.mintFriends(l, { collection: s.collection, items }); spent++; s.txs++;
        for (const m of r.minted) { s.minted.push({ index: m.index, asset: m.asset }); mintedNow++; } save();
      }
      if (mintedNow) { did.push(`minted ${s.minted.length}/${supply}`); ev('minting', { minted: s.minted.length, supply }); }
      if (s.minted.length >= supply) { s.stage = 'register'; note('minted', { supply }); ev('minted', { supply }); save(); }
    }
    // 5. the registry: every Friend with its traits (the registry refuses a repeat, so a landed-but-unrecorded batch is skipped on the next visit by reading the chain)
    if (s.stage === 'register') {
      if (s.registered < supply && spent < budget) { const onChain = await io.registeredIndices(l).catch(() => null); if (onChain) s.registered = Math.max(s.registered, onChain); }
      while (s.registered < supply && spent < budget) {
        const items = []; for (let i = s.registered; i < Math.min(supply, s.registered + FRIENDS.registerBatch); i++) { const m = s.minted.find(x => x.index === i); if (!m) throw new Error(`Friend #${i + 1} was never minted`); items.push({ index: i, asset: m.asset, traits: d.launch.assignments[i] }); }
        await io.registerFriends(l, { items }); spent++; s.txs++; s.registered += items.length; save();
      }
      if (s.registered) did.push(`registered ${s.registered}/${supply}`);
      if (s.registered >= supply) { s.stage = 'open'; s.doneAt = now; note('open', { supply }); ev('open', { supply }); recordPayout({ kind: 'friends', pool: l.pool, symbol: l.symbol, quoteMint: l.quoteMint, quoteTicker: l.quoteTicker, amount: 0, claimed: 0, at: now, note: `the shelf is full: ${supply} Friends minted into the escrow, the atlas sealed (${d.atlasHash.slice(0, 12)}…), staking open` }); save(); }
    }
    // 6. the draws (any stage once the vault stands: a ticket can only exist after a stake, and a stake needs a registered Friend)
    if (s.vault && spent < budget) {
      const plans = await io.plannedDraws(l); let landed = 0;
      for (const p of plans) { if (spent >= budget) break; if (!p.draw) continue; try { const r = await io.fulfill(l, { ticket: p.ticket, draw: p.draw }); spent++; s.txs++; landed++; s.fulfilled++; note('drawn', { index: p.draw.index, owner: p.ticket.owner, kind: p.ticket.kind === V.TICKET_REROLL ? 'reroll' : 'stake', sig: r?.sig || '' }); ev('drawn', { index: p.draw.index, number: p.draw.index + 1, owner: p.ticket.owner, kind: p.ticket.kind === V.TICKET_REROLL ? 'reroll' : 'stake' }); } catch (e) { const code = V.customError(e); if (code === 12 || code === 13) continue; /* too early / the draw moved: next visit */ fail(`draw ${String(p.ticket.address).slice(0, 6)}…`, code !== null ? V.errorText(code) : e); } }
      if (landed) { did.push(`${landed} Friend(s) drawn`); s.rounds++; }
    }
  } catch (e) { fail(s.stage, e); }
  s.lastRunAt = now; save();
  if (did.length && !dry) recordPayout({ kind: 'friends', pool: l.pool, symbol: l.symbol, quoteMint: l.quoteMint, quoteTicker: l.quoteTicker, amount: 0, claimed: 0, at: now, note: did.join(' · ') });
  return { action: did.length ? did.join(' · ') : s.stage === 'open' ? 'open' : `waiting at ${s.stage}`, stage: s.stage, minted: s.minted.length, registered: s.registered, error: s.lastError || undefined, spent };
}
/** The watch: every Friends coin, one bounded visit (the build goes on, the draws land within seconds). */
export async function friendsWatch({ io, log = () => {}, launches = null, skip = () => false, now = nowS() } = {}) {
  const rows = launches || (await import('./dbc.mjs')).listLaunchesAll().filter(l => l.mode === 'friends' && !l.hidden);
  const out = { visited: 0, drawn: 0, building: 0, errors: [] };
  for (const l of rows) { if (skip(l.pool)) continue; try { const r = await friendsTick(l, { io, log, now }); out.visited++; if (r.stage !== 'open') out.building++; if (/drawn/.test(r.action)) out.drawn++; if (r.error) out.errors.push(`${l.symbol}: ${r.error}`); } catch (e) { out.errors.push(`${l.symbol}: ${clip(e)}`); } }
  return out;
}

// ------------------------------------------------------------------------------------------------ the fake chain (the suite, the smoke)
/** A deterministic chain for the module: Core collections and assets, the vault program's accounts, slot hashes, and a user who stakes. Everything the lane does leaves a trace in `calls`. */
export function fakeIo({ failAt = null } = {}) {
  const calls = []; let seq = 1; const key32 = () => { const b = Buffer.alloc(32); b.writeUInt32LE(seq++); return new PublicKey(b).toBase58(); };
  const vaults = new Map(); /* mint -> { config, registry, slots, atlas, assets: Map(asset -> owner), tickets: [], balance } */
  let slot = 1000; const platform = key32();
  const vaultOf = l => { if (!vaults.has(l.mint)) vaults.set(l.mint, { collection: '', config: null, assets: new Map(), slots: new Map(), registry: { total: 0, assets: [], available: [] }, atlas: null, tickets: [], balance: 0n }); return vaults.get(l.mint); };
  const maybeFail = where => { if (failAt && failAt.where === where && failAt.times > 0) { failAt.times--; throw new Error(`fake ${where} failed`); } };
  const io = {
    calls, vaults, platform: () => platform, get slot() { return slot; }, advance(n = 3) { slot += n; },
    async createCollection(l, { uri, royaltyBps, royaltyTo, allowlist }) { calls.push(['createCollection', l.mint, uri, royaltyBps, royaltyTo, allowlist.length]); maybeFail('createCollection'); const v = vaultOf(l); v.collection = key32(); return { collection: v.collection, sig: 'fake' }; },
    async initVault(l, { collection, unit, deposit, total, delaySlots, fees }) { calls.push(['initVault', l.mint, String(unit), String(deposit), total, delaySlots]); maybeFail('initVault'); const v = vaultOf(l); if (v.config) throw new Error('custom program error: 0x1'); v.config = { collection, unit: BigInt(unit), deposit: BigInt(deposit), total, available: 0, staked: 0, pending: 0, delaySlots, fees, paused: false }; v.registry = { total, assets: Array(total).fill(null), available: [] }; return { sig: 'fake' }; },
    async createAtlas(l, { size }) { calls.push(['createAtlas', l.mint, size]); maybeFail('createAtlas'); const v = vaultOf(l); if (v.atlas) throw new Error('custom program error: 0x1'); v.atlas = { size, bytes: Buffer.alloc(size), len: 0, sealed: false }; return { sig: 'fake' }; },
    async writeAtlas(l, { offset, bytes }) { calls.push(['writeAtlas', l.mint, offset, bytes.length]); maybeFail('writeAtlas'); const v = vaultOf(l); if (!v.atlas || v.atlas.sealed) throw new Error('custom program error: 0x18'); if (offset + bytes.length > v.atlas.size) throw new Error('custom program error: 0x19'); Buffer.from(bytes).copy(v.atlas.bytes, offset); v.atlas.len = Math.max(v.atlas.len, offset + bytes.length); return { sig: 'fake' }; },
    async sealAtlas(l) { calls.push(['sealAtlas', l.mint]); maybeFail('sealAtlas'); const v = vaultOf(l); if (!v.atlas || v.atlas.sealed) throw new Error('custom program error: 0x18'); v.atlas.sealed = true; return { sig: 'fake' }; },
    async mintFriends(l, { collection, items }) { calls.push(['mintFriends', l.mint, items.length]); maybeFail('mintFriends'); const v = vaultOf(l); const escrow = `escrow:${l.mint}`; const minted = items.map(it => { const asset = key32(); v.assets.set(asset, { owner: escrow, collection, name: it.name, uri: it.uri }); return { index: it.index, asset }; }); return { minted, sig: 'fake' }; },
    async registerFriends(l, { items }) { calls.push(['registerFriends', l.mint, items.length]); maybeFail('registerFriends'); const v = vaultOf(l); for (const it of items) { if (v.registry.assets[it.index]) throw new Error('custom program error: 0x7'); if (v.assets.get(it.asset)?.owner !== `escrow:${l.mint}`) throw new Error('custom program error: 0x6'); v.registry.assets[it.index] = it.asset; v.registry.available.push(it.index); v.slots.set(it.asset, { index: it.index, state: 0, timesStaked: 0, lastOwner: null, traits: it.traits }); v.config.available++; } return { sig: 'fake' }; },
    async registeredIndices(l) { return vaultOf(l).registry.assets.filter(Boolean).length; },
    async plannedDraws(l) { const v = vaultOf(l); return v.tickets.map(t => ({ ticket: t, draw: slot >= t.requestSlot + v.config.delaySlots + 1 && v.registry.available.length ? { index: v.registry.available[Number(BigInt(`0x${createHash('sha256').update(`${slot}:${t.address}`).digest('hex').slice(0, 8)}`) % BigInt(v.registry.available.length))], asset: null } : null })).map(p => (p.draw ? { ...p, draw: { ...p.draw, asset: v.registry.assets[p.draw.index] } } : p)); },
    async fulfill(l, { ticket, draw }) { calls.push(['fulfill', l.mint, draw.index, ticket.owner]); maybeFail('fulfill'); const v = vaultOf(l); const pos = v.registry.available.indexOf(draw.index); if (pos < 0) throw new Error('custom program error: 0xd'); v.registry.available.splice(pos, 1); v.assets.get(draw.asset).owner = ticket.owner; const sl = v.slots.get(draw.asset); sl.state = 1; sl.timesStaked++; sl.lastOwner = ticket.owner; v.tickets = v.tickets.filter(t => t !== ticket); v.config.available--; v.config.pending--; v.config.staked++; return { sig: 'fake' }; },
    /* the users' side, as the program would see it */
    userStake(l, owner) { const v = vaultOf(l); if (!v.config) throw new Error('no vault'); if (v.config.paused) throw new Error('custom program error: 0x9'); if (v.config.available < v.config.pending + 1) throw new Error('custom program error: 0xa'); v.balance += v.config.unit; const t = { address: key32(), owner, kind: V.TICKET_STAKE, requestSlot: slot, nonce: BigInt(seq) }; v.tickets.push(t); v.config.pending++; return t; },
    userUnstake(l, owner, asset) { const v = vaultOf(l); const a = v.assets.get(asset); if (!a || a.owner !== owner) throw new Error('custom program error: 0x10'); const sl = v.slots.get(asset); if (sl.state !== 1) throw new Error('custom program error: 0xe'); a.owner = `escrow:${l.mint}`; sl.state = 0; v.registry.available.push(sl.index); v.balance -= v.config.unit; v.config.available++; v.config.staked--; return { paid: v.config.unit }; },
    userReroll(l, owner, asset) { const v = vaultOf(l); const a = v.assets.get(asset); if (!a || a.owner !== owner) throw new Error('custom program error: 0x10'); const sl = v.slots.get(asset); a.owner = `escrow:${l.mint}`; sl.state = 0; v.registry.available.push(sl.index); v.config.available++; v.config.staked--; const t = { address: key32(), owner, kind: V.TICKET_REROLL, requestSlot: slot, nonce: BigInt(seq) }; v.tickets.push(t); v.config.pending++; return t; },
    snapshot(l) { const v = vaultOf(l); return { initialized: Boolean(v.config), config: v.config, registry: v.registry, friends: v.registry.assets.map((asset, index) => ({ index, asset, state: asset ? (v.slots.get(asset).state === 1 ? 'staked' : v.registry.available.includes(index) ? 'available' : 'pending') : 'unregistered', owner: asset ? v.assets.get(asset).owner : null, traits: asset ? v.slots.get(asset).traits : null })), tickets: v.tickets, atlas: v.atlas ? { sealed: v.atlas.sealed, len: v.atlas.len, size: v.atlas.size, bytes: v.atlas.bytes.subarray(0, v.atlas.len) } : null, vaultBalance: v.balance }; },
  };
  return io;
}

// ------------------------------------------------------------------------------------------------ the smoke
/** A scripted life on the fake chain: a design, a launch, the build in bounded visits, a stake, the draw, an unstake, a reroll. */
export async function runSmoke({ log = () => {} } = {}) {
  const steps = []; const ok = (name, cond) => { steps.push({ name, ok: Boolean(cond) }); log(`${cond ? '✅' : '❌'} ${name}`); if (!cond) throw new Error(`smoke: ${name}`); };
  const os = await import('node:os'); const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'friends-smoke-')); const saved = { modes: process.env.SOLANA_MODES_FILE, launches: process.env.SOLANA_LAUNCHES_FILE, payouts: process.env.SOLANA_PAYOUTS_FILE, mock: process.env.FRIENDS_AGENT_MOCK, program: process.env.FRIENDS_PROGRAM_ID };
  process.env.SOLANA_MODES_FILE = path.join(dir, 'modes.json'); process.env.SOLANA_LAUNCHES_FILE = path.join(dir, 'launches.json'); process.env.SOLANA_PAYOUTS_FILE = path.join(dir, 'payouts.json'); process.env.FRIENDS_AGENT_MOCK = '1'; process.env.FRIENDS_PROGRAM_ID = 'GeCUA457ruqJtugrFoJGXWGEz9Xo1GrnYfy3m955CLQj';
  const LG = await import('./ledger.mjs'); LG.rewritePayouts([]);
  try {
    const k = n => new PublicKey(Buffer.alloc(32, n)).toBase58(); const creator = k(7); let now = 1_800_000_000;
    const d = await createDesign({ creatorWallet: creator, description: 'a tribe of tiny volcano spirits with lava eyes and basalt crowns', traits: 6, size: 24, supply: 30, now });
    ok(`the agent (mock) drew a ${d.size}x${d.size} collection: ${d.traits} layers, ${d.atlasBytes} atlas bytes, sha256 ${d.atlasHash.slice(0, 12)}…`, d.traits === 6 && d.atlasBytes > 500 && d.samples.length === 5 && d.rarity.length === 6);
    const q = quotaCheck(creator, now); ok(`the quota counts it (${q.mine} used today, ${q.left} left)`, q.mine === 1);
    const nf = normalizeFriends({ friendsDesign: d.id, friendsSupply: 30, friendsToll: 'holders', creatorWallet: creator });
    ok(`the launch dials validate: ${nf.friendsSupply} Friends, ${nf.friendsUnit.toLocaleString('en-US')} coins each, toll to ${nf.friendsToll}`, !nf.errors.length && nf.friendsUnit === 33_300_000 && nf.friendsAtlasHash === d.atlasHash);
    ok('a design cannot launch twice, a stranger cannot use it, a bad route is refused', normalizeFriends({ friendsDesign: d.id, creatorWallet: k(8) }).errors.some(e => /another wallet/.test(e)) && normalizeFriends({ friendsDesign: d.id, friendsToll: 'moon', creatorWallet: creator }).errors.some(e => /friendsToll/.test(e)));
    const fee = mintFeeLamports({ supply: 30, atlasBytes: d.atlasBytes }); ok(`the creator pays the mint rent in the launch: ${(fee / 1e9).toFixed(3)} SOL for 30 Friends and the atlas`, fee > 30 * FRIENDS.lamportsPerFriend() && fee < 1e9);
    const l = { pool: k(21), mint: 'B2QR6XkqSS2DRHnzFm8WE9fjsVkisuXfJbtYcP1ZZp6m', symbol: 'LAVA', name: 'Lava Spirits', mode: 'friends', creatorWallet: creator, quoteMint: 'So11111111111111111111111111111111111111112', quoteTicker: 'SOL', toll: { bps: 400, route: 'holders' }, friendsDesign: d.id, friendsSupply: 30, friendsToll: 'holders', friendsUnit: nf.friendsUnit };
    const bound = bindDesign({ designId: d.id, mint: l.mint, pool: l.pool, symbol: l.symbol, supply: 30, now }); ok('the launch binds the design to the coin with every Friend\'s traits (deterministic from the mint)', bound.launch.assignments.length === 30 && bound.launch.assignments.every(a => a.length === 8) && JSON.stringify(A.assignTraits(d.atlas, 30, l.mint).assignments) === JSON.stringify(bound.launch.assignments));
    ok('every Friend has its metadata and its images from the chain\'s two facts (atlas + traits)', friendMeta(l, bound, 1)?.attributes.length === 6 && friendSvg(bound, 30).startsWith('<svg') && friendPng(bound, 7).subarray(1, 4).toString() === 'PNG' && !friendMeta(l, bound, 31) && collectionMeta(l, bound).properties.ember.atlasHash === d.atlasHash);
    const io = fakeIo(); const visits = []; let r;
    for (let i = 0; i < 30; i++) { now += 10; r = await friendsTick(l, { io, now, log }); visits.push(r.stage); if (r.stage === 'open') break; }
    const v = friendsView(l); const snap = io.snapshot(l);
    ok(`the build ran in bounded visits (${visits.length} visits, ${v.txs} transactions): collection, vault, atlas in ${v.atlas.chunks} chunks then sealed, ${v.minted} minted, ${v.registered} registered, open`, v.stage === 'open' && v.minted === 30 && v.registered === 30 && v.atlas.sealed && snap.atlas.sealed && snap.config.available === 30 && visits.length >= 3);
    ok('the atlas on the fake chain is byte for byte the encoded design', Buffer.from(snap.atlas.bytes).equals(A.encodeAtlas(d.atlas)) && A.decodeAtlas(snap.atlas.bytes).traits.length === 6);
    ok('every registered Friend carries the traits its image is drawn from', snap.friends.every((f, i) => f.state === 'available' && JSON.stringify(f.traits) === JSON.stringify(bound.launch.assignments[i])));
    const user = k(9); io.userStake(l, user); now += 10; r = await friendsTick(l, { io, now, log });
    ok('a stake ticket waits for its slot: the visit draws nothing yet', !/drawn/.test(r.action) && io.snapshot(l).tickets.length === 1);
    io.advance(3); now += 10; r = await friendsTick(l, { io, now, log }); const after = io.snapshot(l); const mine = after.friends.filter(f => f.owner === user);
    ok(`the watch fulfils the draw: Friend #${(mine[0]?.index ?? -1) + 1} is in the staker's wallet, ${after.config.staked} staked, ${after.config.available} available, ${after.config.pending} pending`, /1 Friend\(s\) drawn/.test(r.action) && mine.length === 1 && after.config.staked === 1 && after.config.available === 29 && after.tickets.length === 0 && after.vaultBalance === 33_300_000n * 1_000_000n);
    const paid = io.userUnstake(l, user, mine[0].asset); ok(`unstake: the Friend goes back, ${Number(paid.paid) / 1e6} coins come out`, paid.paid === 33_300_000n * 1_000_000n && io.snapshot(l).config.staked === 0 && io.snapshot(l).friends[mine[0].index].state === 'available');
    const t2 = io.userStake(l, user); io.advance(3); now += 10; await friendsTick(l, { io, now, log }); const got = io.snapshot(l).friends.find(f => f.owner === user); const t3 = io.userReroll(l, user, got.asset); io.advance(3); now += 10; r = await friendsTick(l, { io, now, log });
    const after2 = io.snapshot(l); const mine2 = after2.friends.filter(f => f.owner === user);
    ok(`reroll: the Friend goes back and another is drawn (${t2.kind === 0 && t3.kind === 1 ? 'stake then reroll' : '?'}): Friend #${(mine2[0]?.index ?? -1) + 1} now, the coins never moved`, mine2.length === 1 && after2.vaultBalance === 33_300_000n * 1_000_000n && friendsView(l).fulfilled === 3);
    ok('the coin page block carries the shelf, the atlas proof, the rarity table and the addresses', v.addresses?.config && v.rarity[0].variants.every(x => x.count !== null) && v.atlas.hash === d.atlasHash && v.history.some(h => h.action === 'open'));
    /* a build that fails mid-way picks up where it left off (nothing is repeated: the chain refuses repeats, the state remembers) */
    const d2 = await createDesign({ creatorWallet: creator, description: 'eight tiny ghosts in a lighthouse, pale and smiling', traits: 3, size: 16, supply: 12, now }); const l2 = { ...l, pool: k(22), mint: 'Fdd4VZC1qsX9ob7i1ouGdEG5wrZCqggdzah9gzFBBE1Y', symbol: 'GHOST', friendsDesign: d2.id, friendsSupply: 12, friendsUnit: 83_300_000 }; bindDesign({ designId: d2.id, mint: l2.mint, pool: l2.pool, symbol: l2.symbol, supply: 12, now });
    const io2 = fakeIo({ failAt: { where: 'mintFriends', times: 1 } }); let r2; for (let i = 0; i < 20; i++) { now += 10; r2 = await friendsTick(l2, { io: io2, now, log }); if (r2.stage === 'open') break; }
    const v2 = friendsView(l2); ok(`a failed mint batch is retried on the next visit and the build still completes (${v2.txs} transactions, one failed)`, v2.stage === 'open' && v2.minted === 12 && v2.registered === 12 && io2.calls.filter(c => c[0] === 'mintFriends').length === 4 && v2.history.some(h => h.action === 'open'));
    return { ok: true, steps, view: v, calls: io.calls.length };
  } finally { for (const [k, e] of [['SOLANA_MODES_FILE', saved.modes], ['SOLANA_LAUNCHES_FILE', saved.launches], ['SOLANA_PAYOUTS_FILE', saved.payouts], ['FRIENDS_AGENT_MOCK', saved.mock], ['FRIENDS_PROGRAM_ID', saved.program]]) { if (e === undefined) delete process.env[k]; else process.env[k] = e; } LG.flushLedger(); LG._resetLedgerCache(); try { fs.rmSync(dir, { recursive: true, force: true }); } catch {} }
}
