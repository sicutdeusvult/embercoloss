// 🏭 ui.259 · The Paper Mill from the shell.
//   npm run mill -- smoke                          the local smoke: a scripted life of one coin against the fake exchange (no keys, no network)
//   npm run mill -- keys <pool|mint|ticker>        the coin's Papertrade account and session key (addresses); --reveal prints the private keys
//   npm run mill -- keys --all                     every Paper Mill coin's addresses
//   npm run mill -- gas                            the platform gas wallet (HYPE on HyperEVM) and its balance; --reveal prints its key
//   npm run mill -- status [<coin>]                the lane's view of one coin, or all
//   npm run mill -- kick <coin> [--dry]            one tick now (the keeper's hourly lane), --dry reads only
//   npm run mill -- stake-all [--go]               🏭 ui.313: every account read, every $PAPER sitting unstaked staked now (--go); the rewards accumulating printed.
//                                                   The USDC tap (claim, withdraw, bridge home, pay) is CLOSED unless PAPER_CLAIM_USDC=1: rewards stay on the venue.
//   npm run mill -- set <coin> --tp <pct>         the coin's take-profit (0, 50, 100, 200 or 400 % of margin); an operator override, applies at once
//   npm run mill -- name <coin> [--set <name>]     the coin's leaderboard name on the venue; --set claims one now (main key signs). `rehearsal` works as the coin
//                                 [--try-formats]  with --set: try every reading of the signed text until the venue takes one, and keep it
//   npm run mill -- get <path>                     one raw GET on the relayer (the exact path, status and body): the first thing to run when a read 404s
//   npm run mill -- probe                          reads only: the mainnet vectors, the relayer, the limits, the $PAPER rate, the gas wallet, the
//                                                   platform's USDC, a deposit address, the exact hook bytes and typed data we would send. No money moves.
//   npm run mill -- rehearse [--usd 50]            the live rehearsal with real USDC from the platform wallet: one hooked burn to the rehearsal
//                                                   account's deposit address, the sweep, the name, the session key, the smallest position, close,
//                                                   stake, claim, withdraw on the hyperevm route, bridge home. Records a pass that opens the module
//                                                   (PAPER_ENABLED=1 + a pass within 7 days). --types writes the tables for PAPER_TYPES_FILE editing.
import { loadProjectEnv } from './load-env.mjs';
loadProjectEnv(['.env.deploy', '.env']);
const args = process.argv.slice(2); const cmd = args[0] || 'smoke'; const flag = f => args.includes(f); const val = (f, d = '') => { const i = args.indexOf(f); return i >= 0 && args[i + 1] !== undefined ? args[i + 1] : d; };
const P = await import('../solana/paper-mill.mjs');
const log = m => console.log(m); const sleep = ms => new Promise(r => setTimeout(r, ms)); const J = v => JSON.stringify(v, (k, x) => (typeof x === 'bigint' ? x.toString() : x));

if (cmd === 'smoke') {
  console.log('🏭 Paper Mill · local smoke (fake exchange, fake bridge, synthetic clock)\n');
  const r = await P.runSmoke({ log });
  console.log(`\n${r.steps.length} steps passed · ${r.calls} exchange calls · rounds ${r.view.rounds} (wins ${r.view.wins}, losses ${r.view.losses}) · $PAPER staked ${Math.round(r.view.paperStaked)} · paid to holders $${r.view.paidUsd.toFixed(2)} · named ${r.view.leaderboardName}`);
  process.exit(0);
}

const D = await import('../solana/dbc.mjs'); const M = await import('../solana/modes.mjs'); const W = await import('../solana/paper-wallet.mjs'); const PT = await import('../solana/papertrade.mjs');
const coins = () => M.listLaunches().filter(l => l.mode === 'paper');
const pick = k => { if (!k) return null; if (k === 'rehearsal') return { pool: 'rehearsal', symbol: 'rehearsal', mint: '', mode: 'paper' }; /* the rehearsal account, for `name` and `keys` */ const all = M.listLaunches(); return all.find(l => l.pool === k || l.mint === k || String(l.symbol).toUpperCase() === String(k).toUpperCase()) || null; };

