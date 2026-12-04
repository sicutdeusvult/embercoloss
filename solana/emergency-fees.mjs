/**
 * Emergency fee collector for the EXISTING configured authority.
 * No config rewrite, swaps, LP/NFT transfers, external creator signatures, or ledger forgiveness.
 * Claims to the source, derives exact credits from finalized receipts, then forwards those credits.
 */
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { Connection, PublicKey, Transaction, TransactionMessage, VersionedTransaction, SystemProgram } from '@solana/web3.js';
import * as T from '@solana/spl-token';
import BN from 'bn.js';
import { CpAmm, getUnClaimLpFee, deriveRewardVaultAddress, getUserRewardPending } from '@meteora-ag/cp-amm-sdk';
import { DynamicBondingCurveClient, deriveDbcPoolAddress } from '@meteora-ag/dynamic-bonding-curve-sdk';
import { solanaConnection, platformKeypair, withPriorityFee } from './dbc.mjs';
import { EMERGENCY_SOURCE, EMERGENCY_DESTINATION, EMERGENCY_CONFIG, MAINNET_GENESIS, emergencySettings, emergencyDirectory, withEmergencyRaw, encodeBase58 } from './emergency-policy.mjs';
import { EmergencyJournal, durableJson, readJson, armLatch, acquireEmergencyLock, extractClaimCredits, verifyForwardReceipt, lamportDelta } from './emergency-journal.mjs';

import { migrationFeePolicy, partnerCreationFeeUnclaimed } from './emergency-model.mjs';
import { settleEmergencyOperation } from './emergency-settlement.mjs';
import { rpcEndpoints } from './rpc.mjs';
import { discoverPools, DiscoveryCache, createDiscoveryFetch, discoveryReadSettings, discoveryScanSettings } from './emergency-discovery.mjs';
import { orderDbcWork } from './emergency-plan.mjs';

const SOURCE = new PublicKey(EMERGENCY_SOURCE), DEST = new PublicKey(EMERGENCY_DESTINATION);
const SOL = T.NATIVE_MINT.toBase58();
const U64_MAX = new BN('18446744073709551615');
const key = v => v?.toBase58?.() || String(v || '');
const inner = v => v?.poolState || v;
const raw = v => { if (v === undefined || v === null || !/^\d+$/.test(String(v))) throw new Error('Missing or invalid on-chain integer field'); return BigInt(String(v)); };
const nonzero = v => v !== undefined && v !== null && raw(v) > 0n;

const idFor = (prefix, text) => `${prefix}-${createHash('sha256').update(text).digest('hex').slice(0, 48)}`;
let busy = false;
let stopRequested = false;
let discoveryAbort = null;
export const emergencyBusy = () => busy;
export const stopEmergency = () => { stopRequested = true; discoveryAbort?.abort(); };

export function emergencyStatus() {
  const settings = emergencySettings();
  const directory = emergencyDirectory();
  const operations = new EmergencyJournal(directory).all();
  return {
    ...settings, reserveLamports: settings.reserveLamports.toString(), operatingFloorLamports: settings.operatingFloorLamports.toString(), busy,
    launchesFile: path.resolve(process.env.SOLANA_LAUNCHES_FILE || '.data/solana-launches.json'),
    lockPresent: fs.existsSync(path.join(directory, 'runner.lock')),
    operations: operations.length,
    unresolved: operations.filter(o => o.status !== 'settled' && o.attempts.some(a => a.status !== 'failed')).map(o => ({ id: o.id, kind: o.kind, status: o.status, signature: o.attempts.at(-1)?.signature || null })),
    lastReport: readJson(path.join(directory, 'last-report.json'), null),
  };
}
function snapshotLegacyState(directory, launchesFile) {
  const dest = path.join(directory, 'legacy-snapshot');
  if (fs.existsSync(path.join(dest, 'manifest.json'))) return;
  fs.mkdirSync(dest, { recursive: true, mode: 0o700 });
  const root = path.dirname(launchesFile);
  const files = new Set([launchesFile, ...['solana-modes.json', 'solana-keeper.json', 'solana-payouts.json', 'solana-totals.json', 'solana-wallet-payouts.json', 'solana-council.json', 'solana-burnplan.json'].map(n => path.join(root, n))]);
  for (const variable of ['SOLANA_MODES_FILE', 'SOLANA_KEEPER_FILE', 'SOLANA_PAYOUTS_FILE']) if (process.env[variable]) files.add(path.resolve(process.env[variable]));
  const manifest = [];
  for (const file of files) {
    if (!fs.existsSync(file)) continue;
    const data = fs.readFileSync(file); const name = `${manifest.length}-${path.basename(file)}`;
    const snapshotFile = path.join(dest, name);
    if (fs.existsSync(snapshotFile)) { if (!fs.readFileSync(snapshotFile).equals(data)) throw new Error('Incomplete legacy snapshot differs from live state; audit before retrying'); }
    else { const fd = fs.openSync(snapshotFile, 'wx', 0o600); try { fs.writeFileSync(fd, data); fs.fsyncSync(fd); } finally { fs.closeSync(fd); } }
    manifest.push({ file, snapshot: name, sha256: createHash('sha256').update(data).digest('hex') });
  }
  durableJson(path.join(dest, 'manifest.json'), { at: new Date().toISOString(), files: manifest, note: 'Frozen legacy obligations are preserved, not marked paid or extinguished.' });
}

