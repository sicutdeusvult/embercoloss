// 🔵 ui.330 · /poly: POLY, the Super Intelligence of Ember. One page, two views. TALK (default): she answers anything about Ember from the
// launchpad's own tables and the handbook, reads the live markets and your Ember holdings when you ask, and drafts launches that open
// prefilled in the studio (your wallet signs; she never holds a key). DESK (/poly/desk): her Polymarket desk (PolyDesk.tsx, since ui.284).
// Anyone can talk: a guest has a small daily allowance by address; a wallet that signs the free hello (nothing moves) has more; a wallet
// holding $POLY or $EMBER has the most. She took METSUMI's seat (ui.227): /si and /metsumi lead here and embercurve.si opens into her.
import { Fragment, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { useWallet } from '@solana/wallet-adapter-react'
import { api, MODE_META, type PolyDraft, type PolyStatus, type PolyTier } from '../lib/api'
import { config } from '../lib/config'
import { t } from '../lib/i18n'
import { useDocumentTitle, useToast } from '../lib/hooks'
import { num, usd } from '../lib/format'
import { WalletButton } from '../solana/WalletButton'
import PolyDesk from './PolyDesk'

type Msg = { role: 'user' | 'assistant'; text: string; draft?: PolyDraft | null; at: number }
const CHIPS = ['How do the modules pay holders?', 'What is $EMBER and how does the burn work?', 'Which coins are busiest right now?', 'What is a Curve Guard?', 'How do I launch a coin paired with a tokenized stock?', 'Draft me a launch: a cat coin that rains on holders']
const WALLET_CHIP = 'What do I hold on Ember?'
const ls = { get: (k: string) => { try { return localStorage.getItem(k) || '' } catch { return '' } }, set: (k: string, v: string) => { try { if (v) localStorage.setItem(k, v); else localStorage.removeItem(k) } catch { /* private mode */ } } }
const ss = { get: <T,>(k: string, d: T): T => { try { const v = sessionStorage.getItem(k); return v ? JSON.parse(v) as T : d } catch { return d } }, set: (k: string, v: unknown) => { try { sessionStorage.setItem(k, JSON.stringify(v)) } catch { /* private mode */ } } }
const hello = (): Msg => ({ role: 'assistant', text: t('I am POLY, the Super Intelligence of Ember. I read every curve on this launchpad as it moves and I know every rule it runs on. Ask me anything: the modules, $EMBER, the pairs, the app, your own coins; or tell me what you want to launch and I will draft it for your wallet to sign.'), at: Date.now() })

/** Plain text with a little shape: paragraphs, bullets, **bold**, `code`, and the site's own paths as links (/t/…, /launch, /poly/desk…). */
function Rich({ text }: { text: string }) {
  const paras = String(text || '').trim().split(/\n\s*\n/)
  return <>{paras.map((p, i) => {
    const lines = p.split('\n'); const bullets = lines.length > 1 && lines.every(l => /^\s*([-•*]|\d+[.)])\s+/.test(l))
    if (bullets) return <ul key={i}>{lines.map((l, k) => <li key={k}><Inline s={l.replace(/^\s*([-•*]|\d+[.)])\s+/, '')} /></li>)}</ul>
    return <p key={i}>{lines.map((l, k) => <Fragment key={k}>{k ? <br /> : null}<Inline s={l} /></Fragment>)}</p>
  })}</>
}
function Inline({ s }: { s: string }) {
  const out: ReactNode[] = []; const re = /(\*\*[^*]+\*\*|`[^`]+`|https?:\/\/[^\s)]+|(?<=^|[\s(])\/(?:t|launch|poly|markets|cooking|pairs|curated|ghost|forum|vault|portfolio|how|developers|w|council|arena|meteora|stats|fomo|wheel)(?:\/[A-Za-z0-9._~%-]+)*(?=[\s).,;:!?]|$))/g
  let last = 0; let m: RegExpExecArray | null; let k = 0
  while ((m = re.exec(s))) {
    if (m.index > last) out.push(s.slice(last, m.index)); const tok = m[0]
    if (tok.startsWith('**')) out.push(<b key={k++}>{tok.slice(2, -2)}</b>)
    else if (tok.startsWith('`')) out.push(<code key={k++}>{tok.slice(1, -1)}</code>)
    else if (/^https?:/.test(tok)) out.push(<a key={k++} href={tok} target="_blank" rel="noreferrer">{tok.replace(/^https?:\/\//, '')}</a>)
    else out.push(<Link key={k++} to={tok}>{tok}</Link>)
    last = m.index + tok.length
  }
  if (last < s.length) out.push(s.slice(last)); return <>{out}</>
}

function DraftCard({ d, onOpen }: { d: PolyDraft; onOpen: () => void }) {
  const mode = MODE_META[d.mode as keyof typeof MODE_META]
  return <div className="poly-draft">
    <div className="dh">🔵 {t('Launch draft')}</div>
    <div className="row"><span>{t('Coin')}</span><b>{d.name} (${d.symbol})</b></div>
    <div className="row"><span>{t('Module')}</span><b>{mode?.emoji ? `${mode.emoji} ` : ''}{mode?.label || d.mode}{d.holdersBps ? ` · ${d.holdersBps / 100}%` : ''}{d.dipPct ? ` · −${d.dipPct}%` : ''}</b></div>
    <div className="row"><span>{t('Curve')}</span><b>{usd(4000)} → {usd(d.graduateUsd)} · {d.feeBps / 100}% {t('tax')} · {d.quote}</b></div>
    {d.description ? <div className="row"><span>{t('Story')}</span><b style={{ fontWeight: 400 }}>{d.description}</b></div> : null}
    <button type="button" className="poly-btn" onClick={onOpen}>{t('Open in the studio (your wallet signs)')} →</button>
  </div>
}

function Talk({ st }: { st: PolyStatus | null }) {
  const wallet = useWallet(); const { push } = useToast(); const nav = useNavigate(); const [sp] = useSearchParams()
  const live = config.poly === 'live' || config.demo
  const [token, setToken] = useState(() => ls.get('poly-token'))
  const [tier, setTier] = useState<PolyTier>(() => (ls.get('poly-token') ? 'wallet' : 'guest')); const [left, setLeft] = useState<number | null>(null); const [held, setHeld] = useState<{ poly: number; ember: number } | null>(null)
  const [msgs, setMsgs] = useState<Msg[]>(() => { const saved = ss.get<Msg[]>('poly-feed', []); return saved.length ? saved : [hello()] })
  const [input, setInput] = useState(() => sp.get('q') || ''); const [busy, setBusy] = useState(false)
  const owner = wallet.publicKey?.toBase58() || ''; const scroller = useRef<HTMLDivElement>(null); const box = useRef<HTMLTextAreaElement>(null)
  const door = st?.door || { guestDay: 8, walletDay: 40, holderDay: 150, holdMin: 1, emberMin: 50000 }
  useEffect(() => { scroller.current?.scrollTo({ top: 9e6, behavior: 'smooth' }) }, [msgs, busy])
  useEffect(() => { ss.set('poly-feed', msgs.slice(-40)) }, [msgs])
  useEffect(() => { if (!token) return; api.polySession(token).then(s => { setTier(s.tier); setLeft(s.left) }).catch(() => { setToken(''); ls.set('poly-token', ''); setTier('guest') }) }, [token])
  const drop = () => { setToken(''); ls.set('poly-token', ''); setTier('guest'); setLeft(null); setHeld(null) }

  const sign = async () => {
    if (!owner || !wallet.signMessage) { push({ kind: 'bad', text: t('This wallet cannot sign messages.') }); return }
    setBusy(true)
    try {
      const { message } = await api.polyHelloMessage(owner)
      const sig = config.demo ? new Uint8Array(64) : await wallet.signMessage(new TextEncoder().encode(message)); const { default: bs58 } = await import('bs58')
      const r = await api.polyHello({ wallet: owner, message, signature: bs58.encode(sig) })
      setToken(r.token); ls.set('poly-token', r.token); setTier(r.tier); setLeft(r.left); setHeld(r.held)
      push({ kind: 'ok', text: r.tier === 'holder' ? t('POLY sees you: {p} $POLY · {e} $EMBER. {n} messages a day.', { p: num(r.held.poly, 0), e: num(r.held.ember, 0), n: num(r.allowance, 0) }) : t('POLY sees you. {n} messages a day; hold $POLY or $EMBER for {m}.', { n: num(r.allowance, 0), m: num(door.holderDay, 0) }) })
    } catch (e) { push({ kind: 'bad', text: String((e as Error)?.message || e).slice(0, 180) }) } finally { setBusy(false) }
  }
  const send = async (text?: string) => {
    const q = String(text ?? input).trim(); if (!q || busy || !live) return
    setMsgs(m => [...m, { role: 'user', text: q, at: Date.now() }]); setInput(''); setBusy(true)
    try { const r = await api.polyChat({ ...(token ? { token } : {}), text: q }); setMsgs(m => [...m, { role: 'assistant', text: r.reply, draft: r.draft, at: Date.now() }]); setTier(r.tier); setLeft(r.left) }
    catch (e) {
      const err = e as Error & { status?: number }
      if (err.status === 401) drop()
      setMsgs(m => [...m, { role: 'assistant', text: `${String(err.message || e).slice(0, 240)}${err.status === 429 && !token ? `\n\n${t('Connect a wallet and sign the free hello for more.')}` : ''}`, at: Date.now() }])
      if (err.status === 429) setLeft(0)
    } finally { setBusy(false); box.current?.focus() }
  }
  const openDraft = (d: PolyDraft) => { nav(`/launch?poly=${encodeURIComponent(btoa(unescape(encodeURIComponent(JSON.stringify(d)))))}`) }
  const reset = () => { setMsgs([hello()]); ss.set('poly-feed', []) }
  const allowance = tier === 'holder' ? door.holderDay : tier === 'wallet' ? door.walletDay : door.guestDay
  const chips = useMemo(() => (token ? [WALLET_CHIP, ...CHIPS] : CHIPS), [token])

  return <div className="poly-talk">
    <aside className="poly-presence">
      <div className="poly-portrait"><img src="/poly/poly.jpg" alt="POLY" /><i /></div>
      <h2>POLY</h2>
      <p className="role">{t('The Super Intelligence of Ember')}</p>
      <div className="poly-kv">
        <div className="row"><span>{t('State')}</span><b className={live && !st?.paused ? 'up' : 'down'}>● {live ? (st?.paused ? t('resting') : t('awake')) : t('resting')}</b></div>
        <div className="row"><span>{t('Knows')}</span><b>{st?.knowledge ? t('{n} passages, every live table', { n: num(st.knowledge.passages, 0) }) : t('every curve, every rule')}</b></div>
        <div className="row"><span>{t('Speaks to')}</span><b>{t('everyone')}</b></div>
        <div className="row"><span>{t('A day')}</span><b>{num(door.guestDay, 0)} · {num(door.walletDay, 0)} · {num(door.holderDay, 0)}</b></div>
        <div className="row"><span>Campfire</span><b>@poly</b></div>
        {st?.mint ? <div className="row"><span>{t('Her token')}</span><b><Link to={`/t/${st.mint}`}>$POLY →</Link></b></div> : null}
        <div className="row"><span>{t('Her desk')}</span><b><Link to="/poly/desk">Polymarket →</Link></b></div>
      </div>
      <p className="fine">{t('{g} messages a day as a guest, {w} with a signed wallet, {h} for wallets holding $POLY or {e}+ $EMBER. The signature costs nothing and moves nothing.', { g: num(door.guestDay, 0), w: num(door.walletDay, 0), h: num(door.holderDay, 0), e: door.emberMin.toLocaleString('en-US') })}</p>
      {token ? <div className="poly-you"><b>{tier === 'holder' ? t('Holder · {n} a day', { n: num(allowance, 0) }) : t('Wallet verified · {n} a day', { n: num(allowance, 0) })}</b>{held ? <small>{num(held.poly, 0)} $POLY · {num(held.ember, 0)} $EMBER</small> : null}<button type="button" className="poly-btn sm ghost" onClick={drop}>{t('Forget this wallet')}</button></div>
        : !owner ? <div className="poly-you"><b>{t('More messages, and she reads your bag')}</b><WalletButton className="poly-btn" label={t('Connect wallet')} /></div>
        : <div className="poly-you"><b>{t('Sign the free hello: she sees your wallet, your allowance grows')}</b><button type="button" className="poly-btn" disabled={busy} onClick={() => void sign()}>{busy ? t('Signing…') : t('Sign the hello')}</button></div>}
      <p className="fine">{t('POLY drafts and explains; she never holds keys and never signs. Every launch and every trade is signed by your own wallet.')}</p>
    </aside>
    <section className="poly-chat">
      <div className="poly-feed" ref={scroller}>
        {msgs.map((m, i) => <div key={`${m.at}-${i}`} className={`poly-msg ${m.role}`}>{m.role === 'assistant' ? <img className="poly-mini" src="/poly/poly.jpg" alt="" /> : null}<div className="poly-bubble"><Rich text={m.text} />{m.draft ? <DraftCard d={m.draft} onOpen={() => openDraft(m.draft!)} /> : null}</div></div>)}
        {busy ? <div className="poly-msg assistant"><img className="poly-mini" src="/poly/poly.jpg" alt="" /><div className="poly-bubble thinking"><i /><i /><i /></div></div> : null}
      </div>
      <div className="poly-chips">{chips.map(c => <button key={c} type="button" disabled={busy || !live} onClick={() => void send(t(c))}>{t(c)}</button>)}</div>
      {live ? <form className="poly-composer" onSubmit={e => { e.preventDefault(); void send() }}>
        <textarea ref={box} rows={1} value={input} onChange={e => setInput(e.target.value)} onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); void send() } }} placeholder={t('Ask POLY anything about Ember…')} maxLength={1500} />
        <button type="submit" className="poly-btn" disabled={busy || !input.trim()}>{t('Send')}</button>
      </form> : <div className="poly-resting"><b>{t('POLY is resting on this server.')}</b><span>{t('The desk still runs; the chat wakes when the operator gives her a mind.')}</span></div>}
      <div className="poly-meter"><span>{left !== null ? t('{n} of {m} messages left today', { n: num(left, 0), m: num(allowance, 0) }) : t('{m} messages a day as a {tier}', { m: num(allowance, 0), tier: tier === 'guest' ? t('guest') : tier === 'holder' ? t('holder') : t('wallet') })}{st?.paused ? ` · ${st.paused}` : ''}{config.demo ? ` · ${t('demo answers')}` : ''}</span><button type="button" onClick={reset}>{t('Clear the conversation')}</button></div>
    </section>
  </div>
}

