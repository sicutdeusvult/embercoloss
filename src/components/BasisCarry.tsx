/* 📐 Basis, the Carry view and the method. Carry is the one trade the desk can run without an opinion on the price: hold the asset,
   short the same amount on the perp, and be paid by the longs while longs pay. The view shows where that pays now and replays the
   module's policy on a market's settled week. Data: GET /api/solana/basis/carry (solana/carry.mjs). */
import { useMemo, useState } from 'react'
import { t } from '../lib/i18n'
import { api } from '../lib/api'
import { useDebounced, useLocalState, usePoll } from '../lib/hooks'
import { Avatar, Skel } from './ui'
import { spanText, usdShort } from '../lib/parity'
import { chanceText, pxText, REASON_LABEL, signed, type BasisBoard, type CarryRank, type CarrySim } from '../lib/basis'
import { Credit } from './Basis'

const usd2 = (v: number | null | undefined) => (typeof v === 'number' && Number.isFinite(v) ? `${v < 0 ? '−' : ''}$${Math.abs(v).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}` : '–')
const ACTION: Record<string, string> = { open: 'The legs go on', hold: 'The legs stay on', rebalance: 'The legs are cut again', unwind: 'The legs come off', wait: 'The pot waits' }
const EVENT: Record<string, string> = { open: 'on', rebalance: 'cut again', unwind: 'off' }
type CarryState = { market: string; pot: string; leverage: number }

