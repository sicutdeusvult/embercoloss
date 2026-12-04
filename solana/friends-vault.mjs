// 👾 ui.314 · The Friends vault, the JavaScript mirror of programs/friends-vault: the same PDAs, layouts, instruction bytes and the same
// draw, byte for byte (the suite checks it against the vectors `cargo test` writes to programs/friends-vault/tests/vectors.json). The
// module's lane (solana/friends.mjs), the server's transaction routes and the scripts are all built from here; nothing else encodes a
// vault instruction. One program, one vault per coin: every address hangs off ["config", coin_mint].
import { createHash } from 'node:crypto';
import { PublicKey, SystemProgram, TransactionInstruction, SYSVAR_SLOT_HASHES_PUBKEY } from '@solana/web3.js';

export const MPL_CORE_ID = new PublicKey('CoREENxT6tW1HoK8ypY1SxRMZTcVPm7R94rH4PZNhX7d');
export const TOKEN_2022_ID = new PublicKey('TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb');
export const ATA_PROGRAM_ID = new PublicKey('ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL');
export const SLOT_HASHES_ID = SYSVAR_SLOT_HASHES_PUBKEY;

export const VERSION = 1;
export const CONFIG_LEN = 248;
export const SLOT_LEN = 89;
export const TICKET_LEN = 59;
export const REGISTRY_HEADER_LEN = 5;
export const ATLAS_HEADER_LEN = 8;
export const MAX_ATLAS_LEN = 65_536;
export const MAX_TOTAL = 2000;
export const TRAITS = 8;
export const NO_TRAIT = 0xff;
export const registryLen = total => REGISTRY_HEADER_LEN + total * 32 + total * 2;
export const SLOT_AVAILABLE = 0, SLOT_STAKED = 1;
export const TICKET_STAKE = 0, TICKET_REROLL = 1;
export const CORE_TRANSFER_V1 = Buffer.from([14, 0]);
/** What one write to the atlas carries: the packet is 1,232 bytes, the rest of the transaction (keys, a compute price, signatures) under 300. */
export const ATLAS_CHUNK = 900;

/** `deposit` for any unit and toll: the smallest amount whose net after a `bps` fee is at least `unit` (ceil fee as Token-2022 computes it). Pure. */
export function depositFor(unit, bps) { unit = BigInt(unit); const b = BigInt(bps); let d = unit * 10_000n / (10_000n - b); while (d - (d * b + 9_999n) / 10_000n < unit) d += 1n; return d; }

export const ERRORS = ['InvalidPda', 'AlreadyInitialized', 'Unauthorized', 'WrongMint', 'NotCoreAsset', 'AssetNotInCollection', 'AssetNotInEscrow', 'IndexTaken', 'IndexOutOfRange', 'Paused', 'NoneAvailable', 'DepositShort', 'TooEarly', 'WrongAsset', 'SlotNotStaked', 'SlotNotAvailable', 'NotOwner', 'BadParams', 'TicketMismatch', 'Overflow', 'BadAccount', 'NotCollection', 'WrongVault', 'WrongProgram', 'AtlasSealed', 'AtlasRange'];
export const ERROR_TEXT = {
  Paused: 'staking is paused right now (unstaking always works)', NoneAvailable: 'every Friend is out: buy one on a marketplace or wait for an unstake', DepositShort: 'the deposit did not cover one Friend after the toll', TooEarly: 'the draw needs a couple more slots: try again in a few seconds',
  WrongAsset: 'the draw changed under you (someone staked or unstaked meanwhile): try again', SlotNotStaked: 'that Friend is not staked out', NotOwner: 'you do not hold that Friend', AssetNotInEscrow: 'that Friend is not in the escrow', Unauthorized: 'not the vault authority',
  AtlasSealed: 'the atlas is sealed: its pixels never change again', AtlasRange: 'that write does not fit the atlas',
};
export const errorText = code => (ERRORS[code] ? `${ERRORS[code]}: ${ERROR_TEXT[ERRORS[code]] || ''}`.replace(/: $/, '') : `custom error ${code}`);

