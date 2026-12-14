import { ErrorBoundary } from './components/ErrorBoundary'
import { lazy, Suspense, useEffect, useState } from 'react'
import { BrowserRouter, Navigate, Route, Routes, useLocation } from 'react-router-dom'
import { Footer, Header as ClassicHeader, SearchPalette, TabBar as ClassicTabBar } from './components/Shell'
import { FoundryHeader, FoundryTabBar } from './components/look/FoundryShell'
import { HearthHeader, HearthTabBar } from './components/look/HearthShell'
import { isClassic, isHearth } from './lib/look'
/* The Hearth chrome is the site's. Foundry (ui.256) and the classic workspace stay reachable with ?look=foundry and ?look=classic for side-by-side checks; pages, routes and data are the same under all three. */
const Header = isHearth() ? HearthHeader : isClassic() ? ClassicHeader : FoundryHeader
const TabBar = isHearth() ? HearthTabBar : isClassic() ? ClassicTabBar : FoundryTabBar
import { Toasts } from './components/ui'
import { t, useLang } from './lib/i18n'
import { DataContext, ToastContext, useDataProvider, useToastProvider } from './lib/hooks'
import IntroPage from './pages/IntroPage'
import HearthDoor from './components/look/HearthDoor'
import { config } from './lib/config'
const PairsPage = lazy(() => import('./pages/PairsPage'))
const MarketsPage = lazy(() => import('./pages/MarketsPage'))
const TokenPage = lazy(() => import('./pages/TokenPage'))
const LaunchPage = lazy(() => import('./pages/LaunchPage'))
const CookingPage = lazy(() => import('./pages/CookingPage'))
const CuratedPage = lazy(() => import('./pages/CuratedPage'))
const FomoPage = lazy(() => import('./pages/FomoPage'))
const GhostPage = lazy(() => import('./pages/GhostPage')) /* 👻 ui.187 */
const AdminFomoPage = lazy(() => import('./pages/AdminFomoPage'))
const PortfolioPage = lazy(() => import('./pages/PortfolioPage'))
const HowPage = lazy(() => import('./pages/HowPage'))
const VaultPage = lazy(() => import('./pages/VaultPage'))
const WalletPage = lazy(() => import('./pages/WalletPage'))
const MeteoraPage = lazy(() => import('./pages/MeteoraPage'))
const ModuleStatsPage = lazy(() => import('./pages/ModuleStatsPage')) /* 📊 ui.281: /stats, no nav tab */
const PartnersPage = lazy(() => import('./pages/PartnersPage')) /* 🤝 ui.283: /partners, the collaboration guide, no nav tab */
const PolyPage = lazy(() => import('./pages/PolyPage')) /* 🔵 ui.284 desk → ui.330: POLY, the Super Intelligence of Ember (Talk + Desk) */
const ArenaPage = lazy(() => import('./pages/ArenaPage'))
const CouncilPage = lazy(() => import('./pages/CouncilPage'))
const DevelopersPage = lazy(() => import('./pages/DevelopersPage'))
const PaidPage = lazy(() => import('./pages/PaidPage'))
const PrivacyPage = lazy(() => import('./pages/LegalPage').then(m => ({ default: m.PrivacyPage })))
const TermsPage = lazy(() => import('./pages/LegalPage').then(m => ({ default: m.TermsPage })))
const ContactPage = lazy(() => import('./pages/LegalPage').then(m => ({ default: m.ContactPage })))
const AdminLogosPage = lazy(() => import('./pages/AdminLogosPage'))
const AdminBasketPage = lazy(() => import('./pages/AdminBasketPage'))
const AdminXMoneyPage = lazy(() => import('./pages/AdminXMoneyPage'))
const AdminListingsPage = lazy(() => import('./pages/AdminListingsPage')) /* 🏷️ ui.276 */
const XMoneyPage = lazy(() => import('./pages/XMoneyPage'))
const ForumPage = lazy(() => import('./pages/ForumPage'))
const ParityPage = lazy(() => import('./pages/ParityPage')) /* ⚖️ Parity: every tokenized stock on Solana against its share (Coingecko's pools, the token's multiplier on chain) */
const BasisPage = lazy(() => import('./pages/BasisPage')) /* 📐 Basis: every Phoenix perp against its index, the cost of a size, the liquidation price in days of movement, the guarded open */

