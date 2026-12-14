/* ⚖️👛 Parity, a wallet: any Solana address read against the desk, with nothing connected and nothing signed. Paste an address or a
   link to a wallet's page (or use the wallet that is connected), and the view lists the tokenized stocks it holds: the tokens, the
   shares they stand for, what the pools would pay and what the shares are worth; what the wallet made on each; and its swaps of the
   last seven days, each against the desk's own record of that minute. Data: GET /api/solana/parity/wallet/<address>.
   Whose number is whose: the holdings, the profit and loss and the swaps are Coingecko's (three of its wallet endpoints, read by this
   server with its own key); the shares, the value at par, the gap and what a trade paid against the share are the desk's.
   The address lives in the URL (/parity/wallet/<address>), so a reading can be sent to somebody as a link. */
import { useEffect, useState, type FormEvent } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { useWallet } from '@solana/wallet-adapter-react'
import { api } from '../lib/api'
import { t } from '../lib/i18n'
import { ago, short } from '../lib/format'
import { usePoll } from '../lib/hooks'
import { WalletButton } from '../solana/WalletButton'
import { Avatar, Skel } from './ui'
import { Attribution, Gauge, GapText, LevelTag } from './Parity'
import { bpsText, isEvmAddress, moveSide, moveText, priceText, qtyText, SESSION_LABEL, signedUsd, usdShort, valueText, walletIn, type ParityBoard, type ParityOff, type ParityPaid, type ParityWallet, type ParityWalletPnl, type ParityWalletTrade } from '../lib/parity'

const side = (v: number | null | undefined) => `pty-move m-${moveSide(v)}`

/** What the wallet made on one token, as Coingecko counts it: what it is sitting on, and under it what it took out. */
function Pnl({ p }: { p: ParityWalletPnl | null }) {
  if (!p) return <span className="pty-quiet-cell" title={t('Coingecko has no swap in which this wallet bought the token: it came in by transfer, or before its record.')}>–</span>
  return <><span className={side(p.unrealizedUsd)}>{p.unrealizedUsd === null ? '–' : signedUsd(p.unrealizedUsd)}</span>{p.realizedUsd ? <small className={side(p.realizedUsd)} title={t('Already taken out by selling.')}>{t('{v} taken out', { v: signedUsd(p.realizedUsd) })}</small> : null}</>
}
/** One line on what a side of the week's swaps paid against the share, where the desk's record covers them. */
function Paid({ p, bought }: { p: ParityPaid; bought: boolean }) {
  if (!p.n) return null
  if (!p.covered || p.gapBps === null) return <span>{bought ? t('{n} bought, {v}: older than the desk’s record, so no gap.', { n: p.n, v: usdShort(p.usd) }) : t('{n} sold, {v}: older than the desk’s record, so no gap.', { n: p.n, v: usdShort(p.usd) })}</span>
  return <span>{bought ? t('{c} of {n} buys inside the desk’s record: {v}, about {g} against the share.', { v: usdShort(p.coveredUsd), c: p.covered, n: p.n, g: bpsText(p.gapBps) }) : t('{c} of {n} sales inside the desk’s record: {v}, about {g} against the share.', { v: usdShort(p.coveredUsd), c: p.covered, n: p.n, g: bpsText(p.gapBps) })}</span>
}
function Trade({ x }: { x: ParityWalletTrade }) {
  const off = x.session !== 'regular'
  return <tr className={x.side}>
    <th scope="row"><a href={`https://solscan.io/tx/${x.tx}`} target="_blank" rel="noreferrer" title={new Date(x.at * 1000).toUTCString()}>{t('{t} ago', { t: ago(x.at) })}</a>{off ? <small title={t('The share’s price outside the regular session is its last print, so a gap then says less.')}>{t(SESSION_LABEL[x.session] || x.session)}</small> : null}</th>
    <td className="c-what"><b>{x.side === 'buy' ? t('Bought') : t('Sold')}</b> <Link to={`/parity/${x.symbol}`}>{x.symbol}</Link></td>
    <td className="num c-ref">{qtyText(x.tokens)}</td><td className="num">{usdShort(x.usd)}</td><td className="num c-depth">{priceText(x.shareUsd)}</td>
    <td className="num c-gap">{x.gapBps === null ? <span className="pty-quiet-cell" title={t('The desk kept no sample within two and a half minutes of this trade.')}>–</span> : <><GapText bps={x.gapBps} /><small title={t('The share’s price in the desk’s sample nearest the trade.')}>{t('share {p}', { p: priceText(x.referenceUsd) })}</small></>}</td>
  </tr>
}

