// 🧹 ui.304 · THE SWEEP. Every wallet a module ever derived for a coin (Conviction's Jupiter perps wallets, Predict's prediction wallets,
// YOLO's wallets, the rehearsal wallets) is closed and emptied into the keeper wallet: open positions are closed through each module's
// own path, prizes are claimed, every token the wallet holds is moved, the empty token accounts are closed for their rent, and the SOL
// follows. The Paper Mill's accounts (HyperEVM) are handled on their own terms: open rounds closed (on request), USDC dividends claimed,
// every $PAPER unstaked and sent to ONE address (PAPER_SWEEP_TO, or --to), where the operator stakes it all from one place.
//
// Rules. The inventory is read first and printed; nothing moves without --go. Every move is a module's own primitive (the perp step's
// unwind, the predict venue's sell / claim / collect, the YOLO io's close / sweep, the Paper Mill io's close / claim / unstake), so the
// books the keeper reads stay true. The keeper wallet is the only destination on Solana; the Paper Mill's $PAPER has the one address.
// A position the venue cannot close right now is reported, never forced; run the sweep again. Modules keep running: new fees open new
// positions; the sweep is a consolidation, not a stop.
import { PublicKey, Transaction, SystemProgram, LAMPORTS_PER_SOL } from '@solana/web3.js';
import { getAssociatedTokenAddressSync, createAssociatedTokenAccountIdempotentInstruction, createTransferCheckedInstruction, createCloseAccountInstruction, TOKEN_PROGRAM_ID, TOKEN_2022_PROGRAM_ID, NATIVE_MINT } from '@solana/spl-token';

const env = k => String(process.env[k] || '').trim();
export const SWEEP = {
  get paperTo() { return env('PAPER_SWEEP_TO') || '0x6689e1C0Cf15518acA8211164ace261368f55fAC'; },
  lanes: ['perp', 'predict', 'yolo', 'paper'],
  minLamports: 10_000,            /* a derived wallet under this and with no token account is "never used": skipped */
  perTx: 4,                       /* token accounts moved per transaction */
  unstakeWaitMs: 90_000,          /* how long to wait for unstaked $PAPER to show in the wallet */
  hypeFloor: 0.0005,              /* HYPE a Paper Mill account needs for one ERC-20 transfer */
};
const clip = (e, n = 160) => String(e?.message || e).slice(0, n);
const sleep = ms => new Promise(r => setTimeout(r, ms));
const r2 = v => Math.round(Number(v) * 100) / 100;
export const isEvmAddress = a => /^0x[0-9a-fA-F]{40}$/.test(String(a || ''));

/* ───────────────────────────── pure helpers (tested) ───────────────────────────── */
/** The pools to derive wallets for: every launch, every pool a module's state names, and the rehearsal pool; each once. */
export function poolsFor(launches, stateKeys = [], extra = ['rehearsal']) {
  const seen = new Set(); const out = [];
  const add = (pool, l = null) => { const p = String(pool || ''); if (!p || seen.has(p)) return; seen.add(p); out.push({ pool: p, symbol: l?.symbol || (p === 'rehearsal' ? 'rehearsal' : p.slice(0, 6)), l }); };
  for (const l of launches || []) add(l.pool, l);
  for (const k of stateKeys || []) add(String(k).split('#')[0], (launches || []).find(x => x.pool === String(k).split('#')[0]) || null);
  for (const p of extra) add(p);
  return out;
}
/** Group token accounts into transactions of `per` moves. Pure. */
export const chunk = (arr, per) => { const out = []; for (let i = 0; i < arr.length; i += per) out.push(arr.slice(i, i + per)); return out; };
/** The lamports to send home: everything (the platform pays the fee). Pure. */
export const lamportsToSweep = (balance, keep = 0) => Math.max(0, Number(balance) - Number(keep));
/** What one Paper Mill account needs: close (if asked), claim, unstake, transfer; and what blocks it. Pure. */
export function paperPlan(acct, { close = false, usdc = false, minClaimUsd = 0.5 } = {}) {
  const steps = []; const positions = acct?.positions || [];
  if (positions.length) steps.push(close ? { step: 'close', ids: positions.map(p => String(p.id)) } : { step: 'skip-positions', count: positions.length });
  if (Number(acct?.pendingRewardUsd || 0) >= minClaimUsd) steps.push({ step: 'claim', usd: r2(acct.pendingRewardUsd) });
  if (Number(acct?.paperStaked || 0) > 0) steps.push({ step: 'unstake', paper: Number(acct.paperStaked) });
  if (Number(acct?.paperUnstaked || 0) > 0 || Number(acct?.paperStaked || 0) > 0) steps.push({ step: 'send-paper' });
  if (usdc && Number(acct?.availableUsd || 0) >= 10) steps.push({ step: 'withdraw-usdc', usd: r2(acct.availableUsd) });
  if (usdc && Number(acct?.evmUsd || 0) > 0) steps.push({ step: 'send-usdc', usd: r2(acct.evmUsd) });
  return steps;
}

