/* HEARTH: the fire itself. The chrome is one glass bar (the mark, the places in a row with the rest under More, search, the way to
   create a coin, language, theme, wallet) and under it the live line: what was just bought, sold, paid out and burned, as it happens.
   Behind every page a few sparks lift off coals that are below the screen (lib/hearthSparks.ts), more of them when a buy lands. Phones
   keep the bar and the live line; the places move to a dock. Pages, routes and data are the same under every look. */
import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Link, NavLink, useLocation } from 'react-router-dom'
import { LANGS, t, useLang } from '../../lib/i18n'
import { config } from '../../lib/config'
import { useData, useNow, useTheme } from '../../lib/hooks'
import { ago, price, usd } from '../../lib/format'
import type { FeedEvent } from '../../lib/api'
import { tickOf, whole } from '../../lib/hearth'
import { feedText, useFeed } from '../Feed'
import { Hold } from './Hold'
import { Glyph } from '../redesign/Glyph'
import { Avatar, Sheet } from '../ui'
import { Bell } from '../Council2'
import { XButton } from '../X'
import { ChainPill, COMMUNITY, EXPLORE, RESOURCES, SidebarContents, WalletButton, type NavItem } from '../Shell'
import { startSparks, type Sparks } from '../../lib/hearthSparks'

const PLACES: NavItem[] = [...EXPLORE, ...COMMUNITY]
/** One event on the tape (lib/hearth.ts decides what it is). A trade, a burn, a launch, a graduation and a payout: the coin's face, a word,
 *  the money, the ticker. Anything else: the feed's own sentence, with the coin's face when there is a coin. `copy` is the second run of
 *  the tape, which only closes the loop of the scroll: it is not read out and not tabbed through. */
function Tick({ e, fresh, copy }: { e: FeedEvent; fresh: boolean; copy: boolean }) {
  const { marketOf } = useData(); const k = tickOf(e); if (!k) return null
  const said = String(feedText(whole(e)) || '').trim()
  if (k.tone === 'say' && !said) return null
  return <Link to={k.route} title={said || undefined} aria-hidden={copy ? true : undefined} tabIndex={copy ? -1 : undefined} className={`hx-tick k-${k.tone}${fresh ? ' hx-fresh' : ''}`}>
    {k.symbol ? <Avatar name={k.symbol} image={marketOf(e.mint || e.pool)?.image} size={18} /> : <i className="hx-tick-dot" aria-hidden="true" />}
    {k.tone === 'say' ? <span className="hx-tick-say">{said}</span> : <><em>{t(k.word)}</em>{k.usd > 0 ? <b>{usd(k.usd)}</b> : null}<span>{k.symbol}</span></>}
    {typeof e.at === 'number' && Number.isFinite(e.at) ? <small>{ago(e.at)}</small> : null}
  </Link>
}
/** Does the tape have more to show than fits? Only then does it scroll (and carry a second copy of itself to close the loop). A quiet
 *  feed, two events on a wide screen, stands still at the start of the line. Measured, and measured again when the line is resized. */
function useLoop(count: number, stamp: unknown) {
  const box = useRef<HTMLDivElement>(null); const [loop, setLoop] = useState(false)
  useLayoutEffect(() => {
    const el = box.current; if (!el) return
    // the width of one run of the tape, counted the same way whether one run or two are drawn (so the answer cannot flip back and forth)
    const measure = () => { const track = el.querySelector<HTMLElement>(':scope > .hx-tape-track'); if (!track) { setLoop(false); return } const kids = Array.from(track.children) as HTMLElement[]; const n = loop ? Math.floor(kids.length / 2) : kids.length; let once = 8 * Math.max(0, n - 1); for (let i = 0; i < n; i++) once += kids[i]!.getBoundingClientRect().width; const next = once > el.clientWidth - 76 /* the line fades out at both ends */; setLoop(v => (v === next ? v : next)) }
    measure(); const ro = typeof ResizeObserver === 'function' ? new ResizeObserver(measure) : null; ro?.observe(el); return () => ro?.disconnect()
  }, [count, stamp, loop])
  return { box, loop }
}

