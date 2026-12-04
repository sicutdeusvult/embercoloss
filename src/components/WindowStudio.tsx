/* 🪟 The Discount Window where a creator meets it and where a holder reads it.
   WindowPicker (the studio): the stocks a window coin may hold, which are the ones Parity carries and the Stock Basket can buy, each with
     where it stands against its share right now; the cap; the sessions; and what a round would do with these picks on the live board.
   WindowCard (the coin's page): the rule the coin runs under, what a round would decide this minute, what the last round decided and
     what each of its buys filled at, and the rounds before it.
   Data: GET /api/solana/parity (the board), /parity/window (the simulator), /parity/window/<pool> (a coin's log). */
import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { api, SOL_MINT, USDC_MINT, type Market } from '../lib/api'
import { t } from '../lib/i18n'
import { ago } from '../lib/format'
import { useDebounced, usePoll } from '../lib/hooks'
import { QuoteAvatar, Skel } from './ui'
import { Attribution } from './Parity'
import { capLabel, Decisions, WINDOW_CAPS, WINDOW_SESSIONS } from './ParityWindow'
import { bpsText, priceText, SESSION_LABEL, sideOf, type ParityBoard, type ParityOff, type SessionId, type WindowPlan, type WindowSim, type WindowView } from '../lib/parity'

const sumOf = (plan: WindowPlan) => (plan.open === plan.assets ? t('Every window is open.') : plan.open === 0 ? t('Every window is closed.') : t('{o} of {n} windows are open.', { o: plan.open, n: plan.assets }))
const sessionsText = (id: string) => t(WINDOW_SESSIONS.find(x => x.id === id)?.label || 'Regular session only')

