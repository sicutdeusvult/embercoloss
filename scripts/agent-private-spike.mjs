// Private balances for agents, the live path: what a PayBox wallet would be asked to sign, signed here by a spike wallet instead, with real
// money (small). Run it on the server, or with the production env, BEFORE setting EMBER_AGENT_PRIVATE=1. Every step calls exactly what the
// plugin's ember_private_* tools call (solana/agent-private.mjs), then does what PayBox does with a proposal: a fresh blockhash, ONE signature,
// broadcast. The test suite proves the bytes; nothing in it can tell whether mainnet ACCEPTS a legacy transaction around a Ring instruction,
// whether a replaced blockhash leaves the proof valid, or how long the prover takes. This can.
//
//   npm run private:spike -- --view                    the configuration, the two spike wallets, their records, public and private balances (reads only)
//   npm run private:spike -- --fund 0.03               platform wallet → the spike wallet (public SOL for rent, fees and the deposit); --as peer funds the other one
//   npm run private:spike -- --join                    the Ring record, merging on and the session memo, one LEGACY transaction; then the session from its signature
//   npm run private:spike -- --join --as peer          the same for the second spike wallet (the recipient of --send; fund it with 0.005 first)
//   npm run private:spike -- --deposit 0.01            public → private (no proof); the session from the deposit's own memo
//   npm run private:spike -- --unlock                  the memo-only session transaction
//   npm run private:spike -- --send 0.004              ONE private transfer spike → peer (a proof: 1,000 Helius credits); the amount must not be in the transaction
//   npm run private:spike -- --withdraw max            private → the spike wallet's public balance (a proof); --to <address> pays another wallet; --as peer for what it received
//   npm run private:spike -- --consolidate             merge the spike wallet's notes (needs two or more: deposit twice)
//   npm run private:spike -- --sweep                   the spike wallets' public SOL back to the platform wallet
//   npm run private:spike -- --keys <wallet>           print the two privacy secrets Ember derives for a wallet (what its owner needs to leave with the balance)
//   add --dry to any step that signs: it builds, signs and SIMULATES the transaction and sends nothing (a --dry send, withdrawal or merge still buys its proof)
//   One step per run: two steps on one line are refused, so that a --view can never also be a --sweep.
//
// Needs what the server has: SOLANA_RPC_URL, SOLANA_PLATFORM_KEYPAIR (it funds the spike wallets), EMBER_RINGS_SEED and a Helius key
// (HELIUS_API_KEY, a Helius URL in the RPC pool, or EMBER_RINGS_RPC_URL). EMBER_RINGS_NETWORK=devnet runs it on devnet.
// When --join, --deposit, --send and --withdraw each print a confirmed signature, the sessions open from their memos and --view shows the
// balances moving, set EMBER_AGENT_PRIVATE=1. docs/private-agent.md has the order and what each line should say.
import { loadProjectEnv } from './load-env.mjs';
if (process.env.EMBER_NO_ENV_FILE !== '1') loadProjectEnv(['.env.deploy', '.env']); /* the test that walks this script against a mock chain must never read a real env file */
process.env.EMBER_AGENT_PRIVATE = '1'; delete process.env.EMBER_RINGS_SIM; // the spike IS the live path; the switch on the server stays wherever it is
const args = process.argv.slice(2); const has = k => args.includes(k); const val = k => { const i = args.indexOf(k); return i >= 0 ? String(args[i + 1] ?? '') : ''; };
const { Keypair, PublicKey, SystemProgram, Transaction } = await import('@solana/web3.js');
const R = await import('../solana/rings.mjs'); const P = await import('../solana/agent-private.mjs');
const sol = lamports => `${(Number(lamports) / 1e9).toFixed(6)} SOL`; const link = sig => `https://solscan.io/tx/${sig}${R.RINGS.network === 'devnet' ? '?cluster=devnet' : ''}`;
const amountOf = v => { const n = Number(v); if (!Number.isFinite(n) || n <= 0) throw new Error(`the amount must be a positive number of SOL, got "${v}"`); if (n > 0.1 && !has('--force')) throw new Error('the spike moves small amounts: 0.1 SOL at most (add --force if you mean it)'); if (n > 1) throw new Error('the spike never moves more than 1 SOL, with or without --force'); return String(v); };
const STEPS = ['--view', '--fund', '--join', '--unlock', '--deposit', '--send', '--withdraw', '--consolidate', '--sweep', '--keys']; const asked = STEPS.filter(has);
if (asked.length > 1) { console.error(`One step per run: ${asked.join(' and ')} were both given.`); process.exit(1); }

