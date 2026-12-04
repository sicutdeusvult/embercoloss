/* ⚖️ Parity, the shared pieces and the board. Everything the desk shows is a distance from par, so the one drawing rule is the centre
   line: the rail plots the whole board on it, each row carries a gauge that grows from it, and the pages of one token reuse both.
   Data: GET /api/solana/parity (solana/parity-http.mjs). The numbers on the token side are Coingecko's; the page says so next to them. */
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { t } from '../lib/i18n'
import { Avatar } from './ui'
import { useLocalState, useNow } from '../lib/hooks'
import { bpsText, filterRows, FLAG_LABEL, gaugeOf, issuersOf, LEVEL_LABEL, priceText, railLayout, SESSION_LABEL, sideOf, spanText, usdShort, type BoardFilter, type BoardSort, type ParityAttribution, type ParityBoard, type ParityFlag, type ParityLevel, type ParityRow, type ParitySession } from '../lib/parity'

/** "Powered by Coingecko API", beside the data it covers, with the other sources named for what is theirs. */
export function Attribution({ a, board, at }: { a: ParityAttribution; board?: ParityBoard | null; at?: number | null }) {
  const now = useNow(5000) / 1000
  if (a.fixture) return <p className="pty-credit fixture"><b>{t('Test fixtures, not market data')}</b><span>{t('This server reads a test upstream ({h}) in place of the Coingecko API. Nothing on this page is a market price.', { h: a.host || '?' })}</span></p>
  return <p className="pty-credit">
    <a href={a.url} target="_blank" rel="noreferrer" title={a.covers}>{t('Powered by Coingecko API')}</a>
    <span>{t('Onchain prices, pools, depth, volume, trades and the real-world-asset map.')}</span>
    {board ? <span>{t('Share prices: {s}.', { s: board.sources.pyth.on && board.sources.pyth.prices ? `Pyth, ${t('Jupiter stocks directory')}` : t('Jupiter stocks directory') })} {t('Multipliers: {s}.', { s: t(board.sources.multipliers.from) })}</span> : null}
    {at ? <span className="pty-age">{t('Read {a} ago', { a: spanText(Math.max(0, now - at)) })}</span> : null}
  </p>
}

/** On a server that reads a test upstream instead of Coingecko: said at the top of the page too, so no figure is ever taken for a market price. */
export function FixtureNote({ a }: { a?: ParityAttribution | null }) {
  if (!a?.fixture) return null
  return <p className="pty-credit fixture" role="note" style={{ margin: '0 0 16px' }}><b>{t('Test fixtures, not market data')}</b><span>{t('This server reads a test upstream ({h}) in place of the Coingecko API. Nothing on this page is a market price.', { h: a.host || '?' })}</span></p>
}

/** Which session the US market is in, and when the regular one opens if it is not open now. */
export function SessionPill({ session }: { session: ParitySession }) {
  const now = useNow(30_000) / 1000; const wait = Math.max(0, session.nextOpenAt - now)
  return <span className={`pty-session s-${session.id}`} title={session.regular ? t('The US market is open: the share is trading and its price is live.') : t('Outside the regular session the share trades thinly or not at all, so the gap to it says less.')}>
    <i aria-hidden="true" />{t(SESSION_LABEL[session.id])}{session.holiday ? ` (${t('holiday')})` : ''}{session.regular ? null : <small>{t('opens in {a}', { a: spanText(wait) })}</small>}
  </span>
}

