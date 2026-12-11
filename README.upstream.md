> Historical source README from the supplied archive. Its setup and verification claims describe that archive, not the public review package. Follow [README.md](README.md) for the current instructions. Raw captures, operator logs and private state are excluded.

# Ember: complete UI redesign

Version **1.39.0-ui.332**. Full React/Vite frontend, original Node/Solana backend, local stock graphics, operator scripts, tests, and the vendored Rise dependency are included. This is a source package, not a patch or a precompiled deployment.

Ember's original coral, orange, gold and teal color tokens are preserved. The new interface adds a dark dashboard shell, market cards, a stock-pair explorer, a five-step launch studio, and responsive navigation. The original transaction engine and fee-routing backend are retained.

Since ui.332 Ember is **one launchpad on one chain**: Solana, through Meteora DBC → DAMM v2, with every fee module and launch add-on. The front door (`/`) has one way in; the site opens on `/markets`. The earlier side engines (Robinhood Chain, Halcyon, Orca Whirlpools, Fuse) and EmberHOOKs are gone from the code, the API, the configuration and the docs; see `CHANGELOG_UI.md` → ui.332.

This repository holds two hackathon entries, both built on top of Ember: **Parity** (Long Tail, by Coingecko API and Superteam),
right below, and **[Basis](#basis-embers-entry-in-perps-and-prediction-markets-a-solana-foundation-hackathon)** (Perps and
Prediction Markets, by the Solana Foundation), after it.

## Parity: Ember's entry in Long Tail, a Solana hackathon by Coingecko API and Superteam

**Track: Trading and Financial Markets.** Built from 1 December 2026 on top of Ember. Everything else in this repository existed
before the hackathon; what is new is listed under "What was built from 1 December" below.

A tokenized stock is a claim on a share, and the pool it trades in does not have to agree with the share. **Parity** is the desk
that measures the difference for every tokenized stock on Solana, tells a trader how much can be bought before the price moves, and
refuses to buy what it cannot judge.

