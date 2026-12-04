// 🎰 ui.271 · The YOLO ticket: the coin's position live against the market's mark (ui.273: from our server, Jupiter's perps oracle feed by default), the bust band, the entry,
// the take-profit and stop lines, the PnL through the House's own profit formula, the coin's wallet for anyone to check, and the rounds so far.
import { useEffect, useMemo, useRef, useState } from 'react'
import { t } from '../lib/i18n'
import { api, type Market, type YoloView } from '../lib/api'
import { ago, num, short, usd } from '../lib/format'
import { useToast } from '../lib/hooks'
import { Countdown } from './ui'

const DEADBAND = 0.00002, C = 1_157_299 / 6_109_485_000, ADJUST = 0.9, FEE = 0.02
/** The docs' formula: what a winning move pays after the deadband, the adjustment and the 2% fee. */
export const houseProfit = (sizeUsd: number, move: number) => { if (!(move > DEADBAND) || !(sizeUsd > 0)) return 0; const d = move - DEADBAND; const adj = ADJUST * sizeUsd * d * d / (d + C); return Math.floor(adj * (1 - FEE) * 1e6) / 1e6 }
const moveFor = (entry: number, mark: number, isLong: boolean) => (!(entry > 0) || !(mark > 0) ? 0 : isLong ? mark / entry - 1 : 1 - mark / entry)
const fmt = (v: number, m: string) => (m === 'BTC' ? v.toLocaleString(undefined, { maximumFractionDigits: 0 }) : m === 'ETH' ? v.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : v.toLocaleString(undefined, { minimumFractionDigits: 3, maximumFractionDigits: 3 }))

/** The market's mark every 2 s from our server, kept as a ring of recent points for the chart. */
function useMarks(market: string) {
  /* 🎰 ui.273: the marks come from our own server (Pyth with a key, else Jupiter's perps API, else the venue's fills); Hermes needs a key since August 2026, so the browser never calls it */
  const [pts, setPts] = useState<Array<{ t: number; p: number }>>([]); const [source, setSource] = useState(''); const [error, setError] = useState(''); const ring = useRef<Array<{ t: number; p: number }>>([])
  useEffect(() => {
    if (!market) return; let on = true
    const push = (p: number, ts: number) => { if (!(p > 0)) return; const r = ring.current; const last = r[r.length - 1]; if (last && last.p === p && ts - last.t < 1500) return; r.push({ t: ts, p }); if (r.length > 360) r.splice(0, r.length - 360); setPts([...r]) }
    const tick = () => { api.yoloMarks().then(j => { if (!on) return; const px = Number(j?.marks?.[market] || 0); if (px > 0 && !j?.stale) push(px, (Number(j.at) || Math.floor(Date.now() / 1000)) * 1000 + (Date.now() % 1000)); if (j?.source) setSource(String(j.source)); setError(j?.error ? String(j.error) : '') }).catch(e => { if (on) setError(String((e as Error)?.message || e)) }) }
    tick(); const timer = setInterval(tick, 2000)
    return () => { on = false; clearInterval(timer) }
  }, [market])
  return { pts, source, error }
}

