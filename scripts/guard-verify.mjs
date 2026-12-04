// Verify the Curve Guard program (ui.168): is SOLANA_CURVE_GUARD_PROGRAM an executable program on this cluster, and, for a mint,
// what guard record it carries and whether its extra-account-meta list is byte for byte what the program is expected to write.
//   npm run guard:verify                      # the program only
//   npm run guard:verify -- <mint>            # plus one coin's guard: cap, armed (hook still on the mint) or lifted
// Read-only. Nothing is sent, nothing is signed.
import { loadProjectEnv } from './load-env.mjs';
loadProjectEnv(['.env.deploy', '.env']);
import { PublicKey } from '@solana/web3.js';
const G = await import('../solana/guard.mjs'); const { solanaConnection } = await import('../solana/dbc.mjs');
const mintArg = process.argv.slice(2).find(a => !a.startsWith('--'));
if (!G.GUARD.enabled) { console.log('SOLANA_CURVE_GUARD_PROGRAM is not set: the Curve Guard add-on is off (the launch form hides the card). Deploy programs/curve-guard and set it.'); process.exit(0); }
const conn = solanaConnection(); const info = await conn.getAccountInfo(G.GUARD.programKey);
console.log(`program ${G.GUARD.program}: ${!info ? 'NOT FOUND on this cluster' : info.executable ? 'executable' : 'exists but is not executable'}${info ? ` · owner ${info.owner.toBase58()}` : ''}`);
if (!mintArg) process.exit(info?.executable ? 0 : 1);
const mint = new PublicKey(mintArg); const [guard] = G.guardPda(mint); const metas = G.extraMetasPda(mint);
const [gi, mi, ei] = await conn.getMultipleAccountsInfo([guard, mint, metas]);
console.log(`mint ${mint.toBase58()}: ${mi ? mi.owner.toBase58() === 'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb' ? 'Token-2022' : 'not Token-2022 (' + mi.owner.toBase58() + ')' : 'not found'}`);
const st = await G.guardStateOf(mint, { connection: conn, maxAgeMs: 0 });
console.log(`guard ${guard.toBase58()}: ${gi ? `version ${gi.data[0]} · cap ${Number(st?.maxRaw || 0) / 1e6} tokens (${st?.maxBps} bps) · ${st?.armed ? 'ARMED (the mint still points at the guard)' : 'lifted (the completing swap revoked the hook)'}` : 'no record (not a guard coin)'}`);
if (ei) { const same = Buffer.compare(ei.data, G.expectedExtraMetasData()) === 0; console.log(`extra-account-metas ${metas.toBase58()}: ${ei.data.length} bytes · ${same ? 'identical to what the program writes' : 'DIFFERENT from the expected list (check the deployed program)'}`); if (!same) process.exit(1); }
else console.log(`extra-account-metas ${metas.toBase58()}: not found`);
