/* ui.256 · FOUNDRY: the control room. No sidebar. A command rail on top (brand, search, chain, wallet), a row of stations
   (instrument switches with an LED for the live one), and the heat line: a 24-segment meter fed by the live feed, a tape of
   what just happened, and the plant's readouts. Phones keep the rail and the heat line; the stations move to a bottom dock. */
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Link, NavLink, useLocation } from 'react-router-dom'
import { t, useLang } from '../../lib/i18n'
import { config } from '../../lib/config'
import { useData, useNow, useTheme } from '../../lib/hooks'
import { price, usd } from '../../lib/format'
import { useFeed } from '../Feed'
import { Glyph } from '../redesign/Glyph'
import { Sheet } from '../ui'
import { Bell } from '../Council2'
import { XButton } from '../X'
import { ChainPill, COMMUNITY, EXPLORE, LangToggle, RESOURCES, SidebarContents, WalletButton, type NavItem } from '../Shell'

const STATIONS: NavItem[] = [...EXPLORE, ...COMMUNITY]
const SEGS = 24
const short4 = (a: string) => (a ? `${a.slice(0, 4)}…${a.slice(-4)}` : '')

/** The heat line. Heat = how much happened in the last ten minutes (24 events light every segment); the tape is the last dozen events. */
export function HeatLine({ compact = false }: { compact?: boolean }) {
  const events = useFeed(40); const now = useNow(5000); const { markets, totals } = useData()
  const recent = useMemo(() => events.filter(e => now / 1000 - e.at < 600), [events, now])
  const buys = recent.filter(e => e.kind === 'buy').length; const sells = recent.filter(e => e.kind === 'sell').length
  const lit = Math.min(SEGS, Math.round((recent.length / SEGS) * SEGS))
  const tape = events.slice(0, 12)
  const vol = markets.reduce((a, m) => a + (m.volume24hUsd || 0), 0); const grads = markets.filter(m => m.graduated).length
  return <div className={`fd-heat${compact ? ' compact' : ''}`} aria-label={t('Live activity')}>
    <div className="fd-meter" title={t('{n} events in the last 10 minutes · {b} buys · {s} sells', { n: recent.length, b: buys, s: sells })}><span>{t('Heat')}</span><i>{Array.from({ length: SEGS }, (_, i) => <b key={i} className={i < lit ? 'on' : ''} style={{ ['--i' as string]: i }} />)}</i></div>
    <div className="fd-tape" aria-hidden={tape.length === 0}>{tape.length ? <div className="fd-tape-track" style={{ ['--n' as string]: tape.length }}>{[...tape, ...tape].map((e, i) => <Link key={`${e.id}-${i}`} to={e.route} className={`fd-tick k-${e.kind}`}><em />{e.kind === 'buy' || e.kind === 'sell' ? <>{short4(e.wallet)} {e.kind === 'buy' ? t('bought') : t('sold')} <b>{usd(e.usd)}</b> {e.symbol}</> : <>{e.symbol}{e.usd > 0 ? <> · <b>{usd(e.usd)}</b></> : null}</>}</Link>)}</div> : <span className="fd-quiet">{t('Listening for trades and payouts')}</span>}</div>
    {!compact ? <div className="fd-readout"><span>{t('24h volume')}<b>{usd(vol)}</b></span><span>{t('Coins')}<b>{markets.length}</b></span><span>{t('Graduated')}<b>{grads}</b></span>{totals ? <span>{t('Paid out')}<b>{usd(totals.paidUsd)}</b></span> : null}</div> : null}
  </div>
}

/** ui.274: the stations never scroll off the edge. Every station is measured once per language (and again when the display face loads), and as many
 *  as the row can hold are shown in order; the rest fold into More. A resize re-divides them without re-measuring. */
function useFit(count: number, key: string) {
  const ref = useRef<HTMLDivElement>(null); const widths = useRef<number[]>([]); const [fit, setFit] = useState(count); const [gen, setGen] = useState(0)
  useEffect(() => { widths.current = []; setFit(count); setGen(g => g + 1) }, [count, key])
  useLayoutEffect(() => { const el = ref.current; if (!el) return; const kids = Array.from(el.children) as HTMLElement[]; if (kids.length === count && !widths.current.length) widths.current = kids.map(k => Math.ceil(k.getBoundingClientRect().width)) })
  useEffect(() => {
    const el = ref.current; if (!el) return
    const compute = () => { const w = widths.current; if (w.length !== count) return; const avail = el.getBoundingClientRect().width - 1; let used = 0, n = 0; for (; n < count && used + w[n] <= avail; n++) used += w[n]; setFit(n) }
    compute(); const ro = typeof ResizeObserver === 'function' ? new ResizeObserver(compute) : null; ro?.observe(el); window.addEventListener('resize', compute)
    return () => { ro?.disconnect(); window.removeEventListener('resize', compute) }
  }, [count, key, gen])
  useEffect(() => { let on = true; const fonts = (document as Document & { fonts?: { ready: Promise<unknown> } }).fonts; fonts?.ready.then(() => { if (on) { widths.current = []; setFit(count); setGen(g => g + 1) } }); return () => { on = false } }, [count])
  return { ref, fit }
}

