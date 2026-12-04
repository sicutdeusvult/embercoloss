import { useCallback, useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { t } from '../lib/i18n'
import { createPortal } from 'react-dom'
import { MODE_META, type Market, type Mode } from '../lib/api'
import { localStockLogo } from '../lib/stockLogos'
import { hue, initials, imageUrl, isDark } from '../lib/visuals'
import { mmss, short, usd, num, NONE } from '../lib/format'
import { bpsText } from '../lib/parity'
import { useCountdown, useIsMobile, useModalBehaviour, useToast } from '../lib/hooks'

// ---------- icons (inline, stroke)
const I = ({ d, ...p }: { d: string } & React.SVGProps<SVGSVGElement>) => <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" {...p}><path d={d} /></svg>
export const Icon = {
  home: (p = {}) => <I d="M3 11 12 3l9 8v10a1 1 0 0 1-1 1h-5v-7H9v7H4a1 1 0 0 1-1-1z" {...p} />,
  flame: (p = {}) => <I d="M12 22c4 0 7-3 7-7 0-3-2-5-3-7-1 3-2 4-3 4 0-3-1-6-4-9-1 4-5 6-5 12 0 4 3 7 8 7z" {...p} />,
  plus: (p = {}) => <I d="M12 5v14M5 12h14" {...p} />,
  seal: (p = {}) => <I d="M12 2.5 14 4l2.5-.3.9 2.3 2.3.9L19.4 9.4 21 11.5l-1.6 2 .3 2.6-2.3.9-.9 2.3-2.5-.3-2 1.5-2-1.5-2.5.3-.9-2.3-2.3-.9.3-2.6-1.6-2 1.6-2.1-.3-2.5 2.3-.9.9-2.3L10 4zM12 7.8c1.6 1.7 2.6 3 2.6 4.6a2.6 2.6 0 0 1-5.2 0c0-1 .5-1.8 1.2-2.5.2.9.7 1.3 1.4 1.3z" {...p} />,
  wallet: (p = {}) => <I d="M3 7a2 2 0 0 1 2-2h14v4M3 7v10a2 2 0 0 0 2 2h15a1 1 0 0 0 1-1v-7a1 1 0 0 0-1-1H5a2 2 0 0 1-2-2zm13 6h.01" {...p} />,
  book: (p = {}) => <I d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20V3H6.5A2.5 2.5 0 0 0 4 5.5v14zM4 19.5A2.5 2.5 0 0 0 6.5 22H20v-5" {...p} />,
  search: (p = {}) => <I d="m21 21-4.3-4.3M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14z" {...p} />,
  bell: (p = {}) => <I d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9M10.3 21a1.94 1.94 0 0 0 3.4 0" {...p} />,
  menu: (p = {}) => <I d="M4 7h16M4 12h16M4 17h16" {...p} />,
  sun: (p = {}) => <I d="M12 17a5 5 0 1 0 0-10 5 5 0 0 0 0 10zm0-15v2m0 16v2M4.2 4.2l1.4 1.4m12.8 12.8 1.4 1.4M2 12h2m16 0h2M4.2 19.8l1.4-1.4M18.4 5.6l1.4-1.4" {...p} />,
  moon: (p = {}) => <I d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z" {...p} />,
  back: (p = {}) => <I d="m15 18-6-6 6-6" {...p} />,
  ext: (p = {}) => <I d="M14 4h6v6m0-6L10 14M20 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1h5" {...p} />,
  check: (p = {}) => <I d="m5 12 5 5L20 7" {...p} />,
  x: (p = {}) => <I d="M6 6l12 12M18 6 6 18" {...p} />,
  copy: (p = {}) => <I d="M9 9h10v10H9zM5 15V5h10" {...p} />,
  star: (p = {}) => <I d="m12 3 2.8 5.7 6.2.9-4.5 4.4 1.1 6.2L12 17.3 6.4 20.2l1.1-6.2L3 9.6l6.2-.9z" {...p} />,
  bolt: (p = {}) => <I d="M13 2 3 14h8l-1 8 10-12h-8z" {...p} />,
  swap: (p = {}) => <I d="M7 4v13M3 13l4 4 4-4M17 20V7m-4 4 4-4 4 4" {...p} />,
  vault: (p = {}) => <I d="M3 5h18v14H3zM7 9v6m10-6v6M9 12h6" {...p} />,
  globe: (p = {}) => <I d="M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zm0-18c3 3 3 15 0 18m0-18c-3 3-3 15 0 18M3 12h18" {...p} />,
  xlogo: (p = {}) => <I d="M4 4l16 16M20 4 4 20" {...p} />,
  send: (p = {}) => <I d="M22 2 11 13M22 2l-7 20-4-9-9-4z" {...p} />,
  chat: (p = {}) => <I d="M21 12a8 8 0 0 1-8 8H7l-4 3V12a8 8 0 0 1 8-8h2a8 8 0 0 1 8 8z" {...p} />,
}

// ---------- avatar
/** `name` is a ticker from the API. It may be missing (an event that is about no coin): then the face is a question mark, not a crash. */
export function Avatar({ name: given, image, size = 40, square = false, className = '' }: { name?: string | null; image?: string; size?: number; square?: boolean; className?: string }) {
  const name = typeof given === 'string' ? given : ''
  const [broken, setBroken] = useState(false); const bg = hue(name); const src = imageUrl(image || localStockLogo(name))
  useEffect(() => { setBroken(false) }, [src])
  return <span className={`av ${square ? 'sq' : ''} ${className}`} style={{ width: size, height: size, background: bg, color: isDark(bg) ? '#fff' : '#1a1208', fontSize: Math.round(size / 3) }} aria-hidden="true">{src && !broken ? <img src={src} alt="" onError={() => setBroken(true)} loading="lazy" /> : initials(name)}</span>
}
/** Horizontal scroller that fades whichever edge is clipping content, so a long row of tabs never looks "cut". */
export function ScrollRow({ children, className = '', style }: { children: ReactNode; className?: string; style?: CSSProperties }) {
  const ref = useRef<HTMLDivElement>(null); const [edge, setEdge] = useState('')
  useEffect(() => {
    const el = ref.current; if (!el) return
    const f = () => { const l = el.scrollLeft > 2, r = el.scrollLeft + el.clientWidth < el.scrollWidth - 2; setEdge(`${l ? ' fl' : ''}${r ? ' fr' : ''}`) }
    f(); el.addEventListener('scroll', f, { passive: true }); const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(f) : null; ro?.observe(el); for (const c of Array.from(el.children)) ro?.observe(c)
    return () => { el.removeEventListener('scroll', f); ro?.disconnect() }
  }, [])
  return <div ref={ref} className={`scrollx${edge} ${className}`} style={style}>{children}</div>
}
export function QuoteAvatar({ ticker, icon, override, size = 24 }: { ticker: string; icon?: string; override?: string; size?: number }) { return <Avatar name={ticker} image={override || localStockLogo(ticker) || icon} size={size} square /> }

// ---------- tags
/** A module's mark: its emoji, or its partner logo when it has one (Conviction wears Jupiter's, ui.75). */
/** A payout row can carry a mode the UI has no card for (the keeper's own bookings, a future module); an unknown mode wears a plain flame instead of taking the page down (ui.233). */
const modeMeta = (mode: Mode) => MODE_META[mode] || { label: String(mode || ''), short: String(mode || '') || '?', tag: '', ic: '', emoji: '🔥', verb: '' }
export function ModeIcon({ mode, size = 16 }: { mode: Mode; size?: number }) { const m = modeMeta(mode); return m.icon ? <img src={m.icon} alt="" width={size} height={size} style={{ width: size, height: size, borderRadius: '50%', verticalAlign: '-0.2em', display: 'inline-block' }} /> : <>{m.emoji}</> }
export function ModeTag({ mode, holdersBps, dipPct, small, pay, badge, color }: { mode: Mode; holdersBps?: number; dipPct?: number; small?: boolean; pay?: string; badge?: string; color?: string }) {
  const m = modeMeta(mode)
  /* 🏷️ ui.276: a listed token wears the badge the admin chose (its text and colour), in the slot every other coin shows its module */
  if (mode === 'listed') return <span className={`tag listed ${color || 'gold'}`} style={small ? { height: 20, fontSize: 11 } : undefined} title={t('Listed on Ember: not launched here, traded through Jupiter')}>🏷️ {badge ? t(badge) : t('Listed')}</span>
  const label = mode === 'holders' && holdersBps ? `${t('Holders {p}%', { p: holdersBps / 100 })}${pay ? ` → $${pay}` : ''}` : mode === 'dip' && dipPct ? t('Dip −{p}%', { p: dipPct }) : m.short
  return <span className={`tag ${m.tag}`} style={small ? { height: 20, fontSize: 11 } : undefined}><ModeIcon mode={mode} size={small ? 12 : 14} /> {label}</span>
}
/** The pair a coin SHOWS: an admin can display it as paired with $EMBER (or any registered pair) without touching routing (ui.79). Trading UI keeps using quoteTicker. */
export const pairShown = (m: { quoteTicker: string; quoteIcon?: string; quoteIconOverride?: string; displayPair?: string; displayPairIcon?: string; displayPairIconOverride?: string }) => m.displayPair ? { ticker: m.displayPair, icon: m.displayPairIcon, override: m.displayPairIconOverride } : { ticker: m.quoteTicker, icon: m.quoteIcon, override: m.quoteIconOverride }
export const PairTag = ({ ticker, icon, override, small }: { ticker: string; icon?: string; override?: string; small?: boolean }) => <span className="tag pair" style={small ? { height: 20, fontSize: 11 } : undefined}><QuoteAvatar ticker={ticker} icon={icon} override={override} size={small ? 13 : 16} />{ticker}</span>
export const TaxTag = ({ bps }: { bps?: number }) => <span className="tag">{t('{p}% tax', { p: (bps || 200) / 100 })}</span>

// ---------- countdown
export function Countdown({ to, prefix = '', suffix = '', className = '', zero = 'now' }: { to?: number; prefix?: string; suffix?: string; className?: string; zero?: string }) { const s = useCountdown(to); return <b className={className} style={{ fontVariantNumeric: 'tabular-nums' }}>{s <= 0 ? zero : `${prefix}${mmss(s)}${suffix}`}</b> }
export function Ring({ p, done, label }: { p: number; done?: boolean; label?: string }) { return <span className={`ring ${done ? 'done' : ''}`} style={{ ['--p' as string]: `${Math.round((done ? 1 : p) * 100)}%` }}><i>{label ?? `${Math.round((done ? 1 : p) * 100)}%`}</i></span> }

// ---------- sparkline
export function Spark({ data, up }: { data?: number[]; up?: boolean }) {
  const d = (data || []).filter(Number.isFinite); if (d.length < 2) return <svg className="spark" viewBox="0 0 72 26"><path d="M0 13h72" stroke="var(--line2)" strokeDasharray="2 3" /></svg>
  const min = Math.min(...d), max = Math.max(...d); const pts = d.map((v, i) => `${(i / (d.length - 1)) * 72},${24 - ((v - min) / ((max - min) || 1)) * 22 + 1}`).join(' ')
  const col = (up ?? d[d.length - 1] >= d[0]) ? 'var(--up)' : 'var(--down)'
  return <svg className="spark" viewBox="0 0 72 26" preserveAspectRatio="none"><polyline points={pts} fill="none" stroke={col} strokeWidth="1.8" strokeLinejoin="round" strokeLinecap="round" /></svg>
}

// ---------- sheet (bottom on mobile, side/center on desktop)
export function Sheet({ open, onClose, title, children, mode = 'auto', footer }: { open: boolean; onClose: () => void; title?: string; children: ReactNode; mode?: 'auto' | 'side' | 'bottom' | 'center'; footer?: ReactNode }) {
  const mobile = useIsMobile(); useModalBehaviour(open, onClose)
  const kind = mode === 'auto' ? (mobile ? 'bottom' : 'center') : mode === 'side' && mobile ? 'bottom' : mode
  const startY = useRef(0); const [dy, setDy] = useState(0)
  if (!open) return null
  return createPortal(<>
    <div className="sheet-back" onClick={onClose} role="presentation" />
    <div className={`sheet ${kind}`} role="dialog" aria-modal="true" tabIndex={-1} aria-label={title} style={dy ? { transform: `translateY(${dy}px)` } : undefined}
      onTouchStart={kind === 'bottom' ? e => { startY.current = e.touches[0].clientY } : undefined}
      onTouchMove={kind === 'bottom' ? e => { const d = e.touches[0].clientY - startY.current; if (d > 0 && (e.currentTarget.querySelector('.sb')?.scrollTop || 0) <= 0) setDy(d) } : undefined}
      onTouchEnd={kind === 'bottom' ? () => { if (dy > 90) onClose(); setDy(0) } : undefined}>
      {kind === 'bottom' ? <div className="grab" /> : null}
      <div className="sh">{title ? <h3>{title}</h3> : null}<button type="button" className="x" onClick={onClose} aria-label={t('Close')}>×</button></div>
      <div className="sb">{children}</div>
      {footer}
    </div>
  </>, document.body)
}

// ---------- tabs
export function Tabs<T extends string>({ value, onChange, items, className = 'tabs' }: { value: T; onChange: (v: T) => void; items: Array<{ id: T; label: ReactNode }>; className?: string }) {
  return <div className={className} role="tablist">{items.map(it => <button key={it.id} type="button" role="tab" aria-selected={value === it.id} className={value === it.id ? 'on' : ''} onClick={() => onChange(it.id)}>{it.label}</button>)}</div>
}

// ---------- toasts
export function Toasts() { const { toasts, dismiss } = useToast(); if (!toasts.length) return null; return createPortal(<div className="toasts" aria-live="polite">{toasts.map(ts => <div key={ts.id} className={`toast ${ts.kind === 'info' ? '' : ts.kind}`}><span>{ts.text}{ts.href ? <> · <a href={ts.href} target="_blank" rel="noreferrer">{ts.label || 'View'} ↗</a></> : null}</span><button type="button" className="x" onClick={() => dismiss(ts.id)} aria-label={t('Dismiss')}>×</button></div>)}</div>, document.body) }

// ---------- address w/ copy
export function Addr({ value, n = 4, href }: { value: string; n?: number; href?: string }) {
  const { push } = useToast(); const copy = useCallback(async () => { try { await navigator.clipboard.writeText(value); push({ kind: 'info', text: t('Copied to clipboard') }) } catch { push({ kind: 'bad', text: t('Copy failed') }) } }, [value, push])
  return <span className="addr">{href ? <a href={href} target="_blank" rel="noreferrer">{short(value, n)}</a> : short(value, n)}<button type="button" onClick={copy} aria-label={t('Copy address')}>{t('Copy')}</button></span>
}

// ---------- empty / error
export const Empty = ({ title, body, action }: { title: string; body?: ReactNode; action?: ReactNode }) => <div className="empty"><b>{title}</b>{body ? <div>{body}</div> : null}{action ? <div style={{ marginTop: 14 }}>{action}</div> : null}</div>
export const Skel = ({ w = '100%', h = 16 }: { w?: number | string; h?: number }) => <span className="skel" style={{ display: 'inline-block', width: w, height: h }}>&nbsp;</span>

/** Compact "next payout" summary for a market's module. */
export function moduleSummary(m: Market) {
  const mode = m.mode; const s = m.module; const dec = m.quoteDecimals || 9; const pendingQ = s ? Number(s.pendingRaw) / 10 ** dec : 0; const pendingUsd = pendingQ * (m.quoteUsd || 0)
  const base = { pendingUsd, pendingQ, next: s?.nextRunAt, interval: s?.intervalMin || 15 }
  if (mode === 'holders') return { ...base, title: t('{p}% to holders', { p: m.holdersBps ? m.holdersBps / 100 : 100 }), sub: t('{n} holders · paid in {q}', { n: m.holders || 0, q: m.payInQuote === false ? 'SOL' : m.payMint ? '$EMBER' : m.quoteTicker }) }
  if (mode === 'fomo' && m.fomo?.flame) return { ...base, title: `fomode🔥 Flame · @${m.fomo?.handle || '?'}`, sub: t('every fee to holders · {p}% of the supply to a FOMO leaderboard trader at graduation · deployer gets nothing', { p: m.fomo?.flamePct || m.airdropPct || 60 }) }
  if (mode === 'fomo') return { ...base, title: `fomode👀 · @${m.fomo?.handle || '?'}`, sub: t('every fee to a FOMO leaderboard trader · wallet verified · deployer gets nothing') }
  if (mode === 'ghost') return { ...base, title: t('👻 Ghost'), sub: t('holder rewards at one-time addresses · every 30 min · creator gets nothing') }
  if (mode === 'veil') return { ...base, title: t('🕶️ Veil'), sub: t('${n} notes at random moments to one-time addresses · ghosts only · creator gets nothing', { n: m.veilNoteUsd || 10 }) }
  if (mode === 'basket' && m.window) return { ...base, title: t('🪟 Discount Window'), sub: t('Basket of {n}, each stock bought only at {c} or better against its share · holders with 100,000+', { n: m.basketAssets?.length || s?.basket?.assets || 0, c: m.window.capBps === 0 ? t('par') : bpsText(m.window.capBps) }) } /* 🪟 a Stock Basket behind Parity's gate */
  if (mode === 'basket') return { ...base, title: t('🧺 Stock Basket'), sub: t('{n} assets bought every hour · holders with 100,000+', { n: m.basketAssets?.length || s?.basket?.assets || 0 }) }
  if (mode === 'wall') return { ...base, title: t('🧱 The Wall'), sub: s?.pro?.wall?.rungs ? t('{n} bids under the price · {s} SOL standing · what they buy is burned', { n: s.pro.wall.rungs, s: num(s.pro.wall.standingSol, 3) }) : t('limit bids under the price on Meteora DLMM Pro · what they buy is burned') }
  if (mode === 'bedrock') return { ...base, title: t('⛰️ Bedrock'), sub: s?.pro?.bedrock?.lockedSol ? t('{s} SOL locked under the price for good', { s: num(s.pro.bedrock.lockedSol, 3) }) : t('liquidity locked under the price on Meteora DLMM Pro, for good') }
  if (mode === 'farm') return { ...base, title: t('🌾 Farm'), sub: s?.pro?.farm?.live ? t('{s} SOL a day to liquidity in range', { s: num(s.pro.farm.daySol, 3) }) : t('a daily SOL stream to liquidity providers on Meteora DLMM Pro') }
  if (mode === 'citadel') return { ...base, title: t('🏰 Citadel'), sub: t('bids that burn · locked depth · a farm, on one Meteora DLMM Pro pool') }
  if (mode === 'redpacket' || mode === 'blackout') { const ring = s?.sealed?.ring; const members = ring ? t('{a} of {b} holders in the Ring', { a: ring.registered, b: ring.eligible }) : t('holders join the Ring from the coin page'); return { ...base, title: mode === 'blackout' ? t('🌑 Blackout') : t('🧧 Red Packet'), sub: mode === 'blackout' ? t('one hidden winner each round · {m}', { m: members }) : t('sealed envelopes of SOL · {m}', { m: members }) } }
  if (mode === 'sister') return { ...base, title: t('🤝 Sister coin'), sub: t('paying the holders of another coin') }
  if (mode === 'diamond') return { ...base, title: t('💎 Diamond Hands'), sub: t('rewards grow the longer you hold · selling resets') }
  /* 🛂 ui.257: the toll family and the IPO Bell */
  if (mode === 'tollgate') return { ...base, title: t('🛂 Tollgate · {p}% toll', { p: (m.toll?.bps || s?.toll?.bps || 0) / 100 }), sub: t('{n} {s} burned from the toll · every transfer, every venue', { n: (s?.toll?.burned || 0).toLocaleString(undefined, { maximumFractionDigits: 0 }), s: m.symbol }) }
  if (mode === 'reflection') return { ...base, title: t('🪞 Reflection · {p}% toll', { p: (m.toll?.bps || s?.toll?.bps || 0) / 100 }), sub: t('{n} {s} reflected to holders · {h} holders · pool fees in {q}', { n: (s?.toll?.paid || 0).toLocaleString(undefined, { maximumFractionDigits: 0 }), s: m.symbol, h: m.holders || 0, q: m.quoteTicker }) }
  if (mode === 'turnstile') return { ...base, title: t('🎟️ Turnstile · {p}% toll', { p: (m.toll?.bps || s?.toll?.bps || 0) / 100 }), sub: s?.toll?.lastWinner ? t('last pot {n} {s} to {w} · one winner every 15 min', { n: (s.toll.last || 0).toLocaleString(undefined, { maximumFractionDigits: 0 }), s: m.symbol, w: `${s.toll.lastWinner.slice(0, 4)}…${s.toll.lastWinner.slice(-4)}` }) : t('one holder takes the toll pot every 15 min · {n} tickets in play', { n: m.holders || 0 }) }
  if (mode === 'paper') return { ...base, title: t('🏭 Paper Mill · {m} {lev}x', { m: m.paperMarket || 'BTC', lev: m.paperLev || 500 }), sub: t('fees trade on Papertrade; losses mint $PAPER, staked; the dividends pay holders in USDC every hour') }
  if (mode === 'ipobell') return { ...base, title: t('🔔 IPO Bell · {q}', { q: m.quoteTicker }), sub: t('every fee of the day paid to holders in {q} at the 4 pm New York close', { q: m.quoteTicker }) }
  if (mode === 'vault') return { ...base, title: t('🏔️ Milestone Vault'), sub: s?.vault ? t('{a} of {b} milestones hit · next at {v}', { a: s.vault.hit, b: s.vault.caps.length, v: s.vault.caps[s.vault.hit] ? `$${(s.vault.caps[s.vault.hit] * s.vault.graduateUsd).toLocaleString(undefined, { maximumFractionDigits: 0 })}` : NONE }) : t('escrowed until the next milestone') }
  if (mode === 'perp') return { ...base, title: t('🎯 Conviction'), sub: s?.perp?.position ? t('{side} {m} {l}× · {p} unrealized', { side: s.perp.side === 'long' ? t('Long') : t('Short'), m: s.perp.market, l: s.perp.lev, p: `${s.perp.position.pnl >= 0 ? '+' : ''}${s.perp.position.pnlPct.toFixed(0)}%` }) : t('opens at $20 of collateral') }
  if (mode === 'predict') { const p = s?.predict; return { ...base, title: t('🔮 Predict'), sub: p?.pick ? t('{side} · {x} · {p} riding', { side: p.pick.side.toUpperCase(), x: p.pick.title.slice(0, 36), p: `${p.pick.pnlPct >= 0 ? '+' : ''}${p.pick.pnlPct.toFixed(0)}%` }) : p?.phase === 'voting' ? t('holders vote for {m} more min · {n} voter(s)', { m: Math.max(1, Math.ceil((p.voteLeftS || 0) / 60)), n: p.voters || 0 }) : t('half to holders every hour, half on the holders\' pick') } }
  if (mode === 'booster') return { ...base, title: t('🚀 EMBER Booster'), sub: t('{n} $EMBER burned so far', { n: (Number(s?.burnedRaw || 0) / 1e6).toLocaleString(undefined, { maximumFractionDigits: 0 }) }) }
  if (mode === 'burn') return { ...base, title: t('Buyback & burn'), sub: t('{n} {s} burned so far', { n: (Number(s?.burnedRaw || 0) / 1e6).toLocaleString(undefined, { maximumFractionDigits: 0 }), s: m.symbol }) }
  if (mode === 'lotto') return { ...base, title: t('SuperLotto pot'), sub: t('10 winners every 30 min · {n} tickets in play', { n: m.holders || 0 }) }
  if (mode === 'dip') return { ...base, title: t('War chest · fires at −{p}%', { p: m.dipPct || 25 }), sub: s?.high24h ? t('24h high {v} mcap · {n} dip buys', { v: usd(s.high24h * 1e9), n: s.buys || 0 }) : t('watching the 24h high') }
  if (mode === 'bounty') return { ...base, title: t('Top 3 buyers bounty'), sub: t('50 / 30 / 20 · net buys this round') }
  if (mode === 'gacha') return { ...base, title: t('🎴 Gacha'), sub: m.gachaPack === 'mix' ? t('the roll: every Collector Crypt machine, every category · one drawn holder per pack') : t('{p} packs every round · one drawn holder per pack · real graded slabs', { p: m.gachaPack || 'pokemon_50' }) }
  if (mode === 'split') return { ...base, title: `Split ${m.splits?.length || 1} ways`, sub: t('Team / treasury wallets') }
  return { ...base, title: 'To creator', sub: t('every 15 min') }
}
export function useVisible() { const ref = useRef<HTMLDivElement>(null); const [v, setV] = useState(false); useEffect(() => { const el = ref.current; if (!el || !('IntersectionObserver' in window)) { setV(true); return } const o = new IntersectionObserver(e => setV(e[0].isIntersecting), { rootMargin: '200px' }); o.observe(el); return () => o.disconnect() }, []); return { ref, visible: v } }
