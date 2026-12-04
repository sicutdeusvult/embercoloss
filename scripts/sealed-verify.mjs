// Verify a Red Packet or Blackout round yourself. Nothing here needs a key, and nothing is trusted from Ember except the round's published file:
// the draw is recomputed with the same code the keeper drew it with (solana/sealed-core.mjs), and with --rpc the chain is asked for the rest.
//
//   npm run sealed:verify -- https://embercurve.fun <mint|pool> <round>                 recompute an opened round from the site's published file
//   npm run sealed:verify -- https://embercurve.fun <mint|pool> <round> --rpc <url>     and check it against the chain with YOUR rpc:
//                                                                                        the deposit carries the commitment and the pot, it sits in the slot
//                                                                                        the file says, the entropy block is the first one 32 slots later and
//                                                                                        has the published hash, and every private transfer landed
//   npm run sealed:verify -- ./round.json [--rpc <url>]                                 the same from a saved file
//   npm run sealed:verify -- --proof ./proof.json                                       check one envelope's proof (Portfolio, My envelopes, Proof) against its root
//
// A round that is still sealed can only be checked on the chain side (its secret is not published yet). Exit code 1 when anything fails.
import fs from 'node:fs';
import { verifyRound, verifyEnvelopeProof, memoOf } from '../solana/sealed-core.mjs';
const args = process.argv.slice(2); const flagAt = k => args.indexOf(k); const opt = k => { const i = flagAt(k); return i >= 0 ? String(args[i + 1] ?? '') : ''; };
const positional = args.filter((a, i) => !a.startsWith('--') && !(i > 0 && ['--rpc', '--proof'].includes(args[i - 1])));
const lines = []; let failed = 0; const say = (ok, text, detail = '') => { if (ok === false) failed++; lines.push(`  ${ok === true ? 'ok  ' : ok === false ? 'FAIL' : '··  '} ${text}${detail ? `\n         ${detail}` : ''}`); };
const rpcUrl = opt('--rpc');
async function rpc(method, params) { const res = await fetch(rpcUrl, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }), signal: AbortSignal.timeout(30_000) }); const j = await res.json(); if (j.error) throw new Error(`${method}: ${j.error.message || JSON.stringify(j.error)}`); return j.result; }
/** Version 1 transactions and blocks need the newest version the node accepts; an older node still answers for 0. */
async function rpcAnyVersion(method, first, extra) { let last; for (const maxSupportedTransactionVersion of [1, 0]) { try { const r = await rpc(method, [first, { ...extra, maxSupportedTransactionVersion }]); if (r) return r; } catch (e) { last = e; } } if (last) throw last; return null; }

