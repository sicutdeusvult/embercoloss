/* HEARTH · the markets. One page says how the whole place is doing and shows every coin on it.
   Up top: the title, three figures that count up (what traded today, what coins have paid out, what launched today) and the five
   coins the most money went through. Under it a wall of cards or a list, the same rows either way.
   Two things here carry meaning, not decoration:
     - a coin's chart is drawn as flame: the higher the price stood, the hotter that stretch of the line;
     - a card glows from its lower edge by how much traded on it today (--heat), and a trade landing on it flares it once.
   Every coin here was made by somebody else: a card or a row that cannot be drawn from what the API sent is left out on its own (Hold),
   the rest of the page stays.
   The filters, the sort, the watchlist and the pages are the ones every look shares (lib/marketFilters.ts). */
import { useEffect, useId, useMemo, useState, type CSSProperties } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { MODE_META, shownMode, type Market, type Mode } from '../../lib/api'
import { NONE, ago, num, pct, short, usd } from '../../lib/format'
import { useData, useIsMobile, useLocalState, useToast } from '../../lib/hooks'
import { t } from '../../lib/i18n'
import { config } from '../../lib/config'
import { copyText } from '../../lib/clipboard'
import { useCountUp } from '../../lib/hearth'
import { filterMarkets, paginate, type MarketSort as Sort, type MarketView as View, type PairCategory as Pair } from '../../lib/marketFilters'
import { Avatar, Icon, ModeTag, PairTag, Skel, pairShown } from '../ui'
import { Glyph } from '../redesign/Glyph'
import { WatchButton } from '../redesign/MarketExplorer'
import { useFeed } from '../Feed'
import { Billboard } from '../Floor'
import { Hold } from './Hold'

interface Splash { id: number; side: 'buy' | 'sell'; usd: number }
const PER_PAGE = 24
const finite = (v?: number) => (Number.isFinite(v) ? (v as number) : 0)
const whole = (v: number) => (v >= 1e9 ? `${(v / 1e9).toFixed(2)}B` : v >= 1e7 ? `${(v / 1e6).toFixed(1)}M` : Math.round(v).toLocaleString('en-US'))
function Figure({ value, label, money = false, hint }: { value: number; label: string; money?: boolean; hint?: string }) {
  const v = useCountUp(value)
  return <div className="hx-figure" title={hint}><span>{label}</span><b>{money ? <i>$</i> : null}{whole(v)}</b></div>
}

/** The five coins the most money went through today, the first of them in the middle with a ring of fire around it. */
function Trending({ rows }: { rows: Market[] }) {
  if (rows.length < 3) return null
  const order = [rows[3], rows[1], rows[0], rows[2], rows[4]].filter(Boolean) as Market[]
  return <div className="hx-trend" aria-label={t('Trending')}>
    <span className="hx-trend-h"><Flame />{t('Trending')}</span>
    <div className="hx-trend-row">{order.map(m => <Hold key={m.pool} name={`${String(m.symbol)} among the trending five`}><Link to={m.route} className={m === rows[0] ? 'hx-first' : ''} title={`${m.name} · ${usd(m.volume24hUsd)}`} aria-label={`${m.name}, ${usd(m.volume24hUsd)}`}><Avatar name={m.symbol} image={m.image} size={m === rows[0] ? 58 : 42} /></Link></Hold>)}</div>
    <small>{t('Top 5 by 24h volume')}</small>
  </div>
}
/** A small flame that flickers: the mark of a coin that is hot right now. */
function Flame() { return <svg className="hx-flick" viewBox="0 0 16 18" width="12" height="14" aria-hidden="true"><path className="o" d="M8 .5c.7 3.3 5.5 5.2 5.5 10.4A5.5 5.5 0 0 1 8 16.5a5.5 5.5 0 0 1-5.5-5.6c0-2 1-3.500 2.100-4.600.2 1.300.8 2.200 1.600 2.700C5.900 6 6.700 3 8 .5Z" /><path className="i" d="M8 8.300c.3 1.600 2.500 2.500 2.500 4.700A2.500 2.500 0 0 1 8 15.500a2.500 2.500 0 0 1-2.500-2.500c0-.9.500-1.600 1-2.100.2.700.5 1.100.9 1.300-.2-1.400.100-2.700.600-3.900Z" /></svg> }

