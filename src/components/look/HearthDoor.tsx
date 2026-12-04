/* HEARTH · the way in: one screen, and a fire.
   On the left what Ember is, in the words the classic entrance already uses, the way in, and the one figure that says what the place is
   for: what the coins here have paid out so far, with the latest payment under it as it happens. On the right a fire on a bed of coals
   (lib/hearthFire.ts). It is the page's only light: the headline, the button and the floor are lit by it and flicker with it (--fire).
   Move near the coals and you blow on them; the flames lean away from the pointer; going in lifts the whole fire and the page goes white
   with it. A fire that does not move (less motion asked for, a slow machine) does not invite anybody to touch it, and where there is no
   graphics card to draw it the painted fire of the stylesheet stays. Rendered outside the app's frame (no bar, no live line): see App.tsx. The classic entrance stays the other looks' own. */
import { Fragment, useCallback, useEffect, useRef, useState } from 'react'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import { api } from '../../lib/api'
import { config } from '../../lib/config'
import { LANGS, t, useLang } from '../../lib/i18n'
import { useDocumentTitle } from '../../lib/hooks'
import { BURN_KINDS, PAID_KINDS, calm, useCountUp, whole } from '../../lib/hearth'
import { feedText, useFeed } from '../Feed'
import { startHearthFire, type HearthFire } from '../../lib/hearthFire'

/** Trades are not what this page is about: the line under the total only shows fees arriving somewhere. */
const dollars = (v: number) => `$${Math.round(v).toLocaleString('en-US')}`

