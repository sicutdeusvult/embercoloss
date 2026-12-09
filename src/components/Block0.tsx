// 0️⃣ Block 0 on the coin page: the tag in the header and the tab that shows the coin's creation block.
// Block 0 is the block a coin is created in. A buy that lands in it is the earliest there can be, and it is nearly always a bundle:
// the creation and the buys handed to the block builder together. A Block 0 coin, which is every coin launched since it became the rule,
// charges 90% on every swap of that block (the pool's own fee schedule, Meteora DBC) and its tax from the next block on; with a Sniper
// Shield the Shield's own schedule carries it and starts at 90%. The server reads the block from the chain once
// it is final (solana/block0.mjs) and this tab shows it: who bought, what they spent, what the pool took.
import { api, type Block0Row, type Market } from '../lib/api'
import { config } from '../lib/config'
import { t } from '../lib/i18n'
import { ago, num, short, usd } from '../lib/format'
import { usePoll } from '../lib/hooks'
import { Empty, Icon, Skel } from './ui'
import { Link } from 'react-router-dom'

const blockUrl = (slot: number) => `https://solscan.io/block/${slot}`
const amount = (v = 0) => (v >= 100 ? num(v, 1) : v >= 1 ? v.toLocaleString(undefined, { maximumFractionDigits: 3 }) : v === 0 ? '0' : v.toPrecision(3))

/** The header tag of a coin that carries the fee. */
export function Block0Tag({ m }: { m: Market }) {
  if (!m.block0?.on) return null
  const p = (m.block0.feeBps || 9000) / 100
  const tax = (m.feeBps || 200) / 100
  return <span className="tag block0" title={m.shield ? (m.dlmm ? t('Every swap in the block this coin opened for trading paid {p}%. Its Sniper Shield starts there and falls to the {tax}% tax over {n} minutes. The pool itself charges it.', { p, tax, n: m.shield.minutes }) : t('Every swap in this coin\'s creation block paid {p}%. Its Sniper Shield starts there and falls to the {tax}% tax over {n} minutes. The pool itself charges it.', { p, tax, n: m.shield.minutes })) : (m.dlmm ? t('Every swap in the block this coin opened for trading paid {p}%. From the next block on the fee is the {tax}% tax. The pool itself charges it.', { p, tax }) : t('Every swap in this coin\'s creation block paid {p}%. From the next block on the fee is the {tax}% tax. The pool itself charges it.', { p, tax }))}>0️⃣ {t('Block 0 · {p}%', { p })}</span>
}

function Row({ r, m }: { r: Block0Row; m: Market }) {
  return <div className="tr">
    <div className="cell own" data-l={t('Wallet')}><Link to={`/w/${r.wallet}`} className="mono trunc">{short(r.wallet, 6)}</Link>{r.side === 'sell' ? <span className="pill s">{t('Sell')}</span> : null}{r.creator ? <span className="tag keep">{t('creator')}</span> : null}{r.create ? <span className="tag keep" title={t('This buy was inside the transaction that created the coin')}>{t('in the launch transaction')}</span> : null}</div>
    <div className="cell" data-l={r.side === 'sell' ? t('Sold for') : t('Spent')}><div className="big">{amount(r.quote)} {m.quoteTicker}</div><div className="sm">{usd(r.quoteUsd)}</div></div>
    <div className="cell" data-l={t('Fee')}><div className="big">{amount(r.fee)} {m.quoteTicker}{r.est ? '*' : ''}</div><div className="sm">{r.feePct.toFixed(r.feePct % 1 ? 1 : 0)}%{r.back > 0 ? ` · ${t('{v} back by referral', { v: amount(r.back) })}` : ''}</div></div>
    <div className="cell" data-l={m.symbol}><div className="big">{num(r.base, 0)}</div></div>
    <div className="cell" data-l={t('Of the supply')}><div className="big">{r.supplyPct.toFixed(r.supplyPct >= 10 ? 1 : 2)}%</div></div>
    <a href={config.explorer(r.signature)} target="_blank" rel="noreferrer" className="b0-tx" aria-label={t('Open the transaction')} title={t('Open the transaction')}>{Icon.ext({ width: 14, height: 14 })}</a>
  </div>
}