export function CarryView({ b }: { b: BasisBoard }) {
  const [s, setS] = useLocalState<CarryState>('ember.basis.carry.v1', { market: '', pot: '1000', leverage: 2 }); const pot = Number(s.pot); const valid = Number.isFinite(pot) && pot >= 50
  const rank = usePoll(() => api.basisCarry({ leverage: s.leverage }) as Promise<CarryRank>, 20_000, [s.leverage]); const rows = rank.data?.rows || []
  const market = s.market && b.rows.some(r => r.symbol === s.market) ? s.market : rows.find(r => r.spot && r.action === 'open')?.symbol || rows.find(r => r.spot)?.symbol || ''
  const key = useDebounced(`${market}|${pot}|${s.leverage}`, 300); const sim = usePoll(() => api.basisCarry({ market, pot, leverage: s.leverage }) as Promise<CarrySim>, 15_000, [key], Boolean(market) && valid); const d = market && valid && sim.data && 'plan' in sim.data ? sim.data : null
  const share = useMemo(() => s.leverage / (s.leverage + 1), [s.leverage])
  // Phoenix lists over a hundred markets: the table opens on the ten that pay a short most, the ones Ember can hold both legs of, and the one chosen
  const [all, setAll] = useState(false); const shown = useMemo(() => (all ? rows : rows.filter((r, i) => i < 10 || r.spot || r.symbol === market)), [all, rows, market])
  return <section className="bss-carry" aria-label={t('Carry')}>
    <div className="bss-carry-intro">
      <h2>{t('Paid to hold, with no view on the price')}</h2>
      <p>{t('Hold the asset and short the same amount of it on the perp: what the price does to one leg it undoes on the other. What is left is funding. While longs pay shorts the pot collects it every hour; when it turns, the legs come off. This page shows where that pays now and replays the rule on the week that just settled.')}</p>
    </div>
    <div className="bss-carry-grid">
      <div>
        <h3>{t('Where a short is paid now')}</h3>
        {!rank.data ? (rank.error ? <p className="bss-fine bad">{rank.error}</p> : <Skel h={220} />) : <table className="bss-sizes bss-rank"><thead><tr><th scope="col">{t('Market')}</th><th scope="col" className="num">{t('Paid a day')}</th><th scope="col" className="num">{t('On the pot, a year')}</th><th scope="col" className="num">{t('For')}</th><th scope="col">{t('The rule says')}</th></tr></thead>
          <tbody>{shown.map(r => <tr key={r.symbol} className={r.symbol === market ? 'on' : ''} onClick={() => setS({ ...s, market: r.symbol })}>
            <th scope="row"><span className="bss-mkt"><Avatar name={r.symbol} image={r.logo} size={24} /><span><b>{r.symbol}</b></span>{r.spot ? null : <em className="bss-tag">{t('no spot leg')}</em>}</span></th>
            <td className="num"><b className={`bss-paid p-${r.shortBpsDay > 0 ? 'short' : r.shortBpsDay < 0 ? 'long' : 'none'}`}>{signed(r.shortBpsDay, 2)} bps</b></td><td className="num">{r.onPotPctYear === null ? '–' : `${signed(r.onPotPctYear, 1)}%`}</td><td className="num">{r.sign > 0 ? spanText(r.streakH * 3600) : '–'}</td><td>{t(ACTION[r.action] || r.action)}</td>
          </tr>)}</tbody></table>}
        {rows.length > shown.length ? <button type="button" className="btn btn-soft bss-all" onClick={() => setAll(true)}>{t('Show all {n} markets', { n: rows.length })}</button> : null}
        <p className="bss-fine">{t('“Paid a day” is the average of the last 24 settled hours. “On the pot” counts that only on the part of the pot that is short ({p}% at {l}x) and takes no cost out: the replay does.', { p: Math.round(share * 100), l: s.leverage })}</p>
      </div>
      <div className="bss-sim">
        <div className="bss-sim-controls">
          <label className="bss-field"><span>{t('The pot')}</span><div className="bss-amount"><input inputMode="decimal" value={s.pot} onChange={e => setS({ ...s, pot: e.target.value.replace(/[^0-9.]/g, '') })} aria-invalid={!valid} /><em>USD</em></div></label>
          <div className="bss-field"><span>{t('Leverage of the short')}</span><div className="seg2" role="group" aria-label={t('Leverage of the short')}>{[1, 2, 3].map(l => <button key={l} type="button" className={s.leverage === l ? 'on' : ''} onClick={() => setS({ ...s, leverage: l })}>{l}x</button>)}</div></div>
        </div>
        {!valid ? <p className="bss-fine">{t('A pot starts at $50.')}</p> : !market ? <p className="bss-fine">{t('Pick a market on the left.')}</p> : !d ? (sim.error ? <p className="bss-fine bad">{sim.error}</p> : <div className="bss-loading"><Skel h={54} /><Skel h={160} /></div>) : <>
          <h3>{t('{s}: a pot of {u} at {l}x', { s: d.market.symbol, u: usdShort(d.potUsd), l: d.leverage })}</h3>
          <div className="bss-split" role="img" aria-label={t('{a} held as the asset, {b} kept as collateral for a short of {a}', { a: usd2(d.plan.spotUsd), b: usd2(d.plan.collateralUsd) })}><span className="spot" style={{ width: `${d.plan.yieldSharePct}%` }}><b>{usd2(d.plan.spotUsd)}</b><small>{t('held as {s} ({n})', { s: d.market.symbol, n: d.plan.units })}</small></span><span className="coll"><b>{usd2(d.plan.collateralUsd)}</b><small>{t('collateral for the short')}</small></span></div>
          {d.now ? <p className={`bss-verdict a-${d.now.action}`}><b>{t(ACTION[d.now.action] || d.now.action)}</b><span>{d.now.text}</span></p> : null}
          {d.week ? <>
            <dl className="bss-read week">
              <div className="bss-line good"><dt>{t('Funding collected')}</dt><dd><b>{usd2(d.week.fundingUsd)}</b><small>{t('in the trade for {a} of {b} hours', { a: d.week.hoursIn, b: d.week.hours })}</small></dd></div>
              <div className="bss-line cost"><dt>{t('Costs')}</dt><dd><b>{usd2(-d.week.costsUsd)}</b><small>{t('{p} bps on the perp (the real book), {s} on the spot swap (assumed), each way', { p: d.costs.perpBps === null ? '?' : d.costs.perpBps.toFixed(1), s: d.costs.spotBps })}</small></dd></div>
              <div className={`bss-line ${d.week.netUsd >= 0 ? 'good' : 'cost'}`}><dt>{t('The week, net')}</dt><dd><b>{usd2(d.week.netUsd)}</b><small>{t('{b} bps of the pot · {p} a year at that pace', { b: signed(d.week.netBps, 1), p: d.week.annualPct === null ? '–' : `${signed(d.week.annualPct, 1)}%` })}</small></dd></div>
              {d.liq ? <div className="bss-line"><dt>{t('The short’s liquidation')}</dt><dd><b>{pxText(d.liq.price)}</b><small>{t('{p}% above the mark · {s} days of normal movement · {c} within a week', { p: d.liq.distPct.toFixed(0), s: d.liq.sigmas === null ? '?' : d.liq.sigmas.toFixed(1), c: chanceText(d.liq.touchPct7d) })}</small></dd></div> : null}
            </dl>
            <h4>{t('What the rule did')}</h4>
            {d.week.events.length ? <ol className="bss-events">{d.week.events.map(e => <li key={`${e.t}${e.type}`} className={`e-${e.type}`}><time>{new Date(e.t * 1000).toISOString().slice(5, 16).replace('T', ' ')}</time><b>{t(EVENT[e.type] || e.type)}</b><span>{e.text} {t('Cost {u}.', { u: usd2(e.costUsd) })}</span></li>)}</ol> : <p className="bss-fine">{t('Nothing: funding never paid the short enough for the legs to go on.')}</p>}
          </> : <p className="bss-fine">{t('No settled funding to replay yet.')}</p>}
          {d.flags.length ? <ul className="bss-flags">{d.flags.map((f, i) => <li key={`${f.code}${i}`} className="f-warn"><b>{t(REASON_LABEL[f.code] || f.code)}</b><span>{f.text}</span></li>)}</ul> : null}
          <p className="bss-fine">{t('The rule: the legs go on when the last {h} settled hours paid the short at least {o} bps a day on average, come off when that average is {c} or less, and are cut again when the price has moved {r}% since they were cut.', { h: d.bars.lookbackH, o: d.bars.openBpsDay, c: d.bars.closeBpsDay, r: d.bars.rebalancePct })} {t('A replay of what already happened, on settled funding and hourly closes. It does not say what funding will do next.')}</p>
        </>}
      </div>
    </div>
    <Credit s={b.source} at={rank.data?.at ?? b.at} />
  </section>
}

