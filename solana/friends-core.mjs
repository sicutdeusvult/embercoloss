// 👾 ui.314 · The Friends module on the real chain: Metaplex Core instructions built offline with umi's builders (no umi RPC: every
// transaction goes out through Ember's sendRaw with its guards), the vault program through solana/friends-vault.mjs, the platform key
// as the collection's update authority, the vault's authority and the payer (the creator paid the mint rent into it at launch). Also the
// transactions a HOLDER signs from the coin page (stake, unstake, reroll, claim a draw), built unsigned for the wallet.
import { Transaction, PublicKey, Keypair, ComputeBudgetProgram, SystemProgram } from '@solana/web3.js';
import { createAssociatedTokenAccountIdempotentInstruction } from '@solana/spl-token';
import { createUmi } from '@metaplex-foundation/umi-bundle-defaults';
import { keypairIdentity, generateSigner, publicKey, createNoopSigner } from '@metaplex-foundation/umi';
import { fromWeb3JsKeypair, toWeb3JsInstruction, toWeb3JsKeypair } from '@metaplex-foundation/umi-web3js-adapters';
import { mplCore, createCollection, create, ruleSet } from '@metaplex-foundation/mpl-core';
import * as V from './friends-vault.mjs';
import { FRIENDS } from './friends.mjs';

export const SYSTEM_PROGRAM = '11111111111111111111111111111111';
const CU = units => ComputeBudgetProgram.setComputeUnitLimit({ units });
/** The Royalties plugin of the collection: `bps` to one address, moved only by the allowlisted programs (+ System for wallet sends, + the vault). Pure. */
export function royaltiesPlugin({ bps, to, allowlist = [], programId }) {
  const list = [...new Set([...allowlist, SYSTEM_PROGRAM, programId].filter(Boolean))];
  return { type: 'Royalties', basisPoints: Number(bps), creators: [{ address: publicKey(String(to)), percentage: 100 }], ruleSet: ruleSet('ProgramAllowList', [list.map(x => publicKey(String(x)))]) };
}
/** A umi that builds instructions only: the identity is the platform key (or a no-op signer for a dry build), the RPC is never called. */
export function builderUmi(authority) {
  const umi = createUmi('http://127.0.0.1:1', { commitment: 'confirmed' }).use(mplCore());
  if (authority?.secretKey) umi.use(keypairIdentity(fromWeb3JsKeypair(authority))); else umi.use({ install(u) { u.identity = createNoopSigner(publicKey(String(authority))); u.payer = u.identity; } });
  return umi;
}
/** The Core instructions that create the collection: returns { instructions (web3), signer (web3 Keypair), collection (base58) }. Pure. */
export function collectionInstructions(umi, { name, uri, royalty }) {
  const signer = generateSigner(umi); const b = createCollection(umi, { collection: signer, name, uri, plugins: royalty ? [royalty] : [] });
  return { instructions: b.getInstructions().map(toWeb3JsInstruction), signer: toWeb3JsKeypair(signer), collection: signer.publicKey.toString() };
}
/** The Core instructions that mint `items` into `owner` (the escrow) under `collection`: one create per item. Pure. */
export function mintInstructions(umi, { collection, owner, items }) {
  const coll = { publicKey: publicKey(String(collection)), oracles: [], lifecycleHooks: [] }; const out = [];
  for (const it of items) { const signer = generateSigner(umi); const b = create(umi, { asset: signer, collection: coll, name: it.name, uri: it.uri, owner: publicKey(String(owner)) }); out.push({ index: it.index, asset: signer.publicKey.toString(), signer: toWeb3JsKeypair(signer), instructions: b.getInstructions().map(toWeb3JsInstruction) }); }
  return out;
}