/** Only a reported change is shown. A small chart is not a 24h return. */
function Change({ m }: { m: Market }) {
  const c = Number.isFinite(m.change24h) ? (m.change24h as number) : undefined
  if (c == null) return null
  return <span className={`hx-chg ${c >= 0 ? 'up' : 'down'}`}>{c >= 0 ? '▲' : '▼'} {Math.abs(c).toFixed(1)}% <i>{t('24h')}</i></span>
}

/** The chart as flame. A smooth line through the points; its colour runs from ember where the price stood lowest to gold where it stood
 *  highest, with the same light falling under it. The latest price is a live coal at the end of the line. */
function FlameChart({ data, h = 78, bed = true }: { data?: number[]; h?: number; bed?: boolean }) {
  const id = useId().replace(/:/g, ''); const d = (Array.isArray(data) ? data : []).filter(v => typeof v === 'number' && Number.isFinite(v)); const W = 200
  if (d.length < 2) return <div className="hx-chart hx-none" aria-hidden="true"><svg viewBox={`0 0 ${W} ${h}`} preserveAspectRatio="none"><path d={`M0 ${h * 0.6}H${W}`} /></svg></div>
  const top = 7, bottom = h - (bed ? 16 : 5); const min = Math.min(...d), max = Math.max(...d), span = (max - min) || 1
  const pts = d.map((v, i) => [(i / (d.length - 1)) * W, bottom - ((v - min) / span) * (bottom - top)] as const)
  let line = `M${pts[0][0].toFixed(1)} ${pts[0][1].toFixed(1)}`
  for (let i = 0; i < pts.length - 1; i++) { const p0 = pts[i - 1] || pts[i], p1 = pts[i], p2 = pts[i + 1], p3 = pts[i + 2] || p2; const c1x = p1[0] + (p2[0] - p0[0]) / 6, c1y = p1[1] + (p2[1] - p0[1]) / 6, c2x = p2[0] - (p3[0] - p1[0]) / 6, c2y = p2[1] - (p3[1] - p1[1]) / 6; line += ` C${c1x.toFixed(1)} ${Math.min(h, Math.max(0, c1y)).toFixed(1)} ${c2x.toFixed(1)} ${Math.min(h, Math.max(0, c2y)).toFixed(1)} ${p2[0].toFixed(1)} ${p2[1].toFixed(1)}` }
  const last = pts[pts.length - 1]
  return <div className="hx-chart" aria-hidden="true">
    <svg viewBox={`0 0 ${W} ${h}`} preserveAspectRatio="none"><defs>
      <linearGradient id={`hl${id}`} gradientUnits="userSpaceOnUse" x1="0" y1={bottom} x2="0" y2={top}><stop offset="0" className="s0" /><stop offset=".5" className="s1" /><stop offset="1" className="s2" /></linearGradient>
      <linearGradient id={`hf${id}`} x1="0" y1="0" x2="0" y2="1"><stop offset="0" className="f0" /><stop offset=".55" className="f1" /><stop offset="1" className="f2" /></linearGradient></defs>
      {bed ? <path className="bed" d={`${line} L${W} ${h} L0 ${h} Z`} fill={`url(#hf${id})`} /> : null}<path className="halo" d={line} stroke={`url(#hl${id})`} /><path className="line" d={line} stroke={`url(#hl${id})`} /></svg>
    <i className="hx-coal" style={{ left: `${(last[0] / W) * 100}%`, top: `${(last[1] / h) * 100}%` }} />
  </div>
}

/** What is worth knowing about a coin before opening it, in a word each. */
function notes(m: Market): Array<{ k: string; label: string }> {
  const out: Array<{ k: string; label: string }> = []
  if (m.curated) out.push({ k: 'curated', label: t('Curated') })
  if (m.engine === 'external') out.push({ k: 'listed', label: t('Listed') }); else if (m.graduated) out.push({ k: 'grad', label: t('Graduated') })
  if (m.paused) out.push({ k: 'paused', label: t('Paused') })
  if (m.custodial?.via === 'paybox') out.push({ k: 'via', label: 'PayBox' }); if (m.custodial?.via === 'seeker') out.push({ k: 'via', label: 'Seeker' }); if (m.via === 'poly') out.push({ k: 'via', label: 'POLY' })
  return out
}
const feeOf = (m: Market) => (Number.isFinite(m.feeBps) ? `${((m.feeBps as number) / 100).toFixed((m.feeBps as number) % 100 ? 1 : 0)}%` : NONE)
const curveOf = (m: Market) => (m.engine === 'external' ? 1 : m.graduated ? 1 : Math.min(1, Math.max(0, m.progress || 0)))