class Runner {
  constructor(options, report) {
    this.options = options; this.report = report; this.settings = emergencySettings();
    this.conn = solanaConnection();
    // Separate SDK instances using finalized state for emergency discovery and eligibility.
    this.dbc = new DynamicBondingCurveClient(this.conn, 'finalized');
    this.cp = new CpAmm(this.conn);
    this.journal = new EmergencyJournal(this.settings.directory);
    this.mints = new Map(); this.knownPositions = []; this.positionAccounts = new Set();
    // Batched discovery snapshot: raw account bytes by address, decoded lazily. Used ONLY to skip idle pools and order work.
    this.poolData = new Map(); this.configData = new Map(); this.decodedConfigs = new Map(); this.program = null;
  }
  log(text) { this.options.log?.(`[emergency] ${text}`); }
  error(scope, error) { this.report.errors.push({ scope, error: String(error?.message || error) }); this.log(`${scope}: ${error.message || error}`); }
  stage(text) { this.report.stage = text; this.log(text); }
  async initialize() {
    this.stage('initialize: mainnet genesis check');
    const genesis = await this.conn.getGenesisHash();
    if (genesis !== MAINNET_GENESIS) throw new Error(`Wrong network genesis ${genesis}; only Solana mainnet-beta is allowed`);
    this.report.genesis = genesis;
    this.stage('initialize: destination and signer checks');
    const destinationInfo = await this.conn.getAccountInfo(DEST, 'finalized');
    if (!PublicKey.isOnCurve(DEST.toBytes()) || (destinationInfo && (!destinationInfo.owner.equals(SystemProgram.programId) || destinationInfo.executable || destinationInfo.data.length))) throw new Error('Destination is not a plain system wallet');
    if (this.options.execute || process.env.SOLANA_PLATFORM_KEYPAIR) {
      this.signer = platformKeypair();
      if (!this.signer.publicKey.equals(SOURCE)) throw new Error(`SOLANA_PLATFORM_KEYPAIR is NOT ${EMERGENCY_SOURCE}; no signing allowed`);
      if (this.options.execute && !this.settings.active) throw new Error('Set EMERGENCY_FEES_ENABLED=1 and deploy/restart all workers first');
    }
    this.report.signerVerified = Boolean(this.signer);
    this.stage('initialize: source SOL balance');
    this.report.sourceBalanceLamports = String(await this.conn.getBalance(SOURCE, 'finalized'));
    this.report.sdk = { dbcMethods: ['getPoolConfigsByOwner', 'getPoolsByConfig', 'getPoolsByCreator'].map(n => ({ name: n, available: typeof this.dbc.state[n] === 'function' })), dammPositionsAvailable: typeof this.cp.getPositionsByUser === 'function' };
  }
  async mint(mintAddress) {
    const address = key(mintAddress); if (this.mints.has(address)) return this.mints.get(address);
    const pk = new PublicKey(address), info = await this.conn.getAccountInfo(pk, 'finalized');
    if (!info || ![key(T.TOKEN_PROGRAM_ID), key(T.TOKEN_2022_PROGRAM_ID)].includes(key(info.owner))) throw new Error(`Unsupported or missing mint: ${address}`);
    const m = T.unpackMint(pk, info, info.owner);
    if (info.owner.equals(T.TOKEN_2022_PROGRAM_ID)) {
      const allowed = new Set([T.ExtensionType.MetadataPointer, T.ExtensionType.TokenMetadata, T.ExtensionType.MintCloseAuthority].filter(v => typeof v === 'number'));
      const unsupported = T.getExtensionTypes(m.tlvData).filter(v => !allowed.has(v));
      if (unsupported.length) throw new Error(`Mint ${address} has unsupported Token-2022 extensions ${unsupported.join(',')}; no claim/sweep (includes transfer fees/hooks/confidential/non-transferable features)`);
    }
    const result = { mint: address, program: key(info.owner), decimals: m.decimals, supply: m.supply.toString(), account: key(T.getAssociatedTokenAddressSync(pk, SOURCE, false, info.owner)), wrappedSol: address === SOL };
    this.mints.set(address, result); return result;
  }
  async expected(mint, vault) { return { ...await this.mint(mint), vault: key(vault) }; }
  async discover() {
    this.stage('discovery: read live launch registry');
    const launchesFile = path.resolve(process.env.SOLANA_LAUNCHES_FILE || '.data/solana-launches.json');
    // Fail instead of treating a missing/malformed live file as an empty, complete platform inventory.
    if (!fs.existsSync(launchesFile)) throw new Error(`Launch file missing: ${launchesFile}. Use the LIVE Render service Shell and its existing SOLANA_LAUNCHES_FILE; do not create an empty substitute.`);
    const launches = readJson(launchesFile);
    if (!Array.isArray(launches)) throw new Error('Live launch file must contain a JSON array');
    this.report.launchesFile = launchesFile; this.report.launchesOnDisk = launches.length;
    const poolMap = new Map(); const configs = new Set([EMERGENCY_CONFIG]);
    for (const c of String(process.env.EMERGENCY_FEES_EXTRA_CONFIGS || '').split(/[\s,]+/).filter(Boolean)) configs.add(key(new PublicKey(c)));
    for (const l of launches) {
      if (l.engine && l.engine !== 'dbc') { this.report.exclusions.push({ pool: l.pool, reason: `Unsupported launch engine ${l.engine}` }); continue; }
      let pool = l.pool, origin = 'live-launch-file';
      // The pool address is a PDA of (config, base mint, quote mint): a record that lost its pool field can still be located.
      if (!pool && l.config && l.mint && l.quoteMint) { try { pool = key(deriveDbcPoolAddress(new PublicKey(l.quoteMint), new PublicKey(l.mint), new PublicKey(l.config))); origin = 'derived-from-launch-record'; } catch {} }
      if (pool) poolMap.set(pool, { ...l, pool, origins: [origin] });
      if (l.config) configs.add(l.config);
    }
    const prior = readJson(path.join(this.settings.directory, 'inventory.json'), { pools: [] });
    for (const l of prior.pools || []) if (l.pool && !poolMap.has(l.pool)) poolMap.set(l.pool, { ...l, origins: l.origins?.length ? l.origins : ['prior-inventory'] });

    const endpoints = rpcEndpoints().map(e => e.url);
    discoveryAbort = new AbortController();
    if (stopRequested) discoveryAbort.abort();
    const scanSettings = discoveryScanSettings();
    // The narrow "what does the registry not know" scans get a wall-clock budget so a slow or failing provider can never
    // hold up fee routing. An explicit deep sweep is an operator action and runs to completion (it resumes if interrupted).
    const budget = new AbortController();
    const budgetMs = this.options.deepDiscovery ? 0 : (this.options.scanBudgetMs || scanSettings.scanBudgetMs);
    let budgetTimer = null; // armed by discovery when the scan phase begins, not while known pools are being read
    const scanSignal = AbortSignal.any([discoveryAbort.signal, budget.signal]);
    const reader = signal => new Connection(endpoints[0], {
      commitment: 'finalized', disableRetryOnRateLimit: true,
      fetch: createDiscoveryFetch({ endpoints, signal, ...discoveryReadSettings(), log: text => this.log(text) }),
    });
    const readConnection = reader(discoveryAbort.signal), scanConnection = reader(scanSignal);
    const readDbc = new DynamicBondingCurveClient(readConnection, 'finalized');
    this.program = typeof readDbc.state.getProgram === 'function' ? readDbc.state.getProgram() : readDbc.state.program; /* ui.257: 2.0 exposes `program` */
    this.stage(`discovery: verify ${poolMap.size} known pools by address (${launches.length} disk launch records)`);
    let found;
    try {
      found = await discoverPools({
        program: this.program, connection: readConnection, scanConnection, source: SOURCE,
        knownPools: [...poolMap.entries()].map(([pool, row]) => [pool, (row.origins || ['prior-inventory'])[0]]), knownConfigs: configs,
        cache: new DiscoveryCache(this.settings.directory, { program: key(this.program.programId), source: EMERGENCY_SOURCE }),
        settings: scanSettings, deep: Boolean(this.options.deepDiscovery), rescan: Boolean(this.options.rescan),
        signal: discoveryAbort.signal, scanSignal, makeKey: address => new PublicKey(address), log: text => this.log(text),
        beforeScans: () => { if (budgetMs && !budgetTimer) { budgetTimer = setTimeout(() => budget.abort(), budgetMs); budgetTimer.unref?.(); } },
      });
    } finally { if (budgetTimer) clearTimeout(budgetTimer); }
    for (const e of found.errors) this.report.errors.push({ scope: `discovery: ${e.scope}`, error: e.error });
    for (const exclusion of found.exclusions) this.report.exclusions.push(exclusion);
    // On-chain headers win over registry fields. Addresses that are absent or are not pools were dropped by discovery;
    // addresses whose batch could not be read stay in the list and take the ordinary per-pool path, which reads them itself.
    const pools = [];
    for (const row of found.rows) {
      const st = row.account.poolState; const { unverified: _stale, ...old } = poolMap.get(row.publicKey) || {};
      pools.push({ ...old, pool: row.publicKey, config: st.config, mint: st.baseMint, creatorWallet: st.creator, origins: [...new Set([...(old.origins || []), ...row.origins])] });
    }
    for (const u of found.unverified) pools.push({ ...(poolMap.get(u.pool) || {}), pool: u.pool, origins: [...new Set([...(poolMap.get(u.pool)?.origins || []), ...u.origins])], unverified: true });
    this.poolData = found.data; this.configData = found.configData;
    this.report.discoveryMethod = 'registry-verified-v2';
    this.report.discoveryScans = found.scans;
    this.report.discoveryCoverage = found.coverage;
    this.stage('discovery: source-owned DAMM v2 positions');
    if (stopRequested) throw new Error('Emergency runner stopping');
    try {
      this.knownPositions = await this.cp.getPositionsByUser(SOURCE);
      if (!Array.isArray(this.knownPositions)) throw new Error('Unexpected DAMM position discovery layout');
      for (const p of this.knownPositions) {
        if (!p.position || !p.positionNftAccount || !p.positionState?.pool) throw new Error('Unknown DAMM position layout');
        this.positionAccounts.add(key(p.positionNftAccount));
      }
      this.report.dammDiscoveryOk = true;
    } catch (e) { this.knownPositions = []; this.report.dammDiscoveryOk = false; this.error('DAMM v2 source-owned position discovery', e); }
    this.report.configsDiscovered = found.configs.size; this.report.poolsDiscovered = pools.length; this.report.dammPositionsDiscovered = this.knownPositions.length;
    // "Complete" keeps its strict meaning: every controlled config was swept for unknown pools and nothing failed.
    // It no longer gates claims. Verified pools are claimed from regardless; see discoveryCoverage for what was covered.
    this.report.discoveryComplete = found.complete && this.report.dammDiscoveryOk;
    this.log(`${launches.length} disk records; ${pools.length} DBC pools; ${found.configs.size} controlled configs; ${this.knownPositions.length} owned DAMM positions; coverage ${found.coverage.level}`);
    // Do not persist a dry-run or overwrite/shrink the platform's launches file.
    if (this.options.execute) durableJson(path.join(this.settings.directory, 'inventory.json'), { at: new Date().toISOString(), complete: this.report.discoveryComplete, pools });
    return pools;
  }
  /** Decoded { st, config } for one pool from the batched snapshot, or null. Never used to build or authorize a claim. */
  preview(row) {
    const pool = this.poolData.get(row.pool); if (!pool || !this.program) return null;
    const st = inner(this.program.coder.accounts.decode(pool.type, pool.data));
    const configKey = key(st.config); let config = this.decodedConfigs.get(configKey);
    if (!config) {
      const entry = this.configData.get(configKey); if (!entry) return null;
      const decoded = this.program.coder.accounts.decode(entry.type, entry.data);
      // The 20-point curve is two thirds of a decoded config and no eligibility check reads it: keep thousands of configs small.
      const { curve: _curve, ...slim } = decoded?.config || decoded; config = slim;
      this.decodedConfigs.set(configKey, config);
    }
    return { st, config };
  }
  async simulate(tx) {
    if (!(tx instanceof Transaction)) throw new Error('SDK returned a non-legacy Transaction; adapter review required');
    withPriorityFee(tx);
    tx.feePayer = SOURCE;
    const bh = await this.conn.getLatestBlockhash('confirmed'); tx.recentBlockhash = bh.blockhash;
    const message = new TransactionMessage({ payerKey: SOURCE, recentBlockhash: bh.blockhash, instructions: tx.instructions }).compileToV0Message();
    if (message.header.numRequiredSignatures !== 1 || !message.staticAccountKeys[0].equals(SOURCE)) throw new Error('Claim requires an unexpected signer');
    const simulated = await this.conn.simulateTransaction(new VersionedTransaction(message), { sigVerify: false, commitment: 'confirmed', accounts: { encoding: 'base64', addresses: [EMERGENCY_SOURCE] } });
    if (simulated.value.err) throw new Error(`Simulation failed: ${JSON.stringify(simulated.value.err)}; ${(simulated.value.logs || []).slice(-6).join(' | ')}`);
    const remaining = simulated.value.accounts?.[0]?.lamports;
    if (!Number.isSafeInteger(remaining) || BigInt(remaining) < this.settings.operatingFloorLamports) throw new Error(`Insufficient SOL after transaction for the ${this.settings.operatingFloorLamports} lamport operating floor; fund the source wallet`);
    // Simulation does not sign/broadcast; any real send below obtains a fresh blockhash and uses preflight too.
    return { unitsConsumed: simulated.value.unitsConsumed || null };
  }
  async sendOperation(op, tx) {
    if (stopRequested) throw Object.assign(new Error('Emergency runner stopping before new signature'), { fatal: true });
    const last = op.attempts.at(-1);
    if (last && last.status !== 'failed') return this.resolveOperation(op);
    await this.simulate(tx);
    const bh = await this.conn.getLatestBlockhash('confirmed'); tx.recentBlockhash = bh.blockhash; tx.feePayer = SOURCE;
    tx.sign(this.signer);
    const bytes = tx.serialize(); const signature = encodeBase58(tx.signature);
    op.attempts.push({ signature, raw: bytes.toString('base64'), lastValidBlockHeight: bh.lastValidBlockHeight, status: 'prepared', preparedAt: new Date().toISOString() });
    op.status = 'broadcast-pending'; this.journal.put(op); // CRITICAL: durable before send
    this.log(`${op.kind} ${op.action || ''} signed ${signature}`);
    return this.resolveOperation(op);
  }
  async resolveOperation(op) {
    return settleEmergencyOperation(op, {
      conn: this.conn, journal: this.journal,
      broadcast: bytes => withEmergencyRaw(bytes, () => this.conn.sendRawTransaction(bytes, { skipPreflight: false, maxRetries: 0 })),
    });
  }
  async forward(credit, claimId, ordinal) {
    const id = idFor('forward', `${claimId}:${ordinal}`);
    let op = this.journal.get(id);
    if (op?.status === 'settled') return;
    if (op?.attempts.length && op.attempts.at(-1).status !== 'failed') {
      const receipt = await this.resolveOperation(op);
      try { op.receivedRaw = verifyForwardReceipt(receipt, op.credit); } catch (e) { throw Object.assign(e, { fatal: true }); }
      op.status = 'settled'; this.journal.put(op);
      this.report.transfers.push({ signature: op.attempts.at(-1).signature, mint: op.credit.native ? 'SOL' : op.credit.mint, amountRaw: op.credit.amount, destination: EMERGENCY_DESTINATION, resumed: true });
      return;
    }
    const amount = raw(credit.amount); if (!amount) return;
    const item = { ...credit };
    let tx = new Transaction();
    if (credit.native) tx.add(SystemProgram.transfer({ fromPubkey: SOURCE, toPubkey: DEST, lamports: amount }));
    else {
      const mint = await this.mint(credit.mint); const program = new PublicKey(mint.program);
      const destinationAccount = T.getAssociatedTokenAddressSync(new PublicKey(mint.mint), DEST, false, program);
      item.destinationAccount = key(destinationAccount);
      const from = new PublicKey(credit.account);
      const current = await T.getAccount(this.conn, from, 'finalized', program);
      if (!current.owner.equals(SOURCE) || current.amount < amount || current.isFrozen) throw Object.assign(new Error(`Cannot forward committed credit ${amount} of ${credit.mint}; source account missing funds/frozen. Legacy jobs must stay stopped.`), { fatal: true });
      tx.add(T.createAssociatedTokenAccountIdempotentInstruction(SOURCE, destinationAccount, DEST, new PublicKey(mint.mint), program), T.createTransferCheckedInstruction(from, new PublicKey(mint.mint), destinationAccount, SOURCE, amount, mint.decimals, [], program));
    }
    op ||= this.journal.create('forward', { claimId, credit: item }, id);
    // A persisted operation owns its original exact amount/account across retries.
    if (JSON.stringify(op.credit) !== JSON.stringify(item)) throw Object.assign(new Error('Forward operation differs from its immutable journal credit'), { fatal: true });
    const receipt = await this.sendOperation(op, tx);
    if (!receipt) throw Object.assign(new Error('Forward requires a finalized receipt'), { fatal: true });
    try { op.receivedRaw = verifyForwardReceipt(receipt, item); }
    catch (e) { throw Object.assign(e, { fatal: true }); }
    op.status = 'settled'; this.journal.put(op);
    this.report.transfers.push({ signature: op.attempts.at(-1).signature, mint: item.native ? 'SOL' : item.mint, amountRaw: item.amount, destination: EMERGENCY_DESTINATION });
  }
  async finishClaim(op) {
    if (op.status === 'settled') return;
    const receipt = op.receipt || await this.resolveOperation(op); if (!receipt) return;
    try {
      if (op.directNative) {
        const amount = lamportDelta(receipt, EMERGENCY_DESTINATION);
        if (amount < 0n) throw new Error('Creation-fee receiver lost SOL unexpectedly');
        op.directReceivedRaw = amount.toString();
        if (amount) this.report.transfers.push({ signature: op.attempts.at(-1).signature, mint: 'SOL', amountRaw: amount.toString(), destination: EMERGENCY_DESTINATION, direct: true });
      } else {
        op.credits ||= extractClaimCredits(receipt, op.expected);
        this.journal.put(op);
        for (const [i, credit] of op.credits.entries()) await this.forward(credit, op.id, i);
      }
      op.status = 'settled'; this.journal.put(op);
    } catch (e) { throw Object.assign(e, { fatal: true }); }
  }
  async resume() {
    const ops = this.journal.all();
    // All unresolved signatures are reconciled before any new claim, sweep, or payout.
    for (const op of ops) {
      if (op.status === 'settled' || op.attempts.at(-1)?.status === 'failed' || !op.attempts.length) continue;
      await this.resolveOperation(op);
    }
    for (const op of this.journal.all()) {
      if (op.kind === 'claim' && op.status !== 'settled' && op.attempts.at(-1)?.status === 'finalized') await this.finishClaim(op);
      if (op.kind === 'sweep' && op.status !== 'settled') await this.finishSweep(op);
      if (op.kind === 'forward' && !this.journal.get(op.claimId)) throw Object.assign(new Error(`Orphan forwarding operation ${op.id}`), { fatal: true });
    }
  }
  async claim(action, pool, build, expected, { once = false, directNative = false } = {}) {
    const id = once ? idFor('claim', `${pool}:${action}`) : null;
    let op = id && this.journal.get(id);
    if (op?.status === 'settled') return;
    const tx = await build();
    const simulation = await this.simulate(tx);
    this.report.plannedClaims.push({ action, pool, mints: expected.map(e => e.mint), simulation: 'passed', ...simulation });
    if (!this.options.execute) return;
    op ||= this.journal.create('claim', { action, pool, expected, directNative }, id || undefined);
    const receipt = await this.sendOperation(op, tx);
    if (receipt) await this.finishClaim(op);
  }
  async dbcPool(row) {
    const p = new PublicKey(row.pool); const wrapped = await this.dbc.state.getPool(p); const st = inner(wrapped);
    if (!st) throw new Error('On-chain pool not found');
    const config = await this.dbc.state.getPoolConfig(st.config); if (!config) throw new Error('On-chain config not found');
    const hooked = await (typeof this.dbc.state.getProgram === 'function' ? this.dbc.state.getProgram() : this.dbc.state.program).account.configWithTransferHook.fetchNullable(st.config).then(Boolean).catch(() => false); /* ui.188 */
    const partner = key(config.feeClaimer) === EMERGENCY_SOURCE, creator = key(st.creator) === EMERGENCY_SOURCE, leftover = key(config.leftoverReceiver) === EMERGENCY_SOURCE;
    this.report.authorities.push({ pool: row.pool, config: key(st.config), feeClaimer: key(config.feeClaimer), leftoverReceiver: key(config.leftoverReceiver), creator: key(st.creator), partnerControlled: partner, creatorControlled: creator, leftoverControlled: leftover, creatorTradingFeePercentage: Number(config.creatorTradingFeePercentage), creatorLockedLiquidityPercentage: Number(config.creatorPermanentLockedLiquidityPercentage || 0), migrationOption: Number(config.migrationOption) });
    if (!partner) this.report.exclusions.push({ pool: row.pool, reason: 'Different DBC fee claimer', authority: key(config.feeClaimer) });
    if (!creator && (Number(config.creatorTradingFeePercentage) > 0 || nonzero(st.creatorBaseFee) || nonzero(st.creatorQuoteFee) || Number(config.creatorPermanentLockedLiquidityPercentage) > 0 || Number(config.creatorLiquidityPercentage) > 0 || Number(config.creatorMigrationFeePercentage ?? config.migrationFee?.creatorFeePercentage ?? 0) > 0)) this.report.exclusions.push({ pool: row.pool, reason: 'Creator/creator LP allocation may be externally controlled; source feeClaimer cannot override it', authority: key(st.creator) });
    if (!leftover) this.report.exclusions.push({ pool: row.pool, reason: 'Leftover receiver is not source', authority: key(config.leftoverReceiver) });
    const base = await this.expected(st.baseMint, st.baseVault), quote = await this.expected(config.quoteMint, st.quoteVault);
    // BOTH base and quote; do not inherit the old keeper's quote-only/price/USD/visibility filters.
    if (partner && (raw(st.partnerBaseFee) > 0n || raw(st.partnerQuoteFee) > 0n)) await this.claim('dbc-partner-trading', row.pool, () => (hooked ? this.dbc.partner.claimPartnerTradingFee2 : this.dbc.partner.claimPartnerTradingFee).call(this.dbc.partner, { pool: p, feeClaimer: SOURCE, payer: SOURCE, receiver: SOURCE, maxBaseAmount: U64_MAX, maxQuoteAmount: U64_MAX }), [base, quote]); /* ui.188: a transfer-hook pool (its config is a ConfigWithTransferHook account) takes the v2 claim; v1 answers PoolTypeMismatch */
    if (creator && (raw(st.creatorBaseFee) > 0n || raw(st.creatorQuoteFee) > 0n)) await this.claim('dbc-creator-trading', row.pool, () => this.dbc.creator.claimCreatorTradingFee({ pool: p, creator: SOURCE, payer: SOURCE, receiver: SOURCE, maxBaseAmount: U64_MAX, maxQuoteAmount: U64_MAX }), [base, quote]);
    const finished = nonzero(st.finishCurveTimestamp) || Number(st.isMigrated) !== 0;
    const surplus = finished && raw(st.quoteReserve) > raw(config.migrationQuoteThreshold);
    if (partner && surplus && Number(st.isPartnerWithdrawSurplus) === 0) await this.claim('dbc-partner-surplus', row.pool, () => this.dbc.partner.partnerWithdrawSurplus({ pool: p, feeClaimer: SOURCE }), [quote], { once: true });
    if (creator && surplus && Number(config.creatorTradingFeePercentage) > 0 && Number(st.isCreatorWithdrawSurplus) === 0) await this.claim('dbc-creator-surplus', row.pool, () => this.dbc.creator.creatorWithdrawSurplus({ pool: p, creator: SOURCE }), [quote], { once: true });
    const migrated = Number(st.migrationProgress) === 3;
    const migrationFees = migrationFeePolicy(config, st);
    if (migrated && migrationFees.percent > 0) {
      if (partner && migrationFees.partnerClaimable) await this.claim('dbc-partner-migration', row.pool, () => this.dbc.partner.partnerWithdrawMigrationFee({ pool: p, sender: SOURCE }), [quote], { once: true });
      if (creator && migrationFees.creatorClaimable) await this.claim('dbc-creator-migration', row.pool, () => this.dbc.creator.creatorWithdrawMigrationFee({ pool: p, sender: SOURCE }), [quote], { once: true });
    }
    if (migrated && leftover && Number(st.isWithdrawLeftover) === 0) await this.claim('dbc-leftover', row.pool, () => this.dbc.migration.withdrawLeftover({ pool: p, payer: SOURCE }), [base], { once: true });
    if (partner && nonzero(config.poolCreationFee) && partnerCreationFeeUnclaimed(st)) {
      if (typeof this.dbc.partner.claimPartnerPoolCreationFee !== 'function') throw new Error('Installed DBC SDK lacks claimPartnerPoolCreationFee; fee remains unclaimed');
      await this.claim('dbc-pool-creation', row.pool, () => this.dbc.partner.claimPartnerPoolCreationFee({ pool: p, feeReceiver: DEST }), [], { once: true, directNative: true });
    }
    if (migrated && Number(config.migrationOption) !== 1) this.report.exclusions.push({ pool: row.pool, reason: 'Migrated pool is not DAMM v2; DAMM v1 fee adapter is not included' });
  }
  async dammPosition(position) {
    const state = await this.cp.fetchPositionState(position.position);
    const pool = state.pool; const st = await this.cp.fetchPoolState(pool);
    const nft = await T.getAccount(this.conn, position.positionNftAccount, 'finalized', T.TOKEN_2022_PROGRAM_ID);
    if (!nft.owner.equals(SOURCE) || nft.amount !== 1n) throw new Error('Position NFT ownership changed; skip');
    const a = await this.expected(st.tokenAMint, st.tokenAVault), b = await this.expected(st.tokenBMint, st.tokenBVault);
    const fees = getUnClaimLpFee(st, state);
    if (raw(fees.feeTokenA) > 0n || raw(fees.feeTokenB) > 0n) {
      await this.claim('damm-position-trading', key(pool), () => this.cp.claimPositionFee({ owner: SOURCE, position: position.position, pool, positionNftAccount: position.positionNftAccount, tokenAMint: st.tokenAMint, tokenBMint: st.tokenBMint, tokenAVault: st.tokenAVault, tokenBVault: st.tokenBVault, tokenAProgram: new PublicKey(a.program), tokenBProgram: new PublicKey(b.program), receiver: SOURCE, feePayer: SOURCE }), [a, b]);
    }
    // Rewards use the official claimReward builder. Simulate to check lifecycle/eligibility; do not fund/create rewards.
    for (let rewardIndex = 0; rewardIndex < (st.rewardInfos || []).length; rewardIndex++) {
      const reward = st.rewardInfos[rewardIndex];
      const rewardMint = reward.mint;
      if (!rewardMint || key(rewardMint) === key(PublicKey.default) || Number(reward.initialized) === 0) continue;
      const blockTime = await this.conn.getBlockTime(await this.conn.getSlot('finalized'));
      if (!Number.isSafeInteger(blockTime)) throw new Error('Cannot obtain chain time for reward eligibility');
      const calculated = getUserRewardPending(st, state, rewardIndex, new BN(blockTime), new BN(0));
      const stored = raw(state.rewardInfos[rewardIndex].rewardPendings);
      if (raw(calculated.userPendingReward) === 0n && stored === 0n) continue;
      const expected = await this.expected(rewardMint, reward.vault || deriveRewardVaultAddress(pool, rewardIndex));
      await this.claim(`damm-reward-${rewardIndex}`, key(pool), () => this.cp.claimReward({ user: SOURCE, position: position.position, poolState: st, positionState: state, positionNftAccount: position.positionNftAccount, rewardIndex, isSkipReward: false, feePayer: SOURCE }), [expected]);
    }
  }
  async walletInventory() {
    const holdings = []; const excluded = [];
    for (const program of [T.TOKEN_PROGRAM_ID, T.TOKEN_2022_PROGRAM_ID]) {
      const rows = await this.conn.getTokenAccountsByOwner(SOURCE, { programId: program }, 'finalized');
      for (const row of rows.value) {
        const account = T.unpackAccount(row.pubkey, row.account, program);
        if (!account.amount) continue;
        if (this.positionAccounts.has(key(row.pubkey))) { excluded.push({ account: key(row.pubkey), reason: 'DAMM position NFT; never swept' }); continue; }
        try {
          const mint = await this.mint(account.mint);
          if (mint.decimals === 0 || account.isFrozen || !account.owner.equals(SOURCE)) { excluded.push({ account: key(row.pubkey), mint: mint.mint, amount: account.amount.toString(), reason: 'Zero-decimal/NFT-like or frozen account; manual classification required' }); continue; }
          holdings.push({ ...mint, account: key(row.pubkey), amount: account.amount.toString(), native: false });
        } catch (e) { excluded.push({ account: key(row.pubkey), mint: key(account.mint), amount: account.amount.toString(), reason: e.message }); }
      }
    }
    return { holdings, excluded };
  }
  async finishSweep(op) {
    if (op.status === 'settled') return;
    for (const [i, credit] of op.credits.entries()) await this.forward(credit, op.id, i);
    op.status = 'settled'; this.journal.put(op);
  }
  async sweepExisting() {
    const inventory = await this.walletInventory();
    this.report.walletInventory = inventory;
    this.report.exclusions.push(...inventory.excluded);
    if (!this.options.sweepExisting) return;
    if (!this.options.ackMixedBalances) throw new Error('--sweep-existing requires --ack-mixed-balances: fungible wallet inventory can include reserved rewards or principal, not just fees');
    // Sweep is deliberately separate from receipt routing. It is NOT an every-tick full-wallet drain.
    this.report.existingSweep = { requested: true, fungibleAccounts: inventory.holdings.length, reserveLamports: this.settings.reserveLamports.toString() };
    if (!this.options.execute) return;
    if (inventory.holdings.length) {
      const op = this.journal.create('sweep', { credits: inventory.holdings, mixedBalancesAcknowledged: true });
      await this.finishSweep(op);
    }
    const balance = await this.conn.getBalance(SOURCE, 'finalized');
    if (!Number.isSafeInteger(balance)) throw new Error('Unsafe SOL balance');
    // Fee is obtained from the actual legacy message; do not hardcode 5,000 lamports.
    const tx = new Transaction().add(SystemProgram.transfer({ fromPubkey: SOURCE, toPubkey: DEST, lamports: 1n }));
    withPriorityFee(tx); tx.feePayer = SOURCE; tx.recentBlockhash = (await this.conn.getLatestBlockhash('confirmed')).blockhash;
    const fee = (await this.conn.getFeeForMessage(tx.compileMessage(), 'confirmed')).value;
    if (!Number.isSafeInteger(fee) || fee < 0) throw new Error('Cannot estimate native sweep network fee');
    // Additional 10,000 lamports prevents an estimation boundary from consuming the configured reserve.
    const amount = BigInt(balance) - this.settings.reserveLamports - BigInt(fee) - 10_000n;
    if (amount > 0n) await this.finishSweep(this.journal.create('sweep', { credits: [{ native: true, mint: SOL, account: EMERGENCY_SOURCE, amount: amount.toString() }], mixedBalancesAcknowledged: true }));
  }
}

