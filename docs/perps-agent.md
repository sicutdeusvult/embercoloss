# Jupiter Perps for agents (ui.331)

The PayBox plugin's `ember_perp_*` tools let an agent (Claude, GPT, Grok inside PayBox) trade Jupiter Perps' JLP markets from the
user's own wallet: longs and shorts on SOL, ETH and wBTC against the JLP pool at the oracle price, with take profit and stop loss.
The server side is `solana/agent-perps.mjs`; the plugin side is `paybox-plugin/src/plugin.ts` (1.2.0). This page is the operator's.

## What runs where

- **Ember's server** reads the chain (the four custodies, the Doves oracle feeds, a wallet's position PDAs and its `PositionRequest`
  accounts) and builds one unsigned transaction per action for the user's wallet, then **simulates it** through `SOLANA_RPC_URL`
  (`sigVerify` off, a fresh blockhash) and answers with the program's own error in words when it would fail. No key is involved: the
  user's wallet is the fee payer and the only signer. Nothing new is stored.
- **PayBox** shows the transaction, asks for the passkey, signs and broadcasts.
- **Jupiter's keeper** fills the request a few seconds later (the request-fulfilment model) and executes the take profit / stop loss
  trigger orders when the oracle crosses them, whether or not the agent is online.

Requirements on the server: `SOLANA_RPC_URL` (a Helius or equivalent endpoint that answers `getProgramAccounts` with a memcmp filter on
the perps program, as the keeper's RPC already does) and, for the swap floor when the user pays with a token other than the collateral
token, Jupiter's quote API (`JUPITER_API_KEY` as for the swaps). Optional: `AGENT_PERP_MAX_LEVERAGE` (100; Jupiter allows 250).

## Routes (`/api/solana`)

| route | answers |
|---|---|
| `GET /agent/perps/markets` | mark, open/close fee bps, price-impact scalar, hourly borrow rate (long / short), liquidity, limits |
| `GET /agent/perps/positions?wallet=` | positions with PnL, fees owed, net value, liquidation price, orders; `pending` requests |
| `POST /agent/perps/open` | `{ sender, market, side, collateral, pay_with, leverage \| size_usd, slippage_bps, take_profit, stop_loss }` |
| `POST /agent/perps/tpsl` | `{ sender, market, side, take_profit, stop_loss, size_pct, receive, replace }` |
| `POST /agent/perps/close` | `{ sender, market, side, pct \| size_usd, receive, slippage_bps }` |
| `POST /agent/perps/collateral` | `{ sender, market, side, add, pay_with }` or `{ sender, market, side, remove, receive }` |
| `POST /agent/perps/cancel` | `{ sender, request }` |

Every write answers `{ transactionBase64, versioned: false, action, …figures, simulated, warnings, next }`; `next` names the tool the
agent should call afterwards (read the position after ~15 s, set the TP/SL once filled, cancel a request still pending after a minute).
`GET /agent` reports `version: "3"` and a `perps` block. The demo server (`SOLANA_DEMO=1`) answers every route with canned marks, one
SOL long per wallet and memo transactions.

## The instructions behind the tools

| tool | instruction | notes |
|---|---|---|
| open, add collateral | `createIncreasePositionMarketRequest` | collateral in SOL (wrapped in the same transaction, the wrapper closed after) or USDC; `jupiterMinimumOut` from a Jupiter quote when the keeper must swap; `priceSlippage` a ceiling (long) or floor (short) `slippage_bps` from the mark |
| close, partial close, withdraw collateral | `createDecreasePositionMarketRequest` | `entirePosition` for a full close, else proportional size and collateral; proceeds in USDC through the pool's internal swap (a floor from the expected value) or the collateral token |
| take profit, stop loss | `createDecreasePositionRequest2` (`requestType: Trigger`) | long: TP triggers at or above, SL at or below; short: the reverse. `custodyDovesPriceAccount` is the custody's aggregated Doves feed (the single feed when the program refuses it in simulation), `custodyPythnetPriceAccount` the custody's oracle account. The existing order of the same kind is cancelled in the same transaction |
| cancel | `closePositionRequest` | owner-signed; the tokens of an unfilled increase and the rent come back |

The reads use the vendored IDL (`solana/vendor/jupiter-perps-idl.json`): the liquidation price is Jupiter's formula (size / protocol max
leverage + close fee + borrow fee against the collateral), the borrow rate the linear-or-jump curve of the reference repository, the
price impact fee `ceil(size × 10,000 / tradeImpactFeeScalar)` bps.

## Checks

- `node scripts/agent-perps-test.mjs`: 43 checks without a network (accounts encoded with the IDL coder; every proposal decoded back).
- `npm run check` runs it, plus the plugin smoke against a demo Ember (all of its tools).
- The mainnet dry run, from `paybox-plugin/` with a live local Ember and your RPC: `SOLANA_RPC_URL=… EMBER_API=http://localhost:4321
  npm run dryrun -- --sender <yourPayBoxWallet> [--perp-collateral 0.05 --perp-leverage 2]`. It reads the markets and your positions,
  builds and simulates a SOL long for your wallet (nothing is sent), and when the wallet holds a position also a TP/SL, a 25% close, a
  collateral top-up and a cancel.

## Going live

1. Deploy Ember `1.39.0-ui.331` (the routes). Set `AGENT_PERP_MAX_LEVERAGE` only to lower the 100x ceiling.
2. On developer.paybox.sh upload `paybox-plugin/dist/plugin.mjs` (version 1.2.0), Test & configure (host `embercurve.fun`, unchanged),
   Validate transaction, Submit. Users re-enable the plugin once.
3. First real trade: a small SOL long at 2x with a take profit and a stop loss, read the position, close it. Every transaction goes
   through the passkey; the keeper's fill shows in `ember_perp_positions` within about 15 s.

Beta markets (JUP, HYPE, ZEC, SPCX, SNDK, SKHYNIX) run on GUM's orderbook engine with USDC collateral and no take profit / stop loss
yet; they are refused in words and are a later milestone (GUM's API, docs.gum.ag).
