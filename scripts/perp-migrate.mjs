// 🎯 Conviction: move ONE coin's position from Phoenix to Jupiter Perps (ui.78). It only LOOKS unless you add --go.
//   npm run perp:migrate -- <mint|symbol|pool>                what is at stake and what one run would do (or the stage a stopped run is at)
//   npm run perp:migrate -- <coin> --go                       pause the coin, close on Phoenix, wait for the USDC, open on Jupiter, unpause
//   npm run perp:migrate -- <coin> --go --keep-paused         the same, but leave the coin paused at the end
//   npm run perp:migrate -- <coin> --status                   the live log of a run in flight
//   npm run perp:migrate -- <coin> --book-short               book a finished migration's shortfall (USDC the old venue paid out that the before/after balance check
//                                                            did not see, because another coin's deposit or a USDC round left the platform wallet meanwhile) as the coin's reserve. Check the wallet first.
// A position cannot be transferred: it is closed where it is (its PnL is realized at that moment) and reopened on Jupiter at the price of that
// moment, same side and leverage, with exactly the USDC that came back. Nothing goes through the coin's pot and nothing is paid to holders.
// The work runs INSIDE the server (the same process as the keeper, so the two can never overwrite each other's books); this script asks the
// server to start it and then follows the log. A run that stops halfway is safe to start again: it resumes at the stage it reached.
// Signed with the platform key from .env (the server accepts it for this one op) and sent to SITE_URL, or the local server on PORT.
import { loadProjectEnv } from './load-env.mjs';
loadProjectEnv(['.env.deploy', '.env']);
import { parseArgs } from './args.mjs';
const { id, flag, opt } = parseArgs(process.argv, ['site', 'to']);
if (!id) { console.log('usage: npm run perp:migrate -- <mint|symbol|pool> [--go] [--keep-paused] [--status] [--book-short --go] [--to jupiter] [--site https://…]'); process.exit(1); }
const SITE = (opt('site') || process.env.SITE_URL || process.env.PUBLIC_URL || `http://127.0.0.1:${process.env.PORT || 4173}`).replace(/\/$/, ''); const TO = (opt('to') || 'jupiter').toLowerCase();
const D = await import('../solana/dbc.mjs'); const { pickLaunch } = await import('./pick-launch.mjs'); const l = pickLaunch(id, D.listLaunches());
const kp = D.platformKeypair(); const wallet = kp.publicKey.toBase58(); const nacl = (await import('tweetnacl')).default; const bs58 = (await import('bs58')).default;
const usd = v => `$${Number(v || 0).toFixed(2)}`;
const get = async () => { const r = await fetch(`${SITE}/api/solana/admin/perp/migration?wallet=${wallet}&mint=${l.mint}&to=${TO}`, { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(15_000) }); const j = await r.json().catch(() => ({})); if (!r.ok) throw new Error(`${SITE} → HTTP ${r.status}${j.error ? ` · ${j.error}` : ''}`); return j; };
const post = async body => { const message = `Ember · admin op · perp-migrate · ${l.mint} · ${wallet} · ${Math.floor(Date.now() / 60000)}`; const signature = bs58.encode(nacl.sign.detached(Buffer.from(message, 'utf8'), kp.secretKey));
  const r = await fetch(`${SITE}/api/solana/admin/op/perp-migrate`, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json' }, body: JSON.stringify({ wallet, signature, message, mint: l.mint, to: TO, ...body }), signal: AbortSignal.timeout(30_000) }); const j = await r.json().catch(() => ({})); if (!r.ok) throw new Error(`${SITE} → HTTP ${r.status}${j.error ? ` · ${j.error}` : ''}`); return j; };
const show = s => { const p = s.plan; console.log(`${s.symbol} · module ${s.mode}${s.paused ? ' (PAUSED)' : ''} · venue ${s.venue || '?'} · server ${s.live ? 'LIVE' : 'paper'}`);
  if (!p.ok) { console.log(s.migration?.stage === 'done' ? `migrated ${s.migration.from} → ${s.migration.to} · ${s.position ? `${s.position.side} ${s.venue ? s.migration.market : ''} ${s.position.lev}x open with ${usd(s.position.collateral)} collateral` : s.migration.note || 'no position open yet'}` : `cannot migrate: ${p.why}`); return; }
  console.log(`position : ${p.open ? `${p.side} ${p.marketWas} ${p.lev}x on ${p.from} · collateral ${usd(p.collateralUsd)} · equity ${usd(p.equityUsd)} (PnL ${p.pnlUsd >= 0 ? '+' : ''}${usd(p.pnlUsd)}) at mark ${p.lastMark}` : 'none'}${p.reserveUsd ? ` · reserve ${usd(p.reserveUsd)}${p.walletUsd ? ` (${usd(p.walletUsd)} still in the platform wallet)` : ''}` : ''}`);
  console.log(`target   : ${p.to} · market ${p.market}${p.marketWas !== p.market ? ` (was ${p.marketWas})` : ''} · same side and leverage · takes ≈ ${usd(p.equityUsd * 0.99)} across after the close fee and the 1% cushion`);
  if (s.migration) console.log(`record   : stage "${s.migration.stage}" · closed ${usd(s.migration.closedUsd)} · arrived ${usd(s.migration.arrivedUsd)} · deposited ${usd(s.migration.depositedUsd)}${s.migration.lastError ? ` · last error: ${s.migration.lastError}` : ''}${s.migration.note ? ` · ${s.migration.note}` : ''}`); };
let s; try { s = await get(); } catch (e) { console.log(`cannot reach the server at ${SITE}: ${String(e?.message || e)}\nRun this in the Render shell (the server listens on PORT there) or pass --site https://embercurve.fun`); process.exit(2); }
show(s);
const follow = async () => { let seen = 0; for (;;) { await new Promise(r => setTimeout(r, 4000)); let st; try { st = await get(); } catch (e) { console.log(`  (status: ${String(e?.message || e)})`); continue; } const lines = st.job?.lines || []; for (const ln of lines.slice(seen)) console.log(ln); seen = lines.length; if (!st.running) { const r = st.job?.result; console.log(`\n${r?.ok && r?.stage === 'done' ? '✅ done' : `⏸ stopped${r?.stage ? ` at stage "${r.stage}"` : ''}`}${r?.why ? ` · ${r.why}` : ''}`); show(st); return r?.ok && r?.stage === 'done' ? 0 : 2; } } };
if (flag('book-short')) { const short = Number(s.migration?.shortUsd || 0); if (!(short > 0)) { console.log('\nno shortfall on record for this coin'); process.exit(0); } if (!flag('go')) { console.log(`\nDRY RUN. Would book $${short.toFixed(2)} as the coin's wallet reserve (deposited and added to the position on the keeper's next step). Make sure the platform wallet holds it first. Add --go.`); process.exit(0); } const r = await post({ bookShort: true }); console.log(`\n${r.ok ? '✅' : '✗'} ${r.result}`); process.exit(r.ok ? 0 : 2); }
if (flag('status')) { if (s.running) { console.log('\nrun in flight:'); for (const ln of s.job?.lines || []) console.log(ln); process.exit(await follow()); } console.log(s.job ? `\nlast run: ${s.job.result?.ok ? 'ok' : 'stopped'} · ${s.job.result?.why || ''}` : '\nno run in flight'); process.exit(0); }
if (!s.plan.ok) process.exit(1);
if (s.running) { console.log('\na run is already in flight, following it:'); process.exit(await follow()); }
if (!flag('go')) { const d = await post({ dry: true }); console.log(`\nDRY RUN. One run would: ${d.dry?.wouldDo ? d.dry.wouldDo.join('\n  → ') : d.result}\nNothing was sent. Add --go to run it${l.paused ? '' : ' (the coin is paused for the duration and unpaused at the end; --keep-paused leaves it paused)'}.`); process.exit(0); }
const started = await post({ keepPaused: flag('keep-paused') }); console.log(`\n${started.ok ? '▶' : '✗'} ${started.result}`); if (!started.ok) process.exit(2);
process.exit(await follow());