- **The desk** (`/parity`): every tokenized stock against its real share, in basis points, corrected for the shares one token
  stands for (a multiplier in the token's mint that moves on dividends and splits). Pool by pool, with depth, a size calculator and
  every reason to be careful, in words.
- **The guarded buy**: a swap that is built only if Jupiter's quote fills within the buyer's cap against the share. The room under
  the cap becomes the slippage the chain enforces.
- **The Discount Window**: a new Ember fee module. A coin's fees buy a basket of tokenized stocks for its holders every hour, but
  only the stocks that cost no more than a cap against their shares. Every round publishes what it saw and why it bought or waited.
- **The movers** (`/parity/movers`): the tokenized stocks on Solana that rose the most and fell the most over an hour, a day, a
  week or a month, from Coingecko's megafilter for coins, each with its gap to the share now and, when the desk's own record
  reaches back, what the share itself did over the same stretch.
- **Five agent tools** in Ember's PayBox plugin (`ember_parity_*`), so an agent can read the desk and propose a guarded buy.

Live: https://embercurve.fun/parity · Full write-up: [docs/parity.md](docs/parity.md)

### Run it

Node.js 22 and npm. A Coingecko API key (any paid plan; the hackathon's Analyst key; or a free Demo key with
`COINGECKO_API_PLAN=demo`).

```bash
npm ci
cp .env.example .env          # then put your key in COINGECKO_API_KEY (the file holds names, never a real key)
npm run parity:doctor         # optional: checks every endpoint the desk reads, with your key, and prints PASS or FAIL
npm run build
npm run start:demo            # http://127.0.0.1:4173/parity
```

`start:demo` is read-only: no wallet, no RPC credentials, no transaction is built. Ember's coins in it are samples; the Parity desk
in it is live, because it reads Coingecko with your key. Add `EMBER_WINDOW=1` to `.env` to open the Discount Window in the launch
studio, and see `/t/DemoMint000000000000000000000000000000000088` for a Discount Window coin's page.

Without a key the desk says that it is off and shows nothing. To see every screen without a key, `npm run parity:fixtures` starts
the same server on a local test upstream; each page then says "Test fixtures, not market data". The checks: `npm run test:parity`
(82 tests) and `npm run parity:smoke` (15 checks over HTTP), both offline.

### How Coingecko API is used

Coingecko's data is the market side of every number on the desk. The server reads it with its own key
([solana/coingecko.mjs](solana/coingecko.mjs)); the browser and the agent tools read Ember's API, never Coingecko's.

| endpoint | what Parity does with it |
|---|---|
| `/onchain/networks/solana/tokens/multi/{addresses}` with `include=top_pools&include_composition=true` | the price of every token on the board, 50 a request, and both sides of its most liquid pool: the gap to the share, the gate |
| `/onchain/networks/solana/tokens/{address}/pools` | the list of each token's pools with their trade counts: the pool census (a few tokens a board, the busiest first), the token's page |
| `/onchain/networks/solana/pools/multi/{addresses}` with `include_composition=true` | both sides and the fee of every counted pool, 50 a request: the depth across all of a token's pools, each pool's own gap, whether the pools agree, the size ladder |
| `/onchain/networks/solana/pools/{pool}/ohlcv/hour`, `/pools/{pool}/trades` | hourly candles and the latest trades, shown as prices per share |
| `/onchain/networks/solana/tokens/{address}/info` | holders, distribution, the token's score, mint and freeze authorities |
| `/rwas/markets`, `/rwas/{id}`, `/rwas/{id}/tickers` | which stock a token tracks, the same stock from other issuers, the venues it trades on |
| `/onchain/wallets/{address}/balances` | a wallet's tokenized stocks, at the market and at the shares' prices |
| `/coins/megafilter` with `category=tokenized-stock&asset_platform_id=solana`, a bound on the price change over a window, `volume_usd_min` and `order=price_change_percentage_<window>_desc` or `_asc` | the Movers view: the tokenized stocks on Solana that rose the most and fell the most over the window, with each one's market cap and volume on every venue and the count of all that pass; the desk lays its gap to the share over each (paid plans) |
| `/coins/list` with `include_platform=true`, `/coins/categories/list` | the Solana mint of a mover's coin id when the board's own read does not name it; the category ids the megafilter takes |
| `/key`, `/ping` | the plan and the calls left, on the "How it is made" view and in the doctor |

The share's price is not Coingecko's: it comes from Jupiter's stocks directory (Pyth as a cross-check with a Pyth key), and the
page says so beside the credit. Every screen that shows Coingecko's data carries "Powered by Coingecko API", linked, directly under
the data. The client budgets its requests under the plan's limit, caches by URL, and keeps the key in a header only. On the
defaults the desk spends about 5,000 requests a day while nobody looks and about 11,000 with the board open around the clock;
on a free Demo key it shrinks itself (30 tokens, slower refreshes, no sampling).

### How Solana is used

- **Onchain data.** Every price and pool on the desk is a Solana pool read through Coingecko's onchain endpoints (network `solana`).
- **The mint account.** The shares one token stands for are read from the token's Token-2022 mint account (the Scaled UI Amount
  extension) over Solana RPC, decoded by Ember ([solana/parity.mjs](solana/parity.mjs), `decodeScaledUi`).
- **A wallet signs.** The guarded buy returns an unsigned Jupiter swap; the user's Solana wallet signs it in the browser, or PayBox
  signs it for an agent's user after review. The slippage the chain enforces is the cap.
- **Fees claimed and spent on chain.** The Discount Window is a fee module of coins launched through Meteora's Dynamic Bonding
  Curve program: the trading fees Ember claims from the coin's pool are swapped into tokenized stocks on Solana, under the cap, and
  delivered to the holders' token accounts. Every buy in a round's log links to its transaction.

### What was built from 1 December

New files: `solana/coingecko.mjs`, `solana/parity-core.mjs`, `solana/parity.mjs`, `solana/parity-http.mjs`, `solana/window.mjs`,
`src/pages/ParityPage.tsx`, `src/components/Parity.tsx`, `ParityAsset.tsx`, `ParityWindow.tsx`, `WindowStudio.tsx`,
`src/lib/parity.ts`, `src/styles/parity.css`, `scripts/parity-doctor.mjs`, `scripts/parity-smoke.mjs`, `scripts/parity-env.mjs`,
`tests/parity*.test.mjs`, `tests/coingecko.test.mjs`, `tests/window.test.mjs`, `tests/helpers/parity-*.mjs`, `docs/parity.md`.
Added on 11 December, when Coingecko's megafilter for coins could be read in its reference: `src/components/ParityMovers.tsx`
and the movers in the files above.

Changes to existing files, each small: the route mount in `server.mjs`; the module in `solana/modes.mjs`, `policy.mjs`,
`partners.mjs`, the launch in `dbc.mjs` and the gate's hook in the Stock Basket round (`solana/basket.mjs`); the Parity tab, the
studio's module and the coin page's card in `src/`; five tools in `paybox-plugin/` (1.4.0); a demo coin; Chinese for every new line.

### Are the numbers right, and is the risk handled?

