// ⛏ The four modules on Meteora DLMM Pro, on the coin page: 🧱 The Wall, ⛰️ Bedrock, 🌾 Farm, 🏰 Citadel. One card: what the fees have built on the
// coin's own Pro pool (the bids, the locked bands, the day's stream), and what a holder can do there with their own wallet: provide liquidity
// around the price, collect what it earned, take it out again, and sell into the wall. Every transaction is built by the server for the
// connected wallet and signed by that wallet alone.
import { useState } from 'react'
import { useWallet } from '@solana/wallet-adapter-react'
import { api, MODE_META, type Market, type ProView, type ProLpList, type ProLpQuote, type ProSellQuote, type ProPosition } from '../lib/api'
import { config } from '../lib/config'
import { t } from '../lib/i18n'
import { usePoll, useToast } from '../lib/hooks'
import { signBase64, friendlyError } from '../solana/sign'
import { Countdown } from './ui'
import { usd, num, ago, short, price, NONE } from '../lib/format'

/** A line of the book's log in words: the step, and how it ended when it did not go through (`:failed` the chain refused it and it paid its network fee,
 *  `:dropped` it never reached the chain). */
const stepName = (kind: string) => { const [base, tail] = String(kind).split(':'); const name = t(STEP[base] || base); return tail === 'failed' ? `${name} · ${t('refused by the chain')}` : tail === 'dropped' ? `${name} · ${t('never landed')}` : name }
/** A price of the coin: in dollars when the SOL price is known (the way the rest of the site prints prices), else in SOL. */
const px = (sol: number, usdPerSol = 0) => (!(sol > 0) ? NONE : usdPerSol > 0 ? price(sol * usdPerSol) : `${price(sol).replace('$', '')} SOL`)
const STEP: Record<string, string> = { 'pool-create': 'pool created', 'wall-open': 'wall stood up', 'wall-down': 'wall taken down', 'wall-cancel': 'wall cancelled', 'wall-close': 'wall closed', 'wall-burn': 'burned what the wall bought', 'wall-adopted': 'wall found on chain', 'wall-sweep': 'bought under the price', 'wall-lost': 'wall written off: its order is gone', 'sync-adopted': 'price order found on chain', 'bed-reward': 'the stream the bedrock earned came back', 'bed-found': 'locked liquidity found on chain', 'farm-adopted': 'farm day found on chain', 'sync-ask': 'price sync: order placed', 'sync-buy': 'price sync: price moved', 'sync-down': 'price sync: order removed', 'bed-open': 'bedrock position opened', 'bed-expand': 'new band opened', 'bed-add': 'liquidity locked', 'bed-claim': 'bedrock fees collected', 'bed-adopted': 'position found on chain', 'farm-init': 'reward slot opened', 'farm-fund': 'farm day funded', 'farm-return': 'unearned rewards came back', 'fees-in': 'fees turned into SOL', unwound: 'handed back to the coin' }