/* ───────────────────────────── the Solana wallet sweep ───────────────────────────── */
/** Everything a wallet holds, read: SOL, every token account (both programs) with its amount. */
export async function readWallet(conn, owner) {
  const pk = new PublicKey(owner); const lamports = await conn.getBalance(pk, 'confirmed');
  const tokens = [];
  for (const program of [TOKEN_PROGRAM_ID, TOKEN_2022_PROGRAM_ID]) {
    const r = await conn.getParsedTokenAccountsByOwner(pk, { programId: program }, 'confirmed').catch(() => ({ value: [] }));
    for (const a of r.value) { const info = a.account.data?.parsed?.info; if (!info) continue; tokens.push({ account: a.pubkey.toBase58(), mint: String(info.mint), amount: Number(info.tokenAmount?.uiAmount || 0), raw: BigInt(info.tokenAmount?.amount || '0'), decimals: Number(info.tokenAmount?.decimals || 0), program: program.toBase58(), native: String(info.mint) === NATIVE_MINT.toBase58(), frozen: info.state === 'frozen' }); }
  }
  return { owner: pk.toBase58(), lamports, sol: lamports / LAMPORTS_PER_SOL, tokens };
}
/** Move every token to the keeper wallet, close the emptied accounts, send the SOL. The platform pays every fee and co-signs. */
export async function sweepSolanaWallet(kp, { conn, platform, send, log = () => {}, go = false, label = '', keepAccounts = false } = {}) {
  const w = await readWallet(conn, kp.publicKey); const out = { owner: w.owner, sol: w.sol, moved: [], closed: 0, solSent: 0, errors: [], skipped: false };
  const live = w.tokens.filter(t => t.raw > 0n && !t.native && !t.frozen); const closable = w.tokens.filter(t => !t.frozen && (!keepAccounts || t.native || t.raw > 0n)); /* keepAccounts: a fill still on its way needs the token account to land in: move what is there, close nothing but wrapped SOL */
  if (w.lamports < SWEEP.minLamports && !w.tokens.length) { out.skipped = true; return out; }
  log(`  ${label || w.owner.slice(0, 8)}: ${w.sol.toFixed(4)} SOL · ${live.length} token balance(s)${w.tokens.filter(t => t.native).length ? ' · wrapped SOL' : ''}${w.tokens.some(t => t.frozen) ? ' · a frozen account (left)' : ''}`);
  for (const t of live) log(`     ${t.amount} of ${t.mint.slice(0, 8)}… (${t.program === TOKEN_2022_PROGRAM_ID.toBase58() ? 'token-2022' : 'spl'})`);
  if (!go) return { ...out, would: { tokens: live.length, closes: closable.length, lamports: w.lamports } };
  for (const group of chunk(closable, SWEEP.perTx)) {
    const tx = new Transaction();
    for (const t of group) { const program = new PublicKey(t.program); const mint = new PublicKey(t.mint); const src = new PublicKey(t.account);
      if (t.raw > 0n && !t.native) { const dest = getAssociatedTokenAddressSync(mint, platform.publicKey, false, program); tx.add(createAssociatedTokenAccountIdempotentInstruction(platform.publicKey, dest, platform.publicKey, mint, program), createTransferCheckedInstruction(src, mint, dest, kp.publicKey, t.raw, t.decimals, [], program)); }
      if (!keepAccounts || t.native) tx.add(createCloseAccountInstruction(src, kp.publicKey, kp.publicKey, [], program)); /* the rent (and a wrapped SOL balance) lands on the coin wallet, swept below */ }
    if (!tx.instructions.length) continue;
    try { const sig = await send(tx, [platform, kp]); for (const t of group) { if (t.raw > 0n && !t.native) out.moved.push({ mint: t.mint, amount: t.amount, sig }); if (!keepAccounts || t.native) out.closed++; } log(`     moved ${group.filter(t => t.raw > 0n && !t.native).length} token(s), closed ${group.filter(t => !keepAccounts || t.native).length} account(s) · ${sig.slice(0, 10)}…`); }
    catch (e) { /* one by one: a Token-2022 account with an extension the close refuses must not block the rest */
      for (const t of group) { try { const program = new PublicKey(t.program); const mint = new PublicKey(t.mint); const src = new PublicKey(t.account); const tx1 = new Transaction();
          if (t.raw > 0n && !t.native) { const dest = getAssociatedTokenAddressSync(mint, platform.publicKey, false, program); tx1.add(createAssociatedTokenAccountIdempotentInstruction(platform.publicKey, dest, platform.publicKey, mint, program), createTransferCheckedInstruction(src, mint, dest, kp.publicKey, t.raw, t.decimals, [], program)); }
          const sig = await send(tx1, [platform, kp]); if (t.raw > 0n && !t.native) out.moved.push({ mint: t.mint, amount: t.amount, sig });
          if (!keepAccounts || t.native) { try { await send(new Transaction().add(createCloseAccountInstruction(src, kp.publicKey, kp.publicKey, [], program)), [platform, kp]); out.closed++; } catch (e2) { out.errors.push(`close ${t.account.slice(0, 8)}…: ${clip(e2, 100)}`); } } }
        catch (e1) { out.errors.push(`move ${t.mint.slice(0, 8)}…: ${clip(e1, 120)}`); log(`     ✗ ${t.mint.slice(0, 8)}…: ${clip(e1, 120)}`); } }
    }
  }
  const after = await conn.getBalance(kp.publicKey, 'confirmed'); const lamports = lamportsToSweep(after, 0);
  if (lamports > 0) { try { const sig = await send(new Transaction().add(SystemProgram.transfer({ fromPubkey: kp.publicKey, toPubkey: platform.publicKey, lamports })), [platform, kp]); out.solSent = lamports / LAMPORTS_PER_SOL; log(`     ${out.solSent.toFixed(6)} SOL home · ${sig.slice(0, 10)}…`); } catch (e) { out.errors.push(`sol: ${clip(e, 120)}`); log(`     ✗ SOL: ${clip(e, 120)}`); } }
  return out;
}

