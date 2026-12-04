// Probe a DBC config against the chain WITHOUT creating it: builds the create_config transaction for the given parameters and
// simulates it, printing the program's verdict. Use it to find the migration fee the program accepts before turning it on.
//   npm run config:probe -- --fee 15                      # 15% migration fee, MET pair, 2% tax, $40K cap (defaults)
//   npm run config:probe -- --fee 10 --tax 300 --cap 40000 --quote <mint>
//   npm run config:probe -- --quote <Token-2022 mint>      # pair smoke test: prints the mint's Token-2022 extensions, whether Meteora's token
//                                                          # badge exists for it, and simulates create_config with and without the badge
//   npm run config:probe -- --quote <mint> --shape all --airdrop 10   # curve shapes (ui.65): simulates the 16-segment Steady / Rocket / Whale wall
//                                                          # configs (and classic) with the given airdrop leftover, prints the program's verdict per shape.
//                                                          # --shape rocket probes one; --airdrop 60 is Flame. Nothing is sent: simulation only, no rent.
//   npm run config:probe -- --quote <mint> --gift 75          # ui.184 Gift: the config with 75% of the supply as leftover (50 / 75 / 90), the program's verdict; --gift all probes the three
import { loadProjectEnv } from './load-env.mjs';
loadProjectEnv(['.env.deploy', '.env']);
import { Keypair, PublicKey } from '@solana/web3.js';
const args = process.argv.slice(2); const arg = (k, d) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : d; };
const fee = Number(arg('--fee', 15)), tax = Number(arg('--tax', 200)), cap = Number(arg('--cap', 40000)); const quoteMint = String(arg('--quote', 'METvsvVRapdj9cFLzq4Tr43xK4tAjQfwX76z3n6mWQL'));
const D = await import('../solana/dbc.mjs'); const { MigrationFeeOption } = await import('@meteora-ag/dynamic-bonding-curve-sdk');
const shapeArg = String(arg('--shape', 'classic')); const shapes = shapeArg === 'all' ? D.CURVE_SHAPES : [D.normalizeShape(shapeArg)]; const airdropPct = Number(arg('--airdrop', 0)); const giftArg = String(arg('--gift', '0')); const gifts = giftArg === 'all' ? D.GIFT_PCTS : [Number(giftArg) || 0];
if (shapeArg !== 'all' && D.normalizeShape(shapeArg) !== shapeArg) console.log(`(unknown shape "${shapeArg}": probing classic; shapes are ${D.CURVE_SHAPES.join(', ')} or all)`);
const q = D.loadQuoteRegistry().quotes.find(x => x.mint === quoteMint); if (!q) { console.log('quote not in registry'); process.exit(1); }
const usd = await D.jupiterUsdPrice(quoteMint).catch(() => 0); const platform = D.platformKeypair(); const configKp = Keypair.generate();
// PAIR SMOKE TEST: what the program will see for this quote mint. A Token-2022 mint whose extensions Meteora only allows behind a token
// badge (a whitelist account Meteora creates per mint) is refused with 6080 InvalidTokenBadge unless the badge exists and is passed.
let badge = null; { const conn = D.solanaConnection(); const { TOKEN_2022_PROGRAM_ID, getMint, getExtensionTypes, ExtensionType } = await import('@solana/spl-token'); const info = await conn.getAccountInfo(new PublicKey(quoteMint)); const is2022 = info?.owner?.equals(TOKEN_2022_PROGRAM_ID);
  console.log(`${q.ticker} · ${quoteMint} · ${is2022 ? 'Token-2022' : 'SPL Token'} · ${q.decimals} decimals · $${usd}`);
  if (is2022) { try { const m = await getMint(conn, new PublicKey(quoteMint), 'confirmed', TOKEN_2022_PROGRAM_ID); const ext = getExtensionTypes(m.tlvData).map(t => ExtensionType[t] || String(t)); console.log(`   extensions: ${ext.join(', ') || 'none'}`); } catch (e) { console.log(`   extensions: unreadable (${String(e?.message || e).slice(0, 60)})`); }
    const badgePk = await D.tokenBadgeAddress(quoteMint); const has = await D.hasTokenBadge(quoteMint); console.log(`   Meteora token badge ${badgePk.toBase58()}: ${has ? 'EXISTS (passed to create_config)' : 'none (only Meteora can create one)'}`); if (has) badge = badgePk; } }
