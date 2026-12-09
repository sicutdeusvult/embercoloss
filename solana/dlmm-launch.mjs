// 🟣 A launch on Meteora DLMM Pro, start to open. The creator signs ONE transaction, as before; the platform key does the rest in the seconds after.
//
//   THE CREATOR'S TRANSACTION   creates the coin's mint with its metadata, mints the whole supply (the part for the pool to the platform's
//                               account, the part an add-on reserves to an escrow account that is only released at graduation), gives up the
//                               mint authority for good, and pays the platform the launch cost: the rent of the pool, of its two positions and
//                               of their price ticks, which the platform lays out a moment later. From that transaction on the supply is fixed
//                               and nobody but the platform and the escrow holds a single coin, which is why nobody can open the coin's launch
//                               pool before Ember does (the program asks the pool's payer to hold both tokens).
//   THE PLATFORM, RIGHT AFTER   1. creates the launch pool (solana/dlmm-chain.mjs: the bonding-curve gate, the opening point a few seconds
//                                  ahead, the fee schedule) and opens two positions it owns;
//                               2. deposits THE CURVE (the coins for sale, one range or sixteen) and THE RESERVE (the coins the curve does not
//                                  sell, as asks above the graduation price), and locks the reserve position for good;
//                               3. on a toll coin, collects and burns the transfer fee those deposits were charged, so the supply is exactly
//                                  what the coin says.
//                               Every step is derived from what the chain shows, so a launch that was interrupted (a restart, an RPC that went
//                               quiet) is picked up where it stopped (completeLaunch, resumeLaunches): nothing is ever sent twice.
//   THE OPENING                 trading opens at the pool's activation point, SOLANA_DLMM_OPEN_SLOTS slots after the pool is created (90,
//                               about 36 seconds): time for the liquidity to be in place, and the same moment for everyone. On a Block 0
//                               coin that opening block pays 90% to the coin's own fee pot, like the creation block of a curve did.
import { createHash } from 'node:crypto';
import { Keypair, PublicKey, SystemProgram, Transaction, TransactionInstruction, ComputeBudgetProgram } from '@solana/web3.js';
import { AuthorityType, ExtensionType, LENGTH_SIZE, MINT_SIZE, TOKEN_2022_PROGRAM_ID, TOKEN_PROGRAM_ID, TYPE_SIZE, createAssociatedTokenAccountIdempotentInstruction, createBurnInstruction, createCloseAccountInstruction, createHarvestWithheldTokensToMintInstruction, createInitializeMetadataPointerInstruction, createInitializeMint2Instruction, createInitializeMintInstruction, createInitializeTransferFeeConfigInstruction, createMintToInstruction, createSetAuthorityInstruction, createTransferCheckedInstruction, createWithdrawWithheldTokensFromMintInstruction, getMintLen } from '@solana/spl-token';
import { createInitializeInstruction, createUpdateAuthorityInstruction, pack } from '@solana/spl-token-metadata';
import { D, SDK, budgetFor } from './dlmmpro.mjs';
import * as X from './dlmm-chain.mjs';
import { planLaunch, planToJson, planFromJson, planReserve, lockRanges, TICK_SPACING, BPS } from './dlmm-curve.mjs';

const pk = v => (v instanceof PublicKey ? v : new PublicKey(String(v)));
const b58 = v => (v?.toBase58 ? v.toBase58() : String(v || ''));
const METAPLEX = new PublicKey('metaqbxxUerdq28cj1RbAWkYQm3ybzjb6a8bt518x1s');
const U64_MAX = (1n << 64n) - 1n;
export const LEGACY_LIMIT = 1232;

/** The engine new launches use: DLMM Pro. SOLANA_LAUNCH_ENGINE=dbc is the way back to the bonding-curve program (the code is all still there, and
 *  every coin launched on it keeps running on it whatever this says). */
export const launchEngine = () => (String(process.env.SOLANA_LAUNCH_ENGINE || 'dlmm').trim().toLowerCase() === 'dbc' ? 'dbc' : 'dlmm');
/** Slots between the pool's creation and the opening of trading. */
export const openSlots = () => { const n = Math.round(Number(process.env.SOLANA_DLMM_OPEN_SLOTS || 90)); return Number.isFinite(n) ? Math.max(20, Math.min(3000, n)) : 90; };
/** For how many days after its launch a coin's pool takes liquidity from the platform only (SOLANA_DLMM_LP_DELAY_DAYS, 0 to 30; 30 unless set: the
 *  most Meteora's program accepts). After graduation a launch pool is open to every liquidity provider, and in a pool of price ranges a narrow
 *  band around the price earns most of the fees for little money: measured on the program, 3x the locked liquidity in a band of +-5% (about
 *  9 SOL beside a pool of 59) took 75% of them. Those fees are the coin's: what its creator and its module are paid from. 0 leaves the pool as
 *  Meteora makes it: open to all from graduation. */