if (cmd === 'keys') {
  const secret = await W.platformSecret32();
  const rows = flag('--all') ? coins() : [pick(args[1])].filter(Boolean); if (!rows.length) { console.error('usage: npm run mill -- keys <pool|mint|ticker> [--reveal] | --all'); process.exit(1); }
  for (const l of rows) {
    const a = W.paperAddresses(secret, l.pool); const v = P.paperView(l); console.log(`${l.symbol} (${l.pool})\n  Papertrade account (main): ${a.main}\n  session key:               ${a.session}\n  deposit address (HyperCore): ${v.depositAddress || '(first tick asks the relayer)'}\n  leaderboard name:          ${v.leaderboardName || `(pending: ${v.wantedName})`}`);
    if (flag('--reveal')) console.log(`  main private key:          ${W.derivePaperKey(secret, l.pool, 'main')}\n  session private key:       ${W.derivePaperKey(secret, l.pool, 'session')}`);
  }
  if (!flag('--reveal')) console.log('\n(--reveal prints the private keys; both are derived from the platform key and this pool, nothing is stored)');
  process.exit(0);
}
if (cmd === 'gas') {
  const secret = await W.platformSecret32(); const addr = W.gasAddress(secret); const chain = PT.makeChain(); const hype = await chain.hype(addr).catch(e => `unreadable (${e.message})`);
  console.log(`platform gas wallet (HyperEVM): ${addr}\n  HYPE: ${hype}\n  it tops up a coin's account with ${P.PAPER.gasTopUpHype} HYPE before the leg home when the account holds under ${P.PAPER.gasFloorHype}; 0.05 HYPE lasts a long time`);
  if (flag('--reveal')) console.log(`  private key: ${W.derivePaperKey(secret, W.GAS_POOL, 'gas')}`); process.exit(0);
}
if (cmd === 'status') {
  const rows = args[1] ? [pick(args[1])].filter(Boolean) : coins(); const r = P.paperReady();
  console.log(`PAPER_ENABLED=${r.enabled ? '1' : '0'} · rehearsal ${r.rehearsal.at ? `${r.rehearsal.ok ? 'passed' : 'FAILED'} ${r.rehearsal.ageDays} days ago` : 'never run'} · module ${r.ready ? 'OPEN' : 'closed'}`);
  console.log(`USDC tap ${P.PAPER.claimUsdc ? 'OPEN (PAPER_CLAIM_USDC=1: rewards are claimed, withdrawn, bridged home and paid)' : 'CLOSED (the default: every $PAPER is staked, the rewards accumulate on the venue, nothing is claimed; PAPER_CLAIM_USDC=1 opens it)'}\n`); /* 🏭 ui.313 */
  for (const l of rows) { const v = P.paperView(l); console.log(`${l.symbol} · ${v.market} ${v.stance} ${v.leverage}x · deploy ${v.deployBps / 100}% · dividends ${v.dividends}${v.accumulate ? ' (tap closed)' : ''} · take profit ${v.takeProfitPct ? `+${v.takeProfitPct}%` : 'off'}\n  account ${v.account || '(first tick derives it)'} · deposit ${v.depositAddress || '-'} · name ${v.leaderboardName || `(${v.nameStatus}: ${v.wantedName})`}\n  pot $${v.potUsd.toFixed(2)} · in flight $${v.inFlightUsd.toFixed(2)} · balance $${v.balanceUsd.toFixed(2)} (available $${v.availableUsd.toFixed(2)}, queued $${v.queuedUsd.toFixed(2)}) · on HyperEVM $${v.evmUsd.toFixed(2)} · open ${v.open.length}\n  rounds ${v.rounds} (W ${v.wins} / L ${v.losses}) · won $${v.winUsd.toFixed(2)} lost $${v.lossUsd.toFixed(2)} · $PAPER minted ${Math.round(v.paperMinted)} staked ${Math.round(v.paperStaked)}${v.paperUnstaked > 0 ? ` (${Math.round(v.paperUnstaked)} unstaked in the wallet)` : ''} · ${v.accumulate ? 'accumulating' : 'claimable'} $${v.pendingRewardUsd.toFixed(2)}\n  dividends awaiting $${v.dividendsUsd.toFixed(2)} · leaving $${v.outFlightUsd.toFixed(2)} · home $${v.cashUsd.toFixed(2)} · paid to holders $${v.paidUsd.toFixed(2)}\n  last: ${v.lastAction || '-'}${v.lastError ? ` · ERROR ${v.lastError}` : ''}`); }
  if (!rows.length) console.log('no Paper Mill coin on this server');
  process.exit(0);
}
if (cmd === 'stake-all') {
  /* 🏭 ui.313: every Paper Mill account read from the venue; every $PAPER sitting unstaked (at or over the venue's minimum per Stake) staked now with --go.
     The hourly lane does the same at its next visit; this is the hand. The accumulating rewards are printed beside each coin. */
  const io = await P.makeIo({ log }); const go = flag('--go');
  console.log(`🏭 stake-all ${go ? '(live)' : '(dry: add --go to stake)'} · USDC tap ${P.PAPER.claimUsdc ? 'OPEN' : 'CLOSED'}\n`);
  const r = await P.paperStakeAll({ io, go, log });
  console.log(`\n${r.coins.length} coin(s) · ${Math.round(r.stakedTotal)} PAPER staked in all · ${go ? `${Math.round(r.staked)} staked now` : `${Math.round(r.unstaked)} unstaked (would stake what is at or over ${r.min})`} · $${r.pendingUsd.toFixed(2)} of rewards accumulating${r.paused ? ' · ⚠ the venue lists paperStake among its paused intents right now' : ''}`);
  const errs = r.coins.filter(c => c.error); if (errs.length) console.log(`${errs.length} account(s) could not be read or staked: ${errs.map(c => `${c.symbol} (${c.error.slice(0, 80)})`).join(' · ')}`);
  process.exit(errs.length ? 1 : 0);
}
if (cmd === 'kick') {
  const l = pick(args[1]); if (!l) { console.error('usage: npm run mill -- kick <pool|mint|ticker> [--dry]'); process.exit(1); }
  const io = await P.makeIo({ log }); const r = await P.paperTick(l, { dry: flag('--dry'), log, kick: true, io }); console.log(JSON.stringify({ action: r.action, error: r.error }, null, 1)); process.exit(0);
}
if (cmd === 'set') {
  const l = pick(args[1]); const tp = val('--tp', ''); if (!l || tp === '') { console.error('usage: npm run mill -- set <pool|mint|ticker> --tp <0|50|100|200|400>   (0 = hold to the hour; the override lives in the coin\'s state and beats the launch dial)'); process.exit(1); }
  const pct = Number(tp); if (!P.PAPER.takeProfits.includes(pct)) { console.error(`take profit must be one of ${P.PAPER.takeProfits.join(', ')}`); process.exit(1); }
  const st = M.readModeState(); const s = P.paperStateOf(l.pool, st); s.takeProfitPct = pct; st[`${l.pool}#paper`] = s; M.writeModeState(st);
  console.log(`${l.symbol}: take profit ${pct ? `+${pct}%` : 'off (hold to the hour)'} · was ${P.takeProfitFor(l, { ...s, takeProfitPct: undefined }) ? `+${P.takeProfitFor(l, { ...s, takeProfitPct: undefined })}%` : 'off'} from the launch dial or the default`); process.exit(0);
}
if (cmd === 'name') {
  const l = pick(args[1]); if (!l) { console.error('usage: npm run mill -- name <pool|mint|ticker> [--set <name>]'); process.exit(1); }
  const io = await P.makeIo({ log }); const a = await io.addresses(l.pool); const have = await io.getName(a.main).catch(e => `unreadable (${e.message})`);
  console.log(`${l.symbol} · account ${a.main} · leaderboard name on the venue: ${have || '(none)'} · the lane wants ${P.paperNameFor(l.symbol)}`);
  if (flag('--set') && flag('--try-formats')) {
    /* the venue does not document the text the wallet signs; try every reading we have (each miss is a 401, nothing changes on the venue) and keep the one it takes */
    const name = val('--set', P.paperNameFor(l.symbol)); const main = await (await import('../solana/paper-wallet.mjs')).coinPaperAccount(l.pool, 'main'); const relayer = io.relayer; const fs = await import('node:fs');
    const variants = []; for (const t of PT.NAME_TEMPLATES) { variants.push(t); variants.push(t.replace(/\{address\}/g, '{Address}')); }
    for (let i = 0; i < variants.length; i++) {
      const template = variants[i]; let msg = '';
      try { const r = await relayer.setName(main, name, { template }); msg = r.message; console.log(`✅ format ${i + 1} accepted · ${J({ ...r, message: undefined })}\n   signed text: ${JSON.stringify(msg)}\n   template: ${JSON.stringify(template)}`); const f = PT.nameTemplateFile(); fs.mkdirSync(f.replace(/[^/\\]+$/, '') || '.', { recursive: true }); fs.writeFileSync(f, template + '\n'); console.log(`   kept in ${f}; every coin signs this text from now on (PAPER_NAME_MESSAGE would still override it)`); process.exit(0); }
      catch (e) { console.log(`❌ format ${i + 1}: ${e.status || ''} ${String(e.body?.error || e.body?.message || e.message).slice(0, 90)}`); if (e.status === 429) await sleep(3000); }
    }
    console.log('none of the readings matched. The exact text is in the signing prompt your wallet shows when you set a name on papertrade.xyz: paste it and PAPER_NAME_MESSAGE takes it (placeholders {address} {Address} {name} {action} {signedAtMs}).'); process.exit(1);
  }
  if (flag('--set')) { const name = val('--set', P.paperNameFor(l.symbol)); const r = await io.setName(l.pool, name); console.log(`signed: ${JSON.stringify(r.message)}\nanswer: ${J({ ...r, message: undefined })}`); }
  process.exit(0);
}
if (cmd === 'get') {
  const path = args[1]; if (!path || !path.startsWith('/')) { console.error('usage: npm run mill -- get </state/trading | /query/protocol/summary | ...>  (a raw GET on the relayer, the exact path and status)'); process.exit(1); }
  const relayer = PT.makeRelayer({ log }); try { const j = await relayer.get(path); console.log(JSON.stringify(j, null, 1).slice(0, 4000)); } catch (e) { console.error(`${e.status || ''} ${e.message}${e.body ? `\n${JSON.stringify(e.body).slice(0, 600)}` : ''}`); process.exit(1); }
  process.exit(0);
}
if (cmd === 'probe' || cmd === 'rehearse') {
  const B = await import('../solana/paper-bridge.mjs'); const probe = cmd === 'probe' || flag('--probe'); const usd = Number(val('--usd', '50')); const pool = 'rehearsal'; const steps = []; let warned = 0;
  const step = (name, ok, detail = '') => { steps.push({ name, ok, detail: String(detail).slice(0, 200) }); console.log(`${ok ? '✅' : '❌'} ${name}${detail ? ` · ${detail}` : ''}`); if (!ok) throw new Error(name); };
  const warn = (name, detail = '') => { warned++; steps.push({ name, ok: true, warn: true, detail: String(detail).slice(0, 200) }); console.log(`⚠️  ${name}${detail ? ` · ${detail}` : ''}`); };
  if (flag('--types')) { const t = PT.loadOverrides(); const out = val('--types', 'paper-types.json'); (await import('node:fs')).writeFileSync(out === '--types' ? 'paper-types.json' : out, JSON.stringify({ domains: t.domains, types: t.types, actions: t.actions, reads: t.reads }, null, 2) + '\n'); console.log(`tables written (source ${t.source}); edit and point PAPER_TYPES_FILE at the file`); process.exit(0); }
  try {
    const secret = await W.platformSecret32(); const main = W.derivePaperAccount(secret, pool, 'main'); const sess = W.derivePaperAccount(secret, pool, 'session'); const gas = W.gasAddress(secret); const platform = D.platformKeypair();
    console.log(`rehearsal account ${main.address} · session ${sess.address} · gas wallet ${gas} · platform (Solana) ${platform.publicKey.toBase58()} · relayer ${PT.PT.relayer} · tables ${PT.loadOverrides().source}\n`);
    const sc = await PT.selfCheck(); step('the mainnet vectors recover (two real Close intents, the staking domain separator)', sc.ok, sc.checks.map(c => `${c.ok ? 'ok' : 'FAIL'} ${c.name}`).join('; '));
    const io = await P.makeIo({ log }); const relayer = io.relayer; const chain = io.chain;
    { const h = []; for (const k of ['ready', 'health']) { try { const j = await relayer.read(k); h.push(`${relayer.tables.reads[k]} ${JSON.stringify(j).slice(0, 60)}`); } catch (e) { h.push(`${relayer.tables.reads[k]} ${e.status || e.message}`); } } console.log(`health paths (informational): ${h.join(' · ')}`); }
    let lim = null; try { lim = await io.limits(); } catch (e) { step('the relayer answers /state/trading (the read every tick starts with)', false, `${e.status || ''} ${String(e.message).slice(0, 160)}${e.body ? ` · ${JSON.stringify(e.body).slice(0, 200)}` : ''}`); }
    step('the relayer answers /state/trading: minimum margin, notional, the $PAPER stake floor, which actions are open', lim && lim.minMarginUsd > 0, `margin $${lim?.minMarginUsd} · notional $${lim?.minNotionalUsd} · stake ${lim?.minStakePaper} PAPER · paused ${lim?.paused} ${lim?.pausedActions?.join(',') || '-'} · BTC max ${lim?.instruments?.BTC?.maxLeverage}x openable ${lim?.instruments?.BTC?.openable}`);
    const summ = await relayer.summary().catch(() => null); step('the protocol summary reads: the $PAPER mint rate today', Boolean(summ?.paper), summ ? `${PT.paperRateOf(summ)} $PAPER per $1 lost · tracked LP $${Math.round(PT.fromWad(summ.paper.trackedLp || 0)).toLocaleString('en-US')}` : '');
    const hypeGas = await chain.hype(gas).catch(() => null); step('HyperEVM answers: the platform gas wallet', hypeGas !== null, `${gas} holds ${hypeGas} HYPE`);
    const sep = await chain.domainSeparator().catch(() => null); step('the on-chain PaperStaking separator matches our domain', !sep || String(sep).toLowerCase() === PT.VECTORS.stakingSeparator, sep || 'unreadable (kept the pinned value)');
    const conn = D.solanaConnection(); let platformUsdc = null; try { const { getAssociatedTokenAddressSync } = await import('@solana/spl-token'); const { PublicKey } = await import('@solana/web3.js'); const ata = getAssociatedTokenAddressSync(new PublicKey(P.USDC_MINT), platform.publicKey); const b = await conn.getTokenAccountBalance(ata); platformUsdc = Number(b.value.uiAmount || 0); } catch (e) { platformUsdc = null; }
    step('the platform wallet\'s USDC on Solana', platformUsdc !== null, `$${platformUsdc}`);
    const proxy = await io.depositAddress(main.address); step('the rehearsal account\'s deposit address (HyperCore), registered with the relayer', /^0x[0-9a-fA-F]{40}$/.test(proxy), proxy);
    const burn = B.depositBurnArgs({ recipient: proxy, amountUsd: usd, maxFeeUsd: P.PAPER.bridgeFeeUsd }); console.log(`\nthe hooked burn we would send: domain ${burn.destinationDomain} · mintRecipient = destinationCaller = ${burn.mintRecipient} (Circle's CctpForwarder) · maxFee ${Number(burn.maxFee) / 1e6} USDC · finality ${burn.minFinalityThreshold}\n  hookData ${burn.hookData}\n  decoded ${J(PT.parseHookData(burn.hookData))}`);
    const td = PT.typedDataFor('registerSessionKey', { user: main.address, key: sess.address, expiry: 1n, feeAddress: '0x0000000000000000000000000000000000000000', nonce: 1n, deadline: 1n }); console.log(`RegisterSessionKey typed data: ${J({ domain: td.domain, types: td.types, message: td.message })}`);
    console.log(`the leaderboard name request would sign: ${JSON.stringify(PT.nameMessage({ address: main.address, name: PT.nameCandidates(pool)[0], signedAtMs: Date.now() }))}\n`);
    const have = await io.getName(main.address).catch(() => null); console.log(`rehearsal account's name on the venue today: ${have || '(none)'}`);
    if (probe) { console.log('\n--probe: reads only, no money moved. `npm run mill -- rehearse --usd 50` runs the real thing.'); process.exit(0); }
    // money from here on
    step(`the platform holds the $${usd} the rehearsal moves`, platformUsdc >= usd, `$${platformUsdc}`);
    step('the gas wallet can top up the rehearsal account for the leg home (send it 0.05 HYPE otherwise; nothing moved yet)', hypeGas >= P.PAPER.gasTopUpHype + 0.001, `${hypeGas} HYPE at ${gas}`);
    const before = await io.account(main.address); console.log(`before: balance $${before.balanceUsd} · available $${before.availableUsd} · lifetime deposited $${before.lifetime.depositedUsd} · on HyperEVM $${before.evmUsd} · HYPE ${before.hype}`);
    let acct = before;
    if (before.availableUsd >= P.PAPER.withdrawMinUsd + P.PAPER.activationUsd + P.PAPER.gasAllowanceUsd + P.PAPER.minMarginUsd) {
      warn(`the account already holds $${before.availableUsd} from an earlier attempt (the venue booked that deposit); the burn and the sweep are not repeated, the rest of the life runs on that balance`);
    } else {
      const b = await io.bridgeIn({ pool, amountUsd: usd, recipient: proxy }); step('one Solana transaction: USDC burned with the cctp-forward hook to the deposit address', Boolean(b.txHash), `${b.txHash} · fee ${b.feeUsd} USDC · ${b.receiveUsd} USDC should reach HyperCore`);
      const expect = b.receiveUsd - (before.lifetime.depositedUsd > 0 ? 0 : P.PAPER.activationUsd);
      for (let i = 0; i < 32; i++) { await sleep(15_000); if (i % 4 === 3) await io.depositAddress(main.address).catch(() => null); acct = await io.account(main.address).catch(() => acct); if (acct.lifetime.depositedUsd >= before.lifetime.depositedUsd + expect * 0.9) break; if (i % 4 === 0) console.log(`  waiting for the sweep (${(i + 1) * 15}s): lifetime deposited $${acct.lifetime.depositedUsd}, balance $${acct.balanceUsd}`); }
      step('the relayer swept the deposit into the Papertrade balance', acct.lifetime.depositedUsd >= before.lifetime.depositedUsd + expect * 0.9, `balance $${acct.balanceUsd} · deposited $${acct.lifetime.depositedUsd} (expected about +$${expect.toFixed(2)})`);
    }
    const wanted = PT.nameCandidates(pool)[0]; try { const r = await io.setName(pool, wanted); if (r?.leaderboardName) step(`the leaderboard name is set: ${r.leaderboardName}`, true, J({ ...r, message: undefined })); else warn('the name request was accepted but no name came back', J(r)); } catch (e) { warn(`the leaderboard name was refused: ${String(e.message).slice(0, 160)}`, 'the lane will retry; PAPER_NAME_MESSAGE fixes the signed text, PAPER_NAME_PATTERN the spelling'); }
    const nonces = {}; const exp = Math.floor(Date.now() / 1000) + 30 * 86400; const reg = await io.registerSessionKey(pool, exp, nonces); console.log(`  registerSessionKey → ${J({ intentId: reg.intentId, state: reg.state })}`);
    for (let i = 0; i < 8; i++) { await sleep(10_000); acct = await io.account(main.address).catch(() => acct); if (acct.sessionKeys[sess.address.toLowerCase()]) break; }
    step('the session key is registered', Boolean(acct.sessionKeys[sess.address.toLowerCase()]), `${sess.address} until ${new Date(Number(acct.sessionKeys[sess.address.toLowerCase()] || 0) * 1000).toISOString()}`);
    const lev = Math.min(1000, lim.instruments.BTC?.maxLeverage || 1000); const margin = P.roundMargin(acct.availableUsd, 2500, lev, { minMarginUsd: lim.minMarginUsd, minNotionalUsd: lim.minNotionalUsd }); step('the balance affords the smallest position', margin !== null, `$${margin} at ${lev}x`);
    const o = await io.open(pool, { market: 'BTC', isLong: true, marginUsd: margin, leverage: lev }, nonces); console.log(`  openPosition → ${J({ intentId: o.intentId, state: o.raw?.state })}`);
    let pos = null; for (let i = 0; i < 12; i++) { await sleep(10_000); acct = await io.account(main.address).catch(() => acct); pos = acct.positions.find(p => p.intentId === String(o.intentId).toLowerCase()); if (pos) break; const t = await io.trades(main.address, Math.floor(Date.now() / 1000) - 600).catch(() => []); if (t.some(x => x.openedAt >= Math.floor(Date.now() / 1000) - 600)) break; }
    if (pos) { step('the position is open', true, `#${pos.id} ${pos.isLong ? 'long' : 'short'} $${pos.marginUsd} ${pos.leverage}x`); const c = await io.close(pool, [pos.id], nonces); console.log(`  closePositions → ${J({ intentId: c.intentId, state: c.state })}`); } else warn('the position was not seen open (it may have busted within seconds at 1000x, which is the venue working as designed)');
    let row = null; for (let i = 0; i < 18; i++) { await sleep(10_000); const t = await io.trades(main.address, Math.floor(Date.now() / 1000) - 900).catch(() => []); row = t.find(x => (pos && x.id === pos.id) || x.openedAt >= Math.floor(Date.now() / 1000) - 900); if (row) break; }
    step('the round settled and the trade row reads back (net PnL and the $PAPER minted)', Boolean(row), row ? `#${row.id} ${row.liquidated ? 'busted' : row.pnlUsd >= 0 ? 'won' : 'lost'} ${row.pnlUsd.toFixed(2)} · ${Math.round(row.paperMinted)} $PAPER` : '');
    acct = await io.account(main.address); console.log(`after the round: balance $${acct.balanceUsd} · available $${acct.availableUsd} · $PAPER ${acct.paperUnstaked} unstaked, ${acct.paperStaked} staked · claimable $${acct.pendingRewardUsd}`);
    if (acct.paperUnstaked >= Math.max(1, lim.minStakePaper)) { const st = await io.stake(pool, acct.paperUnstaked, nonces); step('$PAPER staked', true, `${acct.paperUnstaked} · ${J({ intentId: st.intentId, state: st.state })}`); } else warn(`no $PAPER to stake this round (${acct.paperUnstaked} unstaked, the venue wants ${lim.minStakePaper} per Stake)`);
    if (acct.pendingRewardUsd >= 0.01) { const c = await io.claim(pool, nonces); step('dividends claimed', true, `$${c.claimedUsd}`); } else warn('no dividends to claim yet (they accrue to staked $PAPER over time)');
    await sleep(10_000); acct = await io.account(main.address); const fees = P.withdrawFees({ withdrawnUsd: acct.lifetime.withdrawnUsd, coreAccount: acct.coreAccount }); const out = Math.floor(acct.availableUsd * 100) / 100;
    step('the balance affords a withdrawal on the hyperevm route', out >= P.PAPER.withdrawMinUsd + fees.activationUsd, `$${out} available · activation fee $${fees.activationUsd} · gas allowance $${fees.gasUsd}`);
    const evmBefore = acct.evmUsd; const w = await io.withdraw(pool, { amountUsd: out, activationFeeUsd: fees.activationUsd }, nonces); console.log(`  withdrawToCore (hyperevm) → ${J({ intentId: w.intentId, state: w.state, receiveUsd: w.receiveUsd })}`);
    let evm = evmBefore; for (let i = 0; i < 40; i++) { await sleep(15_000); evm = await chain.usdc(main.address).catch(() => evm); if (evm >= evmBefore + w.receiveUsd * 0.95) break; if (i === 20) { await io.retryOnward(w.intentId).catch(() => null); console.log('  asked the relayer to retry the onward leg'); } if (i % 4 === 0) console.log(`  waiting for the USDC on HyperEVM (${(i + 1) * 15}s): $${evm}`); }
    step('the withdrawal reached the account\'s HyperEVM address (the relayer\'s onward leg)', evm >= evmBefore + w.receiveUsd * 0.95, `$${evm} on HyperEVM`);
    const hype = await chain.hype(main.address); if (hype < P.PAPER.gasFloorHype) { const g = await io.fundGas(main.address); step('the platform gas wallet topped up the account', g.topped, `${g.hype} HYPE (${g.tx})`); } else warn(`the account already holds ${hype} HYPE; no top-up needed`);
    const home = await io.bridgeOut({ pool, amountUsd: Math.floor(evm * 100) / 100 }); step('the USDC bridged home to the platform wallet on Solana', home.state === 'success' && home.done, `${home.txHash} · $${home.amountUsd}`);
    P.recordRehearsal({ ok: true, steps, note: `rehearsal with $${usd} at ${new Date().toISOString()}${warned ? ` · ${warned} warning(s)` : ''}` });
    console.log(`\n🏭 rehearsal PASSED and recorded${warned ? ` with ${warned} warning(s) above` : ''}: PAPER_ENABLED=1 opens the module (the pass is good for 7 days; a launch re-checks it)`);
  } catch (e) { if (!probe) P.recordRehearsal({ ok: false, steps, note: String(e?.message || e).slice(0, 200) }); console.error(`\n❌ ${probe ? 'probe' : 'rehearsal'} failed at: ${String(e?.message || e)}${e?.body ? `\n   venue said: ${JSON.stringify(e.body).slice(0, 300)}` : ''}\n${probe ? '' : '(the failure is recorded; the module stays closed)'}`); process.exit(1); }
  process.exit(0);
}
console.error('usage: npm run mill -- smoke | keys <coin> [--reveal] | keys --all | gas | status [<coin>] | kick <coin> [--dry] | name <coin> [--set <name>] | get <path> | probe | rehearse [--usd 50] [--types]'); process.exit(1);
