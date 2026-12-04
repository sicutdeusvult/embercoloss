# Hackathon submission and judge walkthrough

## Copy-ready title

**Ember: Solana's launchpad with transparent market and risk desks**

## Short description

Ember combines a Meteora-powered Solana token launchpad with Parity, a tokenized-stock premium and liquidity desk, and Basis, a perpetuals cost, funding and liquidation-risk desk. Both show the assumptions and reasons behind transaction guards and can be evaluated through keyless local fixtures.

## Why it exists

A token chart does not explain the underlying share multiplier, executable liquidity or order-size impact. A perp ticket may not communicate its all-in entry cost, daily funding or liquidation distance. Ember organizes these facts into decision-oriented interfaces. The project already included the launchpad, its fee modules, integrations, and community tools; Parity and Basis add specific analytics and guarded workflows rather than claiming the entire platform as new hackathon work.

## Entry scope (from supplied source)

| | Parity | Basis |
| --- | --- | --- |
| Event | Long Tail, CoinGecko API and Superteam | Solana Foundation Perps and Prediction Markets |
| Original contribution start | 1 December 2026 | 2 December 2026 |
| Problem | Raw token price vs. share value; size and pool eligibility | Entry cost, funding, collateral and liquidation model |
| Key integrations | CoinGecko, Solana Token-2022, Jupiter, optional Pyth | Phoenix/Rise, Jupiter Perps, Solana |
| New math/handlers | `parity-core`, `parity`, `parity-http`, `window` | `basis-core`, `basis`, `basis-order`, `basis-http`, `carry` |
| Application surface | `/parity`, `/parity/window`, `/parity/method` | `/basis`, `/basis/carry`, `/basis/method` |
| Demo evidence | Original supplied screenshots and synthetic fixture APIs | Original supplied screenshots and synthetic fixture APIs |

Confirm which entry is being submitted and adapt the title to that track. Do not claim a live on-chain demonstration unless you have tested and recorded it separately. The package prep adds docs, guardrails and a local tour; this is not evidence of original hackathon work dates.

## Suggested 3-minute presentation

| Time | Show | Explain |
| --- | --- | --- |
| 0:00–0:25 | Markets and pair picker | One launchpad on Solana, with original DBC-to-DAMM architecture |
| 0:25–1:05 | Parity board and one token | Share normalization, basis points, depth and why a quote can be refused |
| 1:05–1:25 | Discount Window | Simulated spend vs. carry forward under a cap |
| 1:25–2:10 | Basis board and ticket | Mark vs. index, order book, funding and modeled liquidation distance |
| 2:10–2:30 | Carry desk | Illustrative spot and short-leg allocation; risks and assumptions |
| 2:30–3:00 | Architecture and test report | Reproducible local demo with no real keys; limitations are explicitly disclosed |

If install is not possible, show `npm run tour` instead and state that it is the offline calculation exhibit, not the full web app. Never present fixture prices or modeled yields as live market performance. Add your own demo video, team information, live link (only if current and verified), and event-specific eligibility details to the submission portal.

## Next steps

- Validate npm install/build and all fixture smoke checks on clean Node 22 and 24 machines.
- Test wallet flows and configured providers in a separate non-production environment, without copying deployment credentials into the repo.
- Obtain license and third-party artwork review, verify event-specific attribution, and document exact tested release commit.
