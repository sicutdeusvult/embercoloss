// `npm run dbc:claim` (scripts/dbc-claim-all.mjs): the partner fees of pools that are not on Ember's lists, config-wide or coin by coin.
// `npm run test:claims`. The real Meteora SDK reads accounts written with its own layout from an in-memory JSON-RPC, Ember's own
// claimPartnerFeeTx builds the transactions, and nothing is sent: `sendRaw` is the one thing replaced. No network, nobody's keys.
// One test rebuilds a claim the live keeper made on 2026-11-19 (signature 262iGJEQ…7Pv5) and holds it against what Solscan shows of it.
import test from 'node:test'; import assert from 'node:assert/strict'; import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
import { spawnSync } from 'node:child_process'; import { fileURLToPath } from 'node:url';
import { Connection, PublicKey, Keypair, Transaction, ComputeBudgetProgram, SystemProgram } from '@solana/web3.js';
import { getAssociatedTokenAddressSync, TOKEN_PROGRAM_ID, ASSOCIATED_TOKEN_PROGRAM_ID, NATIVE_MINT } from '@solana/spl-token';
import BN from 'bn.js';
import { DynamicBondingCurveClient, deriveDbcPoolAddress } from '@meteora-ag/dynamic-bonding-curve-sdk';
import { MockChain } from './helpers/mock-rpc.mjs';
import { poolData, configData } from './helpers/dbc-accounts.mjs';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ember-claims-test-')); process.on('exit', () => { try { fs.rmSync(dir, { recursive: true, force: true }); } catch {} });
process.env.SOLANA_LAUNCHES_FILE = path.join(dir, 'launches.json'); process.env.SOLANA_RPC_URL ||= 'https://rpc.invalid'; /* the report is written next to the launches file: never into an operator's folder */
const realD = await import('../solana/dbc.mjs'); const { main, poolStateOf } = await import('../scripts/dbc-claim-all.mjs');
const SOL = NATIVE_MINT.toBase58(), MET = 'METvsvVRapdj9cFLzq4Tr43xK4tAjQfwX76z3n6mWQL', DBC = 'dbcij3LWUppWqq96dh6gJWwBifmcGfLSB5D4DuSMaqN';
const fresh = () => Keypair.generate().publicKey.toBase58(); const u64 = (data, at) => data.readBigUInt64LE(at);
const CLAIM = Buffer.from([8, 236, 89, 49, 152, 125, 177, 81]); /* claim_trading_fee, as the IDL and the live transaction have it */