/** The links a coin carries (X, its site, and its Telegram where there is room). They sit over the card's own link. */
function Links({ m, full = false }: { m: Market; full?: boolean }) {
  if (!m.links?.x && !m.links?.website && !(full && m.links?.telegram)) return null
  return <div className="hx-acts hx-links">
    {m.links?.x ? <a href={m.links.x} target="_blank" rel="noreferrer" aria-label="X" title="X">{Icon.xlogo()}</a> : null}
    {m.links?.website ? <a href={m.links.website} target="_blank" rel="noreferrer" aria-label={t('Website')} title={t('Website')}>{Icon.globe()}</a> : null}
    {full && m.links?.telegram ? <a href={m.links.telegram} target="_blank" rel="noreferrer" aria-label={t('Telegram')} title={t('Telegram')}>{Icon.send()}</a> : null}
  </div>
}
/** The coin's address to copy, and the star. */
function Acts({ m }: { m: Market }) {
  const { push } = useToast()
  const copy = () => { void copyText(m.mint).then(() => push({ kind: 'info', text: t('Contract address copied') })).catch(() => undefined) }
  return <div className="hx-acts"><button type="button" onClick={copy} aria-label={t('Copy address')} title={`${t('Copy address')} · ${short(m.mint, 4)}`}>{Icon.copy()}</button><WatchButton pool={m.pool} /></div>
}

function Card({ m, splash, heat, hot }: { m: Market; splash?: Splash; heat: number; hot: boolean }) {
  const [burst, setBurst] = useState<Splash | null>(null)
  useEffect(() => { if (!splash) return; setBurst(splash); const timer = setTimeout(() => setBurst(b => (b?.id === splash.id ? null : b)), 1800); return () => clearTimeout(timer) }, [splash?.id])
  const p = curveOf(m); const done = p >= 1
  return <article className={`hx-card${burst ? ` flare-${burst.side}` : ''}${done ? ' hx-done' : ''}`} style={{ ['--heat' as string]: heat.toFixed(3), ['--p' as string]: p.toFixed(4) } as CSSProperties}>
    <Link to={m.route} className="hx-card-hit" aria-label={`${m.name} · $${m.symbol}`} />
    {burst ? <span key={burst.id} className={`hx-splash ${burst.side}`} aria-hidden="true">{burst.side === 'buy' ? '+' : '−'}{usd(burst.usd)}</span> : null}
    <div className="hx-card-top"><span className="hx-card-av"><Avatar name={m.symbol} image={m.image} size={42} square />{hot ? <Flame /> : null}</span><b>{m.name}</b><Acts m={m} /><small>{m.symbol}<i>·</i>{ago(m.createdAt)}</small><Links m={m} /></div>
    <div className="hx-card-tags"><ModeTag mode={shownMode(m)} holdersBps={m.holdersBps} small badge={m.listed?.badge} color={m.listed?.color} /><PairTag {...pairShown(m)} small />{m.curated ? <i className="hx-seal" title={t('Curated')}><Glyph name="shield" size={14} /></i> : null}{m.paused ? <span className="hx-note" data-k="paused">{t('Paused')}</span> : null}</div>
    <FlameChart data={m.spark} />
    <div className="hx-cap"><small>{t('Market cap')}<Change m={m} /></small><strong>{usd(m.marketCapUsd)}</strong></div>
    <dl className="hx-stats"><div><dt>{t('24h volume')}</dt><dd>{usd(m.volume24hUsd)}</dd></div><div><dt>{t('Holders')}</dt><dd>{num(m.holders, 0)}{m.holdersCapped ? '+' : ''}</dd></div><div><dt>{t('Fee')}</dt><dd>{feeOf(m)}</dd></div></dl>
    <div className="hx-curve"><span>{m.engine === 'external' ? t('Listed') : m.graduated ? t('Graduated') : t('Bonding curve')}</span><b>{m.engine === 'external' ? (typeof m.listed?.dex === 'string' && m.listed.dex ? m.listed.dex.charAt(0).toUpperCase() + m.listed.dex.slice(1) : '') : m.graduated ? <Glyph name="check" size={12} /> : pct(p)}</b><i /></div>
  </article>
}