if (flagAt('--proof') >= 0) {
  const file = JSON.parse(fs.readFileSync(opt('--proof'), 'utf8')); const proof = file.proof || file; const root = file.root || proof.root; const ok = verifyEnvelopeProof(proof, root);
  console.log(`envelope of ${proof.owner} in round ${proof.round}: ${(Number(proof.lamports) / 1e9).toFixed(9)} SOL\n  ${ok ? 'ok   the proof leads to the root' : 'FAIL the proof does not lead to the root'} ${root}\n  The root is in the round's published file (and was fixed before delivery): compare it with /api/solana/sealed/<coin>/round/${proof.round}.`); process.exit(ok ? 0 : 1);
}
if (!positional.length) { console.error('usage: npm run sealed:verify -- <site> <mint|pool> <round> [--rpc <url>]   |   <round.json> [--rpc <url>]   |   --proof <proof.json>'); process.exit(2); }
let r;
if (/^https?:\/\//.test(positional[0])) { const [site, id, n] = positional; if (!id || !n) { console.error('give the coin (mint or pool) and the round number'); process.exit(2); } const u = `${site.replace(/\/+$/, '')}/api/solana/sealed/${encodeURIComponent(id)}/round/${Number(n)}`; const res = await fetch(u, { signal: AbortSignal.timeout(30_000) }); if (!res.ok) { console.error(`${u} answered ${res.status}: ${(await res.text()).slice(0, 160)}`); process.exit(1); } r = await res.json(); }
else r = JSON.parse(fs.readFileSync(positional[0], 'utf8'));

console.log(`${r.mode === 'blackout' ? 'Blackout' : 'Red Packet'} · ${r.symbol || ''} round ${r.round} · ${r.status} · pot ${(Number(r.lamports) / 1e9).toFixed(9)} SOL · ${r.snapshot?.length || 0} holders in the snapshot · ${r.delivered || r.envelopes || 0} envelopes`);
if (r.status === 'unsealed') {
  const v = verifyRound(r); for (const c of v.checks) say(c.ok, c.name, c.ok ? '' : c.detail);
  if (v.ok) { const sorted = [...v.envelopes].sort((a, b) => (a.lamports < b.lamports ? 1 : -1)); lines.push(`       largest envelopes: ${sorted.slice(0, 5).map(e => `${e.owner.slice(0, 4)}…${e.owner.slice(-4)} ${(Number(e.lamports) / 1e9).toFixed(6)}${e.winner ? ' (the prize)' : ''}`).join(' · ')}`); }
} else say(null, `the round is ${r.status}: its secret is published on ${r.unsealAt ? new Date(r.unsealAt * 1000).toISOString().slice(0, 10) : 'its opening day'}; until then only the chain side can be checked`);

if (rpcUrl) {
  try {
    if (!r.deposit?.signature) say(false, 'the round has a deposit transaction');
    else {
      const tx = await rpcAnyVersion('getTransaction', r.deposit.signature, { encoding: 'base64', commitment: 'finalized' });
      if (!tx) say(false, 'the deposit transaction is on chain and final', r.deposit.signature);
      else {
        const bytes = Buffer.from(tx.transaction[0], 'base64'); say(!tx.meta?.err, 'the deposit transaction succeeded', r.deposit.signature);
        say(bytes.includes(Buffer.from(memoOf({ mode: r.mode, round: r.round, commitment: r.commitment }))), 'the deposit carries this round\'s commitment in the clear', r.commitment);
        const amount = Buffer.alloc(8); amount.writeBigUInt64LE(BigInt(r.depositLamports || r.lamports)); say(bytes.includes(amount), 'the deposit is for the published amount', `${r.depositLamports || r.lamports} lamports`);
        say(Number(tx.slot) === Number(r.deposit.slot), 'the deposit sits in the slot the round says', `chain ${tx.slot}, file ${r.deposit.slot}`);
        if (r.entropy?.slot) {
          const from = Number(tx.slot) + Number(r.entropyDelaySlots || 32); const slots = await rpc('getBlocks', [from, from + 200, { commitment: 'finalized' }]);
          say(slots?.[0] === Number(r.entropy.slot), `the entropy block is the first block at or after slot ${from}`, `chain ${slots?.[0]}, file ${r.entropy.slot}`);
          const block = await rpcAnyVersion('getBlock', Number(r.entropy.slot), { commitment: 'finalized', transactionDetails: 'none', rewards: false }); say(block?.blockhash === r.entropy.blockhash, 'that block has the published hash', `chain ${block?.blockhash}, file ${r.entropy.blockhash}`);
        }
      }
    }
    const sigs = (r.transfers || []).map(t => t.signature); if (sigs.length) { const st = await rpc('getSignatureStatuses', [sigs, { searchTransactionHistory: true }]); const good = st.value.filter(x => x && !x.err).length; say(good === sigs.length, `the ${sigs.length} private transfer(s) landed`, good === sigs.length ? '' : `${good} of ${sigs.length}`); const sent = (r.transfers || []).reduce((a, t) => a + Number(t.envelopes || 0), 0); say(sent === Number(r.delivered || sent), 'they carry as many envelopes as the round delivered', `${sent} vs ${r.delivered}`); }
  } catch (e) { say(false, 'the chain could be read', String(e?.message || e).slice(0, 200)); }
} else say(null, 'chain side not checked: add --rpc <your RPC url> to check the deposit, the commitment in it, the entropy block and the transfers');
console.log(lines.join('\n')); console.log(failed ? `\n${failed} check(s) FAILED` : r.status === 'unsealed' ? `\nThe round reproduces${rpcUrl ? ', and the chain agrees' : ''}.` : '\nNothing failed.'); process.exit(failed ? 1 : 0);
