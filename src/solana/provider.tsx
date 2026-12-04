import { useMemo, type ReactNode } from 'react'
import { Buffer } from 'buffer'
import { ConnectionProvider, WalletProvider } from '@solana/wallet-adapter-react'
import { SolflareWalletAdapter } from '@solana/wallet-adapter-solflare'
import { privyXAdapter } from './privyAdapter'
import { config } from '../lib/config'
if (typeof window !== 'undefined' && !(window as unknown as { Buffer?: unknown }).Buffer) (window as unknown as { Buffer: typeof Buffer }).Buffer = Buffer

/** RPC goes through the server proxy; wallet-standard wallets (Backpack, Jupiter, …) register themselves. */
export function SolanaProvider({ children }: { children: ReactNode }) {
  const endpoint = useMemo(() => new URL(config.solanaRpcUrl, window.location.origin).toString(), [])
  const wallets = useMemo(() => [new SolflareWalletAdapter(), privyXAdapter], []) // Phantom/Backpack/OKX register as Standard Wallets automatically; the X wallet is our Privy bridge
  return <ConnectionProvider endpoint={endpoint}><WalletProvider wallets={wallets} autoConnect onError={() => undefined}>{children}</WalletProvider></ConnectionProvider>
}
