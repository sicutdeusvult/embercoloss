# Basis: the perps desk

Ember's entry in **Perps and Prediction Markets**, a Solana Foundation hackathon. Built from 2 December 2026.

A perp ticket shows a price and a leverage slider. Three things decide how the trade ends, and the ticket shows none of them: what
the size really costs on the book, what the position pays every day it is held, and how likely it is to be liquidated before the
trader means to close it. Basis is the desk that shows those three for every perpetual on Phoenix, and opens a position only inside
the limits the trader sets.

| Where | What |
|---|---|
| `/basis` | The desk: every Phoenix perp against its index, funding, the cost of a size, a normal day's movement |
| `/basis/<asset>` | One market in full, and the ticket with the guarded open |
| `/basis/carry` | Carry: where a short is paid, and Ember's rule replayed on a settled week |
| `/basis/method` | How every number is made, on the site itself |
| `ember_basis_*` | Four tools in Ember's PayBox plugin |

## Who it is for

Someone about to open a leveraged position on Solana who wants to know, before signing: what does getting in cost at my size, what
does holding cost, where am I liquidated and how likely is that, and is the other venue cheaper. And someone who wants the answer
enforced: an order that fills inside the stated cost or not at all.

## The numbers

All of it is in `solana/basis-core.mjs`, pure functions with no network and no clock, pinned by `tests/basis-core.test.mjs`.

**Gap to index.** `mark / index − 1`, in basis points. The mark is Phoenix's price for profit, loss and liquidation; the index is
the spot price it reads from outside.

**Funding.** What longs pay shorts for an hour, as a fraction of the position; negative, and shorts pay longs. Phoenix quotes an
eight hour rate F and settles F / 8 every hour, in dollars per unit held. The desk reads the dollars over the mark they were charged
at. Averages (a day, three days, a week) need three quarters of their window covered, else they are not shown.

**Carry.** What holding earns in a day: a long earns minus the funding, a short plus it; on a pool venue both pay the borrow. The
ticket looks ahead with the average of the last 24 settled hours (the last settled hour when a day is not covered) and says which.

