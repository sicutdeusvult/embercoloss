/* ⚖️ Parity, one token in full: every pool at its own gap, how much fits, the guarded buy, the gap as the desk saw it, the other wrappers
   of the same share and where they trade. Data: GET /api/solana/parity/asset/<id>, /parity/size and POST /parity/buy. */
import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { useWallet } from '@solana/wallet-adapter-react'
import { api } from '../lib/api'
import { t, locale } from '../lib/i18n'
import { ago, short } from '../lib/format'
import { useDebounced, useLocalState, usePoll, useToast } from '../lib/hooks'
import { signBase64, friendlyError } from '../solana/sign'
import { WalletButton } from '../solana/WalletButton'
import { Avatar, Skel } from './ui'
import { Attribution, Flags, Gauge, GapText, LevelTag, SessionPill, FixtureNote } from './Parity'
import { bpsText, closePath, gapPath, POOL_OUT_LABEL, priceText, spanText, usdShort, walletIn, windowText, type ParityAsset, type ParityBuy, type ParityOff, type ParityRefusal, type ParityRow, type ParitySession, type ParitySize } from '../lib/parity'

const CAPS = [-25, 0, 25, 50, 100]; const SESSION_SETS: Array<{ id: string; label: string }> = [{ id: 'regular', label: 'Regular session only' }, { id: 'regular,pre,post', label: 'Also pre-market and after hours' }, { id: 'any', label: 'At any hour' }]
const capLabel = (c: number) => (c === 0 ? t('par') : bpsText(c))
const Section = ({ title, note, children }: { title: string; note?: ReactNode; children: ReactNode }) => <section className="pty-sec"><h2>{title}</h2>{note ? <p className="pty-sec-note">{note}</p> : null}{children}</section>

/** The gap as the desk recorded it: a line around par, with the scale in words. */
function GapChart({ points }: { points: ParityAsset['history'] }) {
  const W = 640, H = 120; const g = useMemo(() => gapPath(points, W, H), [points])
  if (!g) return <p className="pty-quiet">{t('The desk keeps the gap from the first time it reads a token. Two readings make a line: come back in a few minutes.')}</p>
  const last = points[points.length - 1]; const time = (s: number) => new Date(s * 1000).toLocaleString(locale(), { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })
  return <figure className="pty-chart">
    <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" role="img" aria-label={t('The gap to the share over time, around par.')}><line className="par" x1={0} x2={W} y1={g.zeroY} y2={g.zeroY} /><path d={g.d} className={last[1] < 0 ? 'under' : 'over'} /></svg>
    <figcaption><span>{time(g.from)}</span><span>{t('par is the gold line; the frame is {s} either side', { s: bpsText(g.span).replace('+', '') })}</span><span>{time(g.to)}</span></figcaption>
  </figure>
}
/** Seven days of the token's share price, hour by hour. */
function PriceChart({ candles }: { candles: NonNullable<ParityAsset['candles']> }) {
  const W = 640, H = 120; const g = useMemo(() => closePath(candles, W, H), [candles]); if (!g) return <p className="pty-quiet">{t('Coingecko has too few candles for this pool to draw.')}</p>
  const day = (s: number) => new Date(s * 1000).toLocaleDateString(locale(), { month: 'short', day: 'numeric' })
  return <figure className="pty-chart"><svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" role="img" aria-label={t('The token’s share price over the last days.')}><path d={g.d} className="price" /></svg>
    <figcaption><span>{day(g.from)}</span><span>{priceText(g.lo)} {t('to')} {priceText(g.hi)}</span><span>{day(g.to)}</span></figcaption></figure>
}