function Row({ m, n, heat, hot, top }: { m: Market; n: number; heat: number; hot: boolean; top: number }) {
  const nav = useNavigate(); const p = curveOf(m)
  return <tr style={{ ['--heat' as string]: heat.toFixed(3) } as CSSProperties} onClick={e => { if (!(e.target as HTMLElement).closest('a,button')) nav(m.route) }}>
    <td className="hx-n">{n}</td>
    <td className="hx-coin"><Link to={m.route}><Avatar name={m.symbol} image={m.image} size={40} square /><span><b>{m.name}{hot ? <Flame /> : null}<em>{m.symbol}</em><u>{feeOf(m)}</u></b><small><ModeTag mode={shownMode(m)} holdersBps={m.holdersBps} small badge={m.listed?.badge} color={m.listed?.color} /><PairTag {...pairShown(m)} small /></small></span></Link></td>
    <td className="hx-know">{notes(m).map(x => <span key={x.k + x.label} className="hx-note" data-k={x.k}>{x.label}</span>)}</td>
    <td className="hx-r">{ago(m.createdAt)}</td>
    <td className="hx-r"><b>{usd(m.marketCapUsd)}</b></td>
    <td className="hx-r"><Change m={m} /></td>
    <td className="hx-r hx-vol"><b>{usd(m.volume24hUsd)}</b><i style={{ ['--w' as string]: `${Math.round(Math.sqrt(finite(m.volume24hUsd) / (top || 1)) * 100)}%` } as CSSProperties} /></td>
    <td className="hx-r">{num(m.holders, 0)}{m.holdersCapped ? '+' : ''}</td>
    <td className="hx-prog">{m.engine === 'external' ? <span>{t('Listed')}</span> : m.graduated ? <span className="hx-ok"><Glyph name="check" size={13} />{t('Graduated')}</span> : <span className="hx-meter"><i style={{ ['--w' as string]: `${Math.round(p * 100)}%` } as CSSProperties} /><em>{pct(p)}</em></span>}</td>
    <td className="hx-since"><FlameChart data={m.spark} h={38} bed={false} /></td>
    <td className="hx-end"><div><Links m={m} full /><Acts m={m} /></div></td>
  </tr>
}

