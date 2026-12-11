/* ⚖️ Parity, the other three views: the Discount Window tried on the live board (nothing is bought), a wallet's tokenized stocks at
   the market and at par, and how every number on the desk is made. Data: GET /api/solana/parity/window, /parity/wallet/<address>,
   /parity/status. */
import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { useWallet } from '@solana/wallet-adapter-react'
import { api } from '../lib/api'
import { t } from '../lib/i18n'
import { short } from '../lib/format'
import { useDebounced, useLocalState, usePoll } from '../lib/hooks'
import { WalletButton } from '../solana/WalletButton'
import { Avatar, Skel } from './ui'
import { Attribution, Flags, Gauge, GapText, LevelTag } from './Parity'
import { config } from '../lib/config'
import { bpsText, priceText, SESSION_LABEL, usdShort, type ParityBoard, type ParityOff, type ParityWallet, type SessionId, type WindowPlan, type WindowSim as WindowSimData } from '../lib/parity'

export const WINDOW_SESSIONS: Array<{ id: string; label: string }> = [{ id: 'regular', label: 'Regular session only' }, { id: 'extended', label: 'Also pre-market and after hours' }, { id: 'any', label: 'At any hour' }]
export const WINDOW_CAPS = [-50, -25, 0, 25, 50, 100]
export const capLabel = (c: number) => (c === 0 ? t('par') : bpsText(c))

/** Every stock of a round and what the gate said about it: a bar from par to its whole cost at this slice, the cap marked on the bar, and the reasons when the window is closed.
 *  A round that ran also says what each buy came to: the premium the wallet paid over the share, worked out from what arrived, with its transaction. */
export function Decisions({ plan }: { plan: WindowPlan }) {
  const span = Math.max(100, Math.abs(plan.capBps) * 2); const ran = plan.decisions.some(x => x.fill)
  return <ul className="pty-decisions">{plan.decisions.map(x => { const f = x.fill; const bought = f && f.bought ? f : null; const missed = f && !f.bought ? f : null
    return <li key={x.mint} className={bought || (x.ok && !f) ? 'open' : 'shut'}>
      <div className="who"><b>{x.ticker}</b><span>{bought ? t('Bought this round') : missed ? t('Open, not bought') : x.ok ? (ran ? t('Window open') : t('Open: a round buys it')) : t('Closed: its slice stays in the pot')}</span></div>
      <div className="how"><Gauge bps={bought?.realizedBps ?? x.effectiveBps ?? x.premiumBps} span={span} cap={plan.capBps} wide />
        <span>{bought ? <><GapText bps={bought.realizedBps} /> {t('paid against the share')}{bought.sig ? <> · <a href={config.explorer(bought.sig)} target="_blank" rel="noreferrer">{t('transaction')}</a></> : null}</> : x.effectiveBps !== null ? <><GapText bps={x.effectiveBps} /> {t('with the slice counted')}</> : <span className="muted">{t('no gap to measure')}</span>}</span></div>
      {missed ? <Flags flags={[{ code: missed.code, text: missed.error }]} /> : x.ok ? null : <Flags flags={x.reasons?.length ? x.reasons : [{ code: x.codes[0] || 'unknown', text: x.why }]} />}
    </li> })}</ul>
}