/** How every number on the desk is made, and what it cannot know. */
export function Method({ b }: { b: BasisBoard }) {
  const fee = (b.rows.find(r => r.takerBps !== null)?.takerBps ?? 0).toFixed(1)
  return <article className="bss-method">
    <section><h2>{t('What the desk reads')}</h2>
      <p>{t('Phoenix is an order book for perpetuals that lives on Solana. Its public API serves the state its program holds: every market’s terms, its mark and index price, its order book with the market makers’ quotes folded in, the funding it settled every hour, and hourly candles. No key is needed, and nothing on this page comes from anywhere else, except the Jupiter Perps column, which is read from that venue’s accounts on Solana.')}</p>
      <p>{t('Two of Phoenix’s figures are written two ways in its own documents: the taker fee (a percent in one place, a decimal in another) and the funding rate of the live statistics. The desk does not guess. It reads the fee as the unit that puts the median market between 1 and 10 bps, and the live funding rate as the unit that agrees with the cash the same market settled last hour. When neither fits, it shows no number built on that figure and the guard builds no order.')}</p></section>
    <section><h2>{t('Gap to index')}</h2><p>{t('mark ÷ index − 1, in basis points. The mark is the price Phoenix uses for profit, loss and liquidation; the index is the spot price it reads from outside. Right of the centre line the perp is rich and longs are paying to be long.')}</p></section>
    <section><h2>{t('Funding and carry')}</h2><p>{t('Funding is what longs pay shorts for an hour, as a share of the position; negative, and shorts pay longs. Phoenix quotes an eight hour rate and settles an eighth of it every hour, in dollars per unit held. The desk reads those dollars over the mark they were charged at, so a rate is a fact that was paid, not a forecast. Carry is what holding earns in a day: a long earns minus the funding, a short plus it. The ticket looks ahead with the average of the last 24 settled hours and says so.')}</p></section>
    <section><h2>{t('What a size costs')}</h2><p>{t('On Phoenix: half the spread (the best price against the mid), the impact (the book walked level by level for your size, against the best price) and the taker fee of {f} bps on what matched. On Jupiter Perps the fill is at the oracle price: there is no spread, and you pay the open fee and a price impact fee that grows with the size. The board’s cost column uses a copy of each book that is at most a minute and a half old and shows its age; the ticket reads the book again every time.', { f: fee })}</p></section>
    <section><h2>{t('The liquidation price')}</h2><p>{t('Initial margin is the notional over the most leverage Phoenix allows a position of that size (its tiers, in a straight line between their bounds). Maintenance is that times the market’s maintenance factor. The liquidation price is the mark at which collateral plus profit and loss equals maintenance: for a long (E − C/q) ÷ (1 − mr), for a short (E + C/q) ÷ (1 + mr), with E the entry, C the collateral after the fee, q the size and mr the maintenance per dollar. The tests hold this against the function in Phoenix’s own SDK. Funding a position pays comes out of its collateral, so the ticket also shows the price after the days you mean to hold it, and judges the risk on that one.')}</p></section>
    <section><h2>{t('A normal day, and the chance of liquidation')}</h2><p>{t('A normal day is σ: the standard deviation of one day’s return, from the last week of hourly closes. The ruler measures the distance to the liquidation price in those days. The chance of touching it within T days is 2 Φ(−d ÷ (σ √T)): a walk with no drift, watched all the time. Real markets jump, trend and gap over weekends, and next week need not move like last week. The figure is the mildest honest estimate, which is why it is a limit you set and not a comfort the desk offers.')}</p></section>
    <section><h2>{t('The guard')}</h2><p>{t('You set two limits: the most the way in may cost, fee included, and the most chance of liquidation you accept over the days you mean to hold. Outside either, or when a figure the answer depends on cannot be read (an old book, an unknown fee, a market whose exchange is closed), no order is built and every reason is listed. Inside both, the order carries the promise on chain: a price limit in ticks that no fill may cross, and the least amount that has to fill. Phoenix’s program holds both. The transaction is simulated against the chain before you are asked to sign, and your wallet signs it; this server never holds your key.')}</p>
      <p>{t('The account is your own cross-margin account on Phoenix. Everything in it stands behind every position in it, so the liquidation price stated here, worked from this position’s collateral alone, is never closer than the real one unless another position of the account is losing. The ticket says when the account holds others.')}</p></section>
    <section><h2>{t('Carry, the module')}</h2><p>{t('A pot at leverage L holds L ÷ (L + 1) of itself as the asset and keeps the rest as collateral for a short of the same size, so its dollar value does not move with the price. It goes in when the last day of settled funding paid the short at least a set amount, comes out when that average reaches zero, and cuts both legs again when the price has moved a set distance, which keeps the short’s liquidation price as far away as on the first day. The replay charges the perp’s real cost for that size and an assumed cost for the spot swap, and names the assumption.')}</p></section>
    <section><h2>{t('What it cannot know')}</h2><ul>
      <li>{t('What funding will do next. Every funding figure here is one that already settled.')}</li>
      <li>{t('A jump. The chance of liquidation assumes steps the size of last week’s.')}</li>
      <li>{t('A book that changes between the quote and the fill. That is what the on-chain limit and the least fill are for: the order fills inside your limit or not at all.')}</li>
      <li>{t('Real-world markets while their exchange is closed: the index is then the last known price and Phoenix holds fills inside a band. The guard refuses those unless you allow them.')}</li>
    </ul></section>
    <Credit s={b.source} at={b.at} />
  </article>
}