/** A chain, the real SDK on it, and Ember's dbc module with its file readers, its price and its sender replaced. */
function world({ price = { [SOL]: 74.72, [MET]: 0.2727 } } = {}) {
  const chain = new MockChain(); const conn = new Connection('https://rpc.invalid', { commitment: 'confirmed', fetch: chain.fetch, disableRetryOnRateLimit: true });
  const client = new DynamicBondingCurveClient(conn, 'confirmed'); const program = typeof client.state.getProgram === 'function' ? client.state.getProgram() : client.state.program;
  assert.equal(program.programId.toBase58(), DBC);
  const platform = Keypair.generate(); const w = { chain, conn, client, program, platform, sent: [], lines: [], listed: [], configs: [], key: true, price, pools: new Map(),
    quotes: [{ mint: SOL, ticker: 'SOL', decimals: 9 }, { mint: MET, ticker: 'MET', decimals: 6 }] };
  /** A config of the platform's, on the chain and (unless told otherwise) in the registry file. */
  w.config = ({ quoteMint = SOL, ticker = 'SOL', feeClaimer = platform.publicKey.toBase58(), onFile = true, more = {} } = {}) => { const config = fresh();
    chain.put(config, { owner: DBC, data: configData(program, { quoteMint, feeClaimer, leftoverReceiver: feeClaimer, ...more }) }); if (onFile) w.configs.push({ config, quoteMint, quoteTicker: ticker, feeBps: 300 }); return { config, quoteMint }; };
  /** A coin's pool where the program puts it: the address derived from its pair, its mint and its config. */
  w.pool = (cfg, { fee = 0n, mint = fresh(), listed = false, at = null, more = {} } = {}) => { const pool = at || deriveDbcPoolAddress(new PublicKey(cfg.quoteMint), new PublicKey(mint), new PublicKey(cfg.config)).toBase58();
    const values = { config: cfg.config, creator: fresh(), baseMint: mint, baseVault: fresh(), quoteVault: fresh(), partnerQuoteFee: fee, ...more }; w.pools.set(pool, values);
    chain.put(pool, { owner: DBC, data: poolData(program, values) }); if (listed) w.listed.push({ pool, mint }); return { pool, mint }; };
  w.D = { withPriorityFee: realD.withPriorityFee, claimPartnerFeeTx: (l, o) => realD.claimPartnerFeeTx(l, { ...o, client }),
    knownConfigs: () => w.configs, listLaunches: () => w.listed, loadQuoteRegistry: () => ({ quotes: w.quotes }), solanaConnection: () => conn, dbcClient: () => client,
    platformKeypair: () => { if (!w.key) throw new Error('SOLANA_PLATFORM_KEYPAIR missing'); return platform; }, platformPubkey: () => platform.publicKey,
    jupiterUsdPrice: async m => { if (!(m in w.price)) throw new Error('no price'); return w.price[m]; },
    /** Nothing leaves: the signed transaction is kept, and the pool then reads the way the program leaves it after a claim. */
    sendRaw: async bytes => { const tx = Transaction.from(bytes); assert.ok(tx.verifySignatures(), 'signed by the platform wallet, completely'); assert.ok(tx.feePayer.equals(platform.publicKey)); w.sent.push(tx);
      for (const ix of tx.instructions) if (ix.programId.toBase58() === DBC && ix.data.subarray(0, 8).equals(CLAIM)) { const pool = ix.keys[2].pubkey.toBase58(); const v = w.pools.get(pool); v.partnerQuoteFee = BigInt(v.partnerQuoteFee) - u64(ix.data, 16); chain.put(pool, { owner: DBC, data: poolData(program, v) }); }
        else if (ix.programId.toBase58() === DBC) { const pool = ix.keys.map(k => k.pubkey.toBase58()).find(k => w.pools.has(k)); const v = w.pools.get(pool); v.migrationFeeWithdrawStatus = Number(v.migrationFeeWithdrawStatus || 0) | 0b100; chain.put(pool, { owner: DBC, data: poolData(program, v) }); }
      return `sig${w.sent.length}${'x'.repeat(80)}`; } };
  w.run = async (...args) => { w.lines.length = 0; return main(args, { D: w.D, log: s => w.lines.push(String(s)), sleep: async () => {} }); };
  w.text = () => w.lines.join('\n'); w.claims = () => w.sent.flatMap(tx => tx.instructions.filter(ix => ix.programId.toBase58() === DBC && ix.data.subarray(0, 8).equals(CLAIM)));
  w.report = () => { const f = fs.readdirSync(dir).filter(x => x.startsWith('dbc-claim-report-')).sort().pop(); return fs.readFileSync(path.join(dir, f), 'utf8').trim().split('\n').map(l => l.split(',')); };
  return w;
}
/** What one claim instruction says: the pool, who claims, and the two ceilings. */
const read = ix => ({ config: ix.keys[1].pubkey.toBase58(), pool: ix.keys[2].pubkey.toBase58(), tokenB: ix.keys[4].pubkey.toBase58(), quoteMint: ix.keys[8].pubkey.toBase58(), claimer: ix.keys[9].pubkey.toBase58(), claimerSigns: ix.keys[9].isSigner, maxBase: u64(ix.data, 8), maxQuote: u64(ix.data, 16) });

test('what went wrong with the sweep: SDK 2.0 hands a pool\'s fields over under `poolState`. Read flat, as the sweep did, every pool has no fee', async () => {
  const w = world(); const cfg = w.config(); w.pool(cfg, { fee: 1_239_363_375n });
  const [p] = await w.client.state.getPoolsByConfig(cfg.config);
  assert.equal(p.account.partnerQuoteFee, undefined, 'the line the sweep had: `a.partnerQuoteFee` on the account itself'); assert.equal(BigInt(p.account.partnerQuoteFee?.toString?.() || '0'), 0n, 'which it read as nothing to claim');
  assert.equal(poolStateOf(p.account).partnerQuoteFee.toString(), '1239363375'); assert.equal(poolStateOf({ partnerQuoteFee: new BN(7) }).partnerQuoteFee.toString(), '7', 'and a flat account (SDK 1.x) reads the same way'); assert.equal(poolStateOf(null), null);
  const one = await w.client.state.getPool(p.publicKey.toBase58()); assert.equal(poolStateOf(one).config.toBase58(), cfg.config);
});

