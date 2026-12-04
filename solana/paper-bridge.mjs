// 🏭 ui.260 · USDC between Solana and the Paper Mill's accounts, with Circle's own SDK (CCTP v2).
//   In:  ONE Solana transaction. The platform wallet burns USDC with the `cctp-forward` hook that names the coin's Papertrade deposit address on
//        HyperCore (spot); the mint recipient is Circle's CctpForwarder on HyperEVM, Circle's forwarding service submits the mint and the forwarder
//        credits HyperCore. No EVM transaction, no HYPE, no key on the far side: the same path the Papertrade app itself uses for deposits from
//        other chains. Circle keeps `maxFee` (its forwarding fee, about 0.25 USDC in October 2026, plus the fast-transfer fee).
//   Out: the account's USDC on HyperEVM (where Papertrade's `hyperevm` withdrawal route leaves it) burns back to Solana through the kit's full
//        flow; the coin's own key signs on HyperEVM (HYPE for gas, topped up from the platform gas wallet) and the platform wallet receives.
// The SDK is imported lazily: the server, the suite and the smoke never need it; the keeper and the rehearsal do.
import bs58 from 'bs58';
import { CCTP, PT, forwardHookData, pad32, toUsdc6, HYPEREVM_CHAIN } from './papertrade.mjs';

const PENDING = ['pending']; const DONE = ['success'];
async function kit() {
  const [bk, sol, solNext, evm] = await Promise.all([import('@circle-fin/bridge-kit'), import('@circle-fin/adapter-solana'), import('@circle-fin/adapter-solana/next'), import('@circle-fin/adapter-viem-v2')]);
  return { BridgeKit: bk.BridgeKit, Solana: bk.Solana, HyperEVM: bk.HyperEVM, createSolanaAdapterFromPrivateKey: sol.createSolanaAdapterFromPrivateKey, createSolanaActionAdapter: solNext.createSolanaAdapterFromPrivateKey, createViemAdapterFromPrivateKey: evm.createViemAdapterFromPrivateKey };
}
const sleep = ms => new Promise(r => setTimeout(r, ms));
/** The platform's RPC has no websocket (its wss answers HTTP 200), and the adapter confirms a transaction with `connection.confirmTransaction`, which
 *  waits on a signature subscription: the second live rehearsal burned $50 that landed on the venue while the script timed out ("block height
 *  exceeded"). This wraps a Connection so `confirmTransaction` polls `getSignatureStatuses` over HTTP instead, with the same expiry rule; every
 *  other call goes to the real connection untouched (the pool's fetch, the emergency guard). Pure given the connection. */
