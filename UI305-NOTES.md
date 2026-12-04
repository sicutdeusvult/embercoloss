# ui.305 · FUSE: coins launched through pump.fun's program, with Ember's modules attached

A sixth pick on the sidebar and a sixth door on the front page. While Fuse is the pick, the studio launches a coin with pump.fun's own
program (`create_v2`, through its official SDK), the coin lives on pump.fun's bonding curve and graduates to PumpSwap by pump.fun's rules,
and the creator fee pump.fun pays runs one of Ember's modules. Ember never holds the liquidity, never writes a rule on the mint, and never
reads pump.fun's website or web APIs: every read is an account on chain, every write an instruction the program publishes.

## How the money moves

- **pump.fun's fees stay pump.fun's.** Every curve trade pays 1.25% to the program: 0.95% protocol, 0.30% creator. On PumpSwap the creator
  fee is a market-cap tier (0.95% down to 0.05%), read from the fee config account on chain, never hard-coded.
- **The creator is Ember's platform wallet.** `create_v2` takes the creator as instruction data (not a signer), so the human's wallet
  creates the coin, pays the rents and is the creator on Ember's record, while the creator fee accrues to the platform wallet.
- **Per-coin attribution through pump.fun's fee sharing.** A plain creator vault pools every coin of one creator. The keeper therefore
  attaches a sharing config to every coin once (`create_fee_sharing_config`, platform-signed, idempotent): from then on this coin's
  creator fee accrues in its own vault (`[creator-vault, sharing_config]`), shareholders `[(platform, 100%)]`.
- **The claim.** Every five minutes, when the vault (plus the un-swept curve bucket of v3 trades, plus PumpSwap's bucket after graduation)
  is worth `PUMP_MIN_CLAIM_USD` (0.25), the SDK's distribution instructions sweep, consolidate and pay it to the platform wallet in one
  transaction; the exact amount is read back off the chain and written to the ledger (`engine: 'pump'`, `source: pump-creator-fee` or
  `pumpswap-creator-fee`). A claim whose confirmation timed out is parked in `.data/pump-keeper.json` and settled from the chain next tick.
- **The split.** The claim follows the Solana rail's policy (`solana/policy.mjs`): the module's share (60% for a Holder rewards coin that
  gives holders everything, 40% for Keep it and Split, the usual table) runs the round through `routeShare`, the platform's part is booked
  to the treasury pile the existing treasury sweep moves out.
- **The Ember interface fee (the "extra tax", no hooks).** `PUMP_INTERFACE_FEE_BPS` (default 100 = 1%) on every buy and sell signed
  through Ember: a plain transfer to the platform wallet inside the same transaction, off the top of a buy, off the proceeds of a sell.
  `PUMP_INTERFACE_POT_BPS` (default 5000) of it joins the coin's module pot, the rest the treasury. The indexer reads each trade's fee back
  off the chain by the platform wallet's balance delta (nothing is trusted from the client); the keeper books it on its next visit. A trade
  signed on pump.fun's site, on Jupiter or anywhere else pays Ember nothing, and nothing is written on the mint.
- **Optional launch fee.** `PUMP_LAUNCH_FEE_SOL` (default 0): a flat transfer from the creator to the platform wallet in the launch
  transaction. The launch transaction's own fee is never booked as an interface fee.

## The modules

Offered (they live entirely in the fee round): Holder rewards, Keep it, Split, SuperLotto, Ghost, Veil, Diamond Hands, Sister coin, Gacha,
Stock Basket, X Money, EMBER Booster. The studio uses the Solana rail's own module designer narrowed to them, with the lines that spoke of
Meteora's tax swapped for creator-fee ones.

Not offered, with the reason shown in the studio and returned by the server: Buyback & burn and Dip Defender (buy the coin on Ember's own
curve), Top Buyer Bounty (ranks the Meteora pool's trades), Deep Pool and LP Farm (lock a DAMM v2 position), Milestone Vault (the Meteora
graduation cap), fomode (curve leftover at a Meteora graduation), the toll family (a Token-2022 transfer fee Meteora DBC writes), the bell,
Floor and Tessera families (pair-bound), the HOOK games (rules on the mint), and Conviction, Predict, the Furnace, YOLO and the Paper Mill
(their lanes read the Meteora launch book; next on this rail).

## Trading

Curve buys and sells use the program's v3 trade instructions (`buy_exact_quote_in_v3`, `sell_v3`): the trader's wallet is the only signer,
prices and fees are the program's own, the Ember fee rides as one extra instruction. Paying with the other pair token (USDC into a SOL
coin, or SOL into a USDC coin) rides the ui.302 router: the Jupiter leg, then the curve buy with the Ember fee inside, one transaction.
Once the curve is complete the coin trades on PumpSwap and Ember routes it through Jupiter like any graduated coin (no interface fee on
that path in this release; the creator fee still flows through the sharing config).