/** How much fits: the largest buy and the largest sale inside each budget, from what the pools hold. */
function Ladder({ ladder, exact }: { ladder: ParitySize['ladder']; exact: boolean }) {
  return <div className="pty-ladder"><table><thead><tr><th scope="col">{t('Moving the price at most')}</th><th scope="col" className="num">{t('Buy up to')}</th><th scope="col" className="num">{t('Sell up to')}</th></tr></thead>
    <tbody>{ladder.map(l => <tr key={l.budgetBps}><th scope="row">{bpsText(l.budgetBps).replace('+', '')}</th><td className="num">{usdShort(l.buyUsd)}</td><td className="num">{usdShort(l.sellUsd)}</td></tr>)}</tbody></table>
    <p className="pty-fine">{t('Worked from what the pools hold, as if they were constant-product pools at one price: a buy from the token in them, a sale from what stands against it. Liquidity placed near the price fills better than this, liquidity parked far from it fills worse. The pool fee is on top.')}{exact ? '' : ` ${t('One pool came without its balances and is counted as half its reserve a side.')}`}</p></div>
}

/** The ticket: size a trade against the pools, then build the buy only if it fills under the cap. */
function Ticket({ row, session, onDone }: { row: ParityRow; session: ParitySession; onDone: () => void }) {
  const wallet = useWallet(); const owner = wallet.publicKey?.toBase58() || ''; const toast = useToast()
  const [side, setSide] = useState<'buy' | 'sell'>('buy'); const [amount, setAmount] = useLocalState('ember-parity-amount', '250'); const [pay, setPay] = useLocalState<'USDC' | 'SOL'>('ember-parity-pay', 'USDC')
  const [cap, setCap] = useLocalState<number>('ember-parity-cap', 25); const [sessions, setSessions] = useLocalState('ember-parity-sessions', 'regular'); const [busy, setBusy] = useState(''); const [result, setResult] = useState<ParityBuy | ParityRefusal | null>(null); const [sent, setSent] = useState('')
  const amt = Number(amount); const valid = Number.isFinite(amt) && amt > 0; const q = useDebounced(JSON.stringify({ a: valid ? amount : '', pay, side, cap, sessions }), 350)
  const size = usePoll<ParitySize | ParityOff | null>(() => { const p = JSON.parse(q) as { a: string }; return p.a ? api.paritySize({ asset: row.mint, amount: p.a, payWith: pay, side, capBps: cap, sessions }) : Promise.resolve(null) }, 20_000, [q, row.mint], true)
  useEffect(() => { setResult(null); setSent('') }, [q, row.mint])
  const s = size.data && size.data.live ? size.data : null; const gate = s?.gate || null
  const buy = async () => {
    if (!owner || !valid) return; setBusy(t('Checking the gate…')); setResult(null); setSent('')
    try {
      const r = await api.parityBuy({ sender: owner, asset: row.mint, amount: String(amount).trim(), pay_with: pay, cap_bps: cap, slippage_bps: 100, sessions }); setResult(r)
      if ('refused' in r || !r.transactionBase64) return
      setBusy(t('Sign in wallet…')); const signed = await signBase64(wallet, r.transactionBase64, true); setBusy(t('Sending…')); const done = await api.submitSwap(signed, true); setSent(done.signature)
      toast.push({ kind: 'ok', text: t('Bought {s} under your cap.', { s: row.symbol }), href: `https://solscan.io/tx/${done.signature}`, label: 'Solscan' }); onDone()
    } catch (e) { toast.push({ kind: 'bad', text: friendlyError(e) }) } finally { setBusy('') }
  }
  const built = result && !('refused' in result) ? result : null; const refused = result && 'refused' in result ? result : null
  return <aside className="pty-ticket">
    <div className="tabs" role="tablist"><button type="button" role="tab" aria-selected={side === 'buy'} className={side === 'buy' ? 'on' : ''} onClick={() => setSide('buy')}>{t('Buy')}</button><button type="button" role="tab" aria-selected={side === 'sell'} className={side === 'sell' ? 'on' : ''} onClick={() => setSide('sell')}>{t('Size a sale')}</button></div>
    <label className="pty-field"><span>{side === 'buy' ? t('Pay') : t('Sell, worth in dollars')}</span>
      <div className="pty-amount"><input inputMode="decimal" value={amount} onChange={e => setAmount(e.target.value.replace(/[^0-9.]/g, ''))} aria-invalid={!valid} />
        {side === 'buy' ? <div className="seg2" role="group" aria-label={t('Pay with')}>{(['USDC', 'SOL'] as const).map(p => <button key={p} type="button" className={pay === p ? 'on' : ''} onClick={() => setPay(p)}>{p}</button>)}</div> : <em>USD</em>}</div>
      {s?.pay && s.pay.symbol !== 'USDC' ? <small>{t('Worth {u} at Coingecko’s price of {s}.', { u: priceText(s.usd), s: s.pay.symbol })}</small> : null}</label>
    {side === 'buy' ? <>
      <div className="pty-field"><span>{t('Pay at most this much over the share')}</span><div className="pty-chips" role="group">{CAPS.map(c => <button key={c} type="button" className={`chip-sm${cap === c ? ' on' : ''}`} onClick={() => setCap(c)}>{capLabel(c)}</button>)}</div>
        <small>{cap < 0 ? t('Only at a discount: the buy is built only when the fill is at least this far under the share.') : cap === 0 ? t('At par or under: not a basis point over the share.') : t('The size counts: the pool’s gap and what your order adds to it, together.')}</small></div>
      <label className="pty-field"><span>{t('Buy during')}</span><select value={sessions} onChange={e => setSessions(e.target.value)}>{SESSION_SETS.map(x => <option key={x.id} value={x.id}>{t(x.label)}</option>)}</select></label>
    </> : null}
    <div className="pty-quote" aria-live="polite">
      {!valid ? <p className="pty-quiet">{t('Enter an amount to size it against the pools.')}</p> : size.loading && !s ? <Skel h={74} /> : size.error ? <p className="pty-quiet bad">{size.error}</p> : s ? <>
        <dl>
          <div><dt>{t('The pools now')}</dt><dd><GapText bps={row.premiumBps} /></dd></div>
          <div><dt>{side === 'buy' ? t('This size adds, about') : t('This size costs, about')}</dt><dd>{bpsText(s.impactBps).replace('+', '')}</dd></div>
          <div className="sum"><dt>{side === 'buy' ? t('You would pay, against the share') : t('You would get, against the share')}</dt><dd><GapText bps={s.effectiveBps} /></dd></div>
        </dl>
        <Gauge bps={s.effectiveBps} span={Math.max(100, Math.abs(cap) * 2)} cap={side === 'buy' ? cap : null} wide />
        {side === 'buy' && gate ? (gate.ok ? <p className="pty-clear">{t('The gate is open: this buy can be built.')}</p> : <Flags flags={gate.reasons} />) : null}
      </> : size.data && !size.data.live ? <p className="pty-quiet bad">{size.data.reason}</p> : null}
    </div>
    {side === 'buy' ? (owner ? <button type="button" className="btn btn-lg btn-block btn-up" disabled={Boolean(busy) || !valid || (gate ? !gate.ok : false)} onClick={buy}>{busy ? <><span className="spin" />{busy}</> : t('Buy {s} under the cap', { s: row.symbol })}</button> : <WalletButton className="btn btn-lg btn-block btn-ink" label={t('Connect a wallet to buy')} />) : null}
    {side === 'buy' ? <p className="pty-fine">{t('The swap is built only if Jupiter’s quote for exactly this size fills within your cap, and it carries a minimum output that keeps it there: the chain refuses a worse fill. Your wallet signs; Ember holds nothing.')}</p> : null}
    {refused ? <div className="pty-result no"><b>{t('Not built')}</b><Flags flags={refused.guard?.reasons?.length ? refused.guard.reasons : [{ code: refused.code || 'over-cap', text: refused.error }]} /></div> : null}
    {built ? <div className="pty-result yes"><b>{built.demo ? t('The gate passed') : sent ? t('Sent') : t('Built')}</b>
      {built.demo ? <p>{built.note}</p> : built.quote ? <p>{t('{u} buys {n} {s}, which is {h} shares, at {g} against the share. The chain allows {w} at worst.', { u: priceText(built.guard.paidUsd), n: built.quote.tokens.toFixed(6), s: row.symbol, h: built.quote.shares.toFixed(6), g: bpsText(built.guard.quotePremiumBps ?? null), w: bpsText(built.guard.worstPremiumBps ?? null) })}</p> : null}
      {sent ? <a href={`https://solscan.io/tx/${sent}`} target="_blank" rel="noreferrer">{t('See the transaction')}</a> : null}{(built.warnings || []).map(w => <small key={w}>{w}</small>)}</div> : null}
    {s ? <Ladder ladder={s.ladder} exact={s.depth.exact} /> : null}
    <p className="pty-fine">{t('Not advice. A tokenized stock carries its issuer’s terms: read them before you hold one.')}{session.regular ? '' : ` ${t('The US market is outside its regular session right now.')}`}</p>
  </aside>
}