export const lpDelayDays = () => { const raw = process.env.SOLANA_DLMM_LP_DELAY_DAYS; const n = raw === undefined || String(raw).trim() === '' ? 30 : Number(raw); return Number.isFinite(n) ? Math.max(0, Math.min(30, n)) : 30; };
/** The point (a slot, or a second on the timestamp clock) from which the pool's time gate lets anybody add liquidity. Never before the opening,
 *  and never further than the program takes: 2,592,000 seconds, or 10,368,000 slots, after the pool's creation (less an hour here, for a clock
 *  read that runs ahead of the block the pool lands in). A day is 216,000 slots (400 ms each). Pure. */
export function lpPointFor({ clock, now, openPoint, days = lpDelayDays() }) {
  const slot = clock === 'slot'; const perDay = slot ? 216_000n : 86_400n; const farthest = (slot ? 10_368_000n : 2_592_000n) - perDay / 24n;
  const d = Number(days); const want = BigInt(Math.round((Number.isFinite(d) && d > 0 ? d : 0) * Number(perDay))); const point = BigInt(now) + (want < farthest ? want : farthest);
  return point > BigInt(openPoint) ? point : BigInt(openPoint);
}
/** Coins kept out of a toll coin's pool so the burn that follows its deposits always has what it needs (base units; see tollOf). */
const TOLL_SPARE = 64n;

/** The account the reserved supply (Graduation Airdrop, Finisher, Gift, fomode) waits in until graduation: owned by a key only this platform key can
 *  derive, for this mint alone. Nothing but the graduation moves it. */
export async function escrowFor(mint) { const p = await D.platform(); return Keypair.fromSeed(createHash('sha256').update('ember/dlmm/bag/v1\n').update(Buffer.from(p.secretKey.slice(0, 32))).update(`\n${b58(mint)}`).digest()); }

/** The transfer-fee arithmetic of a toll coin, as Token-2022 does it (no cap on the fee): what `gross` sent loses, and what must be sent for `net`
 *  to arrive. Identity when the coin has no toll. Pure. */
export function tollOf(bps) {
  const b = BigInt(Math.max(0, Math.round(Number(bps) || 0))); if (b <= 0n) return { bps: 0, fee: () => 0n, net: v => BigInt(v), gross: v => BigInt(v) };
  const fee = gross => { const g = BigInt(gross); return g <= 0n ? 0n : (g * b + BPS - 1n) / BPS; };
  const gross = net => { const n = BigInt(net); if (n <= 0n) return 0n; let g = (n * BPS + (BPS - b) - 1n) / (BPS - b); while (g - fee(g) < n) g += 1n; while (g > n && (g - 1n) - fee(g - 1n) >= n) g -= 1n; return g; };
  return { bps: Number(b), fee, net: g => BigInt(g) - fee(g), gross };
}

/**
 * The plan of a launch from Ember's own terms. Pure.
 * @param p { quoteDecimals, quoteUsd, openUsd, graduateUsd, supplyRaw, bagRaw, migrationFeeBps, weights (null = classic), tollBps }
 * @returns { plan, genesisTollRaw, platformRaw }: `platformRaw` is what the creator's transaction mints to the platform (the pool's coins, plus on
 *          a toll coin the fee its deposits will be charged, burned right after them).
 */
export function launchPlan({ quoteDecimals, quoteUsd, openUsd, graduateUsd, supplyRaw, bagRaw = 0n, migrationFeeBps = 0, weights = null, tollBps = 0, tickSpacing = TICK_SPACING }) {
  const toll = tollOf(tollBps); const spare = toll.bps ? TOLL_SPARE : 0n;
  const plan = planLaunch({ quoteDecimals, quoteUsd, openUsd, graduateUsd, supplyRaw: BigInt(supplyRaw) - spare, bagRaw, migrationFeeBps, weights, tickSpacing });
  plan.supplyRaw = BigInt(supplyRaw); plan.dustRaw += spare; /* the spare is the platform's dust: outside the pool, inside the supply */
  /* a toll coin's two deposits are each one transfer: what they are charged is minted on top and burned after them. A few units of slack per slot
     cover a program that rounds each slot on its own; whatever is not used is burned with the rest. */
  const slack = BigInt(plan.ranges.length + 4);
  const genesisTollRaw = toll.bps ? (toll.gross(plan.curveTokens) - plan.curveTokens) + (toll.gross(plan.reserveTokens) - plan.reserveTokens) + slack : 0n;
  return { plan, genesisTollRaw, platformRaw: plan.supplyRaw - plan.bagRaw + genesisTollRaw };
}

