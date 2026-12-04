// 🎰 ui.271 · YOLO from the shell.
//   npm run yolo -- smoke                          the local smoke: a scripted life of one coin against the fake venue (no keys, no network)
//   npm run yolo -- keys <pool|mint|ticker>        the coin's wallet (address); --reveal prints its private key (use a private shell)
//   npm run yolo -- keys --all                     every YOLO coin's wallet
//   npm run yolo -- status [<coin>]                the lane's view of one coin, or all
//   npm run yolo -- kick <coin> [--dry]            one tick now (the keeper's hourly lane), --dry reads only
//   npm run yolo -- watch [--dry]                  one pass of the take-profit / stop-loss watch over every YOLO coin
//   npm run yolo -- set <coin> --tp <pct> | --stop <pct>   an operator override of the coin's take-profit (0/50/100/200/400) or stop (0/50); applies at once
//   npm run yolo -- probe                          reads only: the math against the docs, Pyth's marks, JupUSD's mint, the platform's JupUSD and SOL, the
//                                                   derived wallet of the rehearsal coin, the API (the House, the wallet, the feed), and a built open
//                                                   transaction for the rehearsal wallet, inspected and thrown away (never signed, never sent). No money moves.
//   npm run yolo -- get <path>                     one raw GET on the API base (the exact path, status, body)
//   npm run yolo -- post <path> '<json>'           one raw POST on the API base (for reading a validator's answer; nothing here signs)
//   npm run yolo -- rehearse [--usd 6]             the live rehearsal with real money from the platform wallet: JupUSD to the rehearsal wallet, SOL for fees,
//                                                   the smallest long at 500x, the position read back, the close, the history row, the money back.
//                                                   Records a pass that opens the module (YOLO_ENABLED=1 + a pass within 7 days).
import { loadProjectEnv } from './load-env.mjs';
loadProjectEnv(['.env.deploy', '.env']);
const args = process.argv.slice(2); const cmd = args[0] || 'smoke'; const flag = f => args.includes(f); const val = (f, d = '') => { const i = args.indexOf(f); return i >= 0 && args[i + 1] !== undefined ? args[i + 1] : d; };
const Y = await import('../solana/yolo-mill.mjs'); const V = await import('../solana/yolo-venue.mjs');
const log = m => console.log(m); const sleep = ms => new Promise(r => setTimeout(r, ms)); const J = v => JSON.stringify(v, (k, x) => (typeof x === 'bigint' ? x.toString() : x), 1);

if (cmd === 'smoke') { console.log('🎰 YOLO · local smoke (fake venue with the real House math, synthetic clock)\n'); await Y.runSmoke({ log }); process.exit(0); }

const D = await import('../solana/dbc.mjs'); const M = await import('../solana/modes.mjs'); const W = await import('../solana/yolo-wallet.mjs');
const coins = () => M.listLaunches().filter(l => l.mode === 'yolo');
const REHEARSAL = { pool: 'rehearsal', symbol: 'rehearsal', mint: '', mode: 'yolo', yoloMarket: 'SOL', yoloStance: 'coinflip', yoloLev: 500, yoloDeploy: 10_000, yoloWins: 'compound', yoloTakeProfit: 0, yoloStop: 0 };
const pick = k => { if (!k) return null; if (k === 'rehearsal') return REHEARSAL; const all = M.listLaunches(); return all.find(l => l.pool === k || l.mint === k || String(l.symbol).toUpperCase() === String(k).toUpperCase()) || null; };

