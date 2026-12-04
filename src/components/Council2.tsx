import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { useWallet } from '@solana/wallet-adapter-react'
import { api, type InboxItem, type Mode } from '../lib/api'
import { config } from '../lib/config'
import { t } from '../lib/i18n'
import { describeChange } from '../lib/councilText'
import { ago, short, usd } from '../lib/format'
import { useData, useLocalState, usePoll, useToast } from '../lib/hooks'
import { Avatar, Countdown, Icon } from './ui'

const reduced = () => typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches

/** A number that eases from its previous value to the new one (600 ms). Text-only; no layout change. */
export function CountUp({ value, format }: { value: number; format: (n: number) => string }) {
  const [shown, setShown] = useState(value); const from = useRef(value); const raf = useRef(0)
  useEffect(() => {
    if (reduced() || !Number.isFinite(value) || from.current === value) { from.current = value; setShown(value); return }
    const start = performance.now(), a = from.current, b = value; cancelAnimationFrame(raf.current)
    const step = (now: number) => { const p = Math.min(1, (now - start) / 600); const e = 1 - Math.pow(1 - p, 3); setShown(a + (b - a) * e); if (p < 1) raf.current = requestAnimationFrame(step); else from.current = b }
    raf.current = requestAnimationFrame(step); return () => cancelAnimationFrame(raf.current)
  }, [value])
  return <>{format(shown)}</>
}

/** Tiny SVG sparkline - 40 points max, no library. */
export function Spark({ points, color = 'var(--up)', w = 96, h = 26 }: { points: number[]; color?: string; w?: number; h?: number }) {
  const pts = points.slice(-40); if (pts.length < 2) return null
  const min = Math.min(...pts), max = Math.max(...pts); const span = max - min || 1
  const d = pts.map((v, i) => `${(i / (pts.length - 1)) * w},${h - ((v - min) / span) * (h - 4) - 2}`).join(' ')
  return <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} aria-hidden="true" style={{ display: 'block' }}><polyline points={d} fill="none" stroke={color} strokeWidth="1.6" strokeLinejoin="round" strokeLinecap="round" /></svg>
}

/** Header bell: everything that happened to the connected wallet - paid, jackpot, proposals on coins it holds, Conviction events. */
export function Bell() {
  const wallet = useWallet(); const owner = wallet.publicKey?.toBase58() || ''; const { markets } = useData(); const { push } = useToast()
  const [seen, setSeen] = useLocalState<number>('ember-inbox-seen', 0); const [open, setOpen] = useState(false); const [burst, setBurst] = useState(false); const lastTop = useRef<string>('')
  const held = markets.filter(m => m.creator === owner).map(m => m.mint) // creator coins always; holdings are added by the portfolio when known
  const box = usePoll(() => api.inbox(owner, held), 20_000, [owner], Boolean(owner))
  const items: InboxItem[] = box.data?.items || []; const unread = items.filter(i => i.at > seen).length
  useEffect(() => { const top = items[0]; if (!top) return; const key = `${top.kind}-${top.at}-${top.sig || top.pool || ''}`; if (lastTop.current && lastTop.current !== key && top.at > seen && (top.kind === 'paid' || top.kind === 'jackpot')) { setBurst(true); setTimeout(() => setBurst(false), 1200); push({ kind: 'ok', text: top.kind === 'jackpot' ? t('🎰 You won the Daily Jackpot on {s}: {v}', { s: top.symbol, v: usd(top.usd || 0) }) : t('🔥 You were paid {v} by {s}', { v: usd(top.usd || 0), s: top.symbol }), href: top.sig && top.sig !== 'demo' ? config.explorer(top.sig) : undefined, label: t('Solscan') }) } lastTop.current = key }, [items.length ? items[0].at : 0])
  if (!owner) return null
  const openIt = () => { setOpen(o => !o); if (!open) setSeen(Math.floor(Date.now() / 1000)) }
  const line = (i: InboxItem) => i.kind === 'paid' ? t('{s} paid you {v}', { s: i.symbol, v: usd(i.usd || 0) }) : i.kind === 'jackpot' ? t('🎰 Daily Jackpot on {s}: {v}', { s: i.symbol, v: usd(i.usd || 0) }) : i.kind === 'proposal' ? t('🏛️ {s}: vote on "{l}"', { s: i.symbol, l: i.label || '' }) : i.kind === 'harvest' ? t('🎯 {s} harvested {v} for holders{p}', { s: i.symbol, v: usd(i.usd || 0), p: i.paper ? ` (${t('paper')})` : '' }) : i.kind === 'forum' ? (i.sub === 'reply' ? t('💬 {w} replied to you on "{t}"', { w: i.byName || short(i.by || ''), t: i.title || '' }) : i.sub === 'removed' ? t('🛡️ A mod removed your post on "{t}"{r}', { t: i.title || '', r: i.snippet ? ` (${i.snippet})` : '' }) : t('💬 {w} commented on your thread "{t}"', { w: i.byName || short(i.by || ''), t: i.title || '' })) : t('🎯 {s} position liquidated, rebuilding', { s: i.symbol })
  return <span className="bellwrap">
    <button type="button" className={`btn btn-icon bell ${burst ? 'burst' : ''}`} aria-label={t('Notifications')} onClick={openIt}>{Icon.bell ? Icon.bell() : '🔔'}{unread ? <i className="badge">{unread > 9 ? '9+' : unread}</i> : null}</button>
    {open ? <div className="inbox card" role="dialog"><div className="ih"><b>{t('Notifications')}</b><button type="button" className="btn btn-ghost" onClick={() => setOpen(false)} style={{ height: 28, padding: '0 10px' }}>✕</button></div>
      {items.length ? items.slice(0, 20).map((i, k) => <Link key={k} to={i.kind === 'forum' && i.postId ? `/forum/p/${i.postId}` : i.mint ? `/t/${i.mint}` : `/w/${owner}`} className={`ii ${i.at > seen ? 'new' : ''}`} onClick={() => setOpen(false)}><span>{line(i)}</span><small className="muted">{ago(i.at)} {t('ago')}{i.closesAt ? ` · ${t('closes in')} ` : ''}{i.closesAt ? <Countdown to={i.closesAt} zero={t('now')} /> : null}</small></Link>) : <div className="muted" style={{ padding: 14, fontSize: 13 }}>{t('Nothing yet. Payouts, jackpots and votes on your coins land here.')}</div>}
      <Link to={`/w/${owner}`} className="ii" style={{ justifyContent: 'center', fontWeight: 600 }} onClick={() => setOpen(false)}>{t('Every payment ever →')}</Link></div> : null}
  </span>
}