test('four coins that were taken off Ember\'s lists, named by mint: found without a scan, listed dry, claimed with --go, each into the platform wallet and nothing else', async () => {
  const w = world(); const sol = w.config(), met = w.config({ quoteMint: MET, ticker: 'MET' }); for (let i = 0; i < 5; i++) w.config(); /* other configs on file: every one is a place the mint's pool could be */
  const a = w.pool(sol, { fee: 1_239_363_375n }), b = w.pool(sol, { fee: 881_300_000n }), c = w.pool(met, { fee: 196_170_000n }), d = w.pool(sol, { fee: 157_900_000n });
  w.pool(sol, { fee: 9_000_000_000n, listed: true }); w.pool(sol, { fee: 5_000_000_000n }); /* a coin still on the lists, and another deleted one nobody named */
  w.key = false; let code = await w.run(a.mint, b.mint, c.mint, d.mint);
  assert.equal(code, 0); assert.equal(w.sent.length, 0, 'a dry run signs nothing, and needs no key'); assert.equal(w.chain.count('getProgramAccounts'), 0, 'nothing is scanned: the pool of a mint is derived from the configs on file');
  assert.match(w.text(), /🔎 \(dry\) 4 named coin\(s\)/); assert.ok(w.text().includes(`coin ${a.mint} · pool ${a.pool} · pair SOL`)); assert.ok(w.text().includes('1.2394 SOL ($92.61) waiting')); assert.ok(w.text().includes('196.1700 MET ($53.5) waiting'));
  assert.match(w.text(), /DRY RUN: 4 coin\(s\) named · 4 pool\(s\) found · 4 with fees waiting/); assert.ok(w.text().includes('claimable 2.2786 SOL') && w.text().includes('claimable 196.1700 MET') && w.text().includes('add --go to claim them'));
  const reads = w.chain.requests.length; code = await w.run('--go', a.mint, b.mint, c.mint, d.mint); assert.equal(code, 1, '--go without the key stops before anything'); assert.match(w.text(), /--go needs SOLANA_PLATFORM_KEYPAIR/); assert.equal(w.sent.length, 0); assert.equal(w.chain.requests.length, reads, 'not one read of the chain'); assert.equal(w.lines.length, 1);
  w.key = true; code = await w.run('--go', a.mint, b.mint, c.mint, d.mint); assert.equal(code, 0); assert.equal(w.sent.length, 4);
  const got = w.claims().map(read); const me = w.platform.publicKey.toBase58();
  assert.deepEqual(got.map(x => [x.pool, x.maxBase, x.maxQuote]), [[a.pool, 0n, 1_239_363_375n], [b.pool, 0n, 881_300_000n], [c.pool, 0n, 196_170_000n], [d.pool, 0n, 157_900_000n]], 'the quote side only, exactly what waits, the named pools and no other');
  assert.ok(got.every(x => x.claimer === me && x.claimerSigns)); assert.equal(got[2].tokenB, getAssociatedTokenAddressSync(new PublicKey(MET), w.platform.publicKey).toBase58(), 'MET lands in the platform wallet\'s own MET account');
  for (const i of [0, 1, 3]) { const last = w.sent[i].instructions.at(-1); assert.ok(last.programId.equals(TOKEN_PROGRAM_ID) && last.data[0] === 9, 'a SOL pool: the wrapped SOL account is closed in the same transaction'); assert.equal(last.keys[0].pubkey.toBase58(), got[i].tokenB); assert.equal(last.keys[1].pubkey.toBase58(), me, 'and its SOL goes to the platform wallet'); }
  assert.ok(w.sent.every(tx => tx.instructions[0].programId.equals(ComputeBudgetProgram.programId)), 'the keeper\'s priority fee');
  assert.equal(w.sent.flatMap(tx => tx.instructions).filter(ix => ![DBC, TOKEN_PROGRAM_ID.toBase58(), ASSOCIATED_TOKEN_PROGRAM_ID.toBase58(), ComputeBudgetProgram.programId.toBase58()].includes(ix.programId.toBase58())).length, 0, 'no other program is called');
  assert.match(w.text(), /CLAIMED: 4 coin\(s\) named · 4 pool\(s\) found · 4 with fees waiting/); assert.ok(w.text().includes('4 pool(s) claimed · 0 migration fee(s) withdrawn · 0 failed')); assert.ok(w.text().includes(`sig1${'x'.repeat(80)}`), 'a named coin gets its whole signature printed');
  const rep = w.report(); assert.deepEqual(rep[0], ['pool', 'config', 'ticker', 'fee_quote', 'fee_usd', 'migration_quote', 'claim_sig', 'migration_sig', 'error', 'mint']); assert.deepEqual(rep.slice(1).map(r => [r[0], r[2], r[3], r[9]]), [[a.pool, 'SOL', '1.239363375', a.mint], [b.pool, 'SOL', '0.8813', b.mint], [c.pool, 'MET', '196.17', c.mint], [d.pool, 'SOL', '0.1579', d.mint]]); assert.ok(rep.slice(1).every(r => r[6].startsWith('sig')));
  // again: a claimed pool reads zero
  code = await w.run('--go', a.mint, b.mint, c.mint, d.mint); assert.equal(code, 0); assert.equal(w.sent.length, 4, 'nothing is claimed twice'); assert.equal(w.text().split('nothing is waiting in it').length - 1, 4); assert.ok(w.text().includes('0 pool(s) claimed'));
});

