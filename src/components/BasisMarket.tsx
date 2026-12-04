/* 📐 Basis, one market in full, and the ticket. The ticket is read risk first: what the position costs to enter, what it earns or pays
   to hold, and how far its liquidation price sits, measured on a ruler in DAYS OF NORMAL MOVEMENT with the trader's own limit drawn on
   it as a line. Inside the line the desk builds nothing. Data: GET /api/solana/basis/market/<id>, /basis/quote, POST /basis/open. */
import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { useWallet } from '@solana/wallet-adapter-react'
import { api } from '../lib/api'
import { t } from '../lib/i18n'
import { useDebounced, useLocalState, usePoll, useToast } from '../lib/hooks'
import { signBase64, friendlyError } from '../solana/sign'
import { WalletButton } from '../solana/WalletButton'
import { Avatar, Skel } from './ui'
import { bpsText, spanText, usdShort } from '../lib/parity'
import { chanceText, DAY_PRESETS, daysText, fundingText, paidSide, pctText, pxText, REASON_LABEL, rulerOf, signed, SIZE_PRESETS, type BasisMarket, type BasisOpen, type BasisQuote, type BasisReason, type BasisRefusal, type VenueQuote } from '../lib/basis'
import { Credit, Flags, FundingNow, GapBar, SourceNote, Tag } from './Basis'

const usd2 = (v: number | null | undefined) => (typeof v === 'number' && Number.isFinite(v) ? `${v < 0 ? '−' : ''}$${Math.abs(v).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}` : '–')