// ------------------------------------------------------------------------------------------------ pdas
const u64le = n => { const b = Buffer.alloc(8); b.writeBigUInt64LE(BigInt(n)); return b; };
const u32le = n => { const b = Buffer.alloc(4); b.writeUInt32LE(Number(n)); return b; };
const u16le = n => { const b = Buffer.alloc(2); b.writeUInt16LE(Number(n)); return b; };
export const configPda = (programId, coinMint) => PublicKey.findProgramAddressSync([Buffer.from('config'), new PublicKey(coinMint).toBuffer()], new PublicKey(programId));
export const escrowPda = (programId, config) => PublicKey.findProgramAddressSync([Buffer.from('escrow'), new PublicKey(config).toBuffer()], new PublicKey(programId));
export const registryPda = (programId, config) => PublicKey.findProgramAddressSync([Buffer.from('registry'), new PublicKey(config).toBuffer()], new PublicKey(programId));
export const atlasPda = (programId, config) => PublicKey.findProgramAddressSync([Buffer.from('atlas'), new PublicKey(config).toBuffer()], new PublicKey(programId));
export const slotPda = (programId, config, asset) => PublicKey.findProgramAddressSync([Buffer.from('slot'), new PublicKey(config).toBuffer(), new PublicKey(asset).toBuffer()], new PublicKey(programId));
export const ticketPda = (programId, config, owner, nonce) => PublicKey.findProgramAddressSync([Buffer.from('ticket'), new PublicKey(config).toBuffer(), new PublicKey(owner).toBuffer(), u64le(nonce)], new PublicKey(programId));
export const ataOf = (owner, mint, tokenProgram = TOKEN_2022_ID) => PublicKey.findProgramAddressSync([new PublicKey(owner).toBuffer(), new PublicKey(tokenProgram).toBuffer(), new PublicKey(mint).toBuffer()], ATA_PROGRAM_ID)[0];
export const vaultAta = (escrow, coinMint) => ataOf(escrow, coinMint, TOKEN_2022_ID);
/** Every address of a coin's vault from the program id and the coin. */
export function addresses(programId, coinMint) {
  const [config] = configPda(programId, coinMint); const [escrow] = escrowPda(programId, config); const [registry] = registryPda(programId, config); const [atlas] = atlasPda(programId, config);
  return { programId: new PublicKey(programId), coinMint: new PublicKey(coinMint), config, escrow, registry, atlas, vault: vaultAta(escrow, coinMint) };
}

// ------------------------------------------------------------------------------------------------ instruction bytes
const tag = (t, ...parts) => Buffer.concat([Buffer.from([t]), ...parts]);
/** 8 trait bytes from a list of indices (missing layers are NO_TRAIT). Pure. */
export const traitBytes = (traits = []) => { const b = Buffer.alloc(TRAITS, NO_TRAIT); for (let i = 0; i < Math.min(TRAITS, traits.length); i++) { const v = traits[i]; b[i] = v === null || v === undefined || v < 0 ? NO_TRAIT : Number(v) & 0xff; } return b; };
export const encode = {
  initialize: ({ unit, deposit, total, delaySlots, stakeFee = 0, unstakeFee = 0, rerollFee = 0 }) => tag(0, u64le(unit), u64le(deposit), u16le(total), Buffer.from([delaySlots]), u64le(stakeFee), u64le(unstakeFee), u64le(rerollFee)),
  registerAsset: (index, traits = []) => tag(1, u16le(index), traitBytes(traits)),
  stakeRequest: nonce => tag(2, u64le(nonce)),
  fulfill: () => tag(3),
  unstake: () => tag(4),
  reroll: nonce => tag(5, u64le(nonce)),
  setFees: ({ stakeFee, unstakeFee, rerollFee }) => tag(6, u64le(stakeFee), u64le(unstakeFee), u64le(rerollFee)),
  setAuthority: authority => (authority ? tag(7, Buffer.from([1]), new PublicKey(authority).toBuffer()) : tag(7, Buffer.from([0]))),
  setPaused: paused => tag(8, Buffer.from([paused ? 1 : 0])),
  createAtlas: size => tag(9, u32le(size)),
  writeAtlas: (offset, bytes) => tag(10, u32le(offset), Buffer.from(bytes)),
  sealAtlas: () => tag(11),
};

