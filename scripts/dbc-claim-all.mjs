#!/usr/bin/env node
// 💰 ui.244 The config-wide DBC sweep: claim the PARTNER trading fees of EVERY pool ever launched on this platform's DBC
// configs (yours and every outsider's: the config is public, the feeClaimer is the platform wallet), plus the partner
// migration fee of every completed curve that never had it withdrawn. Pure on-chain claims into the platform wallet:
// no module state is touched, no rounds run, so it is safe to run from ANY machine that holds the keypair and an RPC.
//
//   npm run dbc:claim                         dry: scan every config, count the money, write the CSV report
//   npm run dbc:claim -- --go                 claim it all (quote side; base is never claimed, it would need hook accounts)
//   npm run dbc:claim -- --go --min 0.1       only pools worth at least this much (default $0.10)
//   npm run dbc:claim -- --config <address>   one config only
//   npm run dbc:claim -- --no-migrations      skip the migration-fee leg
//
// NAMED COINS: a coin that was taken off Ember's lists. The keeper no longer knows its pool, so its fees wait on chain.
// Give the mints (or the pool addresses) and only those are looked at: nothing is scanned.
//   npm run dbc:claim -- <mint|pool> [<mint|pool> ...]          dry: what waits in each pool, nothing is signed
//   npm run dbc:claim -- --go <mint|pool> [<mint|pool> ...]     claim them (whatever they are worth, unless --min is given)
//
// ⚠️ Ember-LISTED coins are excluded on purpose: their claims must go through the keeper (claim → route), or their holders
// and creators are silently skipped. For those, run `npm run dbc:all` on the server. This sweep takes everything else.
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { PublicKey } from '@solana/web3.js';
import { TOKEN_PROGRAM_ID, TOKEN_2022_PROGRAM_ID } from '@solana/spl-token';
import BN from 'bn.js';

/** The pool's own fields. SDK 2.0 decodes a pool account as { poolState: {...} }, 1.x gave the fields flat; read through this, both are right.
 *  Read flat on 2.0, every pool showed no fee and no migration, and the sweep ended "0 worth" with money waiting in the pools. */
export const poolStateOf = a => a?.poolState || a || null;