/** The studio: pick the stocks, the cap and the sessions of a Discount Window coin, and read what a round would do with them now. */
export function WindowPicker({ value, onChange, quoteMint, capBps, sessions, onCap, onSessions, caps = WINDOW_CAPS }: { value: string[]; onChange: (mints: string[]) => void; quoteMint: string; capBps: number; sessions: string; onCap: (c: number) => void; onSessions: (s: string) => void; caps?: number[] }) {
  const cat = usePoll(() => api.basketAssets(), 120_000).data; const board = usePoll<ParityBoard | ParityOff>(() => api.parity(), 30_000); const live = board.data && board.data.live ? board.data : null; const [q, setQ] = useState('')
  const rowOf = useMemo(() => new Map((live?.rows || []).map(r => [r.mint, r])), [live]); const limit = cat?.limits.stocks || 25; const pairOk = quoteMint === SOL_MINT || quoteMint === USDC_MINT
  // a window coin holds what both sides know: the Stock Basket can buy it, and Parity can measure it against a share. The deepest pools come first: they are the ones a slice fits in.
  const offered = useMemo(() => (cat?.stocks || []).filter(a => rowOf.has(a.mint)).sort((a, b) => (rowOf.get(b.mint)?.liquidity.buySideUsd || 0) - (rowOf.get(a.mint)?.liquidity.buySideUsd || 0)), [cat, rowOf])
  const s = q.trim().toLowerCase(); const shown = offered.filter(a => !s || `${a.ticker} ${a.name} ${rowOf.get(a.mint)?.underlying || ''}`.toLowerCase().includes(s))
  const toggle = (mint: string) => { if (value.includes(mint)) onChange(value.filter(m => m !== mint)); else if (value.length < limit) onChange([...value, mint]) }
  const key = useDebounced(JSON.stringify({ a: value, capBps, sessions }), 300)
  const sim = usePoll<WindowSim | ParityOff | null>(() => { const p = JSON.parse(key) as { a: string[] }; return p.a.length ? api.parityWindow({ assets: p.a, pot: 100 * p.a.length, capBps, sessions }) : Promise.resolve(null) }, 30_000, [key], true)
  const plan = sim.data && sim.data.live ? sim.data.plan : null
  return <div className="card pty pty-studio" style={{ padding: '14px 16px', marginTop: 10 }}>
    <div style={{ fontWeight: 800, marginBottom: 4 }}>🪟 {t('Your basket')} <span className="muted" style={{ fontWeight: 600 }}>· {value.length}/{limit}</span></div>
    <div className="muted" style={{ fontSize: 13, marginBottom: 10 }}>{t('Every hour the pot is cut into one slice per stock you pick. A stock is bought only when its whole cost against the real share, the pool’s gap plus the slice’s own price impact, is within your cap. A closed window’s slice stays in the pot.')}</div>
    {!pairOk ? <div className="note" style={{ borderColor: 'color-mix(in srgb, var(--coral) 45%, var(--line))', marginBottom: 10 }}>{t('The Discount Window runs on SOL or USDC pairs only. Go back and pick SOL or USDC as the pair.')}</div> : null}
    {board.data && !board.data.live ? <div className="note" style={{ marginBottom: 10 }}>{board.data.reason}</div> : null}
    {!cat || (!live && board.loading) ? <div className="muted" style={{ fontSize: 13 }}>{t('Loading the desk…')}</div> : live ? <>
      {offered.length > 12 ? <input className="input" placeholder={t('Search stocks…')} value={q} onChange={e => setQ(e.target.value)} style={{ marginBottom: 8 }} /> : null}
      <div className="pty-picks" role="group" aria-label={t('Tokenized stocks')}>{shown.map(a => { const r = rowOf.get(a.mint); const on = value.includes(a.mint); const full = !on && value.length >= limit
        return <button key={a.mint} type="button" className={`chip-sm ${on ? 'on' : ''}`} aria-pressed={on} disabled={full} onClick={() => toggle(a.mint)} title={r?.underlyingName || a.name} style={{ opacity: full ? .45 : 1 }}><QuoteAvatar ticker={a.ticker} icon={a.icon} size={18} /><b>{a.ticker}</b><small className={`pty-gap g-${sideOf(r?.premiumBps)}`}>{bpsText(r?.premiumBps)}</small>{on ? <span aria-hidden>✓</span> : null}</button> })}
        {!shown.length ? <span className="muted" style={{ fontSize: 13 }}>{offered.length ? t('No stock matches') : t('No stock is on both the basket’s list and the desk right now.')}</span> : null}</div>
      <p className="pty-fine" style={{ marginTop: 6 }}>{t('The figure beside each stock is its gap to the real share right now.')} <Link to="/parity">{t('See the desk')}</Link></p>
    </> : null}
    <div className="pty-field" style={{ marginTop: 14 }}><span>{t('Buy a stock at most this much over its share')}</span><div className="pty-chips" role="group">{caps.map(c => <button key={c} type="button" className={`chip-sm${capBps === c ? ' on' : ''}`} aria-pressed={capBps === c} onClick={() => onCap(c)}>{capLabel(c)}</button>)}</div>
      <small>{capBps < 0 ? t('Only at a discount: a stock is bought when it costs at least {c} less than its share.', { c: bpsText(Math.abs(capBps)).replace('+', '') }) : capBps === 0 ? t('At par or under it: never a cent over the share.') : t('Up to {c} over the share, the slice’s own price impact included.', { c: bpsText(capBps).replace('+', '') })}</small></div>
    <label className="pty-field" style={{ marginTop: 12 }}><span>{t('Buy during')}</span><select value={sessions} onChange={e => onSessions(e.target.value)}>{WINDOW_SESSIONS.map(x => <option key={x.id} value={x.id}>{t(x.label)}</option>)}</select>
      <small>{sessions === 'regular' ? t('The share trades and its price is live: the gap means the most.') : sessions === 'extended' ? t('Adds the hours before the open and after the close, when the share trades thinly.') : t('Around the clock. When the market is shut the share’s price is its last print, so the gap says less.')}</small></label>
    {value.length ? <div className="pty-studio-now" aria-live="polite">
      <div style={{ fontWeight: 700, margin: '14px 0 6px' }}>{t('On the board right now')}</div>
      {sim.loading && !plan ? <Skel h={90} /> : sim.error ? <p className="pty-quiet bad">{sim.error}</p> : sim.data && !sim.data.live ? <p className="pty-quiet bad">{sim.data.reason}</p> : plan ? <>
        <p className="pty-window-sum"><b>{sumOf(plan)}</b> {t('Worked out for a slice of {x} per stock.', { x: priceText(plan.sliceUsd) })}{plan.session ? ` ${t(SESSION_LABEL[plan.session as SessionId] || plan.sessionLabel)}.` : ''}</p>
        <Decisions plan={plan} />
      </> : null}
    </div> : null}
    <div className="fine" style={{ marginTop: 10 }}>{t('Nothing goes to you as the creator: {h}% of what Ember claims fills the pot, the rest is the platform\'s. Holders with an existing token account for a stock get it pushed automatically; anyone can claim from the coin page at any time.', { h: (cat?.holdersBps || 9500) / 100 })}</div>
    {live ? <Attribution a={live.attribution} board={live} at={live.at} /> : null}
  </div>
}