// ------------------------------------------------------------------------------------------------ account layouts
const key = (b, o) => new PublicKey(b.subarray(o, o + 32));
export function decodeConfig(data) {
  const b = Buffer.from(data); if (b.length !== CONFIG_LEN || b[0] !== VERSION) throw new Error(`not a vault config (${b.length} bytes, version ${b[0]})`);
  let o = 0; const u8 = () => b[o++]; const k = () => { const v = key(b, o); o += 32; return v; }; const u16 = () => { const v = b.readUInt16LE(o); o += 2; return v; }; const u64 = () => { const v = b.readBigUInt64LE(o); o += 8; return v; }; const i64 = () => { const v = b.readBigInt64LE(o); o += 8; return Number(v); };
  const version = u8(), bump = u8(), escrowBump = u8(), registryBump = u8(), paused = u8() !== 0, decimals = u8(); const authTag = u8(); const authKey = k(); const authority = authTag === 1 ? authKey : null;
  const coinMint = k(), collection = k(), treasury = k(), vault = k(); const unit = u64(), deposit = u64(); const total = u16(), available = u16(), staked = u16(), pending = u16(); const delaySlots = u8();
  const stakeFee = u64(), unstakeFee = u64(), rerollFee = u64(), stakes = u64(), unstakes = u64(), rerolls = u64(); const createdAt = i64();
  return { version, bump, escrowBump, registryBump, paused, decimals, authority, coinMint, collection, treasury, vault, unit, deposit, total, available, staked, pending, delaySlots, stakeFee, unstakeFee, rerollFee, stakes, unstakes, rerolls, createdAt };
}
export function encodeConfig(c) {
  const b = Buffer.alloc(CONFIG_LEN); let o = 0; const u8 = v => { b[o++] = v; }; const k = v => { new PublicKey(v).toBuffer().copy(b, o); o += 32; }; const u16 = v => { b.writeUInt16LE(v, o); o += 2; }; const u64 = v => { b.writeBigUInt64LE(BigInt(v), o); o += 8; }; const i64 = v => { b.writeBigInt64LE(BigInt(v), o); o += 8; };
  u8(c.version); u8(c.bump); u8(c.escrowBump); u8(c.registryBump); u8(c.paused ? 1 : 0); u8(c.decimals); u8(c.authority ? 1 : 0); k(c.authority || PublicKey.default); k(c.coinMint); k(c.collection); k(c.treasury); k(c.vault); u64(c.unit); u64(c.deposit); u16(c.total); u16(c.available); u16(c.staked); u16(c.pending); u8(c.delaySlots); u64(c.stakeFee); u64(c.unstakeFee); u64(c.rerollFee); u64(c.stakes); u64(c.unstakes); u64(c.rerolls); i64(c.createdAt);
  return b;
}
export function decodeSlot(data) {
  const b = Buffer.from(data); if (b.length !== SLOT_LEN || b[0] !== VERSION) throw new Error('not a slot');
  return { version: b[0], bump: b[1], index: b.readUInt16LE(2), state: b[4], asset: key(b, 5), timesStaked: b.readUInt32LE(37), stakedAt: Number(b.readBigInt64LE(41)), lastOwner: key(b, 49), traits: [...b.subarray(81, 89)] };
}
export function encodeSlot(s) {
  const b = Buffer.alloc(SLOT_LEN); b[0] = s.version ?? VERSION; b[1] = s.bump || 0; b.writeUInt16LE(s.index, 2); b[4] = s.state; new PublicKey(s.asset).toBuffer().copy(b, 5); b.writeUInt32LE(s.timesStaked || 0, 37); b.writeBigInt64LE(BigInt(s.stakedAt || 0), 41); new PublicKey(s.lastOwner || PublicKey.default).toBuffer().copy(b, 49); traitBytes(s.traits || []).copy(b, 81); return b;
}
export function decodeTicket(data) {
  const b = Buffer.from(data); if (b.length !== TICKET_LEN || b[0] !== VERSION) throw new Error('not a ticket');
  return { version: b[0], bump: b[1], kind: b[2], owner: key(b, 3), requestSlot: b.readBigUInt64LE(35), nonce: b.readBigUInt64LE(43), createdAt: Number(b.readBigInt64LE(51)) };
}
export function decodeRegistry(data) {
  const b = Buffer.from(data); if (b.length < REGISTRY_HEADER_LEN || b[0] !== VERSION) throw new Error('not a registry');
  const total = b.readUInt16LE(1), count = b.readUInt16LE(3); if (b.length !== registryLen(total)) throw new Error('registry length');
  const assets = []; for (let i = 0; i < total; i++) assets.push(key(b, REGISTRY_HEADER_LEN + i * 32));
  const available = []; const ao = REGISTRY_HEADER_LEN + total * 32; for (let p = 0; p < count; p++) available.push(b.readUInt16LE(ao + p * 2));
  return { version: b[0], total, count, assets, available };
}
/** The atlas account: its header and the art bytes written so far (`len` of them). */
export function decodeAtlas(data) {
  const b = Buffer.from(data); if (b.length < ATLAS_HEADER_LEN || b[0] !== VERSION) throw new Error('not an atlas');
  const len = b.readUInt32LE(4); return { version: b[0], bump: b[1], sealed: b[2] !== 0, len, size: b.length - ATLAS_HEADER_LEN, bytes: b.subarray(ATLAS_HEADER_LEN, ATLAS_HEADER_LEN + Math.min(len, b.length - ATLAS_HEADER_LEN)) };
}
/** The chunks a byte string is written to the chain in: [{ offset, bytes }], `size` each, in order. Pure. */
export function atlasChunks(bytes, size = ATLAS_CHUNK) { const b = Buffer.from(bytes); const out = []; for (let o = 0; o < b.length; o += size) out.push({ offset: o, bytes: b.subarray(o, Math.min(b.length, o + size)) }); return out; }
/** A Core asset's owner, collection, name and uri from its bytes ([key 1][owner 32][update authority tag][pubkey 32][name][uri]). */
export function decodeCoreAsset(data) {
  const b = Buffer.from(data); if (b.length < 34 || b[0] !== 1) throw new Error('not a Core asset');
  const t = b[33]; const collection = t === 2 && b.length >= 66 ? key(b, 34) : null; let o = t === 0 ? 34 : 66; let name = '', uri = '';
  try { const nl = b.readUInt32LE(o); name = b.subarray(o + 4, o + 4 + nl).toString('utf8'); o += 4 + nl; const ul = b.readUInt32LE(o); uri = b.subarray(o + 4, o + 4 + ul).toString('utf8'); } catch {}
  return { owner: key(b, 1), collection, name, uri };
}

