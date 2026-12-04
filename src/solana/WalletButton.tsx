import { useEffect, useRef, useState } from 'react'
import { useX } from '../components/X'
import { SocialLogos } from '../components/SocialLogo'
import { providerLabel } from '../lib/social'
import { t } from '../lib/i18n'
import { createPortal } from 'react-dom'
import { useWallet } from '@solana/wallet-adapter-react'
import { WalletReadyState } from '@solana/wallet-adapter-base'
import { short } from '../lib/format'
import { useModalBehaviour, useToast } from '../lib/hooks'
import { KNOWN, MWA_NAME, connectError, listWallets, pendingAction, rowHint, type Ready } from './walletFlow'
import { config } from '../lib/config'

const ua = () => (typeof navigator !== 'undefined' ? navigator.userAgent : '')
const readyName = (s: WalletReadyState): Ready => (s === WalletReadyState.Installed ? 'Installed' : s === WalletReadyState.Loadable ? 'Loadable' : s === WalletReadyState.NotDetected ? 'NotDetected' : 'Unsupported')
export function WalletButton({ className = 'btn btn-cta wallet-btn', label = 'Connect wallet' }: { className?: string; label?: string }) {
  const { wallets, select, connect, disconnect, connected, publicKey, wallet, connecting } = useWallet()
  const x = useX(); const { push } = useToast()
  const [pending, setPending] = useState<{ name: string; since: number } | null>(null)
  const [open, setOpen] = useState(false); const [error, setError] = useState('')
  const [tick, setTick] = useState(0); const busyRef = useRef(false); const picked = useRef(0) /* when the visitor last chose a wallet here: a connection that lands within ten minutes of it gets a toast */
  useModalBehaviour(open, () => setOpen(false))
  const dropSession = () => { try { select(null) } catch { /* nothing selected */ } } /* forget the selection (a disconnect that the wallet did not confirm) */
  useEffect(() => { if (connected && publicKey) { setOpen(false); setPending(null); setError(''); if (picked.current && Date.now() - picked.current < 10 * 60_000) { picked.current = 0; push({ kind: 'ok', text: t('Wallet connected · {w}', { w: short(publicKey.toBase58()) }) }) } } }, [connected, publicKey, push]) /* ui.300: the connection is announced, so a slow approval in the wallet is never mistaken for nothing */
  // While a pick is pending, look again every half second: the provider applies a selection a render later, may run its own
  // auto-connect first, and may drop the selection instead; the button connects exactly once and never stays stuck.
  useEffect(() => { if (!pending) return; const id = window.setInterval(() => setTick(n => n + 1), 500); return () => window.clearInterval(id) }, [pending])
  useEffect(() => {
    if (!pending) return
    const a = pendingAction({ pending: pending.name, since: pending.since, selected: wallet?.adapter.name ?? null, connecting, connected, now: Date.now() })
    if (a === 'wait') return
    if (a === 'done') { setPending(null); return }
    if (a === 'dropped') { setPending(null); if (!connected) setError(t('The wallet let go of the connection. Pick it again, and answer the prompt in the wallet.')); return }
    if (a === 'timeout') { setPending(null); setError(t('The wallet has not answered yet. Finish the prompt in the wallet window and this page will pick it up; or choose a wallet again.')); return } /* ui.300: the selection is KEPT, so a late approval still lands here */
    if (busyRef.current) return /* our connect is in flight: the ticks above only watch for it to finish, drop, or time out */
    busyRef.current = true
    void connect().catch(e => setError(connectError(e))).finally(() => { busyRef.current = false; setPending(p => (p && p.name === pending.name && p.since === pending.since ? null : p)) })
  }, [pending, wallet, connecting, connected, connect, tick])
  if (connected && publicKey) return <button type="button" className={className.replace('btn-cta', 'btn-ghost')} data-wallet="connected" onClick={() => void disconnect().catch(() => { dropSession(); push({ kind: 'bad', text: t('The wallet did not confirm the disconnect; this page forgot it anyway. Reconnect any time.') }) })} title={t('Disconnect')}>{wallet?.adapter.icon ? <img className="wicon" src={wallet.adapter.icon} alt="" width={18} height={18} /> : null}<span className="trunc">{short(publicKey.toBase58())}</span></button>
  const list = listWallets(wallets.map(w => ({ name: w.adapter.name, readyState: readyName(w.readyState) })), ua())
  const iconOf = (name: string) => wallets.find(w => w.adapter.name === name)?.adapter.icon
  const pick = (name: string) => { setError(''); picked.current = Date.now(); try { setPending({ name, since: Date.now() }); select(name as never) } catch (e) { setPending(null); setError(connectError(e)) } }
  const busy = Boolean(pending) /* ui.300: the button follows OUR pending pick, never the provider's connecting flag alone, so it cannot stay disabled behind a wallet that never answers */
  const modal = open ? createPortal(<div className="wmodal-back" onClick={() => setOpen(false)} role="presentation">
    <div className="wmodal" role="dialog" aria-modal="true" tabIndex={-1} aria-label={t('Connect a Solana wallet')} onClick={e => e.stopPropagation()}>
      <button type="button" className="wclose" onClick={() => setOpen(false)} aria-label={t('Close')}>×</button>
      <h3>{t('Connect a wallet')}</h3><p>{t('Phantom, Backpack, Solflare, or any wallet that supports the Solana wallet standard. On mobile, open this page inside your wallet\'s browser.')}</p>
      {config.walletNotice ? <div className="note" style={{ marginBottom: 10 }} data-wallet-notice>{config.walletNotice}</div> : null}
      {/* ui.300: the sign-in is a ROW in the wallets' own style (it used to be a white block whose hint wrapped under the label on phones) */}
      {x.enabled && !x.identity ? <div className="wlist wsocial"><button type="button" data-wallet-row="social" onClick={() => { setOpen(false); x.login() }}><span className="wrow-logos"><SocialLogos methods={x.methods} size={x.methods.length > 1 ? 18 : 24} /></span><span><b>{x.methods.length > 1 || x.methods[0] !== 'twitter' ? t('Sign in with {m}', { m: x.methods.map(providerLabel).join(' / ') }) : t('Sign in with X')}</b><small>{t('no wallet needed · a wallet is made for you')}</small></span><em>{t('Sign in')}</em></button></div> : null}
      {list.rows.length ? <div className="wlist">{list.rows.map(w => <button type="button" key={w.name} data-wallet-row={w.name} onClick={() => void pick(w.name)} disabled={busy}><img src={iconOf(w.name)} alt="" /><span><b>{w.name === MWA_NAME ? t('Wallet app on this phone') : w.name}</b><small>{t(rowHint(w.kind))}</small></span><em>{busy && (pending?.name === w.name || wallet?.adapter.name === w.name) ? t('Connecting…') : t('Connect')}</em></button>)}</div> : <div className="note">{t('No Solana wallet detected in this browser.')}</div>}
      {list.deepLinks ? <div className="wmissing" data-wallet-deeplinks><small>{t('On a phone: open this page inside your wallet')}</small>{KNOWN.map(k => <a key={k.name} href={k.open(window.location.href, window.location.origin)} rel="noreferrer"><img src={k.icon} alt="" onError={e => { e.currentTarget.style.display = 'none' }} /><span>{t('Open in {w}', { w: k.name })}</span><em>{t('the page reopens in the wallet\'s browser, connect there')}</em></a>)}</div>
      : list.missing.length ? <div className="wmissing"><small>{t('Not installed')}</small>{list.missing.map(k => <a key={k.name} href={k.url} target="_blank" rel="noreferrer"><img src={k.icon} alt="" onError={e => { e.currentTarget.style.display = 'none' }} /><span>{k.name}</span><em>{t('Get ↗')}</em></a>)}</div> : null}
      {error ? <div className="err" style={{ marginTop: 12 }} data-wallet-error>{error}</div> : null}
    </div>
  </div>, document.body) : null
  return <><button type="button" className={className} data-wallet="idle" onClick={() => { setError(''); setOpen(true) }} disabled={busy}>{busy ? <span className="spin" /> : null}{busy ? t('Connecting…') : label === 'Connect wallet' ? <><span className="wl-full">{t('Connect wallet')}</span><span className="wl-short">{t('Connect')}</span></> : label}</button>{modal}</>
}