// ---- the creator's transaction ----------------------------------------------------------------------------------------------------------------
const borshString = s => { const b = Buffer.from(String(s), 'utf8'); const n = Buffer.alloc(4); n.writeUInt32LE(b.length); return Buffer.concat([n, b]); };
export const metadataAddress = mint => PublicKey.findProgramAddressSync([Buffer.from('metadata'), METAPLEX.toBuffer(), pk(mint).toBuffer()], METAPLEX)[0];
/** Metaplex CreateMetadataAccountV3 for a classic SPL mint: name, symbol and uri, no royalties, no creators, immutable. The mint authority signs. */
export function metadataInstruction({ mint, mintAuthority, payer, name, symbol, uri }) {
  const data = Buffer.concat([Buffer.from([33]), borshString(name), borshString(symbol), borshString(uri), Buffer.from([0, 0 /* seller fee */, 0 /* creators */, 0 /* collection */, 0 /* uses */, 0 /* is_mutable */, 0 /* collection details */])]);
  return new TransactionInstruction({ programId: METAPLEX, data, keys: [{ pubkey: metadataAddress(mint), isSigner: false, isWritable: true }, { pubkey: pk(mint), isSigner: false, isWritable: false }, { pubkey: pk(mintAuthority), isSigner: true, isWritable: false }, { pubkey: pk(payer), isSigner: true, isWritable: true }, { pubkey: pk(mintAuthority), isSigner: false, isWritable: false } /* update authority: nothing to update, the record is immutable */, { pubkey: SystemProgram.programId, isSigner: false, isWritable: false }] });
}
/** Rent of a metadata account as Metaplex sizes it (679 bytes, plus its one-off 0.01 SOL creation fee since 2023). */
const METADATA_BYTES = 679; const METADATA_FEE = 10_000_000;
export function metadataRules({ name, symbol, uri }) {
  if (Buffer.byteLength(String(name || ''), 'utf8') > 32) throw new Error('the name must be at most 32 bytes (about 32 letters; an emoji counts for four)');
  if (Buffer.byteLength(String(symbol || ''), 'utf8') > 10) throw new Error('the symbol must be at most 10 bytes');
  if (Buffer.byteLength(String(uri || ''), 'utf8') > 200) throw new Error('the metadata address is too long (200 bytes at most)');
}
/**
 * The instructions that make the coin, in the creator's transaction: the mint (classic SPL with a Metaplex record; Token-2022 with the transfer
 * fee and its own metadata for a toll coin), the supply, and the end of the mint authority. Returns { instructions, rentLamports }.
 */
export async function mintInstructions({ creator, mint, platform, escrowOwner = null, name, symbol, uri, decimals, platformRaw, bagRaw = 0n, tollBps = 0 }) {
  const conn = await D.conn(); const payer = pk(creator), m = pk(mint), holder = pk(platform); const out = []; let rent = 0;
  const P = tollBps > 0 ? TOKEN_2022_PROGRAM_ID : TOKEN_PROGRAM_ID; const ata = owner => X.ataOf(m, owner, P);
  if (tollBps > 0) {
    const mintLen = getMintLen([ExtensionType.TransferFeeConfig, ExtensionType.MetadataPointer]); const metaLen = TYPE_SIZE + LENGTH_SIZE + pack({ mint: m, name, symbol, uri, updateAuthority: payer, additionalMetadata: [] }).length;
    rent = await conn.getMinimumBalanceForRentExemption(mintLen + metaLen);
    out.push(SystemProgram.createAccount({ fromPubkey: payer, newAccountPubkey: m, space: mintLen, lamports: rent, programId: P }),
      createInitializeTransferFeeConfigInstruction(m, null /* the toll can never be changed */, holder /* the platform collects it (solana/toll.mjs) */, Number(tollBps), U64_MAX, P),
      createInitializeMetadataPointerInstruction(m, null, m, P), createInitializeMintInstruction(m, decimals, payer, null, P),
      createInitializeInstruction({ programId: P, metadata: m, updateAuthority: payer, mint: m, mintAuthority: payer, name, symbol, uri }), createUpdateAuthorityInstruction({ programId: P, metadata: m, oldAuthority: payer, newAuthority: null }));
  } else {
    rent = await conn.getMinimumBalanceForRentExemption(MINT_SIZE);
    out.push(SystemProgram.createAccount({ fromPubkey: payer, newAccountPubkey: m, space: MINT_SIZE, lamports: rent, programId: P }), createInitializeMint2Instruction(m, decimals, payer, null, P), metadataInstruction({ mint: m, mintAuthority: payer, payer, name, symbol, uri }));
    rent += await conn.getMinimumBalanceForRentExemption(METADATA_BYTES) + METADATA_FEE;
  }
  out.push(createAssociatedTokenAccountIdempotentInstruction(payer, ata(holder), holder, m, P), createMintToInstruction(m, ata(holder), payer, BigInt(platformRaw), [], P));
  if (BigInt(bagRaw) > 0n) { if (!escrowOwner) throw new Error('a reserved supply needs its escrow'); out.push(createAssociatedTokenAccountIdempotentInstruction(payer, ata(escrowOwner), pk(escrowOwner), m, P), createMintToInstruction(m, ata(escrowOwner), payer, BigInt(bagRaw), [], P)); }
  out.push(createSetAuthorityInstruction(m, payer, AuthorityType.MintTokens, null, [], P)); /* the supply is fixed from here on */
  return { instructions: out, rentLamports: rent, program: P };
}

