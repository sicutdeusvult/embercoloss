// The X wallet (Privy embedded Solana wallet) as a wallet-adapter wallet. Every flow on the site talks to `useWallet()` -
// launches, trades, votes, claims - so once this adapter is connected, the X wallet works everywhere without special cases.
// Signing is delegated to Privy's hooks (set by XBridge); the private key never leaves Privy's iframe.
import { BaseMessageSignerWalletAdapter, WalletNotConnectedError, WalletNotReadyError, WalletReadyState, type WalletName } from '@solana/wallet-adapter-base'
import { PublicKey, Transaction, VersionedTransaction } from '@solana/web3.js'

export interface PrivySigner { address: string; signTransaction: (bytes: Uint8Array) => Promise<Uint8Array>; signMessage: (message: Uint8Array) => Promise<Uint8Array> }
let signer: PrivySigner | null = null
const listeners = new Set<() => void>()
export function setPrivySigner(s: PrivySigner | null) { signer = s; listeners.forEach(f => f()) }
export const hasPrivySigner = () => Boolean(signer)
export const X_WALLET_NAME = 'X wallet' as WalletName<'X wallet'>

export class PrivyXAdapter extends BaseMessageSignerWalletAdapter {
  name = X_WALLET_NAME
  url = 'https://privy.io'
  icon = 'data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCAyNCAyNCI+PHJlY3Qgd2lkdGg9IjI0IiBoZWlnaHQ9IjI0IiByeD0iNiIgZmlsbD0iIzAwMCIvPjxwYXRoIGZpbGw9IiNmZmYiIGQ9Ik0xNi45IDVoMi40bC01LjIgNkwyMCAxOWgtNC44bC0zLjctNC45TDcuMiAxOUg0LjhsNS42LTYuNEw0LjQgNWg0LjlsMy40IDQuNXoiLz48L3N2Zz4='
  supportedTransactionVersions = new Set(['legacy', 0] as const)
  private _pk: PublicKey | null = null
  private _connecting = false
  constructor() {
    super()
    listeners.add(() => { this.emit('readyStateChange', this.readyState); if (!signer && this._pk) { this._pk = null; this.emit('disconnect') } })
  }
  get publicKey() { return this._pk }
  get connecting() { return this._connecting }
  get readyState() { return signer ? WalletReadyState.Installed : WalletReadyState.NotDetected }
  async connect(): Promise<void> {
    if (this._pk || this._connecting) return
    if (!signer) throw new WalletNotReadyError('Sign in with X first')
    this._connecting = true
    try { this._pk = new PublicKey(signer.address); this.emit('connect', this._pk) } finally { this._connecting = false }
  }
  async disconnect(): Promise<void> { this._pk = null; this.emit('disconnect') }
  async signTransaction<T extends Transaction | VersionedTransaction>(tx: T): Promise<T> {
    if (!signer || !this._pk) throw new WalletNotConnectedError()
    const bytes = tx instanceof VersionedTransaction ? tx.serialize() : new Uint8Array(tx.serialize({ requireAllSignatures: false, verifySignatures: false }))
    const signed = await signer.signTransaction(bytes)
    return (tx instanceof VersionedTransaction ? VersionedTransaction.deserialize(signed) : Transaction.from(signed)) as T
  }
  async signMessage(message: Uint8Array): Promise<Uint8Array> {
    if (!signer || !this._pk) throw new WalletNotConnectedError()
    return signer.signMessage(message)
  }
}
export const privyXAdapter = new PrivyXAdapter()