/** One earlier round in a line: when, what it bought and what it left. */
function RoundLine({ r }: { r: WindowPlan }) {
  const settled = typeof r.bought === 'number'; const bought = settled ? r.bought || 0 : r.open; const waited = r.assets - bought
  return <li><span>{t('{a} ago', { a: ago(r.at) })}</span><span>{bought ? t('{n} bought', { n: bought }) : t('nothing bought')}{waited ? ` · ${t('{n} waited', { n: waited })}` : ''}</span><span className="num">{settled && r.spentUsd ? priceText(r.spentUsd) : bought ? '' : t('pot carried')}</span></li>
}

/** A coin's page: the window it runs under, what a round would decide now, the last round with its fills, and the rounds before it. */
export function WindowCard({ m }: { m: Market }) {
  const basket = usePoll(() => api.basket(m.mint), 120_000, [m.mint]).data; const pot = basket ? Math.max(basket.potUsd + Number(basket.boostUsd || 0), basket.minUsd) : 0; const potKey = Math.round(pot)
  const r = usePoll<WindowView>(() => api.parityWindowOf(m.pool, potKey), 30_000, [m.pool, potKey]); const v = r.data; const [all, setAll] = useState(false)
  const capWords = (c: number) => (c < 0 ? t('Buys a stock only when it costs at least {c} less than its share.', { c: bpsText(Math.abs(c)).replace('+', '') }) : c === 0 ? t('Buys a stock at par or under it, never over.') : t('Buys a stock at up to {c} over its share, never more.', { c: bpsText(c).replace('+', '') }))
  const head = <div className="th2"><span>🪟</span>{t('Discount Window')}{m.window ? <span className="tag hold" style={{ marginLeft: 'auto' }}>{t('cap {c}', { c: capLabel(m.window.capBps) })}</span> : null}</div>
  if (!v) return <div className="ticket keep pty pty-card">{head}<div className="tb">{r.error ? <div className="muted" style={{ fontSize: 13 }}>{r.error}</div> : <Skel h={120} />}</div></div>
  const earlier = v.rounds.slice(1); const shown = all ? earlier : earlier.slice(0, 6)
  return <div className="ticket keep pty pty-card">{head}<div className="tb">
    <p className="pty-card-rule"><b>{capWords(v.capBps)}</b> {t('Every hour the pot is cut into one slice per stock. A stock’s whole cost is its pool’s gap to the real share plus the slice’s own price impact, and the swap is held to the same cap. A closed window’s slice stays in the pot.')} {sessionsText(v.sessions)}.</p>
    {!v.ready.ready ? <div className="note" style={{ marginBottom: 10 }}>{v.ready.why} {t('Until then every round waits and the pot is carried.')}</div> : null}
    {v.totals.rounds ? <dl className="pty-card-stats"><div><dt>{t('Rounds')}</dt><dd>{v.totals.rounds.toLocaleString('en-US')}</dd></div><div><dt>{t('Stocks bought')}</dt><dd>{v.totals.bought.toLocaleString('en-US')}</dd></div><div><dt>{t('Stocks left waiting')}</dt><dd>{v.totals.waited.toLocaleString('en-US')}</dd></div></dl> : null}
    <h4 className="pty-card-h">{t('If a round ran now')}</h4>
    {v.now ? <><p className="pty-window-sum"><b>{sumOf(v.now)}</b> {t('Worked out for a slice of {x} per stock.', { x: priceText(v.now.sliceUsd) })}{v.now.session ? ` ${t(SESSION_LABEL[v.now.session as SessionId] || v.now.sessionLabel)}.` : ''}</p><Decisions plan={v.now} /></> : <p className="pty-quiet bad">{v.nowError || t('This coin has no basket.')}</p>}
    <h4 className="pty-card-h">{t('The last round')}{v.last ? <small> · {t('{a} ago', { a: ago(v.last.at) })}{v.last.session ? ` · ${t(SESSION_LABEL[v.last.session as SessionId] || v.last.sessionLabel)}` : ''}</small> : null}</h4>
    {v.last ? <>{v.last.error ? <p className="pty-quiet bad">{v.last.error}</p> : null}<Decisions plan={v.last} /></> : <p className="pty-quiet">{t('No round has run yet. The first one runs when the pot reaches its floor.')}</p>}
    {earlier.length ? <><h4 className="pty-card-h">{t('Rounds before it')}</h4><ul className="pty-rounds">{shown.map(x => <RoundLine key={x.at} r={x} />)}</ul>{earlier.length > 6 ? <button type="button" className="btn btn-sm btn-soft" style={{ marginTop: 8 }} onClick={() => setAll(a => !a)}>{all ? t('Show fewer') : t('Show all {n}', { n: earlier.length })}</button> : null}</> : null}
    <Attribution a={v.attribution} at={v.now?.at || null} />
    <p className="pty-fine"><Link to="/parity/method">{t('How every number here is made')}</Link></p>
  </div></div>
}