/** What the platform lays out for a launch after the creator's transaction, in lamports: rent that stays with the pool (the pool, its reserves, the
 *  locked position, the price ticks), rent that comes back when the curve position is closed at graduation (returned to the creator's wallet), and
 *  network fees. Measured against dlmm-pro 0.1.0 on LiteSVM (tests/dlmm-launch.test.mjs asserts it covers what the platform really paid) and
 *  rounded up: the creator pays it to the platform inside the launch transaction, and it is printed in the studio before the signature. */
export function launchCostLamports({ bands = 1, toll = false, priorityMicroLamports = Number(process.env.SOLANA_PRIORITY_FEE_MICROLAMPORTS || 100_000) } = {}) {
  const pool = 11_900_000;                                  /* the pool account, its oracle and its two reserves (measured: 11,791,400 with its transaction's fee) */
  const positions = 34_750_000 + 3_210_000 * (Math.max(1, bands) - 1); /* the two positions: their NFTs, their accounts (the locked one holds three ranges) and the price ticks they are first to use; 3.21M more per extra band of a shaped curve */
  const deposit = 2_100_000;                                /* the platform's account of the pair token (wrapped SOL is re-made for every launch) */
  const price = Math.max(0, Number(priorityMicroLamports) || 0); const fees = 6 * 5_000 + Math.ceil(1_300_000 * price / 1_000_000) + (toll ? 30_000 : 0); /* six signatures at most, about 1.3M compute units in all */
  return Math.ceil((pool + positions + deposit + fees) * 1.02 / 100_000) * 100_000;
}
/** What the creator's whole launch costs in SOL, for the studio (before anything is built): the platform's part above, the coin's own rent (mint and metadata; Metaplex takes
 *  0.01 SOL for a classic coin's record), the accounts the supply is minted into. `back` is what returns to the creator's wallet when the curve position is closed at graduation. */
export function launchCostEstimate({ bands = 1, toll = false, bag = false } = {}) {
  const platform = launchCostLamports({ bands, toll }); const mint = toll ? 4_600_000 : 17_100_000; const accounts = 2_100_000 * (bag ? 2 : 1); const total = platform + mint + accounts + 15_000;
  return { lamports: total, sol: total / 1e9, platformLamports: platform, mintLamports: mint, backLamports: 11_500_000 + 3_117_000 * (Math.max(1, bands) - 1) };
}

/**
 * Build the creator's launch transaction (unsigned, no blockhash) and the record of the launch.
 * @returns { tx, pool, dlmm, costLamports, mintRentLamports, escrow }
 */
export async function buildLaunch({ creator, payer = creator, mint, name, symbol, uri, quoteMint, quoteDecimals, quoteUsd, quoteProgram = null, feeBps, graduateUsd, openUsd, supplyRaw, baseDecimals = 6, bagRaw = 0n, migrationFeeBps = 0, weights = null, addons = {}, tollBps = 0 }) {
  metadataRules({ name, symbol, uri }); const platform = (await D.platform()).publicKey; const signerPk = pk(payer);
  const { plan, genesisTollRaw, platformRaw } = launchPlan({ quoteDecimals, quoteUsd, openUsd, graduateUsd, supplyRaw, bagRaw, migrationFeeBps, weights, tollBps });
  const escrow = plan.bagRaw > 0n ? await escrowFor(mint) : null;
  const made = await mintInstructions({ creator: signerPk, mint, platform, escrowOwner: escrow?.publicKey || null, name, symbol, uri, decimals: baseDecimals, platformRaw, bagRaw: plan.bagRaw, tollBps });
  const costLamports = launchCostLamports({ bands: plan.ranges.length, toll: tollBps > 0 });
  const tx = new Transaction(); const b = budgetFor(260_000); tx.add(ComputeBudgetProgram.setComputeUnitLimit({ units: b.limit })); if (b.price) tx.add(ComputeBudgetProgram.setComputeUnitPrice({ microLamports: b.price }));
  tx.add(...made.instructions); if (!signerPk.equals(platform)) tx.add(SystemProgram.transfer({ fromPubkey: signerPk, toPubkey: platform, lamports: costLamports })); /* a launch the platform itself signs (an agent's, a side's) has nothing to pay itself */
  const l = { mint: b58(mint), quoteMint: b58(quoteMint), toll: tollBps > 0 ? { bps: tollBps } : null, quoteProgram }; const a = await X.addressesOf(l);
  const dlmm = { ...planToJson(plan), stage: 'new', clock: X.clockOf(addons), openSlots: openSlots(), reserveX: a.reserveX.toBase58(), reserveY: a.reserveY.toBase58(), curveNft: a.curveNft.publicKey.toBase58(), lockNft: a.lockNft.publicKey.toBase58(), ...(escrow ? { escrow: escrow.publicKey.toBase58() } : {}), ...(genesisTollRaw > 0n ? { genesisTollRaw: genesisTollRaw.toString() } : {}), costLamports, payer: signerPk.toBase58(), creator: b58(creator) };
  return { tx, pool: a.pool.toBase58(), dlmm, plan, costLamports, mintRentLamports: made.rentLamports, escrow, baseProgram: made.program.equals(TOKEN_2022_PROGRAM_ID) ? 'token-2022' : 'spl-token' };
}