## Pages

- The front door: a Fuse card ("launches through pump.fun's program"). The sidebar: six chips. The pick rewrites the shared reads to
  `/api/pump/*`; everything else stays on the Solana rail.
- The studio (`/launch` under the Fuse pick): coin, pair (SOL or USDC, with the SOL to complete and the opening cap read from `Global`),
  module, review (fees in words, an optional first buy inside the launch transaction at the opening price with no Ember fee on it), one
  signature.
- The token page: the Fuse card (the curve or PumpSwap, the creator fee now, what waits on chain, the Ember fees to book, the sharing
  config, links to the curve, the config, the pool and the coin's pump.fun page) above the Solana module card, creator panel and share
  calculator. Like the Whirlpool coins, a Fuse coin IS a Solana coin: the Solana rail lists it and answers for it (reads, swaps, buys, the
  admin console's edits and kicks), so it opens from any pick.

## Switching it on (Render)

```
PUMP_ENABLED=1
# optional knobs
PUMP_INTERFACE_FEE_BPS=100       # the Ember fee on trades signed through Ember (0 to 500)
PUMP_INTERFACE_POT_BPS=5000      # the part of it that joins the coin's pot
PUMP_LAUNCH_FEE_SOL=0            # a flat launch fee, 0 = none
PUMP_MIN_CLAIM_USD=0.25          # creator fees under this wait on chain
PUMP_KEEPER_INTERVAL_MIN=5
PUMP_INDEXER_SECONDS=25
```

The keeper starts with the server when `SOLANA_KEEPER_ENABLED=1` (the same switch as the Meteora keeper). The admin console's kick and
claim work on a Fuse coin (`fuse · claimed … · fees … · routed …`).

## Verify with a throwaway coin before announcing

1. Launch a coin from the Fuse studio with a small first buy. Check on Solscan: the mint is Token-2022 with the metadata pointer, the
   bonding curve exists, `creator` is the platform wallet. Open the coin on pump.fun's site: the name, ticker and artwork show (the
   metadata URI is Ember's pin).
2. Watch the first keeper visit (`[pump] tick`): `sharing config attached · <sig>`. On Solscan the sharing config PDA exists; the row on
   the token page says "attached".
3. Buy and sell small amounts on Ember. Solscan shows the transfer to the platform wallet in each trade; the Fuse card's "Ember fees to
   book" rises; the next keeper visit logs `… of interface fees booked (… to the pot)`.
4. Trade enough for the creator fee to pass the floor (a few SOL of volume at 0.30%); the keeper logs `claimed … of creator fees · <sig>`,
   the ledger shows the claim, the module card's pot rises, the round pays at its slot.
5. Buy with the other pair token (USDC into a SOL coin): one transaction, Jupiter leg then the curve buy.
6. If a USDC pair is used: the platform wallet's USDC account exists (the fee transfer creates it idempotently), the claim pays USDC.

Not yet verified live (needs the throwaway): that pump.fun's site lists a third-party-created coin with Ember's metadata URI, the compute
budget of the distribution transaction on a graduated coin, and the `buy_exact_quote_in_v3` minimum on a near-complete curve (synthetic
migration). None of these can strand money: a failed claim stays in the vault, a failed trade never leaves the wallet.
