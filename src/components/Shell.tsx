import { useEffect, useMemo, useState } from 'react'
import { t, useLang, LANGS } from '../lib/i18n'
import { Link, NavLink, useLocation, useNavigate } from 'react-router-dom'
import { config } from '../lib/config'
import { useData, useTheme } from '../lib/hooks'
import { price, usd } from '../lib/format'
import { WalletButton } from '../solana/WalletButton'
import { CHAINS } from '../lib/chain'
export { WalletButton }
import { Avatar, Icon, ModeTag, PairTag, QuoteAvatar, Sheet, pairShown } from './ui'
import { Bell } from './Council2'
import { XButton } from './X'
import { CookieNotice } from '../pages/LegalPage'
import { Brand } from './redesign/Brand'
import { Glyph, type GlyphName } from './redesign/Glyph'

export type NavItem = { to: string; label: string; icon: GlyphName; badge?: string }
export const EXPLORE: NavItem[] = [
  { to: '/markets', label: 'Markets', icon: 'chart' },
  { to: '/cooking', label: 'Cooking', icon: 'flame' },
  { to: '/pairs', label: 'Stock pairs', icon: 'grid', badge: 'NEW' },
  { to: '/parity', label: 'Parity', icon: 'scale', badge: 'NEW' }, /* ⚖️ every tokenized stock on Solana against its share (Coingecko's pools, the token's multiplier on chain) */
  { to: '/basis', label: 'Basis', icon: 'ruler', badge: 'NEW' }, /* 📐 every Phoenix perp against its index: funding, the cost of a size, the liquidation price in days of movement, the guarded open */
  { to: '/curated', label: 'Curated', icon: 'medal' },
  { to: '/ghost', label: 'Ghost', icon: 'ghost', badge: 'NEW' },
  { to: '/poly', label: 'POLY', icon: 'spark', badge: 'SI' }, /* 🔵 ui.330: POLY = SI. One tab: the Super Intelligence of Ember (chat, drafts) and her Polymarket desk; METSUMI's /si tab folded into it */
]
/* ui.274: Council and Arena left the tabs (they live under More and in the Resources grid); Campfire lost its NEW badge; the vault sits last so it is the first to fold into More when the row is tight */
export const COMMUNITY: NavItem[] = [
  { to: '/portfolio', label: 'Portfolio', icon: 'wallet' },
  { to: '/forum', label: 'Campfire', icon: 'chat' },
  { to: '/vault', label: 'Fee vault', icon: 'vault' },
]
export const RESOURCES: NavItem[] = [
  { to: '/how', label: 'How it works', icon: 'book' },
  { to: '/meteora', label: 'Meteora × Ember', icon: 'spark' },
  { to: '/developers', label: 'Developers', icon: 'code' },
  { to: '/w', label: 'Payout lookup', icon: 'search' },
  { to: '/council', label: 'Council', icon: 'users' },
  { to: '/arena', label: 'Arena', icon: 'activity' },
]
export function Logo({ small }: { small?: boolean }) { return <Brand small={small} /> }

/* ui.203: compact, card-style nav. Icons sit in small tinted chips (ember gradient when active), and `grid` renders a group as a
   2-column mini-grid of link cards, so the whole sidebar fits a laptop screen with no scrolling. */
