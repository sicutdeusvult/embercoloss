// 🔵 ui.284 · the POLY desk, since ui.330 the second view of /poly (/poly/desk): Polymarket's busiest markets read by POLY, the Super Intelligence of
// Ember: the signals (moves, volume, whales, a close coming), her brief per market (direction, confidence, why, what to watch, the news with sources),
// the alerts, and browser notifications for the markets you follow. The desk is the server's (GET /api/solana/poly); the page only draws it and
// remembers what you follow. The page header (avatar, title, the Talk / Desk switch) belongs to PolyPage.
import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { t } from '../lib/i18n'
import { api, type PolyAlert, type PolyDesk, type PolyMarket, type PolyMarketDetail, type PolySearch } from '../lib/api'
import { config } from '../lib/config'
import { ago, num, short, usd, NONE } from '../lib/format'
import { useDocumentTitle, usePoll, useToast } from '../lib/hooks'
import { Countdown, Skel } from '../components/ui'

const pct = (v: number) => `${Math.round(v * 100)}%`
const pts = (v: number) => `${v > 0 ? '+' : ''}${Math.round(v * 100)}`
const readLs = (k: string): string[] => { try { const v = JSON.parse(localStorage.getItem(k) || '[]'); return Array.isArray(v) ? v.map(String) : [] } catch { return [] } }
const writeLs = (k: string, v: unknown) => { try { localStorage.setItem(k, JSON.stringify(v)) } catch {} }
const ALERT_ICON: Record<PolyAlert['kind'], string> = { new: '🆕', move: '📈', spike: '🔊', whale: '🐋', closing: '⏳', brief: '🔵' }
const DIR_CLASS = { YES: 'yes', NO: 'no', WAIT: 'wait' } as const
const hostOf = (u: string) => { try { return new URL(u).hostname.replace(/^www\./, '') } catch { return '' } } /* 🧠 ui.288: the source behind a news line */

function Line({ points, w = 120, h = 34, color = 'var(--poly-glow)', fill = true }: { points: number[]; w?: number; h?: number; color?: string; fill?: boolean }) {
  if (points.length < 2) return <svg width={w} height={h} />
  const lo = Math.min(...points), hi = Math.max(...points); const span = hi - lo || 0.02; const x = (i: number) => (i / (points.length - 1)) * w; const y = (p: number) => h - 3 - ((p - lo) / span) * (h - 6)
  const d = points.map((p, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(p).toFixed(1)}`).join(' ')
  return <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} className="poly-line" aria-hidden="true">{fill ? <path d={`${d} L${w},${h} L0,${h} Z`} fill={color} opacity=".12" /> : null}<path d={d} fill="none" stroke={color} strokeWidth="1.6" strokeLinejoin="round" /></svg>
}
function Chart({ history, w = 640, h = 180 }: { history: Array<[number, number]>; w?: number; h?: number }) {
  const ps = history.map(x => x[1]); if (ps.length < 2) return <div className="poly-chart empty">{t('No price history yet')}</div>
  const lo = Math.max(0, Math.min(...ps) - 0.03), hi = Math.min(1, Math.max(...ps) + 0.03); const span = hi - lo || 0.05; const x = (i: number) => 44 + (i / (ps.length - 1)) * (w - 56); const y = (p: number) => 10 + (1 - (p - lo) / span) * (h - 34)
  const d = ps.map((p, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(p).toFixed(1)}`).join(' '); const ticks = [lo, lo + span / 2, hi]; const t0 = history[0][0], t1 = history[history.length - 1][0]
  const lab = (ts: number) => new Date(ts * 1000).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
  return <svg viewBox={`0 0 ${w} ${h}`} className="poly-chart" role="img" aria-label={t('Price history, last week')}>
    {ticks.map(v => <Fragment key={v}><line x1={44} x2={w - 12} y1={y(v)} y2={y(v)} className="grid" /><text x={40} y={y(v) + 4} textAnchor="end" className="tick">{pct(v)}</text></Fragment>)}
    <path d={`${d} L${x(ps.length - 1)},${h - 24} L${x(0)},${h - 24} Z`} className="area" /><path d={d} className="stroke" />
    <circle cx={x(ps.length - 1)} cy={y(ps[ps.length - 1])} r="3.5" className="dot" />
    <text x={44} y={h - 6} className="tick">{lab(t0)}</text><text x={w - 12} y={h - 6} textAnchor="end" className="tick">{lab(t1)}</text>
  </svg>
}
function Heat({ v }: { v: number }) { return <span className="poly-heat" title={t('Heat: volume, moves, whales, the close')}><span className="poly-heat-t"><i style={{ width: `${Math.max(4, v)}%` }} /></span><b>{v}</b></span> }
function Direction({ d, c, big = false }: { d: 'YES' | 'NO' | 'WAIT'; c: number; big?: boolean }) { return <span className={`poly-dir ${DIR_CLASS[d]} ${big ? 'big' : ''}`}>{d === 'WAIT' ? t('WAIT') : d}<small>{c}%</small></span> }

