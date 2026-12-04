// "Why wasn't I paid?" - for one wallet on one coin. Read-only. Run on the server:
//   npm run holder:why -- <mint-or-symbol> <wallet>
// Prints: the coin's rules, the wallet's balance / rank / share vs the 0.005% floor, exclusions, whether it has a token account for the
// payout token (the usual reason a small share is skipped), what has accrued for it, the last 24 h of rounds, and every payout it got.
import { loadProjectEnv } from './load-env.mjs';
loadProjectEnv(['.env.deploy', '.env']);
import { PublicKey } from '@solana/web3.js';
import { getAssociatedTokenAddressSync, getAccount, TOKEN_PROGRAM_ID, TOKEN_2022_PROGRAM_ID } from '@solana/spl-token';
const [id, wallet] = process.argv.slice(2); if (!id || !wallet) { console.log('usage: npm run holder:why -- <mint-or-symbol> <wallet>'); process.exit(1); }
const D = await import('../solana/dbc.mjs'); const M = await import('../solana/modes.mjs'); const L = await import('../solana/ledger.mjs');
const { pickLaunch } = await import('./pick-launch.mjs'); const l = pickLaunch(id, D.listLaunchesAll());
const now = Math.floor(Date.now() / 1000); const ago = t => (t ? `${Math.round((now - t) / 60)} min ago` : 'never'); const p = M.modeParams(l, l.mode); const st = M.modeStats(l.pool, l.mode, l); const conn = D.solanaConnection();
const quoteUsd = await D.jupiterUsdPrice(l.quoteMint).catch(() => 0); const payMint = l.payInQuote === false ? 'SOL' : (l.payMint || l.quoteMint); const payTicker = l.payInQuote === false ? 'SOL' : (l.payMint ? (D.loadQuoteRegistry().quotes.find(q => q.mint === l.payMint)?.ticker || 'pay token') : l.quoteTicker);
console.log(`${l.name} (${l.symbol}) · pair ${l.quoteTicker} · module ${l.mode}${l.holdersBps ? ` ${l.holdersBps / 100}%` : ''} · pays holders in ${payTicker}`);
console.log(`rules: every ${p.intervalMin} min once the pot is worth $${p.minUsd} · top ${p.maxRecipients} wallets holding ≥ ${M.HOLDERS_ROUND.minSharePct}% of supply · creator, platform and split wallets excluded`);
console.log(`pot now: ${(Number(st.pendingRaw) / 10 ** (l.quoteDecimals || 9)).toFixed(4)} ${l.quoteTicker} ≈ $${((Number(st.pendingRaw) / 10 ** (l.quoteDecimals || 9)) * quoteUsd).toFixed(2)} · next round ${st.nextRunAt ? new Date(st.nextRunAt * 1000).toISOString().slice(11, 16) + ' UTC' : 'due'}${st.lastError ? ` · ⚠️ last round failed ${ago(st.lastErrorAt)}: ${st.lastError}` : ''}`);