/** Any wallet's tokenized stocks: what they are worth in the pools and as shares, what the wallet made on them, and what it did this week. */
export function Wallets({ b }: { b: ParityBoard }) {
  const { address = '' } = useParams(); const nav = useNavigate(); const wallet = useWallet(); const mine = wallet.publicKey?.toBase58() || ''
  const [typed, setTyped] = useState(address); const [bad, setBad] = useState(''); useEffect(() => { setTyped(address); setBad('') }, [address])
  const owner = walletIn(address) || (address ? '' : mine) /* an address in the URL is the one that is read; without one, the wallet that is connected */
  /* a wallet is read when it is opened and again every ten minutes while the page is looked at: a reading is three requests of the server's key, and what a wallet holds does not move by the second */
  const r = usePoll<ParityWallet | ParityOff | null>(() => (owner ? api.parityWallet(owner) : Promise.resolve(null)), 600_000, [owner], Boolean(owner)); const d = r.data && r.data.live ? r.data : null
  const read = (e: FormEvent) => { e.preventDefault(); const a = walletIn(typed); if (!a) { setBad(isEvmAddress(typed) ? t('That is an address of an Ethereum-style chain. This view reads Solana wallets.') : t('No Solana address in that. Paste a wallet address, or a link to a wallet’s page.')); return } setBad(''); nav(`/parity/wallet/${a}`) }
  const form = <form className="pty-wallet-form" onSubmit={read}>
    <label htmlFor="pty-wallet-q">{t('Wallet address')}</label>
    <div><input id="pty-wallet-q" className="input" value={typed} onChange={e => { setTyped(e.target.value); setBad('') }} placeholder={t('A Solana address, or a link to a wallet’s page')} spellCheck={false} autoComplete="off" autoCapitalize="off" inputMode="text" aria-invalid={Boolean(bad)} aria-describedby={bad ? 'pty-wallet-bad' : undefined} />
      <button type="submit" className="btn btn-ink" disabled={!typed.trim()}>{t('Read this wallet')}</button>
      {mine && mine !== owner ? <Link className="btn btn-soft" to={`/parity/wallet/${mine}`}>{t('Read mine')}</Link> : null}{!mine && !owner ? <WalletButton className="btn btn-soft" label={t('Or connect a wallet')} /> : null}</div>
    {bad ? <p id="pty-wallet-bad" className="pty-quiet bad" role="alert">{bad}</p> : address && !owner ? <p className="pty-quiet bad" role="alert">{t('That link holds no Solana address.')}</p> : null}
  </form>
  const head = <div className="pty-wallet-head">
    <h2>{t('Any wallet’s tokenized stocks, at the market and at par')}</h2>
    <p>{t('Paste a Solana address and the desk lists every tokenized stock it holds: the tokens, the shares they stand for, what the pools would pay for them and what the shares are worth, what it made on each, and what it traded this week. Read only: nothing is connected and nothing is signed.')}</p>
    {form}
  </div>
  if (!owner) return <div className="pty-wallet">{head}</div>
  const who = <p className="pty-wallet-who"><b title={owner}>{short(owner, 6)}</b><span>{owner === mine ? t('your connected wallet, read only') : t('read only: nothing is connected')}</span><a href={`https://solscan.io/account/${owner}`} target="_blank" rel="noreferrer">Solscan</a></p>
  if (r.loading && !d) return <div className="pty-wallet">{head}{who}<Skel h={180} /></div>
  if (r.error || (r.data && !r.data.live)) return <div className="pty-wallet">{head}{who}<div className="pty-off"><h2>{t('The wallet could not be read')}</h2><p>{r.error || (r.data && !r.data.live ? r.data.reason : '')}</p>{/plan|Demo key|refuses/i.test(r.error || (r.data && !r.data.live ? r.data.reason : '') || '') ? <p className="pty-fine">{t('A wallet is read through Coingecko’s onchain wallet endpoints, which need the Analyst plan or above.')}</p> : null}</div></div>
  if (!d) return <div className="pty-wallet">{head}{who}</div>
  const T = d.trades; const w = d.wallet; const nothing = !d.rows.length && !d.closed.length && !T.rows.length
  const context = w.totalUsd !== null && w.holdings > 0 ? (w.stocksPct !== null ? t('That is {p} of what Coingecko prices in this wallet ({v} in {n} tokens).', { p: moveText(w.stocksPct).replace(/^\+/, ''), v: usdShort(w.totalUsd), n: w.holdings }) : t('Coingecko prices {v} in this wallet, in {n} tokens.', { v: usdShort(w.totalUsd), n: w.holdings })) : ''
  return <div className="pty-wallet">
    {head}{who}
    {nothing ? <div className="pty-off"><h2>{t('No tokenized stock in this wallet')}</h2><p>{t('{w} holds none of the tokens on the desk, and traded none this week.', { w: short(owner) })} {context}</p><Link className="btn btn-soft" to="/parity">{t('See the desk')}</Link></div> : <>
      {d.rows.length ? <>
        <p className="pty-standing"><span>{t('In the pools these are worth {m}; the shares they stand for are worth {p}.', { m: priceText(d.totals.marketUsd), p: priceText(d.totals.parUsd) })}</span><span>{d.totals.gapUsd < 0 ? t('Selling now would give up {g} against the shares.', { g: priceText(Math.abs(d.totals.gapUsd)) }) : t('The pools pay {g} over the shares right now.', { g: priceText(d.totals.gapUsd) })}</span>{context ? <span>{context}</span> : null}</p>
        <div className="pty-table-wrap"><table className="pty-table mine"><thead><tr><th scope="col">{t('Token')}</th><th scope="col" className="num c-tok">{t('Tokens')}</th><th scope="col" className="num c-ref">{t('Shares they stand for')}</th><th scope="col" className="num">{t('In the pools')}</th><th scope="col" className="num c-depth">{t('At the share’s price')}</th><th scope="col" className="c-gap">{t('Gap to the share')}</th><th scope="col" className="num c-buy" title={t('The average price this wallet paid for a token, by Coingecko’s count of its swaps.')}>{t('Bought at')}</th><th scope="col" className="num c-pnl" title={t('Coingecko’s count from the swaps it indexed: what the wallet is sitting on, and what it took out.')}>{t('On paper')}</th><th scope="col" className="num c-vol">{t('Sell within 0.5%')}</th></tr></thead>
          <tbody>{d.rows.map(x => <tr key={x.mint}><th scope="row"><Link to={`/parity/${x.symbol}`} className="pty-tok"><Avatar name={x.symbol} image={x.icon} size={32} /><span><b>{x.symbol}</b><small>{x.underlying}</small></span></Link></th>
            <td className="num c-tok">{qtyText(x.tokens)}</td><td className="num c-ref">{qtyText(x.shares)}</td>
            <td className="num">{valueText(x.marketUsd)}{x.sharePct !== null && d.rows.length > 1 ? <small title={t('Its part of the tokenized stocks in this wallet.')}>{moveText(x.sharePct).replace(/^\+/, '')}</small> : null}</td><td className="num c-depth">{valueText(x.parUsd)}</td>
            <td className="c-gap"><Gauge bps={x.premiumBps} /><GapText bps={x.premiumBps} /></td>
            <td className="num c-buy">{x.pnl && x.pnl.avgBuyUsd ? priceText(x.pnl.avgBuyUsd) : '–'}{x.pnl && x.pnl.buys ? <small>{x.pnl.buys === 1 ? t('one buy') : t('{n} buys', { n: x.pnl.buys })}</small> : null}</td>
            <td className="num c-pnl"><Pnl p={x.pnl} /></td>
            <td className="num c-vol">{usdShort(x.sell50Usd)}<LevelTag level={x.level} /></td></tr>)}</tbody></table></div>
      </> : <p className="pty-standing"><span>{t('It holds none of the tokens on the desk now.')}</span>{context ? <span>{context}</span> : null}</p>}
      {d.closed.length ? <p className="pty-wallet-closed"><b>{t('Sold out of')}</b>{d.closed.map(c => <span key={c.mint}><Link to={`/parity/${c.symbol}`}>{c.symbol}</Link> <i className={side(c.realizedUsd)}>{c.realizedUsd === null ? '–' : signedUsd(c.realizedUsd)}</i></span>)}</p> : null}
      <section className="pty-sec pty-wallet-trades">
        <h2>{t('Its trades in tokenized stocks')}<small>{t('the last {n} days', { n: T.days })}</small></h2>
        {!T.read ? <p className="pty-quiet">{t('The trades could not be read just now.')}</p> : T.rows.length ? <>
          <p className="pty-standing"><Paid p={T.bought} bought /><Paid p={T.sold} bought={false} /></p>
          <div className="pty-table-wrap"><table className="pty-table trades"><thead><tr><th scope="col">{t('When')}</th><th scope="col">{t('Trade')}</th><th scope="col" className="num c-ref">{t('Tokens')}</th><th scope="col" className="num">{t('Value')}</th><th scope="col" className="num c-depth">{t('A share, as traded')}</th><th scope="col" className="num c-gap" title={t('The trade’s price per share against the share’s price in the desk’s sample nearest the trade. Good to about ten basis points.')}>{t('Against the share')}</th></tr></thead>
            <tbody>{T.rows.map(x => <Trade key={`${x.tx}:${x.mint}:${x.side}`} x={x} />)}</tbody></table></div>
          {T.more ? <p className="pty-fine">{t('And {n} more, older.', { n: T.more })}</p> : null}
        </> : <p className="pty-quiet">{t('No trade in a token of the desk in the last {n} days.', { n: T.days })}</p>}
      </section>
    </>}
    {d.gaps.map((g, i) => <p key={i} className="pty-note warn">{g}</p>)}
    <p className="pty-fine">{t('What the wallet holds, what it made and what it traded are Coingecko’s wallet endpoints, asked through this server: the address goes nowhere else, and no reading is stored. The shares, the value at par and the gap are the desk’s.')}{' '}
      {t('A trade is held against the share’s price in the desk’s sample nearest to it, when one stands within two and a half minutes: the record reaches back one to two days, and the figure is good to about ten basis points.')}{' '}
      {t('Profit and loss count the swaps Coingecko indexed: a token that came in by transfer has no buying price there.')}</p>
    <Attribution a={d.attribution} board={b} at={d.at} />
  </div>
}