console.log(`Private balances for agents · ${R.RINGS.network} · program ${R.RING_PROGRAM_ID} · registry ${R.REGISTRY_PROGRAM_ID} · SDK ${R.RINGS_SDK}`);
if (has('--keys')) { // needs the seed and nothing else
  if (!R.RINGS.seeded) { console.error('Not configured: EMBER_RINGS_SEED is missing'); process.exit(1); }
  const out = P.exportAgentSecrets(val('--keys')); console.log(`  wallet            ${out.wallet}\n  nullifier secret  ${out.nullifierSecretHex}\n  viewing secret    ${out.viewingSecretHex}\n  ${out.note}\n  Whoever holds these two can READ this wallet's private balance (not move it). Hand them to the wallet's owner over a private channel and nowhere else.`); process.exit(0);
}
if (!P.PRIVATE.enabled) { console.error(`Not configured: ${P.PRIVATE.why()}`); process.exit(1); }
const { solanaConnection, platformKeypair, sendRaw } = await import('../solana/dbc.mjs'); const conn = solanaConnection(); const platform = platformKeypair();
// two wallets nobody else holds, derived from the seed: they stand in for a user's PayBox wallet and for the member it pays
const WALLETS = { main: Keypair.fromSeed(new Uint8Array(R.ringsDerive('agent-private-spike:main', 32))), peer: Keypair.fromSeed(new Uint8Array(R.ringsDerive('agent-private-spike:peer', 32))) };
const who = val('--as') === 'peer' ? 'peer' : 'main'; const me = WALLETS[who]; const sender = me.publicKey.toBase58(); const other = WALLETS[who === 'main' ? 'peer' : 'main'].publicKey.toBase58();
const sessionOf = wallet => P.sessionToken(wallet).session; /* the operator's own: the on-chain way to a session is what --join, --deposit and --unlock test */

