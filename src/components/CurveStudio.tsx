import { useEffect, useMemo, useRef, useState } from 'react'
import { api, type CurvePreview, type CurveShape } from '../lib/api'
import { t } from '../lib/i18n'
import { num, usd } from '../lib/format'

/* Curve Studio (ui.64). The launch studio used to offer three graduation chips; this draws the bonding curve itself, sampled server-side
   from the SDK's own curve builder (the same params the launch sends on-chain), so what is drawn is what the pool will do:
     x = quote raised (how much money has gone in), y = market cap; the coin walks the line from $4K to the cap and graduates at the end.
     Markers: where a $100 / $1K / $10K first buy lands (tokens bought, cap after). The airdrop leftover is the shaded band at the top
     (the part of the supply the curve never sells); Flame's 60% is the same band, just big. The cap handle drags between the allowed caps.
   Pure SVG, pointer events (mouse and touch), no library. Every number on it is from /curve/preview. */

const SHAPES: Array<{ id: CurveShape; emoji: string; label: string; blurb: string }> = [
  { id: 'classic', emoji: '〰️', label: 'Classic', blurb: 'Constant product. The price moves the same way at every stage.' },
  { id: 'steady', emoji: '📈', label: 'Steady', blurb: 'A slightly livelier start, a deeper pool at graduation.' },
  { id: 'rocket', emoji: '🚀', label: 'Rocket', blurb: 'Thin at the start: the price jumps on little money, the last stretch is slow, the pool at graduation is the deepest.' },
  { id: 'wall', emoji: '🧱', label: 'Whale wall', blurb: 'Thick at the start: a big early buy barely moves the price, the last stretch is a sprint, the pool is the thinnest.' },
  { id: 'stairs', emoji: '🪜', label: 'Stairs', blurb: 'Four shelves, each thinner than the last: the price climbs, rests on a ledge, climbs again. Accumulation zones by design.' },
  { id: 'slingshot', emoji: '🏹', label: 'Slingshot', blurb: 'Flat and cheap for the first half (snipers get no early pump), then a hard ramp to graduation.' },
  { id: 'dome', emoji: '🛕', label: 'Dome', blurb: 'Gently front-loaded: the earliest buyers do best, and the landing into graduation stays soft.' },
  { id: 'inferno', emoji: '🌋', label: 'Inferno', blurb: 'Thin at both ends, thick in the middle: a hot open AND a hot finish, with a calm accumulation belly between.' },
]
export const shapeLabel = (id?: string) => t(SHAPES.find(s => s.id === id)?.label || 'Classic')