/** SOL for a venue action's fees, from the platform wallet, when the coin wallet is under the floor (it all comes home with the wallet sweep). */
export async function ensureSol(conn, platform, send, owner, { floor = 0.01, topUp = 0.02, go = true } = {}) {
  const pk = new PublicKey(owner); const bal = await conn.getBalance(pk, 'confirmed'); if (bal >= floor * LAMPORTS_PER_SOL || !go) return { topped: false, sol: bal / LAMPORTS_PER_SOL };
  const sig = await send(new Transaction().add(SystemProgram.transfer({ fromPubkey: platform.publicKey, toPubkey: pk, lamports: Math.round(topUp * LAMPORTS_PER_SOL) })), [platform]); return { topped: true, sig, sol: (bal + topUp * LAMPORTS_PER_SOL) / LAMPORTS_PER_SOL };
}

/* ───────────────────────────── the lanes ───────────────────────────── */
async function platformBits() {
  const D = await import('./dbc.mjs'); const M = await import('./modes.mjs'); const conn = D.solanaConnection(); const platform = D.platformKeypair();
  return { D, M, conn, platform, send: (tx, signers) => M.send(tx, signers), launches: D.listLaunches() };
}
/** Which derived wallets were ever used: the ones with lamports or token accounts. One getMultipleAccountsInfo per hundred. */
async function usedWallets(conn, rows) {
  const out = []; for (const group of chunk(rows, 100)) { const infos = await conn.getMultipleAccountsInfo(group.map(r => r.kp.publicKey), 'confirmed'); group.forEach((r, i) => { if (infos[i] && infos[i].lamports >= SWEEP.minLamports) out.push(r); }); }
  /* a wallet with token accounts but no lamports of its own is rare (rent lives on the token account) but real: ask for those too */
  const rest = rows.filter(r => !out.includes(r)); for (const r of rest) { const t = await conn.getTokenAccountsByOwner(r.kp.publicKey, { programId: TOKEN_PROGRAM_ID }, 'confirmed').catch(() => ({ value: [] })); if (t.value.length) out.push(r); }
  return out;
}

