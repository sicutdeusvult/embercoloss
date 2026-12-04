// 🧧🌑 Red Packet and Blackout SIMULATOR: the real round engine (solana/sealed.mjs) on the in-memory Ring. No RPC, no keys, no money, nothing
// written under .data (state goes to a temp folder). It shows what a coin's rounds would look like before any coin launches with the module:
// who gets what, how lumpy the luck is, how often a holder wins, and what the rounds cost in Helius credits. Every round is checked
// (conservation to the lamport, the Ring's balances, exactly one prize in Blackout) and then opened and re-run; the exit code is 1 if any check fails.
//   npm run sealed:sim                                                Red Packet, 400 holders of which 120 joined the Ring, 1 SOL per round, 48 rounds
//   npm run sealed:sim -- --mode blackout --holders 900 --members 300 --pot 6 --rounds 200
//   npm run sealed:sim -- --members 3                                 too few members: the engine answers "small-set" and the round would be paid in public
//   npm run sealed:sim -- --json                                      machine-readable summary at the end
import { mkdtempSync, rmSync } from 'node:fs'; import { tmpdir } from 'node:os'; import { join } from 'node:path'; import { createHash } from 'node:crypto';
const TMP = mkdtempSync(join(tmpdir(), 'ember-sealed-sim-')); process.on('exit', () => { try { rmSync(TMP, { recursive: true, force: true }); } catch {} });
Object.assign(process.env, { EMBER_RINGS_SIM: '1', EMBER_RINGS_LIVE: '0', EMBER_RINGS_SEED: '', SOLANA_LAUNCHES_FILE: join(TMP, 'launches.json'), SOLANA_SEALED_NO_TIMER: '1', SOLANA_SEND_BLACKLIST: '' }); delete process.env.EMERGENCY_FEES_ENABLED;
import { parseArgs } from './args.mjs';
import { Keypair } from '@solana/web3.js';
const { opt, flag } = parseArgs(process.argv, ['mode', 'holders', 'members', 'pot', 'rounds', 'seed', 'sol']);
const MODE = opt('mode') === 'blackout' ? 'blackout' : 'redpacket'; const N = Math.max(1, Number(opt('holders') || 400)); const M = Math.min(N, Math.max(0, Number(opt('members') || Math.round(N * 0.3)))); const ROUNDS = Math.max(1, Number(opt('rounds') || 48)); const POT = BigInt(Math.round(Number(opt('pot') || 1) * 1e9)); const SOL_USD = Number(opt('sol') || 200); const JSON_OUT = flag('json');
const R = await import('../solana/rings.mjs'); const S = await import('../solana/sealed.mjs'); S._setQuiet(true);
let seed = Number(opt('seed') || 7); const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
const say = (...a) => (JSON_OUT ? console.error(...a) : console.log(...a)); const fails = []; const check = (ok, msg) => { if (!ok) fails.push(msg); return ok; };
const key = name => Keypair.fromSeed(createHash('sha256').update(`sim:${name}`).digest()).publicKey.toBase58(); const sol = l => (Number(l) / 1e9).toFixed(4);
// holders with a long tail of balances, like a real coin: a few big bags, many small ones (whole tokens × 1e6)
const holders = Array.from({ length: N }, (_, i) => ({ owner: key(`holder-${i}`), amount: BigInt(Math.max(60_000, Math.round(30_000_000 / Math.pow(i + 1, 0.85) * (0.6 + rnd() * 0.8)))) * 1_000_000n })).sort((a, b) => (b.amount > a.amount ? 1 : -1));
// who joined the Ring: not only the whales
const order = holders.map((h, i) => [i, rnd() * (1 + i / N)]).sort((a, b) => a[1] - b[1]).slice(0, M).map(([i]) => holders[i]); R.simRegister(order.map(h => h.owner));
const coin = { pool: key('pool'), mint: key('mint'), symbol: 'SIM', decimals: 6, sealDays: 7 }; const P = S.paramsFor(MODE);
say(`${MODE === 'blackout' ? '🌑 Blackout' : '🧧 Red Packet'} · ${N} holders, ${M} in the Ring (needs ${S.SEALED.minSet}) · ${sol(POT)} SOL per round ($${(Number(POT) / 1e9 * SOL_USD).toFixed(0)}) · ${ROUNDS} rounds · ${JSON.stringify(P)}`);
const plan0 = await S.planRound(coin, MODE, holders);
if (!plan0.ok) { say(`  the engine answers "${plan0.reason}": ${plan0.registered} member(s), ${plan0.needed} more needed. Such a round is paid to every holder in public instead (routeShare does that); nothing waits.`); if (JSON_OUT) console.log(JSON.stringify({ ok: true, reason: plan0.reason, registered: plan0.registered, needed: plan0.needed })); process.exit(0); }
const got = new Map(), wins = new Map(), seen = new Map(); let biggest = 0n, smallest = null, envelopes = 0, transfers = 0; const t0 = 1_760_000_000; const perRound = [];
try {
  for (let r = 1; r <= ROUNDS; r++) {
    S._setClock(() => t0 + r * P_INTERVAL()); const plan = await S.planRound(coin, MODE, holders); if (!check(plan.ok, `round ${r}: plan ${plan.reason}`)) break;
    const before = new Map(plan.snapshot.map(h => [h.owner, R.simBalanceOf(h.owner)])); const out = await S.openRound(coin, MODE, { lamports: POT, snapshot: plan.snapshot, solUsd: SOL_USD, now: t0 + r * P_INTERVAL() });
    check(out.status === 'sealed', `round ${r}: ended ${out.status}`); const rec = S.loadRound(coin.pool, r); const env = S.envelopesOf(rec); const paid = env.reduce((a, e) => a + e.lamports, 0n);
    check(paid === POT, `round ${r}: envelopes sum to ${paid}, pot ${POT}`); check(env.every(e => R.simBalanceOf(e.owner) - (before.get(e.owner) || 0n) === e.lamports), `round ${r}: the Ring delivered what was drawn`);
    if (MODE === 'blackout') check(env.filter(e => e.winner).length === 1 && env.length <= P.envelopes, `round ${r}: exactly one prize among at most ${P.envelopes}`); else check(env.length <= P.maxEnvelopes, `round ${r}: at most ${P.maxEnvelopes} envelopes`);
    for (const e of env) { got.set(e.owner, (got.get(e.owner) || 0n) + e.lamports); seen.set(e.owner, (seen.get(e.owner) || 0) + 1); if (e.winner) wins.set(e.owner, (wins.get(e.owner) || 0) + 1); if (e.lamports > biggest) biggest = e.lamports; if (smallest === null || e.lamports < smallest) smallest = e.lamports; }
    envelopes += env.length; transfers += rec.batches.length; const sorted = env.map(e => e.lamports).sort((a, b) => (a < b ? -1 : 1)); perRound.push({ round: r, envelopes: env.length, median: sorted[Math.floor(sorted.length / 2)], max: sorted.at(-1) });
  }
  // open every round and re-run it, the way a visitor's browser or `npm run sealed:verify` does
  S._setClock(() => t0 + ROUNDS * P_INTERVAL() + 8 * 86_400); const opened = S.unsealDue(coin.pool, {}); check(opened.length === ROUNDS, `${opened.length} of ${ROUNDS} rounds opened`);
  for (let r = 1; r <= ROUNDS; r++) { const v = S.verifyRound(S.sealedRound(coin.pool, r)); check(v.ok, `round ${r} does not reproduce: ${v.checks.filter(c => !c.ok).map(c => c.name).join('; ')}`); }
} finally { S._setClock(null); }
function P_INTERVAL() { return S.SEALED[MODE].intervalMin * 60; }
const members = plan0.snapshot; const tickets = new Map(members.map(h => [h.owner, S.ticketsOf(h.amount, 6)])); const T = [...tickets.values()].reduce((a, b) => a + b, 0n); const total = POT * BigInt(ROUNDS);
const rows = members.map(h => ({ owner: h.owner, tickets: tickets.get(h.owner), got: got.get(h.owner) || 0n, n: seen.get(h.owner) || 0, wins: wins.get(h.owner) || 0 })).sort((a, b) => (b.tickets > a.tickets ? 1 : -1));
const share = (a, b) => `${(Number(a * 10_000n / (b || 1n)) / 100).toFixed(2)}%`; const top = rows.slice(0, Math.max(1, Math.round(rows.length / 10)));
say(`  ${envelopes} envelopes in ${transfers} private transfers · smallest ${sol(smallest || 0n)} SOL, largest ${sol(biggest)} SOL · a typical round: median envelope ${sol(perRound[Math.floor(perRound.length / 2)].median)} SOL, largest ${sol(perRound[Math.floor(perRound.length / 2)].max)} SOL`);
say(`  the top tenth of members by tickets hold ${share(top.reduce((a, r) => a + r.tickets, 0n), T)} of the tickets and received ${share(top.reduce((a, r) => a + r.got, 0n), total)} of the SOL (over many rounds the two meet: the luck is fair)`);
say(`  ${rows.filter(r => r.n > 0).length} of ${rows.length} members received at least one envelope${MODE === 'blackout' ? ` · ${wins.size} different members took a prize in ${ROUNDS} rounds` : ''}`);
for (const r of rows.slice(0, 3).concat(rows.slice(-2))) say(`    ${r.owner.slice(0, 4)}…${r.owner.slice(-4)}  tickets ${String(r.tickets).padStart(5)} (${share(r.tickets, T)})  envelopes ${String(r.n).padStart(3)}  received ${sol(r.got)} SOL (${share(r.got, total)})${MODE === 'blackout' ? `  prizes ${r.wins}` : ''}`);
const cr = S.roundCredits(MODE === 'blackout' ? Math.min(P.envelopes, members.length) : Math.min(P.maxEnvelopes, members.length)); const perDay = Math.round(1440 / S.SEALED[MODE].intervalMin);
say(`  cost: ${cr.transfers} proof(s) and a few reads per round = about ${cr.credits} Helius credits; ${perDay} rounds a day = about ${(cr.credits * perDay).toLocaleString('en-US')} credits a day for this coin. Each round is ${cr.transfers + 1} transactions paid by the platform wallet.`);
say(fails.length ? `  ${fails.length} CHECK(S) FAILED:\n    ${fails.slice(0, 12).join('\n    ')}` : `  every round conserved its pot to the lamport, was delivered by the Ring as drawn, and reproduced after opening.`);
if (JSON_OUT) console.log(JSON.stringify({ ok: !fails.length, mode: MODE, holders: N, members: members.length, rounds: ROUNDS, envelopes, transfers, smallest: String(smallest), biggest: String(biggest), creditsPerRound: cr.credits, fails }));
process.exit(fails.length ? 1 : 0);