/** The book, bids on the left and asks on the right, the best of each at the top, a bar behind every level for the dollars standing up to it. */
function Book({ m }: { m: BasisMarket }) {
  const b = m.book; if (!b) return <p className="bss-none">{m.bookError ? t('The order book could not be read: {e}', { e: m.bookError }) : t('The order book is empty right now.')}</p>
  const top = Math.max(1, b.bids.at(-1)?.cumUsd ?? 0, b.asks.at(-1)?.cumUsd ?? 0); const n = Math.max(b.bids.length, b.asks.length)
  return <div className="bss-book">
    <p className="bss-bookhead"><span>{t('Mid {p}', { p: pxText(b.mid) })}</span><span>{t('spread {b}', { b: bpsText(b.spreadBps) })}</span><span>{t('{u} bid · {v} offered', { u: usdShort(b.bidUsd), v: usdShort(b.askUsd) })}</span><span className="bss-age">{t('read {a} ago', { a: spanText(b.ageS) })}</span></p>
    <ol>{Array.from({ length: n }, (_, i) => { const bid = b.bids[i], ask = b.asks[i]; return <li key={i}>
      <span className="bid">{bid ? <><i style={{ width: `${Math.round(bid.cumUsd / top * 100)}%` }} /><em>{usdShort(bid.cumUsd)}</em><b>{pxText(bid.price)}</b></> : null}</span>
      <span className="ask">{ask ? <><i style={{ width: `${Math.round(ask.cumUsd / top * 100)}%` }} /><b>{pxText(ask.price)}</b><em>{usdShort(ask.cumUsd)}</em></> : null}</span>
    </li> })}</ol>
  </div>
}
/** A week of funding, an hour a bar, around zero. */
function FundingChart({ m }: { m: BasisMarket }) {
  const pts = m.funding.points; if (!pts.length) return <p className="bss-none">{t('No settled funding to show yet.')}</p>
  const top = Math.max(0.05, ...pts.map(p => Math.abs(p.bpsH))); const side = paidSide(m.funding.sign)
  return <div className="bss-fchart">
    <div className="bars" role="img" aria-label={t('Funding, hour by hour, for the last week')}>{pts.map(p => <i key={p.t} className={`s-${paidSide(p.bpsH)}`} style={{ height: `${Math.max(p.bpsH === 0 ? 0 : 3, Math.round(Math.abs(p.bpsH) / top * 50))}%` }} title={`${new Date(p.t * 1000).toISOString().slice(5, 16).replace('T', ' ')} UTC · ${fundingText(p.bpsH)}`} />)}</div>
    <p>{side === 'none' ? t('Funding is at zero.') : side === 'short' ? t('Shorts have been paid for {h} running.', { h: spanText(m.funding.streakH * 3600) }) : t('Longs have been paid for {h} running.', { h: spanText(m.funding.streakH * 3600) })} {m.funding.positiveShare === null ? '' : t('Over the week longs paid in {p} of the hours.', { p: `${Math.round(m.funding.positiveShare * 100)}%` })}</p>
  </div>
}
/** The ruler: the mark at the left end, distance to the right in days of normal movement. The hatched part is closer than the trader's limit allows. */
function Ruler({ q }: { q: VenueQuote }) {
  const risk = q.liqAfter || q.liq; const r = rulerOf({ sigmas: risk?.sigmas, minSigmas: q.limits.minSigmas, safe: Boolean(risk?.safe) })
  return <div className={`bss-ruler${r.inside ? ' inside' : ''}`}><h3>{t('How far liquidation is, in days of normal movement')}</h3><div role="img" aria-label={risk?.safe ? t('No price can liquidate this position.') : t('The liquidation price is {s} days of normal movement from the mark; your limit asks for {m}.', { s: risk?.sigmas?.toFixed(1) ?? '?', m: q.limits.minSigmas?.toFixed(1) ?? '0' })}>
    <div className="track">
      {r.limitAt !== null ? <i className="zone" style={{ width: `${r.limitAt * 100}%` }} /> : null}
      {r.ticks.map(x => <i key={x} className="tick" style={{ left: `${x / r.span * 100}%` }}><em>{x}</em></i>)}
      <i className="mark" /><em className="mark-l">{t('mark')}</em>
      {r.limitAt !== null ? <i className="limit" style={{ left: `${r.limitAt * 100}%` }} /> : null}
      {r.liqAt !== null ? <i className="liq" style={{ left: `${r.liqAt * 100}%` }} /> : null}
      {r.beyond ? <i className="liq far" /> : null}
    </div>
    <p>{r.limitAt !== null ? <span className="k-limit">{t('your limit: {m}', { m: q.limits.minSigmas?.toFixed(1) ?? '' })}</span> : null}<span className="k-liq">{risk?.safe ? t('no liquidation price') : t('liquidation: {s}', { s: risk?.sigmas?.toFixed(1) ?? '?' })}</span></p>
  </div></div>
}
const Line = ({ k, v, sub, tone }: { k: string; v: ReactNode; sub?: ReactNode; tone?: string }) => <div className={`bss-line${tone ? ` ${tone}` : ''}`}><dt>{k}</dt><dd><b>{v}</b>{sub ? <small>{sub}</small> : null}</dd></div>
type TicketState = { side: 'long' | 'short'; usd: string; lev: number; days: number; cap: number; risk: number; hours: boolean }