- The gap is computed on the price of a share, not of a token: the multiplier is read from the chain, a scheduled change is shown,
  and whether Coingecko's price is raw or per share is measured on every refresh instead of assumed.
- A gap is only as good as its reference: the desk knows the US session and its holidays, calls a reference stale by the session's
  own standard, and says when the market is closed that the gap is not a discount.
- A size is part of the price: the whole cost is the gap and the size's impact together. A buy is sized on the token the pools
  hold (nobody buys more of a token than is there) and a sale on what stands against it; the figure is exact for a
  constant-product pool and an estimate for a concentrated one, and no swap is built on the estimate: the cap is held on the quote.
- Depth is every pool, and only pools that count. Coingecko's read of many tokens carries one pool per token, so the desk reads
  each token's list of pools and then every listed pool by address; until a token is counted its depth is its most liquid pool
  alone, marked as a floor. A pool counts only against SOL or a dollar stablecoin, with a trade in the last day: a pool against
  any other token inflates no depth and opens no spread, and a token priced from such a pool is not buyable here.
- The gate fails closed. Without a fresh reference, a known multiplier, a recent trade, real depth and pools that agree, nothing
  is bought, and the page says which of them is missing. The Discount Window carries its pot instead of buying blind.
- The cap is held where it matters: on Jupiter's quote and then on chain, as the swap's own minimum.
- The movers keep each source to its own figure. The order, the move, the market cap and the volume are Coingecko's (its change
  of the coin across every venue, not Solana's pools alone); the gap beside them is the desk's, and the share's own move is shown
  only when the desk's samples reach back over the window. A coin the desk does not carry is listed without a gap, never dropped.
- Not verified from the build machine: a live call to Coingecko, Jupiter or an RPC, and a Discount Window round on chain.
  `npm run parity:doctor` is that check, and [docs/parity.md](docs/parity.md) lists the known limits.

### Screenshots

| | |
|---|---|
| ![The board](docs/parity/board.png) | ![One token](docs/parity/token.png) |
| The board: every tokenized stock on a rail around par, then the table | One token: its pools, the size ladder, the ticket with the guarded buy |
| ![The Discount Window](docs/parity/window.png) | ![The studio](docs/parity/studio.png) |
| The Discount Window tried on the board: open and closed windows, with the reasons | The module in the launch studio: the basket, the cap, the sessions |

These four show the desk on live data: what embercurve.fun answered on 2 December 2026 at 09:17 UTC, replayed in this build.
The US market was in its pre-market session, which is why the rows say "Outside regular hours" and why the ticket and the window
are set to buy at any hour. Market data: Coingecko API.

## Basis: Ember's entry in Perps and Prediction Markets, a Solana Foundation hackathon

**Built from 2 December 2026 on top of Ember.** Ember already had perps and prediction modules before the hackathon (listed under
"What was there before" below); the entry is what is listed under "What was added during the hackathon".

A perp ticket shows a price and a leverage slider. It does not show what the size really costs on the book, what the position pays
every day it is held, or how likely it is to be liquidated before the trader means to close it. **Basis** is the desk that shows
those three for every perpetual on Phoenix, and opens a position only inside the limits the trader sets.

- **The desk** (`/basis`): every Phoenix perp against the index it tracks. The gap in basis points, funding hour by hour in the
  colour of the side that is paid, what holding earns a day on each side, what a fixed size costs on the real order book, a normal
  day's movement, and for SOL, BTC and ETH what the same size costs on Jupiter Perps.
- **The ticket** (`/basis/<asset>`), read risk first: the way in (half spread, the size walked through the book, the fee), the
  carry, the liquidation price, and a ruler that measures the distance to liquidation in days of the market's normal movement, with
  the trader's own risk limit hatched on it. The same position is priced on Jupiter Perps and the cheaper venue is named.
- **The guarded open**: the trader sets two limits, the most the way in may cost and the most chance of liquidation over the days
  the position is meant to be held. Outside either, nothing is built and every reason is listed. Inside both, the order carries
  the promise on chain: a price limit in ticks no fill may cross and the least amount that must fill, both held by Phoenix's
  program. The transaction is simulated before the wallet is asked to sign.
- **Carry** (`/basis/carry`): hold an asset, short the same amount on the perp, be paid by the longs while longs pay. The view
  ranks the markets by what a short has been paid and replays Ember's rule on each market's last settled week at the real cost of
  the size. It is the policy of a fee module; see "Known limits" for where the module stands.
- **Four agent tools** in Ember's PayBox plugin (`ember_basis_*`), so an agent can read the desk, price a position and propose a
  guarded open that the user signs.

