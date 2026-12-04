import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { api, type ArenaRow, type Market, type PerpMarket, type PerpView } from '../lib/api'
import { t } from '../lib/i18n'
import { ago, num, usd, short, NONE } from '../lib/format'
import { usePoll, useToast } from '../lib/hooks'
import { copyText } from '../lib/clipboard'
import { Avatar, ModeIcon } from './ui'
import { Spark } from './Council2'

const sideColor = (side: string) => (side === 'long' ? 'var(--up)' : 'var(--down)')
const sideLabel = (side: string) => (side === 'long' ? t('Long') : t('Short'))
const KIND: Record<string, string> = { crypto: '₿', stock: '📈', commodity: '🥇', meme: '🐸' }
/** The venue's display name (ui.74: Jupiter Perps by default, Phoenix when EMBER_PERP_VENUE=phoenix). */
export const venueName = (v?: string) => (v === 'phoenix' ? 'Phoenix' : v === 'paper' ? t('paper (simulated)') : 'Jupiter Perps')

/** Launch studio panel: market · side · leverage · conviction share. */
export function ConvictionConfig({ market, side, lev, convictionBps, harvest = 'standard', profit = 'standard', onChange }: { market: string; side: 'long' | 'short'; lev: number; convictionBps: number; harvest?: 'steady' | 'standard' | 'degen'; profit?: 'standard' | 'holders' | 'burner'; onChange: (p: Partial<{ perpMarket: string; perpSide: 'long' | 'short'; perpLev: number; convictionBps: number; perpHarvest: 'steady' | 'standard' | 'degen'; perpProfit: 'standard' | 'holders' | 'burner' }>) => void }) {
  const [mk, setMk] = useState<{ markets: PerpMarket[]; tiers: number[]; live: boolean; venue?: string } | null>(null); const [q, setQ] = useState('')
  useEffect(() => { let on = true; api.perpMarkets().then(r => { if (on) setMk(r) }).catch(() => {}); return () => { on = false } }, [])
  const list = (mk?.markets || []).filter(m => !q || m.symbol.includes(q.toUpperCase()) || m.name.toLowerCase().includes(q.toLowerCase())); const tiers = mk?.tiers || [2, 3, 5]; const cur = mk?.markets.find(m => m.symbol === market)
  return <div className="card" style={{ padding: '14px 16px', marginTop: 10 }}>
    <div style={{ fontWeight: 800, marginBottom: 4 }}>🎯 {t('Where should the fees take a position?')}</div>
    <div className="muted" style={{ fontSize: 13, marginBottom: 10 }}>{t('Pick a market, a side and a leverage. Your conviction share becomes collateral for a position on {venue}. Every +25% of profit is harvested and paid out: 50% to holders, 30% to buy & burn the coin, 20% to burn $EMBER.', { venue: venueName(mk?.venue) })}{mk?.venue !== 'phoenix' ? ` ${t('Jupiter Perps: SOL, ETH and wBTC against the JLP pool at the oracle price, no orderbook slippage; Jupiter charges 0.06% to open and close plus an hourly borrow fee.')}` : ''}</div>
    {(mk?.markets.length || 0) > 8 ? <input className="input" placeholder={t('Search markets: NVDA, GOLD, BTC…')} value={q} onChange={e => setQ(e.target.value)} style={{ marginBottom: 8 }} /> : null}
    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginBottom: 12, maxHeight: 112, overflow: 'auto' }}>{list.slice(0, 40).map(m => <button key={m.symbol} type="button" className={`tag ${market === m.symbol ? 'booster' : ''}`} style={{ padding: '6px 10px', fontSize: 12.5, cursor: 'pointer' }} onClick={() => onChange({ perpMarket: m.symbol, perpLev: Math.min(lev, m.maxLev) })}>{KIND[m.kind] || ''} {m.symbol}</button>)}{!list.length ? <span className="muted" style={{ fontSize: 12 }}>{mk ? t('No market matches') : t('Loading markets…')}</span> : null}</div>
    <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center', marginBottom: 12 }}>
      <div className="tabs"><button type="button" className={side === 'long' ? 'on' : ''} onClick={() => onChange({ perpSide: 'long' })}>📈 {t('Long')}</button><button type="button" className={side === 'short' ? 'on' : ''} onClick={() => onChange({ perpSide: 'short' })}>📉 {t('Short')}</button></div>
      <div className="tabs">{tiers.map(x => <button key={x} type="button" className={lev === x ? 'on' : ''} disabled={Boolean(cur && x > cur.maxLev)} onClick={() => onChange({ perpLev: x })}>{x}×</button>)}<button type="button" disabled style={{ opacity: .5 }} title={t('Degen tiers come later, opt-in')}>10× 🔒</button></div>
    </div>
    <div className="row" style={{ padding: '6px 0' }}><span>{t('Conviction share')}</span><b>{t('{a}% to the position · {b}% to holders', { a: convictionBps / 100, b: 100 - convictionBps / 100 })}</b></div>
    <input type="range" min={50} max={100} step={5} value={convictionBps / 100} onChange={e => onChange({ convictionBps: Number(e.target.value) * 100 })} style={{ width: '100%', accentColor: 'var(--coral)' }} />
    {/* 🎯 ui.236: harvest style and profit routing are the creator's */}
    <div className="optrow"><span>🌾 {t('Harvest style')}</span><div className="toggle sm">{(['steady', 'standard', 'degen'] as const).map(h => <button key={h} type="button" className={harvest === h ? 'on' : ''} onClick={() => onChange({ perpHarvest: h })}>{h === 'steady' ? t('steady · skim at +15%') : h === 'degen' ? t('degen · let it ride to +60%') : t('standard · +25%')}</button>)}</div></div>
    <div className="optrow"><span>💰 {t('Profits go to')}</span><div className="toggle sm">{(['standard', 'holders', 'burner'] as const).map(px => <button key={px} type="button" className={profit === px ? 'on' : ''} onClick={() => onChange({ perpProfit: px })}>{px === 'holders' ? t('holders first · 80/10/10') : px === 'burner' ? t('the burner · 20/60/20') : t('classic · 50/30/20')}</button>)}</div></div>
    <div className="row" style={{ padding: '6px 0' }}><span>{t('Profit destination')}</span><b>{profit === 'holders' ? t('80% holders · 10% coin burn · 10% $EMBER burn') : profit === 'burner' ? t('20% holders · 60% coin burn · 20% $EMBER burn') : t('50% holders · 30% coin burn · 20% $EMBER burn')}</b></div>
    <div className="note" style={{ marginTop: 10 }}>{t('Base tiers only. A {n}× position on the wrong side of a {p}% move is liquidated, and the coin then rebuilds from fresh fees. Say it before anyone buys.', { n: lev, p: Math.round(95 / lev) })}{mk && !mk.live ? <> <b>{t('Paper mode:')}</b> {t('positions are simulated at live prices until the venue goes live; the real quote is kept for the coin and deployed then.')}</> : null}</div>
  </div>
}