/** 🎯 Conviction: every coin the module knows, closed through the module's own unwind; then the wallet. */
export async function sweepPerp({ go = false, log = () => {} } = {}) {
  const { conn, platform, send, launches } = await platformBits(); const P = await import('./perp.mjs'); const J = await import('./perp-jupiter.mjs');
  const coins = P.allCoins(); const out = { lane: 'perp', live: P.PERP.live, venue: P.PERP.venue, coins: [], wallets: [] };
  log(`🎯 Conviction · venue ${P.PERP.venue}${P.PERP.live ? ' (live)' : ' (paper: nothing on chain)'} · ${coins.length} coin(s) on record`);
  if (P.PERP.live) for (const c of coins) {
    const e = P.exposure(c); const l = launches.find(x => x.pool === c.pool) || { pool: c.pool, symbol: c.symbol || c.pool.slice(0, 6), mint: c.mint || '' };
    if (!e.any) { out.coins.push({ pool: c.pool, symbol: l.symbol, idle: true }); continue; }
    log(`  ${l.symbol}: ${c.position ? `${c.position.side} ${c.market} ${c.position.lev}x · $${r2(c.position.collateral)} collateral` : 'no position'}${e.reserveUsd > 0 ? ` · reserve $${r2(e.reserveUsd)}` : ''}`);
    if (!go) { out.coins.push({ pool: c.pool, symbol: l.symbol, would: c.position ? 'close + withdraw' : 'withdraw' }); continue; }
    try { if (c.position) { try { const kp = await J.coinKeypair(c.pool); await ensureSol(conn, platform, send, kp.publicKey, { floor: 0.008, topUp: 0.02 }); } catch (e) { log(`  ${l.symbol}: gas top-up: ${clip(e, 80)}`); } } /* the close request and the swap home are signed by the coin wallet */
      let r = await P.step(l, 0, { log, unwind: 'close' }); if (r?.unwound && !r.unwound.done) { await sleep(3000); r = await P.step(l, 0, { log, unwind: 'close' }); } out.coins.push({ pool: c.pool, symbol: l.symbol, actions: (r?.actions || []).map(a => a.type), unwound: r?.unwound || null, error: r?.error || r?.skipped || '' }); }
    catch (e) { out.coins.push({ pool: c.pool, symbol: l.symbol, error: clip(e) }); log(`  ✗ ${l.symbol}: ${clip(e)}`); }
  }
  /* the wallets themselves: every pool's derived key, whether or not the module still knows the coin */
  const pools = poolsFor(launches, coins.map(c => c.pool)); const rows = []; for (const p of pools) rows.push({ ...p, kp: await J.coinKeypair(p.pool) });
  const used = await usedWallets(conn, rows); log(`  ${used.length} Conviction wallet(s) ever funded, of ${rows.length} derivable`);
  for (const r of used) out.wallets.push({ pool: r.pool, symbol: r.symbol, ...(await sweepSolanaWallet(r.kp, { conn, platform, send, log, go, label: `${r.symbol} ${r.kp.publicKey.toBase58().slice(0, 8)}` })) });
  return out;
}