// ---- the platform's part ----------------------------------------------------------------------------------------------------------------------
const MEMO_PROGRAM_ID = new PublicKey('MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr'); const MARK_UNITS = 40_000; /* what the Memo program spends on one signer and a short text, with room */
/**
 * The launchpad's mark on a launch: the Memo `ember-launchpad:<SYMBOL>`, signed by the launch signer (SOLANA_LAUNCH_SIGNER_KEYPAIR; the platform wallet without it). It is
 * the mark a curve launch carried, from the same wallet. A curve launch was ONE transaction, which made the coin and its pool, so one mark covered both. A DLMM Pro launch is
 * two: the creator's, which makes the coin (dbc.mjs prepareLaunch adds the mark there, as it always did), and the platform's, which makes the pool. This is the mark of the
 * second, so an indexer or a terminal finds the same signer whether it watches new mints or new DLMM Pro pools. The Memo program refuses a transaction whose named signer
 * did not sign, so the mark cannot be worn by anybody else. Returns { ix, signers, signer }: the signer is not listed twice when it is the platform itself.
 */
export async function launchMark(l, platform) {
  const who = await D.launchSigner(); const text = `ember-launchpad:${l.symbol}`;
  return { signer: who.publicKey.toBase58(), text, signers: who.publicKey.equals(pk(platform)) ? [] : [who], ix: new TransactionInstruction({ programId: MEMO_PROGRAM_ID, keys: [{ pubkey: who.publicKey, isSigner: true, isWritable: false }], data: Buffer.from(text) }) };
}
const tokenAmountOf = info => (info && info.data.length >= 72 ? info.data.readBigUInt64LE(64) : 0n);
/** The wire size of a legacy transaction carrying these instructions behind the two compute-budget instructions every platform transaction starts with. */
const sizeOf = (ixs, payer) => { const t = new Transaction().add(ComputeBudgetProgram.setComputeUnitLimit({ units: 1 }), ComputeBudgetProgram.setComputeUnitPrice({ microLamports: 1 }), ...ixs); t.feePayer = payer; t.recentBlockhash = '11111111111111111111111111111111'; try { return t.serialize({ requireAllSignatures: false, verifySignatures: false }).length; } catch { return Infinity; } };
/** Pack ordered steps into as few legacy transactions as fit: a step is never split, and the order never changes. */
export function packSteps(steps, payer) {
  const out = []; let cur = null;
  for (const s of steps) { const merged = cur ? { name: `${cur.name}+${s.name}`, ixs: [...cur.ixs, ...s.ixs], signers: [...cur.signers, ...(s.signers || [])], units: cur.units + (s.units || 0) } : null;
    if (merged && sizeOf(merged.ixs, payer) <= LEGACY_LIMIT) cur = merged; else { if (cur) out.push(cur); cur = { name: s.name, ixs: [...s.ixs], signers: [...(s.signers || [])], units: s.units || 0 }; if (sizeOf(cur.ixs, payer) > LEGACY_LIMIT) throw new X.DlmmError('TOO_LARGE', `the ${s.name} step does not fit one transaction`); } }
  if (cur) out.push(cur); return out;
}
/** What is on chain of a launch right now. */
export async function launchState(l) {
  const S = await SDK(); const conn = await D.conn(); const a = await X.addressesOf(l); const plan = planFromJson(l.dlmm);
  const [st, curve, lock, accounts] = await Promise.all([X.readPool(a.pool), X.readPosition(a.curveNft.publicKey), X.readPosition(a.lockNft.publicKey), conn.getMultipleAccountsInfo([a.platformX, a.platformY, a.x, a.reserveX], 'confirmed')]);
  return { S, conn, a, plan, st, curve, lock, platformX: tokenAmountOf(accounts[0]), platformY: tokenAmountOf(accounts[1]), mintExists: Boolean(accounts[2]), reserveX: tokenAmountOf(accounts[3]) };
}
const filled = pos => pos.exists && pos.slots.some(s => s.unlocked + s.locked + s.vesting > 0n);
/**
 * Finish a launch whose creator transaction has landed: pool, positions, liquidity, lock (and a toll coin's burn). Idempotent: every step is
 * decided from the chain, so calling it again after an interruption continues where the last call stopped. `save(patch)` merges into the
 * launch's `dlmm` record. Returns { stage, signatures, openPoint, opensAt, missedOpening }.
 */
