// DLMM Pro modules, the live path: the REAL engine (solana/pro.mjs) on mainnet, from the platform wallet, with small amounts and a book of its
// own. Run it on the server, or with the production env, BEFORE setting EMBER_DLMM_PRO=1. The test suite runs every transaction against
// Meteora's program binary in a local bank; nothing in it can tell what mainnet's own state holds: whether somebody already created the launch
// pool of a coin, what a block really charges, whether an RPC serves a transaction's record in time. This can.
//
//   npm run pro:spike -- --view --coin SYMBOL            the switch, the program, the coin's launch pool as the chain has it, the price, the spike's book (reads only)
//   npm run pro:spike -- --dust 0.002 --coin SYMBOL      buy that much of the PAIR token's worth of the coin (a pool can only be created by a wallet that holds the coin)
//   npm run pro:spike -- --wall 0.1 --coin SYMBOL        create the pool if it is not there (about 0.0135 SOL, for good) and stand a wall of bids with 0.1 SOL
//   npm run pro:spike -- --round --coin SYMBOL           one more round on the spike's book: burn what the wall bought, stand it up again, collect fees, return a finished farm day
//   npm run pro:spike -- --bedrock 0.03 --coin SYMBOL    lock 0.03 SOL of liquidity under the price. PERMANENT: this SOL never comes back, it is the coin's from then on
//   npm run pro:spike -- --farm 0.06 --coin SYMBOL       put 0.06 SOL in the farm's budget. A day is only funded while somebody's liquidity sits around the
//                                                        price (a first day of 0.05 SOL at most); otherwise the round says it waits. What is not
//                                                        streamed, and what nobody earns of a day, comes back with --unwind
//   npm run pro:spike -- --unwind --coin SYMBOL          take the wall down, burn what it bought, collect what can be collected, and say what came back
//   add --dry to a step that signs: every transaction is built and SIMULATED by the chain, the first one is priced, and nothing is sent
//   One step per run. --coin takes a symbol, a mint or a pool of a coin launched on this Ember.
//
// THE POOL IS PERMANENT AND UNIQUE. The first --wall, --bedrock or --farm on a coin creates that coin's DLMM Pro launch pool, at today's price,
// with the parameters every Ember Pro pool has. It is the pool the module will use for that coin from then on. Use a coin you launched for this.
// The spike keeps its own book (pro-spike.json beside the launches file) and derives its orders and positions under a name of its own ("spike/"),
// so nothing it places can be mistaken for the keeper's, and the keeper never adopts any of it. It acts on the price of the moment; the keeper
// acts on a guarded one (docs/dlmm-pro.md). It refuses a coin whose module state already holds a Pro book. Run --unwind before the coin goes live on a module.
//
// Needs what the server has: SOLANA_RPC_URL and SOLANA_PLATFORM_KEYPAIR. When --wall, --round and --unwind each print confirmed signatures,
// the book's audit says 0 and --view shows what you expect, set EMBER_DLMM_PRO=1. docs/dlmm-pro.md has the order and what each line should say.
import fs from 'node:fs'; import path from 'node:path';
import { loadProjectEnv } from './load-env.mjs';
if (process.env.EMBER_NO_ENV_FILE !== '1') loadProjectEnv(['.env.deploy', '.env']);
const SWITCH_WAS = String(process.env.EMBER_DLMM_PRO ?? '').trim() || 'unset (off)'; process.env.EMBER_DLMM_PRO = '1'; // the spike IS the live path; the switch on the server stays wherever it is
const args = process.argv.slice(2); const has = k => args.includes(k); const val = k => { const i = args.indexOf(k); return i >= 0 ? String(args[i + 1] ?? '') : ''; };
const STEPS = ['--view', '--dust', '--wall', '--round', '--bedrock', '--farm', '--unwind']; const asked = STEPS.filter(has);
if (asked.length !== 1) { console.error(asked.length ? `One step per run: ${asked.join(' and ')} were both given.` : `nothing to do: ${STEPS.join(' | ')}  (with --coin SYMBOL)`); process.exit(1); }
const step = asked[0]; const dry = has('--dry');
const sol = v => `${(Number(BigInt(v)) / 1e9).toFixed(6)} SOL`; const link = sig => `https://solscan.io/tx/${sig}`; const big = v => BigInt(v ?? 0);
const lamportsOf = v => { const n = Number(v); if (!Number.isFinite(n) || n <= 0) throw new Error(`the amount must be a positive number of SOL, got "${v}"`); if (n > 0.2 && !has('--force')) throw new Error('the spike moves small amounts: 0.2 SOL at most (add --force if you mean it)'); if (n > 2) throw new Error('the spike never moves more than 2 SOL, with or without --force'); return BigInt(Math.round(n * 1e9)); };