/** One token's page. */
export function AssetView({ id }: { id: string }) {
  const r = usePoll(() => api.parityAsset(id), 20_000, [id], true); const d = r.data
  if (r.error && !d) return <div className="pty-off"><h2>{t('This token is not on the desk')}</h2><p>{r.error}</p><Link className="btn btn-soft" to="/parity">{t('Back to the desk')}</Link></div>
  if (!d) return <div className="pty-asset"><Skel h={120} /><Skel h={260} /></div>
  if (!d.live) return <div className="pty-off"><h2>{t('The desk is off')}</h2><p>{d.reason}</p><Link className="btn btn-soft" to="/parity">{t('Back to the desk')}</Link></div>
  const row = d.row; const ref = row.reference; const m = row.multiplier; const span = Math.max(50, ...d.pools.map(p => Math.abs(p.premiumBps ?? 0))) > 100 ? 250 : 100
  const when = (s: number | null) => (s ? ago(s) : '–'); const failed = Object.keys(d.errors)
  return <div className="pty-asset">
    <header className="pty-head">
      <Link to="/parity" className="pty-back">{t('The whole desk')}</Link>
      <div className="pty-id"><Avatar name={row.symbol} image={row.icon} size={54} /><div><h1>{row.symbol}</h1><p>{row.name}{row.issuer ? `, ${row.issuer}` : ''}</p></div><SessionPill session={d.session} /></div>
      <FixtureNote a={d.attribution} />
      <div className="pty-facts">
        <div><span>{t('A share, bought as this token')}</span><b>{priceText(row.price.shareUsd)}</b><small>{Math.abs(m.value - 1) > 1e-9 ? t('One token is {m} shares and trades at {p}.', { m: m.value.toFixed(6), p: priceText(row.price.rawUsd) }) : m.known ? t('One token is one share.') : t('One token is assumed to be one share.')}</small></div>
        <div><span>{t('The share itself')}{row.underlying ? ` (${row.underlying})` : ''}</span><b>{ref ? priceText(ref.usd) : '–'}</b><small>{ref ? t('{s}, read {a} ago', { s: t(ref.source), a: spanText(ref.ageS) }) : t('No reference price right now.')}{ref?.check ? ` ${t('{s} says {g} from that.', { s: t(ref.check.source), g: bpsText(ref.check.disagreeBps) })}` : ''}</small></div>
        <div className="gap"><span>{t('Gap to the share')}</span><b><GapText bps={row.premiumBps} /></b><Gauge bps={row.premiumBps} span={span} wide /><small>{row.premiumBps === null ? t('Unknown without both prices.') : row.premiumBps < 0 ? t('The token is cheaper than the share.') : row.premiumBps > 0 ? t('The token is dearer than the share.') : t('At par.')}</small></div>
      </div>
      <div className="pty-standing-row"><LevelTag level={row.level} /><Flags flags={row.flags} empty={t('Nothing to flag: a fresh reference, a known multiplier, pools that agree and recent trades.')} /></div>
    </header>
    <div className="pty-cols">
      <div className="pty-main">
        <Section title={t('Where it trades on Solana')} note={t('Each pool at its own gap. A buy takes the token a pool holds; a sale is paid from what stands against it.')}>
          {d.pools.length ? <div className="pty-table-wrap"><table className="pty-table pools"><thead><tr><th scope="col">{t('Pool')}</th><th scope="col" className="c-gap">{t('Gap to the share')}</th><th scope="col" className="num">{t('To buy from')}</th><th scope="col" className="num">{t('To sell into')}</th><th scope="col" className="num c-vol">{t('24h volume')}</th><th scope="col" className="num c-ref">{t('Last trade')}</th></tr></thead>
            <tbody>{d.pools.map(p => <tr key={p.address} className={p.counted ? '' : 'out'}>
              <th scope="row"><a href={`https://www.geckoterminal.com/solana/pools/${p.address}`} target="_blank" rel="noreferrer" className="pty-tok"><span><b>{p.dex}</b><small>{p.name}{typeof p.feePct === 'number' ? <i>{t('{f}% fee', { f: p.feePct })}</i> : null}</small></span></a></th>
              <td className="c-gap"><Gauge bps={p.premiumBps} span={span} /><GapText bps={p.premiumBps} /></td>
              <td className="num">{usdShort(p.buySideUsd ?? (p.reserveUsd ? p.reserveUsd / 2 : null))}</td><td className="num">{usdShort(p.sellSideUsd ?? (p.reserveUsd ? p.reserveUsd / 2 : null))}</td>
              <td className="num c-vol">{usdShort(p.volume24hUsd)}</td><td className="num c-ref">{p.lastTradeAt ? when(p.lastTradeAt) : p.idle24h ? t('none in 24 h') : p.tradedWithinS ? t('within {w}', { w: windowText(p.tradedWithinS) }) : when(null)}{p.counted ? null : <small>{t(POOL_OUT_LABEL[p.out || ''] || 'not counted')}</small>}</td></tr>)}</tbody></table></div> : <p className="pty-quiet">{d.errors.pools || t('Coingecko lists no pool for this token.')}</p>}
          {d.consensus.pools > 1 && typeof d.consensus.spreadBps === 'number' ? <p className="pty-fine">{t('The pools that count are {s} apart; weighted by depth they put a share at {p}.', { s: bpsText(d.consensus.spreadBps).replace('+', ''), p: priceText(d.consensus.shareUsd) })}</p> : null}
        </Section>
        <Section title={t('The gap, as the desk saw it')}><GapChart points={d.history} /></Section>
        {d.candles ? <Section title={t('The token’s share price, seven days')} note={t('Hourly closes of its busiest pool, divided by today’s multiplier.')}><PriceChart candles={d.candles} /></Section> : null}
        {d.trades?.length ? <Section title={t('Latest trades in its busiest pool')}><ul className="pty-trades">{d.trades.slice(0, 8).map(x => <li key={x.tx} className={x.side === 'buy' ? 'buy' : 'sell'}><b>{x.side === 'buy' ? t('Bought') : t('Sold')}</b><span>{usdShort(x.usd)}</span><span>{t('at {p} a share', { p: priceText(x.shareUsd) })}</span>{x.wallet && walletIn(x.wallet) === x.wallet ? <Link className="pty-trader" to={`/parity/wallet/${x.wallet}`} title={t('Read this wallet’s tokenized stocks')}>{short(x.wallet)}</Link> : null}<a href={`https://solscan.io/tx/${x.tx}`} target="_blank" rel="noreferrer">{when(x.at)}</a></li>)}</ul></Section> : null}
        {d.rwa && d.rwa.siblings.length > 1 ? <Section title={t('The same share, other wrappers')} note={t('{n} tokens track {s} according to Coingecko. These are the ones on Solana.', { n: d.rwa.tokens, s: d.rwa.name })}>
          <ul className="pty-sibs">{d.rwa.siblings.map(x => <li key={x.mint} className={x.self ? 'self' : ''}><b>{x.symbol}</b><span>{x.issuer}</span>{x.onBoard ? <><Gauge bps={x.premiumBps} span={span} /><GapText bps={x.premiumBps} />{x.self ? <em>{t('this token')}</em> : <Link to={`/parity/${x.mint}`}>{t('Open')}</Link>}</> : <em>{t('not on the desk: too little trading to carry')}</em>}</li>)}</ul></Section> : null}
        {d.venues?.length ? <Section title={t('Where its wrappers trade, on and off Solana')} note={t('As Coingecko reports each venue: last price, 24h volume, spread and what it costs to move the price 2%. Venues quote different wrappers, so these prices are not adjusted for a multiplier.')}>
          <div className="pty-table-wrap"><table className="pty-table venues"><thead><tr><th scope="col">{t('Venue')}</th><th scope="col" className="num">{t('Last')}</th><th scope="col" className="num">{t('24h volume')}</th><th scope="col" className="num c-ref">{t('Spread')}</th><th scope="col" className="num c-depth">{t('2% depth, up and down')}</th></tr></thead>
            <tbody>{d.venues.map((v, i) => <tr key={`${v.venueId}${v.base}${v.target}${i}`} className={v.stale || v.anomaly ? 'out' : ''}><th scope="row"><span className="pty-tok"><span><b>{v.venue}</b><small>{v.base}/{v.target}{v.stale ? <i>{t('stale')}</i> : null}</small></span></span></th><td className="num">{priceText(v.lastUsd)}</td><td className="num">{usdShort(v.volumeUsd)}</td><td className="num c-ref">{typeof v.spreadPct === 'number' ? `${v.spreadPct.toFixed(2)}%` : '–'}</td><td className="num c-depth">{usdShort(v.depthUpUsd)} / {usdShort(v.depthDownUsd)}</td></tr>)}</tbody></table></div></Section> : null}
        <Section title={t('The token')}>
          <dl className="pty-kv">
            <div><dt>{t('Mint')}</dt><dd><a href={`https://solscan.io/token/${row.mint}`} target="_blank" rel="noreferrer">{short(row.mint, 6)}</a></dd></div>
            <div><dt>{t('Shares per token')}</dt><dd>{m.value.toFixed(6)}<small>{m.known ? t(m.source) : t('assumed')}</small></dd></div>
            {m.pending ? <div><dt>{t('Scheduled change')}</dt><dd>{m.pending.value.toFixed(6)}<small>{t('in {a} ({g})', { a: spanText(m.pending.inS), g: bpsText(m.pending.changeBps) })}</small></dd></div> : null}
            {d.token ? <><div><dt>{t('GeckoTerminal score')}</dt><dd>{d.token.gtScore ?? '–'}</dd></div><div><dt>{t('Holders')}</dt><dd>{d.token.holders?.toLocaleString(locale()) ?? '–'}{d.token.distribution?.top_10 ? <small>{t('top ten hold {p}%', { p: d.token.distribution.top_10 })}</small> : null}</dd></div>
              <div><dt>{t('Issuer controls')}</dt><dd>{d.token.mintAuthority ? t('can mint') : t('cannot mint')}, {d.token.freezeAuthority ? t('can freeze') : t('cannot freeze')}<small>{t('usual for a regulated wrapper')}</small></dd></div></> : null}
            {d.rwa?.perps && typeof d.rwa.perps.openInterestUsd === 'number' ? <div><dt>{t('Perps on this share')}</dt><dd>{usdShort(d.rwa.perps.openInterestUsd)}<small>{t('open interest, all venues')}</small></dd></div> : null}
          </dl>
          {failed.length ? <p className="pty-fine">{t('Not loaded just now: {p}.', { p: failed.join(', ') })}</p> : null}
        </Section>
        <Attribution a={d.attribution} at={d.at} />
      </div>
      <Ticket row={row} session={d.session} onDone={r.refresh} />
    </div>
  </div>
}