Full write-up: [docs/basis.md](docs/basis.md)

### Screenshots

| | |
|---|---|
| ![The board](docs/basis/board.png) | ![One market](docs/basis/market.png) |
| The board: every perp on Phoenix against its index, funding with its week behind it, and what $10,000 costs on the book | One market: the book, what each size costs on both venues, and the ticket with its ruler and the guard |
| ![Carry](docs/basis/carry.png) | ![How it is made](docs/basis/method.png) |
| Carry: where a short is paid now, and the rule replayed on BTC's last settled week | How it is made: the source and the arithmetic of every figure, on the page |

These four show the desk on live data: what embercurve.fun answered on 2 December 2026 at 13:42 UTC, replayed in this build.
Market data: Phoenix.

### Why it belongs on Solana

- **The book is the chain's.** Phoenix is an order book that lives in a Solana program; its API serves the state the program
  holds. The size the desk walks through the book is the size the order will meet.
- **The guard is held by the program, not by a server.** The cost limit becomes a price limit in ticks and the fill rule becomes a
  least amount, both inside the order's own instruction. If the book moves between the quote and the fill, the order fills inside
  the limit or not at all. No server sits between the trader and that rule.
- **One transaction, simulated first.** A deposit of the collateral the account lacks and the order travel together, are simulated
  against the chain, and are signed by the trader's own wallet. Ember never holds a user's key.
- **Funding is a fact that settled.** Phoenix settles funding every hour in dollars per unit held, readable by anyone. Every
  funding figure on the desk is cash that was paid over the price it was paid at, not a forecast.
- **Two venues, one chain.** Jupiter Perps is read from its accounts on Solana, so "which venue is cheaper for this position over
  these days" is one question to one chain.

### Run it

Node.js 22 and npm. No key: Phoenix's market data is public.

```bash
npm ci
npm run basis:doctor          # asks the live venue what the desk asks, and prints what it read and in which units
npm run build
npm run start:demo            # http://127.0.0.1:4173/basis
```

`start:demo` is read-only: the desk in it is live (it reads Phoenix), and the guarded open runs its guard and builds nothing.
A full server (a Solana RPC in `SOLANA_RPC_URL`) builds the order for the wallet to sign. To see every screen without a network,
`npm run basis:fixtures` starts the same server on a local test upstream; each page then says "Test fixtures, not market data".
The checks: `npm run test:basis` (43 tests) and `npm run basis:smoke` (11 checks over HTTP), both offline.

### What was there before

Not part of the entry, and named here so the line is clear: the Conviction fee module and its live Phoenix adapter on Phoenix's
Rise SDK (`solana/perp.mjs`, `solana/perp-phoenix.mjs`), the Predict fee module on Jupiter Prediction (`solana/predict.mjs`), the
Jupiter Perps tools for agents (`solana/agent-perps.mjs`) and the POLY desk. Basis reuses two of them: the Rise SDK
client that builds Phoenix instructions, and the Jupiter Perps reader.

### What was added during the hackathon