/** The Discount Window on today's board: pick a basket, a pot and a cap, and read what a round would buy and what it would leave. */
export function WindowSim({ b }: { b: ParityBoard }) {
  const deepest = useMemo(() => [...b.rows].filter(r => r.level !== 'avoid').sort((x, y) => (y.liquidity.buySideUsd || 0) - (x.liquidity.buySideUsd || 0)).slice(0, 16), [b.rows])
  const [picked, setPicked] = useLocalState<string[]>('ember-window-basket', []); const [pot, setPot] = useLocalState('ember-window-pot', '500'); const [cap, setCap] = useLocalState<number>('ember-window-cap', 25); const [sessions, setSessions] = useLocalState('ember-window-sessions', 'regular'); const [more, setMore] = useState('')
  const known = useMemo(() => new Set(b.rows.map(r => r.symbol)), [b.rows]); const basket = picked.filter(s => known.has(s)); const chosen = basket.length ? basket : deepest.slice(0, 5).map(r => r.symbol)
  const amount = Number(pot); const valid = Number.isFinite(amount) && amount > 0; const q = useDebounced(JSON.stringify({ a: chosen, p: valid ? amount : 0, cap, sessions }), 300)
  const sim = usePoll<WindowSimData | ParityOff | null>(() => { const p = JSON.parse(q) as { a: string[]; p: number }; return p.a.length && p.p > 0 ? api.parityWindow({ assets: p.a, pot: p.p, capBps: cap, sessions }) : Promise.resolve(null) }, 20_000, [q], true)
  const toggle = (s: string) => setPicked(chosen.includes(s) ? chosen.filter(x => x !== s) : [...chosen, s].slice(0, 30))
  const add = () => { const s = b.rows.find(r => r.symbol.toLowerCase() === more.trim().toLowerCase() || r.underlying.toLowerCase() === more.trim().toLowerCase()); if (s && !chosen.includes(s.symbol)) setPicked([...chosen, s.symbol].slice(0, 30)); setMore('') }
  const d = sim.data && sim.data.live ? sim.data : null; const plan = d?.plan || null
  return <div className="pty-window">
    <div className="pty-window-copy">
      <h2>{t('A Stock Basket that only buys at or under par')}</h2>
      <p>{t('A Stock Basket coin spends its fee pot on stocks every hour and hands them to its holders, whatever the stocks cost. A Discount Window coin is the same coin with a gate in front of every buy: a stock is bought this round only if its whole cost, the pool’s gap and the slice’s own price impact together, is within the cap its creator picked. The swap itself is held to the same cap. A stock whose window is closed is skipped: its slice stays in the pot, and the next round cuts the pot again.')}</p>
      <p>{t('Try it here on the live board. Nothing is bought.')} {d ? (d.ready.ready ? <Link to="/launch">{t('Launch one in the studio')}</Link> : <span className="muted">{d.ready.why}</span>) : null}</p>
    </div>
    <div className="pty-window-form">
      <div className="pty-field"><span>{t('The basket')}</span><div className="pty-chips" role="group">{[...new Set([...chosen, ...deepest.map(r => r.symbol)])].slice(0, 24).map(s => <button key={s} type="button" className={`chip-sm${chosen.includes(s) ? ' on' : ''}`} onClick={() => toggle(s)}>{s}</button>)}</div>
        <div className="pty-add"><input value={more} onChange={e => setMore(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') add() }} placeholder={t('Add another by symbol')} /><button type="button" className="btn btn-sm btn-soft" onClick={add}>{t('Add')}</button></div></div>
      <label className="pty-field"><span>{t('The pot this round, in dollars')}</span><div className="pty-amount"><input inputMode="decimal" value={pot} onChange={e => setPot(e.target.value.replace(/[^0-9.]/g, ''))} aria-invalid={!valid} /><em>USD</em></div></label>
      <div className="pty-field"><span>{t('Buy a stock at most this much over its share')}</span><div className="pty-chips" role="group">{(d?.options.caps || WINDOW_CAPS).map(c => <button key={c} type="button" className={`chip-sm${cap === c ? ' on' : ''}`} onClick={() => setCap(c)}>{capLabel(c)}</button>)}</div></div>
      <label className="pty-field"><span>{t('Buy during')}</span><select value={sessions} onChange={e => setSessions(e.target.value)}>{WINDOW_SESSIONS.map(x => <option key={x.id} value={x.id}>{t(x.label)}</option>)}</select></label>
    </div>
    <div className="pty-window-out" aria-live="polite">
      {sim.loading && !plan ? <Skel h={160} /> : sim.error ? <p className="pty-quiet bad">{sim.error}</p> : sim.data && !sim.data.live ? <p className="pty-quiet bad">{sim.data.reason}</p> : plan ? <>
        <p className="pty-window-sum"><b>{plan.open === plan.assets ? t('Every window is open.') : plan.open === 0 ? t('Every window is closed.') : t('{o} of {n} windows are open.', { o: plan.open, n: plan.assets })}</b> {t('A round now would spend {s} and carry {c} to the next one. Each stock’s slice is {x}.', { s: priceText(plan.spendUsd), c: priceText(plan.carryUsd), x: priceText(plan.sliceUsd) })}{plan.sessionLabel ? ` ${t(SESSION_LABEL[plan.session as SessionId] || plan.sessionLabel)}.` : ''}</p>
        <Decisions plan={plan} />
        {d && d.unknown.length ? <p className="pty-fine">{t('Not on the desk, so left out: {s}.', { s: d.unknown.join(', ') })}</p> : null}
      </> : <p className="pty-quiet">{t('Pick at least one stock and a pot.')}</p>}
    </div>
    <Attribution a={b.attribution} board={b} at={b.at} />
  </div>
}

/** The connected wallet's tokenized stocks: what they are worth in the pools, and what the shares they stand for are worth. */
export function MyStocks({ b }: { b: ParityBoard }) {
  const wallet = useWallet(); const owner = wallet.publicKey?.toBase58() || ''
  const r = usePoll<ParityWallet | ParityOff | null>(() => (owner ? api.parityWallet(owner) : Promise.resolve(null)), 30_000, [owner], Boolean(owner)); const d = r.data && r.data.live ? r.data : null
  if (!owner) return <div className="pty-off"><h2>{t('Your tokenized stocks, at the market and at par')}</h2><p>{t('Connect a wallet and the desk lists every tokenized stock it holds: the tokens, the shares they stand for, what the pools would pay for them and what the shares are worth.')}</p><WalletButton className="btn btn-ink" label={t('Connect a wallet')} /></div>
  if (r.loading && !d) return <Skel h={180} />
  if (r.error || (r.data && !r.data.live)) return <div className="pty-off"><h2>{t('The wallet could not be read')}</h2><p>{r.error || (r.data && !r.data.live ? r.data.reason : '')}</p><p className="pty-fine">{t('Wallet balances come from Coingecko’s onchain wallet endpoint, which needs the Analyst plan or above.')}</p></div>
  if (!d || !d.rows.length) return <div className="pty-off"><h2>{t('No tokenized stock in this wallet')}</h2><p>{t('{w} holds none of the tokens on the desk.', { w: short(owner) })}</p><Link className="btn btn-soft" to="/parity">{t('See the desk')}</Link></div>
  return <div className="pty-mine">
    <p className="pty-standing"><span>{t('In the pools these are worth {m}; the shares they stand for are worth {p}.', { m: priceText(d.totals.marketUsd), p: priceText(d.totals.parUsd) })}</span><span>{d.totals.gapUsd < 0 ? t('Selling now would give up {g} against the shares.', { g: priceText(Math.abs(d.totals.gapUsd)) }) : t('The pools pay {g} over the shares right now.', { g: priceText(d.totals.gapUsd) })}</span></p>
    <div className="pty-table-wrap"><table className="pty-table mine"><thead><tr><th scope="col">{t('Token')}</th><th scope="col" className="num">{t('Tokens')}</th><th scope="col" className="num c-ref">{t('Shares they stand for')}</th><th scope="col" className="num">{t('In the pools')}</th><th scope="col" className="num c-depth">{t('At the share’s price')}</th><th scope="col" className="c-gap">{t('Gap to the share')}</th><th scope="col" className="num c-vol">{t('Sell within 0.5%')}</th></tr></thead>
      <tbody>{d.rows.map(x => <tr key={x.mint}><th scope="row"><Link to={`/parity/${x.symbol}`} className="pty-tok"><Avatar name={x.symbol} image={x.icon} size={32} /><span><b>{x.symbol}</b><small>{x.underlying}</small></span></Link></th>
        <td className="num">{x.tokens.toLocaleString('en-US', { maximumFractionDigits: 6 })}</td><td className="num c-ref">{x.shares.toLocaleString('en-US', { maximumFractionDigits: 6 })}</td><td className="num">{priceText(x.marketUsd)}</td><td className="num c-depth">{priceText(x.parUsd)}</td>
        <td className="c-gap"><Gauge bps={x.premiumBps} /><GapText bps={x.premiumBps} /></td><td className="num c-vol">{usdShort(x.sell50Usd)}<LevelTag level={x.level} /></td></tr>)}</tbody></table></div>
    <Attribution a={d.attribution} board={b} at={d.at} />
  </div>
}

/** How the numbers are made, and what the desk is running on right now. */
export function Method({ b }: { b: ParityBoard }) {
  const st = usePoll(() => api.parityStatus(), 60_000, [], true); const s = st.data; const k = s?.key
  return <div className="pty-method">
    <div className="pty-method-text">
      <h2>{t('How every number here is made')}</h2>
      <dl>
        <div><dt>{t('The token’s price')}</dt><dd>{t('Coingecko’s onchain price of the token, from its pools on Solana. A pool trades raw tokens, so this is a raw price.')}</dd></div>
        <div><dt>{t('Shares per token')}</dt><dd>{t('A tokenized stock on Solana carries a multiplier in its mint account (Token-2022, Scaled UI Amount): one token stands for that many shares, and the issuer raises it when a dividend is reinvested or a share splits. The desk reads it from the chain.')}</dd></div>
        <div><dt>{t('A share, as the token')}</dt><dd>{t('The raw price divided by the multiplier. This is what compares with the stock.')}</dd></div>
        <div><dt>{t('The share')}</dt><dd>{t('The stock’s own price from Jupiter’s stocks directory, and from Pyth as a cross-check when the server has a Pyth key. Not Coingecko’s figure, and never shown as one.')}</dd></div>
        <div><dt>{t('Gap to the share')}</dt><dd>{t('A share as the token, over the share, minus one, in basis points. A hundred basis points is one percent.')}</dd></div>
        <div><dt>{t('What a size costs')}</dt><dd>{t('A buyer takes the token out of the pools. With S dollars of the token in them, a buy of U dollars moves the average price by about U over S: exact for a constant-product pool, an estimate for a concentrated one, where liquidity near the price fills better and liquidity far from it fills worse. Jupiter’s quote is the fill, and the guarded buy checks its cap on that quote.')}</dd></div>
        <div><dt>{t('Every pool, not only the deepest')}</dt><dd>{t('Coingecko’s read of many tokens at once carries one pool per token, the most liquid. The desk reads each token’s list of pools in turn and then every listed pool by address, so the depth is the sum and the pools can be compared. Until a token’s list is read its row stands on the deepest pool and says so: a floor, never a guess.')}</dd></div>
        <div><dt>{t('Which pools count')}</dt><dd>{t('A pool counts when what stands against the token is SOL or a dollar stablecoin (USDC, USDT, PYUSD, USD1, USDG, USDS, JupUSD), it holds at least $1,000 and it has traded within a day. A pool against anything else is listed on the token’s page and counted nowhere, and a token whose price comes from such a pool is not buyable here.')}</dd></div>
        <div><dt>{t('The movers')}</dt><dd>{t('Coingecko’s megafilter for coins orders every tokenized stock it lists on Solana by how far the token moved over a stretch, with its market cap and its volume on every venue. The desk lays its own reading over each: the gap now, and, from the samples it keeps, what the share did and where the gap started. A coin the desk does not carry is listed without a gap.')}</dd></div>
        <div><dt>{t('When the desk says no')}</dt><dd>{t('Without a fresh reference, a known multiplier, a recent trade, real depth and pools that agree, a token is not buyable here, and the page says which of those is missing.')}</dd></div>
      </dl>
    </div>
    <div className="pty-method-live">
      <h2>{t('What the desk runs on right now')}</h2>
      <dl className="pty-kv">
        <div><dt>{t('Coingecko price basis')}</dt><dd>{b.basis.basis === 'raw' ? t('raw pool price') : t('already per share')}<small>{b.basis.measured ? t('measured on {n} tokens', { n: b.basis.evidence }) : t('assumed: too few tokens to measure')}</small></dd></div>
        <div><dt>{t('Multipliers from')}</dt><dd>{t(b.sources.multipliers.from)}<small>{b.sources.multipliers.error ? t('the chain could not be read just now') : b.sources.multipliers.rpc === 'off' ? t('the chain is not read on this server') : t(b.sources.multipliers.rpc)}</small></dd></div>
        {b.sources.pools ? <div><dt>{t('Pools counted')}</dt><dd>{t('{n} of {m} tokens', { n: b.sources.pools.counted, m: b.sources.pools.of })}<small>{b.sources.pools.error ? t('part of it could not be read just now') : t('{n} pools read by address', { n: b.sources.pools.read })}</small></dd></div> : null}
        <div><dt>{t('Second reference')}</dt><dd>{b.sources.pyth.on ? 'Pyth' : t('none')}<small>{b.sources.pyth.on ? (b.sources.pyth.error ? t('not answering') : t('{n} shares priced', { n: b.sources.pyth.prices })) : t('set PYTH_API_KEY to add one')}</small></dd></div>
        {s ? <><div><dt>{t('Coingecko plan')}</dt><dd>{k?.plan || s.plan}<small>{s.host}</small></dd></div>
          {k && typeof k.remainingThisMonth === 'number' ? <div><dt>{t('Calls left this month')}</dt><dd>{k.remainingThisMonth.toLocaleString('en-US')}<small>{typeof k.monthlyCredit === 'number' ? t('of {n}', { n: k.monthlyCredit.toLocaleString('en-US') }) : ''}</small></dd></div> : null}
          <div><dt>{t('Calls by this server')}</dt><dd>{s.usage.calls.toLocaleString('en-US')}<small>{t('{h} answered from memory', { h: s.usage.cacheHits.toLocaleString('en-US') })}</small></dd></div>
          <div><dt>{t('Gap history')}</dt><dd>{s.sampler.on ? t('sampling every {n} s', { n: s.sampler.everySec }) : t('when someone looks')}<small>{t('{n} tokens kept', { n: s.sampler.tokensWithHistory })}</small></dd></div>
          {s.movers ? <div><dt>{t('Movers')}</dt><dd>{s.movers.available ? t('Coingecko megafilter') : t('off on this plan')}<small>{s.movers.available ? t('fresh for {n} s', { n: s.movers.everySec }) : t('a paid Coingecko plan carries it')}</small></dd></div> : null}
          <div><dt>{t('Discount Window')}</dt><dd>{s.window.ready ? t('open for launches') : t('closed')}<small>{s.window.ready ? '' : s.window.why}</small></dd></div></> : null}
      </dl>
      <p className="pty-fine">{t('The server’s Coingecko key never leaves the server: the page reads Ember’s API, not Coingecko’s.')}</p>
    </div>
    <Attribution a={b.attribution} board={b} at={b.at} />
  </div>
}
