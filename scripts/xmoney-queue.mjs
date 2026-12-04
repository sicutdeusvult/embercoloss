// 💵 X Money payout queue (ui.119): what is due, and the bookkeeping around a send made by hand in X Money.
// Same ledger as /admin/xmoney; every write records who made it. Dry by default: nothing is written without --go.
//   npm run xmoney:queue                                   everything open (due, sending, returned), the float, the last sends
//   npm run xmoney:queue -- due                            only what is due, with the notice text to post
//   npm run xmoney:queue -- handle <h>                     one handle: totals, coins, payouts
//   npm run xmoney:queue -- enqueue --go                   queue every handle whose balance reached its next milestone (the keeper does this after each round too)
//   npm run xmoney:queue -- sending <id> --go              mark a payout as being sent (so two operators never send it twice)
//   npm run xmoney:queue -- sent <id> --receipt <url|id> [--usd 9.80] [--no-post] --go   book the send, post the notice from the site's X account
//   npm run xmoney:queue -- returned <id> [--reason …] --go   X Money gave it back: unpaid again, out at the next milestone
//   npm run xmoney:queue -- writeoff <id> --reason … --go  drop a payout for good (the handle asked, or cannot have X Money)
//   npm run xmoney:queue -- optout <h> [--reason …] --go   |  optin <h> --go
//   npm run xmoney:queue -- pay [--dry] --go               settle what is due ON-CHAIN through PayBox now (ui.205; the keeper does this every tick)
//   npm run xmoney:queue -- wallet <h>                     the wallet PayBox pinned for a handle (and the proposed change, if any)
//   npm run xmoney:queue -- confirm-wallet <h> --go        accept a changed PayBox wallet; the handle's held payouts become due again
import { loadProjectEnv } from './load-env.mjs';
loadProjectEnv(['.env.deploy', '.env']);
import { parseArgs } from './args.mjs';
const { args, flag, opt } = parseArgs(process.argv, ['receipt', 'usd', 'reason']);
const cmd = String(args.find(a => !a.startsWith('--')) || 'list'); const arg = String(args.filter(a => !a.startsWith('--'))[1] || '');
const go = flag('go'); const by = `shell:${process.env.USER || process.env.RENDER_SERVICE_NAME || 'operator'}`;
const XM = await import('../solana/xmoney.mjs');
const usd = n => `$${Number(n || 0).toFixed(2)}`; const when = s => (s ? new Date(Number(s) * 1000).toISOString().slice(0, 16).replace('T', ' ') : '-');
const showItem = q => `${q.id}  ${usd(q.usd).padStart(10)}  @${q.handle.padEnd(16)} ${q.status.padEnd(9)} milestone $${q.milestone}  ${when(q.createdAt)}${q.coins?.length ? `  ${q.coins.map(c => `$${c}`).join(',')}` : ''}${q.receipt ? `  ${q.receipt}` : ''}${q.returnReason ? `  (${q.returnReason})` : ''}`;
const needGo = () => { if (!go) { console.log('\n(dry: nothing written; add --go)'); process.exit(0); } };