// ------------------------------------------------------------------------------------------------ the draw (same arithmetic as the program)
/** The slot hash a ticket draws with, from the SlotHashes sysvar bytes; null while no slot after the request has a hash. */
export function drawHash(slotHashes, requestSlot, delay) {
  const b = Buffer.from(slotHashes); if (b.length < 8) return null; const n = Number(b.readBigUInt64LE(0)); if (n === 0 || b.length < 8 + n * 40) return null;
  const target = BigInt(requestSlot) + BigInt(delay); const entry = i => ({ slot: b.readBigUInt64LE(8 + i * 40), hash: b.subarray(16 + i * 40, 48 + i * 40) });
  const newest = entry(0); if (newest.slot <= BigInt(requestSlot)) return null;
  for (let i = 0; i < n; i++) { const e = entry(i); if (e.slot <= target) return e.slot > BigInt(requestSlot) ? Buffer.from(e.hash) : null; }
  return Buffer.from(newest.hash);
}
export function drawPosition(hash, ticket, available) {
  const seed = createHash('sha256').update(Buffer.concat([Buffer.from(hash), new PublicKey(ticket).toBuffer()])).digest();
  return Number(seed.readBigUInt64LE(0) % BigInt(available));
}
/** The asset a ticket draws right now, from the sysvar bytes and the registry; null when the draw is not ready. */
export function expectedDraw({ slotHashes, ticketKey, ticket, registry, delaySlots }) {
  const hash = drawHash(slotHashes, ticket.requestSlot, delaySlots); if (!hash || registry.count === 0) return null;
  const pos = drawPosition(hash, ticketKey, registry.count); const index = registry.available[pos]; return { index, asset: registry.assets[index], pos };
}