/** The live line: a pulse, what traded today, and the last events passing by. A line that just arrived catches light once. */
export function LiveLine({ events }: { events: FeedEvent[] }) {
  const { markets } = useData(); useNow(20_000) /* the ages on the line keep moving */
  const vol = useMemo(() => markets.reduce((a, m) => a + (Number.isFinite(m.volume24hUsd) ? (m.volume24hUsd as number) : 0), 0), [markets]); const ember = markets.find(m => typeof m.symbol === 'string' && m.symbol.toUpperCase() === 'EMBER')
  // what can be shown: an event that is one, and (for an event told in its own sentence) has a sentence
  const tape = useMemo(() => events.filter(e => { const k = tickOf(e); return k && (k.tone !== 'say' || (typeof e.text === 'string' && e.text.trim() !== '')) }).slice(0, 14), [events]); const newest = tape[0]?.id || 0
  const { box, loop } = useLoop(tape.length, newest)
  return <div className="hx-live" aria-label={t('Live activity')}>
    <div className="hx-live-head"><i className="hx-pulse" aria-hidden="true" /><b>{t('Live')}</b>{vol > 0 ? <span>{t('{v} traded, 24h', { v: usd(vol) })}</span> : null}</div>
    <div className="hx-tape" ref={box} aria-hidden={tape.length === 0}>{tape.length ? <div className={`hx-tape-track${loop ? '' : ' hx-still'}`} style={{ ['--n' as string]: tape.length }}>{(loop ? [...tape, ...tape] : tape).map((e, i) => <Hold key={`${e.id ?? 'e'}-${i}`} name="an event on the live line"><Tick e={e} fresh={e.id === newest && i < tape.length} copy={i >= tape.length} /></Hold>)}</div> : <span className="hx-quiet">{t('Listening for trades and payouts')}</span>}</div>
    <div className="hx-live-tail">{ember ? <Link className="hx-ember" to={ember.route}><img src="/brand/ember-32.png" width={15} height={15} alt="" /><b>$EMBER</b><span>{price(ember.priceUsd)}</span></Link> : null}<ChainPill /></div>
  </div>
}

/** The places never run off the bar. Each is measured once per language (and again when the display face loads), as many as fit are shown in
 *  order, and the rest fold into More. A resize divides them again without measuring. */
function useFit(count: number, key: string) {
  const ref = useRef<HTMLElement>(null); const widths = useRef<number[]>([]); const [fit, setFit] = useState(count); const [gen, setGen] = useState(0)
  useEffect(() => { widths.current = []; setFit(count); setGen(g => g + 1) }, [count, key])
  const places = (el: HTMLElement) => Array.from(el.querySelectorAll<HTMLElement>(':scope > .hx-place'))
  useLayoutEffect(() => { const el = ref.current; if (!el) return; const kids = places(el); if (kids.length === count && !widths.current.length) widths.current = kids.map(k => Math.ceil(k.getBoundingClientRect().width) + 1) })
  useEffect(() => {
    const el = ref.current; if (!el) return
    const compute = () => { const w = widths.current; if (w.length !== count) return; const more = el.querySelector<HTMLElement>(':scope > .hx-more')?.getBoundingClientRect().width || 0; const avail = el.getBoundingClientRect().width - more - 6; let used = 0, n = 0; for (; n < count && used + w[n]! <= avail; n++) used += w[n]!; setFit(n) }
    compute(); const ro = typeof ResizeObserver === 'function' ? new ResizeObserver(compute) : null; ro?.observe(el); window.addEventListener('resize', compute)
    return () => { ro?.disconnect(); window.removeEventListener('resize', compute) }
  }, [count, key, gen])
  useEffect(() => { let on = true; const fonts = (document as Document & { fonts?: { ready: Promise<unknown> } }).fonts; fonts?.ready.then(() => { if (on) { widths.current = []; setFit(count); setGen(g => g + 1) } }); return () => { on = false } }, [count])
  return { ref, fit }
}

function Place({ n, folded = false }: { n: NavItem; folded?: boolean }) {
  const inner = <>{folded ? <Glyph name={n.icon} size={15} /> : null}<span>{t(n.label)}</span>{n.badge ? <small>{n.badge}</small> : null}</>
  return <NavLink to={n.to} className={({ isActive }) => `hx-place${isActive ? ' on' : ''}`}>{inner}</NavLink>
}

/** Both languages are on the bar; the one in use is lit. */
function LangPair() {
  const [lang, setLang] = useLang()
  return <div className="hx-lang" role="group" aria-label={t('Language')}>{LANGS.map((l, i) => <Fragment key={l.id}>{i ? <i aria-hidden="true">/</i> : null}<button type="button" aria-pressed={l.id === lang} onClick={() => setLang(l.id)}>{l.short}</button></Fragment>)}</div>
}

