#!/usr/bin/env node
// 👾 ui.314 · Friends from the shell.
//   npm run friends -- smoke                                 the local smoke: a design, a launch, the build, a stake, the draw, an unstake, a reroll on the fake chain
//   npm run friends -- status [<coin>]                       every Friends coin's shelf (the lane's view, and the chain's counts when the RPC is configured)
//   npm run friends -- kick <coin> [--dry] [--budget 20]     one visit now (the keeper's lane); --dry reads only
//   npm run friends -- design "<description>" [--traits 5] [--size 24] [--supply 666] [--wallet <W>] [--out <dir>]
//                                                            ask the agent (or the mock, FRIENDS_AGENT_MOCK=1) and write the sample SVGs + a contact sheet to --out (default .tmp-friends/<id>)
//   npm run friends -- sheet <designId> [--out file.svg]     a contact sheet of a saved design
//   npm run friends -- render <coin> <n> [--out file.svg|png] one Friend of a launched coin, from its design and traits (what /f/<mint>/<n>.svg serves)
//   npm run friends -- e2e [--rpc <url>] [--keep]            the REAL programs on a local validator (WSL): this program built with cargo build-sbf, a mainnet dump of
//                                                            Metaplex Core, the real Token-2022: a 4% toll coin, the whole build through liveIo, stake, draw, unstake, reroll, a sale
//                                                              cargo build-sbf --manifest-path programs/friends-vault/Cargo.toml
//                                                              solana program dump -u m CoREENxT6tW1HoK8ypY1SxRMZTcVPm7R94rH4PZNhX7d local/mpl_core.so
import { loadProjectEnv } from './load-env.mjs';
loadProjectEnv(['.env.deploy', '.env']);
import fs from 'node:fs';
import path from 'node:path';
const args = process.argv.slice(2); const cmd = args[0] || 'smoke'; const flag = f => args.includes(f); const val = (f, d = '') => { const i = args.indexOf(f); return i >= 0 && args[i + 1] !== undefined ? args[i + 1] : d; };
const log = m => console.log(m);
const F = await import('../solana/friends.mjs'); const A = await import('../solana/friends-art.mjs');