if (cmd === 'list' || cmd === 'due') {
  const A = XM.adminView(); const T = A.totals;
  console.log(`X Money · sender @${A.sender} · cut ${T.cutBps / 100}% · milestones ${T.milestones.map(m => `$${m}`).join(', ')} then every $1,000 · ${XM.XMONEY.enabled ? 'open in the studio' : 'hidden in the studio (set PAYBOX_API_KEY, or XMONEY_ENABLED=1)'}`);
  console.log(`PayBox rail: ${XM.XMONEY.paybox ? 'configured; the keeper pays due milestones on-chain, to the wallet PayBox resolves per handle' : 'NOT configured; balances book and wait; set PAYBOX_API_KEY (app.paybox.sh → Clients) to pay on-chain'}`);
  console.log(`handles ${T.handles} · coins ${T.coins} · booked ${usd(T.netUsd)} (gross ${usd(T.grossUsd)}) · sent ${usd(T.paidUsd)} in ${T.sends} sends · waiting ${usd(T.unpaidUsd)}`);
  console.log(`float: due now ${usd(A.dueUsd)} in ${A.due.length} payout(s) · USDC reserved in the platform wallet ${usd(A.reservedUsd)} · moved to the exchange so far ${usd(A.movedUsd)}`);
  console.log(`\nDUE (${A.due.length})`); for (const q of A.due) { console.log(showItem(q)); if (q.lastError) console.log(`    last try ${when(q.lastTryAt)}: ${q.lastError}`); if (cmd === 'due') console.log(`    notice: ${q.notice}`); }
  if (!A.due.length) console.log('  nothing: balances grow with every round');
  if (A.held?.length) { console.log(`\nHELD for the operator (${A.held.length} · ${usd(A.heldUsd)})`); for (const q of A.held) console.log(`${showItem(q)}\n    ${q.holdReason || ''}${q.proposed ? `\n    pinned ${q.wallet || '-'} → proposed ${q.proposed} · accept: npm run xmoney:queue -- confirm-wallet ${q.handle} --go` : ''}`); }
  if (cmd === 'list') {
    if (A.returned.length) { console.log(`\nRETURNED (${A.returned.length}, back in the balance)`); for (const q of A.returned) console.log(showItem(q)); }
    console.log(`\nSENT (last ${A.sent.length})`); for (const q of A.sent) console.log(showItem(q)); if (!A.sent.length) console.log('  none yet');
    if (A.offramp.length) { console.log('\nOFF-RAMP (last moves)'); for (const o of A.offramp) console.log(`  ${when(o.at)}  ${usd(o.usd).padStart(10)}  ${o.by}  ${o.note || ''}${o.sig ? `  ${o.sig}` : ''}`); }
  }
  console.log('\nnext: send what is due in X Money, then  npm run xmoney:queue -- sent <id> --receipt <url> --go   (or do it on /admin/xmoney)');
  process.exit(0);
}
if (cmd === 'handle') { const h = XM.handleView(arg); if (!h) { console.log(`no coin names @${arg}`); process.exit(0); } console.log(`@${h.handle} · booked ${usd(h.netUsd)} (gross ${usd(h.grossUsd)}, cut ${usd(h.cutUsd)}) · sent ${usd(h.paidUsd)} · queued ${usd(h.queuedUsd)} · unpaid ${usd(h.unpaidUsd)} · returned ${usd(h.returnedUsd)} · next $${h.next} (${usd(h.toNext)} to go)${h.optOut ? ` · OPTED OUT ${when(h.optOut.at)} (${h.optOut.reason || ''})` : ''}`); for (const c of h.coins) console.log(`  $${c.symbol.padEnd(8)} ${usd(c.netUsd).padStart(10)} in ${c.rounds} rounds · last ${when(c.lastAt)} · ${c.mint}`); for (const q of h.payouts) console.log(`  ${showItem(q)}`); process.exit(0); }
if (cmd === 'enqueue') { const due = XM.queue({ status: 'due' }).length; console.log(`${due} already due`); needGo(); const items = XM.enqueueDue(); console.log(`${items.length} payout(s) queued`); for (const q of items) console.log(showItem(q)); process.exit(0); }
if (cmd === 'pay') {
  const XP = await import('../solana/xmoney-pay.mjs'); const dry = flag('dry') || !go;
  if (dry && !flag('dry')) console.log('(dry: nothing sent; add --go)');
  const r = await XP.settleDueOnchain({ log: m => console.log(m), dry });
  if (r?.skipped) console.log(`skipped: ${r.skipped === 'paybox-not-configured' ? 'PAYBOX_API_KEY is not set (app.paybox.sh → Clients)' : r.skipped}`);
  else console.log(`${dry ? 'would send' : 'sent'} ${r.paid} payout(s) · $${(r.paidUsd || 0).toFixed(2)} · ${r.waiting || 0} waiting for PayBox opt-in · ${r.held || 0} held · ${r.failed || 0} failed`);
  process.exit(0);
}
if (!arg) { console.error(`${cmd}: which one? give the payout id (npm run xmoney:queue) or the handle`); process.exit(1); }
if (cmd === 'wallet') { const h = XM.normHandle(arg); const w = XM.walletOf(h); if (!w) { console.log(`@${h}: no PayBox wallet pinned yet (pinned on the first resolved payout)`); process.exit(0); } console.log(`@${h}: ${w.address}${w.evm ? ` · evm ${w.evm}` : ''} · pinned ${when(w.firstResolvedAt)} · last checked ${when(w.lastCheckedAt)}${w.proposed ? `\n  PROPOSED CHANGE: ${w.proposed.address} (${when(w.proposed.at)}) · accept: npm run xmoney:queue -- confirm-wallet ${h} --go` : ''}`); process.exit(0); }
if (cmd === 'confirm-wallet') { const h = XM.normHandle(arg); const w = XM.walletOf(h); if (!w?.proposed) { console.error(`@${h}: no proposed wallet to confirm`); process.exit(1); } console.log(`@${h}: accept ${w.proposed.address} (was ${w.address})`); needGo(); const r = XM.confirmWallet(h, { by }); console.log(`@${r.handle} → ${r.address} · ${r.released} held payout(s) due again`); process.exit(0); }
if (cmd === 'sending') { needGo(); const r = XM.markSending(arg, { by }); console.log(`${r.id}: sending ${usd(r.usd)} to @${r.handle}`); process.exit(0); }
if (cmd === 'sent') {
  const receipt = opt('receipt'); if (!receipt) { console.error('sent: --receipt <X Money payment id or post URL> is required; it is what the coin page shows'); process.exit(1); }
  const q = XM.queue().find(x => x.id === arg); if (!q) { console.error(`no payout ${arg}`); process.exit(1); }
  console.log(`book ${usd(opt('usd') || q.usd)} to @${q.handle} (${q.status}) with receipt ${receipt}`); needGo();
  const r = XM.markSent(arg, { receipt, by, usd: opt('usd') ? Number(opt('usd')) : null }); const notice = XM.noticeText({ handle: r.handle, usd: Number(r.sentUsd ?? r.usd), coins: r.coins || [], receipt: r.receipt });
  console.log(`${r.id}: ${usd(r.sentUsd ?? r.usd)} to @${r.handle} on record · paid so far ${usd(r.paidUsd)}`);
  try { const E = await import('../solana/events.mjs'); const D = await import('../solana/dbc.mjs'); const coin = D.listLaunchesAll().find(x => x.mode === 'xmoney' && String(x.xHandle || '').toLowerCase() === r.handle); E.emit({ kind: 'xmoney', pool: coin?.pool || '', mint: coin?.mint || '', symbol: coin?.symbol || '', usd: Number(r.sentUsd ?? r.usd), extra: { action: 'sent', handle: r.handle, receipt: r.receipt } }); } catch {}
  if (flag('no-post')) console.log(`notice not posted (--no-post). Post it by hand:\n${notice}`);
  else { try { const P = await import('../solana/xpost.mjs'); if (P.xPostEnabled()) { const t = await P.postTweet(notice); console.log(`notice posted: ${t.id}`); } else console.log(`X posting is off (EMBER_X_NOTIFY / X_API_*). Post it by hand:\n${notice}`); } catch (e) { console.log(`X post failed: ${e?.message || e}. Post it by hand:\n${notice}`); } }
  process.exit(0);
}
if (cmd === 'returned') { needGo(); const r = XM.markReturned(arg, { by, reason: opt('reason') || 'returned by X Money' }); console.log(`${r.id}: ${usd(r.usd)} back to @${r.handle}'s balance (unpaid now ${usd(r.unpaidUsd)})`); process.exit(0); }
if (cmd === 'writeoff') { if (!opt('reason')) { console.error('writeoff: --reason is required'); process.exit(1); } needGo(); const r = XM.writeOff(arg, { by, reason: opt('reason') }); console.log(`${r.id}: ${usd(r.usd)} written off (${r.reason})`); process.exit(0); }
if (cmd === 'optout' || cmd === 'optin') { const h = XM.normHandle(arg); if (!XM.isHandle(h)) { console.error('bad handle'); process.exit(1); } needGo(); const r = cmd === 'optout' ? XM.optOut(h, { by, reason: opt('reason') || 'operator' }) : XM.optIn(h, { by }); console.log(`@${r.handle} ${cmd === 'optout' ? 'opted out: its coins pay the treasury from the next round' : 'opted back in'}`); process.exit(0); }
console.error(`unknown command ${cmd}; see the header of scripts/xmoney-queue.mjs`); process.exit(1);
