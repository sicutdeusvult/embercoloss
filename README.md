<div align="center">
  <img src="docs/assets/ember-banner.svg" alt="Ember: one launchpad. Two risk desks. Solana." width="100%" />

  [![Version](https://img.shields.io/badge/Ember-1.39.0--ui.332-f77c56?style=flat-square)](package.json)
  [![Launch engine](https://img.shields.io/badge/Launches-Meteora%20DLMM%20Pro-7c5cff?style=flat-square)](docs/dlmm-launch.md)
  [![Chain](https://img.shields.io/badge/Chain-Solana-14f195?style=flat-square)](https://solana.com/)
  [![Runtime](https://img.shields.io/badge/Node.js-22%2B-43853d?style=flat-square)](https://nodejs.org/)
  [![Demo](https://img.shields.io/badge/Demo-no%20real%20credentials-ffb46b?style=flat-square)](#quick-start)
  [![Checks](https://img.shields.io/badge/npm%20run%20check-passed%20on%20Node%2022-2d997c?style=flat-square)](verification/RELEASE_STATUS.md)

  **A Solana launchpad on Meteora DLMM Pro, with market intelligence, programmable fee modules, and transparent trading-risk analysis.**

  [Quick start](#quick-start) · [What is new](#what-is-new-in-this-update) · [Hackathon entries](#hackathon-entries) · [Launch engine](#launches-on-meteora-dlmm-pro) · [Architecture](#architecture) · [Testing](#testing) · [Security](SECURITY.md)
</div>

## What is Ember?

Ember combines token launches and market discovery with tools for understanding the real cost of trading. Every new coin opens in a **Meteora DLMM Pro launch pool** and graduates inside that same pool; coins launched before this change keep running on the engine they were launched on, Meteora's Dynamic Bonding Curve (DBC) graduating into DAMM v2. The React interface includes a launch studio, token and stock-pair discovery, wallet-aware portfolio views, fee modules, and community tools.

Three pieces of hackathon work build on that foundation. **Parity** measures the difference between tokenized stocks and their underlying share prices, with pool depth and price-cap checks. **Basis** compares perpetual markets, order-book execution costs, funding, and modeled liquidation risk. **Lens and Watch** are the server half of the Ember Seeker app: a reading of any Solana token before a buy, and alerts when a watched token moves. Each exposes its calculations, its sources and the reasons that a guard refuses an action.

> **Release status:** Source review package; no real user keys, wallet state, or historical API capture dumps included. Demo data is simulated. In the packaging environment the dependency install, the build, `npm run check`, the three fixture smoke suites and both local demos passed on Node 22; the install, the build, the smoke suites and both demos passed again on Node 24; and the launch engine's tests passed on Meteora's own program binary in a local simulator. On GitHub, the first run of the workflow passed its `source` and `build` jobs and failed `launch-engine` on the x86-64 runner, where the simulator's JIT is known to corrupt the process that hosts it; that job now runs on an ARM runner, and its next run is the confirmation. Nothing was sent to a network from this package, and real-chain flows are **not verified** here. See [verification](verification/RELEASE_STATUS.md). Do not use this package with real funds.

## What is new in this update

This is the package of 14 December 2026. The first upload of the repository (4 December) held Ember `1.39.0-ui.332` with Parity and Basis; the second (9 December) added the launch engine and Lens and Watch; the third (11 December) added CoinGecko's megafilter to both Long Tail entries. This one is the same version with the four unreleased entries at the top of [CHANGELOG_UI.md](CHANGELOG_UI.md). The first row below is what it adds; it also carries three corrections to the megafilter features, made on 11 December after they were read on the live site:

| | What changed | Where to look |
| --- | --- | --- |
| **CoinGecko's wallet endpoints, in both Long Tail entries** | Any Solana wallet, read from its address with nothing connected and nothing signed, through CoinGecko's four wallet endpoints (balances, PnL, trades, transfers), which cover Solana since 1 December 2026. Parity's wallet view takes a pasted address: the tokenized stocks it holds as shares, at the market and at the share's price, what it made on each, and its trades of the last seven days, each with what it paid against the share where the desk's own record reaches. Lens reads a wallet the way it reads a token: findings with a source, a verdict, and how much of what the wallet says it is worth its pools could pay. An address is checked before it costs a request, and the wallets a server reads fresh are counted by the minute and by the day. | [Parity](#parity-tokenized-stocks-priced-per-share), [Lens and Watch](#lens-and-watch-read-a-token-before-the-buy-hear-about-it-after), [docs/parity.md](docs/parity.md), [docs/lens.md](docs/lens.md), `solana/coingecko.mjs`, `solana/lens-wallet.mjs`, `src/components/ParityWallet.tsx` |
| **CoinGecko's megafilter, in both Long Tail entries** | Parity has a fifth view, **Movers**: the tokenized stocks on Solana that rose the most and fell the most over an hour, a day, a week or a month, ordered by CoinGecko's megafilter for coins (`GET /coins/megafilter`), each with the desk's gap to the share beside its move. Lens has a third feed, **Screens**: the tokens on Solana that pass a filter (seven presets, or bounds of one's own), each row tied to its mint so it opens in a reading. The megafilter is a paid plan's endpoint; the fixture provider answers it by the rules of its reference page. | [Parity](#parity-tokenized-stocks-priced-per-share), [Lens and Watch](#lens-and-watch-read-a-token-before-the-buy-hear-about-it-after), [docs/parity.md](docs/parity.md), [docs/lens.md](docs/lens.md), `solana/coingecko.mjs`, `src/components/ParityMovers.tsx` |
| **Launch engine** | Every new launch is a Meteora DLMM Pro launch pool that graduates inside itself. The curve program and its migration to DAMM v2 stay for the coins already launched on them. The $4,000 opening, the graduation caps, the tax and its split, Block 0, the Sniper Shield, the curve shapes and the fee modules were carried over; the site says "DLMM Pro" wherever a new coin's pool is named. | [Launches on Meteora DLMM Pro](#launches-on-meteora-dlmm-pro), [docs/dlmm-launch.md](docs/dlmm-launch.md), `solana/dlmm-*.mjs`, `npm run test:dlmm` |
| **Lens and Watch** | The backend of the Seeker app's token reader and watchlist, on Coingecko's onchain API. | [Lens and Watch](#lens-and-watch-read-a-token-before-the-buy-hear-about-it-after), [docs/lens.md](docs/lens.md), `solana/lens.mjs`, `solana/watch.mjs`, `npm run test:lens` |
| **Review package** | The checks that the first upload could only describe were run: install, build, the whole `npm run check` chain, the fixture demos. Three source-text assertions that had gone stale were brought back in line with the code they describe, three places in the launch studio that still described the earlier engine were corrected, and the demo's launch studio shows the engine new launches run on. | [verification/RELEASE_STATUS.md](verification/RELEASE_STATUS.md) |

The launch engine is a change to the platform, not a hackathon entry. The hackathon entries are listed [below](#hackathon-entries).

## Quick start

### Prerequisites

- Git (optional if extracting the release ZIP), Node.js and npm. The original source requires Node >=22.16.0 and recommends Node 22.20+. Prefer an up-to-date Node 22 or 24 LTS installation; the locked Pyth receiver declares Node 24, so npm emits an engine warning on 22 (the install and build passed on 22.23 with that warning, and on 24.23 without it).
- Internet access for the first dependency install, writable disk space, a modern browser. No wallet, RPC URL, API credential, paid subscription, or Rust toolchain is required for the local web demo.
- Keep `package-lock.json`, `.npmrc`, and `vendor/rise/` intact. The SDK is a local dependency referenced by the lockfile.

### 1. Clone or extract

```bash
git clone https://github.com/sicutdeusvult/embercoloss.git
cd embercoloss
```

If using the ZIP, extract it and open the terminal in `embercoloss/` (the folder containing `package.json`).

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
| Launch studio | [Launch](http://127.0.0.1:4173/launch) | Curve and fee-module configuration on the DLMM Pro engine; no deployment |
| Parity | [Parity](http://127.0.0.1:4173/parity) | Share-normalized premium, pool depth, size and gate |
| Discount Window | [Window](http://127.0.0.1:4173/parity/window) | Illustrative allocation vs. carry-forward decisions |
| Basis | [Basis](http://127.0.0.1:4173/basis) | Mark/index basis, funding, book costs and risk |
| Carry | [Carry](http://127.0.0.1:4173/basis/carry) | Simulated spot/short allocation and historical fixture replay |
| Community | [Campfire](http://127.0.0.1:4173/forum) | Local community interface; some actions require wallet context |
| Health | [Health JSON](http://127.0.0.1:4173/healthz) | Verify `demo: true`, `keeper: false` and `engine: "meteora-dlmm-pro"` |

### 3. Other local modes

| Command | Purpose |
| --- | --- |
| `npm run hackathon` | Build and then start the combined fixture demo |
| `npm run start:demo` | Built sample markets; both live desk providers disabled by default |
| `npm run dev` | Vite hot reload at port 5173 with local sample API at 4173 |
| `npm run parity:fixtures -- --port 4174` | Standalone Parity fixture server with its existing smoke checks |
| `npm run basis:fixtures -- --port 4175` | Standalone Basis fixture server with its existing smoke checks |
| `npm run lens:fixtures -- --port 4176` | Standalone Lens and Watch fixture server (API only; the screens are in the Seeker app) |
| `npm run start:fixtures -- --port 4181` | Combined fixture demo on a different port |

Stop an existing server before reusing its port. The combined launcher carries the Parity and Basis providers; Lens and Watch read a Coingecko-shaped provider of their own, so they have their own fixture server.

### No dependency download? Use the offline calculation tour

```bash
npm run tour
```

Open **http://127.0.0.1:4180**. This standalone, dependency-free exhibit uses the original `parity-core.mjs` and `basis-core.mjs` functions to draw interactive graphs. Change the raw token price, multiplier, size, leverage, horizon and funding inputs. It does not pretend to be the full Ember interface, market data, or on-chain execution. It serves only a small allowlist of public exhibit files.

## Hackathon entries

The supplied source identifies three pieces of hackathon work and distinguishes them from the pre-existing Ember platform. Dates and attribution below come from the supplied project documentation; confirm event eligibility and the required submission track with the organizers.

| Entry | Hackathon / track | Contribution |
| --- | --- | --- |
| **Parity** | Long Tail, CoinGecko API and Superteam; Trading and Financial Markets | From 1 December 2026: normalized tokenized-stock analytics, pool census, depth and size, guarded quote and Discount Window fee module. From 11 December: the movers, from CoinGecko's megafilter for coins. From 14 December: any wallet's tokenized stocks read from its address, through CoinGecko's wallet endpoints |
| **Basis** | Solana Foundation Perps and Prediction Markets | From 2 December 2026: Phoenix market desk, execution-cost analysis, funding/carry, risk ticket, guarded open and Carry simulator |
| **Lens and Watch** | Long Tail; the track for Seeker apps with Coingecko data | From 1 December 2026: the server half of the Ember Seeker app. A token reading with sourced findings, first-block buyers, holders and liquidity; a signed-in watchlist with push alerts. From 11 December: screens, from CoinGecko's megafilter for coins. From 14 December: a wallet reading, from CoinGecko's wallet endpoints. The app has its own repository. |

### Parity: tokenized stocks, priced per share

Tokenized stock pool prices may diverge from their underlying share prices. A raw token price is not necessarily a share price: Token-2022 Scaled UI Amount multipliers may change after dividends or splits. Parity normalizes the price, compares it with a reference, evaluates liquidity and freshness, then displays the estimated effective premium at a requested size. The guarded quote uses a cap rather than treating an estimate as a guaranteed fill.

<img src="docs/assets/parity-example.svg" alt="Illustrative Parity example: effective premium as order size rises" width="100%" />

**CoinGecko** supplies Solana token/pool prices, composition, activity, token information, and RWA/wallet information in the configured system. Jupiter's stocks directory and the on-chain mint multiplier support the reference comparison; Pyth is an optional cross-check. The provider key stays server-side in configured environments. The local fixture provider requires no real key. Parity's pool-based impact calculation is exact only under its constant-product assumptions; concentrated-liquidity impact is an estimate. Stale or incomplete data can close the guard. The Discount Window simulates carrying funds forward when eligibility fails.

**Movers** (`/parity/movers`) answers a question the board does not: which tokenized stocks moved. CoinGecko's megafilter for coins is asked for the category `tokenized-stock` on the chain `solana`: the biggest rises and the biggest falls over the chosen window, above a floor on the 24 hour volume, a page of twenty each way, read on to sixty while fewer than twenty of them are tokens the desk carries. The order, the move, the market cap and the volume across venues are CoinGecko's; Parity lays its own gap to the share over each mover and, when its own samples of the reference reach back over the window, shows what the share itself did, counted per token so that a split is not read as a move, and left out when the record and the token's own move disagree. The view opens on the tokens the desk carries, each with its place in CoinGecko's order; a coin the desk does not carry is one choice away, listed without a gap. The megafilter is a paid plan's endpoint, so with a Demo key the view states that and shows nothing in its place.

**Wallets** (`/parity/wallet`, `/parity/wallet/<address>`) reads any Solana wallet from its address: nothing is connected and nothing is signed. Three of CoinGecko's wallet endpoints stand behind it. `balances` says what the wallet holds, and Parity keeps the tokenized stocks and gives each the desk's own reading: the shares the tokens stand for, their value in the pools and at the share's price, and how much of it can be sold within half a percent. `pnl` says what the wallet bought each at and what it is up or down, as CoinGecko counts it from the swaps it indexed. `trades` gives its swaps of the last seven days, and here the desk adds what no balance list has: where its own record holds a sample within two and a half minutes of a trade, the trade's price per share is set against the share's price at that moment, so a row says what the wallet paid over the share, or under it. The record reaches back one to two days; an older trade shows its price and no gap. The balances, the prices, the PnL and the trades are CoinGecko's; the shares, the value at the share's price and the gap are Parity's. An address is something anybody may type, so what is not the 32 bytes of a key is refused before it costs a request, a reading is kept half a minute, and a server reads 30 new wallets a minute and 1,000 a day unless set otherwise. The wallet endpoints are a paid plan's, so with a Demo key the view states that and shows nothing in its place.

[Technical write-up](docs/parity.md) · [Core math](solana/parity-core.mjs) · [API handler](solana/parity-http.mjs) · [Fee module](solana/window.mjs)

### Basis: entry cost, funding and risk before execution

Basis compares the perp mark with its index, funding, hourly/daily carry, execution across the order book, and a model of liquidation distance. Its guard checks explicit constraints rather than silently proceeding. The local ticket and Carry desk are simulations, not executable financial advice or positions.

<img src="docs/assets/basis-example.svg" alt="Illustrative daily carry for long and short at positive funding" width="100%" />

**Phoenix** supplies order books, market data and funding in a configured environment. Jupiter Perps provides a comparison for supported markets. The UI shows the model inputs and assumptions; the modeled touch probability is not a forecast guarantee. The Carry simulator describes a spot and short-perp allocation and replay, not an assurance of profit.

[Technical write-up](docs/basis.md) · [Core math](solana/basis-core.mjs) · [API handler](solana/basis-http.mjs) · [Carry](solana/carry.mjs)

### Lens and Watch: read a token before the buy, hear about it after

**Lens** takes whatever a phone can scan or paste (a mint, a pool, a link from a trading site, a Solana Pay request, a ticker) and answers one reading: a verdict in words, the findings behind it with the source of each, who bought in the token's first block, first ten blocks and first minute and whether they still hold, the largest holders named for what they are, and the liquidity that came in and went out. **Watch** keeps a wallet's list of tokens, checks them once a minute, and pushes an alert when a price, the liquidity or a top holder moves. Signing in is one signed message, never a transaction.

**Screens** is a third list to read from, beside what trends and what just opened: the tokens on Solana that pass a filter the user chooses, through CoinGecko's megafilter for coins held to the chain `solana`. Seven screens are on offer (runners, dips that still trade, small and micro caps, low float and others), and market cap, volume, FDV, float, price change over a window and category can be set freely. Each coin of a page is tied to its mint and to the dollars in its pools. A coin that cannot be tied, whose pools on Solana traded nothing in a day, or whose pools there hold less than a floor ($5,000 unless set), is left out and counted rather than shown: CoinGecko calls a coin "on Solana" when it has a token there, traded or not.

**A wallet, read** (`GET /api/solana/lens/wallet?q=`) takes an address, a link to a wallet's page or a Solana Pay request and answers a wallet in Lens's vocabulary, from CoinGecko's four wallet endpoints: what is in it and what it adds up to, how it is spread, what it made, what it did in seven days, and which holdings came in by transfer and were never bought. One reading is Lens's own and is named so wherever it shows, the way out: each holding's value is set against the dollars in its token's pools, so a wallet that adds up to more than its pools could pay says how much could come out. It is an estimate from pool figures, not a quote, and a holding with no pool figure is left out of it, never counted in full. A part CoinGecko could not send is a line in the answer, never a clean reading.

Both read **CoinGecko's** onchain API with the server's key, so the phone holds none. They share the Coingecko client with Parity (`solana/coingecko.mjs`). On a server without a Solana RPC a reading says which parts it could not check instead of guessing them. A reading is a description of what the sources returned, not a safety rating or advice; thresholds and limits are in the write-up.

```bash
npm run lens:fixtures -- --port 4176
curl "http://127.0.0.1:4176/api/solana/lens/status"
curl "http://127.0.0.1:4176/api/solana/lens/feed?kind=screen&preset=runners"
```

The fixture server answers from hand-written responses in Coingecko's shapes and labels every answer "Test fixtures, not market data". The live check with a real key, `npm run lens:doctor`, was not run for this package, and no build of the app is included here.

[Technical write-up](docs/lens.md) · [Reader](solana/lens.mjs) · [Watchlist](solana/watch.mjs) · [API handler](solana/lens-http.mjs)

## Launches on Meteora DLMM Pro

A platform update, not a hackathon entry. Until December 2026 an Ember coin was sold on Meteora's Dynamic Bonding Curve program and, at its graduation cap, migrated into a DAMM v2 pool. A new coin now lives in **one Meteora DLMM Pro launch pool** for its whole life: the curve is a position in that pool, graduation locks the raise into the same pool, and the coin keeps trading at the same address.

```mermaid
flowchart TD
    S[Creator signs one transaction: the coin is minted and the pool's rent is paid] --> P[The platform creates the DLMM Pro launch pool and deposits the curve]
    P --> O[Opening block, about 36 seconds later, for everyone at once]
    O --> C[Curve phase inside the pool]
    C --> G[Graduation in the same pool: the raise becomes locked bids]
    G --> T[Trading continues at the same address]
    C -. fees .-> K[Keeper claims the fees and routes them by the coin's fee module]
    T -. fees .-> K
```

**Carried over unchanged:** the $4,000 opening market cap, the graduation caps, the tax and its split (Meteora 20%, of which a fifth goes to the referral account or back to the trader; the other 80% is claimed by the keeper and routed by the coin's fee module), the 10% migration fee, one signature from the creator, Block 0 (now the opening block), the Sniper Shield, the Graduation Airdrop, the Finisher, the Gift, the eight curve shapes, the toll coins and the fee modules. The curve sells and raises what the DBC curve of the same launch did, within one price tick; a test compares the two.

**Different:**

- A launch is two transactions. The creator's makes the coin; the platform's makes the pool a moment later. Both carry the memo `ember-launchpad:<SYMBOL>` signed by the launch signer, so an indexer that watches new mints or new DLMM Pro pools finds the same address ([for indexers and terminals](docs/dlmm-launch.md#for-indexers-and-terminals)).
- A launch costs about 0.07 SOL (0.12 with a shaped curve), because the pool's rent is the creator's; part of it returns at graduation.
- A pair token other than SOL or USDC needs **Meteora's token badge** before a launch can open on it. This is a rule of Meteora's program for pools that keep their fees in the pair token, not a choice of Ember's; the studio shows such a pair as locked and opens it once the badge exists.
- For its first 30 days, the most the program allows, a pool takes liquidity and limit orders from the platform only. After that, anyone's liquidity in range shares the pool's fees, which is the one part of "the fees stay the same" that cannot be promised past those days.
- Not offered on a DLMM Pro launch: Curve Guard, Gravity Fee, Self-deepening liquidity, Founder's Buy, the Deep Pool and LP rewards modules, and the four DLMM Pro book modules on a SOL pair. The reason for each is in the [write-up](docs/dlmm-launch.md#what-a-dlmm-pro-launch-cannot-carry).

`SOLANA_LAUNCH_ENGINE=dbc` sends new launches back to the curve program; every launch record carries its engine, so both kinds of coin run side by side.

**How it is tested.** `npm run test:dlmm` is 29 tests. The arithmetic ones run anywhere. The others execute every transaction the engine builds (the mint, the pool, the positions, the opening block, swaps, fee claims, the graduation in each of its cases) on Meteora's own dlmm-pro program binary inside LiteSVM, a local Solana simulator. `npm run pro:fixture` and `npm run block0:fixture` fetch the binaries; without them those tests skip themselves and say so.

**Where to run them.** The simulator tests are meant for ARM machines (an Apple Silicon Mac, ARM Linux, the `ubuntu-24.04-arm` runner this repository's CI uses), where LiteSVM interprets the program. On x86-64 it compiles the program with a JIT that leaves the processor's x87 state dirty in the Node process around it. The tests work around the one effect met during development and passed on the Intel machine they were prepared on; on GitHub's x86-64 runner both simulator files aborted with `std::bad_alloc`. Meteora runs its own simulator tests on ARM for the same reason. If a simulator test file dies that way on an x86-64 machine with memory to spare, it is the simulator, not the engine: [the details](docs/dlmm-launch.md#tests).

**Not verified by this package:** nothing was sent to mainnet or devnet from here. The program is in beta, as Meteora's SDK says, and the binary under test is the one Meteora's SDK repository ships for its own tests, not a dump of the deployed program. The source's write-up records the maintainer's first launch on the deployed program (7 December 2026) and says that no coin has graduated on mainnet yet; treat live behavior as the maintainer's to demonstrate.

[Write-up](docs/dlmm-launch.md) · [Economics](solana/dlmm-curve.mjs) · [A launch, start to open](solana/dlmm-launch.mjs) · [State, swaps, fees, graduation](solana/dlmm-engine.mjs) · [Keeper](solana/dlmm-keeper.mjs)

## Architecture

<img src="docs/assets/architecture.svg" alt="Browser to Ember API to analytics, fixture or configured provider adapters" width="100%" />

- **Frontend:** React 18, TypeScript, Vite, React Router and Lightweight Charts; desktop/mobile navigation, light/dark themes, and localized copy.
- **Backend:** Node HTTP server (`server.mjs`), serving the built SPA, API routes, local JSON state, and provider adapters. Local demo uses loopback, read-only and keeper-off flags. Sample community/preferences state may still be written locally under `.data-demo/`.
- **Solana:** wallet adapter integration, Meteora DLMM Pro for new launches, Meteora DBC and DAMM v2 for the coins launched on them, Jupiter, Token-2022, and other feature-specific adapters. Configured transactions are a separate deployment workflow.
- **Programs and agents:** Rust sources for Curve Guard and Friends Vault; a separately packaged PayBox plugin and vendored Rise SDK. They are retained for review, not built or deployed by the offline tour.

```mermaid
flowchart LR
    U[Browser / React UI] --> A[Node HTTP API]
    X[Seeker app, own repository] --> A
    A --> M[Markets and launch studio]
    A --> P[Parity math and gate]
    A --> B[Basis math and risk]
    A --> N[Lens readings and Watch rounds]
    P --> F[Local fixture upstreams]
    B --> F
    N --> F
    M --> D[Sample market state]
    F -. separately configured .-> L[CoinGecko / Jupiter / Phoenix / RPC]
    A -. live deployments only .-> S[Meteora DLMM Pro, DBC and DAMM v2 / Solana programs]
```

## Screenshots

The first two captures were taken from this package: the launch studio of the sample server (`npm run start:demo`, simulated data, no wallet), built from this source during preparation.

| Launch studio on the DLMM Pro engine | Its curve step |
| --- | --- |
| ![Launch studio, sample data](docs/assets/studio-dlmm-pro.png) | ![Curve step of the launch studio, sample data](docs/assets/studio-dlmm-pro-curve.png) |

A third capture was taken from this package on 11 December: Parity's Movers view on the Parity fixture demo (`npm run parity:fixtures`). Every figure in it is hand-written fixture data, and the page says so. A fixture server that has just started holds no record of the share prices yet, so the share's own move is not shown in it. It shows the view as it opens, on the tokens the desk carries, each with its place in the fixture megafilter's order: the fall in second place is a token the desk does not carry, so the list reads 1, 3.

![Parity's Movers view, fixture data](docs/assets/parity-movers.png)

A fourth capture was taken from this package on 14 December: Parity's wallet view on the same fixture demo, reading the fixtures' own wallet (a label, not an address anybody holds). Every figure in it is hand-written fixture data, and the page says so. Its last buy was written 30 basis points above the pool's price, with the pool 11 under the share, so the row reads 19 over; the two older trades are from before the fixture server's record began, so they show a price and no gap.

![Parity's wallet view, fixture data](docs/assets/parity-wallet.png)

The captures below were supplied with the source and illustrate the original interface. They were not regenerated for this package, and the two launch-related ones predate the DLMM Pro engine. Parity/Basis captures in the source documentation are historical replays, not current prices. The ZIP excludes the raw capture dumps.

| Markets | Pair picker and mobile navigation |
| --- | --- |
| ![Dark markets](preview/home-desktop-dark.png) | ![Pair picker](preview/pair-picker-mobile.png) |
| ![Launch studio, earlier engine](preview/launch-module-desktop.png) | ![Mobile navigation](preview/menu-mobile.png) |

| Parity | Basis |
| --- | --- |
| ![Parity desk](docs/parity/board.png) | ![Basis desk](docs/basis/board.png) |
| ![Discount Window](docs/parity/window.png) | ![Carry desk](docs/basis/carry.png) |

## Project map

```text
src/                    React pages, components, styles, wallet UI
server.mjs              Node HTTP API and static SPA server
solana/                 Provider adapters, math, fee and transaction modules
solana/dlmm-*.mjs       The DLMM Pro launch engine (curve math, chain side, launch, engine, keeper)
solana/lens*.mjs        Lens; solana/watch.mjs is Watch; solana/coingecko.mjs is their client and Parity's
scripts/                Local launchers, verification and original operator tools
tests/                  Regression tests and synthetic fixture upstreams
programs/               Rust on-chain program sources
paybox-plugin/          PayBox integration (separate lockfile)
vendor/rise/            Required vendored SDK with upstream license
public/                 Branding and application assets
tour/                   Dependency-free calculation exhibit
docs/                   Technical docs (dlmm-launch.md, lens.md, parity.md, basis.md), handbook and graphics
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
npm run check           # the whole chain: types, source, module checks, every test suite and smoke below
npm run test:parity
npm run test:basis
npm run test:lens
npm run test:dlmm
```

`npm run check` passed here from start to finish, with and without the simulator fixtures; the counts are in the [verification report](verification/RELEASE_STATUS.md). The machine was an Intel one; the three suites that start the simulator (`test:pro`, `test:dlmm`, `test:block0`) can abort on other x86-64 machines once the fixtures are in place, and skip themselves without them. To run the launch engine's simulator tests, fetch the fixtures first (Linux or macOS, [preferably on ARM](#launches-on-meteora-dlmm-pro)):

```bash
npm run pro:fixture
npm run block0:fixture
npm run test:dlmm
```

Start the basic demo in one terminal (`npm run start:demo` after building); in another run `npm run test:local`. That smoke suite checks the local API and rejects a non-loopback target. Run full tests only on an isolated machine without production credentials. Do not use the operator, keeper, spike, settlement or mainnet commands as a shortcut to get tests passing. Rust and SDK-integrated checks may require additional tools or fixtures. One test outside the chain fails by design until the maintainer acts: `npm run test:emergency` pins a hash of one function as a review gate, and that gate was already open in the supplied source.

## Fee modules on Meteora DLMM Pro (unreleased)

Not to be confused with the launch engine above. The original package also includes four experimental fee modules that keep a book of their own on DLMM Pro (Wall, Bedrock, Farm, Citadel). These are not enabled in the release demo; see [their design notes](docs/dlmm-pro.md). Other modules, POLY, community and agent integrations have their own external configuration and limits. Source presence is not evidence that an integration is deployed or tested.

## More information

- [Installation and troubleshooting](LOCAL_SETUP.md)
- [Judges' walkthrough and submission copy](docs/HACKATHON.md)
- [API and integration guide](docs/API.md)
- [The DLMM Pro launch engine](docs/dlmm-launch.md) and [Lens and Watch](docs/lens.md)
- [Security and publication checklist](SECURITY.md)
- [Manual GitHub upload instructions](PUBLISH.md)
- [Original source README and technical context](README.upstream.md) (historical; not current setup instructions)
- [Original handbook](docs/handbook/README.md) and [release history](CHANGELOG_UI.md) (historical source documentation)
- [PayBox plugin](paybox-plugin/README.md), [Curve Guard](programs/curve-guard/README.md), [Friends Vault](programs/friends-vault/README.md)

## Security, licensing and scope

Read [SECURITY.md](SECURITY.md). No user credentials were used, tested against services, or included intentionally. The release scanner is limited and cannot guarantee the absence of all secrets; review staged content, screenshots and history before publishing. The provided archive contains no project-level license. No new license is imposed on the project without the owner's approval; preserve third-party notices, including `vendor/rise/LICENSE`, and have the maintainer select appropriate licensing and confirm asset rights before public distribution. This hackathon package is for local evaluation, not an audited production service or financial recommendation.