/** /council - every open vote on the site, closing soonest first, plus recent results. */
/** The proposal's sentence in the viewer's language (ui.274); the server's English label when the change cannot be read. */
const labelOf = (o: { type: string; to: { mode?: Mode; type?: string; label: string } }) => { try { return describeChange({ ...(o.to as unknown as Parameters<typeof describeChange>[0]), type: o.to.type || (o.type !== 'module' ? o.type : undefined) }) || o.to.label } catch { return o.to.label } }
export function CouncilFeed() {
  const c = usePoll(() => api.councilAll(), 20_000).data
  if (!c) return null
  return <>
    {c.open.length ? <div className="tbl council-list"><div className="tr th"><div>{t('Coin')}</div><div>{t('Proposal')}</div><div>{t('Closes')}</div><div>{t('Votes')}</div><div>{t('Quorum')}</div></div>
      {c.open.map(o => <Link key={o.id} to={o.route} className="tr"><div className="cell" data-l={t('Coin')} style={{ display: 'flex', gap: 10, alignItems: 'center' }}><Avatar name={o.symbol} image={o.image} size={28} /><span><b>{o.name}</b> <small className="muted">{o.symbol}</small></span></div><div className="cell" data-l={t('Proposal')}><b>{labelOf(o)}</b>{['creator', 'pause', 'resume'].includes(o.type) ? <small className="tag perp" style={{ marginLeft: 6 }}>{t('emergency')}</small> : o.type === 'fomoTrader' || o.type === 'fomoFees' ? <small className="tag" style={{ marginLeft: 6 }}>👀 fomode</small> : null}{o.reason ? <small className="muted creason-sm">“{o.reason}”</small> : null}</div><div className="cell" data-l={t('Closes')}><Countdown to={o.closesAt} zero={t('tallying…')} /></div><div className="cell" data-l={t('Votes')}>{o.voters || 0}</div><div className="cell" data-l={t('Quorum')}>{o.quorumPct || 10}%</div></Link>)}</div>
      : <div className="empty"><b>{t('No open votes right now')}</b>{t('Any holder with ≥ 0.5% of a coin can open one from the coin page.')}</div>}
    {c.recent.length ? <><div className="section-h" style={{ marginTop: 26 }}><h2>{t('Recent results')}</h2></div><div className="tbl council-list"><div className="tr th"><div>{t('Coin')}</div><div>{t('Proposal')}</div><div>{t('Result')}</div><div>{t('Turnout')}</div><div>{t('When')}</div></div>
      {c.recent.map(r => <Link key={r.id} to={r.route} className="tr"><div className="cell" data-l={t('Coin')} style={{ display: 'flex', gap: 10, alignItems: 'center' }}><Avatar name={r.symbol} image={r.image} size={28} /><span><b>{r.name}</b> <small className="muted">{r.symbol}</small></span></div><div className="cell" data-l={t('Proposal')}>{labelOf(r)}</div><div className="cell" data-l={t('Result')}><b style={{ color: r.passed && !r.applyError ? 'var(--up)' : 'var(--mut)' }}>{r.withdrawn ? t('withdrawn') : r.passed ? (r.applyError ? t('passed, not applied') : t('passed')) : t('failed')}</b></div><div className="cell" data-l={t('Turnout')}>{(r.turnout || 0).toFixed(1)}%</div><div className="cell" data-l={t('When')}>{ago(r.closedAt)} {t('ago')}</div></Link>)}</div></> : null}
  </>
}
export const shortWallet = short