const dbc = await import('../solana/dbc.mjs'); const md = await import('../solana/modes.mjs'); const P = await import('../solana/pro.mjs'); const C = await import('../solana/pro-core.mjs'); const X = await import('../solana/dlmmpro.mjs'); const PR = await import('../solana/pro-route.mjs');
console.log(`DLMM Pro modules · mainnet · program ${P.PRO.program} · SDK ${P.PRO.sdk}`);
if (!String(process.env.SOLANA_RPC_URL || '').trim() || !String(process.env.SOLANA_PLATFORM_KEYPAIR || '').trim()) { console.error('Not configured: SOLANA_RPC_URL and SOLANA_PLATFORM_KEYPAIR are needed (run it where the server runs).'); process.exit(1); }
const key = val('--coin'); const l = dbc.listLaunches().find(x => x.symbol === key || x.mint === key || x.pool === key);
if (!l) { console.error(key ? `No coin "${key}" on this Ember (a symbol, a mint or a pool).` : 'Which coin? --coin SYMBOL'); process.exit(1); }
const platform = dbc.platformKeypair(); const conn = dbc.solanaConnection();
const file = path.join(path.dirname(path.resolve(process.env.SOLANA_LAUNCHES_FILE || '.data/solana-launches.json')), 'pro-spike.json');
const all = (() => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return {}; } })(); const book = C.normalizeBook(all[l.pool] || { ...C.emptyBook(), ns: 'spike/' }); if (!book.ns) book.ns = 'spike/';
const persist = async b => { all[l.pool] = b; fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, JSON.stringify(all, null, 2)); };
const live = md.readModeState()[l.pool]?.pro;
const log = s => console.log(s);

const view = async () => {
  const insp = await X.inspectPool(l.mint); const bal = await conn.getBalance(platform.publicKey);
  console.log(`  switch in this env      EMBER_DLMM_PRO=${SWITCH_WAS} (the spike runs the live path whatever it says)`);
  console.log(`  platform wallet         ${platform.publicKey.toBase58()} · ${sol(bal)}`);
  console.log(`  coin                    ${l.symbol} · ${l.mint} · module ${l.mode} · pair ${l.quoteTicker}`);
  console.log(`  its DLMM Pro pool       ${insp.address} · ${insp.exists ? (insp.usable ? `exists, usable${insp.farmable ? ', farmable' : ', reward slot not ours'} · fee ${insp.feeBps / 100}% · spacing ${insp.spacing} · tick ${insp.tick} (${C.solPerCoin(insp.tick).toExponential(4)} SOL)` : `EXISTS AND IS REFUSED: ${insp.why}`) : 'not created yet'}`);
  try { const mk = await PR.marketPrice(l, { fresh: true }); console.log(`  price on its own market ${mk.solPerCoin.toExponential(4)} SOL · tick ${mk.tick} (${mk.source})`); } catch (e) { console.log(`  price on its own market unavailable: ${e.message}`); }
  console.log(`  keeper's book           ${live ? `EXISTS (pool ${live.pool || 'none'}): the spike will not touch this coin` : 'none'}`);
  const s = C.bookSummary(book, 'citadel', { now: Math.floor(Date.now() / 1000) });
  console.log(`  spike's book            pool ${book.pool || 'none'} · dust ${Number(book.dustRaw) / 1e6} ${l.symbol} · waiting ${sol(C.budgetOf(book))} · wall ${book.wall ? `${book.wall.ticks.length} bids, ${s.wall.standingSol} SOL` : 'none'} · bedrock ${s.bedrock?.lockedSol || 0} SOL locked · farm ${book.farm?.endTime ? `day ends ${new Date(book.farm.endTime * 1000).toISOString()}` : 'none'} · journal ${book.journal ? book.journal.kind : 'empty'} · audit ${C.audit(book)}`);
  for (const x of (book.log || []).slice(-8)) console.log(`     ${new Date(x.at * 1000).toISOString().slice(11, 19)}  ${x.kind.padEnd(12)} ${sol(x.lamports).padStart(16)}  ${x.sig ? link(x.sig) : ''}`);
};
if (step === '--view') { await view(); process.exit(0); }
if (live) { console.error(`${l.symbol} already has a Pro book in the keeper's module state: the spike does not run beside it. Look at it with: npm run pro:status -- ${l.symbol}`); process.exit(1); }