/** The gap as a bar from the centre: left of par is cheaper than the share, right is dearer. `cap` draws a mark where a cap sits. */
export function Gauge({ bps, span = 100, cap, wide = false }: { bps: number | null; span?: number; cap?: number | null; wide?: boolean }) {
  const g = gaugeOf(bps, span); const capPos = typeof cap === 'number' ? 50 + Math.max(-1, Math.min(1, cap / span)) * 50 : null
  return <span className={`pty-gauge g-${g.side}${wide ? ' wide' : ''}${g.clipped ? ' clipped' : ''}`} aria-hidden="true">
    <i className="bar" style={g.side === 'under' ? { right: '50%', width: `${g.reach * 50}%` } : g.side === 'over' ? { left: '50%', width: `${g.reach * 50}%` } : undefined} />
    <i className="par" />{capPos !== null ? <i className="cap" style={{ left: `${capPos}%` }} /> : null}
  </span>
}
export const GapText = ({ bps }: { bps: number | null }) => <b className={`pty-gap g-${sideOf(bps)}`}>{bpsText(bps)}</b>
export const LevelTag = ({ level }: { level: ParityLevel }) => <span className={`pty-level l-${level}`}>{t(LEVEL_LABEL[level])}</span>
/** Every reason to be careful, the short name first, the server's own sentence with the numbers after it. */
export function Flags({ flags, empty }: { flags: Array<ParityFlag | { code: string; text: string; level?: string }>; empty?: ReactNode }) {
  if (!flags.length) return empty ? <p className="pty-clear">{empty}</p> : null
  return <ul className="pty-flags">{flags.map((f, i) => <li key={`${f.code}${i}`} className={`f-${f.level || 'block'}`}><b>{t(FLAG_LABEL[f.code] || f.code)}</b><span>{f.text}</span></li>)}</ul>
}

/** The axis that fits the board: the smallest of the usual spans that holds nine tokens in ten. */
export function spanFor(rows: ParityRow[]): number { const gaps = rows.map(r => r.premiumBps).filter((v): v is number => typeof v === 'number').map(Math.abs).sort((a, b) => a - b); if (!gaps.length) return 100; const p90 = gaps[Math.min(gaps.length - 1, Math.floor(gaps.length * 0.9))]; return [25, 50, 100, 250, 500, 1000].find(s => s >= p90) || 1000 }

/** The rail: the whole board on one axis. Par is the gold line in the middle; a dot is a token, larger when its pools are deeper,
 *  hollow when the desk says to be careful, faint when it is not buyable. The dots move when the market does. */
export function Rail({ rows, hot, onHot, span }: { rows: ParityRow[]; hot: string; onHot: (mint: string) => void; span: number }) {
  const box = useRef<HTMLDivElement>(null); const [w, setW] = useState(0); const nav = useNavigate()
  useEffect(() => { const el = box.current; if (!el) return; const measure = () => setW(Math.floor(el.clientWidth)); measure(); const ro = typeof ResizeObserver === 'function' ? new ResizeObserver(measure) : null; ro?.observe(el); return () => ro?.disconnect() }, [])
  const lay = useMemo(() => (w > 0 ? railLayout(rows, { width: w, span, pad: 18, maxR: w < 520 ? 7 : 10 }) : null), [rows, w, span])
  const up = Math.max(26, (lay?.up || 0) + 8), down = Math.max(26, (lay?.down || 0) + 8); const h = up + down + 30; const half = Math.max(1, w / 2 - 18); const ticks = [-1, -0.5, 0, 0.5, 1]
  const hotDot = lay?.dots.find(d => d.mint === hot) || null
  /* the two ends of what can be bought are named without a hover: the cheapest against its share and the dearest */
  const marks = useMemo(() => { const live = (lay?.dots || []).filter(d => d.level !== 'avoid'); if (live.length < 2) return []; const lo = live.reduce((a, d) => (d.bps < a.bps ? d : a)); const hi = live.reduce((a, d) => (d.bps > a.bps ? d : a)); return lo.mint === hi.mint || Math.abs(hi.x - lo.x) < 130 ? [lo] : [lo, hi] }, [lay])
  return <div className="pty-rail" ref={box}>
    {lay ? <svg width={w} height={h} role="img" aria-label={t('Every token on the desk by its gap to the share: cheaper than the share on the left of par, dearer on the right.')}>
      <line className="axis" x1={18} x2={w - 18} y1={up} y2={up} />
      {ticks.map(k => <g key={k} transform={`translate(${w / 2 + k * half},0)`}>
        <line className={k === 0 ? 'par' : 'tick'} y1={k === 0 ? 4 : up - 4} y2={k === 0 ? up + down : up + 4} />
        <text y={h - 6} textAnchor={k === -1 ? 'start' : k === 1 ? 'end' : 'middle'} className={k === 0 ? 'par' : ''}>{k === 0 ? t('par') : bpsText(k * span)}</text>
      </g>)}
      {lay.dots.map(d => <circle key={d.mint} className={`dot d-${d.side} l-${d.level}${d.mint === hot ? ' hot' : ''}${d.clipped ? ' clipped' : ''}`} r={d.r} style={{ transform: `translate(${d.x}px, ${up + d.y}px)` }}
        onMouseEnter={() => onHot(d.mint)} onMouseLeave={() => onHot('')} onClick={() => nav(`/parity/${d.symbol}`)}><title>{`${d.symbol} ${bpsText(d.bps)}`}</title></circle>)}
      {hotDot ? null : marks.map(d => <text key={d.mint} className="mark" x={Math.max(60, Math.min(w - 60, d.x))} y={Math.max(11, up + d.y - d.r - 6)} textAnchor="middle">{`${d.symbol} ${bpsText(d.bps)}`}</text>)}
      {hotDot ? <text className="callout" x={Math.max(60, Math.min(w - 60, hotDot.x))} y={Math.max(11, up + hotDot.y - hotDot.r - 6)} textAnchor="middle">{`${hotDot.symbol} ${bpsText(hotDot.bps)}`}</text> : null}
    </svg> : <div style={{ height: 96 }} />}
    <div className="pty-rail-ends"><span>{t('Cheaper than the share')}{lay?.clippedUnder ? <em>{t('{n} beyond the axis', { n: lay.clippedUnder })}</em> : null}</span><span>{lay?.clippedOver ? <em>{t('{n} beyond the axis', { n: lay.clippedOver })}</em> : null}{t('Dearer than the share')}</span></div>
  </div>
}