test('a named address can be the pool itself; a coin whose config is not on file is found by its mint on the chain', async () => {
  const w = world(); const sol = w.config(), stray = w.config({ onFile: false }); const a = w.pool(sol, { fee: 3_000_000n }), b = w.pool(stray, { fee: 4_000_000n, at: fresh() });
  let code = await w.run(a.pool); assert.equal(code, 0); assert.ok(w.text().includes(`coin ${a.mint} · pool ${a.pool}`)); assert.equal(w.chain.count('getProgramAccounts'), 0);
  code = await w.run('--go', b.mint, a.pool); assert.equal(code, 0); assert.ok(w.chain.count('getProgramAccounts') > 0, 'the mint is looked for on the chain when no config on file has its pool');
  assert.deepEqual(w.claims().map(read).map(x => [x.pool, x.maxQuote]), [[b.pool, 4_000_000n], [a.pool, 3_000_000n]]);
});

test('what is refused: a coin still on Ember\'s lists (the keeper claims and routes it), a pool whose fees are another wallet\'s, an address that is no coin, and something that is not an address at all', async () => {
  const w = world(); const sol = w.config(), theirs = w.config({ feeClaimer: fresh() }); const live = w.pool(sol, { fee: 9_000_000_000n, listed: true }), other = w.pool(theirs, { fee: 8_000_000_000n }), gone = w.pool(sol, { fee: 1_000_000n }); const nothing = fresh();
  let code = await w.run('--go', live.mint, live.pool, other.mint, nothing, gone.mint);
  assert.equal(code, 1, 'an address with no pool is an error to look at'); assert.deepEqual(w.claims().map(read).map(x => x.pool), [gone.pool], 'only the coin that is off the lists and ours');
  assert.ok(w.text().includes(`on Ember's lists. Its fees are the keeper's to claim and to route: npm run solana:claim-dbc -- --pool ${live.mint}`)); assert.equal(w.text().split('on Ember\'s lists.').length - 1, 2, 'by mint and by pool alike');
  assert.match(w.text(), /the fee claimer of its pool is \w+, not the platform wallet\. Nothing there is ours to claim/); assert.match(w.text(), /no bonding-curve pool found for this address/);
  assert.match(w.text(), /2 on Ember's lists, left to the keeper · 1 not the platform wallet's to claim/);
  const before = w.chain.requests.length; code = await w.run('--go', gone.mint, '-go', 'notanaddress'); assert.equal(code, 1); assert.match(w.text(), /not a Solana address: -go, notanaddress/); assert.equal(w.chain.requests.length, before, 'and nothing is read or sent when one argument is wrong');
});