/** Coin page: the live position, what it has paid, and its history. */
/** The coin's own Jupiter wallet (one per coin, derived from the master seed): the address people can watch, with copy. ui.80. */
function WalletRow({ address }: { address: string }) {
  const { push } = useToast()
  return <div className="row" style={{ marginTop: 8 }}><span>{t('Coin wallet')}</span><b style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}><span className="mono" title={address}>{short(address, 6)}</span><button type="button" className="linkish" onClick={() => { void copyText(address).then(() => push({ kind: 'info', text: t('Wallet address copied') })).catch(() => push({ kind: 'bad', text: t('Clipboard unavailable.') })) }}>{t('copy')}</button></b></div>
}

export function ConvictionCard({ m }: { m: Market }) {
  const v = usePoll(() => api.perp(m.pool), 15_000).data as PerpView | undefined
  if (!v || (v as { empty?: boolean }).empty) { const side = String(m.perpSide || 'long'); const lev = Number(m.perpLev || 2); const share = Number(m.convictionBps || 7000) / 100
    return <div className="ticket perp">
      <div className="th2"><span><ModeIcon mode="perp" size={18} /></span>{t('Conviction')} · <span style={{ color: sideColor(side) }}>{sideLabel(side)} {String(m.perpMarket || '')}</span> · {lev}×</div>
      <div className="tb"><div className="row"><span>{t('Position')}</span><b>{t('not opened yet')}</b></div><div className="row"><span>{t('Opens when the pot reaches')}</span><b>${Number((v as { policy?: { openUsd?: number } } | undefined)?.policy?.openUsd || 20)}</b></div><div className="row"><span>{t('Fees to the position')}</span><b>{share}% {t('of the creator side')}</b></div><div className="fine">{t('Every trade on this coin feeds the pot. At ${v} the keeper opens {s} {mk} {l}× on {venue}; profits are harvested at every +25% and paid 50% to holders, 30% to buy & burn this coin, 20% to burn $EMBER.', { venue: venueName(v?.venue), v: Number((v as { policy?: { openUsd?: number } } | undefined)?.policy?.openUsd || 20), s: sideLabel(side).toLowerCase(), mk: String(m.perpMarket || ''), l: lev })}</div></div></div> }
  const p = v.position; const S = v.policy.profitSplit; const lastErr = (v as { lastError?: string; lastErrorAt?: number }).lastError
  return <div className="ticket perp">
    <div className="th2"><span><ModeIcon mode="perp" size={18} /></span>{t('Conviction')} · <span style={{ color: sideColor(v.side) }}>{sideLabel(v.side)} {v.market}</span> · {v.lev}×{v.paper ? <span className="tag" style={{ marginLeft: 'auto' }}>{t('paper')}</span> : null}</div>
    <div className="tb">
      {v.migration ? <div className="tags" style={{ marginBottom: 8 }}><span className="tag" style={{ color: 'var(--up)' }} title={t('Position closed on {f} and reopened on {t} with {u} of collateral, {ago} ago', { f: venueName(v.migration.from), t: venueName(v.migration.to), u: usd(v.migration.usd), ago: ago(v.migration.at) })}>⇄ {t('moved from {v}', { v: venueName(v.migration.from) })} · {ago(v.migration.at)} {t('ago')}</span></div> : null}
      {lastErr ? <div className="note" style={{ borderColor: 'color-mix(in srgb, var(--down) 45%, var(--line))' }}>⚠️ {t('Last step failed')}: <span className="mono" style={{ fontSize: 11 }}>{lastErr}</span></div> : null}
      {v.flipTo ? <div className="note" style={{ borderColor: 'color-mix(in srgb, var(--gold) 55%, var(--line))' }}>🏛️ {t('The Flip passed: the position closes and this coin turns {s} at the next keeper tick.', { s: v.flipTo.toUpperCase() })}</div> : null}
      <p>{t('{s}% of the creator side of every {sym} tax becomes collateral for a position on {venue} that is {side} {mkt} at {lev}×. Every +{h}% of profit is harvested and paid out.', { venue: venueName(v.venue), s: v.convictionBps / 100, sym: m.symbol, side: sideLabel(v.side).toLowerCase(), mkt: v.market, lev: v.lev, h: v.policy.harvestStepPct })}</p>
      {p ? <>
        <div style={{ display: 'flex', gap: 18, alignItems: 'baseline', margin: '6px 0 10px', flexWrap: 'wrap' }}>
          <div><div className="muted" style={{ fontSize: 12 }}>{t('Unrealized PnL')}</div><div style={{ fontSize: 30, fontWeight: 800, color: p.pnl >= 0 ? 'var(--up)' : 'var(--down)', letterSpacing: '-.02em' }}>{p.pnl >= 0 ? '+' : ''}{usd(p.pnl)} <small style={{ fontSize: 14, fontWeight: 700 }}>{p.pnlPct >= 0 ? '+' : ''}{p.pnlPct.toFixed(1)}%</small></div></div>
          <div><div className="muted" style={{ fontSize: 12 }}>{t('Collateral')}</div><div style={{ fontSize: 22, fontWeight: 800 }}>{usd(p.collateral)}</div></div>
          <div><div className="muted" style={{ fontSize: 12 }}>{t('Notional')}</div><div style={{ fontSize: 22, fontWeight: 800 }}>{usd(p.notional)}</div></div>
        </div>
        <div className="row"><span>{t('Entry → mark')}</span><b>{num(p.entry, 2)} → {num(v.mark, 2)}</b></div>
        <div className="row"><span>{t('Liquidation price')}</span><b>{num(p.liq, 2)} <small className="muted">· {t('{p}% away', { p: Math.abs(((p.liq - v.mark) / v.mark) * 100).toFixed(0) })}</small></b></div>
        <div className="row"><span>{t('Next take-profit')}</span><b>{t('at +{v} unrealized', { v: usd(p.nextHarvestAt) })} <small className="muted">· {t('closes {p}% · pays holders', { p: v.policy.harvestClosePct })}</small></b></div>
        {/* 🎯 ui.236: the harvest gauge - liquidation on the left, the next take-profit on the right, the mark in between */}
        <div className="pgauge" title={t('Liquidation at {a} · mark {b} · next harvest at +{c}', { a: num(p.liq, 2), b: num(v.mark, 2), c: usd(p.nextHarvestAt) })}><i className="liq" /><i className="mk" style={{ left: `${Math.max(2, Math.min(98, ((v.mark - p.liq) / Math.max(1e-9, (p.entry + (p.nextHarvestAt / Math.max(1e-9, p.size || 1))) - p.liq)) * 100))}%` }} /><span className="lab l">{t('liq at')} {num(p.liq, 2)}</span><span className="lab r">+{usd(p.nextHarvestAt)}</span></div>
      </> : <div className="row"><span>{t('Position')}</span><b>{t('opens at {v} · {r} accrued', { v: usd(v.policy.openUsd), r: usd(v.reserveUsd) })}</b></div>}
      <div className="row"><span>{v.paper ? t('Simulated profit to holders (paper)') : t('Profit sent to holders')}</span><b style={{ color: v.paper ? 'var(--mut)' : 'var(--up)' }}>{usd(v.paidHoldersUsd)} <small className="muted">· {t('{n} harvests', { n: v.harvests })}</small></b></div>
      {!v.paper ? <><div className="row"><span>{t('Profit used to buy back and burn {s}', { s: m.symbol })}</span><b>{usd(v.burnUsd || 0)}</b></div>
      <div className="row"><span>{t('Profit used to burn $EMBER')}</span><b>{usd(v.emberUsd || 0)}</b></div></> : null}
      <div className="fine" style={{ marginTop: 2 }}>{t('Every harvest splits the same way: {h}% joins the holder pot and is paid with the next holder round, {b}% buys this coin back and burns it, {e}% buys $EMBER and burns it.', { h: Math.round((v.policy.profitSplit?.holders ?? 0.5) * 100), b: Math.round((v.policy.profitSplit?.burn ?? 0.3) * 100), e: Math.round((v.policy.profitSplit?.ember ?? 0.2) * 100) })}{v.policy.harvest && v.policy.harvest !== 'standard' ? <> · 🌾 {v.policy.harvest === 'steady' ? t('steady harvest') : t('degen harvest')}</> : null}{v.policy.profit && v.policy.profit !== 'standard' ? <> · 💰 {v.policy.profit === 'holders' ? t('holders first') : t('the burner')}</> : null}</div>
      <div className="row"><span>{t('Bought back & burned')}</span><b>🔥 {usd(v.burnUsd)} {m.symbol} · {usd(v.emberUsd)} EMBER</b></div>
      {v.liquidations ? <div className="row"><span>{t('Liquidations')}</span><b style={{ color: 'var(--down)' }}>{v.liquidations}</b></div> : null}
      <div className="row"><span>{t('Council')}</span><b>{t('flip · de-lever · close')} <small className="muted">· {t('10% quorum')}</small></b></div>
      {v.history.length ? <div className="paylist conv" style={{ marginTop: 8 }}>{v.history.slice(0, 6).map((h, i) => <div key={i}><span>{h.type === 'harvest' ? t('take-profit') : h.type === 'topup' ? (h.underwater ? t('collateral only') : t('top-up')) : h.type === 'open' ? t('opened') : h.type === 'liquidated' ? t('liquidated') : h.type === 'migrated' ? t('moved to {v}', { v: venueName((h as { to?: string }).to || '') }) : h.type === 'close' ? t('closed') : h.type === 'withdraw' ? t('withdrawn') : h.type} · {ago(h.at)} {t('ago')}</span><b>{h.type === 'harvest' && h.split ? `+${usd(h.usd)} → ${t('holders')} ${usd(h.split.holders)} · ${t('burn')} ${usd(h.split.burn)} · EMBER ${usd(h.split.ember)}` : `${h.type === 'open' ? '' : '+'}${usd(h.usd)}${h.notional ? ` · ${usd(h.notional)} ${t('size')}` : ''}`}{h.sig ? ' ↗' : ''}</b></div>)}</div> : null}
      {v.account && !v.paper && v.venue !== 'phoenix' ? <WalletRow address={v.account} /> : null}
      {v.explorer ? <a className="btn btn-ghost btn-block" style={{ marginTop: 10 }} href={v.explorer} target="_blank" rel="noreferrer">{v.venue === 'phoenix' ? t('View the account on Phoenix') : t('View the coin\'s wallet on Solscan')} ↗</a> : v.paper ? <div className="muted" style={{ fontSize: 12, marginTop: 8 }}>{t('Paper mode: simulated at live prices until the venue goes live. The quote collected for this coin is kept and deployed then.')}</div> : null}
    </div>
  </div>
}