// 1) eligibility right now
const excluded = M.excludedFor(l, D.platformKeypair()); const holders = await M.holdersOf(l.mint, excluded); const total = holders.reduce((a, h) => a + h.amount, 0n);
const minShareRaw = BigInt(Math.floor(Number(D.SOLANA_ECON.totalSupply || 1_000_000_000) * 1e6 * M.HOLDERS_ROUND.minSharePct / 100)); const eligible = holders.filter(h => h.amount >= minShareRaw).slice(0, p.maxRecipients); const eligibleTotal = eligible.reduce((a, h) => a + h.amount, 0n);
const rank = holders.findIndex(h => h.owner === wallet) + 1; const me = holders.find(h => h.owner === wallet); const bal = me ? Number(me.amount) / 1e6 : 0;
console.log(`\n── ${wallet.slice(0, 6)}…${wallet.slice(-4)} right now ──`);
if (excluded.has(wallet)) console.log('  ❌ EXCLUDED: this wallet is the creator, the platform, or a split recipient of this coin');
else if (!me) console.log('  ❌ holds no ' + l.symbol + ' (or the balance is in a token account the scan did not see)');
else { const share = Number(me.amount) / Number(total) * 100; const ok = me.amount >= minShareRaw && rank <= p.maxRecipients;
  console.log(`  balance ${bal.toLocaleString()} ${l.symbol} · ${share.toFixed(4)}% of held supply · rank #${rank} of ${holders.length}`);
  console.log(`  ${me.amount >= minShareRaw ? '✅' : '❌'} holds ≥ ${M.HOLDERS_ROUND.minSharePct}% of supply (${(Number(minShareRaw) / 1e6).toLocaleString()} ${l.symbol})`);
  console.log(`  ${rank <= p.maxRecipients ? '✅' : '❌'} within the top ${p.maxRecipients}`);
  if (ok) { const potUsd = (Number(st.pendingRaw) / 10 ** (l.quoteDecimals || 9)) * quoteUsd; const shareOfPot = Number(me.amount) / Number(eligibleTotal); console.log(`  expected share of the current pot: ${(shareOfPot * 100).toFixed(4)}% ≈ $${(potUsd * shareOfPot).toFixed(3)}`); }
}
// 2) token account for the payout token - the usual reason a small share is skipped
try { if (payMint !== 'SOL') { const mintPk = new PublicKey(payMint); const info = await conn.getAccountInfo(mintPk); const program = info?.owner?.equals(TOKEN_2022_PROGRAM_ID) ? TOKEN_2022_PROGRAM_ID : TOKEN_PROGRAM_ID; const ata = getAssociatedTokenAddressSync(mintPk, new PublicKey(wallet), true, program); const has = await getAccount(conn, ata, 'confirmed', program).then(() => true).catch(() => false);
  console.log(`  ${has ? '✅' : '⚠️'} ${has ? 'has' : 'has NO'} ${payTicker} token account${has ? '' : ` - shares under $${process.env.SOLANA_ATA_CREATE_MIN_USD || 0.75} accrue for this wallet until they are worth creating it (holding any ${payTicker} creates the account and gets it paid every round)`}`); } } catch {}
// 3) accrued but not yet paid
const owed = (st.mode === 'holders' ? (M.readModeState()[l.pool] || {}) : {}); const acc = owed.owedPay?.[wallet] || owed.owed?.[wallet]; const why = owed.owedWhy?.[wallet];
if (acc) console.log(`  💰 OWED to this wallet: ${(Number(acc) / 10 ** (owed.owedPay ? 6 : (l.quoteDecimals || 9))).toFixed(6)} ${payTicker}${why ? ` · reason: ${why.reason} · since ${ago(why.since)} · last try ${ago(why.at)}` : ' · reason not recorded (round before ui.122)'} · the keeper retries it every hour from ui.122 (npm run holders:owed -- ${l.mint} --wallet ${wallet} --pay --go pays it now)`);
else if (owed.owedWallets) { const who = Object.keys(owed.owedPay || owed.owed || {}); console.log(`  ℹ️ this wallet is NOT among the ${owed.owedWallets} owed wallet(s) of this coin (${who.map(w => w.slice(0, 6) + '…').join(', ')})`); }

// 4) the coin's last 24 h of rounds
const rows = L.listPayoutsAll().filter(r => r.pool === l.pool && r.at >= now - 86400 && r.kind !== 'claim');
console.log(`\n── ${l.symbol} rounds in the last 24 h: ${rows.length} ──`);
for (const r of rows.slice(0, 12)) console.log(`  ${ago(r.at).padEnd(12)} ${r.kind.padEnd(8)} ${r.recipients ? `${r.recipients} paid` : ''}${r.carriedRecipients ? ` · ${r.carriedRecipients} accrued (no token account / dust)` : ''} · ${Number(r.paidPay ?? r.paidQuote ?? r.amount ?? 0).toFixed(4)} ${r.payTicker || r.quoteTicker}${r.signature ? ` · https://solscan.io/tx/${r.signature}` : ''}`);
if (!rows.length) console.log(`  none - ${st.lastError ? 'the last round failed (see above)' : 'the pot has not reached the floor, or the keeper has not reached this coin'}`);

// 5) everything this wallet ever received from this coin
const mine = L.walletEntries(L.walletPayouts(wallet)).filter(x => x.pool === l.pool);
console.log(`\n── payouts to this wallet from ${l.symbol}: ${mine.length} ──`);
for (const x of mine.slice(0, 10)) console.log(`  ${ago(x.at).padEnd(12)} ${Number(x.amount).toFixed(6)} ${x.quoteTicker || payTicker} ≈ $${Number(x.usd || 0).toFixed(3)} · https://solscan.io/tx/${x.signature}`);
if (!mine.length) console.log('  none');