/** The chain io of the lane. `deps` lets the suite hand in a fake connection/send; production reads Ember's. */
export async function liveIo({ log = () => {}, deps = {} } = {}) {
  const D = deps.dbc || await import('./dbc.mjs'); const conn = deps.connection || D.solanaConnection(); const platform = deps.platform || D.platformKeypair();
  const programId = FRIENDS.programId(); if (!programId) throw new Error('FRIENDS_PROGRAM_ID is not set');
  const umi = builderUmi(platform);
  const send = deps.send || (async (ixs, signers, { units = 400_000 } = {}) => {
    const tx = new Transaction(); tx.add(CU(units), ...ixs); D.withPriorityFee(tx); tx.feePayer = platform.publicKey;
    const bh = await conn.getLatestBlockhash('confirmed'); tx.recentBlockhash = bh.blockhash; tx.sign(platform, ...signers);
    const sig = await D.sendRaw(tx.serialize(), { lastValidBlockHeight: bh.lastValidBlockHeight }); return sig;
  });
  const a = l => V.addresses(programId, l.mint);
  return {
    platform: () => platform.publicKey.toBase58(), programId, connection: conn,
    async createCollection(l, { uri, royaltyBps, royaltyTo, allowlist }) {
      const royalty = royaltiesPlugin({ bps: royaltyBps, to: royaltyTo, allowlist, programId });
      const c = collectionInstructions(umi, { name: `${String(l.name || l.symbol).slice(0, 24)} Friends`, uri, royalty });
      const sig = await send(c.instructions, [c.signer], { units: 200_000 }); log(`collection ${c.collection} · ${sig}`); return { collection: c.collection, sig };
    },
    async initVault(l, { collection, unit, deposit, total, delaySlots, fees }) {
      const ad = a(l); const ixs = [createAssociatedTokenAccountIdempotentInstruction(platform.publicKey, ad.vault, ad.escrow, ad.coinMint, V.TOKEN_2022_ID, V.ATA_PROGRAM_ID), V.build.initialize(ad, { authority: platform.publicKey, collection: new PublicKey(collection), treasury: platform.publicKey, unit, deposit, total, delaySlots, stakeFee: BigInt(Math.round(fees.stakeSol * 1e9)), unstakeFee: BigInt(Math.round(fees.unstakeSol * 1e9)), rerollFee: BigInt(Math.round(fees.rerollSol * 1e9)) })];
      const sig = await send(ixs, [], { units: 200_000 }); return { sig };
    },
    async createAtlas(l, { size }) { const sig = await send([V.build.createAtlas(a(l), { authority: platform.publicKey, size })], [], { units: 100_000 }); return { sig }; },
    async writeAtlas(l, { offset, bytes }) { const sig = await send([V.build.writeAtlas(a(l), { authority: platform.publicKey, offset, bytes })], [], { units: 100_000 }); return { sig }; },
    async sealAtlas(l) { const sig = await send([V.build.sealAtlas(a(l), { authority: platform.publicKey })], [], { units: 50_000 }); return { sig }; },
    async mintFriends(l, { collection, items }) {
      const ad = a(l); const built = mintInstructions(umi, { collection, owner: ad.escrow.toBase58(), items });
      const sig = await send(built.flatMap(b => b.instructions), built.map(b => b.signer), { units: 100_000 * built.length + 50_000 });
      return { minted: built.map(b => ({ index: b.index, asset: b.asset })), sig };
    },
    async registerFriends(l, { items }) { const ad = a(l); const sig = await send(items.map(it => V.build.registerAsset(ad, { authority: platform.publicKey, asset: new PublicKey(it.asset), index: it.index, traits: it.traits })), [], { units: 60_000 * items.length + 20_000 }); return { sig }; },
    async registeredIndices(l) { const reg = await V.readRegistry(conn, a(l)); return reg ? reg.assets.filter(k => !k.equals(PublicKey.default)).length : 0; },
    async plannedDraws(l) {
      const ad = a(l); const [config, registry, all] = await Promise.all([V.readConfig(conn, ad), V.readRegistry(conn, ad), V.readTickets(conn, ad)]); if (!config || !registry) return [];
      const tickets = V.ticketsOfVault(ad, all); if (!tickets.length) return []; return V.plannedDraws(conn, ad, config, registry, tickets);
    },
    async fulfill(l, { ticket, draw }) { const ad = a(l); const cfg = await V.readConfig(conn, ad); const sig = await send([V.build.fulfill(ad, { cranker: platform.publicKey, ticket: ticket.address, owner: ticket.owner, asset: draw.asset, collection: cfg.collection })], [], { units: 200_000 }); return { sig }; },
    async snapshot(l) { return V.snapshot(conn, programId, l.mint); },
  };
}