export function ProCard({ m }: { m: Market }) {
  const wallet = useWallet(); const owner = wallet.publicKey?.toBase58() || ''; const { push } = useToast()
  const view = usePoll(() => api.pro(m.pool), 20_000, [m.pool]); const v = view.data as ProView | null
  if (!v) return null
  const meta = MODE_META[m.mode]; const sol$ = v.solUsd || 0; const wall = v.wall; const bed = v.bedrock; const farm = v.farm; const live = v.live
  const poolLink = v.pool && !v.demo ? <a href={config.explorerAccount(v.pool)} target="_blank" rel="noreferrer">{short(v.pool)} ↗</a> : v.pool ? <span>{short(v.pool)}</span> : null
  const maxLevel = Math.max(1e-9, ...(wall?.levels || []).map(l => l.sol))
  return <div className={`ticket pro ${m.mode}`}>
    <div className="th2"><span>{meta.emoji}</span>{meta.label} <small>· {t('on Meteora DLMM Pro')}</small>{v.demo ? <span className="tag" style={{ marginLeft: 'auto' }}>{t('demo')}</span> : null}</div>
    <div className="tb">
      {v.left ? <div className="note">{t('This coin no longer runs a DLMM Pro module. What it built stays on its pool: the wall has been taken down and what was left went back to the coin; locked liquidity stays locked.')}</div> : null}
      {v.fallback ? <div className="note pro-warn">{t('The last round paid the holders in {q} instead: {why}', { q: m.quoteTicker, why: v.fallback.why })}</div> : null}
      {!v.enabled && !v.left ? <div className="note pro-warn">{t('The DLMM Pro modules are switched off on this server. Until they are on, this coin\'s creator side pays its holders in {q} every round.', { q: m.quoteTicker })}</div> : null}
      {v.lastError && !v.fallback ? <div className="fine" style={{ color: 'var(--down)' }}>{t('Last round: {e}', { e: v.lastError })}</div> : null}
      {!v.ready && v.enabled ? <div className="note">{v.watching ? t('The keeper is watching the price. The pool is created on the first round after it has watched for {w} minutes without a gap and the pot is worth {min}: the coin against SOL, 0.5% fee.', { w: v.guard?.windowMin || 45, min: usd(m.module?.minRoundUsd || 10, { compact: false }) }) : t('The coin\'s DLMM Pro pool is created by the keeper on the first round worth {min}: the coin against SOL, 0.5% fee.', { min: usd(m.module?.minRoundUsd || 10, { compact: false }) })}{(v.waitingUsd || 0) > 0 ? <> {t('Waiting in the pot: {u}.', { u: usd(v.waitingUsd, { compact: false }) })}</> : null}</div> : null}

      {v.ready ? <div className="pro-facts">
        {wall ? <div><b>{num(wall.standingSol, 3)} <small>SOL</small></b><span>{t('standing in {n} bids', { n: wall.rungs })}{sol$ ? ` · ${usd(wall.standingSol * sol$)}` : ''}</span></div> : null}
        {wall ? <div><b>{num(wall.burned, 0)}</b><span>{t('{s} bought by the wall and burned', { s: m.symbol })}</span></div> : null}
        {bed ? <div><b>{num(bed.lockedSol, 3)} <small>SOL</small></b><span>{t('locked under the price for good')}{sol$ ? ` · ${usd(bed.lockedSol * sol$)}` : ''}</span></div> : null}
        {bed && !wall ? <div><b>{num(bed.feesSol, 4)} <small>SOL</small></b><span>{t('earned by the locked liquidity, locked again')}</span></div> : null}
        {farm ? <div><b>{num(farm.daySol, 3)} <small>SOL</small></b><span>{farm.live ? <>{t('streaming to liquidity in range')} · <Countdown to={farm.endsAt} zero={t('ended')} /></> : farm.endsAt ? t('last day ended · the next one is funded while liquidity sits around the price') : t('a day is funded once liquidity sits around the price')}</span></div> : null}
        {farm && !wall && !bed ? <div><b>{num(farm.fundedSol, 3)} <small>SOL</small></b><span>{t('streamed over {n} days', { n: farm.days })}</span></div> : null}
      </div> : null}

      {wall && wall.levels && wall.levels.length ? <div className="pro-block">
        <div className="pro-cap"><b>{t('The wall')}</b><span>{t('{n} limit bids under the price. A sale that reaches a bid is filled at that price, on chain.', { n: wall.levels.length })}</span></div>
        <div className="pro-ladder">{wall.levels.map(l => <div key={l.tick} className="pro-rung"><span className="p">{px(l.price, sol$)}</span><span className="bar"><i style={{ width: `${Math.max(4, l.sol / maxLevel * 100)}%` }} /></span><span className="s">{num(l.sol, 3)} SOL</span><span className="u">{l.underPct.toFixed(1)}%</span></div>)}</div>
        <div className="fine">{sol$ ? t('Prices in dollars per {s}.', { s: m.symbol }) : t('Prices in SOL per {s}.', { s: m.symbol })} {t('The wall has been stood up {n} times and sold into {f} times; {b} SOL bought what was burned.', { n: wall.stood, f: wall.fills, b: num(wall.spentSol, 3) })}{wall.lastFillAt ? ` ${t('Last sale into it {a} ago.', { a: ago(wall.lastFillAt) })}` : ''}{` ${t('A bid stays where it was placed until somebody sells into it: the wall never follows the price up, so pushing the price cannot lift it. New fees add bids under the price of the round they arrive in.')}`}</div>
      </div> : wall && v.ready ? <div className="fine">{wall.restSol ? t('The wall is down for the moment: {s} SOL goes back on the {n} bids it stood on once the pool\'s price is back above them. A bid is never put back lower.', { s: num(wall.restSol, 3), n: wall.restRungs || 0 }) : t('No wall is standing right now: it goes up on the next round with a budget of {s} SOL or more.', { s: '0.03' })}</div> : null}

      {bed && live?.bands?.length ? <div className="pro-block">
        <div className="pro-cap"><b>{t('Bedrock')}</b><span>{t('Liquidity the program has locked for good. It buys on the way down and sells on the way back up.')}</span></div>
        {live.bands.map(b => <div key={b.lower} className="row"><span>{px(b.priceLow, sol$)} → {px(b.priceHigh, sol$)}</span><b>{num(b.sol, 3)} SOL{b.coin > 0 ? <> + {num(b.coin, 0)} {m.symbol}</> : null} <small className="muted">· {b.locked ? t('locked forever') : t('being locked')}</small></b></div>)}
      </div> : null}

      {farm && v.ready && !v.left ? <LpPanel m={m} v={v} owner={owner} wallet={wallet} push={push} /> : null}
      {wall && v.ready && !v.demo && wall.levels?.length ? <SellPanel m={m} owner={owner} wallet={wallet} push={push} onDone={() => void view.refresh()} /> : null}

      {v.ready ? <div className="row"><span>{t('Pool')}</span><b>{poolLink} <small className="muted">· {t('{f}% fee in SOL', { f: (v.live?.feeBps ?? v.policy.feeBps) / 100 })}{live ? ` · ${px(live.price, sol$)}` : ''}</small></b></div> : null}
      {v.waitingSol > 0 && v.ready ? <div className="row"><span>{t('Waiting for the next round')}</span><b>{num(v.waitingSol, 4)} SOL</b></div> : null}
      {v.journal ? <div className="fine">{t('A transaction of this coin is being confirmed ({k}); the round continues once the chain has answered.', { k: t(STEP[v.journal.kind] || v.journal.kind) })}</div> : null}
      {v.log.length ? <details className="pro-log"><summary>{t('Last steps')}</summary>{v.log.map((x, i) => <div key={i} className="row"><span>{ago(x.at)} {t('ago')} · {stepName(x.kind)}</span><b>{x.sol ? `${x.sol > 0 ? '+' : ''}${num(x.sol, 4)} SOL` : ''}{x.sig ? <> <a href={config.explorer(x.sig)} target="_blank" rel="noreferrer">tx ↗</a></> : null}</b></div>)}</details> : null}
      <div className="fine">{t('A round acts on the lowest price of the last {g} minutes, never on the price of the moment: new bids and new locked liquidity stand under that price, and what already stands does not move.', { g: v.guard?.windowMin || m.module?.pro?.guardMin || 45 })}</div>
    </div>
  </div>
}

