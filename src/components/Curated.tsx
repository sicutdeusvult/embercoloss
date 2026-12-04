import { Link } from 'react-router-dom'
import type { Market } from '../lib/api'
import { t, locale } from '../lib/i18n'

/* The Ember Curve hallmark. In metalwork a hallmark is the stamp struck into a piece to certify it, so the mark is a small struck medallion: a milled coin edge,
   an inscription around the ring (only drawn when the seal is large enough to read) and the Ember flame at the centre. It is never a checkmark. */
const TICKS = 72

export function Hallmark({ size = 20, strike = false, title }: { size?: number; strike?: boolean; title?: string }) {
  const big = size >= 96
  const id = `hm${size}`
  return <svg className={`hallmark${strike ? ' strike' : ''}`} width={size} height={size} viewBox="0 0 120 120" role="img" aria-label={title || t('Curated by Ember Curve')}>
    <defs>
      <linearGradient id={`${id}g`} x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="var(--gold)" /><stop offset=".5" stopColor="var(--orange)" /><stop offset="1" stopColor="var(--coral)" /></linearGradient>
      <radialGradient id={`${id}f`} cx=".5" cy=".42" r=".62"><stop offset="0" stopColor="var(--hm-face-hi)" /><stop offset="1" stopColor="var(--hm-face)" /></radialGradient>
      {big ? <path id={`${id}p`} d="M60 60 m-41 0 a41 41 0 1 1 82 0 a41 41 0 1 1 -82 0" /> : null}
    </defs>
    <circle cx="60" cy="60" r="58" fill={`url(#${id}g)`} />
    {/* the milled edge: short radial cuts, like the reeding on a coin */}
    <g stroke="var(--hm-cut)" strokeWidth={big ? 1.6 : 3} strokeLinecap="round">{Array.from({ length: big ? TICKS : 28 }).map((_, i) => { const n = big ? TICKS : 28; const a = (i / n) * Math.PI * 2; const c = Math.cos(a), s = Math.sin(a); return <line key={i} x1={60 + c * 52.5} y1={60 + s * 52.5} x2={60 + c * 57} y2={60 + s * 57} /> })}</g>
    <circle cx="60" cy="60" r="49" fill={`url(#${id}f)`} />
    {big ? <>
      <circle cx="60" cy="60" r="33" fill="none" stroke={`url(#${id}g)`} strokeWidth="1" opacity=".55" />
      <text className="hm-ring" fill={`url(#${id}g)`}><textPath href={`#${id}p`} startOffset="0" textLength="252" lengthAdjust="spacing">{'CURATED BY EMBER CURVE \u2726 CURATED BY EMBER CURVE \u2726'}</textPath></text>
    </> : null}
    <image href="/brand/ember.png" x={big ? 39 : 27} y={big ? 37 : 25} width={big ? 42 : 66} height={big ? 42 : 66} preserveAspectRatio="xMidYMid meet" />
  </svg>
}

/** The mark as it sits beside a coin's name. `label` adds the word for places with room (token page, plates). */
/** 👀 fomode: the recipient's wallet was taken from the FOMO leaderboard by the server, not typed by the launcher. Same hallmark as a curated coin, its own label. */
export function VerifiedBadge({ size = 16, label = true }: { size?: number; label?: boolean }) {
  return <span className={`curated-badge${label ? ' with-label' : ''}`} title={t('Verified by Ember: this wallet was checked against the handle\'s fomo.family profile')}><Hallmark size={size} />{label ? <b>{t('Verified')}</b> : null}</span>
}
export function CuratedBadge({ size = 16, label = false }: { size?: number; label?: boolean }) {
  return <span className={`curated-badge${label ? ' with-label' : ''}`} title={t('Curated by Ember Curve')}><Hallmark size={size} />{label ? <b>{t('Curated')}</b> : null}</span>
}

/** 🤖 ui.291: the PayBox mark beside a coin an AI agent launched through PayBox: the agent proposed it, this creator approved and paid the ticket in PayBox, Ember launched it. The tile is PayBox's own mark. */
export const viaPayBox = (m: { custodial?: { via: string } | null } | null | undefined) => m?.custodial?.via === 'paybox'
export function PayBoxBadge({ size = 16, label = false }: { size?: number; label?: boolean }) {
  return <span className={`paybox-badge${label ? ' with-label' : ''}`} title={t('Launched through PayBox: an AI agent proposed this coin, its creator approved and paid the launch in PayBox, Ember launched it')}><img src="/brand/paybox-128.png" width={size} height={size} alt="PayBox" />{label ? <b>{t('via PayBox')}</b> : null}</span>
}
/* 📱 ui.325: the Seeker mark beside a coin launched from Ember for Seeker (the Android app on a Solana phone): the creator opened it in the app, paid the launch ticket and
   signed with the phone's wallet, Ember launched it. The tile is Solana Mobile's mark. */