/** The tab: the rule the coin was launched with, what its creation block held, and every swap in it. */
export function Block0Panel({ m }: { m: Market }) {
  const q = usePoll(() => api.block0(m.pool), 15_000, [m.pool], Boolean(m.pool))
  const v = q.data; const tax = (m.feeBps || 200) / 100; const on = Boolean(m.block0?.on); const p = (m.block0?.feeBps || 9000) / 100
  const rule = on
    ? m.shield ? (m.dlmm ? t('Every swap in the block this coin opened for trading paid {p}%, the creator\'s included: its Sniper Shield starts at {p}% and falls to the {tax}% tax over {n} minutes. The pool itself charges it, whoever trades and from wherever.', { p, tax, n: m.shield.minutes }) : t('Every swap in this coin\'s creation block paid {p}%, the creator\'s included: its Sniper Shield starts at {p}% and falls to the {tax}% tax over {n} minutes. The pool itself charges it, whoever trades and from wherever.', { p, tax, n: m.shield.minutes }))
      : (m.dlmm ? t('Every swap in the block this coin opened for trading paid {p}%. From the next block on the fee is the {tax}% tax. The pool itself charges it, whoever trades and from wherever.', { p, tax }) : t('Every swap in this coin\'s creation block paid {p}%. From the next block on the fee is the {tax}% tax. The pool itself charges it, whoever trades and from wherever.', { p, tax }))
    : m.shield ? (m.dlmm ? t('This coin was launched with a Sniper Shield, not Block 0: a buy in its opening block paid the Shield\'s starting fee of {p}%.', { p: m.shield.peakBps / 100 }) : t('This coin was launched with a Sniper Shield, not Block 0: a buy in its creation block paid the Shield\'s starting fee of {p}%, except a Founder\'s Buy inside the launch transaction, which paid the {tax}% tax.', { p: m.shield.peakBps / 100, tax }))
      : (m.dlmm ? t('This coin was launched without Block 0: a buy in its opening block paid the {tax}% tax like any other.', { tax }) : t('This coin was launched without Block 0: a buy in its creation block paid the {tax}% tax like any other.', { tax }))
  const head = <div className="block0-note"><b>0️⃣ {t('Block 0')}</b><span>{(m.dlmm ? t('The block this coin opened for trading in. Nobody could buy before it, the creator included, so a buy that lands in it is the earliest there can be.') : t('The block this coin was created in. A buy that lands in it is the earliest there can be.'))} {rule}</span></div>
  if (!v) return <div className="block0-wrap">{head}<div className="card">{q.error ? <Empty title={(m.dlmm ? t('The opening block could not be loaded') : t('The creation block could not be loaded'))} body={q.error} /> : <div style={{ padding: 22 }}><Skel w={320} h={18} /></div>}</div></div>
  if (v.state !== 'ready') return <div className="block0-wrap">{head}<div className="card"><Empty title={(m.dlmm ? t('Reading the opening block from the chain') : t('Reading the creation block from the chain'))} body={t('This takes a few seconds after a launch. The page fills in by itself.')} /></div></div>
  const rows = v.rows || []; const fees = v.fees || { total: 0, totalUsd: 0, module: 0, protocol: 0, referral: 0 }; const spent = v.quote || 0
  return <div className="block0-wrap">
    {head}
    <div className="block0-figs">
      <div className="stat"><div className="k">{t('Buys in block 0')}</div><div className="v">{v.buys || 0}</div><div className="s">{t('{n} wallets', { n: v.buyers || 0 })}{v.sells ? ` · ${t('{n} sells', { n: v.sells })}` : ''}</div></div>
      <div className="stat"><div className="k">{t('Spent')}</div><div className="v">{amount(spent)} {m.quoteTicker}</div><div className="s">{usd(v.quoteUsd)}</div></div>
      <div className="stat"><div className="k">{t('Supply bought')}</div><div className="v">{(v.supplyPct || 0).toFixed((v.supplyPct || 0) >= 10 ? 1 : 2)}%</div><div className="s">{num(v.base, 0)} {m.symbol}</div></div>
      <div className="stat"><div className="k">{t('Fees the pool took')}</div><div className="v">{amount(fees.total)} {m.quoteTicker}</div><div className="s">{spent > 0 ? t('{p}% of what was spent', { p: ((fees.total / spent) * 100).toFixed(0) }) : usd(fees.totalUsd)}</div></div>
    </div>
    {!rows.length ? <div className="card"><Empty title={(m.dlmm ? t('Nobody bought in the opening block') : t('Nobody bought in the creation block'))} body={on && !m.shield ? t('The first buy came in a later block, at the {tax}% tax.', { tax }) : undefined} /></div>
      : <div className="tbl block0"><div className="tr th"><div>{t('Wallet')}</div><div>{t('Spent')}</div><div>{t('Fee')}</div><div>{m.symbol}</div><div>{t('Of the supply')}</div><div /></div>{rows.map(r => <Row key={`${r.signature}${r.side}`} r={r} m={m} />)}</div>}
    <div className="block0-foot">
      {fees.total > 0 ? <p>{t('Where the fees went: {a} {q} is Meteora\'s protocol fee and {c} {q} follows the coin\'s module, like every fee of this coin.', { a: amount(fees.protocol), c: amount(fees.module), q: m.quoteTicker })}{fees.referral > 0 ? ` ${t('{b} {q} went back to buyers who named a referral account: the program pays a referral a fifth of the protocol fee.', { b: amount(fees.referral), q: m.quoteTicker })}` : ''}</p> : null}
      <p><a href={blockUrl(v.slot || 0)} target="_blank" rel="noreferrer">{(m.dlmm ? t('Opening slot {n}', { n: (v.slot || 0).toLocaleString() }) : t('Creation slot {n}', { n: (v.slot || 0).toLocaleString() }))}</a> · {v.final ? t('read from the chain {a} ago, after the block was final', { a: ago(v.at) }) : t('read {a} ago, before the block was final; it is read again until it is', { a: ago(v.at) })}{v.more ? ` · ${t('{n} more swaps are in the totals', { n: v.more })}` : ''}</p>
      {rows.some(r => r.est) ? <p>* {t('The fee was worked out from the amounts, because the program\'s own record of this swap could not be read.')}</p> : null}
    </div>
  </div>
}