let failed = 0;
for (const shape of shapes) for (const giftPct of gifts) for (const pct of [fee, ...(args.includes('--scan') ? [0, 5, 10, 20, 25] : [])]) {
  const addons = D.normalizeAddons({ curveShape: shape, airdropPct, gift: giftPct > 0 ? { pct: giftPct } : null });
  const curve = D.curveFor(q.decimals || 9, usd, tax, cap, addons, pct);
  const tx = await D.dbcClient().partner.createConfig({ payer: platform.publicKey, config: configKp.publicKey, feeClaimer: platform.publicKey, leftoverReceiver: platform.publicKey, quoteMint: new PublicKey(quoteMint), ...(badge ? { tokenBadge: badge } : {}), ...curve });
  const conn = D.solanaConnection(); const bh = await conn.getLatestBlockhash('confirmed'); tx.recentBlockhash = bh.blockhash; tx.feePayer = platform.publicKey; tx.sign(platform, configKp);
  let sim = await conn.simulateTransaction(tx); let err = sim.value.err; let nudges = 0;
  while (err && JSON.stringify(err).includes('6020') && nudges < 8) { nudges++; const c2 = D.curveFor(q.decimals || 9, usd, tax, cap + nudges, addons, pct); const t2 = await D.dbcClient().partner.createConfig({ payer: platform.publicKey, config: configKp.publicKey, feeClaimer: platform.publicKey, leftoverReceiver: platform.publicKey, quoteMint: new PublicKey(quoteMint), ...(badge ? { tokenBadge: badge } : {}), ...c2 }); t2.recentBlockhash = bh.blockhash; t2.feePayer = platform.publicKey; t2.sign(platform, configKp); sim = await conn.simulateTransaction(t2); err = sim.value.err; }
  if (nudges) console.log(`   (needed ${nudges} cap nudge(s) of $1 to clear the supply-rounding check - launches do this automatically)`); const logs = (sim.value.logs || []).filter(l => /Program log|failed|Error/i.test(l)).slice(-6);
  if (err) failed++;
  console.log(`shape ${shape} (${curve.curve?.length || 0} segment${(curve.curve?.length || 0) === 1 ? '' : 's'}) · airdrop ${addons.airdropPct}%${addons.gift ? ` · gift ${addons.gift.pct}%` : ''} · migration fee ${pct}% · tax ${tax / 100}% · cap $${cap} · ${q.ticker}: ${err ? '❌ ' + await D.dbcErrorText(err) : '✅ program accepts it'}`); for (const l of logs) console.log('   ' + l.slice(0, 140));
  if (err && D.programErrorCode(err) === 6080) console.log(`   → ${q.ticker} needs a Meteora token badge${badge ? ' and the one on chain was refused' : ' and none exists'}. Only Meteora (an operator they whitelisted) can create it: ask them to badge ${quoteMint}. Until then the pair is refused at launch and hidden from the picker.`);
  console.log(`   curve: threshold ${curve.migrationQuoteThreshold?.toString?.()} · supply ${JSON.stringify(curve.tokenSupply)} · leftover ${curve.leftover ?? '-'} · migrationFee ${JSON.stringify(curve.migration?.migrationFee)}`);
  if (curve.curveFit) console.log(`   program supply check (dbc-supply.mjs): fitted before sending · cap $${Number(curve.curveFit.capUsd).toFixed(4)}${Math.abs(Number(curve.curveFit.capUsd) - cap) > 0.00005 ? ` (asked $${cap}: rebuilt for a cap ${(Number(curve.curveFit.capUsd) - cap).toFixed(4)} higher so the program's ceil of the migration quote amount fits the supply)` : ''}${curve.curveFit.moved ? ` · threshold raised ${curve.curveFit.moved} unit(s) (fallback)` : ''} · migration base ${curve.curveFit.migrationBase} · base sold ${curve.curveFit.swapBase}`);
}
if (shapes.length > 1) console.log(failed ? `\n${failed} of ${shapes.length} shapes refused by the program: do not turn that shape on for ${q.ticker} until it passes.` : `\nall ${shapes.length} shapes accepted by the program on ${q.ticker} (airdrop ${airdropPct}%) · nothing was sent`);
process.exit(failed ? 1 : 0);