const SORTS: Array<{ id: BoardSort; label: string }> = [{ id: 'volume', label: 'Busiest' }, { id: 'discount', label: 'Cheapest against the share' }, { id: 'premium', label: 'Dearest against the share' }, { id: 'gap', label: 'Widest gap' }, { id: 'depth', label: 'Deepest' }, { id: 'name', label: 'A to Z' }]
/** One line under the rail: where the board stands as a whole, in words. */
function Standing({ b }: { b: ParityBoard }) {
  const s = b.summary; const m = s.medianPremiumBps
  return <p className="pty-standing">
    {typeof m === 'number' ? <span>{t('The middle token trades {g} against its share.', { g: bpsText(m) })}</span> : null}
    <span>{t('{d} under par, {p} over, of {n} with a share price.', { d: s.discounts, p: s.premiums, n: s.priced })}</span>
    <span>{t('{v} traded in 24 hours across {l} of pool depth.', { v: usdShort(s.volume24hUsd), l: usdShort(s.liquidityUsd) })}</span>
  </p>
}

/** The board: the rail, the filters and one row per token. */
export function Board({ b }: { b: ParityBoard }) {
  const [filter, setFilter] = useLocalState<BoardFilter>('ember-parity-filter', { q: '', issuer: '', buyable: false, sort: 'volume' }); const [hot, setHot] = useState(''); const nav = useNavigate()
  const issuers = useMemo(() => issuersOf(b.rows), [b.rows]); const rows = useMemo(() => filterRows(b.rows, { ...filter, issuer: issuers.includes(filter.issuer) ? filter.issuer : '' }), [b.rows, filter, issuers])
  const span = useMemo(() => spanFor(b.rows), [b.rows]); const set = (p: Partial<BoardFilter>) => setFilter(f => ({ ...f, ...p }))
  return <>
    {!b.session.regular ? <p className="pty-note">{b.session.trading ? t('The US market is outside its regular session. The share trades thinly now, so a gap is partly an opinion about the next open and less a price to trade against.') : t('The US market is closed. The share price below is its last print, so a gap is an opinion about the next open, not a discount to collect.')}</p> : null}
    {b.sources.coingecko.stale || b.sources.directory.stale ? <p className="pty-note warn">{b.sources.coingecko.stale ? t('Coingecko could not be reached just now: the token figures are the last ones it sent, and nothing can be bought on them.') : t('The share prices could not be refreshed just now: the references are ageing, and the desk stops buying when they are stale.')}</p> : null}
    <Rail rows={rows} hot={hot} onHot={setHot} span={span} />
    <Standing b={b} />
    <div className="pty-bar">
      <label className="pty-search"><span className="sr-only">{t('Search the desk')}</span><input type="search" value={filter.q} onChange={e => set({ q: e.target.value })} placeholder={t('Search a token, a share or a mint')} /></label>
      <div className="pty-chips" role="group" aria-label={t('Issuer')}>
        <button type="button" className={`chip-sm${!filter.issuer ? ' on' : ''}`} onClick={() => set({ issuer: '' })}>{t('All issuers')}</button>
        {issuers.slice(0, 6).map(i => <button key={i} type="button" className={`chip-sm${filter.issuer === i ? ' on' : ''}`} onClick={() => set({ issuer: filter.issuer === i ? '' : i })}>{i}</button>)}
      </div>
      <label className="pty-check"><input type="checkbox" checked={filter.buyable} onChange={e => set({ buyable: e.target.checked })} />{t('Hide what is not buyable')}</label>
      <label className="pty-sort"><span>{t('Order')}</span><select value={filter.sort} onChange={e => set({ sort: e.target.value as BoardSort })}>{SORTS.map(s => <option key={s.id} value={s.id}>{t(s.label)}</option>)}</select></label>
    </div>
    <div className="pty-table-wrap">
      <table className="pty-table">
        <thead><tr>
          <th scope="col">{t('Token')}</th>
          <th scope="col" className="num c-share" title={t('What one share costs when it is bought as this token: the pool price divided by the shares one token stands for.')}>{t('A share, as the token')}</th>
          <th scope="col" className="num c-ref" title={t('The price of the share itself, with where it was read and how long ago.')}>{t('The share')}</th>
          <th scope="col" className="c-gap" title={t('The token’s share price over the share’s, in basis points. Left of the line is cheaper than the share.')}>{t('Gap to the share')}</th>
          <th scope="col" className="num c-depth" title={t('The largest buy that stays within half a percent of the pool price, worked from the token the pools hold. An estimate: Jupiter’s quote is the fill.')}>{t('Buy within 0.5%')}</th>
          <th scope="col" className="num c-vol">{t('24h volume')}</th>
          <th scope="col">{t('The desk says')}</th>
        </tr></thead>
        <tbody>{rows.map(r => <tr key={r.mint} className={`${r.mint === hot ? 'hot ' : ''}l-${r.level}`} onMouseEnter={() => setHot(r.mint)} onMouseLeave={() => setHot('')} onClick={() => nav(`/parity/${r.symbol}`)}>
          <th scope="row"><Link to={`/parity/${r.symbol}`} onClick={e => e.stopPropagation()} className="pty-tok"><Avatar name={r.symbol} image={r.icon} size={32} /><span><b>{r.symbol}</b><small>{r.underlyingName || r.name}{r.issuer ? <i>{r.issuer}</i> : null}</small></span></Link></th>
          <td className="num c-share"><b>{priceText(r.price.shareUsd)}</b>{Math.abs(r.multiplier.value - 1) > 1e-9 ? <small title={t('One token stands for {m} shares.', { m: r.multiplier.value.toFixed(6) })}>×{r.multiplier.value.toFixed(4)}</small> : null}</td>
          <td className="num c-ref">{r.reference ? <><span>{priceText(r.reference.usd)}</span><small>{r.underlying} {spanText(r.reference.ageS)}</small></> : <span className="muted">{t('none')}</span>}</td>
          <td className="c-gap"><Gauge bps={r.premiumBps} span={span} /><GapText bps={r.premiumBps} /></td>
          <td className="num c-depth">{r.liquidity.pools ? <>{r.liquidity.complete === false ? <abbr className="pty-floor" title={t('Only this token’s deepest pool is counted so far, so at least this much fits. Its page counts every pool.')}>≥</abbr> : null}{usdShort(r.liquidity.buy50Usd)}</> : '–'}</td>
          <td className="num c-vol">{usdShort(r.volume24hUsd)}</td>
          <td><LevelTag level={r.level} />{r.flags[0] ? <small className="pty-why" title={r.flags.map(f => f.text).join(' ')}>{t(FLAG_LABEL[r.flags[0].code] || r.flags[0].code)}{r.flags.length > 1 ? ` +${r.flags.length - 1}` : ''}</small> : null}</td>
        </tr>)}</tbody>
      </table>
      {!rows.length ? <p className="pty-empty">{t('No token matches. Clear the search or the filters.')}</p> : null}
    </div>
    <Attribution a={b.attribution} board={b} at={b.at} />
  </>
}
