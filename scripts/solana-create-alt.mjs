// Create / extend Ember address lookup tables for one-transaction routed buys. A table holds ≤ 256 addresses, so this
// spans as many tables as needed: token programs, the DBC program + authority, SOL/USDC, then every registered quote mint. Re-run after registering quotes. Set SOLANA_ROUTER_ALT to the printed comma list.
// node scripts/solana-create-alt.mjs      env: SOLANA_PLATFORM_KEYPAIR, SOLANA_ROUTER_ALT (existing tables, comma-separated)
import { AddressLookupTableProgram, Keypair, PublicKey, Transaction, SystemProgram, LAMPORTS_PER_SOL } from '@solana/web3.js';
import { TOKEN_PROGRAM_ID, TOKEN_2022_PROGRAM_ID, ASSOCIATED_TOKEN_PROGRAM_ID } from '@solana/spl-token';
import bs58 from 'bs58';
import { loadProjectEnv } from './load-env.mjs';
import { solanaConnection, loadQuoteRegistry, confirmSignature } from '../solana/dbc.mjs';
loadProjectEnv(['.env.deploy', '.env']);
const MAX = 256;
const raw = String(process.env.SOLANA_PLATFORM_KEYPAIR || '').trim(); if (!raw) throw new Error('SOLANA_PLATFORM_KEYPAIR missing');
const owner = raw.startsWith('[') ? Keypair.fromSecretKey(Uint8Array.from(JSON.parse(raw))) : Keypair.fromSecretKey(bs58.decode(raw));
const conn = solanaConnection(); const bal = await conn.getBalance(owner.publicKey); console.log(`payer ${owner.publicKey.toBase58()} · ${(bal / LAMPORTS_PER_SOL).toFixed(4)} SOL`);
const wanted = [TOKEN_PROGRAM_ID, TOKEN_2022_PROGRAM_ID, ASSOCIATED_TOKEN_PROGRAM_ID, SystemProgram.programId, new PublicKey((await import('../solana/authorities.mjs')).DBC_PROGRAM), new PublicKey((await import('../solana/authorities.mjs')).DBC_POOL_AUTHORITY), /* ui.70: derived, the typed one was wrong */ new PublicKey('So11111111111111111111111111111111111111112'), new PublicKey('EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v')];
for (const q of loadQuoteRegistry().quotes) wanted.push(new PublicKey(q.mint));
const unique = [...new Map(wanted.map(k => [k.toBase58(), k])).values()];
const need = unique.length * 0.00035 + 0.01; if (bal / LAMPORTS_PER_SOL < need) throw new Error(`Top up the payer: extending tables for ${unique.length} addresses needs ≈ ${need.toFixed(3)} SOL of rent/fees, wallet has ${(bal / LAMPORTS_PER_SOL).toFixed(4)}.`);
// existing tables
const tables = []; for (const a of String(process.env.SOLANA_ROUTER_ALT || '').split(',').map(x => x.trim()).filter(Boolean)) { const r = await conn.getAddressLookupTable(new PublicKey(a)); if (!r.value) { console.log(`  ${a}: not found, skipping`); continue; } tables.push({ address: new PublicKey(a), addresses: r.value.state.addresses.map(x => x.base58 ? x.base58() : x.toBase58()) }); console.log(`  existing ${a}: ${r.value.state.addresses.length} addresses`); }
const have = new Set(tables.flatMap(t => t.addresses)); const missing = unique.filter(k => !have.has(k.toBase58()));
console.log(`${unique.length} wanted · ${have.size} already in tables · ${missing.length} to add`);
async function send(tx) { tx.feePayer = owner.publicKey; tx.recentBlockhash = (await conn.getLatestBlockhash('confirmed')).blockhash; tx.sign(owner); const sig = await conn.sendRawTransaction(tx.serialize(), { maxRetries: 3 }); await confirmSignature(sig); return sig; }
let queue = [...missing];
while (queue.length) {
  let target = tables.find(t => t.addresses.length < MAX);
  if (!target) { const slot = await conn.getSlot('finalized'); const [ix, addr] = AddressLookupTableProgram.createLookupTable({ authority: owner.publicKey, payer: owner.publicKey, recentSlot: slot }); console.log(`creating table ${addr.toBase58()} … (if this run dies, add it to SOLANA_ROUTER_ALT and re-run to resume)`); const sig = await send(new Transaction().add(ix)); target = { address: addr, addresses: [] }; tables.push(target); console.log(`created ${addr.toBase58()} · ${sig}`); await new Promise(r => setTimeout(r, 1500)); }
  const room = MAX - target.addresses.length; const chunk = queue.slice(0, Math.min(20, room)); queue = queue.slice(chunk.length);
  const sig = await send(new Transaction().add(AddressLookupTableProgram.extendLookupTable({ lookupTable: target.address, authority: owner.publicKey, payer: owner.publicKey, addresses: chunk })));
  target.addresses.push(...chunk.map(k => k.toBase58())); console.log(`  ${target.address.toBase58().slice(0, 6)}… +${chunk.length} (${target.addresses.length}/${MAX}) · ${sig}`);
}
console.log(`\n${tables.length} table(s), ${tables.reduce((a, t) => a + t.addresses.length, 0)} addresses total. Set on local + Render:\nSOLANA_ROUTER_ALT=${tables.map(t => t.address.toBase58()).join(',')}`);