/** 🔮 Predict: every open position sold or claimed on Jupiter, the stables collected, then the wallet. */
export async function sweepPredict({ go = false, log = () => {} } = {}) {
  const { conn, platform, send, launches } = await platformBits(); const PR = await import('./predict.mjs');
  const coins = PR.allCoins(); const live = PR.PREDICT.live; const out = { lane: 'predict', live, coins: [], wallets: [] };
  log(`🔮 Predict · ${live ? 'live on Jupiter' : 'paper (nothing on chain)'} · ${coins.length} coin(s) on record`);
  if (live) { const client = PR.jupClient(); const v = PR.venue();
    for (const c of coins) {
      const l = launches.find(x => x.pool === c.pool) || { pool: c.pool, symbol: c.symbol || c.pool.slice(0, 6), mint: c.mint || '', quoteMint: '', quoteTicker: '' }; const row = { pool: c.pool, symbol: l.symbol, sold: 0, claimed: 0, lost: 0, held: 0, collected: 0, errors: [] };
      if (!c.wallet) { out.coins.push({ ...row, idle: true }); continue; }
      if (go) { try { await PR.adoptPositions(l, c, { client, log }); } catch {} }
      const open = (c.positions || []).filter(p => p.status === 'open' && !p.paper);
      if (go && open.length) { try { await ensureSol(conn, platform, send, c.wallet, { floor: 0.01, topUp: 0.02 }); } catch (e) { log(`  ${l.symbol}: gas top-up: ${clip(e, 80)}`); } } /* a sell and a claim are signed and paid by the coin wallet */
      log(`  ${l.symbol}: ${open.length} open position(s)${num(c.usdcParkedUsd) ? ` · $${r2(c.usdcParkedUsd)} parked` : ''}`);
      for (const pos of open) {
        let m = null; try { const j = await client.market(pos.marketId); m = PR.normalizeMarket(j?.data || j); } catch (e) { row.errors.push(`market ${pos.marketId}: ${clip(e, 80)}`); }
        const what = !m ? 'hold' : m.status === 'cancelled' ? 'refund' : m.result ? (m.result === pos.side ? 'claim' : 'lost') : m.status === 'open' ? 'sell' : 'hold';
        log(`     ${pos.side.toUpperCase()} ${pos.title || pos.marketId} · ${pos.contracts?.toFixed?.(2) || pos.contracts} contracts · $${r2(pos.costUsd)} → ${what}`);
        if (!go) continue;
        try {
          if (what === 'sell' && pos.positionPubkey) { const s = await v.sell(c, pos, m, { client }); PR.bookSwept(c.pool, pos.id, { how: 'sold', proceedsUsd: s.proceedsUsd || 0, sig: s.sig || '', reason: s.pendingFill ? 'swept to the keeper wallet (the fill lands later)' : 'swept to the keeper wallet' }); row.sold++; if (s.pendingFill) row.pendingFills = (row.pendingFills || 0) + 1; }
          else if (what === 'claim' && pos.positionPubkey) { const cl = await v.claim(c, pos, { client }); PR.bookSwept(c.pool, pos.id, { how: 'won', proceedsUsd: cl.proceedsUsd || pos.contracts, sig: cl.sig || '', reason: 'claimed by the sweep' }); row.claimed++; }
          else if (what === 'lost') { PR.bookSwept(c.pool, pos.id, { how: 'lost', proceedsUsd: 0, reason: 'market resolved against (booked by the sweep)' }); row.lost++; }
          else if (what === 'refund') { PR.bookSwept(c.pool, pos.id, { how: 'refund', proceedsUsd: 0, reason: 'market cancelled; the refund is collected with the wallet' }); row.sold++; }
          else row.held++;
        } catch (e) { row.errors.push(`${what} ${pos.id}: ${clip(e, 120)}`); log(`     ✗ ${what}: ${clip(e, 120)}`); }
      }
      if (go) { try { await sleep(4000); const cl = await v.collect(c); row.collected = r2(Number((cl.usdcRaw || 0n) + (cl.jupRaw || 0n)) / 1e6); PR.bookSwept(c.pool, null, { collectedUsd: row.collected }); if (row.collected > 0) log(`     $${row.collected} in stables home`); } catch (e) { row.errors.push(`collect: ${clip(e, 120)}`); } }
      out.coins.push(row);
    }
  }
  const pending = new Set(out.coins.filter(c => c.pendingFills).map(c => c.pool)); /* a sell Jupiter has not filled yet lands in the wallet later: those token accounts stay open */
  const pools = poolsFor(launches, coins.map(c => c.pool)); const rows = []; for (const p of pools) rows.push({ ...p, kp: await PR.coinKeypair(p.pool) });
  const used = await usedWallets(conn, rows); log(`  ${used.length} Predict wallet(s) ever funded, of ${rows.length} derivable`);
  for (const r of used) out.wallets.push({ pool: r.pool, symbol: r.symbol, ...(await sweepSolanaWallet(r.kp, { conn, platform, send, log, go, keepAccounts: pending.has(r.pool), label: `${r.symbol} ${r.kp.publicKey.toBase58().slice(0, 8)}` })) });
  if (pending.size) log(`  ${pending.size} wallet(s) have a sell still filling at Jupiter: their token accounts were left open; run the sweep again in a while`);
  return out;
}
const num = v => Number(v || 0) || 0;