function NavGroup({ label, items, grid = false }: { label: string; items: NavItem[]; grid?: boolean }) {
  return <div className={`side-group${grid ? ' side-grid-group' : ''}`}><div className="side-label">{t(label)}</div><div className={grid ? 'side-grid' : 'side-list'}>{items.map(n => <NavLink key={n.to} to={n.to} className={({ isActive }) => `side-link${isActive ? ' active' : ''}`}><i className="side-ic"><Glyph name={n.icon} size={grid ? 13 : 15} /></i><span>{t(n.label)}</span>{n.badge && <small>{n.badge}</small>}</NavLink>)}</div></div>
}
export function SidebarContents({ mobile = false }: { mobile?: boolean }) {
  const { error, loading } = useData()
  return <><div className="side-top"><Brand /><span className="side-edition">LAUNCHPAD</span></div>
    {mobile ? <div className="mobile-chain"><ChainCard error={Boolean(error)} loading={loading} /></div> : null} {/* ui.155: the network card on phones lives at the top of the drawer (the desktop card at the bottom is hidden there) */}
    <Link to="/launch" className="btn btn-cta side-launch"><Glyph name="plus" />{t('Create a coin')}<span>↗</span></Link>
    <nav className="side-navigation" aria-label={t('Primary')}><NavGroup label="Explore" items={EXPLORE} /><NavGroup label="Your ecosystem" items={COMMUNITY} /><NavGroup label="Resources" items={RESOURCES} grid /></nav>
    <div className="side-bottom"><ChainCard error={Boolean(error)} loading={loading} /><div className="sidebar-foot"><a href="https://x.com/embercurve" target="_blank" rel="noreferrer" aria-label="Ember on X">𝕏</a><Link to="/contact">{t('Get in touch')} <Glyph name="upRight" size={12} /></Link><span>v1.37</span></div></div>
  </>
}
/** The network card: Solana, Meteora DBC → DAMM v2, and whether the API is answering. (It was the chain switch until ui.332; the site is one chain now.) */
export function ChainCard({ error, loading }: { error: boolean; loading: boolean }) {
  const c = CHAINS.solana
  const status = config.demo ? t('Demo environment') : error ? t('Connection interrupted') : loading ? t('Connecting…') : !config.configured ? t('API not configured') : t('Mainnet network')
  return <div className="network-card chain-solana"><div><img src={c.icon} width={24} height={24} alt="" /><span><b>{c.name}</b><small>{status}</small></span><i className={error ? 'network-error' : ''} /></div>
    <span>Meteora DBC <Glyph name="arrow" size={12} /> DAMM v2</span></div>
}
/** The chain pill in the top bar (ui.155): Solana, a quiet badge that opens the network's explorer. */
export function ChainPill() {
  const c = CHAINS.solana
  return <a className="chain-pill chain-solana" href={c.explorer} target="_blank" rel="noreferrer" title={`${c.name} · ${c.engine}`} aria-label={`${c.name} · ${c.engine}`}><img src={c.icon} width={16} height={16} alt="" /><span>{c.short}</span></a>
}
export function Header({ onSearch }: { onSearch: () => void }) {
  const [theme, toggle] = useTheme(); const [menu, setMenu] = useState(false); const loc = useLocation()
  const { markets } = useData(); const ember = markets.find(m => m.symbol.toUpperCase() === 'EMBER')
  const title = [...EXPLORE, ...COMMUNITY, ...RESOURCES, { to: '/launch', label: 'Launch studio' }].find(n => n.to === loc.pathname)?.label || (loc.pathname.startsWith('/t/') || loc.pathname.startsWith('/solana/token/') ? 'Trading terminal' : loc.pathname.startsWith('/forum') ? 'Campfire' : 'Ember')
  useEffect(() => { setMenu(false) }, [loc.pathname])
  return <><a href="#main-content" className="skip-link">{t('Skip to content')}</a>
    <aside className="ember-sidebar"><SidebarContents /></aside>
    <header className="ember-topbar"><div className="topbar-left"><button type="button" className="utility-button mobile-menu" onClick={() => setMenu(true)} aria-label={t('Open menu')}><Glyph name="menu" /></button><div className="mobile-brand"><Brand small /></div><div className="breadcrumb"><span>{t('Workspace')}</span><Glyph name="chevron" size={12} /><b>{t(title)}</b></div></div>
      <button type="button" className="global-search" onClick={onSearch} aria-label={t('Search coins and stocks')}><Glyph name="search" size={16} /><span>{t('Search coins, stocks, wallets…')}</span><kbd>/</kbd></button>
      <div className="topbar-actions"><ChainPill />{ember ? <Link className="ember-price" to={ember.route}><img src="/brand/ember-32.png" width={18} height={18} alt="" /><b>$EMBER</b><span>{price(ember.priceUsd)}</span></Link> : null}{config.demo ? <span className="demo-label">{t('DEMO')}</span> : null}<XButton /><Bell /><LangToggle /><button type="button" className="utility-button theme-switch" onClick={toggle} aria-label={theme === 'dark' ? t('Light mode') : t('Dark mode')} title={theme === 'dark' ? t('Light mode') : t('Dark mode')}><Glyph name={theme === 'dark' ? 'sun' : 'moon'} /></button><WalletButton /></div>
    </header>
    <Sheet open={menu} onClose={() => setMenu(false)} mode="side" title={t('Explore Ember')}><div className="mobile-sidebar"><SidebarContents mobile /></div></Sheet>
  </>
}
export function TabBar() {
  const navigation: NavItem[] = [...EXPLORE, ...COMMUNITY, { to: '/launch', label: 'Create', icon: 'plus' }]
  const tabs = ['/markets', '/cooking', '/launch', '/pairs', '/portfolio'].map(path => navigation.find(item => item.to === path)!).filter(Boolean)
  return <nav className="ember-mobile-tabs" aria-label={t('Mobile')}>{tabs.map(n => <NavLink key={n.to} to={n.to} className={({ isActive }) => `${isActive ? 'active ' : ''}${n.to === '/launch' ? 'create-tab' : ''}`}><i><Glyph name={n.icon} size={20} /></i><span>{t(n.label)}</span></NavLink>)}</nav>
}
export function Footer() {
  return <><footer className="ember-footer"><div><Brand small /><p>{t('A spark for every idea.')}</p></div><div className="footer-links"><Link to="/how">{t('How it works')}</Link><Link to="/developers">{t('Developers')}</Link><Link to="/privacy">{t('Privacy')}</Link><Link to="/terms">{t('Terms')}</Link><Link to="/contact">{t('Contact')}</Link></div><span className="footer-network"><img src="/quote-logos/sol.svg" width={14} height={14} alt="" />{t('Built on Solana')}<span>·</span>Meteora</span><p className="footer-risk">{t('Token markets are volatile. Pairing with a tokenized stock does not confer ownership of the underlying company. Do your own research.')}</p></footer><CookieNotice /></>
}