export function HearthMarkets({ initialView = 'all' }: { initialView?: View }) {
  const data = useData(); const { markets, loading, error, totals } = data; const mobile = useIsMobile()
  const feed = useFeed(40)
  const splashes = useMemo(() => { const map = new Map<string, Splash>(); for (const e of feed) if ((e.kind === 'buy' || e.kind === 'sell') && e.pool && !map.has(e.pool)) map.set(e.pool, { id: e.id, side: e.kind, usd: e.usd }); return map }, [feed])
  const [query, setQuery] = useState(''); const [view, setView] = useState<View>(initialView); const [pair, setPair] = useState<Pair>('all'); const [mode, setMode] = useState('all')
  const [layout, setLayout] = useLocalState<'grid' | 'list'>('ember-market-layout', 'grid'); const [sort, setSort] = useState<Sort>('cap'); const [page, setPage] = useState(0)
  const [watch] = useLocalState<string[]>('ember-watch', [])
  const rows = useMemo(() => filterMarkets(markets, { query, view, pair, mode, sort, watch, quoteOf: data.quoteOf }), [markets, query, view, pair, mode, sort, watch, data.quoteOf])
  useEffect(() => { setPage(0) }, [query, view, pair, mode, sort])
  const { pages, current, visible } = paginate(rows, page, PER_PAGE)
  // the page's own figures
  const volume = useMemo(() => markets.reduce((a, m) => a + finite(m.volume24hUsd), 0), [markets])
  const today = useMemo(() => { const since = Date.now() / 1000 - 86400; return markets.filter(m => finite(m.createdAt) >= since).length }, [markets])
  // the five busiest, by 24h volume and nothing else: the lists pin featured coins first, a ranking that says "by volume" must not
  const trending = useMemo(() => filterMarkets(markets, { view: 'trending' }).filter(m => finite(m.volume24hUsd) > 0).sort((a, b) => finite(b.volume24hUsd) - finite(a.volume24hUsd) || String(a.pool).localeCompare(String(b.pool))).slice(0, 5), [markets])
  // heat: where a coin's volume today stands among all of them, on a log scale (a coin with ten times the volume is not ten times as bright)
  const scale = useMemo(() => { const v = markets.map(m => finite(m.volume24hUsd)).filter(x => x > 0).sort((a, b) => a - b); if (!v.length) return { lo: 0, hi: 1, top: 1 }; const lo = Math.log(v[Math.floor(v.length * 0.1)] || v[0]), hi = Math.log(v[Math.floor(v.length * 0.94)] || v[v.length - 1]); return { lo, hi: hi > lo ? hi : lo + 1, top: v[v.length - 1] } }, [markets])
  const heatOf = (m: Market) => { const v = finite(m.volume24hUsd); return v > 0 ? Math.min(1, Math.max(0, (Math.log(v) - scale.lo) / (scale.hi - scale.lo))) : 0 }
  const hotSet = useMemo(() => new Set(trending.slice(0, 3).map(m => m.pool)), [trending])
  const reset = () => { setQuery(''); setPair('all'); setMode('all'); setView('all') }
  const views: Array<[View, string, number | null]> = [['all', 'All coins', markets.length], ['trending', 'Trending', null], ['new', 'New launches', null], ['graduated', 'Graduated', null], ['watch', 'Watchlist', watch.length]]
  const pairs: Array<[Pair, string]> = [['all', 'All pairs'], ['stocks', 'Stocks'], ['memes', 'Memes'], ['crypto', 'Crypto']]
  const grid = mobile || layout === 'grid'
  return <div className="wrap page hx-markets">
    <header className="hx-explore">
      <div className="hx-explore-say"><h1 className="hx-title">{t('Markets')}</h1><p>{t('Every coin on Ember, live.')}</p></div>
      <div className="hx-figures">
        <Figure money value={volume} label={t('Volume, last 24 hours')} />
        <Figure money value={finite(totals?.paidUsd)} label={t('Paid out by coins, all time')} hint={t('What the coins on Ember have paid to holders, winners and burns from their fees')} />
        <Figure value={today} label={t('Coins launched, last 24 hours')} />
      </div>
      <Hold name="the trending five" again={trending.map(m => m.pool).join()}><Trending rows={trending} /></Hold>
    </header>
    {config.demo ? <div className="demo-notice"><Glyph name="info" size={15} />{t('Preview environment. Market data is illustrative; real transactions are disabled.')}</div> : null}
    <Billboard />
    <section className="hx-explorer" aria-label={t('Explore markets')}>
      <div className="hx-bar2">
        <div className="hx-views" role="tablist" aria-label={t('Market view')}>{views.map(([id, label, n]) => <button type="button" key={id} role="tab" aria-selected={view === id} onClick={() => setView(id)} className={view === id ? 'on' : ''}>{t(label)}{n != null && (id !== 'watch' || n > 0 || view === id) ? <span>{n.toLocaleString('en-US')}</span> : null}</button>)}</div>
        <div className="hx-tools">
          <div className="hx-seg" role="group" aria-label={t('Filter by pair')}>{pairs.map(([id, label]) => <button type="button" key={id} className={pair === id ? 'on' : ''} aria-pressed={pair === id} onClick={() => setPair(id)}>{t(label)}</button>)}</div>
          <label className="hx-find"><Glyph name="search" size={15} /><input aria-label={t('Filter markets')} value={query} onChange={e => setQuery(e.target.value)} placeholder={t('Search markets…')} />{query ? <button type="button" aria-label={t('Clear search')} onClick={() => setQuery('')}><Glyph name="close" size={13} /></button> : null}</label>
          <label className="hx-pick"><select value={mode} onChange={e => setMode(e.target.value)} aria-label={t('Fee module')}><option value="all">{t('All fee modes')}</option><option value="paybox">{t('Launched via PayBox')}</option><option value="poly">{t('Drafted by POLY')}</option>{(Object.keys(MODE_META) as Mode[]).map(k => <option key={k} value={k}>{MODE_META[k].label}</option>)}</select><Glyph name="down" size={13} /></label>
          <label className="hx-pick hx-sort"><span>{t('Sort by')}</span><select aria-label={t('Sort markets')} value={sort} disabled={view === 'new' || view === 'trending'} onChange={e => setSort(e.target.value as Sort)}><option value="cap">{t('Market cap')}</option><option value="volume">{t('24h volume')}</option><option value="newest">{t('Newest')}</option><option value="progress">{t('Curve progress')}</option><option value="holders">{t('Holders')}</option><option value="fees">{t('Fees collected')}</option></select><Glyph name="down" size={13} /></label>
          <div className="hx-layout" role="group" aria-label={t('Market layout')}><button type="button" aria-label={t('List view')} aria-pressed={layout === 'list'} className={layout === 'list' ? 'on' : ''} onClick={() => setLayout('list')}><Glyph name="list" size={16} /></button><button type="button" aria-label={t('Grid view')} aria-pressed={layout === 'grid'} className={layout === 'grid' ? 'on' : ''} onClick={() => setLayout('grid')}><Glyph name="grid" size={15} /></button></div>
        </div>
      </div>
      {error ? <div className="data-warning" role="status"><Glyph name="info" /><span>{markets.length ? t('Showing the last available snapshot. Updates are temporarily unavailable.') : t('Markets could not be loaded. Please try again.')}</span><button type="button" onClick={data.refresh}>{t('Retry')}</button></div> : null}
      {loading && !markets.length ? <div className="hx-grid">{[0, 1, 2, 3, 4, 5].map(i => <div key={i} className="hx-card hx-skel"><Skel h={42} w={42} /><Skel h={18} w="62%" /><Skel h={70} /><Skel h={14} /></div>)}</div>
        : !visible.length ? <div className="hx-empty"><Glyph name={view === 'watch' ? 'star' : 'search'} size={28} /><h3>{t(view === 'watch' ? 'Your next favorite is out there.' : 'No markets match these filters.')}</h3><p>{t(view === 'watch' ? 'Star a coin to keep it close. Your watchlist is saved on this device.' : 'Try another name, pair, or fee mode.')}</p><button type="button" className="btn btn-ghost" onClick={reset}>{t('Explore all coins')}</button></div>
        : grid ? <div className="hx-grid" key={`${view}-${pair}-${mode}-${sort}-${current}`}>{visible.map((m, i) => <div key={m.pool} className="hx-cell" style={{ ['--i' as string]: Math.min(i, 14) } as CSSProperties}><Hold name={`the card of ${String(m.symbol)}`}><Card m={m} splash={splashes.get(m.pool)} heat={heatOf(m)} hot={hotSet.has(m.pool)} /></Hold></div>)}</div>
        : <div className="hx-list"><table><thead><tr><th className="hx-n">#</th><th>{t('Coin')}</th><th>{t('Good to know')}</th><th className="hx-r">{t('Age')}</th><th className="hx-r">{t('Market cap')}</th><th className="hx-r">{t('24h')}</th><th className="hx-r">{t('24h volume')}</th><th className="hx-r">{t('Holders')}</th><th>{t('Bonding curve')}</th><th>{t('Trend')}</th><th aria-label={t('Watchlist')} /></tr></thead>
          <tbody>{visible.map((m, i) => <Hold key={m.pool} name={`the row of ${String(m.symbol)}`}><Row m={m} n={current * PER_PAGE + i + 1} heat={heatOf(m)} hot={hotSet.has(m.pool)} top={scale.top} /></Hold>)}</tbody></table></div>}
      {pages > 1 ? <div className="hx-pages"><span>{t('Showing {a}–{b} of {n}', { a: current * PER_PAGE + 1, b: Math.min((current + 1) * PER_PAGE, rows.length), n: rows.length })}</span><button type="button" disabled={current === 0} onClick={() => setPage(Math.max(0, current - 1))} aria-label={t('Previous page')}><Glyph name="chevron" style={{ transform: 'rotate(180deg)' }} size={14} /></button><b>{current + 1} / {pages}</b><button type="button" disabled={current === pages - 1} onClick={() => setPage(current + 1)} aria-label={t('Next page')}><Glyph name="chevron" size={14} /></button></div> : null}
    </section>
  </div>
}