/** 🎰 YOLO: every open position closed at the venue, the JupUSD bank home, then the wallet. */
export async function sweepYolo({ go = false, log = () => {}, io: ioIn = null } = {}) {
  const { conn, platform, send, launches, M } = await platformBits(); const Y = await import('./yolo-mill.mjs'); const W = await import('./yolo-wallet.mjs');
  const state = M.readModeState(); const keys = Object.keys(state).filter(k => k.endsWith('#yolo')); const out = { lane: 'yolo', coins: [], wallets: [] };
  const pools = poolsFor(launches, keys); log(`🎰 YOLO · ${keys.length} coin(s) on record · ${pools.length} wallet(s) derivable`);
  const rows = []; for (const p of pools) rows.push({ ...p, kp: await W.coinKeypair(p.pool) });
  const used = await usedWallets(conn, rows); log(`  ${used.length} YOLO wallet(s) ever funded`);
  let io = ioIn; if (!io) { try { io = await Y.makeIo({ log }); } catch (e) { log(`  the venue is not reachable (${clip(e)}): positions are left, wallets are swept`); } }
  for (const r of used) {
    const account = r.kp.publicKey.toBase58(); const row = { pool: r.pool, symbol: r.symbol, account, closed: 0, swept: 0, errors: [] };
    if (io) { try { const a = await io.account(account); row.positions = a.positions.length; row.balanceUsd = r2(a.balanceUsd); row.queuedUsd = a.queuedUsd;
        log(`  ${r.symbol} ${account.slice(0, 8)}: ${a.positions.length} open position(s) · $${r2(a.balanceUsd)} JupUSD${a.queuedUsd ? ` · $${r2(a.queuedUsd)} queued at the venue` : ''}`);
        if (go && a.positions.length) { try { await ensureSol(conn, platform, send, account, { floor: 0.01, topUp: 0.02 }); } catch (e) { log(`     gas top-up: ${clip(e, 80)}`); } } /* the close is signed and paid by the coin wallet */
        if (go) { for (const p of a.positions) { try { await io.close(r.pool, p.id, p.address, p.market); row.closed++; log(`     closed ${p.market} ${p.isLong ? 'long' : 'short'} ${p.leverage}x`); } catch (e) { if (Y.alreadyClosed(e)) { row.closed++; continue; } row.errors.push(`close ${p.id}: ${clip(e, 120)}`); log(`     ✗ close: ${clip(e, 120)}`); } }
          if (row.closed) await sleep(io.waitMs * 2); } /* the JupUSD goes home with the wallet sweep below (the platform pays the fee, so a wallet out of SOL moves too) */
      } catch (e) { row.errors.push(`venue: ${clip(e, 120)}`); } }
    const sw = await sweepSolanaWallet(r.kp, { conn, platform, send, log, go, label: `${r.symbol} ${account.slice(0, 8)}` }); row.swept = r2((sw.moved || []).filter(m => m.mint === Y.JUPUSD_MINT).reduce((a, m) => a + m.amount, 0));
    out.coins.push(row); out.wallets.push({ pool: r.pool, symbol: r.symbol, ...sw });
  }
  return out;
}