export default function HearthDoor() {
  const [lang, setLang] = useLang(); const navigate = useNavigate(); const location = useLocation()
  useDocumentTitle(`${config.siteName} · ${t('Coins whose fees go somewhere.')}`)
  useEffect(() => { document.body.classList.add('intro-body'); return () => document.body.classList.remove('intro-body') }, []) /* the page behind a cover does not scroll (app.css) */
  const root = useRef<HTMLElement>(null); const canvas = useRef<HTMLCanvasElement>(null); const sparks = useRef<HTMLCanvasElement>(null); const fire = useRef<HearthFire | null>(null)
  const [live, setLive] = useState(false); const [moving, setMoving] = useState(false); const [leaving, setLeaving] = useState(false); const [touched, setTouched] = useState(false); const [coarse, setCoarse] = useState(false)
  const [paid, setPaid] = useState<number | null>(null); const shown = useCountUp(paid ?? 0, 1600)
  // under the figure: the latest thing the figure counts, a payout or a burn with money in it. Not the latest event of any kind: the feed
  // also carries bets, votes and POLY's desk, and none of those is money paid out.
  const events = useFeed(30); const news = events.find(e => e && (PAID_KINDS.has(e.kind) || BURN_KINDS.has(e.kind)) && typeof e.text === 'string' && e.text.trim() !== '')
  const target = `/markets${location.search || ''}`

  // the fire
  useEffect(() => {
    const cv = canvas.current; if (!cv) return
    setCoarse(window.matchMedia?.('(pointer: coarse)').matches ?? false)
    // a fire that cannot start (a driver that throws, a context lost on the way) leaves the painted one: it is never a reason for this page to fail
    let made: HearthFire | null = null
    try { made = startHearthFire({ canvas: cv, sparks: sparks.current, reduced: calm(), onLight: v => root.current?.style.setProperty('--fire', v.toFixed(3)), onStill: () => setMoving(false) }) } catch (err) { console.error('[Ember UI] the fire could not start', err) }
    fire.current = made; if (made) { setLive(true); setMoving(!calm()) } /* no context (no WebGL, or no graphics card behind it): the painted fire stays */
    let rz = 0; const onResize = () => { window.clearTimeout(rz); rz = window.setTimeout(() => made?.resize(), 140) }
    window.addEventListener('resize', onResize)
    let last = { x: 0, y: 0, at: 0 }
    const onMove = (e: PointerEvent) => {
      if (!made) return; const r = cv.getBoundingClientRect(); const now = performance.now(); const dt = Math.max(8, now - last.at); const speed = Math.hypot(e.clientX - last.x, e.clientY - last.y) / dt
      last = { x: e.clientX, y: e.clientY, at: now }
      // the flames lean away from whoever stands beside the fire
      const side = (e.clientX - (r.left + r.width / 2)) / r.width; made.wind(Math.abs(side) < 1.1 && e.clientY > r.top - 80 ? Math.sign(side) * Math.min(1, Math.abs(side) * 1.6) * (1 - Math.min(1, Math.abs(side) / 1.1)) * 2 : 0)
      if (e.clientX < r.left - 60 || e.clientX > r.right + 60 || e.clientY < r.top + r.height * 0.45 || e.clientY > r.bottom + 40) return
      made.blow(e.clientX - r.left, e.clientY - r.top, Math.max(0.3, Math.min(1, speed / 1.2))); setTouched(true)
    }
    window.addEventListener('pointermove', onMove, { passive: true }); window.addEventListener('pointerdown', onMove, { passive: true })
    return () => { window.clearTimeout(rz); window.removeEventListener('resize', onResize); window.removeEventListener('pointermove', onMove); window.removeEventListener('pointerdown', onMove); made?.stop(); fire.current = null }
  }, [])

  // the one number: what coins on Ember have paid out so far
  useEffect(() => { let on = true; api.markets().then(r => { if (on && r.totals && Number.isFinite(r.totals.paidUsd)) setPaid(r.totals.paidUsd) }).catch(() => undefined); return () => { on = false } }, [])

  // the browser's own chrome goes dark with the page, and comes back when the app opens
  useEffect(() => {
    const metas = [...document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]')]; const before = metas.map(m => m.content)
    metas.forEach(m => { m.content = '#0a0807' }); return () => { metas.forEach((m, i) => { m.content = before[i] || '' }) }
  }, [])

  const enter = useCallback((e?: { preventDefault(): void }) => {
    e?.preventDefault(); if (leaving) return
    if (calm()) { navigate(target); return }
    setLeaving(true); fire.current?.flare(1); window.setTimeout(() => navigate(target), 520)
  }, [leaving, navigate, target])
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key !== 'Enter' || e.metaKey || e.ctrlKey || e.altKey) return; const el = e.target as HTMLElement | null; if (el && (el.tagName === 'BUTTON' || el.tagName === 'A' || el.tagName === 'INPUT')) return; enter(e) }
    window.addEventListener('keydown', onKey); return () => window.removeEventListener('keydown', onKey)
  }, [enter])
  const warm = (on: boolean) => { if (!leaving) fire.current?.flare(on ? 0.26 : 0) }
  const hint = coarse ? t('Touch the coals') : t('Move over the coals')

  return <main ref={root} className={`hx-door${leaving ? ' leaving' : ''}${live ? ' lit' : ''}`} lang={lang === 'zh' ? 'zh-CN' : 'en'} data-intro>
    <header className="hx-door-top">
      <span className="hx-brand"><img src="/brand/ember-64.png" width={28} height={32} alt="" /><span>{config.siteName.toLowerCase()}</span></span>
      <nav aria-label={t('Primary')}><Link to="/how">{t('How it works')}</Link><Link to="/stats">{t('Stats')}</Link><Link to="/developers">{t('Developers')}</Link></nav>
      <div className="hx-lang" role="group" aria-label={t('Language')}>{LANGS.map((l, i) => <Fragment key={l.id}>{i ? <i aria-hidden="true">/</i> : null}<button type="button" aria-pressed={l.id === lang} onClick={() => setLang(l.id)}>{l.short}</button></Fragment>)}</div>
      <Link className="hx-door-app" to={target}>{t('Markets')}</Link>
    </header>
    <section className="hx-door-say">
      <h1>{t('Coins whose fees go somewhere.')}</h1>
      <p>{t('Ember is a launchpad on Solana. Every trade pays a small fee, and each coin decides where it goes: to its holders, to a burn, to a lottery, into sealed red packets. Chosen at launch, paid on chain every few minutes.')}</p>
      <div className="hx-door-go">
        <a className="hx-door-enter" href={target} onClick={enter} onMouseEnter={() => warm(true)} onMouseLeave={() => warm(false)} onFocus={() => warm(true)} onBlur={() => warm(false)} data-intro-enter>{t('Enter Ember')}</a>
        <Link className="hx-door-make" to="/launch">{t('Create a coin')}</Link>
        <small>{t('or press')} <kbd>Enter</kbd></small>
      </div>
      <div className="hx-door-now" aria-live="off">
        <b>{paid !== null ? dollars(shown) : ' '}</b>
        <span>{paid !== null ? t('paid out by coins on Ember so far') : ' '}</span>
        <em key={news?.id || 0} className={news ? 'hx-fresh' : ''}>{news ? <i aria-hidden="true" /> : null}{news ? feedText(whole(news)) : config.demo ? t('This is the demo: sample coins, sample numbers.') : ' '}</em>
      </div>
    </section>
    <div className="hx-door-fire">
      <div className="hx-fire-glow" aria-hidden="true" />
      <div className="hx-fire-still" aria-hidden="true" />
      <canvas ref={canvas} className="hx-fire-cv" role="img" aria-label={config.siteName} />
      <span className={`hx-door-hint${!moving || touched || leaving ? ' gone' : ''}`} aria-hidden="true">{hint}</span>
    </div>
    <canvas ref={sparks} className="hx-door-sparks" aria-hidden="true" />
    <div className="hx-door-flash" aria-hidden="true" />
  </main>
}
