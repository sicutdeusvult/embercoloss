// 🏭 ui.259 · The Paper Mill wallet: every coin on the module owns one EVM account on HyperEVM / HyperCore (its Papertrade account), and a
// second, throwaway session key the keeper trades with. Both are derived from the platform secret and the pool, exactly like Conviction's
// and Predict's coin wallets (solana/perp-jupiter.mjs, solana/predict.mjs): nothing new is stored, the platform key reproduces every
// coin's key, and `npm run mill -- keys <coin> --reveal` prints it for the operator. Pure given the secret.
// ui.260 adds a third kind, `gas`: the platform's own HyperEVM wallet that holds a little HYPE and tops up a coin's account before the one
// leg that needs gas (the bridge home). Pool 'platform', `npm run mill -- gas` prints it.
import { createHmac } from 'node:crypto';
import { privateKeyToAccount } from 'viem/accounts';

const hex = b => '0x' + Buffer.from(b).toString('hex');
export const KINDS = ['main', 'session', 'gas'];
export const GAS_POOL = 'platform';
/** The 32-byte secp256k1 private key of a coin's Papertrade account (`kind` 'main'), its session key ('session') or the platform gas wallet ('gas'). */
export function derivePaperKey(secret32, pool, kind = 'main') {
  if (!secret32 || secret32.length < 32) throw new Error('paper wallet: the platform secret is missing');
  if (!pool) throw new Error('paper wallet: a pool is needed');
  if (!KINDS.includes(kind)) throw new Error(`paper wallet: unknown kind ${kind}`);
  const tag = kind === 'session' ? `ember-paper-session:${pool}` : kind === 'gas' ? `ember-paper-gas:${pool}` : `ember-paper:${pool}`;
  for (let i = 0; i < 16; i++) { /* a valid secp256k1 scalar on the first try in practice; the loop is the formal guard */
    const seed = createHmac('sha512', secret32).update(i ? `${tag}#${i}` : tag).digest().subarray(0, 32);
    try { privateKeyToAccount(hex(seed)); return hex(seed); } catch { /* out of range: next */ }
  }
  throw new Error('paper wallet: no valid key (impossible)');
}
/** The viem account for a coin (main or session) or the platform gas wallet. */
export function derivePaperAccount(secret32, pool, kind = 'main') { return privateKeyToAccount(derivePaperKey(secret32, pool, kind)); }
/** Both accounts of a coin, addresses only (what the API and the coin page show). */
export function paperAddresses(secret32, pool) { return { main: derivePaperAccount(secret32, pool, 'main').address, session: derivePaperAccount(secret32, pool, 'session').address }; }
/** The platform gas wallet (HYPE on HyperEVM), address only. */
export function gasAddress(secret32) { return derivePaperAccount(secret32, GAS_POOL, 'gas').address; }

let masterSecretFn = null;
/** The platform secret as 32 bytes (the first half of the Solana keypair's secret key), resolved lazily so this module loads without one. */
export async function platformSecret32() {
  if (masterSecretFn) return masterSecretFn();
  const { platformKeypair } = await import('./dbc.mjs'); const kp = platformKeypair(); return Buffer.from(kp.secretKey.slice(0, 32));
}
export const _setSecretForTest = fn => { masterSecretFn = fn; };
/** The coin's accounts from the platform secret. */
export async function coinPaperAccount(pool, kind = 'main') { return derivePaperAccount(await platformSecret32(), pool, kind); }
export async function gasAccount() { return derivePaperAccount(await platformSecret32(), GAS_POOL, 'gas'); }
