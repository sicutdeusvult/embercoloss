import { CHAINS, rewritePath } from './chain'
type Runtime = { siteName?: string; demo?: boolean; configured?: boolean; release?: string; walletNotice?: string; si?: boolean; poly?: 'live' | 'off' }
const raw = typeof window !== 'undefined' ? (window as Window & { __EMBER_RUNTIME__?: Runtime | string }).__EMBER_RUNTIME__ : undefined
const runtime: Runtime = raw && typeof raw === 'object' ? raw : {}
const backend = (import.meta.env.VITE_BACKEND_URL as string | undefined)?.replace(/\/+$/, '') || ''
export const config = {
  siteName: runtime.siteName || 'Ember',
  demo: Boolean(runtime.demo),
  configured: runtime.configured !== false,
  release: runtime.release || 'dev',
  /** A line the operator shows in the wallet modal (WALLET_NOTICE on the server), e.g. while a wallet's domain review is pending. */
  walletNotice: String(runtime.walletNotice || '').slice(0, 300),
  backend,
  /* ⟐ ui.227 → 🔵 ui.330: embercurve.si serves the same app with si=true; the front door opens straight into POLY */
  si: Boolean(runtime.si) || (typeof window !== 'undefined' && (/(^|\.)embercurve\.si$/.test(window.location.hostname) || (() => { try { if (new URLSearchParams(window.location.search).get('si') === '1') { sessionStorage.setItem('ember-si-preview', '1'); return true } return sessionStorage.getItem('ember-si-preview') === '1' } catch { return false } })())),
  /* 🔵 ui.330: 'live' when the server has a mind for POLY (a key or the rehearsal mock); 'off' shows the page with the desk and a resting chat */
  poly: (runtime.poly === 'off' ? 'off' : 'live') as 'live' | 'off',
  solanaRpcUrl: `${backend}/api/solana/rpc`,
  /* Every link goes to Solscan: one chain since ui.332. */
  explorer: (sig: string) => CHAINS.solana.explorerTx(sig),
  explorerAccount: (a: string) => CHAINS.solana.explorerAccount(a),
}
export const apiUrl = (path: string) => `${backend}${rewritePath(path)}`