/** /arena - every Conviction coin, ranked by profit paid to holders. */
export function ArenaTable({ limit }: { limit?: number }) {
  const a = usePoll(() => api.arena(), 20_000).data
  if (!a || !a.coins.length) return null
  const rows = limit ? a.coins.slice(0, limit) : a.coins
  return <div className="tbl arena">
    <div className="tr th"><div>{t('Coin')}</div><div>{t('Position')}</div><div>{t('Alive')}</div><div>{t('Paid to holders')}</div><div>{t('Unrealized')}</div><div>{t('Streak')}</div></div>
    {rows.map(r => <Link key={r.pool} to={r.route} className="tr">
      <div className="cell" data-l={t('Coin')} style={{ display: 'flex', gap: 10, alignItems: 'center' }}><Avatar name={r.symbol} image={r.image} size={28} /><span><b>{r.name}</b> <small className="muted">{r.symbol} · {r.quoteTicker}</small></span></div>
      <div className="cell" data-l={t('Position')} style={{ color: sideColor(r.side) }}><b>{sideLabel(r.side)} {r.market} · {r.lev}×</b>{r.paper ? <small className="muted"> · {t('paper')}</small> : null}</div>
      <div className="cell" data-l={t('Alive')}>{r.aliveS >= 86400 ? t('{n}d', { n: Math.floor(r.aliveS / 86400) }) : t('{n}h', { n: Math.max(1, Math.floor(r.aliveS / 3600)) })}</div>
      <div className="cell" data-l={t('Paid to holders')}><b style={{ color: r.paper ? 'var(--mut)' : 'var(--up)' }}>{r.paidHoldersUsd ? usd(r.paidHoldersUsd) : NONE}{r.paper && r.paidHoldersUsd ? <small className="muted"> {t('(simulated)')}</small> : null}</b></div>
      <div className="cell" data-l={t('Unrealized')} style={{ color: r.open ? (r.pnl >= 0 ? 'var(--up)' : 'var(--down)') : 'var(--mut)', display: 'flex', gap: 10, alignItems: 'center' }}>{r.spark && r.spark.length > 1 ? <Spark points={r.spark} color={r.pnl >= 0 ? 'var(--up)' : 'var(--down)'} /> : null}<span>{r.open ? `${r.pnl >= 0 ? '+' : ''}${usd(r.pnl)} · ${r.pnlPct >= 0 ? '+' : ''}${r.pnlPct.toFixed(0)}%` : t('opens at $20 · {v}', { v: usd(r.reserveUsd) })}</span></div>
      <div className="cell" data-l={t('Streak')}>{r.harvests ? <><span className="flick">{'🔥'.repeat(Math.min(3, r.harvests))}</span> {t('{n} harvests', { n: r.harvests })}</> : r.underwater ? t('underwater · topping up') : r.liquidations ? t('rebuilding after liquidation') : t('opened recently')}</div>
    </Link>)}
  </div>
}