function Station({ n }: { n: NavItem }) {
  return <NavLink to={n.to} className={({ isActive }) => `fd-station${isActive ? ' on' : ''}`}><i /><Glyph name={n.icon} size={14} /><span>{t(n.label)}</span>{n.badge ? <small>{n.badge}</small> : null}</NavLink>
}

export function FoundryHeader({ onSearch }: { onSearch: () => void }) {
  const [theme, toggle] = useTheme(); const [menu, setMenu] = useState(false); const loc = useLocation(); const [lang] = useLang()
  const { markets } = useData(); const ember = markets.find(m => m.symbol.toUpperCase() === 'EMBER')
  const { ref: stationsRef, fit } = useFit(STATIONS.length, lang); const folded = STATIONS.slice(fit)
  useEffect(() => { setMenu(false) }, [loc.pathname])
  return <><a href="#main-content" className="skip-link">{t('Skip to content')}</a>
    <header className="fd-rail">
      <div className="fd-row1">
        <button type="button" className="fd-menu" onClick={() => setMenu(true)} aria-label={t('Open menu')}><Glyph name="menu" /></button>
        <Link to="/markets" className="fd-brand" aria-label="Ember home"><img src="/brand/ember-64.png" width={30} height={34} alt="" /><span>{config.siteName.toLowerCase()}</span><em>{t('launchpad')}</em></Link>
        <button type="button" className="fd-search" onClick={onSearch} aria-label={t('Search coins and stocks')}><Glyph name="search" size={15} /><span>{t('Search coins, stocks, wallets…')}</span><kbd>/</kbd></button>
        <div className="fd-actions">
          <ChainPill />
          {ember ? <Link className="fd-ember" to={ember.route}><img src="/brand/ember-32.png" width={16} height={16} alt="" /><b>$EMBER</b><span>{price(ember.priceUsd)}</span></Link> : null}
          {config.demo ? <span className="fd-demo">{t('DEMO')}</span> : null}
          <XButton /><Bell /><LangToggle />
          <button type="button" className="theme-btn fd-theme" onClick={toggle} aria-label={theme === 'dark' ? t('Light mode') : t('Dark mode')} title={theme === 'dark' ? t('Light mode') : t('Dark mode')}><Glyph name={theme === 'dark' ? 'sun' : 'moon'} /></button>
          <WalletButton />
        </div>
      </div>
      <nav className="fd-row2" aria-label={t('Primary')}>
        <div className="fd-stations" ref={stationsRef}>{STATIONS.slice(0, fit).map(n => <Station key={n.to} n={n} />)}</div>
        <div className="fd-row2-right"><Link to="/launch" className="fd-launch"><Glyph name="plus" size={14} />{t('Create a coin')}</Link><div className="fd-more"><button type="button" aria-haspopup="true" className={folded.some(n => n.to === loc.pathname) ? 'on' : ''}>{t('More')}{folded.length ? <b>{folded.length}</b> : null}<Glyph name="chevron" size={12} /></button><div className="fd-more-menu">{folded.map(n => <NavLink key={n.to} to={n.to} className={({ isActive }) => `folded${isActive ? ' on' : ''}`}><Glyph name={n.icon} size={14} />{t(n.label)}{n.badge ? <small>{n.badge}</small> : null}</NavLink>)}{folded.length ? <span className="fd-more-sep" aria-hidden="true" /> : null}{RESOURCES.map(n => <Link key={n.to} to={n.to}><Glyph name={n.icon} size={14} />{t(n.label)}</Link>)}<Link to="/contact"><Glyph name="chat" size={14} />{t('Get in touch')}</Link></div></div></div>
      </nav>
      <HeatLine />
    </header>
    <Sheet open={menu} onClose={() => setMenu(false)} mode="side" title={t('Explore Ember')}><div className="mobile-sidebar"><SidebarContents mobile /></div></Sheet>
  </>
}

export function FoundryTabBar() {
  const tabs = ['/markets', '/cooking', '/launch', '/pairs', '/portfolio'] /* ui.332: Discover is gone; Cooking takes its slot */.map(p => [...STATIONS, { to: '/launch', label: 'Create', icon: 'plus' } as NavItem].find(n => n.to === p)!).filter(Boolean)
  return <nav className="fd-dock" aria-label={t('Mobile')}>{tabs.map(n => <NavLink key={n.to} to={n.to} className={({ isActive }) => `${isActive ? 'on ' : ''}${n.to === '/launch' ? 'create' : ''}`}><i /><Glyph name={n.icon} size={19} /><span>{t(n.label)}</span></NavLink>)}</nav>
}