New files: `solana/basis-core.mjs` (the arithmetic), `solana/phoenix-data.mjs` (Phoenix's public API, read), `solana/basis.mjs`
(the desk), `solana/basis-order.mjs` (the guarded open), `solana/carry.mjs`, `solana/basis-http.mjs`, `src/pages/BasisPage.tsx`,
`src/components/Basis.tsx`, `BasisMarket.tsx`, `BasisCarry.tsx`, `src/lib/basis.ts`, `src/styles/basis.css`,
`scripts/basis-doctor.mjs`, `scripts/basis-smoke.mjs`, `tests/basis*.test.mjs`, `tests/phoenix-data.test.mjs`,
`tests/helpers/basis-*.mjs`, `docs/basis.md`.

Changes to existing files, each small: the route mount, the logo list and one start line in `server.mjs`; two `export` keywords
in `solana/perp-phoenix.mjs`; the Basis tab, routes and one icon in `src/`; four tools in `paybox-plugin/` (1.5.0); Chinese for
every new line.

### Are the numbers right, and is the risk handled?

- **Every formula is held against something that is not itself.** The liquidation price against `calculateLiquidationPriceUsd` in
  Phoenix's own SDK, case for case; Jupiter's fee and liquidation estimate against the code Ember already runs live; the normal
  distribution against a numerical integral; the chance of touching a price against twenty thousand simulated walks; margin and
  funding against the worked examples in Phoenix's documents; the book walk, the carry replay and one whole ticket by hand.
- **Units are read, not assumed.** Phoenix's documents state its taker fee two ways and do not state the unit of its live funding
  rate. The desk decides both from the figures themselves and shows no number built on a figure it could not read. Settled funding
  is read as cash over price, which has no unit to mistake.
- **The guard fails closed.** An old book, an unknown fee, an unknown maintenance margin, no measured movement, a paused market,
  an exchange that is closed, a wallet without an activated Phoenix account: each is a refusal with its reason, never a default.
- **The limit is held where it matters.** On the tick grid, rounded the way that keeps the promise (a buy's limit down, a sell's
  up), inside the order, with the least fill beside it.
- **What the chance of liquidation is.** A walk with no drift at last week's volatility, watched continuously. Markets jump and
  trend, so it is the mildest honest estimate, and that is why it is a limit the trader sets and not a comfort the desk offers.
- **Checked on the live venue.** On 2 December 2026 `npm run basis:doctor` read Phoenix as the code expects (verdict: READY): 115
  markets, the fee as a decimal (3.5 bps on SOL), the live funding rate as a percent per eight hours, a week of settled funding and
  of hourly candles, SOL's book, Jupiter Perps from its accounts, and one ticket built on that book. [docs/basis.md](docs/basis.md)
  has the figures.
- **Known limits.** Not yet done: a guarded open built for a real wallet and signed; `npm run basis:doctor` with `--wallet` and
  `--build` is that check, and it signs nothing. The position opens in the wallet's own cross-margin
  account, where a loss on another position moves this one's liquidation price; the ticket says when the account holds others. A
  wallet needs an activated Phoenix account; the desk does not onboard. Carry is the policy, its replay and its ranking; it is not
  yet wired into the launch studio as a fee module, and the spot leg's cost in the replay is an assumption that is named.

## Start locally

Use an up-to-date **Node.js 22** installation (22.20 or newer recommended), npm, and a network connection for dependency installation. Extract the ZIP first and open a terminal **inside the `ember` folder**, beside `package.json`.

```bash
npm ci
npm run check
npm run build
npm run start:demo
```

Open **http://127.0.0.1:4173**. Leave that terminal running. The preview uses sample data, disables launches and trades, and does not need RPC credentials, an `.env` file, or a funded wallet. The keeper is forced off. Demo files are isolated under `.data-demo/`.

`npm run buil` is also provided as an alias for `npm run build`.

For editing with hot reload:

```bash
npm run dev
```

This starts the demo API on port 4173 and Vite on **http://127.0.0.1:5173**. Ctrl+C stops both. Do not also start `start:demo` on the same port.

After building and starting the demo, use a second terminal for the local integration smoke check:

```bash
npm run test:local
```

See [LOCAL_SETUP.md](LOCAL_SETUP.md) for troubleshooting, commands, and the distinction between local preview and a live deployment.

## Included interface

- Chain metrics (ui.89): the Meteora page's all-time volume and fees come from every pool's own lifetime fee counters (DBC curves and DAMM v2 pools), hourly; `npm run stats:chain` prints them with the old ledger-derived figure alongside.
- Campfire (ui.87): the community forum at `/forum`. Boards (`e/embercurve` plus the ones holders open: 5,000 $EMBER, one a day, you moderate yours), threads with polls, threaded comments, 🔥/💧 votes, `$cashtags` that unfold into the coin's live card, wallet profiles with a round avatar (jpg/png/gif, 500 KB) and an $EMBER tier tag, reports, mod queue, bans, and a word filter (adult content, slurs, scam bait, adult links). Text and emojis only, never images. Chinese throughout. Data lives in `<DATA_DIR>/forum` as JSON and survives restarts. `npm run forum:smoke` walks the whole thing over HTTP against a throwaway demo server (also part of `npm run check`).
- Markets: data-driven market cards, search, category and module filters, sorting, grid/list views, pagination, watchlists, stock ticker and the live heat line.
- Stock pairs: registered quote-token selection, company/crypto identity graphics, provider filters, mint copy, and selection carried into the launch flow.
- Launch studio: five steps, coin preview, image validation, registered-pair checks, fee previews derived from API economics, and explicit demo restrictions.
- Application shell: desktop sidebar, mobile navigation, global search, light/dark themes, wallet dialog, focus management, route recovery, and translations for the added interface strings.
- Payout safety (ui.70): every holder snapshot and every payment refuses program-derived addresses (pool, DEX and lending vaults are PDAs, never people) and Meteora's pool authorities are derived from the SDKs instead of typed. `npm run leak:report` sums what the ledger recorded as paid to those authorities before the fix.
- Curve Studio and curve shapes: the launch studio draws the bonding curve live from the SDK's own builder (`GET /api/solana/curve/preview`) and offers four shapes (classic, steady, rocket, whale wall; the last three are Meteora's 16-segment weighted curves). Before turning a shape on for a pair, ask the program itself without spending anything: `npm run config:probe -- --quote <mint> --shape all --airdrop 10` simulates every shape's `create_config` and prints the verdict per shape; `npm run solana:test-launch -- --quote <mint> --shape rocket --airdrop 10 --buy 1` then launches a real test coin on that shape (the first launch of a new shape + pair + cap creates the config, ~0.01 SOL of rent paid by the platform, reused after).
- Conviction on Jupiter Perps (ui.74): the perp-backed module trades on Jupiter Perpetuals (SOL, ETH, wBTC against the JLP pool), one derived wallet per coin, request-fulfilment aware; `npm run perp:spike:jupiter` walks the live path with real money before `EMBER_PERP_LIVE=1`.
- Council for fomode👀 (ui.72): holders of a fomode coin can vote a new trader (wallet from the directory at close), send the fees to the holders or back to the trader, or leave fomode for any module; every proposal can carry a reason, the proposer can withdraw while alone, and the cooldown between changes is 3 days.
- fomode👀: the module (the deployer picks a FOMO leaderboard trader by handle; the wallet comes from the registry, `npm run fomo:add`, checked against fomo.family) and the `/fomo` leaderboard (traders ranked by what their coins paid them, the coin list, 24h figures, `GET /api/solana/fomo/board`), in English and Chinese, mobile first. Two shapes: Standard (10% of the supply to the trader at graduation, fees to the trader) and Flame 50 / Flame 60 (half or 60% of the supply to the trader at graduation, every fee to the holders, nothing to the creator). The module is open by default; the operator can pause it (shown as paused) and the directory is managed at `/admin/fomo` by an admin wallet: change a trader's wallet, re-pin the coins already launched for it, add, remove, fix many at once, and remove every fomode coin from the site in one click (`npm run fomo:hide-all` from a shell).