/** Returns the exit code: 0, or 1 when something named could not be found or a claim or a scan failed. `deps` is for the tests: { D, log, sleep }. */
export async function main(args = process.argv.slice(2), deps = {}) {
  const argv = args.filter(a => a !== '--'); const say = deps.log || console.log;
  const go = argv.includes('--go'); const noMig = argv.includes('--no-migrations');
  const mi = argv.indexOf('--min'); const ci = argv.indexOf('--config'); const onlyCfg = ci > -1 ? String(argv[ci + 1] || '') : '';
  const valueAt = new Set([mi, ci].filter(i => i > -1).map(i => i + 1)); const coins = [...new Set(argv.filter((a, i) => !a.startsWith('--') && !valueAt.has(i)))];
  const bad = coins.filter(c => { try { new PublicKey(c); return false; } catch { return true; } });
  if (bad.length) { say(`not a Solana address: ${bad.join(', ')}`); return 1; }
  const minGiven = mi > -1 ? Number(argv[mi + 1]) : NaN; const minUsd = Number.isFinite(minGiven) && minGiven >= 0 ? minGiven : coins.length ? 0 : 0.1; /* a named coin is taken whatever it is worth; the sweep keeps its $0.10 floor (`--min 0` used to read as the default) */
  const D = deps.D || await import('../solana/dbc.mjs');
  const configs = coins.length ? [] : D.knownConfigs().filter(c => c.confirmed !== false && (!onlyCfg || c.config === onlyCfg));
  if (!coins.length && !configs.length) { say(onlyCfg ? `config ${onlyCfg} is not in the registry` : 'no configs on file: the registry is solana-configs.json next to the launches file (or SOLANA_CONFIGS_FILE). Copy it from the server, or run this there.'); return 1; }
  let conn; try { conn = D.solanaConnection(); } catch { say('SOLANA_RPC_URL is not set (.env.deploy): the scan needs an RPC'); return 1; }
  let owner = null; if (go) { try { owner = D.platformKeypair(); } catch { say('--go needs SOLANA_PLATFORM_KEYPAIR (.env.deploy): the dry scan runs without it'); return 1; } } /* a dry scan never touches the key */
  let platform = owner ? owner.publicKey : null; if (!platform) { try { platform = D.platformPubkey(); } catch {} } /* whose fees a named pool's are is checked against this; a dry run that has neither key nor address still lists them */
  const listed = new Set(D.listLaunches().map(l => l.pool));
  const reg = D.loadQuoteRegistry(); const decOf = m => reg.quotes.find(q => q.mint === m)?.decimals ?? 9;
  const prices = new Map(); const priceOf = async m => { if (!prices.has(m)) prices.set(m, await D.jupiterUsdPrice(m).catch(() => 0)); return prices.get(m); };
  const sleep = deps.sleep || (ms => new Promise(r => setTimeout(r, ms)));
  const fmt = u => `$${Number(u || 0).toLocaleString(undefined, { maximumFractionDigits: 2 })}`; const amt = n => Number(n).toFixed(4);
  const rows = []; const totals = {}; let found = 0, skippedListed = 0, claimedOk = 0, failed = 0, migOk = 0, unpriced = 0, scanFailed = 0, notOurs = 0;

  /** One pool that is not on Ember's lists: what waits in it for the platform wallet and, with --go, the claim. Returns the report row, or why there is none ('empty', 'small'). */
  const take = async ({ pool, a, config, tick, dec, usd, hookish, cfgState, mint }) => {
    const pending = BigInt(a.partnerQuoteFee?.toString?.() || '0'); const pendUsd = Number(pending) / 10 ** dec * usd;
    // the one-time partner migration fee: claimable once the curve completed, until the status bit says withdrawn
    let migRaw = 0n;
    if (!noMig) {
      const status = Number(a.migrationFeeWithdrawStatus ?? 0); const migrated = Number(a.isMigrated ?? 0) > 0 || Number(a.migrationProgress ?? 0) > 0;
      if (migrated && (status & 0b100) === 0) { /* bit 2 = partner (virtual_pool.rs) */
        const cs = await cfgState();
        const pct = Number(cs?.migrationFeePercentage ?? cs?.migrationFee?.feePercentage ?? 0);
        const thr = BigInt(String(cs?.migrationQuoteThreshold ?? '0'));
        if (pct > 0 && thr > 0n) migRaw = thr * BigInt(Math.round(pct * 100)) / 10_000n;
      }
    }
    if (pending <= 0n && migRaw <= 0n) return 'empty';
    const totalUsd = pendUsd + Number(migRaw) / 10 ** dec * usd;
    if (totalUsd < minUsd) { if (!(usd > 0)) unpriced++; return 'small'; }
    rows.push({ pool, config, ticker: tick, feeQuote: Number(pending) / 10 ** dec, feeUsd: pendUsd, migQuote: Number(migRaw) / 10 ** dec, sig: '', migSig: '', error: '', mint });
    const row = rows[rows.length - 1];
    if (go) {
      try {
        if (pending > 0n) {
          /* quote-only claim: the base side never moves, so no hook accounts are needed; Token-2022 configs take the v2 instruction */
          const build = hook => D.claimPartnerFeeTx({ pool, ...(hook ? { guard: { maxBps: 0 } } : {}) }, { feeClaimer: owner.publicKey, maxBaseAmount: new BN(0), maxQuoteAmount: new BN(pending.toString()) });
          let tx; try { tx = await build(hookish); } catch (e) { if (hookish || !/transfer hook/i.test(String(e?.message || e))) throw e; tx = await build(true); } /* a hook pool nobody told us about: the SDK names it, and the v2 instruction is the answer */
          D.withPriorityFee(tx); tx.feePayer = owner.publicKey; const bh = await conn.getLatestBlockhash('confirmed'); tx.recentBlockhash = bh.blockhash; tx.sign(owner);
          row.sig = await D.sendRaw(tx.serialize(), { lastValidBlockHeight: bh.lastValidBlockHeight });
        }
        if (migRaw > 0n) {
          const tx = await D.dbcClient().partner.partnerWithdrawMigrationFee({ pool: new PublicKey(pool), sender: owner.publicKey });
          D.withPriorityFee(tx); tx.feePayer = owner.publicKey; const bh = await conn.getLatestBlockhash('confirmed'); tx.recentBlockhash = bh.blockhash; tx.sign(owner);
          row.migSig = await D.sendRaw(tx.serialize(), { lastValidBlockHeight: bh.lastValidBlockHeight }); migOk++;
        }
        claimedOk++; totals[tick] = (totals[tick] || 0) + row.feeQuote + row.migQuote;
        say(`    ✅ ${pool.slice(0, 6)}… ${amt(row.feeQuote)} ${tick}${row.migQuote ? ` + migration ${amt(row.migQuote)}` : ''}${usd > 0 ? ` (${fmt(totalUsd)})` : ''}${row.sig ? ` · ${coins.length ? row.sig : row.sig.slice(0, 10) + '…'}` : ''}${coins.length && row.migSig ? ` · migration ${row.migSig}` : ''}`);
        await sleep(350);
      } catch (e) { failed++; row.error = String(e?.message || e).slice(0, 140); say(`    ✗ ${pool.slice(0, 6)}… ${row.error.slice(0, 110)}`); await sleep(500); }
    } else { totals[tick] = (totals[tick] || 0) + row.feeQuote + row.migQuote; }
    return row;
  };

  if (!coins.length) {
    say(`${go ? '💰' : '🔎 (dry)'} sweeping ${configs.length} config(s) · partner fees to ${owner ? owner.publicKey.toBase58().slice(0, 6) + '…' : 'the platform wallet'} · floor ${fmt(minUsd)} per pool\n`);
    for (const cfg of configs) {
      const usd = await priceOf(cfg.quoteMint); const dec = decOf(cfg.quoteMint); const tick = cfg.quoteTicker || cfg.quoteMint.slice(0, 4);
      let pools = [];
      try { pools = await D.dbcClient().state.getPoolsByConfig(new PublicKey(cfg.config)); } catch (e) { scanFailed++; say(`  ${cfg.config.slice(0, 8)}… getPoolsByConfig FAILED: ${String(e?.message || e).slice(0, 120)}`); continue; }
      found += pools.length;
      let cfgState = null; const cfgStateOf = async () => { if (!cfgState) { try { cfgState = await D.dbcClient().state.getPoolConfig(new PublicKey(cfg.config)); } catch {} } return cfgState; }; // the migration-fee leg needs the config's threshold + pct, once
      const hookish = Boolean(cfg.transferHook || cfg.addons?.guard); /* v2 claim instruction for Token-2022 configs */
      say(`· config ${cfg.config.slice(0, 8)}… (${tick}, ${((cfg.feeBps || 200) / 100)}%): ${pools.length} pool(s)${usd > 0 || minUsd === 0 ? '' : ` · no price for ${tick}: its pools cannot be valued against the floor (--min 0 takes them)`}`);
      for (const p of pools) {
        const pool = p.publicKey.toBase58(); const a = poolStateOf(p.account);
        if (listed.has(pool)) { skippedListed++; continue; }
        await take({ pool, a, config: cfg.config, tick, dec, usd, hookish, cfgState: cfgStateOf, mint: a.baseMint?.toBase58?.() || '' });
      }
    }
  } else {
    say(`${go ? '💰' : '🔎 (dry)'} ${coins.length} named coin(s) · partner fees to ${platform ? platform.toBase58() : 'the platform wallet'}${minUsd > 0 ? ` · floor ${fmt(minUsd)} per pool` : ''}\n`);
    const client = D.dbcClient(); let known = []; try { known = D.knownConfigs() || []; } catch {}
    const { deriveDbcPoolAddress } = deps.sdk || await import('@meteora-ag/dynamic-bonding-curve-sdk');
    /** The pool of an address: the address itself when it is a pool; else the pool this mint has on one of the configs on file (derived, so no scan); else a scan of the program for the mint. */
    const poolOf = async id => {
      const direct = poolStateOf(await client.state.getPool(id)); if (direct) return { pool: id, a: direct };
      const mint = new PublicKey(id); const cand = []; for (const c of known) { try { cand.push(deriveDbcPoolAddress(new PublicKey(c.quoteMint), mint, new PublicKey(c.config))); } catch {} }
      for (let i = 0; i < cand.length; i += 100) { const part = cand.slice(i, i + 100); const infos = await conn.getMultipleAccountsInfo(part); const at = infos.findIndex(Boolean); if (at > -1) { const a = poolStateOf(await client.state.getPool(part[at].toBase58())); if (a) return { pool: part[at].toBase58(), a }; } }
      const hit = await client.state.getPoolByBaseMint(id); return hit ? { pool: hit.publicKey.toBase58(), a: poolStateOf(hit.account) } : null;
    };
    /** Decimals of a pair token that is not in the registry any more: byte 44 of its mint account. */
    const decimalsOnChain = async m => { try { const info = await conn.getAccountInfo(new PublicKey(m)); if (info && [TOKEN_PROGRAM_ID, TOKEN_2022_PROGRAM_ID].some(p => p.equals(info.owner)) && info.data.length >= 82) return info.data[44]; } catch {} return null; };
    for (const id of coins) {
      const tag = `${id.slice(0, 6)}…${id.slice(-4)}`;
      try {
        const hit = await poolOf(id);
        if (!hit) { failed++; say(`· ${tag}: no bonding-curve pool found for this address. Give the coin's mint or its pool`); continue; }
        found++; const { pool, a } = hit; const mint = a.baseMint.toBase58(); const config = a.config.toBase58();
        if (listed.has(pool)) { skippedListed++; say(`· ${tag}: on Ember's lists. Its fees are the keeper's to claim and to route: npm run solana:claim-dbc -- --pool ${mint}`); continue; }
        const cs = await client.state.getPoolConfig(a.config); if (!cs) { failed++; say(`· ${tag}: the config of its pool (${config}) could not be read`); continue; }
        const claimer = cs.feeClaimer.toBase58();
        if (platform && claimer !== platform.toBase58()) { notOurs++; say(`· ${tag}: the fee claimer of its pool is ${claimer}, not the platform wallet. Nothing there is ours to claim`); continue; }
        const quoteMint = cs.quoteMint.toBase58(); const q = reg.quotes.find(x => x.mint === quoteMint); const dec = q ? q.decimals : await decimalsOnChain(quoteMint);
        if (dec === null || dec === undefined) { failed++; say(`· ${tag}: its pair token ${quoteMint} is not in the registry and its decimals could not be read`); continue; }
        const tick = q?.ticker || `${quoteMint.slice(0, 4)}…`; const usd = await priceOf(quoteMint); const onFile = known.find(c => c.config === config);
        say(`· ${tag} · coin ${mint} · pool ${pool} · pair ${tick}${platform ? '' : ` · fee claimer ${claimer}`}`);
        const r = await take({ pool, a, config, tick, dec, usd, hookish: Boolean(onFile?.transferHook || onFile?.addons?.guard), cfgState: async () => cs, mint });
        if (r === 'empty') say('    nothing is waiting in it');
        else if (r === 'small') say(`    what waits in it is under the floor of ${fmt(minUsd)}${usd > 0 ? '' : ` (no price for ${tick}: --min 0 takes it)`}`);
        else if (!go) say(`    ${amt(r.feeQuote)} ${tick}${usd > 0 ? ` (${fmt(r.feeUsd)})` : ''} waiting${r.migQuote ? ` + the migration fee, ${amt(r.migQuote)} ${tick}` : ''}`);
        if (Number(a.isMigrated ?? 0) > 0) say('    this coin has graduated: what its DAMM v2 pool earns is not claimed here');
      } catch (e) { failed++; say(`· ${tag}: ${String(e?.message || e).slice(0, 160)}`); }
    }
  }

  const out = path.join(path.dirname(path.resolve(process.env.SOLANA_LAUNCHES_FILE || '.data/solana-launches.json')), `dbc-claim-report-${Date.now()}.csv`);
  let wrote = true; try { fs.mkdirSync(path.dirname(out), { recursive: true }); fs.writeFileSync(out, 'pool,config,ticker,fee_quote,fee_usd,migration_quote,claim_sig,migration_sig,error,mint\n' + rows.map(r => [r.pool, r.config, r.ticker, r.feeQuote, r.feeUsd.toFixed(2), r.migQuote, r.sig, r.migSig, JSON.stringify(r.error), r.mint].join(',')).join('\n')); } catch (e) { wrote = false; say(`\nthe report could not be written (${String(e?.message || e).slice(0, 100)}): the lines above are the record`); }
  if (coins.length) say(`\n${go ? 'CLAIMED' : 'DRY RUN'}: ${coins.length} coin(s) named · ${found} pool(s) found · ${rows.length} with fees waiting${skippedListed ? ` · ${skippedListed} on Ember's lists, left to the keeper` : ''}${notOurs ? ` · ${notOurs} not the platform wallet's to claim` : ''}`);
  else say(`\n${go ? 'SWEPT' : 'DRY RUN'}: ${found} pool(s) scanned · ${skippedListed} Ember-listed left to the keeper · ${rows.length} worth ≥ ${fmt(minUsd)}`);
  for (const [t, v] of Object.entries(totals)) say(`   ${go ? 'claimed' : 'claimable'} ${v.toFixed(4)} ${t}`);
  if (unpriced) say(`   ${unpriced} pool(s) with fees were left because their pair has no price to hold against the floor: --min 0 takes them`);
  if (scanFailed) say(`   ${scanFailed} config(s) could not be scanned: their pools were not looked at (name the coins instead: that needs no scan)`);
  if (go) say(`   ${claimedOk} pool(s) claimed · ${migOk} migration fee(s) withdrawn · ${failed} failed (rerun is safe: a claimed pool reads zero)`);
  else say(rows.length ? `   add --go to claim ${coins.length ? 'them' : 'it all'}` : '   nothing to claim');
  if (wrote) say(`   report: ${out}`);
  return failed || scanFailed ? 1 : 0;
}

const direct = (() => { try { return import.meta.url === pathToFileURL(fs.realpathSync(process.argv[1])).href; } catch { return false; } })();
if (direct) { const { loadProjectEnv } = await import('./load-env.mjs'); loadProjectEnv(['.env.deploy', '.env']); /* before solana/dbc.mjs is loaded: it reads its settings as it loads */ process.exit(await main()); }
