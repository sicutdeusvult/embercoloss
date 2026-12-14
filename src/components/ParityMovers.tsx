/* ⚖️ Parity, the movers: which tokenized stocks on Solana moved the most over a stretch, both ways, and where each stands against its
   share now. Two lists side by side, the rises and the falls, and in every row the same centre line the rest of the desk draws from.
   Whose number is whose: the move, the market cap and the volume on every venue are Coingecko's (its megafilter for coins, read by
   this server with its own key); the gap, the share's own move and where the gap started are the desk's.
   What is listed: most of what Coingecko files under the category trades elsewhere and the desk does not carry it, so the view opens on
   the tokens the desk can say something about, each with its place in Coingecko's order, and everything else is one choice away.
   Data: GET /api/solana/parity/movers (solana/parity-http.mjs). */
import { useMemo, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { api } from '../lib/api'
import { t } from '../lib/i18n'
import { useLocalState, useNow, usePoll } from '../lib/hooks'
import { Avatar, Skel } from './ui'
import { bpsText, categoryText, FLAG_LABEL, LEVEL_LABEL, MOVERS_WINDOW_LABEL, moversPick, moveSide, moveText, spanText, usdRound, usdShort, type MoversWindow, type ParityAttribution, type ParityBoard, type ParityMover, type ParityMoversSide } from '../lib/parity'
import { GapText, Gauge, spanFor } from './Parity'

/* what the server offers by default; its answer carries the same lists, and the choices follow the answer once it is in */
const WINDOWS: MoversWindow[] = ['1h', '24h', '7d', '30d']; const VOLUMES = [0, 10_000, 100_000, 1_000_000]
type Scope = 'desk' | 'all'
type Pick = { window: string; minVolume: number; scope?: Scope }

/** Whose figures these are: Coingecko's for the token as a coin, the desk's for the gap. */
function Credit({ a, at }: { a: ParityAttribution; at?: number | null }) {
  const now = useNow(5000) / 1000
  if (a.fixture) return <p className="pty-credit fixture"><b>{t('Test fixtures, not market data')}</b><span>{t('This server reads a test upstream ({h}) in place of the Coingecko API. Nothing on this page is a market price.', { h: a.host || '?' })}</span></p>
  return <p className="pty-credit">
    <a href={a.url} target="_blank" rel="noreferrer" title={a.covers}>{t('Powered by Coingecko API')}</a>
    <span>{t('The moves, the market caps and the volume on every venue: Coingecko’s megafilter for coins.')}</span>
    <span>{t('The gap, the share’s own move and the depth: this desk.')}</span>
    {at ? <span className="pty-age">{t('Read {a} ago', { a: spanText(Math.max(0, now - at)) })}</span> : null}
  </p>
}

/** One mover. A token the desk carries opens its page; a coin it does not carry is a row with no gap and nowhere to go. */
function Row({ m, span, place }: { m: ParityMover; span: number; place: number }) {
  const nav = useNavigate(); const d = m.desk; const side = moveSide(m.movePct)
  const why = d && d.level !== 'ok' ? `${t(LEVEL_LABEL[d.level])}${d.flag ? ` · ${t(FLAG_LABEL[d.flag] || d.flag)}` : ''}` : ''
  const rank = <span className="pty-rank" title={t('Its place in Coingecko’s order on this side: 1 moved the most.')}>{place}</span>
  return <tr className={d ? `l-${d.level}` : 'off'} onClick={d ? () => nav(`/parity/${d.symbol}`) : undefined}>
    <th scope="row">{d
      ? <Link to={`/parity/${d.symbol}`} onClick={e => e.stopPropagation()} className="pty-tok">{rank}<Avatar name={m.symbol} image={m.image} size={30} /><span><b>{m.symbol}</b><small><span className="nm">{d.underlyingName || m.name}</span>{d.issuer ? <i className="iss">{d.issuer}</i> : null}</small></span></Link>
      : <span className="pty-tok">{rank}<Avatar name={m.symbol} image={m.image} size={30} /><span><b>{m.symbol}</b><small><span className="nm">{m.name}</span><i>{t('not on the desk')}</i></small></span></span>}</th>
    <td className="num"><b className={`pty-move m-${side}`}>{moveText(m.movePct)}</b>{d && typeof d.shareMovePct === 'number' ? <small title={t('What the share itself did over the same stretch, from the desk’s own record of its price.')}>{t('share {p}', { p: moveText(d.shareMovePct) })}</small> : null}</td>
    <td className="c-gap">{d
      ? <><Gauge bps={d.premiumBps} span={span} /><GapText bps={d.premiumBps} />{d.then ? <small title={t('Where the gap stood one stretch ago, from the desk’s own record.')}>{t('from {g}', { g: bpsText(d.then.premiumBps) })}</small> : why ? <small title={why}>{why}</small> : null}</>
      : <span className="muted" title={t('The desk has no share price for this token, so it has no gap to show.')}>–</span>}</td>
    <td className="num c-vol">{usdShort(m.volume24hUsd)}<small>{t('cap {v}', { v: usdShort(m.marketCapUsd) })}</small></td>
  </tr>
}

/** One side of the movers: the rises, or the falls. */
function Side({ title, empty, s, span, windowLabel, scope, onAll }: { title: string; empty: string; s: ParityMoversSide; span: number; windowLabel: string; scope: Scope; onAll: () => void }) {
  const read = typeof s.read === 'number' ? s.read : s.rows.length; const total = typeof s.total === 'number' ? s.total : null
  const placed = s.rows.map((m, i) => ({ m, place: typeof m.rank === 'number' ? m.rank : i + 1 })); const shown = scope === 'desk' ? placed.filter(x => x.m.desk) : placed
  /* what the list is a part of, in the heading's small print: the desk's tokens among what was read, or how far the reading went */
  const count = !read ? '' : scope === 'desk'
    ? (total !== null && total > read ? t('{n} on the desk among the first {r} of {m}', { n: shown.length, r: read, m: total }) : t('{n} on the desk of {m}', { n: shown.length, m: read }))
    : (total !== null && total > read ? t('the first {n} of {m}', { n: read, m: total }) : '')
  return <section className="pty-sec pty-movers-side">
    <h2>{title}{count ? <small>{count}</small> : null}</h2>
    <div className="pty-table-wrap">
      <table className="pty-table movers">
        <thead><tr>
          <th scope="col">{t('Token')}</th>
          <th scope="col" className="num" title={t('How far the token’s price moved over the stretch, as Coingecko measures it across every venue the coin trades on.')}>{windowLabel}</th>
          <th scope="col" className="c-gap" title={t('The token’s share price over the share’s, in basis points, right now. Left of the line is cheaper than the share.')}>{t('Gap now')}</th>
          <th scope="col" className="num c-vol" title={t('What the coin traded in 24 hours on every venue Coingecko tracks, and its market cap.')}>{t('Traded, 24h')}</th>
        </tr></thead>
        <tbody>{shown.map(x => <Row key={x.m.id} m={x.m} span={span} place={x.place} />)}</tbody>
      </table>
      {!read ? <p className="pty-empty">{empty}</p>
        : !shown.length ? <p className="pty-empty">{t('The desk carries none of the {r} tokens read on this side.', { r: read })} <button type="button" className="pty-linkbtn" onClick={onAll}>{t('Show everything listed')}</button></p> : null}
    </div>
  </section>
}

/** The movers: the stretch and the floor to choose, one line that counts both sides, the two lists, and whose figures they are. */
export function Movers({ b }: { b: ParityBoard }) {
  /* the stretch and the floor are remembered between visits; the category is not: it is one of the server's own, chosen from the chips its answer brings */
  const [saved, setSaved] = useLocalState<Pick>('ember-parity-movers', { window: '24h', minVolume: 10_000 }); const [category, setCategory] = useState('')
  const asked = moversPick(saved, { windows: WINDOWS, volumes: VOLUMES, categories: [] })
  const r = usePoll(() => api.parityMovers({ window: asked.window, minVolume: asked.minVolume, category }), 60_000, [asked.window, asked.minVolume, category])
  const d = r.data; const span = useMemo(() => spanFor(b.rows), [b.rows])
  const offer = d && d.live ? { windows: d.windows.filter(w => WINDOWS.includes(w)), volumes: d.volumes, categories: d.categories } : { windows: WINDOWS, volumes: VOLUMES, categories: [] as string[] }
  const pick = { ...asked, category: d && d.live ? d.category : category }; const set = (p: Partial<Pick>) => setSaved(s => ({ ...s, ...p }))
  const scope: Scope = saved.scope === 'all' ? 'all' : 'desk'
  const label = t(MOVERS_WINDOW_LABEL[pick.window])
  return <div className="pty-movers">
    <div className="pty-movers-copy">
      <h2>{t('What moved, and where it stands now')}</h2>
      <p>{t('Coingecko’s megafilter orders every tokenized stock it lists on Solana by how far the token moved. The desk adds what it measures itself: the gap to the share now and, when its own record reaches back far enough, what the share did over the same stretch.')}</p>
    </div>
    {d && d.live && !d.available ? null : <div className="pty-bar">
      <div className="pty-chips" role="group" aria-label={t('Over')}>{offer.windows.map(w => <button key={w} type="button" className={`chip-sm${w === pick.window ? ' on' : ''}`} aria-pressed={w === pick.window} onClick={() => set({ window: w })}>{t(MOVERS_WINDOW_LABEL[w as MoversWindow] || w)}</button>)}</div>
      <div className="pty-chips" role="group" aria-label={t('Which tokens')}>
        <button type="button" className={`chip-sm${scope === 'desk' ? ' on' : ''}`} aria-pressed={scope === 'desk'} onClick={() => set({ scope: 'desk' })} title={t('Only the tokens the desk carries: the ones it has a share price for, and so a gap.')}>{t('On the desk')}</button>
        <button type="button" className={`chip-sm${scope === 'all' ? ' on' : ''}`} aria-pressed={scope === 'all'} onClick={() => set({ scope: 'all' })} title={t('Every coin Coingecko lists in the category, in its order.')}>{t('Everything listed')}</button>
      </div>
      {offer.categories.length > 1 ? <div className="pty-chips" role="group" aria-label={t('Category')}>{offer.categories.map(c => <button key={c} type="button" className={`chip-sm${c === pick.category ? ' on' : ''}`} aria-pressed={c === pick.category} onClick={() => setCategory(c)}>{categoryText(c)}</button>)}</div> : null}
      <label className="pty-sort"><span>{t('Traded at least')}</span><select value={pick.minVolume} onChange={e => set({ minVolume: Number(e.target.value) })}>{(offer.volumes.includes(pick.minVolume) ? offer.volumes : [...offer.volumes, pick.minVolume].sort((x, y) => x - y)).map(v => <option key={v} value={v}>{v ? usdRound(v) : t('Any volume')}</option>)}</select></label>
    </div>}
    {!d ? (r.error ? <div className="pty-off"><h2>{t('The movers did not answer')}</h2><p>{r.error}</p><button type="button" className="btn btn-soft" onClick={r.refresh}>{t('Try again')}</button></div> : <div className="pty-loading"><Skel h={44} /><Skel h={360} /></div>)
      : !d.live ? <div className="pty-off"><h2>{t('The movers cannot be read right now')}</h2><p>{d.reason}</p><button type="button" className="btn btn-soft" onClick={r.refresh}>{t('Try again')}</button></div>
      : !d.available ? <div className="pty-off"><h2>{d.code === 'PLAN' ? t('The movers need a paid Coingecko plan') : t('The movers cannot be read right now')}</h2><p>{d.reason}</p><p className="pty-fine">{t('Nothing is shown in their place: no sample moves, no made-up order.')}</p></div>
      : <>
        {!d.session.trading ? <p className="pty-note">{t('The US market is closed. The shares last traded at the close, so a token that moved since then moved on its own, and its gap is an opinion about the next open.')}</p> : null}
        {d.stale ? <p className="pty-note warn">{t('Coingecko could not be reached just now: these are the last movers it sent.')}</p> : null}
        {d.gaps.map((g, i) => <p key={i} className="pty-note warn">{g}</p>)}
        <p className="pty-standing">
          <span>{typeof d.up.total === 'number' && typeof d.down.total === 'number' ? t('{u} rose and {d} fell over {w}.', { u: d.up.total, d: d.down.total, w: label }) : t('The biggest moves over {w}.', { w: label })}</span>
          <span>{d.minVolumeUsd > 0 ? t('Of the tokenized stocks Coingecko lists on Solana that traded {v} or more in 24 hours.', { v: usdRound(d.minVolumeUsd) }) : t('Of every tokenized stock Coingecko lists on Solana.')}</span>
        </p>
        <div className="pty-movers-cols">
          <Side title={t('Rose the most')} empty={t('Nothing rose over this stretch.')} s={d.up} span={span} windowLabel={label} scope={scope} onAll={() => set({ scope: 'all' })} />
          <Side title={t('Fell the most')} empty={t('Nothing fell over this stretch.')} s={d.down} span={span} windowLabel={label} scope={scope} onAll={() => set({ scope: 'all' })} />
        </div>
        <p className="pty-fine">
          {t('{n} of the {m} movers read are on the desk.', { n: d.counts.onDesk, m: d.counts.onDesk + d.counts.offDesk })}{' '}
          {d.counts.offDesk ? t('The others are coins Coingecko lists in this category that the desk does not carry: it has no share price for them, so no gap.') : ''}{' '}
          {t('The share’s own move and where the gap started are shown when the desk’s record reaches back over the stretch, which is about a day.')}{' '}
          {t('The share’s move is counted per token, so a split is not read as a move, and it is left out when the record and the token’s own move do not agree.')}
        </p>
        <Credit a={d.attribution} at={d.at} />
      </>}
  </div>
}
