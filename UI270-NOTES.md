# ui.270 · The Floor: operator notes

Four modules, PreStocks pairs only, paid once a day at the 4 pm New York close in the pre-IPO share. Nothing to set: they are
open the moment this build is deployed. Everything below is optional or for checking.

## What runs where

- The round is `routeShare` in `solana/modes.mjs` (the `FL.isFloorMode(mode)` branch), on the same bell as the IPO Bell: the keeper's
  normal visits settle it within 30 minutes of the close. The inputs come from `solana/floor.mjs` (pure planners), Campfire
  (`cashtagActivity`), the referral ledger (`dayReferrals`), the call store (`.data/floor-calls.json`, next to the modes file) and the
  PreStocks feed (`PRESTOCKS_METRICS_URL`, Jupiter's price as the fallback).
- A close with nobody to pay carries the pot (`silent` counts up on the mode row under `floor`); after 3 silent closes the pot goes to
  every holder by balance. A pot under $10 waits, like any holder round.
- 🪧 Billboard's placement share is routed through the Booster on the side pot `<pool>#billboard` (swapped to $EMBER, burned). If Jupiter
  has no route from the share to $EMBER at that moment the side pot keeps it and retries on the next visit. The Home strip reads
  `GET /api/solana/billboard` (yesterday's spend, weighted). The @embercurve post goes out only when posting is already enabled
  (`EMBER_X_NOTIFY=1` + the X keys, the same switch the X Money notices use); `FLOOR_X_POST=0` silences it for the Floor only.

## Optional env

- `FLOOR_MIN_USD` (default 10): the pot floor for a close.
- `FLOOR_MAX_RECIPIENTS` (default 300): wallets paid per close.
- `FLOOR_X_POST` (default 1): the Billboard post from @embercurve when posting is enabled.
- `FLOOR_CALLS_FILE`: where the Price Target calls live (default next to the modes file).

## Checking a coin

- `npm run coin:kick -- <coin> --dry` prints the plan for the day that would settle now: eligible holders, items, referrers, calls, the
  oracle price, who would be paid and how much, without paying.
- The token page ticket shows today's standings live (who talked, who shared, who called, which posts are hot) and the last close with
  the winners; the ledger row of each close carries `floor: { close, winners, oracle, … }`.
- A Price Target call: `POST /api/solana/floor/call { pool, price }` with the Campfire bearer token (the coin page's "Call the close"
  box does this; one call per wallet per close, the latest counts). Only holders' calls count at the close.

## Tomorrow's DBC 0.2.2 cutover

The four modules do not depend on it: PreStocks pairs already launch today. The Tessera four (Mosaic, Relay, Pulse, Flyers) are the next
shipment and need the cutover for their pairs.
