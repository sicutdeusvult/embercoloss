# API and integration guide

The Node HTTP server is the same-origin application backend. Use the local fixture or sample launcher, not a configured production service. `GET /healthz` is the readiness check. The app expects the API beneath `/api/solana/` and the SPA routes served from the built `dist/` folder.

| Local read route | Purpose |
| --- | --- |
| `/healthz` | Application mode, keeper state, release, and the engine new launches run on (`engine: "meteora-dlmm-pro"`) |
| `/api/solana/markets` | Sample or configured market list |
| `/api/solana/quotes` | Quote pair and economics configuration; `launchEngine` and a `dlmm` block (seconds to the opening, the 30-day liquidity delay, what a launch costs) describe a new launch |
| `/api/solana/parity` | Parity board and reference/session details |
| `/api/solana/parity/status` | Provider, fixture and census status |
| `/api/solana/parity/asset/NVDAx` | Fixture token-specific details |
| `/api/solana/parity/window` | Window simulation and decisions (query parameters in module docs) |
| `/api/solana/basis` | Basis desk, markets and funding |
| `/api/solana/basis/market/SOL` | Market-specific details |
| `/api/solana/basis/status` | Provider and demo status |
| `/api/solana/basis/carry` | Carry simulator and ranking |

Example on the running fixture server:

```bash
curl http://127.0.0.1:4173/healthz
curl http://127.0.0.1:4173/api/solana/parity
curl http://127.0.0.1:4173/api/solana/basis
```

Windows PowerShell users can use `Invoke-RestMethod` or `curl.exe`. The offline tour intentionally implements none of these APIs. Synthetic providers are wired through the original test helpers, not remote services. See [Parity docs](parity.md), [Basis docs](basis.md), and the code for exact field shapes and guard semantics. No live signing or administrative requests are part of this guide.

## Lens and Watch

The Seeker app's two features are plain HTTP on the same server, written up in [lens.md](lens.md). They have their own fixture server, because they read a Coingecko-shaped provider of their own:

```bash
npm run lens:fixtures -- --port 4176
curl "http://127.0.0.1:4176/api/solana/lens/status"
curl "http://127.0.0.1:4176/api/solana/lens?q=%24RUGGY"
```

| Route | Purpose |
| --- | --- |
| `GET /api/solana/lens/status` | Whether Lens is reading a provider, on which plan, and whether the answers are fixtures |
| `GET /api/solana/lens?q=<mint, pool, link, Solana Pay request, ticker>` | One reading: the verdict, the findings with their sources, the first buyers, the holders, the liquidity. A ticker more than one token owns answers `candidates` instead; what cannot be read answers 400 or 404 with the reason in words |
| `POST /api/solana/watch/challenge`, `POST /api/solana/watch/session` | Sign in: a message in Sign in with Solana's layout, then the wallet's signature of it. No transaction |
| `POST /api/solana/watch/list`, `/watch/add`, `/watch/rules`, `/watch/remove`, `/watch/seen`, `/watch/signout` | A wallet's watchlist and its alerts; the session travels in the body |
| `POST /api/solana/watch/device`, `/watch/device/remove`, `/watch/test` | The device's Expo push token and a test alert |
| `GET /api/solana/watch/status` | Counts and the last round; no wallet and no token |

`$RUGGY` is one of the made-up tokens of the fixture set, not a market. On a demo server Watch asks for no signature and keeps its lists in memory. `npm run lens:smoke` walks all of this over HTTP and stops.

## Launches, for indexers and terminals

A configured server describes how its launches can be recognized at `GET /api/solana/configs`. The answer keeps the curve program's configs for the coins launched on it and adds a `dlmm` block for the DLMM Pro engine: the program, the platform wallet that pays for every pool and owns its positions, the launch signer, the memo `ember-launchpad:<SYMBOL>`, and the two transactions the launch signer is on (the one that creates the mint and the one that creates the pool). The sample server has no platform wallet and answers a short placeholder without that block. A market row carries its coin's `engine`: `dlmm` for a coin launched this way, `dbc` for a coin on the curve program (every coin of the sample set). The full description is in [dlmm-launch.md](dlmm-launch.md#for-indexers-and-terminals).

## Optional components

`paybox-plugin/` has a separate package and lock. Its source, documentation and tests are included, but installation/compilation and service registration were not verified in this release preparation. Do not use a funded wallet or connect a live agent for judging. Rust programs and test harnesses are kept in `programs/`; the app demo uses the JavaScript/TypeScript project and does not deploy Rust binaries. Third-party dependencies and their licenses must be reviewed before redistribution.