export function pollingConnection(real, { intervalMs = 1500, log = () => {} } = {}) {
  const confirm = async (strategy, commitment = 'confirmed') => {
    const signature = typeof strategy === 'string' ? strategy : strategy?.signature; const lastValid = typeof strategy === 'object' && strategy?.lastValidBlockHeight !== undefined ? Number(strategy.lastValidBlockHeight) : null;
    if (!signature) throw new Error('confirmTransaction: no signature');
    for (let i = 0; ; i++) {
      const res = await real.getSignatureStatuses([signature], { searchTransactionHistory: i % 4 === 3 }); const st = res?.value?.[0] || null;
      if (st) { if (st.err) return { context: { slot: st.slot }, value: { err: st.err } }; const c = st.confirmationStatus; if (c === 'finalized' || (commitment !== 'finalized' && c === 'confirmed') || commitment === 'processed') { if (i) log(`  confirmed ${signature.slice(0, 12)}… after ${i} polls`); return { context: { slot: st.slot }, value: { err: null } }; } }
      if (lastValid !== null && i % 2 === 1) { const h = await real.getBlockHeight('confirmed'); if (h > lastValid) { const e = new Error(`Transaction expired: block height exceeded (${signature})`); e.signature = signature; throw e; } }
      await sleep(intervalMs);
    }
  };
  return new Proxy(real, { get(t, p) { if (p === 'confirmTransaction') return confirm; const v = Reflect.get(t, p); return typeof v === 'function' ? v.bind(t) : v; } });
}
/** The kit's own adapter shape (what `BridgeKit.bridge` takes) for the full flows home. */
const solAdapter = (K, solanaKeypair, connection, log) => K.createSolanaAdapterFromPrivateKey({ privateKey: bs58.encode(Buffer.from(solanaKeypair.secretKey)), ...(connection ? { connection: pollingConnection(connection, { log }) } : {}) });
/** The adapter with `.action(...)` (the package's `/next` entry; the main entry's adapter has no `action`, which is what the first live rehearsal hit) for the one hooked burn. */
const solActions = (K, solanaKeypair, connection, log) => K.createSolanaActionAdapter({ privateKey: bs58.encode(Buffer.from(solanaKeypair.secretKey)), ...(connection ? { connection: pollingConnection(connection, { log }) } : {}) });
/** The result of a kit flow reduced to what the lane stores. Pure. */
export function summarize(result) {
  const steps = (result?.steps || []).map(s => ({ name: s.name, state: s.state, txHash: s.txHash || '', forwarded: Boolean(s.forwarded) }));
  const burn = steps.find(s => /burn|deposit/i.test(s.name)) || steps[0] || null;
  return { state: result?.state || 'error', amount: String(result?.amount ?? ''), txHash: burn?.txHash || '', steps, pending: PENDING.includes(result?.state), done: DONE.includes(result?.state) };
}
/** What one hooked deposit sends: the burn's arguments, so the probe can print them and the suite can check them without the SDK. Pure. */
export const DEFAULT_MAX_FEE_USD = 0.35;
export function depositBurnArgs({ recipient, amountUsd, maxFeeUsd = DEFAULT_MAX_FEE_USD }) {
  const amount = toUsdc6(amountUsd); const maxFee = toUsdc6(maxFeeUsd); if (amount <= maxFee) throw new Error(`bridge: $${amountUsd} does not cover Circle's ${maxFeeUsd} USDC fee`);
  return { amount, maxFee, mintRecipient: pad32(CCTP.forwarder), destinationCaller: pad32(CCTP.forwarder), minFinalityThreshold: CCTP.fastFinality, destinationDomain: CCTP.hyperEvmDomain, hookData: forwardHookData(recipient, CCTP.spotDex), receiveUsd: Number(amount - maxFee) / 1e6 };
}
/** Solana (the platform wallet) → the coin's deposit address on HyperCore, one burn. Resolves when the Solana transaction is confirmed; Circle does the rest. */
export async function solanaToHyperCore({ solanaKeypair, recipient, amountUsd, maxFeeUsd, connection = null, log = () => {} }) {
  const K = await kit(); const sol = solActions(K, solanaKeypair, connection, log); const args = depositBurnArgs({ recipient, amountUsd, maxFeeUsd });
  if (typeof sol.action !== 'function') throw new Error('bridge: the Solana adapter has no action(): @circle-fin/adapter-solana/next is needed');
  log(`bridge · burn $${amountUsd} on Solana → HyperCore ${recipient} (fee ${Number(args.maxFee) / 1e6} USDC)`);
  const r = await sol.action('cctp.v2.depositForBurnWithHook', { amount: args.amount, mintRecipient: args.mintRecipient, destinationCaller: args.destinationCaller, maxFee: args.maxFee, minFinalityThreshold: args.minFinalityThreshold, toChain: K.HyperEVM, hookData: args.hookData }, { chain: K.Solana, address: solanaKeypair.publicKey.toBase58() });
  const c = r?.wait ? await r.wait() : { success: true }; if (c && c.success === false) throw new Error(`bridge: the Solana burn failed (${r?.txId || 'no tx'})`);
  return { txHash: r?.txId || '', state: 'pending', feeUsd: Number(args.maxFee) / 1e6, receiveUsd: args.receiveUsd, hookData: args.hookData };
}
/** HyperEVM (the coin's wallet, pays HYPE for the burn) → Solana, minted to the platform wallet's USDC account; the platform signs the receive. */
export async function hyperEvmToSolana({ evmPrivateKey, solanaKeypair, amountUsd, connection = null, speed = 'FAST', log = () => {} }) {
  const K = await kit(); const bridge = new K.BridgeKit(); const sol = solAdapter(K, solanaKeypair, connection, log); const evm = K.createViemAdapterFromPrivateKey({ privateKey: evmPrivateKey });
  const evmAddress = (await import('viem/accounts')).privateKeyToAccount(evmPrivateKey).address; /* the adapter's getAddress wants an operation context; the key says it directly */
  bridge.on('*', p => log(`bridge · ${p?.action || p?.name || 'step'}`));
  log(`bridge · ${evmAddress} (HyperEVM) → ${solanaKeypair.publicKey.toBase58()} (Solana) $${amountUsd}`);
  const result = await bridge.bridge({ from: { adapter: evm, chain: K.HyperEVM }, to: { adapter: sol, chain: K.Solana }, amount: String(amountUsd), config: { transferSpeed: speed } }); /* the kit's own params are from/to, and a private-key adapter resolves its own address (giving one is refused) */
  return { raw: result, ...summarize(result) };
}
/** HYPE from one HyperEVM wallet to another (the platform gas wallet topping up a coin's account). Returns the hash once mined. */
export async function sendHype({ fromPrivateKey, to, hype, rpc = PT.rpc }) {
  const { createWalletClient, createPublicClient, http, parseEther } = await import('viem'); const { privateKeyToAccount } = await import('viem/accounts');
  const account = privateKeyToAccount(fromPrivateKey); const wallet = createWalletClient({ account, chain: HYPEREVM_CHAIN, transport: http(rpc) }); const pub = createPublicClient({ chain: HYPEREVM_CHAIN, transport: http(rpc) });
  const hash = await wallet.sendTransaction({ to, value: parseEther(String(hype)) }); const rcpt = await pub.waitForTransactionReceipt({ hash }); if (rcpt.status !== 'success') throw new Error(`gas top-up reverted (${hash})`); return hash;
}
/** 🧹 ui.304: an ERC-20 transfer on HyperEVM from one of our wallets (the $PAPER or USDC a sweep sends on). Returns the hash once mined. */
export async function sendErc20({ fromPrivateKey, token, to, amountRaw, rpc = PT.rpc }) {
  const { createWalletClient, createPublicClient, http } = await import('viem'); const { privateKeyToAccount } = await import('viem/accounts');
  const abi = [{ type: 'function', name: 'transfer', stateMutability: 'nonpayable', inputs: [{ name: 'to', type: 'address' }, { name: 'amount', type: 'uint256' }], outputs: [{ type: 'bool' }] }];
  const account = privateKeyToAccount(fromPrivateKey); const wallet = createWalletClient({ account, chain: HYPEREVM_CHAIN, transport: http(rpc) }); const pub = createPublicClient({ chain: HYPEREVM_CHAIN, transport: http(rpc) });
  const hash = await wallet.writeContract({ address: token, abi, functionName: 'transfer', args: [to, BigInt(amountRaw)] }); const rcpt = await pub.waitForTransactionReceipt({ hash }); if (rcpt.status !== 'success') throw new Error(`transfer reverted (${hash})`); return hash;
}