export function HearthHeader({ onSearch }: { onSearch: () => void }) {
  const [theme, toggle] = useTheme(); const [menu, setMenu] = useState(false); const [more, setMore] = useState(false); const loc = useLocation(); const [lang] = useLang()
  const { ref: placesRef, fit } = useFit(PLACES.length, lang); const folded = PLACES.slice(fit); const moreRef = useRef<HTMLDivElement>(null)
  const events = useFeed(40); const air = useRef<HTMLCanvasElement>(null); const sparks = useRef<Sparks | null>(null); const seen = useRef(0)
  useEffect(() => { setMenu(false); setMore(false) }, [loc.pathname])
  // the browser's own chrome takes the room's colour (index.html carries the other looks' two colours)
  useEffect(() => { const metas = [...document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]')]; const before = metas.map(m => m.content); metas.forEach(m => { m.content = theme === 'dark' ? '#0C0A09' : '#F4EFE8' }); return () => { metas.forEach((m, i) => { m.content = before[i] || '' }) } }, [theme])
  useEffect(() => { if (!more) return; const out = (e: Event) => { if (!moreRef.current?.contains(e.target as Node)) setMore(false) }; const key = (e: KeyboardEvent) => { if (e.key === 'Escape') setMore(false) }; document.addEventListener('pointerdown', out); document.addEventListener('keydown', key); return () => { document.removeEventListener('pointerdown', out); document.removeEventListener('keydown', key) } }, [more])
  // the air of the room: sparks at rest, and a few more for every buy that lands
  useEffect(() => { const cv = air.current; if (!cv) return; let s: Sparks | null = null; try { s = startSparks(cv) } catch (err) { console.error('[Ember UI] the sparks could not start', err) } sparks.current = s; return () => { s?.stop(); sparks.current = null } }, [])
  useEffect(() => { const top = events[0]; if (!top || !Number.isFinite(top.id)) return; if (seen.current && top.id > seen.current && top.kind === 'buy') sparks.current?.lift(top.usd >= 500 ? 9 : top.usd >= 50 ? 6 : 3, 0.12 + Math.random() * 0.76); seen.current = Math.max(seen.current, top.id) }, [events])
  return <><a href="#main-content" className="skip-link">{t('Skip to content')}</a>
    <canvas ref={air} className="hx-air" aria-hidden="true" />
    <header className="hx-bar">
      <div className="hx-bar-in">
        <button type="button" className="hx-icon hx-menu" onClick={() => setMenu(true)} aria-label={t('Open menu')}><Glyph name="menu" /></button>
        <Link to="/markets" className="hx-brand" aria-label="Ember home"><img src="/brand/ember-64.png" width={26} height={30} alt="" /><span>{config.siteName.toLowerCase()}</span></Link>
        {config.demo ? <span className="hx-demo">{t('DEMO')}</span> : null}
        <nav className="hx-nav" aria-label={t('Primary')} ref={placesRef}>
          {PLACES.slice(0, fit).map(n => <Place key={n.to} n={n} />)}
          <div className={`hx-more${more ? ' open' : ''}`} ref={moreRef}>
            <button type="button" aria-haspopup="true" aria-expanded={more} className={folded.some(n => n.to === loc.pathname) ? 'on' : ''} onClick={() => setMore(o => !o)}>{t('More')}<Glyph name="down" size={13} /></button>
            {more ? <div className="hx-more-menu">{folded.map(n => <Place key={n.to} n={n} folded />)}{folded.length ? <span className="hx-more-sep" aria-hidden="true" /> : null}{RESOURCES.map(n => <Place key={n.to} n={n} folded />)}<Link to="/contact" className="hx-place"><Glyph name="chat" size={15} /><span>{t('Get in touch')}</span></Link></div> : null}
          </div>
        </nav>
        <div className="hx-actions">
          <button type="button" className="hx-search" onClick={onSearch} aria-label={t('Search coins and stocks')}><Glyph name="search" size={16} /><span>{t('Search coins, stocks, wallets…')}</span><kbd>/</kbd></button>
          <Link to="/launch" className="hx-create"><Glyph name="plus" size={15} /><span>{t('Create a coin')}</span></Link>
          <LangPair />
          <button type="button" className="hx-icon hx-theme" onClick={toggle} aria-label={theme === 'dark' ? t('Light mode') : t('Dark mode')} title={theme === 'dark' ? t('Light mode') : t('Dark mode')}><Glyph name={theme === 'dark' ? 'sun' : 'moon'} size={17} /></button>
          <XButton /><Bell />
          <WalletButton />
        </div>
      </div>
    </header>
    {/* the line is drawn from the live feed: if an event ever breaks it, the line goes quiet and the bar and the page stay (it tries again on the next event) */}
    <Hold name="the live line" again={events[0]?.id}><LiveLine events={events} /></Hold>
    <Sheet open={menu} onClose={() => setMenu(false)} mode="side" title={t('Explore Ember')}><div className="mobile-sidebar"><SidebarContents mobile /></div></Sheet>
  </>
}

export function HearthTabBar() {
  const tabs = ['/markets', '/cooking', '/launch', '/pairs', '/portfolio'].map(p => [...PLACES, { to: '/launch', label: 'Create', icon: 'plus' } as NavItem].find(n => n.to === p)!).filter(Boolean)
  return <nav className="hx-dock" aria-label={t('Mobile')}>{tabs.map(n => <NavLink key={n.to} to={n.to} className={({ isActive }) => `${isActive ? 'on ' : ''}${n.to === '/launch' ? 'hx-make' : ''}`}><i><Glyph name={n.icon} size={n.to === '/launch' ? 20 : 19} /></i><span>{t(n.label)}</span></NavLink>)}</nav>
}