test('the transaction is the one the live keeper sends: its claim of 8.554619 MET on 2026-11-19 (262iGJEQ…7Pv5), rebuilt by the same function, account for account', async () => {
  const w = world(); const KEEPER = new PublicKey('GZjYfGyUNQfDChcQ66Gc3ZMcQqPEisyRYe1nPyQhP9bp'); const config = '52wJT729xBvzAmfZCwbAdXDDYquuFhPJPQKo8tgJ3S2B', pool = 'EFd4ePnuRj35CLM4XxKPycPChVdEVz35NUqjA9U9zHgr', paidInto = 'B6AWCdJQEzW2ju54B2yc33VpUYPdaGJzHzknNMp1GFGD';
  assert.equal(getAssociatedTokenAddressSync(new PublicKey(MET), KEEPER).toBase58(), paidInto, 'the account the live claim paid into is the platform wallet\'s MET account: the fee claimer is that wallet');
  const mint = fresh(); w.chain.put(config, { owner: DBC, data: configData(w.program, { quoteMint: MET, feeClaimer: KEEPER.toBase58(), leftoverReceiver: KEEPER.toBase58() }) });
  w.chain.put(pool, { owner: DBC, data: poolData(w.program, { config, creator: fresh(), baseMint: mint, baseVault: fresh(), quoteVault: fresh(), partnerQuoteFee: 8_554_619n }) });
  w.chain.put(paidInto, { owner: TOKEN_PROGRAM_ID.toBase58(), data: Buffer.alloc(165) }); /* the MET account was there already; the coin's own account was not, and the live transaction opened it */
  const tx = await realD.claimPartnerFeeTx({ pool }, { feeClaimer: KEEPER, maxBaseAmount: new BN(0), maxQuoteAmount: new BN('8554619'), client: w.client }); realD.withPriorityFee(tx, 300_000);
  assert.equal(tx.instructions.length, 3, 'three instructions, as on Solscan');
  const [fee, ata, claim] = tx.instructions; const baseAta = getAssociatedTokenAddressSync(new PublicKey(mint), KEEPER);
  assert.ok(fee.programId.equals(ComputeBudgetProgram.programId)); assert.equal(fee.data[0], 3); assert.equal(u64(fee.data, 1), 300_000n, '#1 SetComputeUnitPrice, 0.3 lamports a unit');
  assert.equal(ata.programId.toBase58(), 'ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL'); assert.equal(ata.data[0], 1, '#2 createIdempotent'); assert.deepEqual(ata.keys.map(k => k.pubkey.toBase58()), [KEEPER.toBase58(), baseAta.toBase58(), KEEPER.toBase58(), mint, SystemProgram.programId.toBase58(), TOKEN_PROGRAM_ID.toBase58()]);
  assert.equal(claim.programId.toBase58(), DBC); assert.ok(claim.data.subarray(0, 8).equals(CLAIM)); assert.equal(claim.data.length, 24); assert.equal(u64(claim.data, 8), 0n, 'max_amount_a 0'); assert.equal(u64(claim.data, 16), 8_554_619n, 'max_amount_b 8554619');
  const k = claim.keys.map(x => x.pubkey.toBase58()); assert.equal(k.length, 14);
  assert.deepEqual(k.slice(1), [config, pool, baseAta.toBase58(), paidInto, w.pools.get(pool)?.baseVault ?? k[5], k[6], mint, MET, KEEPER.toBase58(), TOKEN_PROGRAM_ID.toBase58(), TOKEN_PROGRAM_ID.toBase58(), '8Ks12pbrD6PXxfty1hVQiE9sc289zgU1zHkvXhrSdriF', DBC], '#3 claim_trading_fee: config, pool, token A and B accounts, vaults, mints, fee claimer, token programs, event authority, program');
  assert.deepEqual(claim.keys.map(x => x.isSigner), [false, false, false, false, false, false, false, false, false, true, false, false, false, false], 'the fee claimer signs, and nobody else');
  // Solscan shows each account as the whole transaction has it: writable when an instruction writes to it, or when it pays the fee
  tx.feePayer = KEEPER; tx.recentBlockhash = (await w.conn.getLatestBlockhash()).blockhash; const msg = tx.compileMessage(); const at = key => msg.accountKeys.findIndex(a => a.toBase58() === key);
  assert.deepEqual(k.map(key => msg.isAccountWritable(at(key))), [false, false, true, true, true, true, true, false, false, true, false, false, false, false], 'writable where Solscan marks it: the pool, the two token accounts, the two vaults, and the fee claimer as the payer');
  assert.deepEqual(msg.accountKeys.slice(0, msg.header.numRequiredSignatures).map(a => a.toBase58()), [KEEPER.toBase58()], 'one signature: the platform wallet\'s');
});

