import type { WalletContextState } from '@solana/wallet-adapter-react'
import { connectError } from './walletFlow'
/** Sign a base64 legacy or versioned transaction with the connected wallet and return base64. */
export async function signBase64(wallet: WalletContextState, base64: string, versioned = false): Promise<string> {
  const { Transaction, VersionedTransaction } = await import('@solana/web3.js')
  if (!wallet.signTransaction) throw new Error('This wallet cannot sign transactions.')
  const bytes = Uint8Array.from(atob(base64), c => c.charCodeAt(0))
  if (versioned) { const tx = VersionedTransaction.deserialize(bytes); const signed = await wallet.signTransaction(tx); return btoa(String.fromCharCode(...signed.serialize())) }
  const tx = Transaction.from(bytes); const signed = await wallet.signTransaction(tx); return btoa(String.fromCharCode(...signed.serialize()))
}
export const friendlyError = (e: unknown) => { const m = String((e as Error)?.message || e || 'Something went wrong'); if (/blocked|malicious|unsafe/i.test(m)) return connectError(e); if (/user rejected|rejected the request|cancel/i.test(m)) return 'You cancelled in the wallet.'; if (/insufficient|0x1\b/.test(m)) return 'The wallet reported an insufficient balance. For a claim this is usually an asset Ember\'s vault is short of (it is topped up and your shares stay booked), else the SOL for a new token account (about 0.002 SOL per asset).'; return m.slice(0, 180) }