export default function PolyPage({ view = 'talk' }: { view?: 'talk' | 'desk' }) {
  useDocumentTitle(view === 'desk' ? `POLY desk · ${config.siteName}` : `POLY · ${t('the Super Intelligence of Ember')}`)
  const [st, setSt] = useState<PolyStatus | null>(null)
  useEffect(() => { api.polyStatus().then(setSt).catch(() => setSt(null)) }, [])
  return <div className="poly-page">
    <div className="wrap">
      <header className="poly-head">
        <img className="poly-head-av" src="/poly/poly.jpg" alt="POLY" />
        <div className="poly-head-t"><span className="poly-eyebrow">{t('Super Intelligence')} · SI</span><h1>POLY</h1><p>{view === 'desk' ? t('Her Polymarket desk: the busiest prediction markets, the signals, her read on each one.') : t('She knows every rule of Ember, reads every curve, and drafts launches your wallet signs.')}</p></div>
        <nav className="poly-switch" aria-label={t('POLY views')}><Link to="/poly" className={view === 'talk' ? 'on' : ''}>{t('Talk')}</Link><Link to="/poly/desk" className={view === 'desk' ? 'on' : ''}>{t('Desk')}</Link></nav>
      </header>
      {view === 'desk' ? <PolyDesk /> : <Talk st={st} />}
    </div>
  </div>
}