/** 🏭 The Paper Mill: open rounds closed (--close), dividends claimed, every $PAPER unstaked and sent to the one address; USDC only with --usdc. */
export async function sweepPaper({ go = false, close = false, usdc = false, to = SWEEP.paperTo, log = () => {}, io: ioIn = null, deps = {} } = {}) {
  if (!isEvmAddress(to)) throw new Error(`the $PAPER destination is not an EVM address: ${to}`);
  const M = deps.modes || await import('./modes.mjs'); const launches = deps.launches || (await import('./dbc.mjs')).listLaunches(); const PMl = await import('./paper-mill.mjs'); const PTm = await import('./papertrade.mjs'); const Wp = deps.wallet || await import('./paper-wallet.mjs'); const B = deps.bridge || await import('./paper-bridge.mjs');
  const state = M.readModeState(); const keys = Object.keys(state).filter(k => k.endsWith('#paper')); const pools = poolsFor(launches.filter(l => l.mode === 'paper' || keys.includes(`${l.pool}#paper`)), keys);
  const out = { lane: 'paper', to, accounts: [] }; log(`🏭 Paper Mill · ${pools.length} account(s) (every coin that ran the mill, and the rehearsal) · $PAPER → ${to}`);
  let io = ioIn; if (!io) { try { io = await PMl.makeIo({ log }); } catch (e) { log(`  the venue is not reachable: ${clip(e)}`); return { ...out, error: clip(e) }; } }
  const secret = await Wp.platformSecret32(); const limits = await io.limits().catch(() => null); if (limits?.pausedActions?.includes('paperUnstake')) log('  ⚠ the venue lists paperUnstake among its paused intents right now; unstakes may be refused');
  const chain = io.chain;
  for (const p of pools) {
    const { main } = await io.addresses(p.pool); const row = { pool: p.pool, symbol: p.symbol, main, errors: [], did: [] };
    let acct; try { acct = await io.account(main); } catch (e) { row.errors.push(`account: ${clip(e, 120)}`); out.accounts.push(row); continue; }
    const hasAnything = acct.balanceUsd > 0.01 || acct.positions.length || acct.paperStaked > 0 || acct.paperUnstaked > 0 || acct.evmUsd > 0.01 || acct.pendingRewardUsd > 0.01;
    Object.assign(row, { balanceUsd: r2(acct.balanceUsd), availableUsd: r2(acct.availableUsd), positions: acct.positions.length, paperStaked: Math.round(acct.paperStaked), paperUnstaked: Math.round(acct.paperUnstaked), pendingRewardUsd: r2(acct.pendingRewardUsd), evmUsd: r2(acct.evmUsd), hype: acct.hype });
    if (!hasAnything) { row.idle = true; out.accounts.push(row); continue; }
    const plan = paperPlan(acct, { close, usdc }); row.plan = plan.map(s => s.step);
    log(`  ${p.symbol} ${main}: ${acct.positions.length} open · $${r2(acct.balanceUsd)} on the venue ($${r2(acct.availableUsd)} free) · ${Math.round(acct.paperStaked)} PAPER staked, ${Math.round(acct.paperUnstaked)} in the wallet · $${r2(acct.pendingRewardUsd)} dividends · $${r2(acct.evmUsd)} USDC on HyperEVM · ${acct.hype} HYPE → ${plan.map(s => s.step).join(', ') || 'nothing'}`);
    if (!go) { out.accounts.push(row); continue; }
    const s = PMl.paperStateOf(p.pool, state); const nonces = s.nonces; const saveNonces = () => { const cur = M.readModeState(); cur[`${p.pool}#paper`] = { ...PMl.paperStateOf(p.pool, cur), nonces }; M.writeModeState(cur); };
    for (const step of plan) {
      try {
        if (step.step === 'close') { await io.close(p.pool, step.ids, nonces); saveNonces(); row.did.push(`closed ${step.ids.length}`); await sleep(6000); }
        else if (step.step === 'claim') { const c = await io.claim(p.pool, nonces); saveNonces(); row.did.push(`claimed $${r2(c?.claimedUsd || step.usd)}`); }
        else if (step.step === 'unstake') { await io.unstake(p.pool, step.paper, nonces); saveNonces(); row.did.push(`unstake ${Math.round(step.paper)} PAPER sent`); }
        else if (step.step === 'send-paper') {
          /* wait for the unstaked tokens to be in the wallet (the relayer executes the intent in its own time), then one ERC-20 transfer */
          let bal = 0; const until = Date.now() + SWEEP.unstakeWaitMs; while (Date.now() < until) { bal = await chain.paper(main).catch(() => 0); const staked = await chain.staked(main).catch(() => -1); if (bal > 0 && (staked === 0 || staked < 1)) break; if (bal > 0 && !plan.some(x => x.step === 'unstake')) break; await sleep(5000); }
          if (!(bal > 0)) { const staked = await chain.staked(main).catch(() => -1); row.errors.push(staked > 0 ? `the stake is still ${Math.round(staked)} PAPER after ${SWEEP.unstakeWaitMs / 1000}s: the venue has not executed the unstake yet (or it has a cooldown); run again later` : 'no $PAPER in the wallet to send'); continue; }
          const hype = await chain.hype(main).catch(() => 0); if (hype < SWEEP.hypeFloor) { await io.fundGas(main); row.did.push('gas topped up'); await sleep(3000); }
          const hash = await B.sendErc20({ fromPrivateKey: Wp.derivePaperKey(secret, p.pool, 'main'), token: PTm.CONTRACTS.paperToken, to, amountRaw: await chain.paperRaw(main) }); row.did.push(`${Math.round(bal)} PAPER → ${to.slice(0, 8)}… ${hash.slice(0, 10)}…`); row.paperSent = bal; log(`     ${Math.round(bal)} PAPER → ${to} · ${hash}`);
        }
        else if (step.step === 'withdraw-usdc') { const fees = PMl.withdrawFees({ withdrawnUsd: acct.lifetime?.withdrawnUsd || 0, coreAccount: acct.coreAccount }); const w = await io.withdraw(p.pool, { amountUsd: step.usd, activationFeeUsd: fees.activationUsd, route: 'hyperevm' }, nonces); saveNonces(); row.did.push(`withdraw $${step.usd} to HyperEVM sent (lands on ${main.slice(0, 8)}… in the venue's time; run again with --usdc to send it on)`); void w; }
        else if (step.step === 'send-usdc') { const hype = await chain.hype(main).catch(() => 0); if (hype < SWEEP.hypeFloor) { await io.fundGas(main); await sleep(3000); } const raw = await chain.usdcRaw(main); const hash = await B.sendErc20({ fromPrivateKey: Wp.derivePaperKey(secret, p.pool, 'main'), token: PTm.CONTRACTS.usdc, to, amountRaw: raw }); row.did.push(`$${r2(Number(raw) / 1e6)} USDC → ${to.slice(0, 8)}… ${hash.slice(0, 10)}…`); }
      } catch (e) { row.errors.push(`${step.step}: ${clip(e, 140)}`); log(`     ✗ ${step.step}: ${clip(e, 140)}`); if (step.step === 'unstake') break; }
    }
    out.accounts.push(row);
  }
  return out;
}

