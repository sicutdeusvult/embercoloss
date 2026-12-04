/* 📐 Basis, the shared pieces and the board. A perp is measured against two things: the index it tracks (the gap, drawn from a centre
   line) and time (funding, drawn hour by hour around zero, in the colour of the side that is PAID). The board carries both for every
   market, with what a fixed size costs on the real book. Data: GET /api/solana/basis (solana/basis-http.mjs). */
import { useMemo, type ReactNode } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { t } from '../lib/i18n'
import { Avatar } from './ui'
import { useLocalState, useNow } from '../lib/hooks'
import { bpsText, spanText, usdShort } from '../lib/parity'
import { filterRows, fundingText, paidOf, paidSide, pctText, pxText, REASON_LABEL, signed, stripBars, type BasisBoard, type BasisFlag, type BasisRow, type BasisSource, type BoardFilter, type BoardKind, type BoardPaid, type BoardSort } from '../lib/basis'

/** On a server that reads a test upstream in place of Phoenix: said at the top of every page, so no figure is taken for a market price. */
export function SourceNote({ s }: { s?: BasisSource | null }) {
  if (!s?.fixture) return null
  return <p className="bss-credit fixture" role="note"><b>{t('Test fixtures, not market data')}</b><span>{t('This server reads a test upstream in place of Phoenix. Nothing on this page is a market price.')}</span></p>
}
/** Whose figures these are, and how old. */
export function Credit({ s, at, children }: { s: BasisSource; at?: number | null; children?: ReactNode }) {
  const now = useNow(5000) / 1000
  if (s.fixture) return <p className="bss-credit fixture"><b>{t('Test fixtures, not market data')}</b><span>{t('This server reads a test upstream in place of Phoenix. Nothing on this page is a market price.')}</span></p>
  return <p className="bss-credit"><a href={s.url} target="_blank" rel="noreferrer">{t('Market data: Phoenix')}</a><span>{t('Marks, index prices, order books and settled funding are read from Phoenix’s public API. Jupiter Perps is read from its accounts on Solana.')}</span>{children}{at ? <span className="bss-age">{t('Read {a} ago', { a: spanText(Math.max(0, now - at)) })}</span> : null}</p>
}
/** The gap to the index as a bar from the centre: right of it the perp is rich, left of it cheap. */
export function GapBar({ bps, span = 20 }: { bps: number | null; span?: number }) {
  const reach = typeof bps === 'number' ? Math.min(1, Math.abs(bps) / span) : 0; const side = typeof bps !== 'number' || bps === 0 ? 'flat' : bps > 0 ? 'rich' : 'cheap'
  return <span className={`bss-gap g-${side}`} aria-hidden="true"><i className="bar" style={side === 'rich' ? { left: '50%', width: `${reach * 50}%` } : side === 'cheap' ? { right: '50%', width: `${reach * 50}%` } : undefined} /><i className="mid" /></span>
}
/** A week of funding, six hours a bar, around zero: up when longs pay (shorts are paid), down when shorts pay. */
export function Strip({ strip, label }: { strip: Array<number | null> | null; label?: string }) {
  const bars = stripBars(strip); if (!bars.length) return <span className="bss-strip empty" aria-hidden="true" />
  return <span className="bss-strip" role="img" aria-label={label || t('Funding over the last week')}>{bars.map((b, i) => <i key={i} className={`s-${b.side}`} style={{ height: `${Math.round(b.h * 50)}%` }} />)}</span>
}
/** Funding now, in the colour of the side it pays. */
export const FundingNow = ({ bpsH }: { bpsH: number | null }) => <b className={`bss-paid p-${paidSide(bpsH)}`}>{fundingText(bpsH)}</b>
/** Every reason to be careful: the short name first, the server's own sentence with the numbers after it. */
export function Flags({ flags, empty }: { flags: BasisFlag[]; empty?: ReactNode }) {
  if (!flags.length) return empty ? <p className="bss-clear">{empty}</p> : null
  return <ul className="bss-flags">{flags.map((f, i) => <li key={`${f.code}${i}`} className={`f-${f.level || 'block'}`}><b>{t(REASON_LABEL[f.code] || f.code)}</b><span>{f.text}</span></li>)}</ul>
}
export const Tag = ({ r }: { r: BasisRow }) => (r.status !== 'active' ? <em className="bss-tag t-off">{r.status === 'postOnly' ? t('post only') : r.status === 'paused' ? t('paused') : t('closed')}</em> : r.afterHours ? <em className="bss-tag t-hours">{t('exchange closed')}</em> : r.kind === 'rwa' ? <em className="bss-tag">{t('real-world')}</em> : null)

