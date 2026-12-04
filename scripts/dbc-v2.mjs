// ui.257 · The DBC 0.2.2 cutover report: npm run dbc:v2
// Meteora's program 0.2.2 (create_config2, transfer fees on base and quote mints) went live 2026-10-16 11:00 UTC+8 with SDK 2.0.0 (ui.278 runs it). This prints
// where this server stands and what, if anything, to flip:
//   1. the installed SDK (1.5.x or 2.0) and whether it builds create_config2
//   2. whether the program answers create_config2 on this cluster (a simulated config, never sent; --probe, needs RPC + the platform key)
//   3. every registered pair token's transfer-fee state and the path a curve on it takes (permissionless · create_config2 + badge · refused)
//   4. the checklist for the day
//   npm run dbc:v2                 the report (reads the chain for the pair tokens)
//   npm run dbc:v2 -- --probe      also simulate a create_config2 against the program
//   npm run dbc:v2 -- --offline    no RPC: the SDK facts and the registry as written
import { loadProjectEnv } from './load-env.mjs';
loadProjectEnv(['.env.deploy', '.env']);
const args = process.argv.slice(2); const probe = args.includes('--probe'); const offline = args.includes('--offline');
const X = await import('../solana/dbc-sdk.mjs'); const D = await import('../solana/dbc.mjs'); const P = await import('../solana/prestocks.mjs');
const flavor = X.flavor(); const version = await X.installedVersion();
console.log(`Meteora DBC SDK: ${version || '?'} (${flavor === 'v2' ? '2.0 API: swapQuote, ./math, create_config2' : '1.5 API: swapQuoteExactIn, create_config'})`);
let client = null; try { client = D.dbcClient(); } catch {}
console.log(`create_config2 in the SDK: ${X.hasCreateConfig2() ? 'yes' : 'no (bump to @meteora-ag/dynamic-bonding-curve-sdk@2.0.0 on the 16th)'}${client ? '' : ' · no RPC configured here (SOLANA_RPC_URL): the chain reads are skipped'}`);
console.log(`DBC_CONFIG_V2: ${process.env.DBC_CONFIG_V2 || '(unset = auto)'} · policy ${X.configV2Policy()} · program answered create_config2: ${X.programKnowsConfig2() === null ? 'not asked yet' : X.programKnowsConfig2()}`);
if (probe && client && X.hasCreateConfig2() && !offline) {
  try {
    const { Keypair, PublicKey } = await import('@solana/web3.js'); const platform = D.platformKeypair(); const cfgKp = Keypair.generate();
    const quote = new PublicKey('So11111111111111111111111111111111111111112'); const curve = D.curveFor(9, 150, 200, 35000, D.normalizeAddons({}));
    const { tx } = await X.buildConfigTx(client, { payer: platform.publicKey, config: cfgKp.publicKey, feeClaimer: platform.publicKey, leftoverReceiver: platform.publicKey, quoteMint: quote, ...curve }, {});
    const conn = D.solanaConnection(); const bh = await conn.getLatestBlockhash('confirmed'); tx.recentBlockhash = bh.blockhash; tx.feePayer = platform.publicKey; tx.sign(platform, cfgKp);
    const sim = await conn.simulateTransaction(tx); const err = sim?.value?.err;
    if (!err) { X.rememberConfig2(true); console.log('probe: the program ACCEPTS create_config2 (simulated clean, nothing sent): 0.2.2 is live here'); }
    else if (X.looksLikeUnknownInstruction(err)) { X.rememberConfig2(false); console.log(`probe: the program does not know create_config2 yet (${JSON.stringify(err).slice(0, 80)}): still 0.2.1, launches use create_config until the 16th`); }
    else console.log(`probe: create_config2 answered ${await D.dbcErrorText(err)} (not an unknown-instruction answer: the program knows it)`);
  } catch (e) { console.log(`probe failed: ${String(e?.message || e).slice(0, 160)}`); }
}
const reg = D.loadQuoteRegistry(); const rows = reg.quotes.filter(q => q.group !== 'base');
console.log(`\n${rows.length} pair token(s) in the registry${offline ? ' (as written; --offline)' : ''}:`);
console.log(`${'ticker'.padEnd(12)} ${'provider'.padEnd(12)} ${'program'.padEnd(10)} ${'fee'.padStart(6)}  path`);
let v2 = 0, noBadge = 0;
for (const q of rows) {
  let st = { transferFeeBps: q.transferFeeBps || 0, transferFeeAuthority: q.transferFeeAuthority || 'none', needsConfig2: Boolean(q.needsConfig2), hasBadge: Boolean(q.hasBadge || q.tokenBadge), tokenProgram: q.tokenProgram || '?' };
  if (!offline) { try { const f = await X.quoteFeeState(D.solanaConnection(), q.mint); const badge = f.tokenProgram === 'token-2022' ? await D.hasTokenBadge(q.mint).catch(() => false) : false; st = { transferFeeBps: f.fee.bps, transferFeeAuthority: f.authority, needsConfig2: f.needsConfig2, hasBadge: badge, tokenProgram: f.tokenProgram }; } catch (e) { st.err = String(e?.message || e).slice(0, 60); } }
  const path = st.err ? `✗ ${st.err}` : st.needsConfig2 ? (st.hasBadge ? '✅ create_config2 + badge' : '✗ create_config2 + badge, and Meteora has not badged it (theirs to create)') : '✅ permissionless';
  if (st.needsConfig2) v2++; if (st.needsConfig2 && !st.hasBadge) noBadge++;
  console.log(`${String(q.ticker).padEnd(12)} ${String(q.provider || '').slice(0, 12).padEnd(12)} ${st.tokenProgram.padEnd(10)} ${(st.transferFeeBps ? st.transferFeeBps / 100 + '%' : '-').padStart(6)}  ${path}${st.transferFeeAuthority === 'live' ? ' · fee authority live' : ''}${P.isPreIpo(q) ? ' · pre-IPO' : ''}`);
}
console.log(`\n${v2} pair(s) need create_config2 (${noBadge} of them still without a Meteora badge)`);
console.log(`
Cutover checklist (the program is live since 2026-10-16, 11:00 UTC+8):
  1. ui.278 ships SDK 2.0.0 (package.json): deploy it, then npm run dbc:v2 -- --probe            (the program should accept create_config2)
  2. npm run solana:prestocks                                                                      (re-verify the pre-IPO pairs: fee state, badges; send Meteora the list it prints)
  3. the Toll modules (Tollgate, Reflection, Turnstile) are open the moment the SDK is 2.0 and the program has not refused create_config2; DBC_CONFIG_V2=1 pins create_config2 for every launch
  4. a fee-charging pair (PreStocks, Tessera) opens on its own the moment Meteora's badge exists (the badge watch reads the PDAs every ten minutes)
  On an older SDK nothing changes: launches use create_config, fee pairs and the Toll modules show "needs DBC 0.2.2".`);