type W = ReturnType<typeof useWallet>; type Push = ReturnType<typeof useToast>['push']
async function signAll(wallet: W, id: string, txs: string[], step: (s: string) => void) { let last = ''; for (let i = 0; i < txs.length; i++) { step(txs.length > 1 ? t('Sign in wallet ({i} of {n})…', { i: i + 1, n: txs.length }) : t('Sign in wallet…')); const signed = await signBase64(wallet, txs[i], false); step(t('Sending…')); last = (await api.proSubmit(id, signed)).signature } return last }

/** 🌾 Liquidity around the price: what the Farm pays. */
function LpPanel({ m, v, owner, wallet, push }: { m: Market; v: ProView; owner: string; wallet: W; push: Push }) {
  const [sol, setSol] = useState('0.5'); const [width, setWidth] = useState(10); const [busy, setBusy] = useState(''); const [q, setQ] = useState<ProLpQuote | null>(null)
  const mine = usePoll(() => (owner && !v.demo ? api.proLp(m.pool, owner) : Promise.resolve(null)), 30_000, [owner, m.pool]); const list = mine.data as ProLpList | null
  const run = async (fn: () => Promise<void>) => { try { await fn() } catch (e) { push({ kind: 'bad', text: friendlyError(e) }) } finally { setBusy('') } }
  const quote = () => run(async () => { if (!owner) return; setBusy(t('Preparing…')); setQ(await api.proLpQuote(m.pool, { wallet: owner, sol, widthPct: width })) })
  const open = () => run(async () => { if (!owner) return; setBusy(t('Preparing…')); const p = await api.proLpOpen(m.pool, { wallet: owner, sol, widthPct: width }); const sig = await signAll(wallet, m.pool, p.transactions, setBusy); push({ kind: 'ok', text: t('Your liquidity is in the pool: {a} SOL and {b} {s}.', { a: num(p.sol, 4), b: num(p.coin, 0), s: m.symbol }), href: config.explorer(sig), label: t('Solscan') }); setQ(null); void mine.refresh() })
  const claim = (p: ProPosition) => run(async () => { setBusy(t('Preparing…')); const r = await api.proLpClaim(m.pool, { wallet: owner, position: p.position }); const sig = await signAll(wallet, m.pool, r.transactions, setBusy); push({ kind: 'ok', text: t('Collected {a} SOL.', { a: num(r.sol, 5) }), href: config.explorer(sig), label: t('Solscan') }); void mine.refresh() })
  const close = (p: ProPosition) => run(async () => { setBusy(t('Preparing…')); const r = await api.proLpClose(m.pool, { wallet: owner, position: p.position }); const sig = await signAll(wallet, m.pool, r.transactions, setBusy); push({ kind: 'ok', text: t('Position closed: {a} SOL and {b} {s} are back in your wallet.', { a: num(r.sol, 4), b: num(r.coin, 0), s: m.symbol }), href: config.explorer(sig), label: t('Solscan') }); void mine.refresh() })
  const day = v.live?.farm?.running ? v.live.farm.daySol : 0
  /* a position is deposited at the pool's price: when that is not the coin's market price, the server builds none, and the card says why */
  const off = Boolean(q?.market && !q.market.ok); const offPct = Math.abs(Number(q?.market?.offPct ?? 0)).toFixed(1)
  const offText = !q?.market || q.market.ok ? '' : !q.market.known ? t('The coin\'s market price cannot be read right now, so the pool\'s price cannot be checked against it. Try again in a moment.') : Number(q.market.offPct) < 0 ? t('The pool\'s price ({a}) is {p}% under the coin\'s market price ({b}) right now. A position opened here would sell its coins too cheap to the next trader. The keeper moves the pool\'s price at every round: try again when the two agree.', { a: px(q.price, v.solUsd), b: px(q.market.price, v.solUsd), p: offPct }) : t('The pool\'s price ({a}) is {p}% above the coin\'s market price ({b}) right now. A position opened here would buy coins too dear from the next seller. The keeper moves the pool\'s price at every round: try again when the two agree.', { a: px(q.price, v.solUsd), b: px(q.market.price, v.solUsd), p: offPct })
  return <div className="pro-block">
    <div className="pro-cap"><b>{t('Provide liquidity, earn the stream')}</b><span>{day > 0 ? t('{d} SOL is being paid over this day to the liquidity that sits around the price, on top of its share of the pool\'s {f}% trading fee.', { d: num(day, 3), f: v.policy.feeBps / 100 }) : t('The farm pays liquidity that sits around the price, on top of its share of the pool\'s {f}% trading fee. A day is funded on the round after liquidity is there: a small first day, then days sized on the liquidity that stays.', { f: v.policy.feeBps / 100 })}</span></div>
    {v.demo ? <div className="fine">{t('The demo shows the card and signs nothing.')}</div> : !owner ? <div className="fine">{t('Connect a wallet to provide liquidity.')}</div> : <>
      {(list?.positions || []).map(p => <div key={p.position} className="note pro-pos">
        <div className="row"><span>{px(p.priceLow, v.solUsd)} → {px(p.priceHigh, v.solUsd)}</span><b>{p.empty ? t('empty') : <>{num(p.sol, 4)} SOL + {num(p.coin, 0)} {m.symbol}</>} <small className={p.inRange ? 'pro-in' : 'muted'}>· {p.inRange ? t('in range, earning') : t('out of range, not earning')}</small></b></div>
        <div className="row"><span>{t('To collect')}</span><b>{num(p.rewardSol + p.feeSol, 5)} SOL{p.feeCoin > 0 ? <> + {num(p.feeCoin, 2)} {m.symbol}</> : null}</b></div>
        <div className="pro-actions"><button type="button" className="btn btn-ghost" disabled={Boolean(busy) || p.empty || p.rewardSol + p.feeSol <= 0} onClick={() => claim(p)}>{t('Collect')}</button><button type="button" className="btn btn-ghost" disabled={Boolean(busy)} onClick={() => close(p)}>{t('Close and withdraw')}</button></div>
      </div>)}
      <div className="pro-form">
        <label><span>{t('SOL to provide')}</span><input inputMode="decimal" value={sol} onChange={e => { setSol(e.target.value.replace(/[^0-9.]/g, '')); setQ(null) }} /></label>
        <div className="pro-chips" role="radiogroup" aria-label={t('Range around the price')}>{v.lp.widths.map(w => <button key={w} type="button" role="radio" aria-checked={width === w} className={width === w ? 'on' : ''} onClick={() => { setWidth(w); setQ(null) }}>±{w}%</button>)}</div>
        {q ? <button type="button" className="btn btn-cta" disabled={Boolean(busy) || q.short.coin > 0 || q.short.sol > 0 || off} onClick={open}>{busy ? <><span className="spin" /> {busy}</> : t('Open the position')}</button> : <button type="button" className="btn btn-ink" disabled={Boolean(busy) || !(Number(sol) > 0)} onClick={quote}>{busy ? <><span className="spin" /> {busy}</> : t('See what it needs')}</button>}
      </div>
      {q ? <div className="fine">{t('Between {a} and {b} per {s} it needs {x} SOL and {y} {s}, plus about {r} SOL for the position\'s accounts, which comes back when you close it.', { a: px(q.priceLow, v.solUsd), b: px(q.priceHigh, v.solUsd), s: m.symbol, x: num(q.sol, 4), y: num(q.coin, 0), r: num(q.rentSol, 3) })}{q.short.coin > 0 ? <b style={{ color: 'var(--down)' }}> {t('Your wallet is {n} {s} short.', { n: num(q.short.coin, 0), s: m.symbol })}</b> : null}{q.short.sol > 0 ? <b style={{ color: 'var(--down)' }}> {t('Your wallet is {n} SOL short.', { n: num(q.short.sol, 4) })}</b> : null}{off ? <b style={{ color: 'var(--down)' }}> {offText}</b> : null}</div> : <div className="fine">{t('A position holds both the coin and SOL, in the ratio the price dictates. While the price stays inside its range it earns; outside, it waits. You can close it at any time.')}</div>}
    </>}
  </div>
}

