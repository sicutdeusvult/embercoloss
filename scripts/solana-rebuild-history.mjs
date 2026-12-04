// Rebuild ledger history from CHAIN for a window the on-disk ledger doesn't cover (e.g. launch → the day the data disk moved).
// Walks the platform wallet's transactions through Helius' parsed-transaction API, classifies each one, and appends recovered
// rows (flagged `recovered: true`) to an archive; then rebuilds all-time totals and adds per-wallet entries + sums.
//   npm run history:rebuild -- --from 2026-09-01 [--to <iso|unix>]   (--to defaults to the oldest row already in the ledger)
//   --dry        classify and report only, write nothing
//   --resume     continue a previous run (cursor kept in solana-history-scan.json)
// Needs a Helius key: HELIUS_API_KEY, or the api-key in SOLANA_RPC_URL. Run on Render so the archive lands on the live disk.
import { loadProjectEnv } from './load-env.mjs';
loadProjectEnv(['.env.deploy', '.env']);
import fs from 'node:fs'; import path from 'node:path';
import { listLaunches, platformPubkey, jupiterUsdPrices, SOL_MINT_ADDRESS, loadQuoteRegistry, solanaConnection } from '../solana/dbc.mjs';
import { listPayoutsAll, backfillTotals, allTimeTotals, recordWalletPayouts, setTotalsSince } from '../solana/ledger.mjs';
import { readJsonSafe, atomicWrite } from '../solana/fsutil.mjs';

const args = process.argv.slice(2); const val = (k, d) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : d; }; const dry = args.includes('--dry'); const resume = args.includes('--resume');
const parseTs = v => { if (!v) return 0; const n = Number(v); if (n > 1e9) return Math.floor(n); const d = Date.parse(String(v)); return Number.isFinite(d) ? Math.floor(d / 1000) : 0; };
const key = process.env.HELIUS_API_KEY || process.env.LASERSTREAM_TOKEN || (String(process.env.SOLANA_RPC_URL || '').match(/api-key=([\w-]+)/) || [])[1]; if (!key) { console.error('no Helius key (HELIUS_API_KEY, LASERSTREAM_TOKEN, or api-key in SOLANA_RPC_URL)'); process.exit(1); }
const platform = platformPubkey().toBase58(); const existing = listPayoutsAll(); const oldest = existing.length ? Math.min(...existing.map(r => r.at || Infinity)) : Math.floor(Date.now() / 1000);
const FROM = parseTs(val('--from', '')) || oldest - 30 * 86400; const TO = parseTs(val('--to', '')) || oldest; const known = new Set(existing.map(r => r.signature).filter(Boolean));
const dir = path.dirname(path.resolve(process.env.SOLANA_LAUNCHES_FILE || '.data/solana-launches.json')); const cursorFile = path.join(dir, 'solana-history-scan.json'); const outFile = path.join(dir, `solana-payouts-archive-${FROM}-${TO}-recovered.json`);
const launches = listLaunches(); const byPool = new Map(launches.map(l => [l.pool, l])); const byDamm = new Map(launches.filter(l => l.dammPool).map(l => [l.dammPool, l])); const byMint = new Map(launches.map(l => [l.mint, l])); const creators = new Map(launches.map(l => [l.creatorWallet, l]));
const DBC = 'dbcij3LWUppWqq96dh6gJWwBifmcGfLSB5D4DuSMaqN', DAMM = 'cpamdpZCGKUy5JxQXB4dcpGPiikHawvSWAd6mEn1sGG', JUP = 'JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4';
const quotes = loadQuoteRegistry().quotes; const qOf = m => quotes.find(q => q.mint === m); const prices = await jupiterUsdPrices([...new Set(quotes.map(q => q.mint))]).catch(() => new Map()); const solUsd = prices.get(SOL_MINT_ADDRESS) || 0;
console.log(`Rebuilding ${new Date(FROM * 1000).toISOString().slice(0, 16)} → ${new Date(TO * 1000).toISOString().slice(0, 16)} from chain · wallet ${platform} · ${known.size} known signatures skipped${dry ? ' · DRY' : ''}\n`);