function Chart({ pts, pos, market, tp, stop }: { pts: Array<{ t: number; p: number }>; pos: YoloView['open'][number] | null; market: string; tp: number; stop: number }) {
  const ref = useRef<HTMLCanvasElement>(null); const raf = useRef(0); const t0 = useRef(performance.now())
  useEffect(() => {
    const cv = ref.current; if (!cv) return; const ctx = cv.getContext('2d'); if (!ctx) return
    const draw = () => {
      const w = cv.clientWidth, h = cv.clientHeight; const dpr = window.devicePixelRatio || 1; if (cv.width !== Math.round(w * dpr) || cv.height !== Math.round(h * dpr)) { cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr) }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, w, h)
      const css = getComputedStyle(cv); const ink = css.getPropertyValue('--ink').trim() || '#eee'; const mut = css.getPropertyValue('--mut').trim() || '#888'; const up = '#2ee6a6', down = '#ff5c5c', gold = css.getPropertyValue('--gold').trim() || '#f5c04a'
      const last = pts[pts.length - 1]; const padL = 8, padR = 78, padT = 14, padB = 22; const iw = w - padL - padR, ih = h - padT - padB
      const entry = pos?.entry || 0; const bust = pos?.bust || 0; const lev = pos?.leverage || 1; const long = Boolean(pos?.isLong)
      const tpPx = pos && tp > 0 && entry ? entry * (1 + (long ? 1 : -1) * tp / 100 / lev) : 0; const stopPx = pos && stop > 0 && entry ? entry * (1 - (long ? 1 : -1) * stop / 100 / lev) : 0
      const vals = pts.map(x => x.p).concat([entry, bust, tpPx, stopPx].filter(v => v > 0)); if (!vals.length) { ctx.fillStyle = mut; ctx.font = '12px system-ui'; ctx.fillText(t('waiting for the mark…'), padL, h / 2); raf.current = requestAnimationFrame(draw); return }
      let lo = Math.min(...vals), hi = Math.max(...vals); const span = Math.max(hi - lo, (last?.p || hi) * 0.0004); const mid = (hi + lo) / 2; lo = mid - span * 0.62; hi = mid + span * 0.62
      const y = (v: number) => padT + (1 - (v - lo) / (hi - lo)) * ih; const tMax = last?.t || Date.now(); const tMin = tMax - 90_000; const x = (ts: number) => padL + Math.max(0, Math.min(1, (ts - tMin) / (tMax - tMin || 1))) * iw
      // the bust band and the profit side
      if (pos && bust > 0) { const yb = y(bust); ctx.fillStyle = 'rgba(255,92,92,0.14)'; if (long) ctx.fillRect(padL, yb, iw, Math.max(0, padT + ih - yb)); else ctx.fillRect(padL, padT, iw, Math.max(0, yb - padT)); ctx.strokeStyle = down; ctx.setLineDash([3, 4]); ctx.beginPath(); ctx.moveTo(padL, yb); ctx.lineTo(padL + iw, yb); ctx.stroke(); ctx.setLineDash([]); ctx.fillStyle = down; ctx.font = '10px ui-monospace, monospace'; ctx.fillText(`${t('bust')} ${fmt(bust, market)}`, padL + iw + 6, yb + 3) }
      if (pos && entry > 0) { const ye = y(entry); ctx.strokeStyle = ink; ctx.globalAlpha = 0.55; ctx.setLineDash([2, 3]); ctx.beginPath(); ctx.moveTo(padL, ye); ctx.lineTo(padL + iw, ye); ctx.stroke(); ctx.setLineDash([]); ctx.globalAlpha = 1; ctx.fillStyle = mut; ctx.font = '10px ui-monospace, monospace'; ctx.fillText(`${t('entry')} ${fmt(entry, market)}`, padL + iw + 6, ye + 3) }
      if (tpPx > 0) { const yt = y(tpPx); ctx.strokeStyle = up; ctx.setLineDash([4, 3]); ctx.beginPath(); ctx.moveTo(padL, yt); ctx.lineTo(padL + iw, yt); ctx.stroke(); ctx.setLineDash([]); ctx.fillStyle = up; ctx.font = '10px ui-monospace, monospace'; ctx.fillText(`+${tp}% ${fmt(tpPx, market)}`, padL + iw + 6, yt + 3) }
      if (stopPx > 0) { const ys = y(stopPx); ctx.strokeStyle = gold; ctx.setLineDash([4, 3]); ctx.beginPath(); ctx.moveTo(padL, ys); ctx.lineTo(padL + iw, ys); ctx.stroke(); ctx.setLineDash([]); ctx.fillStyle = gold; ctx.font = '10px ui-monospace, monospace'; ctx.fillText(`-${stop}% ${fmt(stopPx, market)}`, padL + iw + 6, ys + 3) }
      // the price line, lit by the side of the entry it is on
      if (pts.length > 1) { ctx.lineWidth = 2; ctx.lineJoin = 'round'; ctx.beginPath(); pts.forEach((q, i) => { const px = x(q.t), py = y(q.p); if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py) }); const grad = ctx.createLinearGradient(0, padT, 0, padT + ih); if (pos && entry > 0) { const ye = (y(entry) - padT) / ih; grad.addColorStop(0, long ? up : down); grad.addColorStop(Math.max(0, Math.min(1, ye)), long ? up : down); grad.addColorStop(Math.max(0, Math.min(1, ye + 0.001)), long ? down : up); grad.addColorStop(1, long ? down : up) } else { grad.addColorStop(0, gold); grad.addColorStop(1, gold) } ctx.strokeStyle = grad; ctx.stroke(); ctx.lineWidth = 1
        const fill = ctx.createLinearGradient(0, padT, 0, padT + ih); fill.addColorStop(0, 'rgba(245,192,74,0.10)'); fill.addColorStop(1, 'rgba(245,192,74,0)'); ctx.lineTo(x(pts[pts.length - 1].t), padT + ih); ctx.lineTo(x(pts[0].t), padT + ih); ctx.closePath(); ctx.fillStyle = fill; ctx.fill() }
      // the dot
      if (last) { const px = x(last.t), py = y(last.p); const pulse = 0.5 + 0.5 * Math.sin((performance.now() - t0.current) / 320); const col = pos ? (moveFor(entry, last.p, long) >= 0 ? up : down) : gold; ctx.beginPath(); ctx.arc(px, py, 6 + pulse * 7, 0, Math.PI * 2); ctx.fillStyle = col; ctx.globalAlpha = 0.18 + 0.12 * (1 - pulse); ctx.fill(); ctx.globalAlpha = 1; ctx.beginPath(); ctx.arc(px, py, 4.5, 0, Math.PI * 2); ctx.fillStyle = col; ctx.fill(); ctx.strokeStyle = '#000'; ctx.lineWidth = 1; ctx.stroke(); ctx.fillStyle = ink; ctx.font = 'bold 11px ui-monospace, monospace'; ctx.fillText(fmt(last.p, market), padL + iw + 6, Math.max(padT + 8, Math.min(padT + ih - 2, py + 4))) }
      // the time axis
      ctx.fillStyle = mut; ctx.font = '10px ui-monospace, monospace'; for (const s of [90, 60, 30, 0]) { const px = x(tMax - s * 1000); ctx.fillText(s ? `-${s}s` : t('now'), px - (s ? 10 : 0), h - 6) }
      raf.current = requestAnimationFrame(draw)
    }
    raf.current = requestAnimationFrame(draw); return () => cancelAnimationFrame(raf.current)
  }, [pts, pos, market, tp, stop])
  return <canvas ref={ref} className="yolo-chart" aria-label={t('The position live against the market')} />
}

