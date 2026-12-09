import { useEffect, useId, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { SocialLogo } from '../SocialLogo'
import { displayOf, providerLabel } from '../../lib/social'
import { MODE_META, shownMode, type Market, type Mode, type Quote } from '../../lib/api'
import { NONE, ago, num, pct, price, usd } from '../../lib/format'
import { useData, useIsMobile, useLocalState } from '../../lib/hooks'
import { t } from '../../lib/i18n'
import { Avatar, ModeTag, PairTag, Skel, Spark, pairShown } from '../ui'
import { Glyph } from './Glyph'
import { useFeed } from '../Feed'
import { imageUrl } from '../../lib/visuals'
import { localStockLogo } from '../../lib/stockLogos'

export interface TradeSplash { id: number; side: 'buy' | 'sell'; usd: number }
/** The most recent buy/sell per pool from the live feed, so each card can burst a splash the moment a trade lands. */
function useTradeSplashes(): Map<string, TradeSplash> {
  const feed = useFeed(40)
  return useMemo(() => { const map = new Map<string, TradeSplash>(); for (const e of feed) { if ((e.kind === 'buy' || e.kind === 'sell') && e.pool && !map.has(e.pool)) map.set(e.pool, { id: e.id, side: e.kind, usd: e.usd }) } return map }, [feed])
}

import { filterMarkets, paginate, type MarketView as View, type PairCategory as Pair, type MarketSort as Sort } from '../../lib/marketFilters'
export { pairCategory } from '../../lib/marketFilters'
/** Only use a reported change. A small sparkline is not a 24h return. */
function Change({ m }: { m: Market }) {
  const change = Number.isFinite(m.change24h) ? m.change24h : undefined
  return <span className={`market-change ${change == null ? 'muted' : change >= 0 ? 'up' : 'down'}`}>{change == null ? NONE : `${change >= 0 ? '+' : ''}${change.toFixed(2)}%`}</span>
}
export function WatchButton({ pool }: { pool: string }) {
  const [watch, setWatch] = useLocalState<string[]>('ember-watch', [])
  const on = watch.includes(pool)
  return <button type="button" className={`watch-button${on ? ' selected' : ''}`} aria-label={t(on ? 'Remove from watchlist' : 'Add to watchlist')} aria-pressed={on} onClick={() => setWatch(w => w.includes(pool) ? w.filter(x => x !== pool) : [...w, pool])}><Glyph name="star" size={16} fill={on ? 'currentColor' : 'none'} /></button>
}
/** ui.201: the pair's logo as an ember glow behind the chart: it fades out into the card (no ring, no disc), warmed by a soft coral halo, so a card
 *  says what it is paired with at a glance. Purely decorative. */
function PairArt({ m }: { m: Market }) {
  const p = pairShown(m); const src = imageUrl(p.override || localStockLogo(p.ticker) || p.icon); const [broken, setBroken] = useState(false)
  useEffect(() => { setBroken(false) }, [src])
  if (!src || broken) return null
  return <span className="market-pair-glow" aria-hidden="true"><img src={src} alt="" loading="lazy" onError={() => setBroken(true)} /></span>
}
/** ui.201: the card's chart, Ember style: a smooth line across the full width of the card, a soft fill that fades into the card, and a glowing spark
 *  on the latest price. Teal when the window closes up, coral when it closes down. Scales to any card width. */
function EmberSpark({ data }: { data?: number[] }) {
  const id = useId().replace(/:/g, '')
  const d = (data || []).filter(Number.isFinite)
  if (d.length < 2) return <div className="ember-spark empty" aria-hidden="true"><svg viewBox="0 0 200 48" preserveAspectRatio="none"><path d="M0 30H200" /></svg></div>
  const W = 200, H = 48, top = 6, bottom = 44; const min = Math.min(...d), max = Math.max(...d), span = (max - min) || 1
  const pts = d.map((v, i) => [(i / (d.length - 1)) * W, bottom - ((v - min) / span) * (bottom - top)] as const)
  let line = `M${pts[0][0].toFixed(1)} ${pts[0][1].toFixed(1)}`
  for (let i = 0; i < pts.length - 1; i++) { const p0 = pts[i - 1] || pts[i], p1 = pts[i], p2 = pts[i + 1], p3 = pts[i + 2] || p2; const c1x = p1[0] + (p2[0] - p0[0]) / 6, c1y = p1[1] + (p2[1] - p0[1]) / 6, c2x = p2[0] - (p3[0] - p1[0]) / 6, c2y = p2[1] - (p3[1] - p1[1]) / 6; line += ` C${c1x.toFixed(1)} ${Math.min(H, Math.max(0, c1y)).toFixed(1)} ${c2x.toFixed(1)} ${Math.min(H, Math.max(0, c2y)).toFixed(1)} ${p2[0].toFixed(1)} ${p2[1].toFixed(1)}` }
  const up = d[d.length - 1] >= d[0]; const last = pts[pts.length - 1]
  return <div className={`ember-spark ${up ? 'up' : 'down'}`} aria-hidden="true">
    <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none"><defs><linearGradient id={`es${id}`} x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="currentColor" stopOpacity=".26" /><stop offset="1" stopColor="currentColor" stopOpacity="0" /></linearGradient></defs>
      <path className="fill" d={`${line} L${W} ${H} L0 ${H} Z`} fill={`url(#es${id})`} /><path className="line" d={line} /></svg>
    <i className="ember-spark-dot" style={{ left: `${(last[0] / W) * 100}%`, top: `${(last[1] / H) * 100}%` }} />
  </div>
}
export function MarketCard({ m, splash }: { m: Market; splash?: TradeSplash }) {
  const progress = Math.min(1, Math.max(0, m.progress || 0))
  const [burst, setBurst] = useState<TradeSplash | null>(null)
  useEffect(() => { if (!splash) return; setBurst(splash); const timer = setTimeout(() => setBurst(b => (b?.id === splash.id ? null : b)), 1700); return () => clearTimeout(timer) }, [splash?.id])
  return <article className={`market-card${burst ? ` trade-flash-${burst.side}` : ''}`}>
    {burst ? <span key={burst.id} className={`trade-splash ${burst.side}`} aria-hidden="true">{burst.side === 'buy' ? '🟢' : '🔴'} {burst.side === 'buy' ? '+' : '−'}{usd(burst.usd)}</span> : null}
    <div className="market-card-top"><Link to={m.route} className="market-identity"><Avatar name={m.symbol} image={m.image} size={45} square /><span><b>{m.name}{m.creatorX ? <SocialLogo provider={m.creatorX.provider} size={13} className="launched-with" /> : null}</b><small>${m.symbol}<span>·</span>{ago(m.createdAt)}{m.creatorX ? <><span>·</span><span className="launched-by" title={t('Launched by {h} · signed in with {p}', { h: displayOf(m.creatorX), p: providerLabel(m.creatorX.provider) })}>{displayOf(m.creatorX)}</span></> : null}</small></span></Link><WatchButton pool={m.pool} /></div>
    <div className="market-card-tags"><PairTag {...pairShown(m)} small /><ModeTag mode={shownMode(m)} holdersBps={m.holdersBps} small badge={m.listed?.badge} color={m.listed?.color} />{m.curated && <span className="curated-mark" title={t('Curated')}><Glyph name="shield" size={14} /></span>}{m.custodial?.via === 'paybox' ? <span className="curated-mark paybox" title={t('Launched through PayBox')}><img src="/brand/paybox-128.png" width={14} height={14} alt="PayBox" /></span> : null}{m.custodial?.via === 'seeker' ? <span className="curated-mark paybox seeker" title={t('Launched from Ember for Seeker')}><img src="/brand/seeker-128.png" width={14} height={14} alt="Seeker" /></span> : null}{m.via === 'poly' ? <span className="curated-mark paybox poly" title={t('Drafted by POLY')}><img src="/poly/poly.jpg" width={14} height={14} alt="POLY" /></span> : null}</div>
    <div className="market-card-chart"><PairArt m={m} /><div className="market-card-cap"><small>{t('Market cap')}</small><div><strong>{usd(m.marketCapUsd)}</strong><Change m={m} /></div></div><EmberSpark data={m.spark} /></div>
    <div className="market-card-numbers"><span>{t('24h volume')}<b>{usd(m.volume24hUsd)}</b></span><span>{t('Holders')}<b>{num(m.holders, 0)}{m.holdersCapped ? '+' : ''}</b></span></div>
    <div className={`market-curve${m.graduated ? ' graduated' : ''}${m.engine === 'external' ? ' listed' : ''}`}><div><span>{m.engine === 'external' ? (m.listed?.dex ? t('Listed · trades on {d} via Jupiter', { d: m.listed.dex.charAt(0).toUpperCase() + m.listed.dex.slice(1) }) : t('Listed · trades via Jupiter')) : m.graduated ? (m.dlmm ? t('Graduated · DLMM Pro') : t('Graduated to DAMM v2')) : t('Bonding curve')}</span><b>{m.engine === 'external' ? '🏷️' : m.graduated ? <Glyph name="check" size={12} /> : pct(progress)}</b></div><i><em style={{ width: `${m.graduated ? 100 : progress * 100}%` }} /></i></div>
    <Link to={m.route} className="market-card-link">{t('View market')}<Glyph name="arrow" size={15} /></Link>
  </article>
}
export function MarketExplorer({ markets: source, loading: loadingProp, error: errorProp, compact = false, initialView = 'all' }: { markets?: Market[]; loading?: boolean; error?: string; compact?: boolean; initialView?: View }) {
  const data = useData(); const mobile = useIsMobile(); const splashes = useTradeSplashes()
  const markets = source || data.markets, loading = loadingProp ?? data.loading, error = errorProp ?? data.error
  const [query, setQuery] = useState(''); const [view, setView] = useState<View>(initialView); const [pair, setPair] = useState<Pair>('all'); const [mode, setMode] = useState('all')
  const [layout, setLayout] = useLocalState<'grid' | 'list'>('ember-market-layout', 'grid'); const [sort, setSort] = useState<Sort>('cap'); const [page, setPage] = useState(0)
  const [watch] = useLocalState<string[]>('ember-watch', [])
  const rows = useMemo(() => filterMarkets(markets, { query, view, pair, mode, sort, watch, quoteOf: data.quoteOf }), [markets, query, view, pair, mode, sort, watch, data.quoteOf])
  useEffect(() => { setPage(0) }, [query, view, pair, mode, sort])
  const perPage = compact ? 8 : 18; /* ui.200: 18 fills whole rows of 6, 3 or 2 */ const { pages, current, visible } = paginate(rows, page, perPage)
  const reset = () => { setQuery(''); setPair('all'); setMode('all'); setView('all') }
  const views: Array<[View, string]> = [['all', 'All coins'], ['trending', 'Trending'], ['new', 'New launches'], ['graduated', 'Graduated'], ['watch', 'Watchlist']]
  const filters: Array<[Pair, string]> = [['all', 'All pairs'], ['stocks', 'Stocks'], ['memes', 'Memes'], ['crypto', 'Crypto']]
  const isGrid = mobile || layout === 'grid'
  return <section className="market-explorer" aria-label={t('Explore markets')}>
    <div className="market-view-tabs" role="tablist" aria-label={t('Market view')}>{views.map(([id, label]) => <button type="button" key={id} role="tab" aria-selected={view === id} onClick={() => setView(id)} className={view === id ? 'active' : ''}>{id === 'trending' ? <Glyph name="flame" size={15} /> : id === 'watch' ? <Glyph name="star" size={15} /> : null}{t(label)}{id === 'watch' && watch.length > 0 ? <span>{watch.length}</span> : null}</button>)}</div>
    <div className="market-toolbar"><div className="market-pair-tabs" aria-label={t('Filter by pair')}>{filters.map(([id, label]) => <button type="button" key={id} className={pair === id ? 'active' : ''} aria-pressed={pair === id} onClick={() => setPair(id)}>{t(label)}</button>)}</div><div className="market-tools"><label className="market-search"><Glyph name="search" size={15} /><input aria-label={t('Filter markets')} value={query} onChange={e => setQuery(e.target.value)} placeholder={t('Search markets…')} />{query && <button type="button" aria-label={t('Clear search')} onClick={() => setQuery('')}><Glyph name="close" size={13} /></button>}</label><label className="market-select"><span className="sr">{t('Fee module')}</span><select value={mode} onChange={e => setMode(e.target.value)} aria-label={t('Fee module')}><option value="all">{t('All fee modes')}</option><option value="paybox">{t('Launched via PayBox')}</option><option value="poly">{t('Drafted by POLY')}</option>{(Object.keys(MODE_META) as Mode[]).map(m => <option key={m} value={m}>{MODE_META[m].label}</option>)}</select></label><div className="layout-toggle" aria-label={t('Market layout')}><button type="button" aria-label={t('Grid view')} aria-pressed={layout === 'grid'} className={layout === 'grid' ? 'active' : ''} onClick={() => setLayout('grid')}><Glyph name="grid" size={15} /></button><button type="button" aria-label={t('List view')} aria-pressed={layout === 'list'} className={layout === 'list' ? 'active' : ''} onClick={() => setLayout('list')}><Glyph name="list" size={16} /></button></div></div></div>
    <div className="market-result-bar"><span aria-live="polite">{loading && !markets.length ? t('Loading markets…') : t('{n} markets', { n: rows.length })}{view === 'trending' ? ` · ${t('ranked by 24h volume')}` : ''}</span><label>{t('Sort by')}<select aria-label={t('Sort markets')} value={sort} disabled={view === 'new' || view === 'trending'} onChange={e => setSort(e.target.value as Sort)}><option value="volume">{t('24h volume')}</option><option value="cap">{t('Market cap')}</option><option value="newest">{t('Newest')}</option><option value="progress">{t('Curve progress')}</option><option value="holders">{t('Holders')}</option><option value="fees">{t('Fees collected')}</option></select></label></div>
    {error ? <div className="data-warning" role="status"><Glyph name="info" /><span>{markets.length ? t('Showing the last available snapshot. Updates are temporarily unavailable.') : t('Markets could not be loaded. Please try again.')}</span><button type="button" onClick={data.refresh}>{t('Retry')}</button></div> : null}
    {loading && !markets.length ? <div className="market-card-grid">{[0, 1, 2, 3].map(i => <div key={i} className="market-card market-skeleton"><Skel h={45} w={45} /><Skel h={20} w="65%" /><Skel h={55} /><Skel h={12} /></div>)}</div> : !visible.length ? <div className="market-empty"><Glyph name={view === 'watch' ? 'star' : 'search'} size={30} /><h3>{t(view === 'watch' ? 'Your next favorite is out there.' : 'No markets match these filters.')}</h3><p>{t(view === 'watch' ? 'Star a coin to keep it close. Your watchlist is saved on this device.' : 'Try another name, pair, or fee mode.')}</p><button type="button" className="btn btn-ghost" onClick={reset}>{t('Explore all coins')}<Glyph name="arrow" /></button></div> : isGrid ? <div className="market-card-grid">{visible.map(m => <MarketCard m={m} splash={splashes.get(m.pool)} key={m.pool} />)}</div> : <div className="market-table-scroll"><table className="market-table"><thead><tr><th aria-label={t('Watchlist')} /><th>{t('Coin / pair')}</th><th>{t('Price')}</th><th>{t('24h change')}</th><th>{t('Market cap')}</th><th>{t('24h volume')}</th><th>{t('Holders')}</th><th>{t('Trend')}</th><th /></tr></thead><tbody>{visible.map(m => <tr key={m.pool}><td><WatchButton pool={m.pool} /></td><td><Link className="market-identity" to={m.route}><Avatar name={m.symbol} image={m.image} size={38} square /><span><b>{m.name}{m.custodial?.via === 'paybox' ? <img className="paybox-inline" src="/brand/paybox-128.png" width={14} height={14} alt="PayBox" title={t('Launched through PayBox')} /> : null}{m.custodial?.via === 'seeker' ? <img className="paybox-inline" src="/brand/seeker-128.png" width={14} height={14} alt="Seeker" title={t('Launched from Ember for Seeker')} /> : null}{m.via === 'poly' ? <img className="paybox-inline" src="/poly/poly.jpg" width={14} height={14} alt="POLY" title={t('Drafted by POLY')} /> : null}</b><small>${m.symbol}<span>·</span>{m.quoteTicker}</small></span></Link></td><td>{price(m.priceUsd)}</td><td><Change m={m} /></td><td><b>{usd(m.marketCapUsd)}</b><small>{m.graduated ? t('Graduated') : pct(m.progress) + ' ' + t('on curve')}</small></td><td>{usd(m.volume24hUsd)}</td><td>{num(m.holders, 0)}</td><td><Spark data={m.spark} /></td><td><Link className="btn btn-soft btn-sm" to={m.route}>{t('Trade')}<Glyph name="upRight" size={12} /></Link></td></tr>)}</tbody></table></div>}
    {pages > 1 && <div className="market-pagination"><span>{t('Showing {a}–{b} of {n}', { a: current * perPage + 1, b: Math.min((current + 1) * perPage, rows.length), n: rows.length })}</span><button type="button" disabled={current === 0} onClick={() => setPage(Math.max(0, current - 1))} aria-label={t('Previous page')}><Glyph name="chevron" style={{ transform: 'rotate(180deg)' }} size={14} /></button><b>{current + 1} / {pages}</b><button type="button" disabled={current === pages - 1} onClick={() => setPage(current + 1)} aria-label={t('Next page')}><Glyph name="chevron" size={14} /></button></div>}
  </section>
}