Existing trading, portfolio, governance, fee-vault, payouts, and community pages remain integrated into the shared shell. Their blockchain operations still require the original deployment configuration; demo data is not a live market feed.

## Verification status

The source preflight passed. **51 UI-logic tests and 81 emergency-routing tests passed.** Translation-key validation and syntax transpilation of 60 TypeScript/TSX files passed. Isolated browser checks cover routes, common controls, and responsive layouts; they do not validate a real wallet adapter, signing, or the production chart library.

**The actual dependency installation was blocked by registry/DNS failures in the preparation environment.** `npm run check` and `npm run build` were attempted, but could not complete without the missing packages. The offline npm install-plan check accepted the package/lock configuration; that is not an install or build pass. Run the commands above on your machine before considering deployment.

Current results, exact command output, screenshots, and limitations are in [verification/RELEASE_STATUS.md](verification/RELEASE_STATUS.md). Earlier reports are preserved separately under `verification/legacy/` and are not evidence of this release passing.

## Project map

```text
src/                         React application and shared UI
src/components/redesign/      New dashboard components and identity system
src/styles/tokens.css        Original Ember color tokens (unchanged)
src/styles/redesign.css      New layouts, surfaces, mobile and focus styles
public/quote-logos/stocks/    Local stock and crypto identity SVGs
server.mjs                   Original API and production static server
solana/                      Original transaction, fee and module engine
vendor/rise/                 Required local dependency and its license
scripts/                     Local launchers, checks and original operator tools
tests/                       Emergency and UI logic regression tests
verification/                Current results plus separately archived older results
.env.example                 Original deployment configuration template
```

## POLY, the Super Intelligence (ui.330)

`/poly` is Ember's AI, POLY: she answers anything about the launchpad from the live tables and the handbook in `docs/handbook/`, drafts launches the user's wallet signs, reads the connected wallet's Ember holdings on request, runs the Polymarket desk (`/poly/desk`) and answers `@poly` in Campfire. Anyone can talk (a daily allowance by address; more for a signed wallet; most for $POLY / $EMBER holders). `POLY_AGENT_KEY` wakes her; `POLY_AGENT_MOCK=1` is a free rehearsal brain for local work, never for production. Details: [docs/poly.md](docs/poly.md).

## Jupiter Perps through PayBox (ui.331)