// ------------------------------------------------------------------------------------------------ the holder's transactions (unsigned, for the wallet)
const PRIORITY = () => { const micro = Number(process.env.SOLANA_PRIORITY_FEE_MICROLAMPORTS || 0); return micro > 0 ? [ComputeBudgetProgram.setComputeUnitPrice({ microLamports: micro })] : []; };
async function wrap(connection, feePayer, ixs) { const tx = new Transaction({ feePayer: new PublicKey(feePayer), ...(await connection.getLatestBlockhash('confirmed')) }); tx.add(...PRIORITY(), ...ixs); return tx; }
export const toBase64 = tx => tx.serialize({ requireAllSignatures: false, verifySignatures: false }).toString('base64');
/** Stake: the holder sends `deposit` coins to the vault and gets a ticket; the keeper's watch draws within seconds. */
export async function stakeTx(connection, a, cfg, { user, nonce = Date.now() }) {
  const [ticket] = V.ticketPda(a.programId, a.config, user, nonce);
  const tx = await wrap(connection, user, [CU(120_000), V.build.stakeRequest(a, { user, nonce, treasury: cfg.treasury })]);
  return { transaction: toBase64(tx), nonce: String(nonce), ticket: ticket.toBase58(), note: `stake ${cfg.deposit} raw (${cfg.unit} land) for ticket ${ticket.toBase58().slice(0, 6)}…` };
}
/** Unstake: the Friend goes back to the escrow, `unit` coins come out to the holder's own account (created if missing). */
export async function unstakeTx(connection, a, cfg, { user, asset }) {
  const ata = V.ataOf(user, a.coinMint); const ixs = [CU(160_000), createAssociatedTokenAccountIdempotentInstruction(new PublicKey(user), ata, new PublicKey(user), a.coinMint, V.TOKEN_2022_ID, V.ATA_PROGRAM_ID), V.build.unstake(a, { user, asset, collection: cfg.collection, treasury: cfg.treasury })];
  return { transaction: toBase64(await wrap(connection, user, ixs)), note: `unstake ${String(asset).slice(0, 6)}…` };
}
/** Reroll: the Friend goes back, a new ticket draws another one; the coins stay in the vault. */
export async function rerollTx(connection, a, cfg, { user, asset, nonce = Date.now() }) {
  const [ticket] = V.ticketPda(a.programId, a.config, user, nonce);
  const tx = await wrap(connection, user, [CU(160_000), V.build.reroll(a, { user, asset, nonce, collection: cfg.collection, treasury: cfg.treasury })]);
  return { transaction: toBase64(tx), nonce: String(nonce), ticket: ticket.toBase58(), note: `reroll ${String(asset).slice(0, 6)}…` };
}
/** Claim: fulfil one's own ticket (permissionless), when the keeper is slow or away. */
export async function claimTx(connection, a, cfg, { user, ticket, asset }) {
  const tx = await wrap(connection, user, [CU(200_000), V.build.fulfill(a, { cranker: user, ticket, owner: user, asset, collection: cfg.collection })]);
  return { transaction: toBase64(tx), note: `claim ${String(ticket).slice(0, 6)}… with ${String(asset).slice(0, 6)}…` };
}
/** The SOL the launch moves from the creator to the platform wallet for the mint rent. Pure. */
export const mintFeeInstruction = ({ creator, platform, lamports }) => SystemProgram.transfer({ fromPubkey: new PublicKey(creator), toPubkey: new PublicKey(platform), lamports: Number(lamports) });
export const keypairOf = secret => Keypair.fromSecretKey(Uint8Array.from(secret));