// 1) enumerate signatures inside the window with plain RPC (1,000 per call, newest → oldest), 2) parse them via Helius in
//    batches of 100. Deterministic and resumable: the cursor is the last signature enumerated.
const conn = solanaConnection(); const platformPk = platformPubkey();
async function parseBatch(sigs) { for (let i = 0; i < 5; i++) { const r = await fetch(`https://api.helius.xyz/v0/transactions?api-key=${key}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ transactions: sigs }) }); if (r.status === 429) { await new Promise(x => setTimeout(x, 1500 * (i + 1))); continue; } if (!r.ok) throw new Error(`helius ${r.status}`); return r.json(); } throw new Error('helius rate limited'); }
const rows = []; const walletRows = []; let cursor = resume ? readJsonSafe(cursorFile, {})?.before || '' : ''; let scanned = 0, pages = 0, inWindow = 0, newer = 0, older = 0, lastClaim = new Map(); // mint → { pool, at }
const usdOf = (mint, amt) => (mint === SOL_MINT_ADDRESS ? solUsd : prices.get(mint) || qOf(mint)?.usdPrice || 0) * amt;
const uiAmt = t => Number(t.tokenAmount || 0);
const classify = tx => {
    const at = Number(tx.timestamp || 0); if (tx.transactionError || known.has(tx.signature)) return;
    const progs = new Set((tx.instructions || []).flatMap(i => [i.programId, ...(i.innerInstructions || []).map(x => x.programId)])); const accts = new Set((tx.accountData || []).map(a => a.account)); const tt = tx.tokenTransfers || []; const nt = tx.nativeTransfers || [];
    const into = tt.filter(t => t.toUserAccount === platform && t.fromUserAccount !== platform); const out = tt.filter(t => t.fromUserAccount === platform && t.toUserAccount !== platform); const solOut = nt.filter(t => t.fromUserAccount === platform && t.toUserAccount !== platform && t.amount > 100000);
    if ((progs.has(DBC) || progs.has(DAMM)) && into.length && !out.length) { const l = [...accts].map(a => byPool.get(a) || byDamm.get(a)).find(Boolean); for (const t of into) { if (!l || t.mint !== l.quoteMint) continue; const amt = uiAmt(t); const usd = prices.get(l.quoteMint) || qOf(l.quoteMint)?.usdPrice || 0; rows.push({ kind: 'claim', mode: l.mode, pool: l.pool, symbol: l.symbol, quoteMint: l.quoteMint, quoteTicker: l.quoteTicker, quoteUsd: usd, claimed: amt, amount: 0, signature: tx.signature, at, source: progs.has(DAMM) ? 'damm-v2' : 'dbc', recovered: true }); lastClaim.set(l.quoteMint, { l, at }); } return; }
    const burn = tt.find(t => t.fromUserAccount === platform && !t.toUserAccount && byMint.get(t.mint)) || (tx.type === 'BURN' ? tt.find(t => byMint.get(t.mint)) : null);
    if (burn) { const l = byMint.get(burn.mint); const spent = tt.find(t => t.fromUserAccount === platform && t.mint === l.quoteMint); const q = spent ? uiAmt(spent) : 0; rows.push({ kind: 'burn', mode: l.mode, pool: l.pool, symbol: l.symbol, quoteMint: l.quoteMint, quoteTicker: l.quoteTicker, quoteUsd: prices.get(l.quoteMint) || 0, amount: q, paidQuote: q, burned: uiAmt(burn), signature: tx.signature, at, recovered: true }); return; }
    if (progs.has(JUP) || progs.has(DBC) || progs.has(DAMM)) return;
    const groups = new Map(); for (const t of out) { const g = groups.get(t.mint) || []; g.push({ wallet: t.toUserAccount, amount: uiAmt(t) }); groups.set(t.mint, g); }
    if (solOut.length >= 2) groups.set(SOL_MINT_ADDRESS, solOut.map(t => ({ wallet: t.toUserAccount, amount: t.amount / 1e9 })));
    for (const [mint, recips] of groups) {
      if (!recips.length) continue; const q = qOf(mint); const ticker = mint === SOL_MINT_ADDRESS ? 'SOL' : q?.ticker || mint.slice(0, 4);
      const single = recips.length === 1; const creatorL = single ? creators.get(recips[0].wallet) : null; let l = creatorL || null; if (!l) { const lc = lastClaim.get(mint); if (lc && Math.abs(at - lc.at) < 900) l = lc.l; }
      const equal = recips.length >= 5 && Math.max(...recips.map(r => r.amount)) / Math.min(...recips.map(r => r.amount)) < 1.02; const kind = single && creatorL ? 'payout' : equal ? 'lotto' : 'holders';
      const base = { mode: l?.mode || 'holders', pool: l?.pool || '', symbol: l?.symbol || '', quoteMint: mint, quoteTicker: ticker, quoteDecimals: q?.decimals ?? 9, quoteUsd: mint === SOL_MINT_ADDRESS ? solUsd : prices.get(mint) || q?.usdPrice || 0, signature: tx.signature, at, recovered: true, claimed: 0 }; const total = recips.reduce((a, r) => a + r.amount, 0);
      if (kind === 'holders') rows.push({ ...base, kind, amount: total, paidQuote: total, recipients: recips.length, payInQuote: mint !== SOL_MINT_ADDRESS, ...(mint === SOL_MINT_ADDRESS ? { sol: total, solUsd } : {}) });
      else if (kind === 'lotto') rows.push({ ...base, kind, amount: total, paidQuote: total, winners: recips.map(r => ({ wallet: r.wallet, amount: r.amount })) });
      else rows.push({ ...base, kind: 'payout', amount: total, paidQuote: total, creator: recips[0].wallet });
      for (const r of recips) walletRows.push({ wallet: r.wallet, amount: r.amount, usd: usdOf(mint, r.amount), unit: mint === SOL_MINT_ADDRESS ? 'sol' : 'quote', kind, pool: base.pool, symbol: base.symbol, quoteTicker: ticker, signature: tx.signature, at });
    }
};
let batch = []; const flushBatch = async () => { if (!batch.length) return; const txs = await parseBatch(batch); batch = []; txs.sort((a, b) => (a.timestamp || 0) - (b.timestamp || 0)); for (const tx of txs) classify(tx); };
for (;;) {
  const sigs = await conn.getSignaturesForAddress(platformPk, { before: cursor || undefined, limit: 1000 }, 'confirmed'); if (!sigs.length) break; pages++;
  let stop = false;
  for (const s of sigs) { scanned++; cursor = s.signature; const at = Number(s.blockTime || 0); if (!at) continue; if (at > TO) { newer++; continue; } if (at < FROM) { older++; stop = true; break; } if (s.err || known.has(s.signature)) continue; inWindow++; batch.push(s.signature); if (batch.length >= 100) await flushBatch(); }
  if (!dry) atomicWrite(cursorFile, JSON.stringify({ before: cursor, at: Date.now() })); process.stdout.write(`\r  ${pages} pages · ${scanned.toLocaleString()} sigs · ${newer.toLocaleString()} newer than window · ${inWindow.toLocaleString()} in window · ${rows.length.toLocaleString()} rows`);
  if (stop) break;
}
await flushBatch(); console.log(`\n  reached ${older ? 'the start of the window' : 'the end of the history'} after ${scanned.toLocaleString()} signatures`);
const byKind = {}; for (const r of rows) byKind[r.kind] = (byKind[r.kind] || 0) + 1; const claimedUsd = rows.filter(r => r.kind === 'claim').reduce((a, r) => a + r.claimed * r.quoteUsd, 0); const paidUsd = rows.filter(r => r.kind !== 'claim').reduce((a, r) => a + Number(r.paidQuote || 0) * r.quoteUsd, 0);
console.log(`\n\nscanned ${scanned.toLocaleString()} txs over ${pages} pages · recovered ${rows.length.toLocaleString()} rows ${JSON.stringify(byKind)}\n  claims ≈ $${claimedUsd.toFixed(0)} · payouts ≈ $${paidUsd.toFixed(0)} · ${walletRows.length.toLocaleString()} per-wallet entries · ${rows.filter(r => r.kind !== 'claim' && !r.pool).length} payouts could not be attributed to a coin (kept, unattributed)\n  prices: today's rates (the ledger for this window did not survive), rows flagged recovered:true`);
if (dry) { console.log('\nDRY - nothing written. Re-run without --dry to write the archive, rebuild totals and add wallet entries.'); process.exit(0); }
rows.sort((a, b) => b.at - a.at); atomicWrite(outFile, JSON.stringify(rows)); console.log(`\nwrote ${path.basename(outFile)}`);
const before = allTimeTotals(); const T = backfillTotals(m => prices.get(m) || 0, { force: true }); if (rows.length) setTotalsSince(Math.min(...rows.map(r => r.at)));
console.log(`totals: collected $${before.all.claimedUsd.toFixed(0)} → $${T.all.claimedUsd.toFixed(0)} · paid $${before.all.paidUsd.toFixed(0)} → $${T.all.paidUsd.toFixed(0)} · since ${new Date(T.since * 1000).toISOString().slice(0, 10)}`);
for (let i = 0; i < walletRows.length; i += 2000) recordWalletPayouts(walletRows.slice(i, i + 2000)); console.log(`wallet index: +${walletRows.length.toLocaleString()} entries (sums updated)`);
try { fs.unlinkSync(cursorFile); } catch {} console.log('done - the header, Meteora page and "Did I get paid?" pick it up within a minute.'); process.exit(0);