**Cost of a size.** On the book: half the spread (best price against the mid), the impact (the book walked level by level for the
size, against the best price) and the taker fee on what matched. The size is cut to whole lots, never up. On Jupiter Perps: the open
fee and the price impact fee (size over the market's impact scalar, in whole basis points, rounded up as the program does); the fill
is at the oracle price.

**Margin and the liquidation price.** Initial margin is the notional over the most leverage Phoenix allows a position of that size:
its tiers, in a straight line between their bounds and cut to a whole number, as `getLeverageConstant` in its SDK does. Maintenance
is that times the market's maintenance factor. The liquidation price is the mark where collateral plus profit and loss equals
maintenance:

    long   (E − C/q) / (1 − mr)        short   (E + C/q) / (1 + mr)

with E the entry (the average fill), C the collateral after the fee, q the size and mr the maintenance per dollar of notional. This
is the equation of Phoenix's margin documents and of `calculateLiquidationPriceUsd` in its SDK; the tests hold one against the other
on 100 cases. Funding a position pays comes out of its collateral, so the ticket also works the price after the days it is meant to
be held and judges the risk on that one. What a position earns is not counted as safety.

**A normal day.** σ: the standard deviation of one day's log return, from the last week of hourly closes. Squared returns are
summed against the time they took, so a missing candle stretches its neighbour instead of counting as a quiet hour.

**The chance of touching the liquidation price.** `2 Φ(−d / (σ √T))` with d the distance in log price and T the days: a random walk
with no drift, watched continuously (the reflection principle). The tests hold it against twenty thousand simulated walks. Markets
jump, trend and gap; next week need not move like last week. The figure is the mildest honest estimate, which is why it is a limit
the trader sets and not a comfort the desk offers. The same limit, turned round, is a distance: `Φ⁻¹(1 − p/2) × √T` days of normal
movement. That is the line the ticket hatches on its ruler.

**Break even.** The way in, the way out (today's book, the other side) and the carry over the days, in basis points of the size and
as a mark.

## Where the figures come from

`solana/phoenix-data.mjs` reads Phoenix's public API (`perp-api.phoenix.trade`, no key):

| Call | Used for |
|---|---|
| `GET /v1/view/exchange/markets` | Terms: tick, lot, fees, leverage tiers, risk factors, funding interval, open interest and its cap, whether a real-world market's exchange is closed |
| `GET /v1/markets/stats/latest` | Mark, index, yesterday's mark, the day's volume, the funding accruing now |
| `GET /v1/funding/overview` | A week of settled funding for every market: dollars per unit, with the mark they were charged at |
| `GET /v1/view/orderbook/{symbol}` | The book, with the market makers' spline quotes folded in |
| `GET /v1/candles/{symbol}` | Hourly closes for σ |
| `GET /v1/view/trader/{account}` | A wallet's Phoenix account, for the guarded open |

Three calls cover the board. Books and candles are one call a market: the board reads them behind the scenes, busiest market first,
a few a second, only while somebody has looked in the last two minutes, and each cost on the board carries its age. The ticket never
uses that copy; a quote reads the book at that moment. The client keeps at most three requests in flight, pauses every call when
Phoenix answers 429 for as long as it asks, and serves the last answer marked stale while a new one fails.

**Units.** Two of Phoenix's figures are stated two ways or not at all. The taker fee is "in percent" in the API reference and a
"decimal" in the SDK; the funding rate of the live statistics has no stated unit. The desk decides both from the figures: the fee is
the unit that puts the median market between 1 and 10 bps (Phoenix publishes 3.5 bps), the live funding rate is the unit that agrees
with the cash the same market settled last hour. Exactly one unit has to fit. When none does, the desk shows no number built on
that figure and the guard builds no order. A maintenance factor is read from its basis point twin when Phoenix sends one, else from
the three ranges a maintenance factor can be written in, which do not overlap. `npm run basis:doctor` prints every reading.

Jupiter Perps is read from its custody accounts and oracles on Solana, through the reader Ember's agent tools already use
(`solana/agent-perps.mjs`). It needs an RPC; the desk works without it.

## The guard and the order

`solana/basis-order.mjs`. The trader sets two limits: the most the way in may cost, fee included (`cap`, basis points), and the most
chance of liquidation accepted over the days the position is meant to be held (`risk`, percent). `POST /api/solana/basis/open`:

1. reads the book again and works the ticket with the wallet's own fee (Phoenix lowers it for some accounts);
2. refuses, with every reason at once, when: the whole size does not fill inside the price limit (the cap minus the fee, past the
   mid); the chance of touching the liquidation price is over the risk limit; the leverage is over the tier's; the market is
   paused, or its exchange is closed and the trader did not allow that; the book or the mark is old; the fee, the maintenance
   margin or σ could not be read; the wallet has no activated Phoenix account, already holds that market, or lacks the collateral;
3. builds one order with Phoenix's Rise SDK: lots, a **price limit in ticks** (rounded the way that keeps the promise: a buy's
   down, a sell's up) and the **least lots that must fill** (all of them unless the trader allowed less). Phoenix's program holds
   both. Collateral the account lacks is deposited from the wallet's USDC in the same transaction;
4. simulates the transaction against the chain and refuses if the program does;
5. returns it unsigned. The wallet signs. This server never holds a user's key.

The position opens in the wallet's own cross-margin account on Phoenix, the one phoenix.trade opens for it. Everything in a cross
account stands behind every position in it, so the liquidation price stated here, worked from this position's collateral alone, is
never closer than the real one unless another position of the account is losing. The answer says when the account holds others.

## Carry

A pot of P dollars at leverage L holds `P × L / (L + 1)` of the asset and keeps the rest as collateral for a short of the same size,
so its dollar value does not move with the price. What is left is funding. The rule, in `basis-core.mjs`:

- **in** when the last 24 settled hours paid the short at least 1 bps a day on average;
- **out** when that average reaches zero;
- **cut again** when the price has moved 10% from where the legs were last cut: both legs back to their sizes at the new price,
  which keeps the short's liquidation price as far away as on the first day.

`GET /api/solana/basis/carry?market=SOL&pot=1000&leverage=2` replays that rule hour by hour on the market's last settled week, with
decisions made only on hours already settled, at the perp's real cost for that size on the book of this moment and an assumed cost
for the spot swap (10 bps, `EMBER_CARRY_SPOT_BPS`), named as an assumption in the answer. Without a market it ranks every market by
what a short has been paid. A replay of what already happened; it does not say what funding will do next.

## Routes

    GET  /api/solana/basis                    the board
    GET  /api/solana/basis/status             what the desk reads, how fresh, which units
    GET  /api/solana/basis/market/<asset>     one market in full
    GET  /api/solana/basis/quote?market=&side=&usd=&leverage=&days=&cap=&risk=&hours=
    POST /api/solana/basis/open               { sender, market, side, usd, leverage, days, cap_bps, risk_pct, hours }
    GET  /api/solana/basis/wallet/<address>   the wallet's Phoenix account
    GET  /api/solana/basis/carry?market=&pot=&leverage=

The board answers `live: false` with the reason when Phoenix cannot be read, and shows nothing invented. A server pointed anywhere
but Phoenix's own API says "Test fixtures, not market data" on every answer and every page.

## Settings

None is needed. All are optional.

| Name | Default | What |
|---|---|---|
| `EMBER_PERP_API` | `https://perp-api.phoenix.trade` | Phoenix's API (shared with the Conviction module) |
| `EMBER_PHOENIX_FEE_UNIT` | read from the figures | `decimal` or `percent`, for the day the fee changes shape |
| `EMBER_PHOENIX_CONCURRENCY` | 3 | Requests to Phoenix in flight at once (1 to 8) |
| `EMBER_BASIS_REF_USD` | 10000 | The size the board's cost column is worked for |
| `EMBER_BASIS_SWEEP` | 1 | 0: the board reads no book or candle behind the scenes |
| `EMBER_BASIS_JUPITER` | 1 | 0: no Jupiter Perps column |
| `EMBER_CARRY_SPOT_BPS` | 10 | The assumed cost of the spot swap in the Carry replay |
| `EMBER_PERP_REFERRAL_CODE` | none | The invite code named to a wallet with no Phoenix account |
| `SOLANA_RPC_URL` | none | Needed to build and simulate an order, and to read Jupiter Perps |

## Checks

- `npm run test:basis`: 43 tests, offline. The arithmetic against Phoenix's own SDK, the Jupiter Perps code already live in Ember,
  a numerical integral and simulated walks; the reader on fixtures in every unit and shape Phoenix's documents allow; the desk, the
  guarded open and its refusals, the doctor, and the page's own arithmetic.
- `npm run basis:smoke`: 11 checks over HTTP on a throwaway demo server whose Phoenix is the fixtures.
- `npm run basis:doctor`: the live half. It asks Phoenix what the desk asks, through the same code, and prints the shape of each
  answer, the unit each figure was read in, and one ticket. `-- --wallet <address>` reads a wallet's account and tries the guarded
  open without building; `-- --build` also builds and simulates it. Nothing is signed or sent. `-- --out report.json` writes the
  report to a file.
- `npm run basis:fixtures`: the whole desk on a local test upstream, every page marked as fixtures.

## Known limits

- Checked against the live venue on 2 December 2026, by the operator, with `npm run basis:doctor` (verdict: READY). It read 115
  markets, 59 of them real-world; the taker fee as a decimal (3.5 bps on SOL); the live funding rate as a percent per eight hours;
  168 settled hours of funding and 168 hourly candles for SOL; SOL's book (159 bids, 118 asks, a spread of 1.38 bps, about $3M a
  side); Jupiter Perps from its accounts; and it built one ticket on that book (a $1,000 long at 2x: 4.189 bps to get in, an order of
  1376 lots limited to 7271 ticks). Not yet done: a guarded open built for a real wallet and signed. `--wallet <address> --build`
  is that check, and it signs nothing.
- Two things that report showed, and what the desk does about them. Phoenix pads a market's leverage tiers to a fixed length with
  rows of 1x a lot apart: the terms table shows the real tiers only (`tierRows`), the margin rule still reads every row. And Phoenix
  settles funding in whole quote lots per base lot: for SOL a step of $0.0001 per SOL per hour, against an hourly payment of about
  $0.0009 that day. One hour's figure is exact as cash and coarse as a rate; the averages over a day and a week smooth the steps,
  and those are what the ticket and Carry work from. On a market whose lot is worth little the steps are coarser still.
- The chance of liquidation assumes steps the size of last week's. It has no jumps, no weekend gaps, no trend.
- A cross account: a loss on another position moves this one's liquidation price. An isolated position would not have that, and
  Phoenix's isolated accounts need their own activation; that path is not built.
- The desk does not onboard. A wallet needs an activated Phoenix account (phoenix.trade).
- Real-world markets while their exchange is closed: the index is the last known price and Phoenix holds fills inside a band. The
  guard refuses them unless the trader allows it.
- Carry is the policy, its replay and its ranking. It is not yet a fee module in the launch studio, Ember can hold the spot leg
  for SOL, BTC and ETH only, and the spot swap's cost in the replay is an assumption.
- Jupiter Perps is priced for comparison. The guarded open builds Phoenix orders only.
