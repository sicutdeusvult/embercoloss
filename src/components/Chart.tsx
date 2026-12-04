import { useEffect, useMemo, useRef, useState } from 'react'
import { t } from '../lib/i18n'
import { createChart, CandlestickSeries, HistogramSeries, ColorType, CrosshairMode, type IChartApi, type ISeriesApi, type UTCTimestamp } from 'lightweight-charts'
import type { Candle } from '../lib/api'
import { price, usd } from '../lib/format'
import { useTheme } from '../lib/hooks'

const INTERVALS = [{ id: 60, label: '1m' }, { id: 300, label: '5m' }, { id: 900, label: '15m' }, { id: 3600, label: '1h' }, { id: 14400, label: '4h' }, { id: 86400, label: '1D' }]
const cssVar = (n: string) => getComputedStyle(document.documentElement).getPropertyValue(n).trim()
const fmtPrice = (v: number) => (v >= 1 ? v.toFixed(v >= 100 ? 2 : 4) : v >= 0.01 ? v.toFixed(5) : v >= 0.0001 ? v.toFixed(7) : v.toPrecision(3))

export function Chart({ candles, interval, onInterval, loading, symbol, quoteTicker, source, mcapMode, onMcapMode, supply = 1e9 }: { candles: Candle[]; interval: number; onInterval: (i: number) => void; loading: boolean; symbol: string; quoteTicker: string; source?: string; mcapMode: boolean; onMcapMode: (v: boolean) => void; supply?: number }) {
  const box = useRef<HTMLDivElement>(null); const chartRef = useRef<IChartApi | null>(null); const candleRef = useRef<ISeriesApi<'Candlestick'> | null>(null); const volRef = useRef<ISeriesApi<'Histogram'> | null>(null)
  const [theme] = useTheme(); const [hover, setHover] = useState<Candle | null>(null)
  const data = useMemo(() => { const k = mcapMode ? supply : 1; const seen = new Set<number>(); return candles.filter(c => c.time > 0 && !seen.has(c.time) && seen.add(c.time)).sort((a, b) => a.time - b.time).map(c => ({ time: c.time as UTCTimestamp, open: c.open * k, high: c.high * k, low: c.low * k, close: c.close * k, volume: c.volume })) }, [candles, mcapMode, supply])
  const last = data[data.length - 1]; const first = data[0]; const chg = last && first ? (last.close - first.open) / (first.open || 1) : 0
  const fmt = (v: number) => (mcapMode ? usd(v) : `$${fmtPrice(v)}`)

  useEffect(() => {
    if (!box.current) return
    const up = cssVar('--up') || '#1E8C7E', down = cssVar('--down') || '#D8573A'
    const chart = createChart(box.current, {
      layout: { background: { type: ColorType.Solid, color: 'transparent' }, textColor: cssVar('--mut') || '#7B838E', fontFamily: cssVar('--font') || 'system-ui', attributionLogo: false },
      grid: { vertLines: { color: cssVar('--line') || 'rgba(0,0,0,.08)' }, horzLines: { color: cssVar('--line') || 'rgba(0,0,0,.08)' } },
      crosshair: { mode: CrosshairMode.Normal },
      rightPriceScale: { borderVisible: false, scaleMargins: { top: 0.08, bottom: 0.22 } },
      timeScale: { borderVisible: false, timeVisible: true, secondsVisible: false, rightOffset: 4, barSpacing: 8 },
      handleScroll: { vertTouchDrag: false }, handleScale: { axisPressedMouseMove: true },
      autoSize: true,
      localization: { priceFormatter: fmt, locale: typeof navigator !== 'undefined' && /^[a-z]{2}(-[A-Za-z]{2,4})?$/.test(navigator.language || '') ? navigator.language : 'en-US' },
    })
    const cs = chart.addSeries(CandlestickSeries, { upColor: up, downColor: down, borderUpColor: up, borderDownColor: down, wickUpColor: up, wickDownColor: down, priceFormat: { type: 'custom', formatter: fmt, minMove: 1e-12 } })
    const vs = chart.addSeries(HistogramSeries, { priceFormat: { type: 'volume' }, priceScaleId: 'vol', color: up })
    chart.priceScale('vol').applyOptions({ scaleMargins: { top: 0.82, bottom: 0 } })
    chart.subscribeCrosshairMove(p => { const d = p.seriesData.get(cs) as { open: number; high: number; low: number; close: number } | undefined; if (!d || p.time === undefined) { setHover(null); return } const v = (p.seriesData.get(vs) as { value?: number } | undefined)?.value; setHover({ time: Number(p.time), open: d.open, high: d.high, low: d.low, close: d.close, volume: v || 0 }) })
    chartRef.current = chart; candleRef.current = cs; volRef.current = vs
    return () => { chart.remove(); chartRef.current = null; candleRef.current = null; volRef.current = null }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [theme, mcapMode])

  useEffect(() => {
    const cs = candleRef.current, vs = volRef.current, chart = chartRef.current; if (!cs || !vs || !chart) return
    const up = cssVar('--up') || '#1E8C7E', down = cssVar('--down') || '#D8573A'
    cs.setData(data); vs.setData(data.map(d => ({ time: d.time, value: d.volume, color: d.close >= d.open ? `${up}66` : `${down}66` })))
    chart.timeScale().fitContent()
  }, [data, theme, mcapMode])

  return <div className="chart">
    <div className="chart-h">
      <div className="seg2">{INTERVALS.map(i => <button key={i.id} type="button" className={interval === i.id ? 'on' : ''} onClick={() => onInterval(i.id)}>{i.label}</button>)}</div>
      <div className="seg2"><button type="button" className={!mcapMode ? 'on' : ''} onClick={() => onMcapMode(false)}>{t('Price')}</button><button type="button" className={mcapMode ? 'on' : ''} onClick={() => onMcapMode(true)}>{t('Mcap')}</button></div>
      <span className="muted" style={{ whiteSpace: 'nowrap' }}>{symbol}/{quoteTicker} · USD</span>
      <span className="ohlc">{hover ? <>O <b>{fmt(hover.open)}</b> H <b>{fmt(hover.high)}</b> L <b>{fmt(hover.low)}</b> C <b>{fmt(hover.close)}</b> · {t('Vol')} <b>{usd(hover.volume)}</b></> : last ? <>{t('Last')} <b>{fmt(last.close)}</b> · <b className={chg >= 0 ? 'up' : 'down'}>{chg >= 0 ? '+' : ''}{(chg * 100).toFixed(1)}%</b> {t('over window')}{source === 'geckoterminal' ? <span className="muted"> · GeckoTerminal</span> : null}</> : null}</span>
    </div>
    <div className="chart-wrap2"><div ref={box} className="chart-box" />{!data.length ? <div className="chart-empty">{loading ? t('Loading chart…') : t('No trades yet. The first buy starts the chart.')}</div> : null}</div>
  </div>
}