export async function completeLaunch(l, { save = () => {}, log = () => {} } = {}) {
  const platform = await D.platform(); const owner = platform.publicKey; const signatures = []; const toll = tollOf(l.toll?.bps || 0);
  const send = async (step) => { const tx = new Transaction(); const b = budgetFor(step.units || 300_000); tx.add(ComputeBudgetProgram.setComputeUnitLimit({ units: b.limit })); if (b.price) tx.add(ComputeBudgetProgram.setComputeUnitPrice({ microLamports: b.price })); tx.add(...step.ixs); const sig = await D.send(tx, [platform, ...(step.signers || [])]); signatures.push(sig); log(`  ${l.symbol} · launch: ${step.name} · ${sig}`); return sig; };
  let s = await launchState(l); const { a, plan } = s; const spacing = plan.tickSpacing; let missedOpening = false;
  if (!s.mintExists) throw new X.DlmmError('NO_MINT', 'the coin does not exist on chain yet: the creator transaction has not landed');
  // 1) the pool. Nobody else can have made it: the platform and the escrow hold every coin there is.
  if (!s.st.exists) {
    const need = plan.curveTokens + plan.reserveTokens; if (s.platformX < need) throw new X.DlmmError('SUPPLY', `the platform holds ${s.platformX} of the coin, the pool needs ${need}`);
    const pair = await X.pairSupport(l.quoteMint); if (!pair.open) throw new X.DlmmError('PAIR', pair.why);
    if (l.quoteMint !== X.WSOL_MINT && s.platformY <= 0n) throw new X.DlmmError('PAIR_PROOF', `the platform wallet must hold some ${l.quoteTicker || 'of the pair token'} to open a pool on it (any amount: the program asks the pool's payer for proof of both tokens)`);
    const clock = await X.chainClock(); const slots = BigInt(l.dlmm.openSlots || openSlots()); const openPoint = l.dlmm.clock === 'slot' ? clock.slot + slots : clock.timestamp + (slots * 2n + 4n) / 5n + 2n;
    /* Everybody else's liquidity waits until the liquidity point, graduated or not: SOLANA_DLMM_LP_DELAY_DAYS as it is set NOW (so a setting corrected after a
       failure is what a resumed opening uses). The program's limit on that point is not ours to set: if the program on chain refuses the point, the pool is
       made with the longest of 7 days, 1 day or none that it takes, and the record and the log say so. A launch is never left without its pool over this. */
    const now0 = l.dlmm.clock === 'slot' ? clock.slot : clock.timestamp; const want = lpDelayDays(); const ladder = [want, ...[7, 1, 0].filter(d => d < want)];
    const mark = await launchMark(l, owner); /* the launch signer signs the transaction that makes the pool, as it signed the one that made the coin */
    for (const days of ladder) { const lpPoint = lpPointFor({ clock: l.dlmm.clock, now: now0, openPoint, days });
      try { const parameters = await X.launchParameters({ plan, feeBps: l.feeBps, addons: addonsOf(l), authority: owner, openPoint, lpPoint });
        const poolSig = await send({ name: 'pool', units: 180_000 + MARK_UNITS, signers: mark.signers, ixs: [...await X.initPoolInstructions({ a, creator: l.dlmm.creator || l.creatorWallet, parameters, badge: pair.badge }), mark.ix] });
        save({ poolSig, launchSigner: mark.signer });
        if (days !== want) { save({ lpFallback: { wanted: want, days } }); log(`  ${l.symbol} · launch: ⚠ the program refused a liquidity point ${want} days away: this pool keeps other liquidity out for ${days} day(s) only. Set SOLANA_DLMM_LP_DELAY_DAYS to what the program accepts (docs/dlmm-launch.md, "Other liquidity providers").`); }
        break; }
      catch (e) { const refused = days > 0 && lpPoint > openPoint && /Invalid parameters|InvalidParameters|Custom\(6037\)|"Custom":\s*6037|0x1795/i.test(`${e?.message || e}\n${(e?.logs || []).join('\n')}`); if (!refused) throw e; } }
    /* a pool of RPC nodes can answer the next read from a node that is a slot behind the one that confirmed the transaction: ask again for a few seconds before giving the launch to the next pass */
    for (let i = 0; i < 12; i++) { s = await launchState(l); if (s.st.exists) break; await new Promise(r => setTimeout(r, 400)); }
    if (!s.st.exists) throw new X.DlmmError('POOL', 'the pool is not on chain after its transaction confirmed');
  }
  const problems = X.checkPool(s.S, s.st, l, { platform: owner }); if (problems.length) throw new X.DlmmError('POOL_MISMATCH', `the pool on chain is not this launch's pool: ${problems.join('; ')}`);
  const openPoint = BigInt(s.st.pool.activationPoint.toString()); const lpPoint = BigInt(s.st.gate?.addPoint ?? 0n) > openPoint ? BigInt(s.st.gate.addPoint) : openPoint; /* both read from the pool: what the chain will hold everybody to */
  save({ stage: 'pool', openPoint: openPoint.toString(), lpPoint: lpPoint.toString() });
  // 2) the positions and what goes in them
  const price = { tick: Number(s.st.pool.tickCurrentId), sqrtPrice: BigInt(s.st.pool.sqrtPrice.toString()) }; const steps = []; const same = (m, n) => Number(m.lower) === Number(n.lower) && Number(m.upper) === Number(n.upper);
  const pairAccount = createAssociatedTokenAccountIdempotentInstruction(owner, a.platformY, owner, a.y, a.yProgram); /* a deposit names the platform's pair-token account even when it takes none of it; for SOL the pool's creation wrapped a lamport and closed the account again */
  const reserve = filled(s.lock) ? null : planReserve(plan, price); /* asks above the curve: coins only, whatever the price did meanwhile */
  /* the locked position: the reserve's asks now, and the two ranges the graduation's bids can need (empty until then): dlmm-curve.mjs lockRanges */
  const lockSlots = s.lock.exists ? s.lock.slots.map(sl => ({ lower: sl.lower, upper: sl.upper })) : [...lockRanges(plan), ...(reserve?.moved ? [reserve.range] : [])];
  if (!s.curve.exists) steps.push({ name: 'curve position', units: 60_000 + 12_000 * plan.ranges.length, signers: [a.curveNft], ixs: [await X.openPositionInstruction({ a, nftMint: a.curveNft.publicKey, owner, payer: owner, ranges: plan.ranges, spacing })] });
  if (!s.lock.exists) steps.push({ name: 'locked position', units: 110_000, signers: [a.lockNft], ixs: [await X.openPositionInstruction({ a, nftMint: a.lockNft.publicKey, owner, payer: owner, ranges: lockSlots, spacing })] });
  if (!filled(s.curve)) { if (price.sqrtPrice !== plan.initSqrtPrice) throw new X.DlmmError('PRICE', 'the pool price moved before the curve was deposited'); /* cannot happen: there is nothing to trade against */
    const slack = toll.bps ? BigInt(plan.ranges.length + 1) : 0n;
    steps.push({ name: 'curve', units: 90_000 + 9_000 * plan.ranges.length, ixs: [pairAccount, await X.addLiquidityInstruction({ a, nftMint: a.curveNft.publicKey, owner, spacing, deposits: plan.ranges.map((r, slot) => ({ slot, range: r, liquidity: r.liquidity })), maxX: toll.gross(plan.curveTokens) + slack, maxY: 0n })] }); }
  if (reserve) { const ixs = []; let slot = lockSlots.findIndex(sl => same(sl, reserve.range));
    if (slot < 0) { slot = lockSlots.length; ixs.push(await X.expandPositionInstruction({ a, nftMint: a.lockNft.publicKey, owner, payer: owner, ranges: [reserve.range], spacing })); }
    ixs.push(pairAccount, await X.addLiquidityInstruction({ a, nftMint: a.lockNft.publicKey, owner, spacing, deposits: [{ slot, range: reserve.range, liquidity: reserve.liquidity }], maxX: toll.gross(reserve.tokens) + (toll.bps ? 2n : 0n), maxY: 0n }), await X.lockInstruction({ a, nftMint: a.lockNft.publicKey, owner }));
    steps.push({ name: 'reserve', units: 110_000, ixs }); }
  else if (s.lock.slots.some(sl => sl.unlocked > 0n)) steps.push({ name: 'lock', units: 40_000, ixs: [await X.lockInstruction({ a, nftMint: a.lockNft.publicKey, owner })] }); /* deposited, then interrupted before the lock */
  for (const step of packSteps(steps, owner)) await send(step);
  if (steps.length) { const clock = await X.chainClock(); missedOpening = (l.dlmm.clock === 'slot' ? clock.slot : clock.timestamp) > openPoint; save({ stage: 'seeded', ...(missedOpening ? { missedOpening: true } : {}) }); }
  // 3) a toll coin: the fee the two deposits were charged sits withheld on the pool's coin account. Collected and burned, so the supply is the coin's own.
  if (toll.bps && !l.dlmm.genesisBurn) { const G = BigInt(l.dlmm.genesisTollRaw || 0); const conn = s.conn;
    const before = await conn.getTokenAccountBalance(a.platformX, 'confirmed').then(r => BigInt(r.value.amount)).catch(() => 0n);
    const sig = await send({ name: 'toll collected', units: 60_000, ixs: [createHarvestWithheldTokensToMintInstruction(a.x, [a.reserveX], TOKEN_2022_PROGRAM_ID), createWithdrawWithheldTokensFromMintInstruction(a.x, a.platformX, owner, [], TOKEN_2022_PROGRAM_ID)] });
    const have = await conn.getTokenAccountBalance(a.platformX, 'confirmed').then(r => BigInt(r.value.amount)).catch(() => before); const burn = have < G ? have : G;
    let burnSig = sig; if (burn > 0n) burnSig = await send({ name: 'toll burned', units: 30_000, ixs: [createBurnInstruction(a.platformX, a.x, owner, burn, [], TOKEN_2022_PROGRAM_ID)] });
    save({ genesisBurn: { raw: burn.toString(), signature: burnSig } }); }
  const now = D.now(); const clock = await X.chainClock(); const opensAt = l.dlmm.clock === 'slot' ? now + Math.max(0, Math.ceil(Number(openPoint - clock.slot) * 0.4)) : now + Math.max(0, Number(openPoint - clock.timestamp));
  const lpOpensAt = lpPoint > openPoint ? (l.dlmm.clock === 'slot' ? now + Math.ceil(Number(lpPoint - clock.slot) * 0.4) : now + Number(lpPoint - clock.timestamp)) : 0; /* when the pool takes everybody's liquidity (if it has graduated by then); 0: from graduation */
  save({ stage: 'live', opensAt, liveAt: now, lpOpensAt }); return { stage: 'live', signatures, openPoint: openPoint.toString(), opensAt, missedOpening, clock: l.dlmm.clock, lpPoint: lpPoint.toString(), lpOpensAt };
}
const opening = new Map();
/** completeLaunch, once at a time per pool in this process: a second caller (the keeper's pass, a retried request) joins the run in flight. */
export function completeOnce(l, opts = {}) { const hit = opening.get(l.pool); if (hit) return hit; const run = completeLaunch(l, opts).finally(() => opening.delete(l.pool)); opening.set(l.pool, run); return run; }
/** The add-ons a pool's parameters are built from, as the launch record carries them. */
export function addonsOf(l) { return { block0: Boolean(l.block0?.on), shield: l.shield || null, volatilityFee: Boolean(l.volatilityFee) }; }