/** The ticket: the position before it exists, and the guarded open. */
function Ticket({ m, onDone }: { m: BasisMarket; onDone: () => void }) {
  const wallet = useWallet(); const owner = wallet.publicKey?.toBase58() || ''; const toast = useToast()
  const [s, setS] = useLocalState<TicketState>('ember.basis.ticket.v1', { side: 'long', usd: '1000', lev: 2, days: 7, cap: 15, risk: 5, hours: false })
  const [busy, setBusy] = useState(''); const [result, setResult] = useState<BasisOpen | BasisRefusal | null>(null); const [sent, setSent] = useState('')
  const maxLev = Math.max(1, m.row.maxLeverage || 1); const lev = Math.min(Math.max(1, s.lev), maxLev); const usd = Number(s.usd); const valid = Number.isFinite(usd) && usd >= 10 && s.cap >= 0 && s.risk >= 0 && s.risk <= 100
  const askKey = useDebounced(`${m.market.id}|${s.side}|${usd}|${lev}|${s.days}|${s.cap}|${s.risk}|${s.hours ? 1 : 0}`, 300)
  const quote = usePoll<BasisQuote>(() => api.basisQuote({ market: m.market.id, side: s.side, usd, leverage: lev, days: s.days, cap: s.cap, risk: s.risk, hours: s.hours }), 5000, [askKey], valid)
  const acct = usePoll(() => api.basisWallet(owner), 20_000, [owner], Boolean(owner))
  useEffect(() => { setResult(null); setSent('') }, [askKey])
  const q = valid && quote.data ? quote.data : null; const p = q?.phoenix || null; const j = q?.jupiter || null; const risk = p ? p.liqAfter || p.liq : null
  const open = async () => {
    if (!owner || !valid) return; setBusy(t('Asking the guard…')); setResult(null); setSent('')
    try {
      const r = await api.basisOpen({ sender: owner, market: m.market.id, side: s.side, usd, leverage: lev, days: s.days, cap_bps: s.cap, risk_pct: s.risk, hours: s.hours ? 'any' : undefined }); setResult(r)
      if ('refused' in r || !r.transactionBase64) return
      setBusy(t('Sign in wallet…')); const signed = await signBase64(wallet, r.transactionBase64, true); setBusy(t('Sending…')); const done = await api.submitSwap(signed, true); setSent(done.signature)
      toast.push({ kind: 'ok', text: t('{s} opened inside your limits.', { s: `${m.market.symbol} ${s.side}` }), href: `https://solscan.io/tx/${done.signature}`, label: 'Solscan' }); onDone(); acct.refresh()
    } catch (e) { toast.push({ kind: 'bad', text: friendlyError(e) }) } finally { setBusy('') }
  }
  const refused = result && 'refused' in result ? result : null; const built = result && !('refused' in result) ? result : null; const reasons: BasisReason[] = refused ? refused.reasons : p ? p.reasons : []
  const a = acct.data; const cmp = q?.compare; const other = cmp && cmp.rows.length > 1 ? cmp.rows.find(x => x.venue !== 'phoenix') : null; const mine = cmp?.rows.find(x => x.venue === 'phoenix')
  return <aside className={`bss-ticket side-${s.side}`}>
    {/* two groups: what you set, and what it comes to. On a wide screen they stand side by side, so the ruler answers the slider in one look */}
    <div className="bss-t-in">
    <div className="tabs" role="tablist"><button type="button" role="tab" aria-selected={s.side === 'long'} className={s.side === 'long' ? 'on' : ''} onClick={() => setS({ ...s, side: 'long' })}>{t('Long')}</button><button type="button" role="tab" aria-selected={s.side === 'short'} className={s.side === 'short' ? 'on' : ''} onClick={() => setS({ ...s, side: 'short' })}>{t('Short')}</button></div>
    <label className="bss-field"><span>{t('Size of the position')}</span>
      <div className="bss-amount"><input inputMode="decimal" value={s.usd} onChange={e => setS({ ...s, usd: e.target.value.replace(/[^0-9.]/g, '') })} aria-invalid={!valid} /><em>USD</em></div>
      <div className="bss-chips">{SIZE_PRESETS.map(v => <button key={v} type="button" className={usd === v ? 'on' : ''} onClick={() => setS({ ...s, usd: String(v) })}>{usdShort(v)}</button>)}</div></label>
    <label className="bss-field"><span>{t('Leverage')}<b>{lev}x</b></span>
      <input type="range" min={1} max={maxLev} step={1} value={lev} onChange={e => setS({ ...s, lev: Number(e.target.value) })} aria-label={t('Leverage')} />
      <small>{t('You put up {c}. Phoenix allows {m}x at this size.', { c: usd2(valid ? usd / lev : null), m: p?.margin?.maxLeverage ?? maxLev })}</small></label>
    <div className="bss-field"><span>{t('Held for about')}</span><div className="bss-chips">{DAY_PRESETS.map(d => <button key={d} type="button" className={s.days === d ? 'on' : ''} onClick={() => setS({ ...s, days: d })}>{t(daysText(d))}</button>)}</div></div>
    <fieldset className="bss-limits"><legend>{t('Your limits')}</legend>
      <label><span>{t('Most it may cost to get in')}</span><div className="bss-amount small"><input inputMode="decimal" value={String(s.cap)} onChange={e => setS({ ...s, cap: Number(e.target.value.replace(/[^0-9.]/g, '')) || 0 })} /><em>bps</em></div></label>
      <label><span>{t('Most chance of liquidation')}</span><div className="bss-amount small"><input inputMode="decimal" value={String(s.risk)} onChange={e => setS({ ...s, risk: Math.min(100, Number(e.target.value.replace(/[^0-9.]/g, '')) || 0) })} /><em>%</em></div></label>
      {m.row.kind === 'rwa' ? <label className="check"><input type="checkbox" checked={s.hours} onChange={e => setS({ ...s, hours: e.target.checked })} /><span>{t('Trade while its exchange is closed')}</span></label> : null}
    </fieldset>
    </div>
    <div className="bss-t-out">
    {!valid ? <p className="bss-fine">{t('The smallest position here is $10.')}</p> : !p ? (quote.error ? <p className="bss-fine bad">{quote.error}</p> : <div className="bss-loading"><Skel h={22} /><Skel h={64} /><Skel h={22} /></div>) : <>
      <dl className="bss-read">
        <Line k={t('To get in')} v={p.entry?.totalBps != null ? `${p.entry.totalBps.toFixed(1)} bps` : '–'} sub={p.entry ? t('{u}: {a} of price, {f} of fee', { u: usd2(p.entry.totalUsd), a: (p.entry.slipBps ?? 0).toFixed(1), f: (p.entry.feeBps ?? 0).toFixed(1) }) : undefined} />
        {p.entry?.limit ? <Line k={t('Never worse than')} v={pxText(p.order?.limitAt ?? p.entry.limit.price)} sub={p.entry.limit.fitsAll ? t('filled at about {a}; the limit travels with the order and Phoenix holds it', { a: pxText(p.entry.avg) }) : t('only {u} of the size fills inside it on the book as it stands', { u: usdShort(p.entry.limit.fitsUsd) })} tone={p.entry.limit.fitsAll ? '' : 'bad'} /> : null}
        <Line k={t('To hold')} v={p.carry ? `${signed(p.carry.perDayBps, 2)} bps ${t('a day')}` : '–'} tone={p.carry ? (p.carry.perDayBps >= 0 ? 'good' : 'cost') : ''} sub={p.carry ? t('{u} over {d} at the funding of the last day ({f})', { u: usd2(p.carry.overDaysUsd), d: t(daysText(s.days)), f: fundingText(q?.funding.usedBpsH) }) : undefined} />
        <Line k={t('Liquidation')} v={risk?.safe ? t('none') : pxText(risk?.price)} tone={reasons.some(x => x.code === 'liq') ? 'bad' : ''} sub={risk && !risk.safe ? t('{p} away · {c} chance within {d}', { p: `${(risk.distPct ?? 0).toFixed(1)}%`, c: chanceText(risk.touchPct), d: t(daysText(s.days)) }) : undefined} />
      </dl>
      <Ruler q={p} />
      <dl className="bss-read">
        <Line k={t('Break even')} v={p.breakEven ? `${signed(p.breakEven.bps, 1)} bps` : '–'} sub={p.breakEven ? t('a mark of {p} after {d}: way in, way out and carry', { p: pxText(p.breakEven.price), d: t(daysText(s.days)) }) : undefined} />
        {mine && other ? <Line k={t('Against Jupiter Perps')} v={cmp?.best === 'phoenix' ? t('Phoenix is {u} cheaper', { u: usd2(cmp.saveUsd) }) : t('Jupiter is {u} cheaper', { u: usd2(cmp?.saveUsd) })} sub={t('{a} here, {b} there, over {d}', { a: usd2(mine.costUsd), b: usd2(other.costUsd), d: t(daysText(s.days)) })} /> : j ? null : <Line k={t('Against Jupiter Perps')} v="–" sub={t('Jupiter Perps does not list this market.')} />}
      </dl>
      {reasons.length ? <ul className="bss-flags">{reasons.map((x, i) => <li key={`${x.code}${i}`} className="f-block"><b>{t(REASON_LABEL[x.code] || x.code)}</b><span>{x.text}</span></li>)}</ul> : <p className="bss-clear">{t('Inside your limits: {a} bps to get in, {c} chance of liquidation within {d}.', { a: (p.entry?.totalBps ?? 0).toFixed(1), c: chanceText(risk?.touchPct ?? 0), d: t(daysText(s.days)) })}</p>}
    </>}
    {owner ? <>
      {a ? <p className="bss-acct">{a.exists ? (a.canOpen ? t('Phoenix account: {f} free of {c}.', { f: usd2(a.freeUsd), c: usd2(a.collateralUsd) }) : a.note) : a.note}{a.exists && a.walletUsdc != null ? ` ${t('Wallet: {u} USDC.', { u: usd2(a.walletUsdc) })}` : ''}</p> : null}
      <button type="button" className={`btn btn-primary bss-go side-${s.side}`} disabled={!valid || Boolean(busy) || !p || !p.ok} onClick={open}>{busy || (p && !p.ok ? t('Outside your limits') : t('Open on Phoenix'))}</button>
    </> : <WalletButton />}
    {built ? <div className="bss-built">{built.demo ? <p>{built.note || t('This server builds no transaction: the guard passed and nothing was built.')}</p> : <><p>{sent ? t('Sent.') : t('Built and simulated. Waiting for your signature.')} {built.note}</p>{built.deposit.usd > 0 ? <p>{t('{u} of USDC goes from your wallet to your Phoenix account in the same transaction.', { u: usd2(built.deposit.usd) })}</p> : null}</>}{sent ? <a href={`https://solscan.io/tx/${sent}`} target="_blank" rel="noreferrer">{t('See it on Solscan')}</a> : null}</div> : null}
    </div>
    <p className="bss-fine">{t('The chance of liquidation assumes the next days move like the last seven. Markets jump: treat it as the mildest honest estimate, never as a promise.')}{q?.bookAgeS != null ? ` ${t('Book read {a} ago.', { a: spanText(q.bookAgeS) })}` : ''}</p>
  </aside>
}

