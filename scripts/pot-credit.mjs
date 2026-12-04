// Credit a coin's pot with money that reached the platform wallet but was never booked to the coin. It only LOOKS unless you add --go.
//   npm run pot:credit -- <mint|symbol|pool> --sig <transaction signature>        read the transaction: what the platform wallet spent and received
//   npm run pot:credit -- <coin> --sig <signature> --go                           credit what it received in the coin's pair token (once per signature)
//   npm run pot:credit -- <coin> --find [--go]                                   find the swap by itself: the platform wallet's USDC transaction that spent exactly what this
//                                                                                  coin took out of its position, in the minutes after that withdrawal
//   npm run pot:credit -- <coin> --sig <signature> --received 0.1014 [--go]      when no RPC node can show the transaction: type the amount Solscan shows the
//                                                                                  platform wallet RECEIVED. It is capped by what this coin took out of its position.
// Written for 1.34.3's wind-down of a SOL-paired coin: the USDC came back from Phoenix and was swapped into SOL, but a swap INTO SOL pays out native SOL and the
// code measured the wrapped-SOL token account, so it counted 0 and the coin's pot was never credited. The SOL is in the platform wallet.
import { loadProjectEnv } from './load-env.mjs';
loadProjectEnv(['.env.deploy', '.env']);
import { parseArgs } from './args.mjs';
const { id, flag, opt } = parseArgs(process.argv, ['sig', 'received']); let sig = opt('sig'); const go = flag('go'); const typed = Number(opt('received') || 0); const find = flag('find');
if (!id || (!sig && !find)) { console.log('usage: npm run pot:credit -- <mint|symbol|pool> (--find | --sig <transaction signature>) [--received <amount>] [--go]'); process.exit(1); }
const D = await import('../solana/dbc.mjs'); const M = await import('../solana/modes.mjs'); const { recordPayout } = await import('../solana/ledger.mjs');
const { pickLaunch } = await import('./pick-launch.mjs'); const l = pickLaunch(id, D.listLaunchesAll());
const USDC = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v'; const dec = l.quoteDecimals || 9; let wallet; try { wallet = D.platformPubkey().toBase58(); } catch (e) { console.log(`This tool needs to know the platform wallet (${String(e?.message || e).slice(0, 90)}).\nRun it in the Render shell, where the keys are. Nothing was changed.`); process.exit(3); }
/* Many RPC plans keep no transaction history, so getTransaction answers null for a transaction that plainly exists. Ask every endpoint in the pool, then Solana's public one. */
const { Connection } = await import('@solana/web3.js'); const R = await import('../solana/rpc.mjs'); const urls = [...new Set([...(R.rpcEndpoints?.() || []).map(e => (typeof e === 'string' ? e : e?.url)).filter(Boolean), 'https://api.mainnet-beta.solana.com'])];
if (find && !sig) { /* the swap follows the withdrawal by seconds, and it spends exactly the USDC that was withdrawn */
  const P0 = await import('../solana/perp.mjs'); const closes = (P0.coinState(l.pool)?.history || []).filter(h => (h.type === 'close' || h.type === 'withdraw') && Number(h.withdrawn ?? h.usd ?? 0) > 0); const h = closes[closes.length - 1];
  if (!h) { console.log(`${l.symbol} has no recorded withdrawal from a Conviction position, so there is no swap to look for. Nothing was changed.`); process.exit(2); }
  const amount = Number(h.withdrawn ?? h.usd); const wantRaw = BigInt(Math.round(amount * 1e6)); const { PublicKey } = await import('@solana/web3.js'); const { getAssociatedTokenAddressSync } = await import('@solana/spl-token'); const ata = getAssociatedTokenAddressSync(new PublicKey(USDC), new PublicKey(wallet));
  console.log(`${l.symbol}: looking for the platform wallet spending ${amount.toFixed(6)} USDC just after ${new Date(h.at * 1000).toISOString()} (its USDC account ${ata.toBase58()})`);
  let found = '', covered = false, listed = false; for (const url of urls) { const c = new Connection(url, 'confirmed'); let infos = [], before, pages = 0; try { while (pages++ < 12) { const page = await c.getSignaturesForAddress(ata, { limit: 1000, before }); if (!page.length) break; infos.push(...page); before = page[page.length - 1].signature; if (Number(page[page.length - 1].blockTime || 0) < h.at - 120) break; } } catch { continue; }
    if (!infos.length) continue; listed = true; const reached = Number(infos[infos.length - 1].blockTime || 0) <= h.at; if (reached) covered = true; /* only a list that reaches back past the withdrawal can prove there was NO swap */
    const cands = M.signaturesInWindow(infos, h.at); if (!cands.length) continue; console.log(`  ${cands.length} USDC transaction(s) in that window on ${new URL(url).host}`);
    for (const s2 of cands) { let t2 = null; try { t2 = await c.getTransaction(s2, { maxSupportedTransactionVersion: 255, commitment: 'confirmed' }); } catch {} if (!t2 || t2.meta?.err) continue; if (M.walletDelta(t2, wallet, USDC) === -wantRaw) { found = s2; break; } } if (found) break; }
  if (!found && !listed) { console.log(`\nCould not search: none of ${urls.length} RPC endpoint(s) would list that account's history. This says NOTHING about whether the swap happened.\nFind it on Solscan instead (platform wallet, the USDC going out just after the time above) and pass it with --sig. Nothing was changed.`); process.exit(3); }
  if (!found && !covered) { console.log(`\nCould not search far enough back: the history that came back stops after the withdrawal. This says NOTHING about whether the swap happened.\nFind it on Solscan instead and pass it with --sig. Nothing was changed.`); process.exit(3); }
  if (!found) { console.log(`\nSearched the 20 minutes after the withdrawal: no transaction spent exactly ${amount.toFixed(6)} USDC from the platform wallet.\nSo the swap did NOT happen, and the USDC is most likely still in the platform wallet as USDC. Nothing was changed. Tell Claude: this needs a different fix.`); process.exit(2); }
  console.log(`  found it: ${found}\n`); sig = found; }