const KINDS: Array<{ id: BoardKind; label: string }> = [{ id: 'all', label: 'All' }, { id: 'crypto', label: 'Crypto' }, { id: 'rwa', label: 'Real-world' }]
const PAID: Array<{ id: BoardPaid; label: string }> = [{ id: 'any', label: 'Either side' }, { id: 'short', label: 'Shorts are paid' }, { id: 'long', label: 'Longs are paid' }]
const SORTS: Array<{ id: BoardSort; label: string }> = [{ id: 'volume', label: 'Most traded' }, { id: 'funding', label: 'Most funding' }, { id: 'basis', label: 'Widest gap' }, { id: 'cost', label: 'Cheapest to enter' }, { id: 'move', label: 'Moves most' }, { id: 'oi', label: 'Most open interest' }]

/** The board: every market against its index and against time. */
export function Board({ b }: { b: BasisBoard }) {
  const nav = useNavigate(); const [f, setF] = useLocalState<BoardFilter>('ember.basis.board.v1', { q: '', kind: 'all', paid: 'any', sort: 'volume' })
  const rows = useMemo(() => filterRows(b.rows, f), [b.rows, f]); const span = useMemo(() => { const gaps = b.rows.map(r => Math.abs(r.basisBps ?? 0)).sort((x, y) => x - y); const p90 = gaps[Math.min(gaps.length - 1, Math.floor(gaps.length * 0.9))] || 0; return [5, 10, 20, 50, 100, 250].find(s => s >= p90) || 250 }, [b.rows])
  const ph = b.venues.phoenix; const jp = b.venues.jupiter; const size = usdShort(b.refUsd); const paid = useMemo(() => ({ short: b.rows.filter(r => paidOf(r) === 'short').length, long: b.rows.filter(r => paidOf(r) === 'long').length }), [b.rows])
  return <section className="bss-board" aria-label={t('The desk')}>
    <ul className="bss-totals">
      <li><b>{b.count}</b><span>{t('markets on Phoenix')}</span></li>
      <li><b>{usdShort(b.totals.oiUsd)}</b><span>{t('open interest')}</span></li>
      <li><b>{usdShort(b.totals.volumeUsd)}</b><span>{t('traded in 24 hours')}</span></li>
      <li className="split" title={t('By the average of each market’s last 24 settled hours.')}><b><i className="p-short">{paid.short}</i> · <i className="p-long">{paid.long}</i></b><span>{t('markets where shorts are paid · where longs are')}</span></li>
    </ul>
    <div className="bss-filters">
      <div className="seg2" role="group" aria-label={t('Kind of market')}>{KINDS.map(k => <button key={k.id} type="button" className={f.kind === k.id ? 'on' : ''} onClick={() => setF({ ...f, kind: k.id })}>{t(k.label)}</button>)}</div>
      <div className="seg2" role="group" aria-label={t('Which side funding pays')} title={t('By the average of each market’s last 24 settled hours.')}>{PAID.map(k => <button key={k.id} type="button" className={f.paid === k.id ? 'on' : ''} onClick={() => setF({ ...f, paid: k.id })}>{t(k.label)}</button>)}</div>
      <label className="bss-search"><span className="sr-only">{t('Find a market')}</span><input type="search" value={f.q} placeholder={t('Find a market')} onChange={e => setF({ ...f, q: e.target.value })} /></label>
      <label className="bss-sort"><span>{t('Order')}</span><select value={f.sort} onChange={e => setF({ ...f, sort: e.target.value as BoardSort })}>{SORTS.map(s => <option key={s.id} value={s.id}>{t(s.label)}</option>)}</select></label>
    </div>
    <div className="bss-scroll">
      <table className="bss-table">
        <thead><tr>
          <th scope="col">{t('Market')}</th>
          <th scope="col" className="num">{t('Mark')}</th>
          <th scope="col" title={t('The perp’s mark against the index it tracks. Right of the line the perp is rich; left of it, cheap.')}>{t('Gap to index')}</th>
          <th scope="col" title={t('What longs pay shorts for an hour, in basis points of the position. Negative: shorts pay longs. The bars are the last week, six hours each.')}>{t('Funding')}</th>
          <th scope="col" className="num" title={t('What holding a position earns in a day at the last day’s average funding. Negative: it pays.')}>{t('Carry a day')}</th>
          <th scope="col" className="num" title={t('Half the spread, the size walked through the book, and the taker fee, for a position of this size.')}>{t('{s} costs', { s: size })}</th>
          <th scope="col" className="num wide" title={t('The standard deviation of one day’s return over the last week of hourly closes.')}>{t('A normal day')}</th>
          <th scope="col" className="num wide">{t('Open interest')}</th>
          <th scope="col" className="num wide" title={t('The same size opened on Jupiter Perps, where the fill is at the oracle price and the pool lends the position.')}>{t('On Jupiter Perps')}</th>
        </tr></thead>
        <tbody>{rows.map(r => <tr key={r.id} className={r.status !== 'active' ? 'off' : ''} onClick={() => nav(`/basis/${r.symbol}`)}>
          <th scope="row"><Link to={`/basis/${r.symbol}`} onClick={e => e.stopPropagation()} className="bss-mkt"><Avatar name={r.symbol} image={r.logo} size={32} /><span><b>{r.symbol}</b><small>{r.name}</small></span><Tag r={r} /></Link></th>
          <td className="num"><b>{pxText(r.mark)}</b><small className={(r.change24hPct ?? 0) >= 0 ? 'c-up' : 'c-down'}>{pctText(r.change24hPct)}</small></td>
          <td><span className="bss-gapcell"><GapBar bps={r.basisBps} span={span} /><b>{bpsText(r.basisBps)}</b></span></td>
          <td><span className="bss-fund"><span><FundingNow bpsH={r.funding.nowBpsH ?? r.funding.lastBpsH} /><small>{r.funding.annualPct === null ? '' : t('{p} a year', { p: pctText(r.funding.annualPct, 1) })}</small></span><Strip strip={r.strip} /></span></td>
          <td className="num">{r.carryBpsDay ? <><b className={`bss-paid p-${r.carryBpsDay.short > 0 ? 'short' : r.carryBpsDay.short < 0 ? 'long' : 'none'}`}>{t('short {v}', { v: signed(r.carryBpsDay.short, 2) })}</b><small>{t('long {v} bps', { v: signed(r.carryBpsDay.long, 2) })}</small></> : '–'}</td>
          <td className="num">{r.cost ? (r.cost.buyBps !== null ? <><b>{r.cost.buyBps.toFixed(1)} bps</b><small>{t('{u} within 25 bps', { u: usdShort(Math.min(r.cost.askUsd25, r.cost.bidUsd25)) })}</small></> : <><b className="c-mut">{r.cost.fills ? '–' : t('too thin')}</b><small>{t('spread {b}', { b: bpsText(r.cost.spreadBps) })}</small></>) : <span className="bss-wait" aria-label={t('Reading the book')} />}</td>
          <td className="num wide">{r.sigmaDayPct === null ? '–' : `${r.sigmaDayPct.toFixed(1)}%`}</td>
          <td className="num wide"><b>{usdShort(r.oiUsd)}</b><small>{t('{v} traded', { v: usdShort(r.volumeUsd) })}</small></td>
          <td className="num wide">{r.jupiter ? <><b>{r.jupiter.costBps.toFixed(0)} bps</b><small>{t('borrow {b} a day', { b: `${r.jupiter.borrowLongBpsDay.toFixed(1)} bps` })}</small></> : <span className="c-mut">–</span>}</td>
        </tr>)}</tbody>
      </table>
      {!rows.length ? <p className="bss-none">{t('No market matches.')}</p> : null}
    </div>
    <ul className="bss-legend"><li><i className="s-short" />{t('shorts are paid (longs pay)')}</li><li><i className="s-long" />{t('longs are paid (shorts pay)')}</li><li>{t('Fee: {f} bps to take on most markets.', { f: (b.rows.find(r => r.takerBps !== null)?.takerBps ?? 0).toFixed(1) })}</li></ul>
    <Credit s={b.source} at={b.at}>{jp.error ? <span>{t('Jupiter Perps could not be read: {e}', { e: jp.error })}</span> : null}{ph.fundingError ? <span>{t('Settled funding could not be read: {e}', { e: ph.fundingError })}</span> : null}</Credit>
  </section>
}