if (cmd === 'smoke') {
  console.log('👾 Friends · local smoke (fake chain, mock agent)\n');
  const r = await F.runSmoke({ log });
  console.log(`\n${r.steps.length} steps passed · ${r.calls} chain calls · ${r.view.supply} Friends · atlas ${r.view.atlas.bytes} bytes sealed · ${r.view.txs} transactions`); process.exit(0);
}
const sheetOf = (atlas, assignments, { cols = 8, cell = 120, gap = 10 } = {}) => {
  const rows = Math.ceil(assignments.length / cols); const W = cols * (cell + gap) + gap, Hh = rows * (cell + gap) + gap; let s = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${Hh}"><rect width="${W}" height="${Hh}" fill="#1b1b24"/>`;
  assignments.forEach((tr, i) => { const inner = A.renderSvg(atlas, tr).replace(/^<svg[^>]*>/, '').replace('</svg>', ''); s += `<svg x="${gap + (i % cols) * (cell + gap)}" y="${gap + Math.floor(i / cols) * (cell + gap)}" width="${cell}" height="${cell}" viewBox="0 0 ${atlas.size} ${atlas.size}" shape-rendering="crispEdges">${inner}</svg>`; });
  return s + '</svg>';
};
if (cmd === 'design') {
  const description = args[1]; if (!description || description.startsWith('--')) { console.error('usage: npm run friends -- design "<description>" [--traits 5] [--size 24] [--supply 666] [--wallet <W>] [--out <dir>]'); process.exit(1); }
  let w = val('--wallet', ''); if (!w) { try { w = (await import('../solana/dbc.mjs')).platformPubkey().toBase58(); } catch { w = '11111111111111111111111111111111'; } } /* the operator's preview: any wallet, the quota counts it */
  if (!F.FRIENDS.enabled) process.env.FRIENDS_PROGRAM_ID = process.env.FRIENDS_PROGRAM_ID || 'GeCUA457ruqJtugrFoJGXWGEz9Xo1GrnYfy3m955CLQj';
  const d = await F.createDesign({ creatorWallet: w, description, traits: Number(val('--traits', A.ART.defaultTraits)), size: Number(val('--size', A.ART.defaultSize)), supply: Number(val('--supply', A.ART.defaultSupply)), log });
  const out = val('--out', path.join('.tmp-friends', d.id)); fs.mkdirSync(out, { recursive: true });
  d.samples.forEach((tr, k) => fs.writeFileSync(path.join(out, `sample-${k + 1}.svg`), A.renderSvg(d.atlas, tr, { scale: 10 })));
  const as = A.assignTraits(d.atlas, Math.min(d.supply, 24), `sheet:${d.id}`); fs.writeFileSync(path.join(out, 'sheet.svg'), sheetOf(d.atlas, as.assignments)); fs.writeFileSync(path.join(out, 'atlas.json'), JSON.stringify(d.atlas, null, 1));
  console.log(`design ${d.id} · ${d.mock ? 'MOCK (no agent key or FRIENDS_AGENT_MOCK=1)' : `by ${d.model}`} · ${d.size}x${d.size} · ${d.traits} layers · ${d.atlasBytes} atlas bytes · sha256 ${d.atlasHash}`);
  for (const tr of d.rarity) console.log(`  ${tr.name}: ${tr.variants.map(v => `${v.name} ${v.pct}%`).join(' · ')}`);
  if (d.numbers) console.log(`  ${d.supply} Friends · ${d.numbers.unitCoins.toLocaleString('en-US')} coins each (${d.numbers.lockedPct}% of the supply) · deposit ${d.numbers.depositCoins.toLocaleString('en-US')} · mint rent ${d.numbers.mintSol} SOL`);
  console.log(`  samples and the sheet in ${out}/`); process.exit(0);
}
if (cmd === 'sheet') {
  const d = F.loadDesign(args[1]); if (!d) { console.error('no such design'); process.exit(1); } const as = d.launch ? { assignments: d.launch.assignments.slice(0, 48) } : A.assignTraits(d.atlas, Math.min(d.supply, 48), `sheet:${d.id}`);
  const out = val('--out', `.tmp-friends/${d.id}-sheet.svg`); fs.mkdirSync(path.dirname(out), { recursive: true }); fs.writeFileSync(out, sheetOf(d.atlas, as.assignments)); console.log(`${as.assignments.length} Friends in ${out}`); process.exit(0);
}
const D = await import('../solana/dbc.mjs');
const coins = () => D.listLaunchesAll().filter(l => l.mode === 'friends');
const pick = k => (k ? D.listLaunchesAll().find(l => l.mode === 'friends' && (l.pool === k || l.mint === k || String(l.symbol || '').toUpperCase() === String(k).toUpperCase())) || null : null);
if (cmd === 'render') {
  const l = pick(args[1]); const n = Number(args[2] || 1); if (!l) { console.error('usage: npm run friends -- render <coin> <n> [--out file.svg|png]'); process.exit(1); }
  const d = F.designOf(l); if (!d?.launch) { console.error('this coin has no launched design'); process.exit(1); }
  const out = val('--out', `.tmp-friends/${l.symbol}-${n}.svg`); fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, out.endsWith('.png') ? F.friendPng(d, n, { scale: 16 }) : F.friendSvg(d, n, { scale: 16 })); console.log(`${F.friendName(l.symbol, n)} → ${out} · ${JSON.stringify(A.attributesOf(d.atlas, d.launch.assignments[n - 1]))}`); process.exit(0);
}
if (cmd === 'status') {
  const rows = args[1] ? [pick(args[1])].filter(Boolean) : coins(); const r = F.friendsReady();
  console.log(`FRIENDS_PROGRAM_ID=${r.program || '(unset: Friends closed)'} · agent ${r.agent ? (r.mock ? 'MOCK' : 'key set') : 'NO KEY'} · model ${A.ART.model()} · mint rent ${F.FRIENDS.lamportsPerFriend() / 1e9} SOL a Friend · fees ${JSON.stringify(F.FRIENDS.fees())}\n`);
  let io = null; if (r.enabled && D.isSolanaConfigured()) { try { const C = await import('../solana/friends-core.mjs'); io = await C.liveIo({ log: () => {} }); } catch {} }
  for (const l of rows) {
    const v = F.friendsView(l); console.log(`${l.symbol} · ${l.mint}\n  stage ${v.stage}${v.done ? ' (open)' : ''} · ${v.minted}/${v.supply} minted · ${v.registered} registered · atlas ${v.atlas.written}/${v.atlas.chunks} chunks${v.atlas.sealed ? ' sealed' : ''} (${v.atlas.bytes} bytes, ${v.atlas.hash.slice(0, 12)}…) · ${v.txs} transactions · ${v.fulfilled} draws\n  unit ${v.unitCoins.toLocaleString('en-US')} · deposit ${v.depositCoins.toLocaleString('en-US')} · toll ${v.tollBps / 100}% → ${v.tollRoute} · design ${v.design?.id || '-'}${v.design?.mock ? ' (MOCK)' : ''}${v.lastError ? `\n  ERROR ${v.lastError}` : ''}`);
    if (io) { try { const s = await io.snapshot(l); if (s.initialized) console.log(`  chain: ${s.config.available} available · ${s.config.staked} staked · ${s.config.pending} pending · ${s.tickets.length} ticket(s) · vault ${(Number(s.vaultBalance) / 10 ** s.config.decimals).toLocaleString('en-US')} · atlas ${s.atlas ? `${s.atlas.len}/${s.atlas.size}${s.atlas.sealed ? ' sealed' : ''}` : 'none'}`); else console.log('  chain: no vault yet'); } catch (e) { console.log(`  chain: ${String(e?.message || e).slice(0, 100)}`); } }
  }
  if (!rows.length) console.log('no Friends coin on this server'); process.exit(0);
}
if (cmd === 'kick') {
  const l = pick(args[1]); if (!l) { console.error('usage: npm run friends -- kick <coin> [--dry] [--budget N]'); process.exit(1); }
  const C = await import('../solana/friends-core.mjs'); const io = await C.liveIo({ log }); const r = await F.friendsTick(l, { io, log, dry: flag('--dry'), budget: Number(val('--budget', F.FRIENDS.txPerVisit())) }); console.log(JSON.stringify(r, null, 1)); process.exit(r.error ? 1 : 0);
}
if (cmd === 'e2e') {
  const { spawn } = await import('node:child_process'); const assert = (await import('node:assert/strict')).default;
  const { Connection, Keypair, PublicKey, SystemProgram, Transaction, sendAndConfirmTransaction, LAMPORTS_PER_SOL, ComputeBudgetProgram } = await import('@solana/web3.js');
  const T = await import('@solana/spl-token'); const V = await import('../solana/friends-vault.mjs'); const C = await import('../solana/friends-core.mjs');
  const { fileURLToPath } = await import('node:url'); const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'); const SO = path.join(ROOT, 'programs/friends-vault/target/deploy/friends_vault.so'); const KP = path.join(ROOT, 'programs/friends-vault/target/deploy/friends_vault-keypair.json'); const CORE_SO = path.join(ROOT, 'local/mpl_core.so');
  const step = (() => { let n = 0; return (s, extra = '') => console.log(`  ✅ ${++n}. ${s}${extra ? ` · ${extra}` : ''}`); })(); const sleep = ms => new Promise(r => setTimeout(r, ms));
  const RPC = val('--rpc', 'http://127.0.0.1:8899'); let validator = null;
  if (!val('--rpc')) {
    for (const f of [SO, KP, CORE_SO]) if (!fs.existsSync(f)) { console.log(`missing ${path.relative(ROOT, f)}: see the header of this file`); process.exit(1); }
    fs.mkdirSync(path.join(ROOT, 'local'), { recursive: true }); const programId = Keypair.fromSecretKey(Uint8Array.from(JSON.parse(fs.readFileSync(KP, 'utf8')))).publicKey.toBase58();
    validator = spawn('solana-test-validator', ['--reset', '--quiet', '--ledger', path.join(ROOT, 'local/ledger'), '--bpf-program', programId, SO, '--bpf-program', V.MPL_CORE_ID.toBase58(), CORE_SO], { stdio: 'ignore' }); process.env.FRIENDS_PROGRAM_ID = programId;
  }
  const connection = new Connection(RPC, { commitment: 'confirmed' }); for (let i = 0; i < 60; i++) { try { await connection.getLatestBlockhash(); break; } catch { if (i === 59) { console.log('the validator did not come up'); process.exit(1); } await sleep(1_000); } }
  const programId = process.env.FRIENDS_PROGRAM_ID; if (!programId) { console.log('FRIENDS_PROGRAM_ID (or the program keypair) is needed with --rpc'); process.exit(1); }
  const stop = () => { if (validator && !flag('--keep')) { try { validator.kill('SIGTERM'); } catch {} } }; process.on('exit', stop);
  const tmp = fs.mkdtempSync(path.join(ROOT, 'local', 'e2e-')); process.env.SOLANA_MODES_FILE = path.join(tmp, 'modes.json'); process.env.SOLANA_LAUNCHES_FILE = path.join(tmp, 'launches.json'); process.env.SOLANA_PAYOUTS_FILE = path.join(tmp, 'payouts.json'); process.env.FRIENDS_AGENT_MOCK = '1'; process.env.SITE_URL = 'https://embercurve.fun';
  try {
    const platform = Keypair.generate(), staker = Keypair.generate(), buyer = Keypair.generate(), creator = Keypair.generate();
    for (const k of [platform, staker, buyer, creator]) { const sig = await connection.requestAirdrop(k.publicKey, 50 * LAMPORTS_PER_SOL); await connection.confirmTransaction(sig, 'confirmed'); }
    step('wallets funded on the local validator', `program ${programId}`);
    const coin = Keypair.generate(); const mintLen = T.getMintLen([T.ExtensionType.TransferFeeConfig]); const rent = await connection.getMinimumBalanceForRentExemption(mintLen);
    await sendAndConfirmTransaction(connection, new Transaction().add(SystemProgram.createAccount({ fromPubkey: platform.publicKey, newAccountPubkey: coin.publicKey, space: mintLen, lamports: rent, programId: T.TOKEN_2022_PROGRAM_ID }), T.createInitializeTransferFeeConfigInstruction(coin.publicKey, platform.publicKey, platform.publicKey, 400, BigInt('18446744073709551615'), T.TOKEN_2022_PROGRAM_ID), T.createInitializeMint2Instruction(coin.publicKey, 6, platform.publicKey, null, T.TOKEN_2022_PROGRAM_ID)), [platform, coin]);
    const ata = o => T.getAssociatedTokenAddressSync(coin.publicKey, o, false, T.TOKEN_2022_PROGRAM_ID);
    await sendAndConfirmTransaction(connection, new Transaction().add(T.createAssociatedTokenAccountIdempotentInstruction(platform.publicKey, ata(platform.publicKey), platform.publicKey, coin.publicKey, T.TOKEN_2022_PROGRAM_ID), T.createAssociatedTokenAccountIdempotentInstruction(platform.publicKey, ata(staker.publicKey), staker.publicKey, coin.publicKey, T.TOKEN_2022_PROGRAM_ID), T.createAssociatedTokenAccountIdempotentInstruction(platform.publicKey, ata(buyer.publicKey), buyer.publicKey, coin.publicKey, T.TOKEN_2022_PROGRAM_ID), T.createMintToInstruction(coin.publicKey, ata(platform.publicKey), platform.publicKey, 1_000_000_000n * 1_000_000n, [], T.TOKEN_2022_PROGRAM_ID), T.createTransferCheckedInstruction(ata(platform.publicKey), coin.publicKey, ata(staker.publicKey), platform.publicKey, 300_000_000n * 1_000_000n, 6, [], T.TOKEN_2022_PROGRAM_ID)), [platform]);
    const bal = async o => (await T.getAccount(connection, ata(o), 'confirmed', T.TOKEN_2022_PROGRAM_ID)).amount; assert.equal(await bal(staker.publicKey), 288_000_000n * 1_000_000n);
    step('a 4% toll coin (Token-2022, 6 decimals, 1B) like Ember writes it', `coin ${coin.publicKey.toBase58()}`);
    /* the design (mock agent), the launch row, the binding: what prepareLaunch + submitLaunch do on Ember */
    const SUPPLY = 12; /* ui.315: the module's floor is 10 (ART.supplyMin) */ const d = await F.createDesign({ creatorWallet: creator.publicKey.toBase58(), description: 'twelve moss golems with lantern eyes in a foggy forest', traits: 5, size: 24, supply: SUPPLY });
    const nf = F.normalizeFriends({ friendsDesign: d.id, friendsSupply: SUPPLY, friendsToll: 'holders', creatorWallet: creator.publicKey.toBase58() }); assert.deepEqual(nf.errors, []);
    const l = { pool: Keypair.generate().publicKey.toBase58(), mint: coin.publicKey.toBase58(), symbol: 'MOSS', name: 'Moss Golems', mode: 'friends', engine: 'dbc', creatorWallet: creator.publicKey.toBase58(), quoteMint: 'So11111111111111111111111111111111111111112', quoteTicker: 'SOL', toll: { bps: 400, route: 'holders' }, friendsDesign: d.id, friendsSupply: SUPPLY, friendsToll: 'holders', friendsUnit: nf.friendsUnit };
    fs.writeFileSync(process.env.SOLANA_LAUNCHES_FILE, JSON.stringify([l])); F.bindDesign({ designId: d.id, mint: l.mint, pool: l.pool, symbol: l.symbol, supply: SUPPLY });
    step(`the design (mock agent): ${d.traits} layers, ${d.atlasBytes} atlas bytes, sha256 ${d.atlasHash.slice(0, 12)}… · unit ${nf.friendsUnit.toLocaleString('en-US')} MOSS a Friend`);
    /* the lane on the real programs through liveIo */
    const send = async (ixs, signers, { units = 400_000 } = {}) => { const tx = new Transaction().add(ComputeBudgetProgram.setComputeUnitLimit({ units }), ...ixs); return sendAndConfirmTransaction(connection, tx, [platform, ...signers], { commitment: 'confirmed' }); };
    const io = await C.liveIo({ log: () => {}, deps: { connection, platform, send, dbc: { withPriorityFee: tx => tx, sendRaw: async () => { throw new Error('unused'); }, solanaConnection: () => connection, platformKeypair: () => platform } } });
    let r; const stages = []; for (let i = 0; i < 40; i++) { r = await F.friendsTick(l, { io, budget: 10 }); stages.push(r.stage); if (r.error) throw new Error(r.error); if (r.stage === 'open') break; }
    const view = F.friendsView(l); assert.equal(view.stage, 'open'); assert.equal(view.minted, SUPPLY); assert.equal(view.registered, SUPPLY); assert.ok(view.atlas.sealed);
    const snap = await io.snapshot(l); assert.ok(snap.initialized); assert.equal(snap.config.available, SUPPLY); assert.equal(snap.config.total, SUPPLY); assert.ok(snap.atlas.sealed); assert.equal(snap.atlas.len, d.atlasBytes);
    assert.equal(Buffer.from(snap.atlas.bytes).toString('hex'), A.encodeAtlas(d.atlas).toString('hex'), 'the atlas on the REAL chain is the encoded design, byte for byte');
    assert.equal(A.atlasHash(A.decodeAtlas(snap.atlas.bytes)), d.atlasHash); for (let i = 0; i < SUPPLY; i++) { assert.equal(snap.friends[i].state, 'available'); assert.deepEqual(snap.friends[i].traits, F.loadDesign(d.id).launch.assignments[i]); }
    const asset0 = await connection.getAccountInfo(new PublicKey(snap.friends[0].asset), 'confirmed'); const core0 = V.decodeCoreAsset(asset0.data); assert.ok(core0.owner.equals(snap.a.escrow)); assert.equal(core0.name, 'MOSS #1'); assert.equal(core0.uri, `https://embercurve.fun/f/${l.mint}/1.json`); assert.equal(core0.collection.toBase58(), view.collection);
    step(`the build on the REAL Core + vault programs in ${stages.length} visits (${view.txs} transactions): collection ${view.collection.slice(0, 8)}…, atlas ${view.atlas.chunks} chunks sealed, ${SUPPLY} minted and registered with their traits`);
    /* a holder stakes from the page's transaction; the watch draws */
    const signSend = async (b64, kp) => { const tx = Transaction.from(Buffer.from(b64, 'base64')); tx.sign(kp); const sig = await connection.sendRawTransaction(tx.serialize(), { skipPreflight: false }); await connection.confirmTransaction(sig, 'confirmed'); return sig; };
    const cfgNow = async () => V.decodeConfig((await connection.getAccountInfo(snap.a.config, 'confirmed')).data); const vaultBal = async () => (await T.getAccount(connection, snap.a.vault, 'confirmed', T.TOKEN_2022_PROGRAM_ID)).amount;
    const unit = BigInt(nf.friendsUnit) * 1_000_000n; const s1 = await C.stakeTx(connection, snap.a, snap.config, { user: staker.publicKey, nonce: 1 }); await signSend(s1.transaction, staker);
    assert.equal(await vaultBal(), unit, 'exactly one unit in the vault'); assert.equal((await cfgNow()).pending, 1);
    let drawn = 0; for (let i = 0; i < 20 && !drawn; i++) { await sleep(1_200); const rr = await F.friendsTick(l, { io, budget: 4 }); if (/drawn/.test(rr.action)) drawn++; }
    assert.equal(drawn, 1); let s2 = await io.snapshot(l); const mine = s2.friends.filter(f => f.owner === staker.publicKey.toBase58()); assert.equal(mine.length, 1); assert.equal(s2.config.staked, 1);
    step(`stake from the page's transaction, the watch drew Friend #${mine[0].index + 1} into the staker's wallet`, `${mine[0].asset}`);
    const before = await bal(staker.publicKey); const u1 = await C.unstakeTx(connection, snap.a, snap.config, { user: staker.publicKey, asset: mine[0].asset }); await signSend(u1.transaction, staker);
    assert.equal((await bal(staker.publicKey)) - before, unit * 96n / 100n, 'the unit left the vault, 96% arrived (the toll)'); assert.equal(await vaultBal(), 0n);
    step('unstake: the Friend is back in the escrow, the coins came out (minus the toll)');
    const s3 = await C.stakeTx(connection, snap.a, snap.config, { user: staker.publicKey, nonce: 2 }); await signSend(s3.transaction, staker); drawn = 0; for (let i = 0; i < 20 && !drawn; i++) { await sleep(1_200); const rr = await F.friendsTick(l, { io, budget: 4 }); if (/drawn/.test(rr.action)) drawn++; } assert.equal(drawn, 1);
    s2 = await io.snapshot(l); const second = s2.friends.find(f => f.owner === staker.publicKey.toBase58()); const r1 = await C.rerollTx(connection, snap.a, snap.config, { user: staker.publicKey, asset: second.asset, nonce: 3 }); await signSend(r1.transaction, staker);
    assert.equal(await vaultBal(), unit, 'the coins stay through a reroll'); drawn = 0; for (let i = 0; i < 20 && !drawn; i++) { await sleep(1_200); const rr = await F.friendsTick(l, { io, budget: 4 }); if (/drawn/.test(rr.action)) drawn++; } assert.equal(drawn, 1);
    s2 = await io.snapshot(l); const third = s2.friends.find(f => f.owner === staker.publicKey.toBase58()); assert.ok(third); assert.equal(Number((await cfgNow()).rerolls), 1);
    step(`reroll: Friend #${second.index + 1} went back, Friend #${third.index + 1} came out, the vault unchanged`);
    /* the marketplace case: a wallet-to-wallet transfer under the royalties allowlist (the real Core checks it), then the buyer unstakes */
    const { transfer, fetchAsset } = await import('@metaplex-foundation/mpl-core'); const { createUmi } = await import('@metaplex-foundation/umi-bundle-defaults'); const { keypairIdentity, publicKey } = await import('@metaplex-foundation/umi'); const { fromWeb3JsKeypair } = await import('@metaplex-foundation/umi-web3js-adapters'); const { mplCore } = await import('@metaplex-foundation/mpl-core');
    const umiS = createUmi(RPC, { commitment: 'confirmed' }).use(mplCore()); umiS.use(keypairIdentity(fromWeb3JsKeypair(staker)));
    await transfer(umiS, { asset: await fetchAsset(umiS, publicKey(third.asset)), collection: { publicKey: publicKey(view.collection), oracles: [], lifecycleHooks: [] }, newOwner: publicKey(buyer.publicKey.toBase58()) }).sendAndConfirm(umiS, { send: { commitment: 'confirmed', preflightCommitment: 'confirmed' }, confirm: { commitment: 'confirmed' } });
    assert.ok(V.decodeCoreAsset((await connection.getAccountInfo(new PublicKey(third.asset), 'confirmed')).data).owner.equals(buyer.publicKey));
    const buyerBefore = await bal(buyer.publicKey); const u2 = await C.unstakeTx(connection, snap.a, snap.config, { user: buyer.publicKey, asset: third.asset }); await signSend(u2.transaction, buyer); assert.equal((await bal(buyer.publicKey)) - buyerBefore, unit * 96n / 100n);
    step('a wallet-to-wallet sale under the royalties allowlist, then the buyer unstaked: the deed travelled with the Friend');
    /* the metadata mirror from the same data */
    const dd = F.loadDesign(d.id); assert.equal(F.friendMeta(l, dd, 1).attributes.length, 5); assert.ok(F.friendSvg(dd, SUPPLY).startsWith('<svg'));
    step('every Friend\'s JSON / SVG / PNG come from the two on-chain facts (atlas + traits)');
    console.log(`\nfriends e2e passed on the real programs · program ${programId} · Core ${V.MPL_CORE_ID.toBase58()}`);
  } catch (e) { console.log(`\n✗ ${String(e?.stack || e?.message || e).slice(0, 1500)}`); stop(); process.exit(1); }
  finally { try { fs.rmSync(tmp, { recursive: true, force: true }); } catch {} }
  stop(); process.exit(0);
}
console.log('usage: npm run friends -- smoke | status [coin] | kick <coin> [--dry] | design "<text>" | sheet <id> | render <coin> <n> | e2e'); process.exit(1);
