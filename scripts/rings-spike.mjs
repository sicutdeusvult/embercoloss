// Solana Privacy Rings spike: the live path of Red Packet and Blackout, one step at a time, with real money (small). Run it on the server, or
// with the production env, BEFORE setting EMBER_RINGS_LIVE=1. Every step uses exactly the calls a round uses (solana/rings.mjs), prints the
// signature, and waits for the chain. Nothing in the test suite can tell whether mainnet ACCEPTS these transactions: this can.
//
//   npm run rings:spike -- --view                  the configuration, the two spike identities, their registry records and private balances (reads only)
//   npm run rings:spike -- --register              write the spike recipient's record in the Ring's registry (about 0.0016 SOL of rent, permanent)
//   npm run rings:spike -- --deposit 0.01          0.01 SOL platform wallet → the spike vault's private balance, with a commitment-style memo (public)
//   npm run rings:spike -- --pay 0.004             ONE private transfer, spike vault → spike recipient (a proof: 1,000 Helius credits)
//   npm run rings:spike -- --withdraw recipient    what the recipient received → the platform wallet (public): a holder can take an envelope out
//   npm run rings:spike -- --withdraw vault        what the vault still holds privately → the platform wallet (public)
//
// Needs: SOLANA_RPC_URL and SOLANA_PLATFORM_KEYPAIR as the server has them, EMBER_RINGS_SEED (32 bytes hex, keep it forever: it derives every
// coin's vault), and a Helius key (HELIUS_API_KEY, a Helius URL in the RPC pool, or EMBER_RINGS_RPC_URL). EMBER_RINGS_NETWORK=devnet runs it on devnet.
// When --register, --deposit, --pay and both --withdraw print a confirmed signature and --view shows the balances moving, set EMBER_RINGS_LIVE=1.
import { loadProjectEnv } from './load-env.mjs';
loadProjectEnv(['.env.deploy', '.env']);
process.env.EMBER_RINGS_LIVE = '1'; delete process.env.EMBER_RINGS_SIM; // the spike IS the live path; the switch on the server stays wherever it is
const args = process.argv.slice(2); const has = k => args.includes(k); const val = k => { const i = args.indexOf(k); return i >= 0 ? String(args[i + 1] ?? '') : ''; };
const R = await import('../solana/rings.mjs'); const { parseMemo, memoOf, commitmentOf } = await import('../solana/sealed-core.mjs');
const sol = lamports => `${(Number(lamports) / 1e9).toFixed(6)} SOL`; const link = sig => `https://solscan.io/tx/${sig}${R.RINGS.network === 'devnet' ? '?cluster=devnet' : ''}`;
const toLamports = v => { const n = Number(v); if (!Number.isFinite(n) || n <= 0) throw new Error(`amount must be a positive number of SOL, got "${v}"`); if (n > 0.1 && !has('--force')) throw new Error('the spike moves small amounts: 0.1 SOL at most (add --force if you mean it)'); return BigInt(Math.round(n * 1e9)); };
const VAULT = 'ember-rings-spike', RECIPIENT = 'ember-rings-spike-recipient';

const status = R.ringsStatus();
console.log(`Solana Privacy Rings · ${status.network} · program ${status.program} · registry ${status.registry} · SDK ${R.RINGS_SDK}`);
if (!R.RINGS.enabled) { console.error(`Not configured: ${R.RINGS.why()}`); process.exit(1); }
const vault = await R.openVault(VAULT); const recipient = await R.openVault(RECIPIENT);
const { solanaConnection, platformKeypair } = await import('../solana/dbc.mjs'); const conn = solanaConnection(); const platform = platformKeypair().publicKey;