/** 🧱 Sell into the wall: the bid's price less the pool's fee, in one swap on the coin's Pro pool. */
function SellPanel({ m, owner, wallet, push, onDone }: { m: Market; owner: string; wallet: W; push: Push; onDone: () => void }) {
  const [amount, setAmount] = useState(''); const [q, setQ] = useState<ProSellQuote | null>(null); const [busy, setBusy] = useState('')
  const run = async (fn: () => Promise<void>) => { try { await fn() } catch (e) { push({ kind: 'bad', text: friendlyError(e) }) } finally { setBusy('') } }
  const quote = () => run(async () => { setBusy(t('Preparing…')); setQ(await api.proSellQuote(m.pool, { wallet: owner, amount })) })
  const sell = () => run(async () => { if (!owner) return; setBusy(t('Preparing…')); const p = await api.proSell(m.pool, { wallet: owner, amount }); const sig = await signAll(wallet, m.pool, p.transactions, setBusy); push({ kind: 'ok', text: t('Sold {a} {s} into the wall for {b} SOL.', { a: num(p.sold, 0), s: m.symbol, b: num(p.sol, 5) }), href: config.explorer(sig), label: t('Solscan') }); setQ(null); setAmount(''); onDone() })
  return <div className="pro-block">
    <div className="pro-cap"><b>{t('Sell into the wall')}</b><span>{t('A sale here is filled by the wall\'s bids at their own prices, less the pool\'s fee. Compare it with the price on the Trade panel before you sign.')}</span></div>
    <div className="pro-form">
      <label><span>{t('{s} to sell', { s: m.symbol })}</span><input inputMode="decimal" value={amount} onChange={e => { setAmount(e.target.value.replace(/[^0-9.]/g, '')); setQ(null) }} /></label>
      {q && owner ? <button type="button" className="btn btn-cta" disabled={Boolean(busy) || !(q.sold > 0)} onClick={sell}>{busy ? <><span className="spin" /> {busy}</> : t('Sell for {a} SOL', { a: num(q.sol, 5) })}</button> : <button type="button" className="btn btn-ink" disabled={Boolean(busy) || !(Number(amount) > 0)} onClick={quote}>{busy ? <><span className="spin" /> {busy}</> : t('Get a quote')}</button>}
    </div>
    {q ? <div className="fine">{t('{a} {s} sell for {b} SOL ({p} each).', { a: num(q.sold, 0), s: m.symbol, b: num(q.sol, 5), p: px(q.price) })}{!q.full ? ` ${t('The wall cannot take the other {n} {s} right now: they stay in your wallet.', { n: num(q.left, 0), s: m.symbol })}` : ''}{!owner ? ` ${t('Connect a wallet to sell.')}` : ''}</div> : null}
  </div>
}