function ScrollTop() { const { pathname } = useLocation(); useEffect(() => { window.scrollTo({ top: 0 }) }, [pathname]); return null }
function Frame() {
  const location = useLocation(); const data = useDataProvider(); const toast = useToastProvider(); const [search, setSearch] = useState(false)
  useEffect(() => { const k = (e: KeyboardEvent) => { if ((e.key === '/' || ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k')) && !(e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement || (e.target instanceof HTMLElement && e.target.isContentEditable))) { e.preventDefault(); setSearch(true) } }; window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k) }, [])
  const body = location.pathname === '/' && config.si ? <Navigate to="/poly" replace /> /* ⟐ ui.227 → 🔵 ui.330: embercurve.si opens straight into POLY */
    : location.pathname === '/' ? (isHearth() ? <HearthDoor /> : <IntroPage />) /* 🪶 ui.145: the front door, no workspace chrome. Under Hearth it is a fire; the coal wordmark stays the other looks' own */
    : <>
    <ScrollTop />
    <Header onSearch={() => setSearch(true)} />
    <main className="workspace-main" id="main-content" tabIndex={-1}>
      <ErrorBoundary key={location.pathname}><Suspense fallback={<div className="wrap page" style={{ padding: 60, textAlign: 'center' }}><span className="spin" style={{ display: 'inline-block' }} /></div>}>
        <Routes>
          <Route path="/" element={<IntroPage />} /> {/* the front door: one way in (ui.332: one chain, no Discover; the markets are the first page) */}
          <Route path="/home" element={<Navigate to="/markets" replace />} />
          <Route path="/discover" element={<Navigate to="/markets" replace />} /> {/* ui.332: Discover is gone; old links land on the markets */}
          <Route path="/markets" element={<MarketsPage />} />
          <Route path="/pairs" element={<PairsPage />} />
          <Route path="/parity" element={<ParityPage />} /> {/* ⚖️ the desk, its four other views, and a page per token */}
          <Route path="/parity/movers" element={<ParityPage view="movers" />} />
          <Route path="/parity/window" element={<ParityPage view="window" />} />
          <Route path="/parity/wallet" element={<ParityPage view="mine" />} /> {/* 👛 any wallet's tokenized stocks, read only; the address lives in the URL so a reading can be sent as a link */}
          <Route path="/parity/wallet/:address" element={<ParityPage view="mine" />} />
          <Route path="/parity/mine" element={<Navigate to="/parity/wallet" replace />} />
          <Route path="/parity/method" element={<ParityPage view="method" />} />
          <Route path="/parity/:asset" element={<ParityPage />} />
          <Route path="/basis" element={<BasisPage />} /> {/* 📐 the perps desk, its two other views, and a page per market */}
          <Route path="/basis/carry" element={<BasisPage view="carry" />} />
          <Route path="/basis/method" element={<BasisPage view="method" />} />
          <Route path="/basis/:market" element={<BasisPage />} />
          <Route path="/t/:pool" element={<TokenPage />} />
          <Route path="/solana/token/:pool" element={<TokenPage />} />
          <Route path="/launch" element={<LaunchPage />} />
          <Route path="/cooking" element={<CookingPage />} />
          <Route path="/curated" element={<CuratedPage />} />
          <Route path="/fomo" element={<FomoPage />} />
          <Route path="/ghost" element={<GhostPage />} />
          <Route path="/furnace" element={<Navigate to="/markets" replace />} /> {/* the house venue (gone in ui.318) and the venue that replaced it are both gone: their old addresses land on the markets */}
          <Route path="/furnace/*" element={<Navigate to="/markets" replace />} />
          <Route path="/rekt" element={<Navigate to="/markets" replace />} />
          <Route path="/rekt/*" element={<Navigate to="/markets" replace />} />
          <Route path="/hooks" element={<Navigate to="/markets" replace />} /> {/* ui.332: EmberHOOKs is gone */}
          <Route path="/si" element={<Navigate to="/poly" replace />} /> {/* ⟐ ui.227 → 🔵 ui.330: the SI is POLY */}
          <Route path="/metsumi" element={<Navigate to="/poly" replace />} />
          <Route path="/portfolio" element={<PortfolioPage />} />
          <Route path="/how" element={<HowPage />} />
          <Route path="/vault" element={<VaultPage />} />
          <Route path="/meteora" element={<MeteoraPage />} />
          <Route path="/stats" element={<ModuleStatsPage />} />
          <Route path="/stats/modules" element={<ModuleStatsPage />} />
          <Route path="/poly" element={<PolyPage />} />
          <Route path="/poly/desk" element={<PolyPage view="desk" />} /> {/* 🔵 ui.330: the Polymarket desk, POLY's second view */}
          <Route path="/partners" element={<PartnersPage />} />
          <Route path="/collab" element={<PartnersPage />} />
          <Route path="/arena" element={<ArenaPage />} />
          <Route path="/council" element={<CouncilPage />} />
          <Route path="/forum/*" element={<ForumPage />} />
          <Route path="/admin/logos" element={<AdminLogosPage />} />
          <Route path="/admin/fomo" element={<AdminFomoPage />} />
          <Route path="/admin/basket" element={<AdminBasketPage />} />
          <Route path="/paid" element={<PaidPage />} />
          <Route path="/xmoney" element={<XMoneyPage />} />
          <Route path="/admin/xmoney" element={<AdminXMoneyPage />} />
          <Route path="/admin/listings" element={<AdminListingsPage />} />
          <Route path="/developers" element={<DevelopersPage />} />
          <Route path="/developers/hooks" element={<Navigate to="/developers" replace />} />
          <Route path="/privacy" element={<PrivacyPage />} />
          <Route path="/terms" element={<TermsPage />} />
          <Route path="/contact" element={<ContactPage />} />
          <Route path="/w" element={<WalletPage />} />
          <Route path="/w/:wallet" element={<WalletPage />} />
          <Route path="*" element={<div className="wrap page"><div className="empty"><b>{t('Page not found')}</b><a href="/markets" style={{ color: 'var(--coral)', fontWeight: 600 }}>{t('Back to markets')}</a></div></div>} />
        </Routes>
      </Suspense></ErrorBoundary>
    </main>
    <Footer />
    <TabBar />
    <SearchPalette open={search} onClose={() => setSearch(false)} />
  </>
  return <DataContext.Provider value={data}><ToastContext.Provider value={toast}>{body}<Toasts /></ToastContext.Provider></DataContext.Provider>
}

export default function App() {
  const [lang] = useLang(); return <BrowserRouter key={lang}><Frame /></BrowserRouter> }
