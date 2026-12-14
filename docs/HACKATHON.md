# Hackathon submission and judge walkthrough

## Copy-ready title

**Ember: Solana's launchpad with transparent market and risk desks**

## Short description

Ember is a Solana token launchpad on Meteora (new launches open in DLMM Pro launch pools) with three pieces of hackathon work on top of it: Parity, a tokenized-stock premium and liquidity desk; Basis, a perpetuals cost, funding and liquidation-risk desk; and Lens and Watch, the server half of the Ember Seeker app, which reads a token before a buy and alerts a wallet when a watched token moves. Each shows the assumptions and sources behind what it says and can be evaluated through keyless local fixtures.

## Why it exists

A token chart does not explain the underlying share multiplier, executable liquidity or order-size impact. A perp ticket may not communicate its all-in entry cost, daily funding or liquidation distance. A token address pasted into a phone says nothing about who bought in its first block or whether there is a way out. Ember organizes these facts into decision-oriented interfaces. The project already included the launchpad, its fee modules, integrations, and community tools; Parity, Basis, and Lens and Watch add specific analytics and guarded workflows rather than claiming the entire platform as new hackathon work.

## Entry scope (from supplied source)

| | Parity | Basis | Lens and Watch |
| --- | --- | --- | --- |
| Event | Long Tail, CoinGecko API and Superteam | Solana Foundation Perps and Prediction Markets | Long Tail, the track for Seeker apps with Coingecko data |
| Original contribution start | 1 December 2026 | 2 December 2026 | 1 December 2026 |
| Problem | Raw token price vs. share value; size and pool eligibility | Entry cost, funding, collateral and liquidation model | What a buyer cannot see in an address: traps, first buyers, holders, exit liquidity; then what changes after the buy |
| Key integrations | CoinGecko (onchain, real-world-asset, from 11 December the megafilter for coins, from 14 December the wallet endpoints: balances, PnL, trades), Solana Token-2022, Jupiter, optional Pyth | Phoenix/Rise, Jupiter Perps, Solana | CoinGecko onchain API, from 11 December the megafilter for coins, from 14 December the four wallet endpoints; Sign in with Solana message, Expo push |
| New math/handlers | `parity-core`, `parity`, `parity-http`, `window` | `basis-core`, `basis`, `basis-order`, `basis-http`, `carry` | `lens`, `lens-wallet`, `watch`, `lens-http`, and the shared `coingecko` client |
| Application surface | `/parity`, `/parity/movers`, `/parity/wallet` (any wallet, read from its address), `/parity/window`, `/parity/method` | `/basis`, `/basis/carry`, `/basis/method` | `GET /api/solana/lens`, `/api/solana/lens/feed` (trending, new and, from 11 December, screens), `/api/solana/lens/wallet` (from 14 December, a wallet reading), `/api/solana/watch/*` (the screens are in the Seeker app, which has its own repository) |
| Demo evidence | Original supplied screenshots and synthetic fixture APIs | Original supplied screenshots and synthetic fixture APIs | Synthetic fixture APIs (`npm run lens:fixtures`); no app build in this repository |

Confirm which entry is being submitted and adapt the title to that track. Do not claim a live on-chain demonstration unless you have tested and recorded it separately. The package prep adds docs, guardrails and a local tour; this is not evidence of original hackathon work dates.

## Platform update that is not a hackathon entry

Between the first upload of this repository and this one, the launchpad's engine changed: every new coin opens in a Meteora DLMM Pro launch pool and graduates inside that same pool, where earlier coins used the Dynamic Bonding Curve program and migrated to a DAMM v2 pool. Fees, the tax split, Block 0, the Sniper Shield, the curve shapes and the fee modules were carried over. It is described in [dlmm-launch.md](dlmm-launch.md) and tested by `npm run test:dlmm`. Present it as the platform the entries run on, not as hackathon work, unless the organizers say otherwise.

## Suggested 3-minute presentation

| Time | Show | Explain |
| --- | --- | --- |
| 0:00–0:25 | Markets, pair picker and launch studio | One launchpad on Solana; a new launch opens in a Meteora DLMM Pro launch pool and stays in it after graduation |
| 0:25–1:05 | Parity board and one token | Share normalization, basis points, depth and why a quote can be refused |
| 1:05–1:25 | Discount Window | Simulated spend vs. carry forward under a cap |
| 1:25–2:10 | Basis board and ticket | Mark vs. index, order book, funding and modeled liquidation distance |
| 2:10–2:30 | Carry desk, or a Lens reading in the Seeker app | Illustrative spot and short-leg allocation; or a verdict with the source of every finding |
| 2:30–3:00 | Architecture and test report | Reproducible local demo with no real keys; limitations are explicitly disclosed |

If install is not possible, show `npm run tour` instead and state that it is the offline calculation exhibit, not the full web app. Never present fixture prices or modeled yields as live market performance. Add your own demo video, team information, live link (only if current and verified), and event-specific eligibility details to the submission portal.

## Next steps

- Repeat the checks in [verification/RELEASE_STATUS.md](../verification/RELEASE_STATUS.md) on your own machine, read the CI run of that commit on GitHub (the launch-engine job runs on an ARM runner), and record both against the commit you submit.
- Test wallet flows and configured providers in a separate non-production environment, without copying deployment credentials into the repo. `npm run lens:doctor` is the live check of Lens with your own Coingecko key.
- Obtain license and third-party artwork review, verify event-specific attribution, and document exact tested release commit.