test('the config-wide sweep finds the money again: pools off the lists are taken, listed ones are left to the keeper, a finished curve\'s migration fee rides along once', async () => {
  const w = world(); const sol = w.config({ more: { migrationFeePercentage: 10, migrationQuoteThreshold: 85_000_000_000n } }), met = w.config({ quoteMint: MET, ticker: 'MET' });
  const gone = w.pool(sol, { fee: 1_239_363_375n }), live = w.pool(sol, { fee: 9_000_000_000n, listed: true }); w.pool(sol); w.pool(met, { fee: 10_000n }); /* an empty pool, and one with a third of a cent in it */
  const metGone = w.pool(met, { fee: 196_170_000n }), done = w.pool(sol, { fee: 2_000_000n, more: { isMigrated: 1 } }), paid = w.pool(sol, { more: { isMigrated: 1, migrationFeeWithdrawStatus: 0b100 } });
  w.key = false; let code = await w.run(); assert.equal(code, 0); assert.equal(w.sent.length, 0);
  assert.match(w.text(), /DRY RUN: 7 pool\(s\) scanned · 1 Ember-listed left to the keeper · 3 worth ≥ \$0\.1/); assert.ok(w.text().includes('claimable 9.7414 SOL'), '1.2394 of fees, 0.002 of fees and the 8.5 SOL migration fee'); assert.ok(w.text().includes('claimable 196.1700 MET')); assert.ok(w.text().includes('add --go to claim it all'));
  w.key = true; code = await w.run('--go'); assert.equal(code, 0); assert.equal(w.sent.length, 4, 'three claims and one migration fee');
  assert.deepEqual(w.claims().map(read).map(x => [x.pool, x.maxBase, x.maxQuote]).sort(), [[gone.pool, 0n, 1_239_363_375n], [done.pool, 0n, 2_000_000n], [metGone.pool, 0n, 196_170_000n]].sort()); assert.ok(!w.claims().map(read).some(x => x.pool === live.pool || x.pool === paid.pool));
  const mig = w.sent.flatMap(tx => tx.instructions).filter(ix => ix.programId.toBase58() === DBC && !ix.data.subarray(0, 8).equals(CLAIM)); assert.equal(mig.length, 1); assert.ok(mig[0].keys.some(x => x.pubkey.toBase58() === done.pool));
  assert.ok(w.text().includes('3 pool(s) claimed · 1 migration fee(s) withdrawn · 0 failed'));
  code = await w.run('--go', '--no-migrations'); assert.equal(w.sent.length, 4, 'a second sweep finds nothing left'); assert.match(w.text(), /0 worth/);
  code = await w.run('--config', met.config); assert.match(w.text(), /sweeping 1 config\(s\)/); code = await w.run('--config', fresh()); assert.equal(code, 1); assert.match(w.text(), /is not in the registry/);
});

test('a pair with no price: a named coin is listed and claimed all the same; the sweep leaves it, says so, and `--min 0` takes it', async () => {
  const w = world({ price: { [MET]: 0.2727 } }); const sol = w.config(); const a = w.pool(sol, { fee: 500_000_000n }); w.pool(sol); /* and a pool with nothing in it, which no floor of nought may list */
  let code = await w.run(a.mint); assert.equal(code, 0); assert.ok(w.text().includes('0.5000 SOL waiting'), 'the amount, without dollars'); assert.match(w.text(), /1 with fees waiting/);
  code = await w.run(); assert.match(w.text(), /no price for SOL: its pools cannot be valued against the floor \(--min 0 takes them\)/); assert.match(w.text(), /0 worth/); assert.match(w.text(), /1 pool\(s\) with fees were left because their pair has no price/); assert.match(w.text(), /nothing to claim/);
  code = await w.run('--min', '0'); assert.match(w.text(), /1 worth ≥ \$0/); assert.ok(w.text().includes('claimable 0.5000 SOL'));
  code = await w.run('--go', a.mint); assert.equal(code, 0); assert.equal(w.claims().length, 1); assert.equal(read(w.claims()[0]).maxQuote, 500_000_000n);
  // a floor asked for by name is kept: a named coin under it is left
  const b = w.pool(w.config({ quoteMint: MET, ticker: 'MET' }), { fee: 1_000_000n }); code = await w.run('--go', '--min', '5', b.mint); assert.equal(w.claims().length, 1); assert.match(w.text(), /under the floor of \$5/);
});