The PayBox plugin (`paybox-plugin/`, 1.2.0) lets an agent trade Jupiter Perps from the user's own wallet: longs and shorts on SOL, ETH and wBTC with take profit and stop loss, each action one unsigned transaction Ember builds and simulates and PayBox signs; Jupiter's keeper fills the requests and executes the TP/SL on chain. `docs/perps-agent.md` has the routes, the instructions behind each tool, the checks and the go-live steps.

## Private balances through PayBox (unreleased, plugin 1.3.0)

The plugin's twelve `ember_private_*` tools give the user's own wallet a private balance in Solana Privacy Rings (the shielded pool Helius opened on mainnet on 10 November 2026): join, deposit, send privately to another member, withdraw, merge notes, read the balance. A private send hides the amount and the token and shows who paid whom; deposits and withdrawals are public; it is confidential, not anonymous, and a swap out of the balance is three public transactions. PayBox signs every transaction with the user's wallet, and nothing leaves the balance without that signature; Ember derives the wallet's two privacy keys from `EMBER_RINGS_SEED`, so Ember can read the balance, builds its transactions, and is the only place it can be spent from (keep the seed forever). Switched off by default (`EMBER_AGENT_PRIVATE=1` after `npm run private:spike`; `exit` to wind it down without trapping a balance). `docs/private-agent.md` has the trust model, the sizes that fit a PayBox proposal, the routes, the environment and the go-live steps.

## Launches on Meteora DLMM Pro (unreleased)

Every new coin is launched in a Meteora DLMM Pro launch pool and graduates inside that same pool; the bonding-curve program (DBC) and its migration to DAMM v2 are no longer used for new launches. Coins launched before keep running on the engine they were launched on: every launch record carries its engine, and all of the curve's code is still here. What stayed the same: the $4,000 opening, the graduation caps, the tax and its split (Meteora 20%, of which a fifth to the referral account or back to the trader; the other 80% claimed by the keeper and routed by the module), the 10% migration fee to its vault, one signature from the creator, Block 0 (now the opening block), the Sniper Shield, the Graduation Airdrop, the Finisher, the Gift, the eight curve shapes, the toll coins and the fee modules. The curve sells and raises what the DBC curve of the same launch did, within one price tick.

What is different: the creator's transaction makes the coin and pays the pool's rent, and the platform key creates the pool and seeds it in the seconds after (trading opens for everyone at the same instant, about 36 seconds later); a launch costs about 0.07 SOL (0.12 with a shaped curve), part of which returns at graduation; a pair token other than SOL or USDC needs Meteora's token badge before a launch can open on it; for its first 30 days a pool takes liquidity and limit orders from the platform only (`SOLANA_DLMM_LP_DELAY_DAYS`: the most Meteora's program allows), because in a pool of price ranges a narrow band around the price takes most of the fees for little money, and after those days nothing keeps other liquidity out; and Curve Guard, Gravity Fee, Self-deepening, Founder's Buy, the Deep Pool and LP rewards modules, and the four DLMM Pro book modules on a SOL pair are not available on new launches. `SOLANA_LAUNCH_ENGINE=dbc` sends new launches back to the curve program.

`npm run test:dlmm` (in `npm run check`) executes every transaction the engine builds on Meteora's own dlmm-pro binary in LiteSVM; nothing was sent to mainnet. `npm run dlmm -- status | pairs | cost | resume | graduate` is the operator's view. The whole of it, with what to set and what to check before opening launches: [docs/dlmm-launch.md](docs/dlmm-launch.md).

## Fee modules on Meteora DLMM Pro (unreleased)

Four modules put a coin's creator side to work on the coin's own Meteora DLMM Pro pool, the coin against SOL: The Wall (limit bids under the price; what they buy is burned), Bedrock (liquidity locked under the price for good), Farm (a daily SOL stream for liquidity providers) and Citadel (all three). Off by default (`EMBER_DLMM_PRO=0`); the program is in beta. `npm run pro:fixture` then `npm run test:pro` runs every transaction against Meteora's program binary (on your own computer or in CI, about 1.5 GB of memory: not in a shell on the server); `npm run pro:spike` rehearses on mainnet with small amounts; `npm run pro:status` shows every coin's book. Guide, settings, costs and what is not verified: [docs/dlmm-pro.md](docs/dlmm-pro.md).

## The Hearth look (unreleased)

The site's default look: a glass bar with a live line of trades and payouts under it, Markets that open on what the whole place is doing and draw every coin's chart as flame, and a front door with a fire drawn by one shader. Front end only. The two earlier looks stay in the build: `?look=foundry` and `?look=classic` on any URL bring them back, `?look=hearth` returns. Every rule of the look is scoped to `html[data-look=hearth]` in `src/styles/look-hearth.css`. After changing a small font size in a classic stylesheet, run `node scripts/hearth-legible.mjs`. Guide: docs/hearth.md.