if (dry) { /* the chain simulates, nothing is sent: the engine sees a refusal before the broadcast and stops */
  X._deps.send = async (tx, signers) => { const sim = await X.simulate(tx, { coinMint: l.mint }).catch(e => ({ error: e.message })); throw Object.assign(new Error(`preflight: --dry, nothing sent${sim.error ? ` (the chain would refuse it: ${sim.error})` : ` · it would move ${sol(sim.lamports < 0n ? -sim.lamports : sim.lamports)} ${sim.lamports < 0n ? 'out of' : 'into'} the wallet, ${signers.length} signature(s)`}`), { name: 'SendTransactionError' }); };
  console.log('  --dry: every transaction is built and simulated, nothing is sent');
}
const report = r => { for (const [e, v] of Object.entries(r.engines || {})) console.log(`  ${e.padEnd(8)} ${v.action}${v.why ? ` · ${v.why}` : ''}${v.error ? ` · ${v.error}` : ''}${v.signature ? ` · ${link(v.signature)}` : ''}`); if (r.action === 'pro-pending') console.log('  a transaction was broadcast and is not written down yet: run --round in a minute, it will be picked up'); if (r.why) console.log(`  ${r.why}`); console.log(`  book: waiting ${sol(C.budgetOf(book))} · audit ${C.audit(book)} (0 = every lamport explained)`); };
const roundOpts = async () => ({ marketTick: (await PR.marketPrice(l, { fresh: true })).tick });
const need = () => { if (big(book.dustRaw) < C.PRO_POLICY.dustAtoms && !book.pool) { console.error(`The platform wallet holds none of ${l.symbol} for the spike yet. First: npm run pro:spike -- --dust 0.002 --coin ${l.symbol}   (0.002 of ${l.quoteTicker})`); process.exit(1); } };
try {
  if (step === '--dust') { const amount = Number(val('--dust')); if (!(amount > 0) || amount * (await dbc.jupiterUsdPrice(l.quoteMint).catch(() => 0)) > 5) throw new Error(`--dust takes a small amount of ${l.quoteTicker} (worth a few cents, $5 at most)`); const raw = BigInt(Math.round(amount * 10 ** Number(l.quoteDecimals || 9)));
    if (dry) { console.log(`  --dry: would buy ${l.symbol} with ${amount} ${l.quoteTicker} on its own market`); process.exit(0); }
    const r = await PR.buyCoin(l, raw, platform); book.dustRaw = (big(book.dustRaw) + r.boughtRaw).toString(); await persist(book); console.log(`  bought ${Number(r.boughtRaw) / 1e6} ${l.symbol} for ${amount} ${l.quoteTicker} · ${r.signature ? link(r.signature) : ''}`); }
  if (step === '--wall' || step === '--bedrock' || step === '--farm') { need(); const mode = step.slice(2); const lamports = lamportsOf(val(step)); if (mode === 'bedrock' && !has('--yes') && !dry) throw new Error(`--bedrock locks ${sol(lamports)} for good: nobody can ever withdraw it. Add --yes to go ahead.`);
    if (!dry) { P.credit(book, mode, lamports); await persist(book); } else P.credit(book, mode, lamports);
    report(await P.runProRound(l, mode, { book, persist: dry ? async () => {} : persist, ...(await roundOpts()), log })); }
  if (step === '--round') { const modes = [book.wall || big(book.budget.wall) > 0n || big(book.unburnedRaw) > 0n ? 'wall' : '', book.bedrock || big(book.budget.bedrock) > 0n ? 'bedrock' : '', book.farm || big(book.budget.farm) > 0n ? 'farm' : ''].filter(Boolean); if (!modes.length && !book.journal) { console.log('  nothing on the spike\'s book'); process.exit(0); }
    for (const mode of modes.length ? modes : ['wall']) report(await P.runProRound(l, mode, { book, persist: dry ? async () => {} : persist, ...(await roundOpts()), log })); }
  if (step === '--unwind') { if (dry) throw new Error('--unwind has no --dry: it is a sequence of transactions, each built on the one before'); const r = await P.unwind(l, { book, persist, log });
    if (r.pending) console.log('  a transaction is still being confirmed: run --unwind again in a minute'); else { const back = big(book.handBack); book.handBack = '0'; await persist(book); console.log(`  ${sol(back)} is free in the platform wallet again${r.burned > 0n ? ` · ${Number(r.burned) / 1e6} ${l.symbol} burned` : ''}${r.left.length ? `\n  stays on chain: ${r.left.join('; ')}` : ''}\n  audit ${C.audit(book)} (0 = every lamport explained)`); } }
} catch (e) { console.error(`  ${String(e?.message || e)}`); try { if (!dry) await persist(book); } catch {} process.exit(1); }
process.exit(0);