export async function runEmergencyFees({ execute = false, sweepExisting = false, ackMixedBalances = false, only = '', deepDiscovery = false, rescan = false, visitAll = false, scanBudgetMs = 0, log = console.log } = {}) {
  if (busy) return { status: 'busy', transfers: [], errors: [] };
  if (stopRequested) return { status: 'stopping', transfers: [], errors: [] };
  busy = true;
  const report = { version: 1, startedAt: new Date().toISOString(), execute, source: EMERGENCY_SOURCE, destination: EMERGENCY_DESTINATION, status: 'started', scope: 'source-authorized claimable fees only', discoveryComplete: false, errors: [], exclusions: [], authorities: [], plannedClaims: [], transfers: [] };
  let release;
  const heartbeat = setInterval(() => log(`[emergency] waiting/progress: ${report.stage || 'starting'}; elapsed ${Math.floor((Date.now() - Date.parse(report.startedAt)) / 1000)}s; checked DBC ${report.dbcPoolsChecked || 0}/${report.poolsDiscovered || '?'}; planned ${report.plannedClaims.length}; finalized forwards ${report.transfers.length}`), 15000);
  heartbeat.unref();
  try {
    // A deep sweep is a read-only discovery pass. It never signs, claims or sweeps, whatever else was requested.
    if (deepDiscovery && (execute || sweepExisting || only)) throw new Error('Deep discovery is a separate read-only pass; run it without --execute, --sweep-existing or --only');
    if (execute) {
      if (!emergencySettings().active) throw new Error('Emergency mode is not enabled');
      release = acquireEmergencyLock(emergencyDirectory());
    }
    const runner = new Runner({ execute, sweepExisting, ackMixedBalances, only, deepDiscovery, rescan, scanBudgetMs, log }, report);
    await runner.initialize();
    if (execute) {
      const launchesFile = path.resolve(process.env.SOLANA_LAUNCHES_FILE || '.data/solana-launches.json');
      if (!fs.existsSync(launchesFile)) throw new Error(`Live launch file missing: ${launchesFile}`);
      snapshotLegacyState(emergencyDirectory(), launchesFile); armLatch(emergencyDirectory());
      runner.stage('reconcile existing journal before any new discovery/claims');
      if (stopRequested) throw new Error('Emergency runner stopping');
      await runner.resume();
    }
    const pools = await runner.discover();
    if (deepDiscovery) {
      report.status = stopRequested ? 'stopping' : 'discovery-only';
      report.note = 'Read-only deep discovery. Nothing was simulated, signed or sent. Results are cached for the next runs.';
      return report;
    }
    // Claims no longer wait for a complete scan of somebody else's program: each pool is independently re-read, authority-checked
    // and simulated by dbcPool(). Fees in a pool that discovery has not found yet simply stay claimable for a later run.
    // The historical wallet sweep is broader than fee receipts, so it keeps the stricter rule: no sweep after ANY discovery error.
    if (sweepExisting && report.errors.length) throw new Error('Discovery reported errors; no historical sweep. Inspect errors first (fee claims are not affected by this rule).');
    const work = orderDbcWork(pools, { preview: row => runner.preview(row), source: EMERGENCY_SOURCE, only, visitAll });
    report.dbcPoolsIdle = work.idle.length; report.dbcPoolsToVisit = work.visit.length;
    runner.stage(`process authorized DBC claims: ${work.visit.length} pools to visit, ${work.idle.length} idle (nothing claimable in the batched snapshot)`);
    // Move explicitly acknowledged existing hot-wallet inventory FIRST, after pending claim credits are settled.
    if (sweepExisting && !only && !stopRequested) await runner.sweepExisting();
    // Idle pools keep their authority/exclusion rows in the report; they cost no RPC and no transaction.
    for (const { authority, exclusions } of work.idle) {
      report.authorities.push(authority); report.exclusions.push(...exclusions);
      report.dbcPoolsChecked = (report.dbcPoolsChecked || 0) + 1;
    }
    // Largest waiting fees and one-time claims first, so a long first pass moves the money that matters before the dust.
    for (const { row } of work.visit) {
      if (stopRequested) break;
      try { await runner.dbcPool(row); } catch (e) { runner.error(`DBC ${row.pool}`, e); if (e.fatal) throw e; }
      report.dbcPoolsChecked = (report.dbcPoolsChecked || 0) + 1; report.dbcPoolsVisited = (report.dbcPoolsVisited || 0) + 1;
      if (report.dbcPoolsVisited % 25 === 0) runner.log(`visited DBC ${report.dbcPoolsVisited}/${work.visit.length}`);
    }
    runner.stage(`process source-owned DAMM positions: ${runner.knownPositions.length}`);
    for (const pos of runner.knownPositions) {
      if (stopRequested) break;
      if (only) {
        // Limit may be a DBC pool/mint or DAMM pool. Never silently process unrelated positions.
        const st = await runner.cp.fetchPoolState(pos.positionState.pool);
        const rows = pools.filter(p => p.pool === only || p.mint === only);
        if (key(pos.positionState.pool) !== only && key(st.tokenAMint) !== only && !rows.some(p => p.mint === key(st.tokenAMint))) continue;
      }
      try { await runner.dammPosition(pos); } catch (e) { runner.error(`DAMM position ${key(pos.position)}`, e); if (e.fatal) throw e; }
    }
    if (!only && !stopRequested && !sweepExisting) await runner.sweepExisting();
    report.status = stopRequested ? 'stopping' : execute ? (report.errors.length ? 'executed-with-errors' : 'executed') : 'dry-run';
    report.fullyCovered = report.discoveryComplete && report.errors.length === 0 && report.exclusions.length === 0 && !only && !stopRequested;
    report.note = 'Only source-authorized claimable proceeds are routed. Protocol fees, independently owned positions, unsupported assets, already-paid funds, liquidity principal and open trading positions are not redirected by this runner.';
  } catch (e) {
    report.status = stopRequested ? 'stopping' : 'blocked'; report.errors.push({ scope: 'runner', error: String(e.message || e) });
    log(`[emergency] BLOCKED: ${e.message || e}`);
  } finally {
    clearInterval(heartbeat); discoveryAbort?.abort(); discoveryAbort = null;
    report.finishedAt = new Date().toISOString();
    try { if (execute && release) durableJson(path.join(emergencyDirectory(), 'last-report.json'), report); }
    finally { try { release?.(); } finally { busy = false; } }
  }
  return report;
}