## Side projects (unreleased)

A side project is a site on its own domain with one coin of its own on Ember; Holdfast is the first. `SOLANA_SIDES=holdfast=<admin wallet>` names it. `GET /api/solana/side/holdfast` answers everything the side's site shows in one call (the terms, where the fee goes, the coin's market row, its DLMM Pro card, its ledger and that ledger by day), and `POST /api/solana/side/holdfast/launch` launches its coin for the admin wallet only, once, in a fixed shape: 3% fee, Citadel, paired with SOL, nothing to the creator. The side's origin goes into `SOLANA_CORS_ORIGINS`. The demo answers the same routes and signs nothing. `npm run test:side` runs without a chain; a launch on mainnet through this route has not been run from here. Guide: [docs/side-projects.md](docs/side-projects.md).

## Block 0 (unreleased)

The rule of every launch, against bundled launches. Block 0 is the block a coin is created in; a buy that lands in it is the earliest there can be and is nearly always a bundle (the creation and the buys handed to the block builder together). On every coin launched here, whatever its module, pair or add-ons and whether the studio, an agent or a side launches it, every swap in the creation block pays 90% and every swap after it pays the coin's tax: one period of one slot at 90% in the coin's own Meteora DBC config, on the slot clock, with the floor-fee exception for a buy inside the creation transaction switched off, so the pool program charges it to everyone, the creator included. A coin with a Sniper Shield carries it in the Shield's own schedule, which starts at 90%, and there is no Founder's Buy any more. The creation block of every new coin is read once from the chain and shown on the coin page (who bought in it, what they spent, what the pool took), and the volume figures and the chart are corrected by it. `npm run test:block0` runs the logic anywhere; after `npm run block0:fixture` it also runs the configs, a bundle, the next slot, a buy inside the creation, a Shield, a toll coin, a referral and a sale against Meteora's own program build in LiteSVM (Linux, macOS or WSL). `npm run block0:doctor` asks the deployed program the same questions by simulation, signing and sending nothing; `npm run block0:scan` prints any coin's creation block. `SOLANA_BLOCK0=optin` makes it the creator's choice on a server and `SOLANA_BLOCK0=0` turns it off. Write-up, limits and where the fee goes: docs/block0.md.

## Lens and Watch for the Seeker app (unreleased)

The server half of two features of the Ember Seeker app, which has its own repository. **Lens** reads any Solana token before a buy: `GET /api/solana/lens?q=<a mint, a pool, a link, a Solana Pay request, a ticker>` answers a verdict in words with the findings behind it, each with its source; who bought in the token's first block, its first ten blocks and its first minute, and whether they still hold; the largest holders named for what they are; and liquidity in and out. **Watch** follows the tokens a wallet chooses (signing in is one signed message, no transaction), checks them once a minute and pushes an alert through Expo's push service when a price, the liquidity or a top holder moves. Both read Coingecko's onchain API with this server's `COINGECKO_API_KEY`, so the phone holds no key, and nothing else needs setting. A third feed beside Trending and New, **Screens** (`GET /api/solana/lens/feed?kind=screen`), lists the tokens on Solana that pass a filter through Coingecko's megafilter for coins: seven screens on offer (runners, dips that still trade, small caps, low float and others) or bounds of one's own, each row tied to its mint and to the dollars in its pools so it opens in Lens like any other. They share one file with Parity, the Coingecko client (`solana/coingecko.mjs`), which grew for them. `npm run test:lens` and `npm run lens:smoke` run offline on fixtures; `npm run lens:doctor` is the live check with your key and has not been run from here. Write-up, thresholds, settings and limits: [docs/lens.md](docs/lens.md).

## Live deployment

`npm start` retains the original configured server behavior; it is **not** the safe demo launcher. Review `.env.example`, [ORIGINAL_OPERATIONS.md](ORIGINAL_OPERATIONS.md), [EMERGENCY_FEES.md](EMERGENCY_FEES.md), and the existing operational safeguards before using keys or enabling a keeper. No deployment, real signing, transfer, or live-chain simulation was performed for this UI release.

The launch preview uses the fee split returned by the backend. The backend default is **50% creator/module, 30% platform, and 20% Meteora, as shares of the trade fee**, not shares of trade principal. Deployment overrides remain unchanged.

Local identity SVGs are presentation artwork, not a token registry or proof of affiliation. The actual mint addresses and availability come from the backend quote registry. Some identity marks are simplified; keep appropriate trademark/branding review in your production process.
