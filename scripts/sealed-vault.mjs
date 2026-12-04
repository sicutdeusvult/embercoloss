// A coin's vault in the Ring, for an operator. Red Packet and Blackout pay out of it; this shows what it really holds and takes it back out when needed.
//
//   npm run sealed:vault                            one line per coin that ever ran a sealed round (reads the files only)
//   npm run sealed:vault -- <mint|pool>             what the engine has written down AND what the vault holds privately right now (indexer reads, no proof)
//   npm run sealed:vault -- <mint|pool> --drain     everything the vault holds privately → the platform wallet, in ONE public withdrawal (a proof: 1,000 credits)
//   npm run sealed:vault -- <mint|pool> --topup 0.05   0.05 SOL platform wallet → the vault's private balance (public deposit, no proof)
//
// --drain is the rescue for SOL that would otherwise sit in a vault: envelopes that could not be delivered after a Council moved the coin to another module,
// or a module you are winding down. It is refused while a round is open. What comes out stays owed to the coin: it is booked to the coin's carry, so its next
// round paid in SOL (a sealed round, Holder rewards in SOL, SuperLotto) includes it. It is safe next to a running keeper: while a drain is under way the coin
// opens no round, and if this script dies after sending, the keeper books the withdrawal on its next tick.
//
// --topup is for a round that stays open with RINGS_INSUFFICIENT for more than a few minutes: the vault really holds less than the round still has to deliver
// (nothing in the engine can cause that; a withdrawal made by hand can). Compare the two numbers this prints, add the difference, and the keeper finishes the round.
//
// Needs the server's env: SOLANA_RPC_URL, SOLANA_PLATFORM_KEYPAIR, EMBER_RINGS_SEED, a Helius key. The switch EMBER_RINGS_LIVE is not needed for a rescue.
import { loadProjectEnv } from './load-env.mjs';
loadProjectEnv(['.env.deploy', '.env']);
const args = process.argv.slice(2); const has = k => args.includes(k); const val = k => { const i = args.indexOf(k); return i >= 0 ? String(args[i + 1] ?? '') : ''; }; const target = args.find((a, i) => !a.startsWith('--') && args[i - 1] !== '--topup') || '';
const sim = /^(1|true|yes)$/i.test(String(process.env.EMBER_RINGS_SIM || '')); if (!sim) process.env.EMBER_RINGS_LIVE = '1'; // reading and rescuing a vault is the live path, whatever the server's switch says
const R = await import('../solana/rings.mjs'); const S = await import('../solana/sealed.mjs');
const sol = lamports => `${(Number(lamports) / 1e9).toFixed(6)} SOL`; const link = sig => `https://solscan.io/tx/${sig}${R.RINGS.network === 'devnet' ? '?cluster=devnet' : ''}`;
const when = t => (t ? new Date(t * 1000).toISOString().replace('.000Z', 'Z') : 'never');

const pools = S.sealedPools();
if (!target) {
  if (!pools.length) { console.log('No coin has run a sealed round on this server yet.'); process.exit(0); }
  console.log(`${pools.length} coin${pools.length === 1 ? '' : 's'} with sealed rounds (files in ${S.sealedDir()})`);
  for (const pool of pools) { const ix = S.loadIndex(pool); const t = ix.totals || {}; console.log(`  ${String(ix.symbol || '?').padEnd(10)} ${ix.mode || '?'} · ${pool} · ${t.rounds || 0} rounds, ${sol(t.lamports || 0)} sealed, ${t.unsealed || 0} opened, ${t.publicRounds || 0} public · carried in the vault ${sol(ix.carryLamports || 0)}${ix.open ? ` · round ${ix.open} OPEN` : ''}${ix.drain ? ' · a drain is unresolved' : ''}`); }
  console.log('  add a mint or pool for the vault itself.'); process.exit(0);
}