export function CurveStudio({ quoteMint, quoteTicker, feeBps, graduateUsd, graduateOptions, airdropPct, giftPct = 0, shape, lockedCap, onCap, onShape }: {
  quoteMint: string; quoteTicker: string; feeBps: number; graduateUsd: number; graduateOptions: number[]; airdropPct: number; giftPct?: number; shape: CurveShape; lockedCap?: boolean; onCap: (g: number) => void; onShape: (s: CurveShape) => void
}) {
  const [data, setData] = useState<CurvePreview | null>(null); const [err, setErr] = useState(''); const [drag, setDrag] = useState<number | null>(null)
  const wrap = useRef<HTMLDivElement>(null); const [w, setW] = useState(640)
  useEffect(() => { const el = wrap.current; if (!el) return; const ro = new ResizeObserver(en => { for (const e of en) setW(Math.max(280, Math.floor(e.contentRect.width))) }); ro.observe(el); return () => ro.disconnect() }, [])
  useEffect(() => { let live = true; const h = setTimeout(() => { api.curvePreview({ quoteMint, feeBps, graduateUsd, airdropPct, giftPct, shape, points: 48 }).then(d => { if (live) { setData(d); setErr('') } }).catch(e => { if (live) setErr(String((e as Error)?.message || e)) }) }, 120); return () => { live = false; clearTimeout(h) } }, [quoteMint, feeBps, graduateUsd, airdropPct, giftPct, shape])
  const caps = graduateOptions.length ? graduateOptions : [25000, 35000, 40000]; const maxCap = Math.max(...caps)
  // geometry: the y axis is fixed to the largest cap so the curve visibly grows when the cap is dragged up; the leftover band sits above
  const W = w, H = Math.round(Math.min(340, Math.max(220, w * 0.5))), padL = 44, padR = 16, padT = 26, padB = 30; const iw = W - padL - padR, ih = H - padT - padB
  const yTop = maxCap * 1.08; const leftover = Math.max(0, Math.min(0.95, (airdropPct + giftPct) / 100)) /* ui.184: the Gift's reserve shows on the same band */
  const path = useMemo(() => { if (!data) return ''; const qMax = Math.max(1e-9, data.end.quote); return data.points.map((p, i) => `${i ? 'L' : 'M'}${(padL + (p.q / qMax) * iw).toFixed(1)} ${(padT + ih - (Math.min(p.mcap, yTop) / yTop) * ih).toFixed(1)}`).join(' ') }, [data, iw, ih, yTop, padL, padT])
  const xOfQ = (q: number) => padL + (data ? q / Math.max(1e-9, data.end.quote) : 0) * iw; const yOfCap = (c: number) => padT + ih - (Math.min(c, yTop) / yTop) * ih
  const capFromY = (y: number) => { const c = ((padT + ih - y) / ih) * yTop; return caps.reduce((a, b) => (Math.abs(b - c) < Math.abs(a - c) ? b : a)) }
  const onPointer = (e: React.PointerEvent<SVGSVGElement>) => { if (drag === null || lockedCap) return; const r = e.currentTarget.getBoundingClientRect(); const y = ((e.clientY - r.top) / r.height) * H; const c = capFromY(y); setDrag(c); if (c !== graduateUsd) onCap(c) }
  const buys = data?.buys.filter(b => !b.overCap) || []
  const raised = data ? data.end.usdRaised : 0; const sold = data ? data.end.pct : 0
  return <div className="cstudio" ref={wrap}>
    <div className="cs-shapes" role="radiogroup" aria-label={t('Curve shape')}>{SHAPES.map(s => <button key={s.id} type="button" role="radio" aria-checked={shape === s.id} className={`cs-shape${shape === s.id ? ' on' : ''}`} onClick={() => onShape(s.id)} title={t(s.blurb)}><span>{s.emoji}</span><b>{t(s.label)}</b></button>)}</div>
    <svg className="cs-svg" viewBox={`0 0 ${W} ${H}`} width={W} height={H} role="img" aria-label={t('The bonding curve: market cap against money raised, from $4K to the graduation cap')} onPointerMove={onPointer} onPointerUp={() => setDrag(null)} onPointerLeave={() => setDrag(null)} style={{ touchAction: 'none' }}>
      <defs><linearGradient id="cs-fill" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor="var(--coral)" stopOpacity=".35" /><stop offset="100%" stopColor="var(--coral)" stopOpacity="0" /></linearGradient><linearGradient id="cs-line" x1="0" y1="0" x2="1" y2="0"><stop offset="0%" stopColor="var(--gold)" /><stop offset="55%" stopColor="var(--orange)" /><stop offset="100%" stopColor="var(--coral)" /></linearGradient></defs>
      {caps.map(c => <g key={c}><line x1={padL} x2={W - padR} y1={yOfCap(c)} y2={yOfCap(c)} className={`cs-grid${c === graduateUsd ? ' on' : ''}`} /><text x={padL - 6} y={yOfCap(c) + 4} className="cs-ylab" textAnchor="end">{usd(c)}</text></g>)}
      <text x={padL - 6} y={yOfCap(4000) + 4} className="cs-ylab" textAnchor="end">$4K</text>
      {leftover > 0 ? <g><rect x={padL} y={padT - 18} width={Math.max(2, iw * leftover)} height={16} rx={4} className={`cs-leftover${leftover >= 0.5 ? ' flame' : ''}`} /><text x={padL + 6} y={padT - 6} className="cs-lolab">{giftPct ? '🎁 ' : leftover >= 0.5 ? '🔥 ' : '🎓 '}{giftPct ? t('{p}% of the supply reserved for the gift', { p: giftPct }) : t('{p}% of the supply reserved for the airdrop', { p: airdropPct })}</text></g> : null}
      {data ? <>
        <path d={`${path} L${xOfQ(data.end.quote).toFixed(1)} ${(padT + ih).toFixed(1)} L${padL} ${(padT + ih).toFixed(1)} Z`} fill="url(#cs-fill)" />
        <path d={path} className="cs-curve" stroke="url(#cs-line)" />
        {buys.map((b, i) => { const bx = xOfQ(b.usd / data.quote.usdPrice * (1 - data.feeBps / 10000)), by = yOfCap(b.mcap); const dy = [16, -9, -23][i] ?? -9 /* the markers sit close together at the foot of the curve: stack their labels */; return <g key={b.usd} className="cs-buy"><line x1={bx} x2={bx} y1={by} y2={padT + ih} /><circle cx={bx} cy={by} r={4.5} /><text x={bx + 7} y={by + dy} className="cs-blab">{usd(b.usd)} → {(b.pct * 100).toFixed(1)}%</text></g> })}
        <g className={`cs-cap${lockedCap ? ' locked' : ''}`} onPointerDown={e => { if (lockedCap) return; e.preventDefault(); (e.currentTarget.ownerSVGElement as SVGSVGElement).setPointerCapture?.(e.pointerId); setDrag(graduateUsd) }} style={{ cursor: lockedCap ? 'default' : 'ns-resize' }}>
          <circle cx={xOfQ(data.end.quote)} cy={yOfCap(graduateUsd)} r={drag !== null ? 13 : 10} className="cs-cap-dot" /><text x={xOfQ(data.end.quote) - 16} y={yOfCap(graduateUsd) - 16} className="cs-caplab" textAnchor="end">🎓 {usd(graduateUsd)} · {t('raises {v}', { v: usd(raised) })}</text>
          {!lockedCap ? <text x={xOfQ(data.end.quote) - 16} y={yOfCap(graduateUsd) - 2} className="cs-caphint" textAnchor="end">{t('drag the cap')} ↕</text> : null}
        </g>
      </> : <text x={W / 2} y={H / 2} className="cs-ylab" textAnchor="middle">{err ? t('Curve preview unavailable: {e}', { e: err }) : t('Drawing the curve…')}</text>}
      <text x={W - padR} y={H - 8} className="cs-ylab" textAnchor="end">{t('money in ({q})', { q: quoteTicker })} →</text>
    </svg>
    <div className="cs-caps" role="radiogroup" aria-label={t('Graduation market cap')}>{caps.map(g => <button key={g} type="button" role="radio" aria-checked={graduateUsd === g} className={`cs-capbtn${graduateUsd === g ? ' on' : ''}`} disabled={lockedCap && g !== graduateUsd} onClick={() => onCap(g)}><b>{usd(g)}</b><small>{g === Math.min(...caps) ? t('fast · smallest raise') : g === maxCap ? t('deepest liquidity') : t('balanced')}</small></button>)}</div>
    {data ? <div className="cs-facts">
      <span><b>{usd(raised)}</b><small>{t('raised at graduation')} · {num(data.end.quote, 2)} {data.quote.ticker}</small></span>
      <span><b>{(sold * 100).toFixed(0)}%</b><small>{t('of the supply sold on the curve')}{airdropPct + giftPct ? ` · ${airdropPct + giftPct}% ${t('reserved')}` : ''}</small></span>
      {buys.map(b => <span key={b.usd}><b>{usd(b.usd)}</b><small>{t('buys {p}% · cap {c} after', { p: (b.pct * 100).toFixed(1), c: usd(b.mcap) })}</small></span>)}
      {data.buys.some(b => b.overCap) ? <span><b>{usd(data.buys.find(b => b.overCap)!.usd)}</b><small>{t('would graduate the coin on its own')}</small></span> : null}
    </div> : null}
    <p className="cs-note">{t(SHAPES.find(s => s.id === shape)?.blurb || '')} {t('Same $4K start, same cap, same supply: the shape only decides how fast the price moves per dollar at each stage, and how much the pool holds after graduation.')}</p>
  </div>
}