async function view() {
  console.log(`  platform wallet   ${platform.publicKey.toBase58()} · ${sol(await conn.getBalance(platform.publicKey))} public (it funds the spike wallets and nothing else here)`);
  for (const [name, kp] of Object.entries(WALLETS)) {
    const w = kp.publicKey.toBase58(); const [bal, st] = await Promise.all([conn.getBalance(kp.publicKey), P.recordState(w, { fresh: true })]); let priv = 'not joined';
    if (st.state === 'ember') { try { const b = await P.balanceView({ session: sessionOf(w), waitMs: 20_000 }); priv = `${b.balances.map(x => `${x.amount} ${x.symbol} in ${x.notes} note(s)`).join(', ') || 'empty'}${b.status === 'ready' ? '' : ' (still syncing)'}`; } catch (e) { priv = `could not be read: ${String(e?.message || e).slice(0, 140)}`; } }
    else if (st.state === 'other') priv = 'a record made with other keys (another seed?): this server cannot open it';
    console.log(`  spike ${name.padEnd(5)}       ${w} · ${sol(bal)} public · Ring record: ${st.state === 'none' ? 'no' : st.state} · private: ${priv}`);
  }
}
/** What PayBox does with a proposal: read it, put a fresh blockhash in, sign with the one wallet, simulate, broadcast. */
async function signAndSend(label, answer, kp) {
  const i = P.inspectLegacy(answer.transactionBase64); const wallet = kp.publicKey.toBase58();
  if (i.feePayer !== wallet || i.signers.length !== 1 || i.signers[0] !== wallet || i.bytes > P.LEGACY_LIMIT) throw new Error(`not a PayBox proposal: payer ${i.feePayer}, signers ${i.signers.join(',')}, ${i.bytes} bytes`);
  const tx = Transaction.from(Buffer.from(answer.transactionBase64, 'base64')); const bh = await conn.getLatestBlockhash('confirmed'); tx.recentBlockhash = bh.blockhash; tx.sign(kp); const wire = tx.serialize();
  console.log(`  ${label}: a legacy transaction of ${wire.length} bytes (PayBox carries 1,232), one signature, programs ${[...new Set(i.programs)].map(p => `${p.slice(0, 6)}…`).join(' ')}`);
  const sim = await conn.simulateTransaction(tx).catch(e => ({ value: { err: String(e?.message || e), logs: [] } }));
  if (sim.value.err) { console.error(`  the chain's simulation REFUSES it: ${JSON.stringify(sim.value.err)}\n${(sim.value.logs || []).slice(-8).map(l => `    ${l}`).join('\n')}\n  Do not switch EMBER_AGENT_PRIVATE on: this is exactly what a user's PayBox would be shown.`); process.exit(1); }
  console.log(`  simulated: accepted, ${sim.value.unitsConsumed ?? '?'} compute units of ${answer.computeUnits || '?'} asked for`);
  if (has('--dry')) { console.log(`  --dry: nothing was sent.${answer.provedAt ? ' (The proof was made and paid for.)' : ''}`); return null; }
  const signature = await sendRaw(wire, { lastValidBlockHeight: bh.lastValidBlockHeight }); console.log(`  confirmed · ${link(signature)}`); return signature;
}
/** The session the plugin would get: the claim that came with the transaction, and the signature the chain now holds. */
async function sessionFrom(answer, signature, wallet) {
  if (!signature) return; for (let i = 0; i < 6; i++) { try { const s = await P.openSession({ sender: wallet, claim: answer.claim, signature }); console.log(`  session from this transaction's memo: opened, valid until ${new Date(s.expiresAt * 1000).toISOString()}`); return s.session; } catch (e) { if (e?.code !== 'NOT_CONFIRMED' && e?.code !== 'NOT_JOINED') { console.error(`  session from this transaction's memo: REFUSED (${e?.message}). Do not go live: an agent could never read its balance.`); process.exit(1); } await new Promise(r => setTimeout(r, 2500)); } }
  console.error('  session: the RPC never showed the transaction; run --unlock to try the session path again.');
}
async function job(label, start, kp) {
  const t0 = Date.now(); const first = await start(); let out = null;
  for (let i = 0; i < 40 && !out; i++) { try { out = await P.collect({ session: sessionOf(kp.publicKey.toBase58()), job: first.job, waitMs: 5000 }); } catch (e) { if (e?.code !== 'NOT_READY') throw e; } }
  if (!out) throw new Error('the proof did not arrive in three minutes');
  console.log(`  prepared in ${((Date.now() - t0) / 1000).toFixed(1)} s (sync, proof, Ember's own simulation: ${out.simulated ? 'accepted' : 'not run'}); ${out.notesSpent} note(s); the plugin has six seconds a call and polls, so this is how long a user waits`);
  if (out.kind === 'send') { const wire = Buffer.from(out.transactionBase64, 'base64'); const raw = Buffer.alloc(8); raw.writeBigUInt64LE(BigInt(Math.round(Number(out.amount) * 1e9))); console.log(`  the amount (${out.amount} SOL) as bytes in the transaction: ${wire.includes(raw) ? 'FOUND: do not go live, a private send must not show it' : 'not there'} · the recipient: ${wire.includes(new PublicKey(out.to).toBuffer()) ? 'there (public by design)' : 'not found'}`); }
  const left = out.expiresAt - Math.floor(Date.now() / 1000); const signature = await signAndSend(`${label} (the proposal would expire in ${left} s)`, out, kp); return { out, signature };
}