export const viaSeeker = (m: { custodial?: { via: string } | null } | null | undefined) => m?.custodial?.via === 'seeker'
export function SeekerBadge({ size = 16, label = false }: { size?: number; label?: boolean }) {
  return <span className={`seeker-badge${label ? ' with-label' : ''}`} title={t('Launched from Ember for Seeker: the creator opened this coin in the Ember app on a Solana phone, paid the launch there and signed with the phone\'s wallet; Ember launched it')}><img src="/brand/seeker-128.png" width={size} height={size} alt="Seeker" />{label ? <b>{t('via Seeker')}</b> : null}</span>
}
/* 🔵 ui.330: the POLY mark beside a coin launched from one of her drafts: the creator asked POLY, the Super Intelligence of Ember, for a coin; she drafted it, the studio
   opened prefilled, and the creator's own wallet signed the launch (never custodial). The record carries `via: 'poly'`, written by the server when the draft's signed ticket verified. */
export const viaPoly = (m: { via?: string | null } | null | undefined) => m?.via === 'poly'
export function PolyBadge({ size = 16, label = false }: { size?: number; label?: boolean }) {
  return <span className={`poly-badge${label ? ' with-label' : ''}`} title={t('Drafted by POLY: the creator asked Ember\'s Super Intelligence for this coin, she drafted it, the studio opened prefilled and the creator\'s wallet signed the launch')}><img src="/poly/poly.jpg" width={size} height={size} alt="POLY" />{label ? <b>{t('via POLY')}</b> : null}</span>
}
export function PolyStrip({ m }: { m: Market }) {
  if (!viaPoly(m)) return null
  return <Link to="/poly" className="paybox-strip poly-strip"><img src="/poly/poly.jpg" width={40} height={40} alt="POLY" /><div><b>{t('Drafted by POLY, the Super Intelligence of Ember')}</b><span>{t('The creator asked POLY for a coin; she drafted the name, the module, the tax, the graduation and the pair, the studio opened prefilled, and the creator\'s own wallet signed the launch. POLY never holds a key.')}</span></div></Link>
}
export function SeekerStrip({ m }: { m: Market }) {
  if (!viaSeeker(m)) return null
  return <div className="paybox-strip seeker-strip"><img src="/brand/seeker-128.png" width={40} height={40} alt="Seeker" /><div><b>{t('Launched from Ember for Seeker')}</b><span>{t('The creator opened this coin in the Ember app on a Solana phone, paid the launch ticket there and signed it with the phone\'s wallet; Ember launched it. The creator never shared a key; the keeper pays the creator side of the fees to that wallet.')}</span></div></div>
}
export function PayBoxStrip({ m }: { m: Market }) {
  if (!viaPayBox(m)) return null
  return <div className="paybox-strip"><img src="/brand/paybox-128.png" width={40} height={40} alt="PayBox" /><div><b>{t('Launched by an AI agent through PayBox')}</b><span>{t('The agent proposed this coin, the creator approved and paid the launch ticket in PayBox with a passkey, and Ember launched it. The creator never shared a key; the keeper pays the creator side of the fees to that wallet.')}</span></div></div>
}

export const curatedDate = (at?: number) => (at ? new Date(at * 1000).toLocaleDateString(locale(), { day: 'numeric', month: 'short', year: 'numeric' }) : '')

/** Under the coin's title on its own page: the mark, why it was given, and the way to the full list. */
export function CuratedStrip({ m }: { m: Market }) {
  if (!m.curated) return null
  return <Link to="/curated" className="curated-strip">
    <Hallmark size={44} />
    <span className="cs-body"><b>{t('Curated by Ember Curve')}</b>{m.curatedAt ? <small>{t('since {d}', { d: curatedDate(m.curatedAt) })}</small> : null}{m.curatedNote ? <span className="cs-note">{m.curatedNote}</span> : null}</span>
    <span className="cs-go">{t('See all curated coins')}</span>
  </Link>
}