/** One market in full. */
export function MarketView({ id }: { id: string }) {
  const r = usePoll(() => api.basisMarket(id), 6000, [id]); const d = r.data
  const tiers = useMemo(() => (d && d.live ? d.market.tiers : []), [d])
  if (!d) return r.error ? <div className="bss-off"><h2>{t('This market did not answer')}</h2><p>{r.error}</p><Link to="/basis" className="btn btn-soft">{t('Back to the desk')}</Link></div> : <div className="bss-loading"><Skel h={90} /><Skel h={300} /></div>
  if (!d.live) return <div className="bss-off"><h2>{t('The desk cannot be read right now')}</h2><p>{d.reason}</p><button type="button" className="btn btn-soft" onClick={r.refresh}>{t('Try again')}</button></div>
  const row = d.row; const mk = d.market
  return <div className="bss-market">
    <SourceNote s={d.source} />
    <p className="bss-back"><Link to="/basis">{t('The desk')}</Link><span aria-hidden="true">/</span><b>{row.symbol}</b></p>
    <header className="bss-mhead">
      <div className="who"><Avatar name={row.symbol} image={row.logo} size={48} /><div><h1>{row.symbol}<small>{t('perpetual on Phoenix')}</small></h1><p>{row.name} <Tag r={row} /></p></div></div>
      <ul>
        <li><span>{t('Mark')}</span><b>{pxText(row.mark)}</b><small className={(row.change24hPct ?? 0) >= 0 ? 'c-up' : 'c-down'}>{pctText(row.change24hPct)}</small></li>
        <li><span>{t('Index')}</span><b>{pxText(row.index)}</b><small>{row.afterHours ? t('last known') : t('the oracle')}</small></li>
        <li><span>{t('Gap to index')}</span><b>{bpsText(row.basisBps)}</b><GapBar bps={row.basisBps} span={25} /></li>
        <li><span>{t('Funding')}</span><FundingNow bpsH={row.funding.nowBpsH ?? row.funding.lastBpsH} /><small>{row.funding.annualPct === null ? '' : t('{p} a year', { p: pctText(row.funding.annualPct, 1) })}</small></li>
        <li><span>{t('A normal day')}</span><b>{d.sigma.dayPct === null ? '–' : `${d.sigma.dayPct.toFixed(2)}%`}</b><small>{t('from {n} hourly closes', { n: d.sigma.hours })}</small></li>
        <li><span>{t('Open interest')}</span><b>{usdShort(row.oiUsd)}</b><small>{t('{v} traded', { v: usdShort(row.volumeUsd) })}</small></li>
      </ul>
    </header>
    <Flags flags={row.flags} />
    <div className="bss-grid">
      <div className="bss-main">
        <section><h2>{t('The book')}</h2><Book m={d} /></section>
        <section><h2>{t('What a size costs to open')}</h2>
          <table className="bss-sizes"><thead><tr><th scope="col">{t('Size')}</th><th scope="col" className="num">{t('Buy on Phoenix')}</th><th scope="col" className="num">{t('Sell on Phoenix')}</th><th scope="col" className="num">{t('On Jupiter Perps')}</th></tr></thead>
            <tbody>{d.sizes.map(z => <tr key={z.usd}><th scope="row">{usdShort(z.usd)}</th><td className="num">{z.buyBps === null ? <span className="c-mut">{t('more than the book holds')}</span> : `${z.buyBps.toFixed(1)} bps`}</td><td className="num">{z.sellBps === null ? <span className="c-mut">{t('more than the book holds')}</span> : `${z.sellBps.toFixed(1)} bps`}</td><td className="num">{z.jupiterBps === null ? '–' : `${z.jupiterBps.toFixed(0)} bps`}</td></tr>)}</tbody></table>
          <p className="bss-fine">{t('On Phoenix: half the spread, the size walked through the book, and the taker fee of {f} bps. On Jupiter Perps: the open fee and a price impact fee; the fill is at the oracle price, so there is no spread.', { f: mk.takerBps === null ? '?' : mk.takerBps.toFixed(1) })}</p></section>
        <section><h2>{t('Funding, hour by hour')}</h2><FundingChart m={d} /></section>
        <section><h2>{t('Terms on Phoenix')}</h2>
          <dl className="bss-terms">
            <div><dt>{t('Tick')}</dt><dd>{mk.tickUsd === null ? '–' : `$${mk.tickUsd}`}</dd></div><div><dt>{t('Lot')}</dt><dd>{mk.lot} {row.symbol}</dd></div>
            <div><dt>{t('Fee to take · to make')}</dt><dd>{mk.takerBps === null ? '–' : `${mk.takerBps} · ${mk.makerBps ?? '–'} bps`}</dd></div><div><dt>{t('Maintenance margin')}</dt><dd>{mk.maintPct === null ? '–' : t('{p}% of the initial margin', { p: mk.maintPct })}</dd></div>
            <div><dt>{t('Most funding in an hour')}</dt><dd>{mk.fundingCapBpsH === null ? '–' : `${mk.fundingCapBpsH} bps`}</dd></div><div><dt>{t('Margin')}</dt><dd>{mk.isolatedOnly ? t('isolated only') : t('cross or isolated')}</dd></div>
          </dl>
          <table className="bss-sizes"><thead><tr><th scope="col">{t('Position up to')}</th><th scope="col" className="num">{t('in dollars now')}</th><th scope="col" className="num">{t('Most leverage')}</th></tr></thead><tbody>{tiers.map(z => <tr key={z.maxBase}><th scope="row">{z.maxBase.toLocaleString('en-US')} {row.symbol}</th><td className="num">{usdShort(z.maxUsd)}</td><td className="num">{z.maxLeverage}x</td></tr>)}</tbody></table>
          <p className="bss-fine">{t('Between two rows the most leverage runs in a straight line from one to the next. Past the last row it is 1x.')}</p>
          {mk.hours ? <p className="bss-fine">{mk.hours.afterHours ? t('Its exchange is closed: the index is the last known price ({p}) and fills are held between {a} and {b}.', { p: pxText(mk.hours.lastIndex), a: pxText(mk.hours.band?.min), b: pxText(mk.hours.band?.max) }) : t('Its exchange is open.')}</p> : null}</section>
        <Credit s={d.source} at={d.at} />
      </div>
      <Ticket m={d} onDone={r.refresh} />
    </div>
  </div>
}
