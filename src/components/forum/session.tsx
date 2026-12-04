// 🔥 Campfire session: the connected wallet signs one challenge (a plain message, no transaction), the server answers with a 30-day token,
// and the token is kept per wallet in localStorage. Changing wallets swaps the session; disconnecting keeps the token for next time.
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useWallet } from '@solana/wallet-adapter-react'
import { t } from '../../lib/i18n'
import { useToast } from '../../lib/hooks'
import { forumApi, savedToken, saveToken, setForumToken, type ForumMe } from '../../lib/forum'

interface Session { wallet: string; connected: boolean; token: string; me: ForumMe | null; loading: boolean; signing: boolean; signIn: () => Promise<boolean>; signOut: () => void; refresh: () => Promise<void>; canSign: boolean }
const Ctx = createContext<Session>({ wallet: '', connected: false, token: '', me: null, loading: false, signing: false, signIn: async () => false, signOut: () => {}, refresh: async () => {}, canSign: false })
export const useForumSession = () => useContext(Ctx)
export function ForumSessionProvider({ children }: { children: ReactNode }) {
  const wallet = useWallet(); const { push } = useToast(); const w = wallet.publicKey?.toBase58() || ''
  const [token, setToken] = useState(''); const [me, setMe] = useState<ForumMe | null>(null); const [loading, setLoading] = useState(false); const [signing, setSigning] = useState(false); const gen = useRef(0)
  const apply = useCallback((tk: string) => { setForumToken(tk); setToken(tk) }, [])
  const refresh = useCallback(async () => { if (!token) { setMe(null); return } const my = ++gen.current; setLoading(true); try { const r = await forumApi.me(); if (my !== gen.current) return; if (!r.signedIn) { apply(''); saveToken(w, ''); setMe(null) } else setMe(r) } catch { /* keep what we had */ } finally { if (my === gen.current) setLoading(false) } }, [token, w, apply])
  useEffect(() => { const saved = savedToken(w); apply(saved); if (!saved) setMe(null) }, [w, apply])
  useEffect(() => { void refresh() }, [refresh])
  const signIn = useCallback(async () => {
    if (!w || !wallet.signMessage) { push({ kind: 'info', text: t('Connect a wallet that can sign messages first.') }); return false }
    setSigning(true)
    try { const ch = await forumApi.challenge(w); const sig = await wallet.signMessage(new TextEncoder().encode(ch.message)); const { default: bs58 } = await import('bs58'); const r = await forumApi.verify(w, ch.message, bs58.encode(sig)); saveToken(w, r.token); apply(r.token); setMe(r.me); push({ kind: 'ok', text: t('Welcome to the campfire, {name}.', { name: r.me.profile?.name || `${w.slice(0, 4)}…${w.slice(-4)}` }) }); return true }
    catch (e) { const m = String((e as Error)?.message || e); push({ kind: 'bad', text: /reject|cancel/i.test(m) ? t('You cancelled in the wallet.') : m }); return false }
    finally { setSigning(false) }
  }, [w, wallet, push, apply])
  const signOut = useCallback(() => { void forumApi.logout().catch(() => {}); saveToken(w, ''); apply(''); setMe(null) }, [w, apply])
  const value = useMemo<Session>(() => ({ wallet: w, connected: Boolean(w), token, me: token ? me : null, loading, signing, signIn, signOut, refresh, canSign: Boolean(wallet.signMessage) }), [w, token, me, loading, signing, signIn, signOut, refresh, wallet.signMessage])
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>
}
