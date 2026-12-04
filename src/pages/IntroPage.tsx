// The entrance to the site: one screen, Ember only, one way in.
//
// The wordmark is a bed of coals (lib/emberBed.ts): it catches from the brand's dot when the page opens, it glows hotter where the pointer
// has just been, and it flares when you go in. Around it the page says what Ember is in two sentences, offers the one way in, and shows what
// the coins' fees are doing right now (the live feed, minus the trades). Nothing else is on this page, and nothing here links anywhere but
// the app. It is rendered outside the app's frame (no header, no tabs): see App.tsx.
//
// The page wears the look the site wears (lib/look.ts). In Foundry the word is the command rail's own mark, EMBER in the signage caps;
// in the classic workspace it is the lowercase wordmark in the condensed display cut. The type around it follows in styles/intro.css.
import '../styles/intro.css'
import { useCallback, useEffect, useRef, useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { api } from '../lib/api'
import { config } from '../lib/config'
import { LANGS, t, useLang } from '../lib/i18n'
import { useDocumentTitle } from '../lib/hooks'
import { isFoundry } from '../lib/look'
import { feedText, useFeed } from '../components/Feed'
import { startEmberBed, type EmberBed } from '../lib/emberBed'

const FOUNDRY = isFoundry()
const WORD = FOUNDRY ? 'EMBER.' : 'ember.'
const FONT = FOUNDRY ? '900 {px}px "Big Shoulders Display Variable", "Barlow", system-ui, sans-serif' : '800 condensed {px}px "Ember Display", "Bricolage Grotesque Variable", system-ui, sans-serif'
/** the face the letters are cut from, as the font loader wants it */
const FACE = FOUNDRY ? '900 120px "Big Shoulders Display Variable"' : '800 condensed 120px "Ember Display"'
/** Trades are not what this page is about: the line under the total only shows fees arriving somewhere. */
const NOT_NEWS = new Set(['buy', 'sell'])
const dollars = (v: number) => `$${Math.round(v).toLocaleString('en-US')}`

export default function IntroPage() {
  const [lang, setLang] = useLang(); const navigate = useNavigate(); const location = useLocation()
  useDocumentTitle(`${config.siteName} · ${t('Coins whose fees go somewhere.')}`)
  useEffect(() => { document.body.classList.add('intro-body'); return () => document.body.classList.remove('intro-body') }, []) /* the page behind a cover does not scroll (app.css) */
  const canvas = useRef<HTMLCanvasElement>(null); const glow = useRef<HTMLCanvasElement>(null); const sparks = useRef<HTMLCanvasElement>(null); const bed = useRef<EmberBed | null>(null)
  const [live, setLive] = useState(false); const [leaving, setLeaving] = useState(false); const [touched, setTouched] = useState(false); const [coarse, setCoarse] = useState(false)
  const [paid, setPaid] = useState<number | null>(null)
  const events = useFeed(30); const news = events.find(e => !NOT_NEWS.has(e.kind))
  const target = `/markets${location.search || ''}`

  // the coals
  useEffect(() => {
    const cv = canvas.current; if (!cv) return
    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false; setCoarse(window.matchMedia?.('(pointer: coarse)').matches ?? false)
    let made: EmberBed | null = null; let dead = false; let timer = 0
    // the word takes the height the words above it and the way in below it leave free: never more than its share of the screen, never so little that it stops being the page
    const room = () => {
      const vh = window.innerHeight; const share = vh * (window.innerWidth < 720 ? 0.3 : 0.5); const page = cv.closest<HTMLElement>('.intro'); if (!page) return share
      const cs = getComputedStyle(page); let used = (parseFloat(cs.paddingTop) || 0) + (parseFloat(cs.paddingBottom) || 0)
      for (const part of ['.intro-top', '.intro-say', '.intro-foot']) used += page.querySelector<HTMLElement>(part)?.offsetHeight || 0
      return Math.max(vh * 0.2, Math.min(share, vh - used))
    }
    const start = () => {
      if (dead || made) return
      made = startEmberBed({ canvas: cv, glow: glow.current, sparks: sparks.current, text: WORD, font: FONT, reduced, maxHeight: room }); bed.current = made
      if (made) { setLive(true); timer = window.setTimeout(() => made?.ignite(), reduced ? 0 : 380) }
    }
    // the letters are cut from the page's own display face: give it a moment to arrive so the mask is not drawn in a fallback font
    const fonts = document.fonts
    const face = fonts?.load ? Promise.race([fonts.load(FACE, WORD), new Promise(r => window.setTimeout(r, 2200))]) : Promise.resolve()
    void face.then(start, start); void fonts?.ready?.then(() => made?.resize())
    let rz = 0; const onResize = () => { window.clearTimeout(rz); rz = window.setTimeout(() => made?.resize(), 140) }
    window.addEventListener('resize', onResize)
    let last = { x: 0, y: 0, at: 0 }
    const onMove = (e: PointerEvent) => {
      if (!made) return; const r = cv.getBoundingClientRect(); const now = performance.now(); const dt = Math.max(8, now - last.at); const speed = Math.hypot(e.clientX - last.x, e.clientY - last.y) / dt
      last = { x: e.clientX, y: e.clientY, at: now }
      if (e.clientY < r.top - 160 || e.clientY > r.bottom + 160) return
      made.heat(e.clientX - r.left, e.clientY - r.top, Math.max(0.25, Math.min(1, speed / 1.4))); setTouched(true)
    }
    window.addEventListener('pointermove', onMove, { passive: true }); window.addEventListener('pointerdown', onMove, { passive: true })
    return () => { dead = true; window.clearTimeout(timer); window.clearTimeout(rz); window.removeEventListener('resize', onResize); window.removeEventListener('pointermove', onMove); window.removeEventListener('pointerdown', onMove); made?.stop(); bed.current = null }
  }, [])

  // the other language sets the words above in a different number of lines: the word takes up the room again
  useEffect(() => { const id = window.setTimeout(() => bed.current?.resize(), 80); return () => window.clearTimeout(id) }, [lang])

  // the one number: what coins on Ember have paid out so far
  useEffect(() => { let on = true; api.markets().then(r => { if (on && r.totals && Number.isFinite(r.totals.paidUsd)) setPaid(r.totals.paidUsd) }).catch(() => undefined); return () => { on = false } }, [])

  // the browser's own chrome goes dark with the page, and comes back when the app opens
  useEffect(() => {
    const metas = [...document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]')]; const before = metas.map(m => m.content)
    metas.forEach(m => { m.content = '#120d0a' }); return () => { metas.forEach((m, i) => { m.content = before[i] || '' }) }
  }, [])

  const enter = useCallback((e?: { preventDefault(): void }) => {
    e?.preventDefault(); if (leaving) return
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) { navigate(target); return }
    setLeaving(true); bed.current?.flare(1); window.setTimeout(() => navigate(target), 470)
  }, [leaving, navigate, target])
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key !== 'Enter' || e.metaKey || e.ctrlKey || e.altKey) return; const el = e.target as HTMLElement | null; if (el && (el.tagName === 'BUTTON' || el.tagName === 'A' || el.tagName === 'INPUT')) return; enter(e) }
    window.addEventListener('keydown', onKey); return () => window.removeEventListener('keydown', onKey)
  }, [enter])
  const warm = (on: boolean) => { if (!leaving) bed.current?.flare(on ? 0.24 : 0) }
  const hint = coarse ? t('Touch the coals') : t('Move over the coals')

  return <main className={`intro${leaving ? ' leaving' : ''}`} lang={lang === 'zh' ? 'zh-CN' : 'en'} data-intro>
    <div className="intro-top" role="group" aria-label={t('Language')}><img src="/brand/ember-64.png" width={30} height={34} alt="" />{LANGS.map(l => <button key={l.id} type="button" aria-pressed={lang === l.id} onClick={() => setLang(l.id)}>{l.label}</button>)}</div>
    <div className="intro-say">
      <h1>{t('Coins whose fees go somewhere.')}</h1>
      <div className="intro-about">
        <p>{t('Ember is a launchpad on Solana. Every trade pays a small fee, and each coin decides where it goes: to its holders, to a burn, to a lottery, into sealed red packets. Chosen at launch, paid on chain every few minutes.')}</p>
        {/* on a wide screen the invitation is the last line beside the headline; its line is kept from the start so nothing moves when the coals catch */}
        <span className={`intro-hint${!live || touched || leaving ? ' gone' : ''}`} aria-hidden="true">{hint}</span>
      </div>
    </div>
    <div className={`intro-bed${live ? ' live' : ''}`}>
      <canvas ref={glow} className="glow" aria-hidden="true" />
      <canvas ref={canvas} className="bed" role="img" aria-label={config.siteName} />
      <p className="intro-word" aria-hidden="true">{WORD}</p>
      {live ? <span className={`intro-hint${touched || leaving ? ' gone' : ''}`} aria-hidden="true">{hint}</span> : null}
    </div>
    <div className="intro-foot">
      <div className="intro-go">
        <a className="intro-enter" href={target} onClick={enter} onMouseEnter={() => warm(true)} onMouseLeave={() => warm(false)} onFocus={() => warm(true)} onBlur={() => warm(false)} data-intro-enter>{t('Enter Ember')}</a>
        <small>{t('or press')} <kbd>Enter</kbd></small>
      </div>
      <div className="intro-now" aria-live="off">
        <b>{paid !== null ? t('{v} paid out by coins on Ember so far', { v: dollars(paid) }) : ' '}</b>
        <span key={news?.id || 0} className={news ? 'fresh' : ''}>{news ? feedText(news) : config.demo ? t('This is the demo: sample coins, sample numbers.') : ' '}</span>
      </div>
    </div>
    <canvas ref={sparks} className="intro-sparks" aria-hidden="true" />
    <div className="intro-flash" aria-hidden="true" />
  </main>
}
