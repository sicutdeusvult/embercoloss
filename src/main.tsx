import { ErrorBoundary } from './components/ErrorBoundary'
import React from 'react'
import ReactDOM from 'react-dom/client'
import '@fontsource-variable/figtree'
import '@fontsource-variable/bricolage-grotesque'
/* ui.256: the Foundry look brings its own type (Big Shoulders Display for signage and readouts, Barlow for everything else). */
import '@fontsource-variable/big-shoulders-display'
import '@fontsource/barlow/400.css'
import '@fontsource/barlow/500.css'
import '@fontsource/barlow/600.css'
import '@fontsource/barlow/700.css'
import './styles/tokens.css'
import './styles/app.css'
import './styles/redesign.css'
import './styles/look-foundry.css'
import './styles/look-hearth.css' /* the site's look: the fire itself */
import './styles/sealed.css'
import './styles/pro.css' /* ⛏ The Wall, Bedrock, Farm, Citadel */
import './styles/parity.css' /* ⚖️ Parity: the rail, the gauges, the ticket */
import './styles/basis.css' /* 📐 Basis: the gap bar, the funding strip, the book, the ticket's ruler */
import App from './App'
import { SolanaProvider } from './solana/provider'
import { XProvider } from './components/X'

ReactDOM.createRoot(document.getElementById('root')!).render(<React.StrictMode><ErrorBoundary><SolanaProvider><XProvider><App /></XProvider></SolanaProvider></ErrorBoundary></React.StrictMode>)