/** The whole sweep, lane by lane. Nothing moves without `go`. */
export async function sweepAll({ go = false, lanes = SWEEP.lanes, close = false, usdc = false, to = SWEEP.paperTo, log = () => {} } = {}) {
  const out = { go, at: Math.floor(Date.now() / 1000), lanes: {} };
  for (const lane of lanes) {
    try { out.lanes[lane] = lane === 'perp' ? await sweepPerp({ go, log }) : lane === 'predict' ? await sweepPredict({ go, log }) : lane === 'yolo' ? await sweepYolo({ go, log }) : lane === 'paper' ? await sweepPaper({ go, close, usdc, to, log }) : { error: `unknown lane ${lane}` }; }
    catch (e) { out.lanes[lane] = { error: clip(e, 200) }; log(`✗ ${lane}: ${clip(e, 200)}`); }
    log('');
  }
  return out;
}
/** One line per lane for the operator. Pure. */
export function summarize(res) {
  const L = res?.lanes || {}; const lines = [];
  const wallets = lane => (L[lane]?.wallets || []); const movedOf = lane => wallets(lane).reduce((a, w) => a + (w.moved?.length || 0), 0); const solOf = lane => wallets(lane).reduce((a, w) => a + (w.solSent || 0), 0); const errsOf = lane => wallets(lane).reduce((a, w) => a + (w.errors?.length || 0), 0) + (L[lane]?.coins || []).reduce((a, c) => a + (c.errors?.length || (c.error ? 1 : 0)), 0);
  if (L.perp) lines.push(L.perp.error ? `perp: ${L.perp.error}` : `perp: ${(L.perp.coins || []).filter(c => !c.idle).length} coin(s) unwound · ${wallets('perp').length} wallet(s) · ${movedOf('perp')} token move(s) · ${solOf('perp').toFixed(4)} SOL${errsOf('perp') ? ` · ${errsOf('perp')} error(s)` : ''}`);
  if (L.predict) lines.push(L.predict.error ? `predict: ${L.predict.error}` : `predict: ${(L.predict.coins || []).reduce((a, c) => a + (c.sold || 0) + (c.claimed || 0), 0)} position(s) sold/claimed · $${(L.predict.coins || []).reduce((a, c) => a + (c.collected || 0), 0).toFixed(2)} collected · ${wallets('predict').length} wallet(s) · ${solOf('predict').toFixed(4)} SOL${errsOf('predict') ? ` · ${errsOf('predict')} error(s)` : ''}`);
  if (L.yolo) lines.push(L.yolo.error ? `yolo: ${L.yolo.error}` : `yolo: ${(L.yolo.coins || []).reduce((a, c) => a + (c.closed || 0), 0)} position(s) closed · $${(L.yolo.coins || []).reduce((a, c) => a + (c.swept || 0), 0).toFixed(2)} JupUSD home · ${wallets('yolo').length} wallet(s) · ${solOf('yolo').toFixed(4)} SOL${errsOf('yolo') ? ` · ${errsOf('yolo')} error(s)` : ''}`);
  if (L.paper) { const A = L.paper.accounts || []; lines.push(L.paper.error ? `paper: ${L.paper.error}` : `paper: ${A.filter(a => !a.idle).length} account(s) with something · ${A.reduce((a, x) => a + (x.paperSent || 0), 0).toLocaleString(undefined, { maximumFractionDigits: 0 })} PAPER sent to ${L.paper.to}${A.reduce((a, x) => a + (x.errors?.length || 0), 0) ? ` · ${A.reduce((a, x) => a + (x.errors?.length || 0), 0)} error(s)` : ''}`); }
  return lines;
}