// ------------------------------------------------------------------------------------------------ instructions
const w = (pubkey, isSigner = false) => ({ pubkey: new PublicKey(pubkey), isSigner, isWritable: true });
const r = (pubkey, isSigner = false) => ({ pubkey: new PublicKey(pubkey), isSigner, isWritable: false });
const ix = (programId, keys, data) => new TransactionInstruction({ programId: new PublicKey(programId), keys, data });
export const build = {
  initialize: (a, { authority, collection, treasury, ...params }) => ix(a.programId, [w(authority, true), w(a.config), w(a.registry), w(a.escrow), r(a.coinMint), r(collection), r(a.vault), r(treasury), r(SystemProgram.programId)], encode.initialize(params)),
  registerAsset: (a, { authority, asset, index, traits = [] }) => ix(a.programId, [w(authority, true), w(a.config), w(a.registry), w(slotPda(a.programId, a.config, asset)[0]), r(asset), r(a.escrow), r(SystemProgram.programId)], encode.registerAsset(index, traits)),
  stakeRequest: (a, { user, nonce, treasury }) => ix(a.programId, [w(user, true), w(a.config), w(ticketPda(a.programId, a.config, user, nonce)[0]), w(ataOf(user, a.coinMint)), w(a.vault), r(a.coinMint), r(TOKEN_2022_ID), w(treasury), r(SystemProgram.programId)], encode.stakeRequest(nonce)),
  fulfill: (a, { cranker, ticket, owner, asset, collection }) => ix(a.programId, [w(cranker, true), w(a.config), w(a.registry), w(ticket), w(owner), w(slotPda(a.programId, a.config, asset)[0]), w(asset), r(collection), r(a.escrow), r(SLOT_HASHES_ID), r(MPL_CORE_ID), r(SystemProgram.programId)], encode.fulfill()),
  unstake: (a, { user, asset, collection, treasury }) => ix(a.programId, [w(user, true), w(a.config), w(a.registry), w(slotPda(a.programId, a.config, asset)[0]), w(asset), r(collection), r(a.escrow), w(a.vault), w(ataOf(user, a.coinMint)), r(a.coinMint), r(TOKEN_2022_ID), r(MPL_CORE_ID), w(treasury), r(SystemProgram.programId)], encode.unstake()),
  reroll: (a, { user, asset, nonce, collection, treasury }) => ix(a.programId, [w(user, true), w(a.config), w(a.registry), w(slotPda(a.programId, a.config, asset)[0]), w(asset), r(collection), r(a.escrow), w(ticketPda(a.programId, a.config, user, nonce)[0]), w(treasury), r(MPL_CORE_ID), r(SystemProgram.programId)], encode.reroll(nonce)),
  setFees: (a, { authority, ...fees }) => ix(a.programId, [r(authority, true), w(a.config)], encode.setFees(fees)),
  setAuthority: (a, { authority, next }) => ix(a.programId, [r(authority, true), w(a.config)], encode.setAuthority(next)),
  setPaused: (a, { authority, paused }) => ix(a.programId, [r(authority, true), w(a.config)], encode.setPaused(paused)),
  createAtlas: (a, { authority, size }) => ix(a.programId, [w(authority, true), w(a.config), w(a.atlas), r(SystemProgram.programId)], encode.createAtlas(size)),
  writeAtlas: (a, { authority, offset, bytes }) => ix(a.programId, [r(authority, true), w(a.config), w(a.atlas)], encode.writeAtlas(offset, bytes)),
  sealAtlas: (a, { authority }) => ix(a.programId, [r(authority, true), w(a.config), w(a.atlas)], encode.sealAtlas()),
};
/** The custom error code of a failed simulation/transaction, from its logs or its error object. */
export function customError(err) {
  const s = typeof err === 'string' ? err : String(err?.message || '') + ' ' + (() => { try { return JSON.stringify(err?.logs || err?.err || err || ''); } catch { return ''; } })();
  const m = /custom program error: 0x([0-9a-f]+)/i.exec(s) || /"Custom":(\d+)/.exec(s) || /Custom\((\d+)\)/.exec(s);
  if (!m) return null; return m[0].startsWith('custom program error') ? parseInt(m[1], 16) : Number(m[1]);
}

