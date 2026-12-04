import { createContext, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { useWallet } from '@solana/wallet-adapter-react'
import { setPrivySigner, X_WALLET_NAME } from '../solana/privyAdapter'
import { api } from '../lib/api'
import { config } from '../lib/config'
import { t } from '../lib/i18n'
import { ago, num, usd, NONE } from '../lib/format'
import { usePoll, useToast } from '../lib/hooks'
import { displayOf, parseSocial, providerLabel } from '../lib/social'
import { SocialLogo, SocialLogos } from './SocialLogo'

export interface XIdentity { provider?: string; handle: string; key?: string; display?: string; label?: string; name: string; avatar: string; url: string; aliases?: string[]; linked?: boolean }
export interface XEscrow { mint: string; ticker: string; decimals: number; raw: string; ui: number; since: number; rounds: number; coins: Record<string, string> }
interface XCtx { enabled: boolean; ready: boolean; authenticated: boolean; signerReady: boolean; identity: XIdentity | null; wallet: string; escrow: XEscrow[]; methods: string[]; linkError: string; login: () => void; logout: () => void; claim: (mint: string) => Promise<void>; refresh: () => void; exportKey: () => Promise<void>; fund: () => Promise<void>; token: () => Promise<string> }
const Ctx = createContext<XCtx>({ enabled: false, ready: true, authenticated: false, signerReady: false, identity: null, wallet: '', escrow: [], methods: ['twitter'], linkError: '', login: () => {}, logout: () => {}, claim: async () => {}, refresh: () => {}, exportKey: async () => {}, fund: async () => {}, token: async () => '' })
export const useX = () => useContext(Ctx)

/** Mounts Privy only when the server says it is configured; otherwise the site runs exactly as before. */
export function XProvider({ children }: { children: ReactNode }) {
  const cfg = usePoll(() => api.xConfig(), 600_000).data
  if (!cfg) return <>{children}</>
  if (!cfg.enabled || !cfg.appId || config.demo) return <>{children}</>
  return <PrivyMount appId={cfg.appId} clientId={cfg.clientId} methods={cfg.loginMethods?.length ? cfg.loginMethods : ['twitter']}>{children}</PrivyMount>
}

/** ui.140: the sign-in methods come from the server (PRIVY_LOGIN_METHODS); each must also be on in the Privy dashboard. */
function PrivyMount({ appId, clientId, methods, children }: { appId: string; clientId?: string; methods: string[]; children: ReactNode }) {
  const [mods, setMods] = useState<{ PrivyProvider: React.ComponentType<Record<string, unknown>>; usePrivy: () => Record<string, unknown>; useExportWallet: () => { exportWallet: (o?: { address?: string }) => Promise<void> }; useSignTransaction: () => { signTransaction: (a: { transaction: Uint8Array; address: string; chain: string }) => Promise<{ signedTransaction: Uint8Array }> }; useSignMessage: () => { signMessage: (a: { message: Uint8Array; address: string }) => Promise<{ signature: Uint8Array }> }; useWallets: () => { ready: boolean; wallets: Array<{ address: string }> }; useFundWallet: () => { fundWallet: (a: { address: string }) => Promise<void> }; useCreateWallet: () => { createWallet: () => Promise<unknown> }; defaultSolanaRpcsPlugin: () => unknown } | null>(null)
  useEffect(() => { let on = true; Promise.all([import('@privy-io/react-auth'), import('@privy-io/react-auth/solana')]).then(([a, s]) => { if (on) setMods({ PrivyProvider: a.PrivyProvider as unknown as React.ComponentType<Record<string, unknown>>, usePrivy: a.usePrivy as unknown as () => Record<string, unknown>, useExportWallet: s.useExportWallet as unknown as () => { exportWallet: (o?: { address?: string }) => Promise<void> }, useSignTransaction: s.useSignTransaction as unknown as () => { signTransaction: (a: { transaction: Uint8Array; address: string; chain: string }) => Promise<{ signedTransaction: Uint8Array }> }, useSignMessage: s.useSignMessage as unknown as () => { signMessage: (a: { message: Uint8Array; address: string }) => Promise<{ signature: Uint8Array }> }, useWallets: s.useWallets as unknown as () => { ready: boolean; wallets: Array<{ address: string }> }, useFundWallet: s.useFundWallet as unknown as () => { fundWallet: (a: { address: string }) => Promise<void> }, useCreateWallet: s.useCreateWallet as unknown as () => { createWallet: () => Promise<unknown> }, defaultSolanaRpcsPlugin: s.defaultSolanaRpcsPlugin as unknown as () => unknown }) }).catch(() => {}); return () => { on = false } }, [])
  if (!mods) return <>{children}</>
  const P = mods.PrivyProvider
  const dark = typeof document !== 'undefined' && document.documentElement.dataset.theme !== 'light'
  return <P appId={appId} clientId={clientId || undefined} config={{ loginMethods: methods, appearance: { theme: dark ? 'dark' : 'light', accentColor: '#f97354', walletChainType: 'solana-only', logo: `${location.origin}/og-banner.png`, showWalletLoginFirst: false }, embeddedWallets: { solana: { createOnLogin: 'all-users' }, ethereum: { createOnLogin: 'off' }, showWalletUIs: true }, plugins: [mods.defaultSolanaRpcsPlugin()] }}>
    <XBridge methods={methods} usePrivy={mods.usePrivy} useWallets={mods.useWallets} useFundWallet={mods.useFundWallet} useCreateWallet={mods.useCreateWallet} useExportWallet={mods.useExportWallet} useSignTransaction={mods.useSignTransaction} useSignMessage={mods.useSignMessage}>{children}</XBridge>
  </P>
}

/** Links the Privy session to the site: records @handle ↔ wallet on the server, connects the embedded wallet to the normal wallet flow. */
function XBridge({ methods, usePrivy, useExportWallet, useSignTransaction, useSignMessage, useWallets, useFundWallet, useCreateWallet, children }: { methods: string[]; usePrivy: () => Record<string, unknown>; useWallets: () => { ready: boolean; wallets: Array<{ address: string }> }; useFundWallet: () => { fundWallet: (a: { address: string }) => Promise<void> }; useCreateWallet: () => { createWallet: () => Promise<unknown> }; useExportWallet: () => { exportWallet: (o?: { address?: string }) => Promise<void> }; useSignTransaction: () => { signTransaction: (a: { transaction: Uint8Array; address: string; chain: string }) => Promise<{ signedTransaction: Uint8Array }> }; useSignMessage: () => { signMessage: (a: { message: Uint8Array; address: string }) => Promise<{ signature: Uint8Array }> }; children: ReactNode }) {
  const { exportWallet: exportRaw } = useExportWallet(); void useSignTransaction; void useSignMessage; const pw = useWallets(); const { fundWallet: fundRaw } = useFundWallet(); const { createWallet } = useCreateWallet(); const created = useRef(false); const exportWallet = async (address: string) => { try { await exportRaw(address ? { address } : undefined) } catch (e) { push({ kind: 'bad', text: String((e as Error)?.message || e) }) } }
  const p = usePrivy() as { ready: boolean; authenticated: boolean; user: { id?: string; twitter?: { username?: string } } | null; login: (o?: unknown) => void; logout: () => Promise<void>; getAccessToken: () => Promise<string | null> }
  const wa = useWallet(); const { push } = useToast()
  const [identity, setIdentity] = useState<XIdentity | null>(null); const [wallet, setWallet] = useState(''); const [escrow, setEscrow] = useState<XEscrow[]>([]); const linked = useRef(''); const [linkError, setLinkError] = useState('')
  const privyReady = pw.ready && pw.wallets.some(w => w.address === wallet) // Privy's client wallet must exist before it can sign
  // Privy auto-creates the embedded wallet on login (createOnLogin: 'all-users'), so we do NOT create one up front. A second createWallet() while Privy is already
  // making one throws "already exists / pending", which used to surface as "Could not create your X wallet" and then latch, wedging the button at "Finishing sign-in".
  // Manual create is only a FALLBACK: if after a grace period no wallet has appeared, try once, treat already/pending as success, and never latch on a transient error.
  useEffect(() => {
    if (!p.authenticated || !pw.ready) return
    if (pw.wallets.length) { created.current = false; return } // Privy delivered the wallet (new or previously generated); nothing to do
    const timer = setTimeout(() => {
      if (created.current || pw.wallets.length) return; created.current = true
      createWallet().then(() => { linked.current = ''; refresh().catch(() => {}) })
        .catch(e => { const msg = String((e as Error)?.message || e); created.current = false; if (!/exist|already|pending|progress|in ?flight/i.test(msg)) push({ kind: 'bad', text: t('Could not create your X wallet: {e}', { e: msg }) }) })
    }, 6000)
    return () => clearTimeout(timer)
  }, [p.authenticated, pw.ready, pw.wallets.length])
  const refresh = async () => { if (!p.authenticated) return; const token = await p.getAccessToken(); if (!token) return; const r = await api.xLink(token); setIdentity(r.identity); setWallet(r.wallet); setEscrow(r.escrow || []); setLinkError('') }
  const accounts = (p.user as { linkedAccounts?: unknown[] } | null)?.linkedAccounts?.length || 0
  useEffect(() => { if (!p.ready) return; if (!p.authenticated) { setIdentity(null); setWallet(''); setEscrow([]); setLinkError(''); linked.current = ''; return } const key = `${p.user?.id || p.user?.twitter?.username || 'x'}:${accounts}`; if (linked.current === key || identity) return; linked.current = key; let tries = 0; const go = (): void => { refresh().catch(e => { tries++; if (tries < 4) setTimeout(go, 2500); else { const msg = String((e as Error)?.message || e); setLinkError(msg); push({ kind: 'bad', text: msg }) } }) }; go() }, [p.ready, p.authenticated, p.user?.twitter?.username, accounts])
  // the X wallet becomes a real wallet in the site's wallet layer: signing goes through Privy; every flow just calls useWallet()
  useEffect(() => { const pwallet = pw.wallets.find(w => w.address === wallet) as unknown as { signTransaction: (i: { transaction: Uint8Array; chain?: string }) => Promise<{ signedTransaction: Uint8Array }>; signMessage: (i: { message: Uint8Array }) => Promise<{ signature: Uint8Array }> } | undefined
    if (!p.authenticated || !wallet || !privyReady || !pwallet) { setPrivySigner(null); return } setPrivySigner({ address: wallet, signTransaction: async bytes => (await pwallet.signTransaction({ transaction: bytes, chain: 'solana:mainnet' })).signedTransaction, signMessage: async message => (await pwallet.signMessage({ message })).signature }); if (!wa.connected) { try { wa.select(X_WALLET_NAME); setTimeout(() => wa.connect().catch(() => {}), 80) } catch {} } }, [p.authenticated, wallet, privyReady, pw.wallets.length, wa.connected])
  const claim = async (mint: string) => { const token = await p.getAccessToken(); if (!token) throw new Error(t('Sign in with X first')); const r = await api.xClaim({ accessToken: token, mint }); push({ kind: 'ok', text: t('Claimed {a} {s} ({v})', { a: num(r.amount, 4), s: r.ticker, v: usd(r.usd) }), href: config.explorer(r.signature), label: t('Solscan') }); await refresh() }
  const value = useMemo<XCtx>(() => ({ enabled: true, ready: p.ready, authenticated: p.authenticated, signerReady: privyReady, identity, wallet, escrow, linkError, token: async () => (await p.getAccessToken()) || '', methods, login: () => p.login({ loginMethods: methods }), logout: () => { setPrivySigner(null); p.logout().then(() => { try { wa.disconnect() } catch {} }) }, claim, refresh: () => { linked.current = ''; refresh().catch(e => push({ kind: 'bad', text: String((e as Error)?.message || e) })) }, exportKey: () => exportWallet(wallet), fund: async () => { try { await fundRaw({ address: wallet }) } catch (e) { push({ kind: 'bad', text: String((e as Error)?.message || e) }) } } }), [p.ready, p.authenticated, identity, wallet, escrow, privyReady, linkError])
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>
}

/** Header: "Sign in with X" or the signed-in chip. Renders nothing when X sign-in is not configured. */
export function XButton() {
  const x = useX(); const [open, setOpen] = useState(false); const { push } = useToast()
  if (!x.enabled) return null
  // ui.142: a link the server refused (an account with no social login it can read, a Privy API error) is said on the button instead of spinning forever; the click signs out so the person can try again
  if (x.linkError && !x.identity && x.authenticated) return <button type="button" className="btn btn-ghost xbtn bad" onClick={x.logout} title={`${x.linkError} · ${t('Click to sign out and try again')}`}><span>{t('Sign-in failed · sign out')}</span></button>
  if ((!x.identity || !x.signerReady) && x.authenticated) return <button type="button" className="btn btn-ghost xbtn" onClick={x.refresh} title={!x.identity ? t('Finishing sign-in, creating your X wallet') : t('Waiting for Privy to load your wallet for signing')}><span className="spin" /> <span>{t('Finishing sign-in…')}</span></button>
  const multi = x.methods.length > 1 || x.methods[0] !== 'twitter'
  if (!x.identity) return <button type="button" className="btn btn-ghost xbtn socials" onClick={x.login} title={multi ? t('Sign in with {m} to get a wallet, launch, and claim fees sent to your handle', { m: x.methods.map(providerLabel).join(', ') }) : t('Sign in with X to get a wallet, launch, and claim fees sent to your @handle')}>{multi ? <SocialLogos methods={x.methods} /> : <XLogo />} <span>{multi ? t('Socials') : t('Sign in with X')}</span></button>
  const pending = x.escrow.length
  return <span className="bellwrap"><button type="button" className="btn btn-ghost xchip" onClick={() => setOpen(o => !o)} title={providerLabel(x.identity.provider)}>{x.identity.avatar ? <img src={x.identity.avatar} alt="" /> : <SocialLogo provider={x.identity.provider} />}<SocialLogo provider={x.identity.provider} size={12} className="chip-mark" /><span>{displayOf(x.identity)}</span>{pending ? <i className="badge">{pending}</i> : null}</button>
    {open ? <div className="inbox card" role="dialog"><div className="ih"><b>{displayOf(x.identity)}{x.identity.aliases?.length ? <small className="muted"> · {x.identity.aliases.join(' · ')}</small> : null}</b><button type="button" className="btn btn-ghost" onClick={() => setOpen(false)} style={{ height: 28, padding: '0 10px' }}>✕</button></div>
      <Link to="/portfolio" className="ii" onClick={() => setOpen(false)}><span>{t('My portfolio & X fee claims')}</span>{pending ? <small className="muted">{t('{n} token(s) waiting to be claimed', { n: pending })}</small> : null}</Link>
      <a className="ii" href={x.identity.url} target="_blank" rel="noreferrer"><span>{x.identity.provider && x.identity.provider !== 'twitter' ? t('Open my {p} profile', { p: providerLabel(x.identity.provider) }) : t('Open my X profile')} ↗</span></a>
      <div className="ii" style={{ fontSize: 12, gap: 6 }}><span className="muted">{t('Your X wallet')} · {t('send SOL or tokens here')}</span><span className="mono" style={{ wordBreak: 'break-all', color: 'var(--ink)' }}>{x.wallet}</span><span className="hstack" style={{ gap: 6 }}><button type="button" className="btn btn-ghost" style={{ height: 28, padding: '0 10px' }} onClick={() => { void navigator.clipboard.writeText(x.wallet).then(() => push({ kind: 'info', text: t('Wallet address copied') })) }}>{t('Copy')}</button><a className="btn btn-ghost" style={{ height: 28, padding: '0 10px' }} href={`https://solscan.io/account/${x.wallet}`} target="_blank" rel="noreferrer">Solscan ↗</a></span></div>
      <button type="button" className="ii" style={{ background: 'none', border: 0, textAlign: 'left', cursor: 'pointer' }} onClick={() => { setOpen(false); void x.fund() }}><span>💳 {t('Add SOL to this wallet')}</span><small className="muted">{t('Card or transfer, via Privy. You need ~0.03 SOL to launch and a little for every trade.')}</small></button>
      <button type="button" className="ii" style={{ background: 'none', border: 0, textAlign: 'left', cursor: 'pointer' }} onClick={() => { setOpen(false); void x.exportKey() }}><span>🔑 {t('Export private key')}</span><small className="muted">{t('Shown by Privy on your device only. Import it into Phantom or Backpack if you want.')}</small></button>
      <button type="button" className="ii" style={{ background: 'none', border: 0, textAlign: 'left', cursor: 'pointer', color: 'var(--down)' }} onClick={() => { x.logout(); setOpen(false) }}>{t('Sign out')}</button></div> : null}
  </span>
}
export const XLogo = ({ size = 16 }: { size?: number }) => <img src="/x-logo.png" width={size} height={size} alt="X" className="xlogo" style={{ width: size, height: size, borderRadius: Math.round(size * 0.22) }} />

/** Creator chip: "@handle ↗" for coins launched by a wallet that signed in with X. */
export function CreatorX({ x, small }: { x?: XIdentity | null; small?: boolean }) {
  if (!x) return null
  return <a className={`xtag ${small ? 'sm' : ''} ${x.provider || 'twitter'}`} href={x.url} target="_blank" rel="noreferrer" onClick={e => e.stopPropagation()} title={t('Launched by {h} · signed in with {p}', { h: displayOf(x), p: providerLabel(x.provider) })}><SocialLogo provider={x.provider} size={small ? 12 : 14} />{x.avatar ? <img src={x.avatar} alt="" /> : null}{displayOf(x)}</a>
}

/** Coin page: who the creator side flows to - "@creator → @alice 60% · @bob 40%" or "wallet → @alice" - with identities when known. */
export function FeeFlow({ m }: { m: import('../lib/api').Market }) {
  const from = m.creatorX ? <CreatorX x={m.creatorX} small /> : <span className="mono">{m.creator ? `${m.creator.slice(0, 4)}…${m.creator.slice(-4)}` : t('creator')}</span>
  const splits = m.mode === 'split' && m.splits?.length ? m.splits : null
  if (!splits && !m.creatorX) return null
  return <div className="feeflow"><span className="ff-from">{from}</span><span className="ff-arrow">→</span>
    {splits ? splits.map(sp => <span key={sp.wallet} className={`ff-to ${sp.x && sp.x.linked === false ? 'held' : ''}`}>{sp.x ? <a className="xtag sm" href={sp.x.url} target="_blank" rel="noreferrer" onClick={e => e.stopPropagation()} title={sp.x.linked === false ? t('held for them until they sign in with {p}', { p: providerLabel(sp.x.provider) }) : sp.x.name}><SocialLogo provider={sp.x.provider} size={12} />{sp.x.avatar ? <img src={sp.x.avatar} alt="" /> : null}{displayOf(sp.x)}{sp.x.linked === false ? ' 🪪' : ''}</a> : <span className="mono">{sp.wallet.slice(0, 4)}…{sp.wallet.slice(-4)}</span>}<b>{sp.bps / 100}%</b></span>)
      : <span className="ff-to"><span className="muted">{t('the {mode} module', { mode: m.mode })}</span></span>}
  </div>
}
/** Portfolio: fees escrowed for the signed-in @handle, with claim buttons. */
export function XClaims() {
  const x = useX(); const { push } = useToast(); const [busy, setBusy] = useState('')
  if (!x.enabled) return null
  if (!x.identity && x.authenticated) return <div className="card" style={{ padding: 16, marginBottom: 18 }}><div style={{ fontWeight: 800, marginBottom: 4 }}><XLogo /> {t('X fee claims')}</div><div className="muted" style={{ fontSize: 13 }}><span className="spin" /> {t('Finishing sign-in. Your X wallet is being created. This takes a few seconds.')}</div><button type="button" className="btn btn-ghost" style={{ marginTop: 8 }} onClick={x.refresh}>{t('Retry')}</button></div>
  if (!x.identity) return <div className="card" style={{ padding: 16, marginBottom: 18 }}><div style={{ fontWeight: 800, marginBottom: 4 }}><XLogo /> {t('X fee claims')}</div><div className="muted" style={{ fontSize: 13, marginBottom: 10 }}>{t('Creators can send a share of their fees to any @handle. Sign in with X and anything sent to yours shows up here.')}</div><button type="button" className="btn btn-cta" onClick={x.login}>{t('Sign in with X')}</button></div>
  return <div className="card" style={{ padding: 16, marginBottom: 18 }}>
    <div style={{ fontWeight: 800, marginBottom: 4 }}><XLogo /> {t('X fee claims')} · {displayOf(x.identity)}</div>
    {x.escrow.length ? x.escrow.map(e => <div key={e.mint} className="row" style={{ alignItems: 'center' }}><span>{num(e.ui, 4)} {e.ticker} <small className="muted">· {t('{n} rounds from {c}', { n: e.rounds, c: Object.keys(e.coins || {}).join(', ') || NONE })} · {t('since')} {ago(e.since)} {t('ago')}</small></span><button type="button" className="btn btn-cta" style={{ height: 32, padding: '0 12px' }} disabled={busy === e.mint} onClick={async () => { setBusy(e.mint); try { await x.claim(e.mint) } catch (err) { push({ kind: 'bad', text: String((err as Error)?.message || err) }) } finally { setBusy('') } }}>{busy === e.mint ? t('Claiming…') : t('Claim')}</button></div>) : <div className="muted" style={{ fontSize: 13 }}>{t('Nothing waiting. Fee shares sent to @{h} land here the moment a creator routes them to you.', { h: x.identity.handle })}</div>}
    <div className="fine" style={{ marginTop: 8 }}>{t('Claims are paid by the platform wallet to your X wallet ({w}) and announced in the live feed.', { w: `${x.wallet.slice(0, 4)}…${x.wallet.slice(-4)}` })}</div>
  </div>
}

/** Under a split recipient field: is this @handle already on Ember (paid instantly) or will their share wait in escrow? */
export function XHandleHint({ value }: { value: string }) {
  const ps = parseSocial(value || '') || (/^[a-z0-9_]{1,15}$/i.test(value || '') ? parseSocial('@' + value) : null); const h = ps?.key || ''
  const r = usePoll(() => (h ? api.xResolve(h) : Promise.resolve(null)), 30_000, [h], Boolean(h)).data
  if (!h || !r || !ps) return null
  return <div className="fine" style={{ marginTop: 4 }}>{r.linked ? <>✅ {t('{h} is on Ember and gets paid straight to their wallet every round.', { h: ps.display })}</> : <>🪪 {t('{h} has not signed in with {p} yet. Their share is held for them until they do, then it shows in their portfolio to claim.', { h: ps.display, p: ps.label })}</>}</div>
}
/** "Share on X" - opens a pre-filled post; the coin page carries the Ember banner / coin image as its preview. */
export function ShareOnX({ text, url, small }: { text: string; url: string; small?: boolean }) {
  const href = `https://x.com/intent/post?text=${encodeURIComponent(text)}&url=${encodeURIComponent(url)}`
  return <a className={`btn ${small ? 'btn-ghost' : 'btn-ink'} sharex`} href={href} target="_blank" rel="noreferrer" style={small ? { height: 32, padding: '0 12px' } : undefined}><XLogo /> {t('Share on X')}</a>
}