async function view() {
  const [pb, reg] = await Promise.all([conn.getBalance(platform), R.registeredOwners([vault.address, recipient.address], { fresh: true })]);
  let vb = null, rb = null, err = ''; try { await vault.sync(); vb = vault.balance(); await recipient.sync(); rb = recipient.balance(); } catch (e) { err = R.ringsErrorText(e); }
  console.log(`  platform wallet   ${platform.toBase58()} · ${sol(pb)} public (pays every fee and the rent)`);
  console.log(`  spike vault       ${vault.address} · private ${vb === null ? '?' : sol(vb)} · registry record: ${reg.has(vault.address) ? 'yes' : 'no (a vault only sends, it needs none)'}`);
  console.log(`  spike recipient   ${recipient.address} · private ${rb === null ? '?' : sol(rb)} · registry record: ${reg.has(recipient.address) ? 'yes' : 'NO: run --register before --pay'}`);
  if (err) console.log(`  the private balances could not be read: ${err}`);
  return { vb, rb, registered: reg.has(recipient.address) };
}
async function send(label, prepared) {
  console.log(`  ${label}: ${prepared.bytes} bytes · signature ${prepared.signature} (written down before it is sent)`);
  try { const out = await vault.submit(prepared); console.log(`  confirmed in slot ${out.slot} · ${link(prepared.signature)}`); return out; }
  catch (e) { const o = await R.signatureOutcome(prepared.signature, prepared.lastValidBlockHeight).catch(() => ({ state: 'unknown' })); console.error(`  NOT confirmed: ${R.ringsErrorText(e)}\n  the chain says: ${o.state}${o.error ? ` ${o.error}` : ''} · ${link(prepared.signature)}`); process.exit(1); }
}

try {
  if (has('--register')) {
    const p = await recipient.prepareRegistration(); if (!p) console.log('  the spike recipient already has its record.'); else await send('registration (platform wallet pays, the recipient signs as owner)', p);
    R.forgetRegistryCache();
  } else if (has('--deposit')) {
    const lamports = toLamports(val('--deposit')); const commitment = commitmentOf({ pool: VAULT, round: 1, mode: 'redpacket', params: { v: 1, maxEnvelopes: 45, luckBps: 7500 }, snapshotHash: '00'.repeat(32), secret: '11'.repeat(32) });
    const memo = memoOf({ mode: 'redpacket', round: 1, commitment }); const p = await vault.prepareDeposit({ lamports, memo }); const out = await send(`deposit of ${sol(lamports)} with a 42-byte memo`, p);
    // the memo must be readable in the transaction itself: that is what makes a round's commitment public
    let found = null; for (const maxSupportedTransactionVersion of [1, 0]) { try { const res = await conn._rpcRequest('getTransaction', [p.signature, { encoding: 'base64', commitment: 'confirmed', maxSupportedTransactionVersion }]); const b64 = res?.result?.transaction?.[0]; if (b64) { found = Buffer.from(b64, 'base64').includes(Buffer.from(memo)); break; } } catch {} }
    console.log(`  memo in the transaction on chain: ${found === null ? 'could not read the transaction back (check it on the explorer)' : found ? `yes (${JSON.stringify(parseMemo(memo))})` : 'NO: do not go live, a round could not prove its commitment'}`); void out;
  } else if (has('--pay')) {
    const lamports = toLamports(val('--pay')); await vault.sync(); const have = vault.balance(); if (have < lamports) throw new Error(`the spike vault holds ${sol(have)} privately: --deposit first (and give the indexer a few seconds)`);
    const p = await vault.preparePayMany([{ owner: recipient.address, lamports }]); await send(`private transfer of ${sol(lamports)} to the spike recipient (the amount is not in the transaction)`, p);
  } else if (has('--withdraw')) {
    const who = val('--withdraw') === 'recipient' ? recipient : val('--withdraw') === 'vault' ? vault : null; if (!who) throw new Error('--withdraw recipient | vault');
    await who.sync(); const have = who.balance(); if (have <= 0n) throw new Error(`nothing to withdraw: the ${val('--withdraw')} holds no private SOL the indexer knows of yet`);
    const p = await who.prepareWithdraw({ to: platform.toBase58(), lamports: have }); await send(`withdrawal of ${sol(have)} from the spike ${val('--withdraw')} to the platform wallet`, p);
  } else if (!has('--view')) { console.log('  nothing to do: --view | --register | --deposit <SOL> | --pay <SOL> | --withdraw recipient|vault'); }
  await new Promise(r => setTimeout(r, has('--view') ? 0 : 4000)); await view();
  console.log(`  Helius credits: about ${R.RING_CREDITS.read} per indexer read and ${R.RING_CREDITS.proof} per proof (--pay and each --withdraw are one proof).`);
} catch (e) { console.error(`  failed: ${R.ringsErrorText(e).trim()}`); process.exit(1); }
process.exit(0);