function MarketCard({ m, on, followed, onPick }: { m: PolyMarket; on: boolean; followed: boolean; onPick: () => void }) {
  const s = m.signals; const up = s.move24h >= 0
  return <button type="button" className={`poly-card ${on ? 'on' : ''}`} onClick={onPick}>
    <div className="poly-card-h">{m.image ? <img src={m.image} alt="" loading="lazy" /> : <span className="poly-card-ic">🔵</span>}<div className="q">{m.question}{followed ? <span className="poly-fol" title={t('You follow this market')}>🔔</span> : null}</div></div>
    <div className="poly-card-m"><div className="yes"><b>{pct(m.yes)}</b><span className={up ? 'up' : 'down'}>{pts(s.move24h)} {t('pts · 24h')}</span></div><Line points={m.spark} color={up ? 'var(--poly-up)' : 'var(--poly-down)'} /></div>
    <div className="poly-card-f">
      {m.brief ? <Direction d={m.brief.direction} c={m.brief.confidence} /> : <span className="poly-dir none">{t('no brief yet')}</span>}
      <span className="chip">{usd(m.volume24h)} {t('24h')}</span>
      {s.whale ? <span className="chip whale">🐋 {usd(s.whale.usd)}</span> : null}{s.volRatio >= 2 ? <span className="chip spike">🔊 {s.volRatio}×</span> : null}{s.closingHours !== null ? <span className="chip closing">⏳ {s.closingHours < 1 ? t('< 1 h') : `${Math.round(s.closingHours)} h`}</span> : null}
      <Heat v={m.heat} />
    </div>
  </button>
}
function AskPoly({ id, live }: { id: string; live: boolean }) {
  const [q, setQ] = useState(''); const [a, setA] = useState(''); const [busy, setBusy] = useState(false); const { push } = useToast()
  const go = async () => { const v = q.trim(); if (v.length < 3) return; setBusy(true); try { const r = await api.polyAsk(id, v); setA(r.answer) } catch (e) { push({ kind: 'bad', text: String((e as Error)?.message || e).slice(0, 140) }) } finally { setBusy(false) } }
  return <div className="poly-ask"><div className="poly-ask-f"><input value={q} onChange={e => setQ(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') void go() }} placeholder={t('Ask POLY about this market…')} maxLength={400} /><button type="button" className="poly-btn" disabled={busy || q.trim().length < 3} onClick={() => void go()}>{busy ? t('Thinking…') : t('Ask')}</button></div>{a ? <div className="poly-ans"><img src="/poly/poly.jpg" alt="" /><p>{a}</p></div> : null}{!live ? <div className="fine">{t('Demo desk: the live one answers from the market data and the news POLY finds.')}</div> : null}</div>
}
function Detail({ id, live, followed, onFollow }: { id: string; live: boolean; followed: boolean; onFollow: () => void }) {
  const r = usePoll(() => api.polyMarket(id), 60_000, [id]); const d: PolyMarketDetail | null = r.data; const [tab, setTab] = useState<'read' | 'trades' | 'holders' | 'community' | 'alerts'>('read')
  if (!d) return <div className="poly-detail">{r.error ? <div className="poly-empty"><b>{t('This market left the desk')}</b><span>{r.error}</span></div> : <><Skel w={260} h={18} /><div style={{ marginTop: 12 }}><Skel w="100%" h={160} /></div></>}</div>
  const s = d.signals; const b = d.brief; const ends = d.endDate ? new Date(d.endDate) : null; const yesHolders = d.holders.find(h => h.holders.some(x => x.outcomeIndex === 0))?.holders || []; const noHolders = d.holders.find(h => h.holders.some(x => x.outcomeIndex === 1))?.holders || []
  const TABS: Array<[typeof tab, string, number]> = [['read', t('POLY’s read'), 0], ['trades', t('Trades'), d.trades.length], ['holders', t('Holders'), yesHolders.length + noHolders.length], ['community', t('Community'), d.comments.length], ['alerts', t('Alerts'), d.alerts.length]]
  return <div className="poly-detail">
    <div className="poly-detail-h">
      <div><div className="ev">{d.eventTitle || d.category}{d.tags.length ? <span> · {d.tags.slice(0, 3).join(' · ')}</span> : null}</div><h2>{d.question}</h2></div>
      <div className="poly-detail-a"><button type="button" className={`poly-btn sm ${followed ? 'on' : 'ghost'}`} onClick={onFollow}>{followed ? t('Following · alerts on') : t('Follow · get alerts')}</button><a className="poly-btn sm ghost" href={d.url} target="_blank" rel="noreferrer">{t('Trade on Polymarket')} ↗</a></div>
    </div>
    <div className="poly-prices">
      <div className="big"><span>{t('YES')}</span><b>{pct(d.yes)}</b><small>{t('bid {b} · ask {a}', { b: pct(d.bestBid), a: pct(d.bestAsk) })}</small></div>
      <div className="big no"><span>{t('NO')}</span><b>{pct(1 - d.yes)}</b><small>{t('spread {s}¢', { s: Math.round(s.spread * 100) })}</small></div>
      <div className="moves"><span className={s.move1h >= 0 ? 'up' : 'down'}>{pts(s.move1h)} <i>1h</i></span><span className={s.move24h >= 0 ? 'up' : 'down'}>{pts(s.move24h)} <i>24h</i></span><span className={s.move7d >= 0 ? 'up' : 'down'}>{pts(s.move7d)} <i>7d</i></span></div>
    </div>
    <Chart history={d.history} h={150} />
    <div className="poly-stats">
      <div><span>{t('24h volume')}</span><b>{usd(d.volume24h)}</b><small>{s.volRatio ? t('{r}× weekly pace', { r: s.volRatio }) : NONE}</small></div>
      <div><span>{t('Open interest')}</span><b>{d.openInterest ? usd(d.openInterest) : NONE}</b><small>{t('total {v}', { v: usd(d.volume) })}</small></div>
      <div><span>{t('Liquidity')}</span><b>{usd(d.liquidity)}</b><small>{s.wideSpread ? t('wide spread') : t('tight book')}</small></div>
      <div><span>{t('Trades · 24h')}</span><b>{num(s.trades24h, 0)}</b><small>{t('net flow {f}', { f: `${s.flowUsd >= 0 ? '+' : '-'}${usd(Math.abs(s.flowUsd))}` })}</small></div>
      <div><span>{t('Ends')}</span><b>{ends ? ends.toLocaleDateString(undefined, { month: 'short', day: 'numeric' }) : NONE}</b><small>{s.closingHours !== null ? t('{h} h away', { h: Math.round(s.closingHours) }) : ends ? ends.getFullYear() : NONE}</small></div>
      <div><span>{t('Heat')}</span><b>{d.heat}</b><small>{t('of 100')}</small></div>
    </div>
    <div className="poly-tabs">{TABS.map(([k, label, count]) => <button type="button" key={k} className={tab === k ? 'on' : ''} onClick={() => setTab(k)}>{label}{count ? <small>{count}</small> : null}</button>)}</div>
    {tab === 'read' ? <section className={`poly-brief ${b ? DIR_CLASS[b.direction] : 'none'}`}>
      <div className="poly-brief-h"><img src="/poly/poly.jpg" alt="" /><div><b>{t('POLY’s read')}</b><small>{b ? t('{a} ago · {m}{s}', { a: ago(b.at), m: b.agent, s: b.searches ? ` · ${b.searches} ${t('web search(es)')}` : '' }) : t('not briefed yet: the hottest markets are briefed first, every {n} minutes', { n: 60 })}</small></div>{b ? <Direction d={b.direction} c={b.confidence} big /> : null}</div>
      {b ? <>
        <p className="poly-headline">{b.headline}</p>
        <div className="poly-brief-g">
          <div className="why"><h4>{t('Why')}</h4><ul>{b.why.slice(0, 3).map(x => <li key={x}>{x}</li>)}</ul></div>
          <div className="watch"><h4>{t('Watch')}</h4><ul>{b.watch.slice(0, 2).map(x => <li key={x}>{x}</li>)}</ul></div>
          <div className="risks"><h4>{t('Risks')}</h4><ul>{b.risks.slice(0, 2).map(x => <li key={x}>{x}</li>)}</ul></div>
        </div>
        {b.news.length ? <div className="poly-news"><h4>{t('News POLY found')}<small>{b.news.length}</small></h4><div className="poly-news-g">{b.news.slice(0, 3).map(x => <a key={x.url} href={x.url} target="_blank" rel="noreferrer"><b>{x.title || x.url}</b><span>{x.note}</span><i>{hostOf(x.url)}</i></a>)}</div></div> : null}
        {b.note ? <p className="fine">{b.note}</p> : null}
      </> : null}
      <AskPoly id={id} live={live} />
    </section> : null}
    {tab === 'trades' ? <section className="poly-box"><h4>{t('Recent trades')}{s.whale ? <span className="chip whale">🐋 {t('largest {u}', { u: usd(s.whale.usd) })}</span> : null}</h4>
      <div className="poly-trades">{d.trades.slice(0, 12).map((x, i) => <div key={i} className={`tr ${x.side === 'BUY' ? 'buy' : 'sell'}`}><span>{x.side === 'BUY' ? t('Buy') : t('Sell')} {x.outcome}</span><span>{num(x.size, 0)} @ {pct(x.price)}</span><b>{usd(x.size * x.price)}</b><small>{ago(x.timestamp)}</small></div>)}{!d.trades.length ? <div className="fine">{t('No trade indexed yet')}</div> : null}</div>
    </section> : null}
    {tab === 'holders' ? <section className="poly-box"><h4>{t('Top holders')}</h4>
      <div className="poly-holders"><div><b>{t('YES')}</b>{yesHolders.slice(0, 8).map(h => <div key={h.wallet}><span>{h.name || short(h.wallet, 5)}</span><span>{num(h.amount, 0)}</span></div>)}</div><div><b>{t('NO')}</b>{noHolders.slice(0, 8).map(h => <div key={h.wallet}><span>{h.name || short(h.wallet, 5)}</span><span>{num(h.amount, 0)}</span></div>)}</div></div>
      {!yesHolders.length && !noHolders.length ? <div className="fine">{t('No holder indexed yet')}</div> : null}
    </section> : null}
    {tab === 'community' ? <section className="poly-box"><h4>{t('Community')}</h4><div className="poly-comments">{d.comments.slice(0, 8).map(c => <div key={c.id}><b>{c.user || t('anon')}</b> {c.body}<small>{ago(c.at)}</small></div>)}{!d.comments.length ? <div className="fine">{t('No comment on Polymarket yet')}</div> : null}</div></section> : null}
    {tab === 'alerts' ? <section className="poly-box"><h4>{t('Alerts on this market')}</h4><div className="poly-alerts small">{d.alerts.slice(0, 8).map(a => <div key={a.id}><span>{ALERT_ICON[a.kind]}</span><span>{a.text}</span><small>{ago(a.at)}</small></div>)}{!d.alerts.length ? <div className="fine">{t('No alert yet')}</div> : null}</div></section> : null}
  </div>
}

export default function PolyDesk() {
  useDocumentTitle(`POLY desk · ${config.siteName}`); const { push } = useToast()
  const r = usePoll(() => api.poly(), 30_000); const d: PolyDesk | null = r.data
  const [params, setParams] = useSearchParams(); const sel = params.get('m') || ''
  const [filter, setFilter] = useState<'all' | 'moves' | 'whales' | 'closing' | 'briefed' | 'followed'>('all'); const [q, setQ] = useState(''); const [found, setFound] = useState<PolySearch | null>(null)
  const [follow, setFollow] = useState<string[]>(() => readLs('poly-follow')); const [notifyAll, setNotifyAll] = useState<boolean>(() => { try { return localStorage.getItem('poly-notify-all') === '1' } catch { return false } })
  const [perm, setPerm] = useState<string>(() => (typeof Notification !== 'undefined' ? Notification.permission : 'unsupported')); const lastAlert = useRef(0)
  const markets = d?.markets || []; const live = d?.live !== false
  useEffect(() => { if (!sel && markets.length) setParams({ m: markets[0].conditionId }, { replace: true }) }, [sel, markets, setParams])
  const toggleFollow = useCallback((id: string) => { setFollow(f => { const n = f.includes(id) ? f.filter(x => x !== id) : [...f, id]; writeLs('poly-follow', n); return n }) }, [])
  const askPerm = async () => { if (typeof Notification === 'undefined') { push({ kind: 'bad', text: t('This browser has no notifications') }); return } const p = await Notification.requestPermission(); setPerm(p); if (p === 'granted') push({ kind: 'ok', text: t('Alerts on: you will be notified for the markets you follow') }) }
  useEffect(() => { if (!d) return; if (!lastAlert.current) { lastAlert.current = Math.max(0, ...d.alerts.map(a => a.id)); return } const fresh = d.alerts.filter(a => a.id > lastAlert.current); if (!fresh.length) return; lastAlert.current = Math.max(lastAlert.current, ...fresh.map(a => a.id)); if (perm !== 'granted') return; for (const a of fresh.slice(0, 4)) { if (notifyAll || follow.includes(a.conditionId)) { try { new Notification(`${ALERT_ICON[a.kind]} POLY`, { body: a.text, tag: `poly-${a.id}`, icon: '/poly/poly.jpg' }) } catch {} } } }, [d, perm, follow, notifyAll])
  useEffect(() => { if (q.trim().length < 2) { setFound(null); return } const h = setTimeout(() => { api.polySearch(q.trim()).then(setFound).catch(() => setFound(null)) }, 350); return () => clearTimeout(h) }, [q])
  const shown = useMemo(() => markets.filter(m => filter === 'all' ? true : filter === 'moves' ? Math.abs(m.signals.move24h) >= 0.05 || Math.abs(m.signals.move1h) >= 0.03 : filter === 'whales' ? Boolean(m.signals.whale) : filter === 'closing' ? m.signals.closingHours !== null : filter === 'briefed' ? Boolean(m.brief) : follow.includes(m.conditionId)), [markets, filter, follow])
  const alerts24h = d ? d.alerts.filter(a => a.at >= d.now - 86400).length : 0
  const PAGE = 8; const [page, setPage] = useState(0); const [cat, setCat] = useState('all')
  const cats = useMemo(() => ['all', ...Array.from(new Set(markets.map(m => m.category || 'other')))], [markets])
  const listed = useMemo(() => shown.filter(m => cat === 'all' || (m.category || 'other') === cat), [shown, cat])
  const pages = Math.max(1, Math.ceil(listed.length / PAGE)); const pageSafe = Math.min(page, pages - 1); const slice = listed.slice(pageSafe * PAGE, pageSafe * PAGE + PAGE)
  useEffect(() => { setPage(0) }, [filter, cat])
  const CAT_LABEL: Record<string, string> = { all: t('All topics'), politics: t('Politics'), crypto: t('Crypto'), business: t('Business'), tech: t('Tech & science'), culture: t('Culture'), sports: t('Sports'), other: t('Other') }
  return <div className="poly-desk">
      <section className="poly-deskbar">
        <div className="poly-deskbar-t"><p>{t('The busiest prediction markets right now, the signals behind them, POLY’s read on each one, and alerts for the markets you follow.')}</p>
          <div className="poly-hero-s">{d ? <><div><b>{num(markets.length, 0)}</b><span>{t('markets watched')}</span></div><div><b>{num(d.status.briefs, 0)}</b><span>{t('briefs written')}</span></div><div><b>{num(alerts24h, 0)}</b><span>{t('alerts · 24h')}</span></div><div><b>{usd(markets.reduce((a, m) => a + m.volume24h, 0))}</b><span>{t('24h volume on the desk')}</span></div></> : <Skel w={240} h={18} />}</div>
        </div>
        <div className="poly-hero-r">
          <button type="button" className={`poly-btn ${perm === 'granted' ? 'on' : ''}`} onClick={() => void askPerm()}>{perm === 'granted' ? t('Notifications on') : t('Turn on notifications')}</button>
          {perm === 'granted' ? <label className="poly-check"><input type="checkbox" checked={notifyAll} onChange={e => { setNotifyAll(e.target.checked); try { localStorage.setItem('poly-notify-all', e.target.checked ? '1' : '0') } catch {} }} /> {t('every alert, not only the markets I follow')}</label> : null}
        </div>
      </section>
      {d?.alerts.length ? <div className="poly-tape" aria-label={t('Latest alerts')}><div className="poly-tape-i">{[...d.alerts.slice(0, 12), ...d.alerts.slice(0, 12)].map((a, i) => <button type="button" key={`${a.id}-${i}`} onClick={() => setParams({ m: a.conditionId })}><span>{ALERT_ICON[a.kind]}</span>{a.text}<small>{ago(a.at)}</small></button>)}</div></div> : null}
      <div className="poly-grid three">
        <aside className="poly-list">
          <div className="poly-search"><input value={q} onChange={e => setQ(e.target.value)} placeholder={t('Search Polymarket…')} /></div>
          {found ? <div className="poly-found">{found.events.length ? found.events.slice(0, 6).map(ev => <div key={ev.id} className="poly-found-ev"><b>{ev.title}</b>{ev.markets.slice(0, 4).map(m => <a key={m.conditionId} href={m.url} target="_blank" rel="noreferrer"><span>{m.question}</span><b>{pct(m.yes)}</b></a>)}</div>) : <div className="fine">{t('Nothing on Polymarket for that')}</div>}<div className="fine">{t('Search results open on Polymarket; the desk reads its own {n} markets below.', { n: markets.length })}</div></div> : null}
          <div className="poly-filters">{(['all', 'moves', 'whales', 'closing', 'briefed', 'followed'] as const).map(f => <button type="button" key={f} className={filter === f ? 'on' : ''} onClick={() => setFilter(f)}>{{ all: t('All'), moves: t('Moves'), whales: t('Whales'), closing: t('Closing'), briefed: t('Briefed'), followed: t('Following') }[f]}</button>)}
            {cats.length > 2 ? <select className="poly-cat" value={cat} onChange={e => setCat(e.target.value)}>{cats.map(c => <option key={c} value={c}>{CAT_LABEL[c] || c}</option>)}</select> : null}</div>
          {d ? slice.map(m => <MarketCard key={m.conditionId} m={m} on={m.conditionId === sel} followed={follow.includes(m.conditionId)} onPick={() => setParams({ m: m.conditionId })} />) : [0, 1, 2, 3].map(i => <div key={i} className="poly-card"><Skel w="80%" h={14} /><div style={{ marginTop: 10 }}><Skel w={90} h={28} /></div></div>)}
          {d && listed.length > PAGE ? <div className="poly-pager"><button type="button" disabled={pageSafe === 0} onClick={() => setPage(p => Math.max(0, p - 1))}>‹</button><span>{t('{a} to {b} of {n}', { a: pageSafe * PAGE + 1, b: Math.min(listed.length, (pageSafe + 1) * PAGE), n: listed.length })}</span><button type="button" disabled={pageSafe >= pages - 1} onClick={() => setPage(p => Math.min(pages - 1, p + 1))}>›</button></div> : null}
          {d && !listed.length ? <div className="fine" style={{ padding: 12 }}>{filter === 'followed' ? t('Follow a market from its page to see it here and get its alerts.') : t('Nothing in this filter right now.')}</div> : null}
          {d && !markets.length ? <div className="poly-empty"><b>{t('The desk is empty')}</b><span>{d.status.lastError || t('The first refresh runs about 20 seconds after the server starts.')}</span></div> : null}
        </aside>
        <main className="poly-main">
          {sel ? <Detail id={sel} live={live} followed={follow.includes(sel)} onFollow={() => toggleFollow(sel)} /> : <div className="poly-detail"><div className="poly-empty"><b>{t('Pick a market')}</b></div></div>}
        </main>
        <aside className="poly-side">
          <section className="poly-box"><h4>{t('Latest alerts')}</h4><div className="poly-alerts small">{(d?.alerts || []).slice(0, 8).map(a => <button type="button" key={a.id} className="poly-alert-b" onClick={() => setParams({ m: a.conditionId })}><span>{ALERT_ICON[a.kind]}</span><span>{a.text}</span><small>{ago(a.at)}</small></button>)}{d && !d.alerts.length ? <div className="fine">{t('No alert yet')}</div> : null}</div></section>
          {d?.leaderboard.length ? <section className="poly-box"><h4>{t('Today’s top traders on Polymarket')}</h4><div className="poly-board">{d.leaderboard.slice(0, 8).map(x => <div key={x.rank}><span>#{x.rank}</span><b>{x.user || NONE}{x.verified ? ' ✓' : ''}</b><span className={x.pnl >= 0 ? 'up' : 'down'}>{x.pnl >= 0 ? '+' : ''}{usd(x.pnl)}</span><small>{usd(x.volume)}</small></div>)}</div></section> : null}
          {d ? <div className="poly-status">{t('Source: Polymarket Gamma, CLOB and Data API v2 · agent {m} · refreshed {a} ago · next in', { m: d.status.agent ? d.status.model : t('off (no key)'), a: ago(d.at) })} <Countdown to={d.nextAt} zero={t('now')} />{d.status.search ? ` · ${t('web search on')}` : ''}{d.status.lastError ? <span className="bad"> · {d.status.lastError}</span> : null}{!live ? ` · ${t('demo figures')}` : ''}
            {d.status.budget ? <div className="poly-budget">{t('Today (UTC): {b} brief(s){bc} · {s} search(es){sc} · {q} question(s){qc} · {ti} tokens in, {to} out · {k} re-brief(s) skipped as unchanged', { b: num(d.status.budget.briefs, 0), bc: d.status.budget.caps.briefs ? ` / ${num(d.status.budget.caps.briefs, 0)}` : '', s: num(d.status.budget.searches, 0), sc: d.status.budget.caps.searches ? ` / ${num(d.status.budget.caps.searches, 0)}` : '', q: num(d.status.budget.asks, 0), qc: d.status.budget.caps.asks ? ` / ${num(d.status.budget.caps.asks, 0)}` : '', ti: num(d.status.budget.tokensIn, 0), to: num(d.status.budget.tokensOut, 0), k: num(d.status.budget.skipped, 0) })}{d.status.paused ? <span className="bad"> · {d.status.paused}</span> : null}</div> : null}</div> : null}
        </aside>
      </div>
      <p className="fine poly-fine">{t('POLY reads the market: prices are probabilities set by traders, a brief is a read of the data and the news, never financial advice. Trading happens on polymarket.com, in your own account.')}</p>
  </div>
}
