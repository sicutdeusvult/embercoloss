<div align="center">
  <img src="docs/assets/ember-banner.svg" alt="Ember: one launchpad. Two risk desks. Solana." width="100%" />

  [![Version](https://img.shields.io/badge/Ember-1.39.0--ui.332-f77c56?style=flat-square)](package.json)
  [![Chain](https://img.shields.io/badge/Chain-Solana-14f195?style=flat-square)](https://solana.com/)
  [![Runtime](https://img.shields.io/badge/Node.js-22%2B-43853d?style=flat-square)](https://nodejs.org/)
  [![Demo](https://img.shields.io/badge/Demo-no%20real%20credentials-ffb46b?style=flat-square)](#quick-start)
  [![Local tests](https://img.shields.io/badge/Offline%20tests-99%20passed-2d997c?style=flat-square)](verification/RELEASE_STATUS.md)

  **A Solana launchpad with market intelligence, programmable fee modules, and transparent trading-risk analysis.**

  [Quick start](#quick-start) · [Hackathon entries](#hackathon-entries) · [Architecture](#architecture) · [Testing](#testing) · [Security](SECURITY.md)
</div>

## What is Ember?

Ember combines token launches and market discovery with tools for understanding the real cost of trading. Its Solana launch engine uses Meteora Dynamic Bonding Curve (DBC), graduating into DAMM v2. The React interface includes a launch studio, token and stock-pair discovery, wallet-aware portfolio views, fee modules, and community tools.

Two hackathon desks build on that foundation: **Parity** measures the difference between tokenized stocks and their underlying share prices, with pool depth and price-cap checks; **Basis** compares perpetual markets, order-book execution costs, funding, and modeled liquidation risk. Each exposes its calculations and the reasons that a guard refuses an action.

> **Release status:** Source review package; no real user keys, wallet state, or historical API capture dumps included. Demo data is simulated. The source and dependency-free tests passed here; the full npm install/build and real-chain flows are **not verified** in this environment. See [verification](verification/RELEASE_STATUS.md). Do not use this package with real funds.

## Quick start

### Prerequisites

- Git (optional if extracting the release ZIP), Node.js and npm. The original source requires Node >=22.16.0 and recommends Node 22.20+. Prefer an up-to-date Node 22 or 24 LTS installation; the locked Pyth receiver declares Node 24, so npm may emit an engine warning on 22. The complete dependency build needs validation on your machine.
- Internet access for the first dependency install, writable disk space, a modern browser. No wallet, RPC URL, API credential, paid subscription, or Rust toolchain is required for the local web demo.
- Keep `package-lock.json`, `.npmrc`, and `vendor/rise/` intact. The SDK is a local dependency referenced by the lockfile.

### 1. Clone or extract

```bash
git clone https://github.com/sicutdeusvult/embercoloss.git
cd embercoloss
```

If using the ZIP, extract it and open the terminal in `embercoloss/` (the folder containing `package.json`). The clone instructions apply once the maintainer has published the package.

### 2. Install and start the actual app

```bash
node --version
npm --version
npm ci
npm run build
npm run start:fixtures
```

Open **http://127.0.0.1:4173/markets**. The fixture launcher starts the original API, built frontend, and two loopback fixture providers. It does not import your deployment environment. Both desks use the original handlers and calculations; synthetic responses are labeled as test fixtures. In another terminal run `npm run test:fixtures` to verify both desks. Stop with Ctrl+C.

| Explore | Local URL | What to see |
| --- | --- | --- |
| Markets | [Markets](http://127.0.0.1:4173/markets) | Sample coins, search, filters, watchlists |
| Pair picker | [Pairs](http://127.0.0.1:4173/pairs) | Stock and crypto quote pairs |
| Launch studio | [Launch](http://127.0.0.1:4173/launch) | Curve and fee-module configuration; no deployment |
| Parity | [Parity](http://127.0.0.1:4173/parity) | Share-normalized premium, pool depth, size and gate |
| Discount Window | [Window](http://127.0.0.1:4173/parity/window) | Illustrative allocation vs. carry-forward decisions |
| Basis | [Basis](http://127.0.0.1:4173/basis) | Mark/index basis, funding, book costs and risk |
| Carry | [Carry](http://127.0.0.1:4173/basis/carry) | Simulated spot/short allocation and historical fixture replay |
| Community | [Campfire](http://127.0.0.1:4173/forum) | Local community interface; some actions require wallet context |
| Health | [Health JSON](http://127.0.0.1:4173/healthz) | Verify `demo: true` and `keeper: false` |

### 3. Other local modes

| Command | Purpose |
| --- | --- |
| `npm run hackathon` | Build and then start the combined fixture demo |
| `npm run start:demo` | Built sample markets; both live desk providers disabled by default |
| `npm run dev` | Vite hot reload at port 5173 with local sample API at 4173 |
| `npm run parity:fixtures -- --port 4174` | Standalone Parity fixture server with its existing smoke checks |
| `npm run basis:fixtures -- --port 4175` | Standalone Basis fixture server with its existing smoke checks |
| `npm run start:fixtures -- --port 4181` | Combined fixture demo on a different port |

Stop an existing server before reusing its port. The fixture launcher is new in this package; it requires the complete npm build and has not been integration-tested here. The original single-desk launchers are available independently.

### No dependency download? Use the offline calculation tour

```bash
npm run tour
```

Open **http://127.0.0.1:4180**. This standalone, dependency-free exhibit uses the original `parity-core.mjs` and `basis-core.mjs` functions to draw interactive graphs. Change the raw token price, multiplier, size, leverage, horizon and funding inputs. It does not pretend to be the full Ember interface, market data, or on-chain execution. It serves only a small allowlist of public exhibit files.

## Hackathon entries

The supplied source identifies two separate entries and distinguishes their work from the pre-existing Ember platform. Dates and attribution below come from the supplied project documentation; confirm event eligibility and the required submission track with the organizers.

| Entry | Hackathon / track | Contribution |
| --- | --- | --- |
| **Parity** | Long Tail, CoinGecko API and Superteam; Trading and Financial Markets | From 1 December 2026: normalized tokenized-stock analytics, pool census, depth and size, guarded quote and Discount Window fee module |
| **Basis** | Solana Foundation Perps and Prediction Markets | From 2 December 2026: Phoenix market desk, execution-cost analysis, funding/carry, risk ticket, guarded open and Carry simulator |

### Parity: tokenized stocks, priced per share

Tokenized stock pool prices may diverge from their underlying share prices. A raw token price is not necessarily a share price: Token-2022 Scaled UI Amount multipliers may change after dividends or splits. Parity normalizes the price, compares it with a reference, evaluates liquidity and freshness, then displays the estimated effective premium at a requested size. The guarded quote uses a cap rather than treating an estimate as a guaranteed fill.

<img src="docs/assets/parity-example.svg" alt="Illustrative Parity example: effective premium as order size rises" width="100%" />

**CoinGecko** supplies Solana token/pool prices, composition, activity, token information, and RWA/wallet information in the configured system. Jupiter's stocks directory and the on-chain mint multiplier support the reference comparison; Pyth is an optional cross-check. The provider key stays server-side in configured environments. The local fixture provider requires no real key. Parity's pool-based impact calculation is exact only under its constant-product assumptions; concentrated-liquidity impact is an estimate. Stale or incomplete data can close the guard. The Discount Window simulates carrying funds forward when eligibility fails.

[Technical write-up](docs/parity.md) · [Core math](solana/parity-core.mjs) · [API handler](solana/parity-http.mjs) · [Fee module](solana/window.mjs)

### Basis: entry cost, funding and risk before execution

Basis compares the perp mark with its index, funding, hourly/daily carry, execution across the order book, and a model of liquidation distance. Its guard checks explicit constraints rather than silently proceeding. The local ticket and Carry desk are simulations, not executable financial advice or positions.

<img src="docs/assets/basis-example.svg" alt="Illustrative daily carry for long and short at positive funding" width="100%" />

**Phoenix** supplies order books, market data and funding in a configured environment. Jupiter Perps provides a comparison for supported markets. The UI shows the model inputs and assumptions; the modeled touch probability is not a forecast guarantee. The Carry simulator describes a spot and short-perp allocation and replay, not an assurance of profit.

[Technical write-up](docs/basis.md) · [Core math](solana/basis-core.mjs) · [API handler](solana/basis-http.mjs) · [Carry](solana/carry.mjs)

## Architecture

<img src="docs/assets/architecture.svg" alt="Browser to Ember API to analytics, fixture or configured provider adapters" width="100%" />

- **Frontend:** React 18, TypeScript, Vite, React Router and Lightweight Charts; desktop/mobile navigation, light/dark themes, and localized copy.
- **Backend:** Node HTTP server (`server.mjs`), serving the built SPA, API routes, local JSON state, and provider adapters. Local demo uses loopback, read-only and keeper-off flags. Sample community/preferences state may still be written locally under `.data-demo/`.
- **Solana:** wallet adapter integration, Meteora DBC and DAMM v2, Jupiter, Token-2022, and other feature-specific adapters. Configured transactions are a separate deployment workflow.
- **Programs and agents:** Rust sources for Curve Guard and Friends Vault; a separately packaged PayBox plugin and vendored Rise SDK. They are retained for review, not built or deployed by the offline tour.

```mermaid
flowchart LR
    U[Browser / React UI] --> A[Node HTTP API]
    A --> M[Markets and launch studio]
    A --> P[Parity math and gate]
    A --> B[Basis math and risk]
    P --> F[Local fixture upstreams]
    B --> F
    M --> D[Sample market state]
    F -. separately configured .-> L[CoinGecko / Jupiter / Phoenix / RPC]
    A -. live deployments only .-> S[Meteora / Solana programs]
```

## Screenshots

The following supplied captures illustrate the original interface. They were not freshly generated or verified in this packaging environment. Parity/Basis captures in the source documentation are historical replays, not current prices. The ZIP excludes the raw capture dumps.

| Markets and launch studio | Pair picker and mobile navigation |
| --- | --- |
| ![Dark markets](preview/home-desktop-dark.png) | ![Pair picker](preview/pair-picker-mobile.png) |
| ![Launch studio](preview/launch-module-desktop.png) | ![Mobile navigation](preview/menu-mobile.png) |

| Parity | Basis |
| --- | --- |
| ![Parity desk](docs/parity/board.png) | ![Basis desk](docs/basis/board.png) |
| ![Discount Window](docs/parity/window.png) | ![Carry desk](docs/basis/carry.png) |

## Project map

```text
src/                    React pages, components, styles, wallet UI
server.mjs              Node HTTP API and static SPA server
solana/                 Provider adapters, math, fee and transaction modules
scripts/                Local launchers, verification and original operator tools
tests/                  Regression tests and synthetic fixture upstreams
programs/               Rust on-chain program sources
paybox-plugin/          PayBox integration (separate lockfile)
vendor/rise/            Required vendored SDK with upstream license
public/                 Branding and application assets
tour/                   Dependency-free calculation exhibit
docs/                   Technical docs, handbook and architecture graphics
verification/           This packaging run's scoped verification report
.github/workflows/      Local-only CI checks; no deploy job
.env.example            Blank sensitive fields and safe example flags
```

## Testing

```bash
npm run release:check   # local publication-pattern scan; no matched values printed
npm run check:source   # source/lockfile, relative imports, JS syntax, artwork
npm run test:offline   # no npm install needed; original dependency-free tests + tour tests
```

After `npm ci`:

```bash
npm run build
npm run check
npm run test:parity
npm run test:basis
```

Start the basic demo in one terminal (`npm run start:demo` after building); in another run `npm run test:local`. That smoke suite checks the local API and rejects a non-loopback target. Run full tests only on an isolated machine without production credentials. Do not use the operator, keeper, spike, settlement or mainnet commands as a shortcut to get tests passing. Rust and SDK-integrated checks may require additional tools or fixtures.

## Fee modules on Meteora DLMM Pro (unreleased)

The original package includes experimental DLMM Pro modules (Wall, Bedrock, Farm, Citadel). These are not enabled in the release demo; see [their design notes](docs/dlmm-pro.md). Other modules, POLY, community and agent integrations have their own external configuration and limits. Source presence is not evidence that an integration is deployed or tested.

## More information

- [Installation and troubleshooting](LOCAL_SETUP.md)
- [Judges' walkthrough and submission copy](docs/HACKATHON.md)
- [API and integration guide](docs/API.md)
- [Security and publication checklist](SECURITY.md)
- [Manual GitHub upload instructions](PUBLISH.md)
- [Original source README and technical context](README.upstream.md) (historical; not current setup instructions)
- [Original handbook](docs/handbook/README.md) and [release history](CHANGELOG_UI.md) (historical source documentation)
- [PayBox plugin](paybox-plugin/README.md), [Curve Guard](programs/curve-guard/README.md), [Friends Vault](programs/friends-vault/README.md)

## Security, licensing and scope

Read [SECURITY.md](SECURITY.md). No user credentials were used, tested against services, or included intentionally. The release scanner is limited and cannot guarantee the absence of all secrets; review staged content, screenshots and history before publishing. The provided archive contains no project-level license. No new license is imposed on the project without the owner's approval; preserve third-party notices, including `vendor/rise/LICENSE`, and have the maintainer select appropriate licensing and confirm asset rights before public distribution. This hackathon package is for local evaluation, not an audited production service or financial recommendation.