let launches = []; try { launches = (await import('../solana/dbc.mjs')).listLaunches(); } catch {}
const l = launches.find(x => x.mint === target || x.pool === target) || null; const pool = l?.pool || (pools.includes(target) ? target : '');
if (!pool) { console.error(`"${target}" is not a coin on this server, and no sealed round was ever written down for a pool with that address.`); process.exit(1); }
const ix = S.loadIndex(pool); const open = ix.open ? S.loadRound(pool, ix.open) : null;
console.log(`${ix.symbol || l?.symbol || '?'} · pool ${pool}${l ? ` · module now: ${l.mode}` : ''}`);
console.log(`  written down   ${ix.rounds || 0} rounds · carried inside the vault ${sol(ix.carryLamports || 0)}${open ? ` · round ${open.round} is OPEN (${open.status}, ${sol(open.lamports)}, ${open.delivered || 0} envelopes out)${open.lastError ? ` · ${open.lastError}` : ''}` : ' · no round open'}`);
for (const d of ix.drains || []) console.log(`  drained        ${sol(d.lamports)} on ${when(d.at)} · ${link(d.signature)}`);
if (!R.RINGS.enabled) { console.error(`  the vault itself cannot be read: ${R.RINGS.why()}`); process.exit(1); }

try {
  const vault = await R.openVault(pool); await vault.sync(); const have = vault.balance(); const expected = BigInt(ix.carryLamports || '0');
  console.log(`  vault          ${vault.address} · holds ${sol(have)} privately${open ? '' : have === expected ? ' · exactly what is written down' : ` · written down: ${sol(expected)} (${have > expected ? 'more' : 'LESS'} by ${sol(have > expected ? have - expected : expected - have)}; the indexer may be a few seconds behind a transfer)`}`);
  if (has('--drain')) {
    if (have <= 0n && !ix.drain) { console.log('  nothing to take out.'); process.exit(0); }
    const md = await import('../solana/modes.mjs'); const { platformKeypair } = await import('../solana/dbc.mjs'); const to = sim ? 'SimPLatform1111111111111111111111111111111' : platformKeypair().publicKey.toBase58();
    const r = await S.drainVault(pool, { to, credit: (sig, lamports) => md.creditSealedDrain(pool, sig, lamports), log: console.log });
    if (r.signature) { const owed = md.readModeState()[pool]?.carryLamports || '0'; console.log(`  ${sol(r.lamports)} is in the platform wallet (${to}) · ${link(r.signature)}`); console.log(`  the coin is owed ${sol(owed)} in all: its next round paid in SOL includes it${l && !['redpacket', 'blackout', 'lotto', 'holders'].includes(l.mode) ? `. Its module now (${l.mode}) does not pay SOL: pay it out by hand or move the coin to a module that does` : ''}.`); }
  } else if (has('--topup')) {
    const n = Number(val('--topup')); if (!Number.isFinite(n) || n <= 0) throw new Error(`--topup needs a positive number of SOL, got "${val('--topup')}"`); if (n > 1 && !has('--force')) throw new Error('a top-up is a correction, 1 SOL at most (add --force if you mean it)');
    const lamports = BigInt(Math.round(n * 1e9)); const p = await vault.prepareDeposit({ lamports }); console.log(`  top-up of ${sol(lamports)}: ${p.bytes} bytes · signature ${p.signature} (written down before it is sent)`);
    try { const out = await vault.submit(p); console.log(`  confirmed in slot ${out.slot} · ${link(p.signature)}`); } catch (e) { const o = await R.signatureOutcome(p.signature, p.lastValidBlockHeight).catch(() => ({ state: 'pending' })); console.error(`  NOT confirmed: ${R.ringsErrorText(e)}\n  the chain says: ${o.state} · ${link(p.signature)} · look it up before sending another`); process.exit(1); }
  } else if (have > 0n && !open) console.log('  --drain takes it back to the platform wallet and books it to the coin.');
  console.log(`  Helius credits: about ${R.RING_CREDITS.read} per indexer read${has('--drain') ? ` and ${R.RING_CREDITS.proof} for the withdrawal's proof` : ''}.`);
} catch (e) { console.error(`  failed: ${R.ringsErrorText(e).trim()}`); process.exit(1); }
process.exit(0);