test('a pair token that left the registry is read from its mint; a transfer-hook pool nobody told the script about takes the v2 instruction; a claim that fails is counted and the run goes on', async () => {
  const w = world(); const odd = fresh(); const mintAcc = Buffer.alloc(82); mintAcc[44] = 8; w.chain.put(odd, { owner: TOKEN_PROGRAM_ID.toBase58(), data: mintAcc }); w.price[odd] = 2;
  const cfg = w.config({ quoteMint: odd, ticker: 'ODD' }); const a = w.pool(cfg, { fee: 250_000_000n });
  let code = await w.run(a.mint); assert.equal(code, 0); assert.ok(w.text().includes(`pair ${odd.slice(0, 4)}…`)); assert.ok(w.text().includes(`2.5000 ${odd.slice(0, 4)}… ($5) waiting`), 'eight decimals, read from byte 44 of the mint');
  const calls = []; const real = w.D.claimPartnerFeeTx; w.D.claimPartnerFeeTx = async (l, o) => { calls.push(Boolean(l.guard)); if (!l.guard) throw new Error('Pool uses a transfer hook, use claimPartnerTradingFee2'); return real({ pool: l.pool }, o); };
  code = await w.run('--go', a.mint); assert.equal(code, 0); assert.deepEqual(calls, [false, true], 'the SDK names the hook pool, and the claim is built again as v2'); assert.equal(w.claims().length, 1);
  const sol = w.config(); const b = w.pool(sol, { fee: 1_000_000_000n }), c = w.pool(sol, { fee: 2_000_000_000n }); w.D.claimPartnerFeeTx = async (l, o) => { if (l.pool === b.pool) throw new Error('blockhash not found'); return real(l, o); };
  code = await w.run('--go', b.mint, c.mint); assert.equal(code, 1); assert.match(w.text(), /✗ .*blockhash not found/); assert.ok(w.text().includes('1 pool(s) claimed · 0 migration fee(s) withdrawn · 1 failed (rerun is safe: a claimed pool reads zero)')); assert.equal(read(w.claims().at(-1)).pool, c.pool);
  assert.match(w.report().slice(1).find(r => r[0] === b.pool)[8], /blockhash not found/, 'the report keeps the error');
});

test('run as a command: a wrong argument ends before any setting is read or any module of Ember\'s is loaded, and importing the file runs nothing', () => {
  const script = fileURLToPath(new URL('../scripts/dbc-claim-all.mjs', import.meta.url));
  const r = spawnSync(process.execPath, [script, '--go', 'notanaddress'], { encoding: 'utf8', env: { ...process.env, SOLANA_RPC_URL: '', SOLANA_PLATFORM_KEYPAIR: '' }, cwd: dir, timeout: 60_000 });
  assert.equal(r.status, 1); assert.match(r.stdout, /not a Solana address: notanaddress/); assert.equal(r.stderr.replace(/^.*bigint: Failed.*$/gm, '').trim(), '');
  const src = fs.readFileSync(script, 'utf8'); assert.ok(!src.includes(String.fromCharCode(0x2014)), 'no em dash');
  assert.ok(src.includes('const pool = p.publicKey.toBase58(); const a = poolStateOf(p.account);') && !/const a = p\.account;/.test(src), 'the sweep reads the pool through poolStateOf');
  assert.ok(src.includes("loadProjectEnv(['.env.deploy', '.env']); /* before solana/dbc.mjs is loaded") && src.indexOf('loadProjectEnv([') < src.indexOf('process.exit(await main())'), 'settings are loaded before Ember\'s launch module, which reads them as it loads');
});