/** Move the reserved supply out of its escrow into the platform's account (once, at graduation): from there the Graduation Airdrop, the Finisher
 *  and the Gift pay it out exactly as they paid a curve's leftover. Returns the signature, or '' when there is nothing in escrow. */
export async function releaseBag(l, { log = () => {} } = {}) {
  if (!l.dlmm?.escrow) return ''; const conn = await D.conn(); const platform = await D.platform(); const a = await X.addressesOf(l); const escrow = await escrowFor(l.mint);
  if (escrow.publicKey.toBase58() !== l.dlmm.escrow) throw new X.DlmmError('ESCROW', 'this platform key does not derive the escrow of this coin');
  const from = X.ataOf(a.x, escrow.publicKey, a.xProgram); const info = await conn.getAccountInfo(from, 'confirmed'); const raw = tokenAmountOf(info); if (!info) return '';
  const tx = new Transaction(); const b = budgetFor(60_000); tx.add(ComputeBudgetProgram.setComputeUnitLimit({ units: b.limit })); if (b.price) tx.add(ComputeBudgetProgram.setComputeUnitPrice({ microLamports: b.price }));
  tx.add(createAssociatedTokenAccountIdempotentInstruction(platform.publicKey, a.platformX, platform.publicKey, a.x, a.xProgram));
  if (raw > 0n) tx.add(createTransferCheckedInstruction(from, a.x, a.platformX, escrow.publicKey, raw, Number(l.baseDecimals ?? 6), [], a.xProgram));
  tx.add(createCloseAccountInstruction(from, pk(l.dlmm.payer || platform.publicKey), escrow.publicKey, [], a.xProgram)); /* its rent goes back to who paid it (an escrow only ever received a mint, so it holds no withheld toll and can be closed) */
  const sig = await D.send(tx, [platform, escrow]); log(`  ${l.symbol} · graduation: reserved supply released · ${sig}`); return sig;
}