let tx = null, asked = 0; for (const url of urls) { asked++; try { tx = await new Connection(url, 'confirmed').getTransaction(sig, { maxSupportedTransactionVersion: 255, commitment: 'confirmed' }); } catch {} if (tx) break; }
console.log(`${l.symbol} · pair token ${l.quoteTicker || l.quoteMint} · platform wallet ${wallet}`); console.log(`transaction ${sig}`);
let got;
if (tx) { if (tx.meta?.err) { console.log('that transaction FAILED on-chain, so it paid nothing. Nothing to credit.'); process.exit(2); }
  got = M.walletDelta(tx, wallet, l.quoteMint); const spent = M.walletDelta(tx, wallet, USDC);
  console.log(`  ${new Date((tx.blockTime || 0) * 1000).toISOString()} · the platform wallet ${spent === null ? 'did not touch USDC' : `${spent < 0n ? 'spent' : 'RECEIVED'} ${(Number(spent < 0n ? -spent : spent) / 1e6).toFixed(6)} USDC`} · ${got === null ? `did not touch ${l.quoteTicker}` : `${got >= 0n ? 'received' : 'SPENT'} ${Number(got >= 0n ? got : -got) / 10 ** dec} ${l.quoteTicker || ''}`}`);
  if (spent === null || spent >= 0n || got === null || got <= 0n) { console.log(`\nThis is not a swap of USDC into ${l.quoteTicker || 'the pair token'} by the platform wallet, so there is nothing to credit from it.\nA Phoenix withdrawal is step 1 of 3 (Phoenix -> perp wallet -> platform wallet -> swap). Look on the PLATFORM wallet's page for the swap just after it.`); process.exit(2); }
  if (typed > 0) console.log(`  (--received ${typed} ignored: the transaction itself was read)`);
} else {
  console.log(`  none of ${asked} RPC endpoint(s) could show this transaction (they keep no history).`);
  if (!(typed > 0)) { console.log(`\nOpen the transaction on Solscan, check it is the PLATFORM wallet swapping USDC into ${l.quoteTicker || 'the pair token'}, and add the amount it received:\n  npm run pot:credit -- ${l.symbol} --sig ${sig.slice(0, 8)}... --received <amount of ${l.quoteTicker || 'pair token'}>\nNothing was changed.`); process.exit(3); }
  const P = await import('../solana/perp.mjs'); const took = Number(P.coinState(l.pool)?.unwoundUsd || 0); const price = await D.jupiterUsdPrice(l.quoteMint).catch(() => 0); const already = Object.values(M.readModeState()[l.pool]?.credits || {}).reduce((n, r) => n + Number(BigInt(r)) / 10 ** dec, 0);
  if (!(took > 0)) { console.log(`\n${l.symbol} has never taken money out of a Conviction position, so there is nothing a hand-typed amount could be for. Nothing was changed.`); process.exit(2); }
  if (!(price > 0)) { console.log(`\nNo price for ${l.quoteTicker || 'the pair token'} right now, so the amount cannot be sanity-checked. Try again in a minute. Nothing was changed.`); process.exit(3); }
  const worth = (typed + already) * price; const cap = took * 1.15; console.log(`  typed: ${typed} ${l.quoteTicker || ''} (about $${(typed * price).toFixed(2)} now) · this coin took $${took.toFixed(2)} out of its position · credited by hand so far: ${already} ${l.quoteTicker || ''}`);
  if (worth > cap) { console.log(`\nThat is more than this coin ever took out of its position ($${worth.toFixed(2)} against a cap of $${cap.toFixed(2)}). Check the amount (SOL, not USDC?). Nothing was changed.`); process.exit(2); }
  got = BigInt(Math.floor(typed * 10 ** dec));
}
const st = M.readModeState(); const trial = M.creditPot(JSON.parse(JSON.stringify(st)), l, got, sig); if (!trial.ok) { console.log(`\nNOT credited: ${trial.why}`); process.exit(2); }
console.log(`\npot now: ${Number(BigInt(st[l.pool]?.pendingRaw || '0')) / 10 ** dec} ${l.quoteTicker || ''} -> after the credit: ${Number(BigInt(trial.pendingRaw)) / 10 ** dec}`);
if (!go) { console.log('DRY RUN. Nothing was written. Check the two amounts above against the transaction on Solscan, then add --go.'); process.exit(0); }
const r = M.creditPot(st, l, got, sig); if (!r.ok) { console.log(`NOT credited: ${r.why}`); process.exit(2); } M.writeModeState(st);
recordPayout({ kind: 'note', pool: l.pool, symbol: l.symbol, quoteMint: l.quoteMint, quoteTicker: l.quoteTicker, amount: 0, claimed: 0, note: `Pot credited by hand: ${Number(got) / 10 ** dec} ${l.quoteTicker || ''} from swap ${sig.slice(0, 16)}... (Conviction wind-down proceeds that were never booked)`, at: Math.floor(Date.now() / 1000) });
console.log('written. Checking that it is still there in a few seconds...'); await new Promise(res => setTimeout(res, 9000));
const fs = await import('node:fs'); const path = await import('node:path'); const file = path.resolve(process.env.SOLANA_MODES_FILE || path.join(path.dirname(path.resolve(process.env.SOLANA_LAUNCHES_FILE || '.data/solana-launches.json')), 'solana-modes.json'));
const disk = JSON.parse(fs.readFileSync(file, 'utf8'))[l.pool]; console.log(disk?.credits?.[sig] ? `confirmed on disk: ${l.symbol}'s pot holds the credit.` : 'The credit is missing again: the server is still on a version before 1.34.4 and overwrote it. Deploy 1.34.4, then run this once more (it is safe to repeat: a signature is only ever credited once).');