/** Global search palette: coins + pair stocks. Opens with "/" on desktop. */
export function SearchPalette({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { markets, quotes } = useData(); const [q, setQ] = useState(''); const nav = useNavigate()
  useEffect(() => { if (open) setQ('') }, [open])
  const addr = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(q.trim()) ? q.trim() : ''
  const hits = useMemo(() => {
    const s = q.trim().toLowerCase(); if (!s) return { coins: markets.slice(0, 6), stocks: [] as typeof quotes }
    return { coins: markets.filter(m => `${m.name} ${m.symbol} ${m.quoteTicker}`.toLowerCase().includes(s)).slice(0, 8), stocks: quotes.filter(x => x.group !== 'base' && `${x.ticker} ${x.name} ${x.underlying || ''}`.toLowerCase().includes(s)).slice(0, 6) }
  }, [q, markets, quotes])
  return <Sheet open={open} onClose={onClose} mode="center" title={t('Search')}>
    <div className="pairsearch">{Icon.search()}<input autoFocus placeholder={t('Coin, ticker, stock, or paste a wallet')} value={q} onChange={e => setQ(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') { if (addr) { nav(`/w/${addr}`); onClose() } else if (hits.coins[0]) { nav(hits.coins[0].route); onClose() } } }} /></div>
    {addr && !markets.some(m => m.mint === addr || m.pool === addr) ? <Link to={`/w/${addr}`} className="pairrow on" onClick={onClose} style={{ marginBottom: 10 }}><span className="av" style={{ width: 34, height: 34 }}>👛</span><span className="who"><b>{t('Check payouts for this wallet')}</b><small>{addr.slice(0, 6)}…{addr.slice(-6)} · {t('every reward it received from Ember coins')}</small></span><span className="px" style={{ color: 'var(--coral)' }}>{t('Open →')}</span></Link> : null}
    {hits.coins.length ? <div className="pairlist" style={{ marginBottom: 12 }}>{hits.coins.map(m => <Link key={m.pool} to={m.route} className="pairrow" onClick={onClose}><Avatar name={m.symbol} image={m.image} size={34} /><span><b>{m.name} <span className="muted" style={{ fontWeight: 500 }}>{m.symbol}</span></b><small><PairTag {...pairShown(m)} small /> <ModeTag mode={m.mode} holdersBps={m.holdersBps} small /></small></span><span className="px">{usd(m.marketCapUsd)}<small className="muted">{t('mcap')}</small></span></Link>)}</div> : null}
    {hits.stocks.length ? <><div className="muted" style={{ fontSize: 12, fontWeight: 600, margin: '4px 0 8px' }}>{t('Launch a coin paired with')}</div><div className="pairlist">{hits.stocks.map(s => <Link key={s.mint} to={`/launch?pair=${s.mint}`} className="pairrow" onClick={onClose}><QuoteAvatar ticker={s.ticker} icon={s.icon} override={s.iconOverride} size={34} /><span><b>{s.ticker}</b><small>{s.name} · {s.provider}</small></span><span className="px">{usd(s.usdPrice, { compact: false })}<small className="muted">{s.underlying}</small></span></Link>)}</div></> : null}
    {!hits.coins.length && !hits.stocks.length && !addr ? <div className="empty"><b>{t('Nothing found')}</b>{t('Try a ticker like NVDAx or a coin name, or paste a wallet address.')}</div> : null}
  </Sheet>
}

/** EN / 中文 switch. Re-keys the whole app on change so every string re-renders. */
export function LangToggle({ wide = false }: { wide?: boolean }) {
  const [lang, setLang] = useLang(); const next = LANGS.find(l => l.id !== lang) || LANGS[0]
  return wide ? <div className="lang-row">{LANGS.map(l => <button key={l.id} type="button" className={`chip-sm ${l.id === lang ? 'on' : ''}`} onClick={() => setLang(l.id)}>{l.label}</button>)}</div>
    : <button type="button" className="theme-btn lang-btn" onClick={() => setLang(next.id)} aria-label={t('Language')} title={t('Language')}>{next.short}</button>
}