// ------------------------------------------------------------------------------------------------ chain reads
const chunk = (arr, n) => { const out = []; for (let i = 0; i < arr.length; i += n) out.push(arr.slice(i, i + n)); return out; };
export async function readConfig(connection, a) { const info = await connection.getAccountInfo(a.config, 'confirmed'); if (!info) return null; return decodeConfig(info.data); }
export async function readRegistry(connection, a) { const info = await connection.getAccountInfo(a.registry, 'confirmed'); if (!info) return null; return decodeRegistry(info.data); }
export async function readAtlas(connection, a) { const info = await connection.getAccountInfo(a.atlas, 'confirmed'); if (!info) return null; return decodeAtlas(info.data); }
/** Every slot of ONE vault (the config key sits at bytes 0..32 of the slot's seeds, not its data, so the slots are read through the registry's assets). */
export async function readSlots(connection, a, assets) {
  const out = new Map();
  for (const part of chunk(assets.filter(k => k && !new PublicKey(k).equals(PublicKey.default)), 100)) {
    const keys = part.map(k => slotPda(a.programId, a.config, k)[0]); const infos = await connection.getMultipleAccountsInfo(keys, 'confirmed');
    part.forEach((k, i) => { const info = infos[i]; if (!info) return; try { const s = decodeSlot(info.data); out.set(new PublicKey(k).toBase58(), { ...s, address: keys[i] }); } catch {} });
  }
  return out;
}
/** Every open ticket of the program (every vault), with its address; filtered to one vault by the caller when it knows the config. */
export async function readTickets(connection, a) {
  const list = await connection.getProgramAccounts(a.programId, { commitment: 'confirmed', filters: [{ dataSize: TICKET_LEN }] });
  const out = []; for (const { pubkey, account } of list) { try { out.push({ ...decodeTicket(account.data), address: pubkey }); } catch {} } return out;
}
/** The tickets that belong to this vault: a ticket's PDA is derived from the config, so the derivation is the filter. */
export const ticketsOfVault = (a, tickets) => tickets.filter(t => ticketPda(a.programId, a.config, t.owner, t.nonce)[0].equals(t.address));
/** Owners (and name / uri) of many Core assets at once (100 per RPC call). */
export async function readOwners(connection, assets) {
  const out = new Map(); for (const part of chunk(assets, 100)) { const infos = await connection.getMultipleAccountsInfo(part.map(k => new PublicKey(k)), 'confirmed'); part.forEach((k, i) => { const info = infos[i]; if (!info) return; try { out.set(new PublicKey(k).toBase58(), decodeCoreAsset(info.data)); } catch {} }); } return out;
}
export async function readVaultBalance(connection, a) { try { const b = await connection.getTokenAccountBalance(a.vault, 'confirmed'); return BigInt(b.value.amount); } catch { return 0n; } }
export async function readSlotHashes(connection) { const info = await connection.getAccountInfo(SLOT_HASHES_ID, 'confirmed'); return info ? info.data : null; }

/** The whole vault in one read: what the coin page shows and what the keeper acts on. */
export async function snapshot(connection, programId, coinMint) {
  const a = addresses(programId, coinMint);
  const [config, registry, atlas, allTickets, vaultBalance, slot] = await Promise.all([readConfig(connection, a), readRegistry(connection, a), readAtlas(connection, a), readTickets(connection, a), readVaultBalance(connection, a), connection.getSlot('confirmed')]);
  if (!config || !registry) return { a, config, registry, atlas, friends: [], tickets: [], vaultBalance, slot, initialized: false };
  const tickets = ticketsOfVault(a, allTickets);
  const registered = registry.assets.filter(k => !k.equals(PublicKey.default)).map(k => k.toBase58());
  const [slots, owners] = await Promise.all([readSlots(connection, a, registered), readOwners(connection, registered)]);
  const availableSet = new Set(registry.available);
  const friends = registry.assets.map((asset, index) => {
    const k = asset.toBase58(); if (asset.equals(PublicKey.default)) return { index, asset: null, state: 'unregistered', traits: null };
    const s = slots.get(k); const o = owners.get(k);
    return { index, asset: k, state: s?.state === SLOT_STAKED ? 'staked' : availableSet.has(index) ? 'available' : 'pending', owner: o?.owner?.toBase58() || null, inEscrow: o ? o.owner.equals(a.escrow) : null, timesStaked: s?.timesStaked || 0, stakedAt: s?.stakedAt || 0, lastOwner: s?.lastOwner?.toBase58() || null, traits: s?.traits || null };
  });
  return { a, config, registry, atlas, friends, tickets, vaultBalance, slot, initialized: true };
}
/** Which tickets can be fulfilled now, with the asset each draws (null = not ready yet). */
export async function plannedDraws(connection, a, config, registry, tickets) {
  if (!tickets.length) return [];
  const slotHashes = await readSlotHashes(connection); if (!slotHashes) return [];
  return tickets.map(t => ({ ticket: t, draw: expectedDraw({ slotHashes, ticketKey: t.address, ticket: t, registry, delaySlots: config.delaySlots }) }));
}