if (cmd === 'keys') {
  const rows = flag('--all') ? coins() : [pick(args[1])].filter(Boolean); if (!rows.length) { console.error('usage: npm run yolo -- keys <pool|mint|ticker> [--reveal] | --all'); process.exit(1); }
  for (const l of rows) { const k = await W.keysOf(l.pool, { reveal: flag('--reveal') }); console.log(`${l.symbol} (${l.pool})\n  wallet:      ${k.account}\n  explorer:    ${V.YOLO.explorer}/account/${k.account}`); if (k.secretKey) console.log(`  private key: ${k.secretKey}\n  (json)       ${k.secretKeyJson}`); }
  process.exit(0);
}
if (cmd === 'status') {
  const rows = args[1] ? [pick(args[1])].filter(Boolean) : coins(); const r = Y.yoloReady(); console.log(`YOLO_ENABLED=${Y.LANE.enabled ? 1 : 0} · rehearsal ${r.rehearsal.at ? `${r.rehearsal.ok ? 'passed' : 'FAILED'} ${r.rehearsal.ageDays} days ago` : 'missing'} · module ${r.ready ? 'OPEN' : 'closed'}\n`);
  for (const l of rows) { const v = Y.yoloView(l); if (!v) continue; console.log(`${l.symbol} · ${v.market} ${v.stance} ${v.leverage}x · deploy ${v.deployBps / 100}% · wins ${v.winsMode} · take profit ${v.takeProfitPct ? `+${v.takeProfitPct}%` : 'hold'} · stop ${v.stopPct ? `-${v.stopPct}%` : 'none'}\n  wallet ${v.account || '(not yet)'} · bank $${v.bankUsd} · pot $${v.potUsd.toFixed(2)} · SOL ${v.sol}\n  rounds ${v.rounds} (W ${v.wins} / L ${v.losses} / busts ${v.busts}) · won $${v.winUsd} lost $${v.lossUsd} · paid to holders $${v.paidUsd} · awaiting $${v.dividendsUsd} · queued at the House $${v.queuedUsd}\n  open ${v.open.length}${v.open.map(p => ` · ${p.isLong ? 'long' : 'short'} $${p.collateralUsd} at ${p.leverage}x from ${p.entry} (bust ${p.bust})`).join('')}\n  last: ${v.lastAction}${v.lastError ? ` · error ${v.lastError}` : ''}\n`); }
  process.exit(0);
}
if (cmd === 'kick') { const l = pick(args[1]); if (!l) { console.error('usage: npm run yolo -- kick <coin> [--dry]'); process.exit(1); } const io = await Y.liveIo({ log }); const r = await Y.yoloTick(l, { io, dry: flag('--dry'), kick: true, log }); console.log(J(r)); process.exit(0); }
if (cmd === 'watch') { const io = await Y.liveIo({ log }); const r = await Y.yoloWatch({ io, log, dry: flag('--dry') }); console.log(J(r)); process.exit(0); }
if (cmd === 'set') {
  const l = pick(args[1]); if (!l) { console.error('usage: npm run yolo -- set <coin> --tp <pct> | --stop <pct>'); process.exit(1); }
  const st = M.readModeState(); const s = Y.yoloStateOf(l.pool, st); let changed = false;
  if (val('--tp') !== '') { const pct = Number(val('--tp')); if (!Y.LANE.takeProfits.includes(pct)) { console.error(`--tp must be one of ${Y.LANE.takeProfits.join(', ')}`); process.exit(1); } s.takeProfitPct = pct; changed = true; }
  if (val('--stop') !== '') { const pct = Number(val('--stop')); if (!Y.LANE.stops.includes(pct)) { console.error(`--stop must be one of ${Y.LANE.stops.join(', ')}`); process.exit(1); } s.stopPct = pct; changed = true; }
  if (!changed) { console.error('nothing to set'); process.exit(1); } st[`${l.pool}#yolo`] = s; M.writeModeState(st); console.log(`${l.symbol}: take profit ${Y.takeProfitFor(l, s) ? `+${Y.takeProfitFor(l, s)}%` : 'hold'} · stop ${Y.stopFor(l, s) ? `-${Y.stopFor(l, s)}%` : 'none'} (the watch applies it within ${Y.LANE.watchSec}s)`); process.exit(0);
}
if (cmd === 'get') { const venue = V.makeVenue({ log }); const path = args[1] || '/'; try { const r = await venue.call('GET', path); console.log(J(r).slice(0, 4000)); } catch (e) { console.log(`${e.status || ''} ${e.message}\n${J(e.body).slice(0, 2000)}`); } process.exit(0); }
if (cmd === 'post') { const venue = V.makeVenue({ log }); const path = args[1] || '/'; let body = {}; try { body = JSON.parse(args[2] || '{}'); } catch { console.error('the body must be JSON'); process.exit(1); } try { const r = await venue.call('POST', path, { body }); console.log(J(r).slice(0, 4000)); } catch (e) { console.log(`${e.status || ''} ${e.message}\n${J(e.body).slice(0, 2000)}`); } process.exit(0); }
if (cmd === 'probe') {
  console.log('🎰 YOLO · probe (reads only)\n'); let bad = 0; const step = async (name, fn) => { try { const r = await fn(); console.log(`✅ ${name}${r ? ` · ${r}` : ''}`); } catch (e) { bad++; console.log(`❌ ${name} · ${String(e?.message || e).slice(0, 200)}`); } };
  await step('the math against the docs (profit table, bust prices)', async () => { V.selfCheck(); return `0.1% at $10,000 pays $${V.profitFor(10_000, 0.001)}`; });
  await step('the marks (Pyth with PYTH_API_KEY, else Jupiter perps, else Pyth on chain, else the venue)', async () => { const r = await V.anyMarks(undefined, { feed: async () => { const venue = V.makeVenue({ log }); const j = await venue.call('GET', venue.api.trades, { vars: { limit: 60 } }); return Array.isArray(j?.trades) ? j.trades : []; } }); return `${r.source}: ${Object.entries(r.marks).map(([k, v]) => `${k} ${v}`).join(' · ')}${r.tried?.length ? ` (${r.tried.join('; ')})` : ''}`; });
  await step('JupUSD mint on chain', async () => { const m = await W.jupUsdMint(); return `${m.decimals} decimals · ${m.program.toBase58().slice(0, 8)}…`; });
  await step("the platform wallet's JupUSD and SOL", async () => { const plat = D.platformKeypair().publicKey.toBase58(); return `${plat}: ${await W.jupUsdBalance(plat)} JupUSD · ${(await W.solBalance(plat)).toFixed(4)} SOL`; });
  await step('the rehearsal wallet (derived)', async () => { const k = await W.keysOf('rehearsal'); return `${k.account} · ${await W.jupUsdBalance(k.account)} JupUSD · ${(await W.solBalance(k.account)).toFixed(4)} SOL`; });
  const venue = V.makeVenue({ log }); console.log(`\nAPI base ${venue.api.base} (flow ${venue.api.flow}, transaction v${venue.api.txVersion})`); const rk = await W.keysOf('rehearsal'); let marks = {}; try { marks = await venue.marks() || {}; } catch {}
  await step(`GET ${venue.api.markets}: the House`, async () => { const h = await venue.markets(); return `bankroll $${h.bankrollUsd} · queued $${h.queuedUsd} · ${h.paused ? 'PAUSED' : 'open'} · min $${h.minCollateralUsd} · ${Object.entries(h.markets).map(([k, m]) => `${k} long $${Math.round(m.longOiUsd)} short $${Math.round(m.shortOiUsd)} cap $${m.maxMarketUsd}`).join(' · ')}`; });
  await step(`GET ${venue.api.user}: the rehearsal wallet at the venue`, async () => { const u = await venue.user(rk.account); return `${u.positions.length} open · queued $${u.queuedUsd} · ${u.claims.length} claims${u.positions.map(p => ` · ${p.isLong ? 'long' : 'short'} ${p.market} $${p.collateralUsd} at ${p.leverage}x from ${p.entry}`).join('')}`; });
  await step(`GET ${venue.api.trades}: the feed`, async () => { const j = await venue.call('GET', venue.api.trades, { vars: { limit: 3 } }); const rows = Array.isArray(j) ? j : j?.trades || j?.data || []; return `${rows.length} rows · a row: ${JSON.stringify(rows[0] || j).replace(/\s+/g, ' ').slice(0, 300)}`; });
  await step(`POST ${venue.api.build}: an open for the rehearsal wallet, inspected, never signed or sent`, async () => {
    let b; try { b = await venue.openTx({ wallet: rk.account, market: 'SOL', isLong: true, collateralUsd: 5, leverage: 500 }); } catch (e) { if (e.status === 400 || e.status === 422 || e.status === 403) return `the service answered ${e.status}: ${String(e.message).slice(0, 160)} (it builds only for a funded wallet; the rehearsal funds it)`; throw e; }
    const t = V.checkOpenTx(Buffer.from(b.tx, 'base64'), { owner: rk.account, collateralUsd: 5, leverage: 500, isLong: true, marks });
    return `tx v${t.version}, ${t.bytes} bytes · signers ${t.signers.map(x => (x === rk.account ? 'us' : x === V.YOLO.cosigner ? 'the House co-signer' : x)).join(' + ')} · program ${t.yoloProgram ? 'YOLO' : 'NOT YOLO'} · position ${b.positionId} · margin $${t.open.marginUsd} ${t.open.leverage}x ${t.open.isLong ? 'long' : 'short'} · DOVES ${t.dovesPrice || '?'} (Pyth ${marks.SOL || '?'}) · buildToken ${b.token ? 'present' : 'MISSING'}`;
  });
  if (venue.api.flow === 'sign-then-api' && !venue.api.send) { bad++; console.log('❌ the step after signing is not pinned: YOLO_API_SEND is empty'); } else console.log(`✅ the step after signing: ${venue.api.flow === 'sign-then-api' ? `POST ${venue.api.send} ${venue.api.sendBody} (the House co-signs and submits; followed on ${venue.api.request})` : 'the RPC'}`);
  await step(`GET ${venue.api.events}: the rehearsal wallet's event log`, async () => { const ev = await venue.events(rk.account, { limit: 10 }); const closed = V.closedFromEvents(ev); return `${ev.length} events · ${closed.length} closed${closed.slice(0, 2).map(t => ` · ${t.liquidated ? 'liquidated' : 'closed'} ${t.market} ${t.isLong ? 'long' : 'short'} $${t.collateralUsd} → ${t.pnlUsd >= 0 ? '+' : ''}$${t.pnlUsd}`).join('')}`; });
  console.log(`\n${bad ? `${bad} probe(s) failed` : 'everything answered'}`); process.exit(bad ? 1 : 0);
}
if (cmd === 'rehearse') {
  const usd = Number(val('--usd', '6')); if (!(usd >= 6)) { console.error('--usd must be at least 6 (a $5 position plus dust)'); process.exit(1); }
  console.log(`🎰 YOLO · live rehearsal: $${usd} of real JupUSD from the platform wallet, the smallest long at 500x, closed within a minute.\n`);
  const steps = []; const step = async (name, fn) => { try { const r = await fn(); steps.push({ name, ok: true, note: r || '' }); console.log(`✅ ${name}${r ? ` · ${r}` : ''}`); } catch (e) { steps.push({ name, ok: false, note: String(e?.message || e).slice(0, 200) }); console.log(`❌ ${name} · ${String(e?.message || e).slice(0, 200)}`); throw e; } };
  const io = await Y.liveIo({ log }); const l = REHEARSAL; let account = ''; let posId = '';
  try {
    V.selfCheck(); await step('math', async () => 'the docs’ table reproduced');
    await step('wallet', async () => { const a = await io.addresses(l.pool); account = a.account; return account; });
    await step('SOL for fees', async () => { const g = await io.fundGas(l.pool); return `${g.sol} SOL${g.sig ? ` (${g.sig})` : ''}`; });
    await step('JupUSD to the wallet (the platform wallet swaps USDC or SOL for it when it holds none)', async () => {
      const have = await W.jupUsdBalance(account); if (have >= usd) return `already holds ${have}`; const need = Math.ceil((usd - have) * 100) / 100; const plat = D.platformKeypair(); const platAddr = plat.publicKey.toBase58(); let platHas = await W.jupUsdBalance(platAddr); let swapped = '';
      if (platHas < need) {
        const short = Math.ceil((need - platHas + 0.5) * 100) / 100; const usdcHas = await W.tokenBalance(platAddr, Y.USDC_MINT); const marks = await V.anyMarks(['SOL']).catch(() => null); const solPx = Number(marks?.marks?.SOL || 0);
        if (usdcHas >= short) { const r = await M.swapExactDetailed(Y.USDC_MINT, Y.JUPUSD_MINT, BigInt(Math.round(short * 1e6)), plat); swapped = `swapped ${short} USDC → ${Number(r.out) / 1e6} JupUSD (${r.sig}) · `; }
        else if (solPx > 0) { const lamports = BigInt(Math.round(short * 1.03 / solPx * 1e9)); const r = await M.swapExactDetailed(Y.SOL_MINT, Y.JUPUSD_MINT, lamports, plat); swapped = `swapped ${Number(lamports) / 1e9} SOL → ${Number(r.out) / 1e6} JupUSD (${r.sig}) · `; }
        else throw new Error(`the platform wallet holds ${platHas} JupUSD and ${usdcHas} USDC, and no SOL price to size a swap`);
        platHas = await W.jupUsdBalance(platAddr); if (platHas < need) throw new Error(`the platform wallet holds ${platHas} JupUSD after the swap, ${need} needed`);
      }
      const f = await io.fund(l.pool, need); return `${swapped}${f.usd} JupUSD to the rehearsal wallet (${f.sig})`; });
    let posAddr = ''; let before = 0; let collateral = 5;
    await step('open: long SOL, $5 at 500x', async () => { const acct = await io.account(account); before = acct.balanceUsd; if (acct.positions.length) { posId = acct.positions[0].id; posAddr = acct.positions[0].address || ''; collateral = acct.positions[0].collateralUsd; before = acct.balanceUsd + collateral; return `a position is already open (${posId}), reusing it`; } const r = await io.open(l.pool, { market: 'SOL', isLong: true, collateralUsd: 5, leverage: 500 }); posId = r.id || ''; return `sent ${r.sig}${posId ? ` · position ${posId}` : ''}`; });
    await step('the position on the venue', async () => { for (let i = 0; i < 15; i++) { await sleep(3000); const acct = await io.account(account); const p = acct.positions.find(x => !posId || String(x.id) === String(posId)) || acct.positions[0]; if (p) { posId = p.id; posAddr = p.address || ''; collateral = p.collateralUsd || collateral; return `${p.isLong ? 'long' : 'short'} ${p.market} $${p.collateralUsd} at ${p.leverage}x from ${p.entry} (bust ${p.bust})`; } } throw new Error('no position after 45 s'); });
    await step('close', async () => { await sleep(5000); const r = await io.close(l.pool, posId, posAddr, 'SOL'); return r.sig; });
    await step('the position gone and the payout in the wallet (finality about 15 s)', async () => { for (let i = 0; i < 15; i++) { await sleep(4000); const acct = await io.account(account); if (!acct.positions.some(x => String(x.id) === String(posId))) { const back = Math.round((acct.balanceUsd - (before - collateral)) * 1e6) / 1e6; return `payout $${back} on $${collateral} collateral (pnl ${Math.round((back - collateral) * 1e6) / 1e6})${acct.queuedUsd ? ` · queued at the House $${acct.queuedUsd}` : ''}`; } } throw new Error('the position is still listed after 60 s'); });
    await step('the money back to the platform wallet', async () => { const have = await W.jupUsdBalance(account); if (have < 0.01) return 'nothing to move'; const s = await io.sweep(l.pool, Math.floor(have * 100) / 100); return `${s.usd} JupUSD (${s.sig})`; });
    Y.recordRehearsal({ ok: true, steps, note: `rehearsal with $${usd}` }); console.log(`\nREHEARSAL PASSED · YOLO_ENABLED=1 opens the module for 7 days from now`);
  } catch (e) { Y.recordRehearsal({ ok: false, steps, note: String(e?.message || e).slice(0, 200) }); console.log(`\nREHEARSAL FAILED at "${steps[steps.length - 1]?.name}". The wallet ${account} keeps what it holds; run again when the API is right (npm run yolo -- probe).`); process.exit(1); }
  process.exit(0);
}
console.error('usage: npm run yolo -- smoke | keys <coin> [--reveal] | keys --all | status [<coin>] | kick <coin> [--dry] | watch [--dry] | set <coin> --tp <pct> | --stop <pct> | probe | get <path> | post <path> <json> | rehearse [--usd 6]'); process.exit(1);