export function YoloTicket({ m, y }: { m: Market; y: YoloView }) {
  const { push } = useToast(); const { pts, source: markSource, error: markError } = useMarks(y.market); const last = pts[pts.length - 1]?.p || y.lastMark?.[y.market]?.price || 0
  const pos = y.open[0] || null; const est = useMemo(() => { if (!pos || !last || !pos.entry) return null; const move = moveFor(pos.entry, last, pos.isLong); const size = pos.sizeUsd || pos.collateralUsd * pos.leverage; const busted = move <= -1 / pos.leverage; const pnl = busted ? -pos.collateralUsd : move > 0 ? houseProfit(size, move) : -Math.min(pos.collateralUsd, -move * size); return { move, rawPct: move * pos.leverage * 100, pnl, busted, toBustPct: Math.max(0, (1 / pos.leverage + move) * 100) } }, [pos, last])
  const emoji: Record<string, string> = { open: '→', win: '✅', 'take-profit': '🎯', 'take-profit-sent': '🎯', busted: '💥', loss: '❌', 'stop-loss': '⛔', 'stop-loss-sent': '⛔', dividends: '💸', funded: '📥', 'queue-paid': '🏦', 'side-full': '⛔', 'venue-paused': '⏸', 'open-pending': '⏳', 'bank-too-small': '🪙' }
  const line = (h: YoloView['history'][number]) => h.action === 'open' ? t('{side} {u} at {lev}x', { side: h.side === 'both' ? t('long + short') : h.side || '', u: usd(h.collateralUsd || 0), lev: h.leverage || y.leverage }) + (h.entry ? ` · ${fmt(h.entry, y.market)}` : '') : h.action === 'win' ? t('{side} +{u}{q}', { side: h.side || '', u: usd(h.pnlUsd || 0), q: h.queued ? ` · ${t('queued at the House')}` : '' }) : h.action === 'take-profit' ? t('{side} +{u} (+{p}%)', { side: h.side || '', u: usd(h.pnlUsd || 0), p: h.pct || 0 }) : h.action === 'take-profit-sent' ? t('closing {side} at +{p}%', { side: h.side || '', p: h.pct || 0 }) + (h.collateralUsd && h.pct ? ` · ${t('about +{u} once booked', { u: usd(houseProfit((h.collateralUsd || 0) * (h.leverage || y.leverage), (h.pct || 0) / 100 / (h.leverage || y.leverage))) })}` : '') : h.action === 'busted' ? t('{side} busted · {u} to the House', { side: h.side || '', u: usd(h.collateralUsd || 0) }) : h.action === 'loss' || h.action === 'stop-loss' ? t('{side} {u}', { side: h.side || '', u: usd(h.pnlUsd || 0) }) : h.action === 'stop-loss-sent' ? t('closing {side} at {p}%', { side: h.side || '', p: h.pct || 0 }) : h.action === 'dividends' ? t('{u} → {n} holders in JupUSD', { u: usd(h.usd || 0), n: h.recipients || 0 }) : h.action === 'funded' ? t('{u} to the wallet', { u: usd(h.usd || 0) }) : h.action === 'queue-paid' ? t('the House paid {u} from the queue', { u: usd(h.pnlUsd || 0) }) : h.action === 'side-full' ? t('{side} capacity full at the venue', { side: h.side || '' }) : h.action === 'venue-paused' ? t('trading paused at the venue') : h.action === 'open-pending' ? t('{side} sent, waiting for the venue', { side: h.side || '' }) : h.action === 'bank-too-small' ? t('bank under $5, waiting for fees') : h.action
  return <div className="jrow yolo">
    <div className="t"><span>🎰</span>{t('YOLO')}<span className="cd">{pos ? `${pos.isLong ? '📈 LONG' : '📉 SHORT'} ${y.market} ${pos.leverage}×` : <>{t('next round in')} <Countdown to={y.nextRunAt} zero={t('now')} /></>}</span></div>
    <Chart pts={pts} pos={pos} market={y.market} tp={y.takeProfitPct} stop={y.stopPct} />
    {markError ? <div className="fine yolo-src bad">{t('mark unavailable: {e}', { e: markError })}</div> : markSource ? <div className="fine yolo-src">{markSource === 'pyth' ? t('mark: Pyth') : markSource === 'perps' ? t('mark: Jupiter perps oracle') : markSource === 'chain' ? t('mark: Pyth on chain') : markSource === 'feed' ? t('mark: the venue’s last fill') : t('mark: demo')}</div> : null}
    {pos ? <div className="yolo-pnl"><div><small>{t('Collateral')}</small><b>{usd(pos.collateralUsd)}</b></div><div><small>{t('Raw PnL')}</small><b className={est && est.rawPct < 0 ? 'bad' : 'good'}>{est ? `${est.rawPct >= 0 ? '+' : ''}${est.rawPct.toFixed(0)}%` : '…'}</b></div><div><small>{t('If closed now')}</small><b className={est && est.pnl < 0 ? 'bad' : 'good'}>{est ? `${est.pnl >= 0 ? '+' : ''}${usd(est.pnl)}` : '…'}</b></div><div><small>{t('To bust')}</small><b className={est && est.toBustPct < 0.03 ? 'bad' : ''}>{est ? `${est.toBustPct.toFixed(3)}%` : '…'}</b></div><div><small>{t('Held')}</small><b>{ago(pos.at)}</b></div></div>
      : <div className="fine">{t('No position right now. The next round opens on the hour (or the moment the pot is funded), {st}, at {lev}×, with {d}% of the bank.', { st: y.stance === 'hedge' ? t('long and short at once') : y.stance === 'momentum' ? t('following the last hour') : t('a coin flip'), lev: y.leverage, d: y.deployBps / 100 })}</div>}
    <div className="row" style={{ padding: '2px 0' }}><span>{t('Bank · pot · SOL')}</span><b>{usd(y.bankUsd)} · {usd(y.potUsd)} · {num(y.sol, 3)}</b></div>
    <div className="row" style={{ padding: '2px 0' }}><span>{t('Rounds')}</span><b>{y.rounds} · {t('{w} won, {l} lost, {b} busted', { w: y.wins, l: y.losses, b: y.busts })}</b></div>
    <div className="row" style={{ padding: '2px 0' }}><span>{t('Won · lost')}</span><b className="good">+{usd(y.winUsd)}</b> <b className="bad">-{usd(y.lossUsd)}</b></div>
    <div className="row" style={{ padding: '2px 0' }}><span>{t('Take profit · stop')}</span><b>{y.takeProfitPct ? `+${y.takeProfitPct}%` : t('hold')} · {y.stopPct ? `-${y.stopPct}%` : t('ride to the bust')}</b></div>
    <div className="row" style={{ padding: '2px 0' }}><span>{t('Paid to holders (JupUSD)')}</span><b>{usd(y.paidUsd)}{y.dividendsUsd > 0 ? <small className="muted"> · {usd(y.dividendsUsd)} {t('awaiting')}</small> : null}{y.queuedUsd > 0 ? <small className="muted"> · {usd(y.queuedUsd)} {t('queued at the House')}</small> : null}</b></div>
    {y.house ? <div className="row" style={{ padding: '2px 0' }}><span>{t('The House')}</span><b>{usd(y.house.bankrollUsd)} {t('bankroll')}{y.house.queuedUsd > 0 ? ` · ${usd(y.house.queuedUsd)} ${t('queued')}` : ''}{y.house.paused ? ` · ${t('paused')}` : ''}</b></div> : null}
    {y.history.length ? <div className="plist">{[...y.history].reverse().slice(0, 8).map((h, i) => <div key={i} className="prow"><span>{emoji[h.action] || '·'} {line(h)}</span><small className="muted">{ago(h.at)}</small></div>)}</div> : null}
    {y.account ? <div className="pacct"><div className="pacct-h"><span>{t('The coin’s YOLO wallet')}</span><small className="muted">{t('derived from the platform key, held by Ember')}</small></div>
      <div className="pacct-a"><code>{y.account}</code><button type="button" onClick={() => { void navigator.clipboard?.writeText(y.account).then(() => push({ kind: 'info', text: t('Address copied') })).catch(() => push({ kind: 'bad', text: t('Copy failed') })) }}>{t('Copy')}</button></div>
      <div className="pacct-l"><a href={y.explorerUrl} target="_blank" rel="noreferrer">Solscan</a><a href={y.appUrl} target="_blank" rel="noreferrer">jup.ag/yolo</a><a href={y.leaderboardUrl} target="_blank" rel="noreferrer">{t('YOLO leaderboard')}</a></div>
      <div className="fine">{t('Every round, bust and payout above is this wallet’s, on Solana. Wins are paid by the House in JupUSD ({j}…), then to the holders; a loss stays with the House. The venue adjusts wins (0.2 bp deadband, then the curve) and takes 2% of the adjusted profit; a bust takes the whole collateral.', { j: short('JuprjznTrTSp2UFa3ZBUFgwdAmtZCq4MQCwysN55USD', 6) })} · {y.lastError ? <span className="bad">{y.lastError}</span> : y.lastAction}</div>
    </div> : null}
  </div>
}