try {
  if (has('--fund')) {
    const lamports = BigInt(Math.round(Number(amountOf(val('--fund'))) * 1e9)); const tx = new Transaction().add(SystemProgram.transfer({ fromPubkey: platform.publicKey, toPubkey: me.publicKey, lamports })); const bh = await conn.getLatestBlockhash('confirmed'); tx.recentBlockhash = bh.blockhash; tx.feePayer = platform.publicKey; tx.sign(platform);
    if (has('--dry')) console.log(`  --dry: would send ${sol(lamports)} from the platform wallet to spike ${who}.`); else console.log(`  funded spike ${who} with ${sol(lamports)} · ${link(await sendRaw(tx.serialize(), { lastValidBlockHeight: bh.lastValidBlockHeight }))}`);
  } else if (has('--join')) {
    const a = await P.prepareJoin({ sender }); const sig = await signAndSend(`join of spike ${who} (rent ${a.rentSol} SOL, permanent)`, a, me); P.forgetPrivateCaches(); await sessionFrom(a, sig, sender);
  } else if (has('--unlock')) {
    const a = await P.prepareUnlock({ sender }); const sig = await signAndSend('unlock (a memo and nothing else)', a, me); await sessionFrom(a, sig, sender);
  } else if (has('--deposit')) {
    const a = await P.prepareDeposit({ sender, token: 'SOL', amount: amountOf(val('--deposit')) }); const sig = await signAndSend(`deposit of ${a.amount} SOL into spike ${who}'s private balance (public)`, a, me); await sessionFrom(a, sig, sender);
  } else if (has('--send')) {
    const to = val('--to') || other; await job(`private transfer of ${val('--send')} SOL to ${to}`, () => P.prepareSend({ sender, session: sessionOf(sender), to, token: 'SOL', amount: amountOf(val('--send')) }), me);
  } else if (has('--withdraw')) {
    const amount = val('--withdraw') === 'max' ? 'max' : amountOf(val('--withdraw')); const to = val('--to'); await job(`withdrawal of ${amount} SOL to ${to || 'the spike wallet itself'} (public)`, () => P.prepareWithdraw({ sender, session: sessionOf(sender), to, token: 'SOL', amount }), me);
  } else if (has('--consolidate')) {
    await job('merge of the spike wallet\'s notes, paid and signed by the wallet', () => P.prepareConsolidate({ sender, session: sessionOf(sender), token: 'SOL' }), me);
  } else if (has('--sweep')) {
    for (const [name, kp] of Object.entries(WALLETS)) { const bal = await conn.getBalance(kp.publicKey); if (bal <= 10_000) { console.log(`  spike ${name}: nothing to sweep`); continue; } const tx = new Transaction().add(SystemProgram.transfer({ fromPubkey: kp.publicKey, toPubkey: platform.publicKey, lamports: bal - 5000 })); const bh = await conn.getLatestBlockhash('confirmed'); tx.recentBlockhash = bh.blockhash; tx.feePayer = kp.publicKey; tx.sign(kp); if (has('--dry')) console.log(`  --dry: would sweep ${sol(bal - 5000)} from spike ${name}.`); else console.log(`  swept ${sol(bal - 5000)} from spike ${name} · ${link(await sendRaw(tx.serialize(), { lastValidBlockHeight: bh.lastValidBlockHeight }))}`); }
  } else if (!has('--view')) { console.log('  nothing to do: --view | --fund <SOL> | --join | --unlock | --deposit <SOL> | --send <SOL> | --withdraw <SOL|max> | --consolidate | --sweep | --keys <wallet>   (--as peer, --to <address>, --dry)'); }
  await new Promise(r => setTimeout(r, has('--view') || has('--dry') ? 0 : Math.max(0, Number(process.env.EMBER_SPIKE_SETTLE_MS ?? 6000) || 0))); await view(); /* the indexer needs a few seconds to show what just confirmed */
  console.log(`  Helius credits: about ${R.RING_CREDITS.read} per indexer read and ${R.RING_CREDITS.proof} per proof (--send, --withdraw and --consolidate are one proof each). Today: ${JSON.stringify(P.budgetStats())}`);
} catch (e) { console.error(`  failed: ${String(e?.message || e).trim()}${e?.code ? ` [${e.code}]` : ''}${e?.logs?.length ? `\n${e.logs.map(l => `    ${l}`).join('\n')}` : ''}`); process.exit(1); }
process.exit(0);
