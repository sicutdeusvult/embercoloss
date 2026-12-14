# Parity: tokenized stocks on Solana against the shares they stand for

A tokenized stock is a claim on a share, and the pool it trades in does not have to agree with the share. Parity measures the
difference for every tokenized stock on Solana, says how much of it can be bought before the price moves, and refuses to buy what it
cannot judge. It is three things built on one calculation:

| | what it is | where |
|---|---|---|
| The desk | a board of every tokenized stock against its share, the movers laid over it, a page per token, a sizing calculator, a guarded buy, any wallet's tokenized stocks read from its address | `/parity` |
| The Discount Window | a fee module: a coin whose fees buy a basket of stocks for its holders, only while they cost no more than a cap against the share | the launch studio, the coin's page |
| The agent tools | five tools in the PayBox plugin (1.4): read the board, read a token, size a buy, buy under a cap, read the module | `ember_parity_*` |

The market side of every figure (the token's onchain price, its pools and their depth, volume, trades, candles, the real-world-asset
map) is read through the **Coingecko API** with the server's own key. The share's price is a different source and is named as such.
Switch: `COINGECKO_API_KEY`. Without it the page says the desk is off and shows nothing: no sample prices, no made-up gaps.

## What Parity measures

- **The raw price.** What a pool trades: dollars for one raw token. This is Coingecko's onchain price of the token.
- **Shares per token (the multiplier).** A tokenized stock on Solana is a Token-2022 mint that can carry the Scaled UI Amount
  extension: one raw token stands for `m` shares. The issuer raises `m` when a dividend is reinvested and multiplies it on a split.
  A new multiplier is announced ahead with the moment it takes effect. The desk reads `m` from the mint account on Solana.
- **A share, as the token.** `raw price / m`. This is what compares with the stock.
- **The reference.** The real share's price: Jupiter's stocks directory, and Pyth as a cross-check when the server has a Pyth key.
- **The gap (premium).** `share as the token / reference - 1`, in basis points (100 basis points are 1%). Negative: the token is
  cheaper than the share. Positive: it is dearer.

A worked case from the directory's own figures on 1 December 2026: NVDAx trades at $156.2915 a raw token and carries a multiplier
of 1.001701, so a share bought as the token costs $156.0260. The share stood at $156.194, so the gap was -10.75 basis points. Read
without the multiplier the same token looks 6 basis points dear instead of 11 cheap. A second multiplier (1.002820) was already
scheduled for the next day: the desk shows a change that is ahead, because the token's fair price moves with it.

## Who says what

No source is credited with another's figure.

| figure | source |
|---|---|
| the token's onchain price, each pool with what it holds of each side, volume, trades, candles, the token's holders and score | Coingecko API (onchain endpoints) |
| which tokens track which stock, by issuer; where those tokens trade off Solana | Coingecko API (real-world-asset endpoints) |
| which tokenized stocks moved the most over a stretch, each one's move, market cap and volume on every venue (the Movers view) | Coingecko API (the megafilter for coins, paid plans) |
| what the share did over the same stretch, and the gap a mover started from | the desk's own samples of the reference and the gap |
| what a wallet holds, what it made on each token (the average price it bought at, what it took out, what it is sitting on) and its swaps of the last seven days (the Wallets view) | Coingecko API (onchain wallet endpoints: balances, PnL, trades; Analyst plan and above) |
| what a wallet's tokens are worth at the shares' prices, and what each of its trades paid against the share | the desk's own board and its samples of the share's price |
| the list of tokenized stocks and the share's price | Jupiter's stocks directory |
| a second price of the share (optional) | Pyth, when `PYTH_API_KEY` is set |
| shares per token | the mint account on Solana (Token-2022, Scaled UI Amount) |
| the fill of a real order | Jupiter's quote |

Every screen that shows Coingecko's data carries "Powered by Coingecko API", linked to coingecko.com/en/api, directly under the
data, and names the other sources beside it. A server that is pointed at a test upstream instead of Coingecko (the test fixtures)
does not show that credit: it shows "Test fixtures, not market data" and the host it reads.

## The Coingecko API endpoints Parity uses

All requests go from the server (`solana/coingecko.mjs`); the browser never sees the key. Solana's network id is `solana`.

| endpoint | what the desk takes from it | where it shows |
|---|---|---|
| `GET /onchain/networks/solana/tokens/multi/{addresses}` with `include=top_pools&include_composition=true` | the price of every token on the board (50 a request) and, for each, its most liquid pool with the balance and the dollar value of both sides and the time of its last trade | the board, the gap, the gate, the Discount Window |
| `GET /onchain/networks/solana/tokens/{address}/pools` | the list of a token's pools (20 a page, the busiest first) with prices, reserves and trade counts by window | the pool census, the token's page |
| `GET /onchain/networks/solana/pools/multi/{addresses}` with `include_composition=true` | both sides of any 50 pools, and each pool's fee tier | the depth across every pool, the spread between pools, the size ladder |
| `GET /onchain/networks/solana/pools/{pool}/ohlcv/hour` | hourly candles of the deepest pool | the token's page |
| `GET /onchain/networks/solana/pools/{pool}/trades` | the latest trades, each as a price per share | the token's page |
| `GET /onchain/networks/solana/tokens/{address}/info` | holders, their distribution, the token's score, the mint and freeze authorities | the token's page |
| `GET /onchain/wallets/{address}/balances` with `networks=solana` | a wallet's tokens with their price, value and change over a day, the wallet's total and its count of holdings; 100 a page and up to three pages; an amount Coingecko could not resolve is read from its raw units | Wallets (Analyst plan and above) |
| `GET /onchain/wallets/{address}/pnl` with `networks=solana` | token by token: the average price the wallet bought and sold at, how often and for how much, what it took out and what it is sitting on (300 tokens, the most made first) | Wallets: "Bought at", "On paper", "Sold out of" |
| `GET /onchain/networks/solana/wallets/{address}/trades` | the wallet's swaps of the last seven days (300, the newest first; swaps Coingecko flags as anomalous are not asked for): what it gave and what it got, each at its price | Wallets: "Its trades in tokenized stocks" |
| `GET /rwas/markets`, `GET /rwas/{id}`, `GET /rwas/{id}/tickers` | the real-world-asset map: the stock a token tracks, the same stock's tokens from other issuers, the venues they trade on | the token's page |
| `GET /coins/megafilter` with `category=tokenized-stock&asset_platform_id=solana`, `price_change_percentage_duration` with `price_change_percentage_min` or `_max`, `volume_usd_min`, and `order=price_change_percentage_<window>_desc` or `_asc` | the tokenized stocks on Solana that rose the most and fell the most over a window (20 a page; two requests a view, and up to four more when the first pages hold fewer than twenty tokens the desk carries), each with its move, market cap and 24 hour volume on every venue, and the count of all that pass (the `total` header) | Movers (paid plans; a Demo key is not asked) |
| `GET /coins/list` with `include_platform=true` | the Solana mint of a coin id, for a mover the board's own read does not name (one request, kept half a day) | Movers |
| `GET /coins/categories/list` | the category ids the megafilter takes | `npm run parity:doctor` |
| `GET /key`, `GET /ping` | the plan, the rate limit, the calls left this month (paid plans; a Demo key is not asked) | How it is made, `npm run parity:doctor` |

The client keeps a token bucket under the plan's limit (240 requests a minute by default on a paid plan), caches by URL, shares
one request among callers who ask at once, retries 429 and 5xx with backoff, and serves the last good answer marked `stale` when
Coingecko cannot be reached. The key travels in the header only: never in a URL, a log line, an error or an answer.

## The movers: the megafilter laid over the desk

The board answers where a token stands against its share. It does not answer which tokens moved. Coingecko's megafilter for coins
(`GET /coins/megafilter`, a paid plan's endpoint, read from its reference page on 11 December 2026) does: it screens every coin Coingecko lists by category and by
chain, between bounds, in an order. The desk asks it twice for a view: the category `tokenized-stock` on `solana`, up by a
hundredth of a percent or more over the window in the order of the biggest rise, and down by as much in the order of the biggest
fall, each with a floor on the 24 hour volume ($10,000 unless the visitor changes it). Every bound and the order are Coingecko's
own filters, so the count of all that pass is its count, and nothing is sorted or cut here.

Most of what Coingecko files under the category trades on other chains or is not in Jupiter's directory, so a first page of
twenty can hold only a few tokens the desk can say anything about (on 11 December 2026, 10 of the first 40). Each side is
therefore read on, a page at a time, until it holds twenty tokens the desk carries or three pages were read: two requests a
view at the least, six at the most, each kept for `PARITY_MOVERS_SEC`. A page after the first that cannot be read ends its
side where it stands, and the answer says so in `gaps`. The answer counts what it read: `total` (every coin that passes, by
Coingecko's count), `read` (how many of them were read) and `onDesk` (how many of those the desk carries), and every mover
carries its `rank`, its place in Coingecko's order on its side.

Each mover is then laid over the board:

- **Tied to the desk.** The megafilter names a coin by its id, the desk knows a token by its mint. The board's own read
  (`tokens/multi`) carries each token's coin id; a mover it does not name is looked up in Coingecko's list of coins.
- **The gap now.** A mover the desk carries shows its gap to the share, its level and the first flag, as on the board.
- **What the share did.** The desk samples every token's gap with the share's price beside it (the gap history). When those
  samples reach back over the window, a mover shows the share's own move and the gap it started from. A token that fell 3.8%
  while its share fell 4.2% did not fall behind: its gap widened by the difference. The record holds 1,440 samples a token, which is one to two
  days depending on how often the board is asked for, so this shows for one hour and 24 hours and not for 7 or 30 days.
  The share's move is counted per token: the share's price times the token's multiplier, then against now. A split or a new
  multiplier changes how many shares a token stands for and is not a move, so a sample keeps the multiplier it was taken at.
  The figure is then held against the token's own move and the two gaps, which say the same thing another way; when they
  disagree by more than three points and a fifth of the move, the share's move is left out and the row shows the rest. (The
  first build printed "share +731%" beside a token that fell 14%: the share's price read $1.255 a day before and $10.43 then,
  with a multiplier of 0.1 on the token, the figures of a one-for-ten consolidation. That is what this rule is for.)
- **Not on the desk.** A coin Coingecko lists in the category that Jupiter's directory does not carry keeps its place in the
  order and shows no gap. It is never left out of the answer: the order is Coingecko's. The page opens on the tokens the desk
  carries, each with its place in that order, so a list that reads 2, 8, 9 shows what it skips; "Everything listed" shows
  every coin read.

Whose number is whose is on the page: the move, the market cap and the volume on every venue are Coingecko's; the gap, the
share's move and the depth are the desk's. On a Demo key the megafilter is not asked at all and the view says which plan carries
it. `PARITY_MOVERS_CATEGORIES` names the categories (ids from `GET /coins/categories/list`); with more than one, the view offers
them as a choice.

## A wallet: any address, read only

Coingecko's wallet endpoints (balances, PnL, trades, transfers) have covered Solana since 1 December 2026, by its changelog, and
its own site now tracks a Solana wallet from a pasted address. The desk reads three of the four for any address a visitor
pastes and lays the answer over the board, so a wallet shows what a list of balances cannot: what its tokenized stocks are worth
as shares, and what each of its trades paid against the share.

- **What it holds.** `balances` sends every token of the address with its amount, its price and its value. The desk keeps the
  tokens it carries and gives each the board's own reading: the shares the tokens stand for (the multiplier), their value in the
  pools and at the share's price, the gap between the two in dollars, how much of it can be sold within half a percent, and how
  much of the whole wallet, by Coingecko's own total, the tokenized stocks are.
- **What it made.** `pnl` sends, token by token, the average price the wallet bought at, what it took out (realized) and what it
  is sitting on (unrealized), as Coingecko counts them from the swaps it indexed. A holding shows its own line; a token the wallet
  has sold out of is listed under "Sold out of". A token that came in by transfer has no buying price in that count, and its
  row shows none.
- **What it did.** `trades` sends the wallet's swaps of the last seven days. The desk keeps those in tokens it carries, the
  newest first, and prints each as a price per share. Where the desk's own record holds a sample within two and a half minutes
  of a trade, the trade's price per share is set against the share's price in that sample: what the wallet paid over, or under,
  the share at that moment. Under the table stands the same figure for all its buys and for all its sales, weighted by their
  dollars, with how many of them the record covers.

Whose number is whose: the balances, the prices, the PnL and the trades are Coingecko's; the shares, the value at the share's
price, the gap and the depth are the desk's. The limits are on the page: the record reaches back one to two days, so an older
trade shows its price and no gap; the share's price is a sample up to two and a half minutes from the trade, so a trade's gap is
good to about ten basis points and not to one; a figure past half the share's price is taken for a bad print and left out; and
what Coingecko could not send is a line under the tables (`gaps` in the API), never a zero.

Nothing is connected and nothing is signed. The address is in the URL (`/parity/wallet/<address>`), so a reading can be sent to
somebody; "Read mine" fills in the address of a connected wallet and is the same reading. A token's page links each trader of
its latest trades to that wallet.

An address is something anybody may type, and every new one spends the server's key, so the view is bounded. What is base58
and not the 32 bytes of a key (an Ethereum address, a mistyped one) is refused before it costs a request. A reading is three
requests (`balances` reads a second and a third page for a wallet of over a hundred tokens) and is kept `PARITY_WALLET_SEC`; the
page reads a wallet when it is opened and again every ten minutes while it is looked at, and says how old its reading is. The
server reads `COINGECKO_WALLET_READS` wallets fresh in a minute (30) and `COINGECKO_WALLET_DAILY` in a day by UTC (1,000), both
counted together with the wallet readings of Lens; past either it answers 429 and says when to come back, and a wallet it
already holds is still answered. The day's count is the one that protects the key's month: at three to five requests a wallet
it is 5,000 requests a day at the most, whoever types. The route itself takes 20 requests a minute from one visitor. On a Demo
key the endpoints are not asked at all and the view says which plan carries them. `GET /parity/status` shows the two bounds and
how many wallets were read today (`wallets.perMin`, `perDay`, `readToday`).

## Every pool of a token: the pool census

The three pool endpoints each send a different part (their reference pages, read on 2 December 2026):

| endpoint | sends | does not send |
|---|---|---|
| `tokens/multi` with `include=top_pools` | ONE pool per token, the most liquid: both sides, the time of its last trade | the other pools, the fee |
| `tokens/{address}/pools` | every pool of the token: price, reserve, volume, trade counts | what each pool holds, the fee, the time of the last trade |
| `pools/multi/{addresses}` | both sides and the fee of 50 pools at a time | the time of the last trade |

So a token's whole depth takes the three together, and the desk keeps a census:

- For each token it keeps the addresses of its deepest pools (5 by default), read from the token's list of pools. The lists are
  read a few tokens per board (8 by default, the busiest first) and again every 6 hours.
- Each refresh then reads every counted pool by address, one request per 50, and lays the token's most liquid pool from
  `tokens/multi` over it. A later reading never wipes a figure an earlier one had.
- Until a token's list is read, its row stands on its most liquid pool alone and says so: the flag "deepest pool only", a "≥"
  before its size on the board, `liquidity.complete: false` in the API. That depth is a floor, so the gate can only be stricter
  on it, never looser.
- A token's own page, the size calculator and the guarded buy always read every pool of that token first. The Discount Window
  has the board count its whole basket before it judges a round.
- A pool whose last trade nobody timed is judged by its trade counts: an empty 24 hour window means nobody trades it, and it is
  left out as a pool with an old trade time would be.

What it costs, on the defaults with 100 tokens: two requests for the prices at most every 30 seconds, up to four for the pools at
most every 60 seconds, a hundred lists every six hours, and the asset map every half hour. That is about 5,000 requests a day
while nobody looks (the sampler builds a board every two minutes) and about 11,000 with the board open around the clock: inside
the Analyst plan's 500,000 a month. `PARITY_POOLS_MAX`, `PARITY_POOLS_SEC` and `PARITY_SAMPLE_SEC` are the levers, and
`PARITY_POOLS_MAX=0` puts the board back on each token's most liquid pool. On a free Demo key (`COINGECKO_API_PLAN=demo`) the
defaults shrink by themselves: 30 tokens, prices every 60 seconds, 30 pools every 120 seconds, 2 lists a board, no sampling.

## Which pools count

A pool counts toward the depth and toward the price across pools when all of this holds:

- what stands against the token is SOL or a dollar stablecoin: USDC, USDT, PYUSD, USD1, USDG, USDS or JupUSD (`PARITY_QUOTE_MINTS`
  adds mints);
- it holds at least $1,000;
- it has traded within a day.

A pool against anything else (another stock token, a memecoin) is listed on the token's page as "not counted" and counted
nowhere. Its depth is worth whatever the other token's price says, nobody arbitrages its price, and anyone can open one, so
counting it would let a cheap pool inflate a token's depth or open a false spread. Coingecko prices a token from its most liquid
pool; when that pool is one the desk does not count (it stands against another token, or nobody has traded it for a day), the row
carries the blocking flag "price from an odd pool" and the token is not buyable here. `npm run parity:doctor` names every such
token and the mint on the other side, so a stablecoin the list lacks can be added.

## The price basis: raw or per share

A pool trades raw tokens, so a pool's price is a raw price. A data provider can report it raw or already divided by the multiplier,
and a desk that assumed wrong would be off by the multiplier on every token that carries one. Parity measures it instead: for each
token with a multiplier it compares Coingecko's price with the raw price Jupiter's directory publishes, takes the exponent
`ln(coingecko / raw) / ln(m)`, and uses the weighted median over the board (0 is raw, -1 is per share). The "How it is made" view
and the doctor print the result and how many tokens it was measured on. With too few tokens to tell, the desk says "assumed".

## Sessions and how old a reference may be

The share trades on a US exchange, so the desk knows which session New York is in: regular (9:30 to 16:00 New York time, to 13:00
on an early close), pre-market (4:00 to 9:30), after hours (the four hours after the close), overnight (20:00 to 4:00, from Sunday
evening to Friday morning), and closed (the weekend and NYSE holidays). A reference older than 3 minutes in the regular session, 15
minutes before and after it, or 30 minutes overnight is called stale. When the market is closed the reference is the last close and
the desk says that the gap is then an opinion about the next open, not a discount.

## Depth, and what a size costs

A buyer takes the token out of a pool and a seller is paid from what stands against it, so the two sides of a pool answer two
different questions. What a pool holds of the token is what can be bought (nobody buys more of a token than the pools hold). What
it holds of the other token is what a sale can be paid from.

- **Buy impact.** With `S` dollars of the token in the counted pools, a buy of `U` dollars moves the average price by `U / S`
  against the buyer (pools at the same price are summed, because the best split is by depth).
- **Sell impact.** With `Y` dollars standing against the token, selling tokens worth `V` fills `V / (Y + V)` below the mid price.
- **The whole cost.** `(1 + gap) x (1 + impact) - 1`: what the buyer pays over the share once the size is counted.
- **The ladder.** How many dollars fit inside 10, 25, 50, 100 and 200 basis points of impact, each way.

Both formulas are exact for a constant-product pool, where the two sides are worth the same. For a concentrated-liquidity pool
(Orca, Raydium CLMM, Meteora DLMM) the sides differ, which is why each formula takes its own side, and the figures are estimates
from balances: liquidity placed near the price fills better than this, liquidity parked far from it fills worse. Jupiter's quote
is the fill, and the guarded buy and the Discount Window hold their cap on that quote, never on the estimate. A pool that came
without its composition is counted as half its reserve on each side, and the row says the depth is estimated. A token the
census has not reached is sized on its most liquid pool alone, and the row says that too.

## Flags and levels

Every row carries the reasons to be careful, each with the numbers. A row with a blocking flag is "not buyable", a row with a
warning is "careful", the rest are "buyable".

| flag | level | when |
|---|---|---|
| no onchain price, no reference | block | Coingecko has no price, or no source has the share's price |
| no depth, too thin | block | no pool that counts (a recent trade, real depth, a paying token on the other side), or under $5,000 of the token in its pools to be bought |
| price from an odd pool | block | the pool Coingecko prices the token from is one the desk does not count |
| no trades | block | no trade in 24 hours |
| pools disagree | block | the token's pools are more than 300 basis points apart |
| far from the share | block | more than 5% away during the regular session (a halt, a corporate action, a bad feed) |
| stale reference, references disagree | warn | the reference is older than the session allows, or two references are more than 50 basis points apart |
| market closed | warn | the reference is the last close |
| multiplier unknown, multiplier mismatch | warn | the mint could not be read, or the chain and the directory differ |
| thin, quiet, pools apart, data not live | warn | under $25,000 of the token in its pools, no trade for 30 minutes, pools more than 100 basis points apart, Coingecko unreachable |
| outside regular hours, multiplier change ahead, depth estimated, deepest pool only | info | the last: the census has not read this token's other pools yet, so its depth is a floor |

## The gate

The gate is the decision the guarded buy and the Discount Window share. It never guesses: every blocking flag is a no, and so are
a stale reference, an unknown multiplier, references that disagree, data that is not live, a session the buyer did not allow, less
than $10,000 of the token in its pools, pools more than 150 basis points apart, and a size whose estimated impact is more than
100 basis points. Then the cap: the whole cost at this size must be within the cap against the share. The answer lists every reason, in words.

## The guarded buy

`POST /api/solana/parity/buy` (the ticket on a token's page, `ember_parity_buy` for an agent) builds one unsigned swap for the
buyer's wallet, or says why it did not.

1. The amount is valued in dollars at Coingecko's onchain price of the token paid with (USDC, SOL or USDT; a dollar stablecoin is
   priced, not assumed to be a dollar).
2. The gate judges the token at this size.
3. Jupiter is asked for a quote for this exact size. The quote's fill, in shares, against the reference, has to be within the cap.
4. The room left under the cap becomes the slippage the chain enforces: `1 - (1 + fill) / (1 + cap)`. It is never wider than what
   the buyer asked for and never under 10 basis points; with less room than that nothing is built.
5. The worst the built swap could fill is checked once more on what Jupiter returned.

A refusal answers `409` with a code (`GATE`, `OVER_CAP`, `NO_ROOM`, `NO_QUOTE`, `NO_VALUE`) and the reasons. The wallet signs in
the browser; the server never holds a key of the buyer. The cap holds against the share's price at the moment the swap is built.
The share can move before the swap lands.

## The Discount Window: a Stock Basket that buys only at or under par

A Stock Basket coin spends its fee pot on a basket of stocks every hour and hands them to its holders, whatever the stocks cost
against their shares. A Discount Window coin is the same coin with the gate in front of every buy.

- **At launch** the creator picks the stocks (those Parity carries and the basket can buy, 25 at most), a cap (0.50% or 0.25%
  under the share, par, 0.25%, 0.50% or 1.00% over; the default is 0.25% over) and the sessions (regular only by default; also
  pre-market and after hours; or any hour). SOL or USDC pairs only. Nothing goes to the creator: 95% of what Ember claims is the
  holders' pot, as for the Stock Basket.
- **Every round** (hourly, once the pot is worth $10 and $1 a stock) the pot is cut into one slice per routable stock. A stock is
  bought only when its whole cost at that slice is within the cap. A closed window's slice is not spent on another stock: it
  stays in the pot, and the next round cuts the whole pot again. Over time the pot goes to the stocks that trade at or under their
  shares.
- **Every pool of the basket.** Before a round is judged the board reads the pool list of each stock in the basket that it has
  not counted yet, so the depth and the spread the gate sees are those of all the stock's pools.
- **The buy itself** does not use the basket's swap (3% slippage, widened on a retry). It is one attempt: Jupiter's quote for the
  slice has to fill within the cap, and the swap's slippage is the room under the cap (at most 50 basis points by default).
- **The log.** Every round writes what it saw for every stock: the gap, the slice's impact, open or closed and why, and for every
  buy what the wallet really paid against the share (worked out from the tokens that arrived) with its transaction. The coin's
  page shows the last round, the rounds before it, and what a round would decide this minute.
- **It fails closed.** No Coingecko key, a desk that cannot be read, a stale or missing reference, an unknown multiplier, a
  session that is not allowed, thin or disagreeing pools, a pot token that cannot be valued, a quote over the cap: each is a reason
  to wait, and the pot is carried.
- **Storage.** The coin is recorded as a Stock Basket that carries `window: { capBps, sessions }`, so the vault, the claims, the
  pushes, the admin page and every basket script work on it unchanged. A vote of the Council cannot put a window on a basket or
  take it off; a vote that changes a window coin's basket is held to stocks Parity carries.

Switch: `EMBER_WINDOW=1` together with `COINGECKO_API_KEY`. While either is missing the module shows as locked in the studio, a
launch is refused, and a window coin that already exists buys nothing and says so in its log.

## The page

- `/parity`: the board. A rail draws every priced token as a dot at its gap, on one axis with par in the middle (left is cheaper
  than the share, deeper pools are larger dots). Under it the table: the token's price, shares per token, a share as the token,
  the share, the gap as a bar from par, how much can be bought within half a percent (with a "≥" while only the token's most
  liquid pool is counted), the 24 hour volume, and what the desk says. Search, an issuer filter, "buyable only", six orders.
- `/parity/<symbol or mint>`: one token. Every pool with its own gap, depth and fee, and why a pool is not counted; the size ladder, the history of the gap, hourly
  candles, the latest trades as prices per share, the same share from other issuers, the venues, the flags, and the ticket: a size,
  a cap, the sessions, what it costs, and the guarded buy.
- `/parity/movers`: the tokenized stocks on Solana that rose the most and fell the most over one hour, 24 hours, 7 days or 30
  days, side by side: the token's move, its gap to the share now on the same centre line as the board, what the share did and
  where the gap started when the desk's record reaches back, the volume on every venue and the market cap. A floor on the volume
  to choose. The view opens on the tokens the desk carries, each with its place in Coingecko's order; "Everything listed" adds
  the coins it does not carry, without a gap.
- `/parity/window`: the Discount Window tried on the live board for a basket, a pot and a cap. Nothing is bought.
- `/parity/wallet` and `/parity/wallet/<address>`: any wallet's tokenized stocks, read from its address with nothing connected:
  the tokens and the shares they stand for, what the pools would pay and what the shares are worth, the price it bought each at
  and what it is up or down, what it sold out of, and its trades of the last seven days as prices per share with what each paid
  against the share. A box takes an address or a link to a wallet's page; "Read mine" reads a connected wallet. (`/parity/mine`
  leads here.)
- `/parity/method`: how every number is made, and what the desk runs on right now (the price basis as measured, where the
  multipliers come from, how many tokens' pools are counted, the plan and the calls left).

English and Chinese, light and dark, phone and desktop.

## The agent tools (PayBox plugin 1.4)

| tool | what it does |
|---|---|
| `ember_parity_board` | the board for an agent: sorted by discount, premium, volume or depth; buyable only by default. A row says `depthComplete: false` while only its most liquid pool is counted |
| `ember_parity_asset` | one token in full: pools, the size ladder, a scheduled multiplier change, siblings, venues |
| `ember_parity_size` | what a size costs against the share, and whether the gate passes it under a cap |
| `ember_parity_buy` | the guarded buy as a transaction proposal PayBox shows the user; not built, it answers `built: false` with the reasons |
| `ember_parity_window` | a Discount Window coin's cap, its last round and what a round would decide now; or a simulation for a basket |

Every answer ends with the credit line and carries it as `attribution`.

## The HTTP API

All under `/api/solana`. Reads are public and rate-limited; nothing here needs a wallet except the buy, which needs only the
buyer's address.

| route | answer |
|---|---|
| `GET /parity` | the board, or `{ live: false, code, reason }` when the desk is off |
| `GET /parity/status` | the plan and its budget, each source's state, the price basis, the module's state (never the key) |
| `GET /parity/asset/<mint or symbol>` | one token in full |
| `GET /parity/size?asset=&usd=&side=&cap=&sessions=` | what a size costs and what the gate says (`amount=` and `pay_with=` in place of `usd=`) |
| `POST /parity/buy` | `{ sender, asset, amount, pay_with, cap_bps, slippage_bps, sessions }`: the unsigned swap, or `409` with the reasons |
| `GET /parity/movers?window=&min_volume=&category=` | the movers, both ways: `{ up: { total, more, read, onDesk, rows }, down: { ... }, perSide, counts, session, gaps }`, a row with its `rank` in Coingecko's order, Coingecko's move, market cap and volume and the desk's `desk` (gap, level, depth, `then`, `gapChangeBps`, `shareMovePct`) or `null`; `{ available: false, code, reason }` on a key the megafilter is not open to. `window`: `1h`, `24h`, `7d`, `14d`, `30d`; `min_volume`: `0`, `10000`, `100000`, `1000000` |
| `GET /parity/wallet/<address>` | any wallet, read only: `{ rows, closed, totals, wallet, pnl, trades, gaps }`. A row is a tokenized stock it holds (tokens, `shares`, `marketUsd`, `parUsd`, `gapUsd`, `sell50Usd`, its `pnl`); `closed` the ones it sold out of; `trades.rows` its swaps of seven days in tokens of the desk, each with `shareUsd` and, where the desk's record reaches, `gapBps` against the share; `trades.bought` and `trades.sold` the same by size; `gaps` what could not be read. `400` for what is no address, `403` with `code: "PLAN"` on a Demo key, `429` with `code: "WALLET_BUSY"` past the server's wallets a minute or a day |
| `GET /parity/window?assets=&pot=&cap=&sessions=` | a Discount Window round simulated on the live board |
| `GET /parity/window/<pool or mint>` | a Discount Window coin: its cap, its rounds with their fills, and what a round would decide now |

## Settings

| setting | default | what it does |
|---|---|---|
| `COINGECKO_API_KEY` | none | the key. Without it the desk is off |
| `COINGECKO_API_PLAN` | `pro` | `demo` for a free Demo key (another host and header, 30 tokens a request) |
| `COINGECKO_RPM` | 240 (25 on Demo) | requests a minute the server may spend on Coingecko |
| `PARITY_RPC_URL` | the server's RPC, else the public endpoint | where the multipliers are read on chain; `off` uses the directory's |
| `PYTH_API_KEY` | none | adds Pyth as the second price of the share |
| `PARITY_MAX_ASSETS` | 100 | tokens on the board, the busiest first |
| `PARITY_BOARD_SEC`, `PARITY_PRICE_SEC`, `PARITY_REF_SEC` | 20, 30, 20 | how long a board, Coingecko's prices and the share prices are served before they are read again |
| `PARITY_SAMPLE_SEC` | 120 | how often the board is sampled for the gap history while nobody looks (0: never) |
| `PARITY_POOLS_MAX` | 200 | pools the board reads by address a refresh, the busiest tokens first (one request per 50). `0`: the board stands on each token's most liquid pool |
| `PARITY_POOLS_PER_TOKEN`, `PARITY_POOLS_SEC` | 5, 60 | the deepest pools counted per token, and how long their figures are fresh |
| `PARITY_CENSUS_STEP`, `PARITY_CENSUS_HOURS` | 8, 6 | how many tokens' pool lists are read per board, and how long a list is kept |
| `PARITY_QUOTE_MINTS` | none | more mints a pool may stand against and still count, beside SOL, USDC, USDT, PYUSD, USD1, USDG, USDS and JupUSD |
| `PARITY_MOVERS_CATEGORIES` | `tokenized-stock` | the Coingecko categories the movers are read from, comma separated, the first one by default |
| `PARITY_MOVERS_SEC` | 120 | how long a page of movers is fresh |
| `PARITY_WALLET_SEC` | 30 | how long one wallet's reading is kept |
| `COINGECKO_WALLET_READS` | 30 | wallets the server reads fresh in a minute, the Wallets view and Lens together (600 at most); past it a new address answers 429 |
| `COINGECKO_WALLET_DAILY` | 1000 | wallets the server reads fresh in a day by UTC, both together: what addresses typed over and over can cost the key (3 to 5 requests each) |
| `PARITY_HOLIDAYS`, `PARITY_EARLY_CLOSES` | the NYSE calendar | comma lists of dates that replace the built-in calendar |
| `EMBER_WINDOW` | off | `1` opens the Discount Window for launches and switches its gate on |
| `EMBER_WINDOW_SLIPPAGE_BPS` | 50 | the most slippage a window buy asks for; the room under the cap can only shrink it |
| `EMBER_WINDOW_LOG` | 100 | rounds kept per coin |

With `COINGECKO_API_PLAN=demo` the defaults are 30 tokens, prices every 60 seconds, pools every 120 seconds (3 a token, 30 a
refresh), 2 lists a board kept 24 hours, no sampling, no movers (the megafilter is a paid plan's endpoint) and no wallet view (so are the wallet endpoints). `npm run parity:env` adds these names to `.env.example` (names and
comments, no value).

## Running it

- **With a key, read-only.** Put `COINGECKO_API_KEY` in `.env`, `npm run build`, `npm run start:demo`, open
  `http://127.0.0.1:4173/parity`. The demo's coins are samples; the desk is live, and the demo builds no transaction. The demo's
  Discount Window coin ($PARV) reads the same live desk on its page.
- **The doctor.** `npm run parity:doctor` calls Coingecko, the stocks directory, the chain and Pyth through the server's own code
  and prints PASS, WARN or FAIL for each: the key and the plan, the board, the pool census, the price basis, the multipliers,
  the references, a cross-check against Jupiter's own per-share prices, the three pool endpoints read raw (what each really
  sends, field by field), one token in full, a size, a Jupiter quote held to a cap, the module, and the movers (that the category
  is one Coingecko lists, and that what the megafilter sent is what was asked for: the side of zero, the order, the floor on the
  volume, the count), and a wallet: the three wallet endpoints through the code the page runs, on the wallet behind a trade
  the desk shows for a token, so that swap has to be in the wallet's own trades, on the same side (`--wallet <address>` reads
  another). It names every token that is priced from a pool the desk does not count. It spends about forty requests and never
  prints the key.
- **Without a key, on test fixtures.** `npm run parity:fixtures` starts a demo server whose Coingecko and stocks directory are a
  local test upstream. Every page works and says "Test fixtures, not market data".
- **Tests.** `npm run test:parity` (the arithmetic, the client, the desk, the module with a real basket round, the doctor, the
  page's own arithmetic) and `npm run parity:smoke` (a server walked over HTTP). Both run without a network and are part of
  `npm run check`.

## What is verified, and what is not

Verified here, offline: every formula against hand-worked cases; the multiplier decoded from a mint account built with the token
program's own layout; the client's budget, cache, retries and key hygiene; the desk end to end on fixtures in Coingecko's shapes
(the shapes follow Coingecko's TypeScript SDK field for field, and each fixture endpoint sends only what its reference page says
the real one sends: one pool per token, no fee or trade time where there is none); the pool census, its bounds and its failures;
the guarded buy's refusals; the movers on a megafilter that keeps the rules of its reference page (inclusive bounds in dollars, a
change bound with its window, twenty a page, the count in a header), with the share's move from the desk's own samples; a wallet on the three wallet endpoints in their
reference pages' shapes (a balance that could not be resolved, a token with no price, a trade flagged anomalous, a window of
seven days, a cursor), each trade held against the desk's record, and the guards on what an address may cost; a real Stock Basket round with a window
(open slices bought through the guarded swap, closed ones left in the pot, the log written); the routes over HTTP; the plugin's
tools over stdio.

Not verified here: a request to the live Coingecko API, to Jupiter or to a Solana RPC (the build machine could reach none of them),
and a Discount Window round on chain. `npm run parity:doctor` is the live check of everything the desk reads, and it is the first
thing to run with a key: its "shapes" line says, for each of the three pool endpoints, whether the live API sends what the desk
was written to, and its "categories" and "movers" lines say the same for the megafilter, which was written from its reference
page on 11 December 2026 and has not been called from here. Its "wallet" line does it for the wallet endpoints, written from
their reference pages on 14 December 2026: it reads a wallet that has just traded and looks for that trade from the wallet's
side. The module's first live round is best watched on a coin with a small pot.

## Known limits

- The share's price comes from one provider unless a Pyth key is set. Outside the regular session it moves in steps or not at all.
- The impact is an estimate from pool balances, exact only for constant-product pools. Where liquidity is concentrated near the
  price it reads too expensive, so the gate can refuse a size Jupiter would fill well; where a pool's token is parked far above
  the price it reads too cheap, and the quote then refuses what the gate let through. Either way no swap is built over the cap.
- A pot in SOL is valued at Coingecko's onchain SOL price at that moment (cached up to 30 seconds), so a window buy on a SOL pair
  is held to the cap within that price's own error. A USDC pot has no such step.
- After a start the board needs a few minutes to count every token's pools (8 tokens a board). Until then a row stands on its
  most liquid pool and says so. The census keeps a token's 5 deepest pools and reads at most 200 pools a refresh; on a board
  whose tokens have more, the least busy tokens stay on their most liquid pool.
- A pool counts only against SOL or a listed dollar stablecoin. A token whose real market stands against another token shows as
  not buyable until its mint is added to `PARITY_QUOTE_MINTS`.
- The gap history starts when the server first samples the board; there is no history from before.
- The movers are ordered by Coingecko's change of the coin across every venue it tracks, which is not the change in Solana's pools
  alone. The share's own move beside it needs the desk's record to reach back over the window: one to two days, so not for 7 or
  30 days, and not for a token the desk has carried for less than the window. It is also left out when the record and the
  token's own move disagree (a split the record did not see, a bad print), and for a day after a deploy from a build whose
  samples did not carry the multiplier, for a token whose multiplier changed inside the window.
- Each side of the movers is read to three pages at most (sixty coins). On a category where fewer than twenty of the first
  sixty are on the desk, the desk's own list stops there and the heading says how many were read of how many.
- A mover is on the desk only if it is among the board's tokens (`PARITY_MAX_ASSETS`, the busiest first). The megafilter needs a
  paid Coingecko plan; on a Demo key the view is off and says so.
- A wallet's PnL is Coingecko's count from the swaps it indexed: a token that came in by transfer has no buying price, and a
  swap it did not index is not in the count. A trade's gap to the share needs a sample of the desk within two and a half minutes
  of it, so it shows for the last one to two days and for the tokens the desk carried then. The view reads 300 holdings, the
  PnL of 300 tokens and 300 swaps of seven days, and says so when a wallet has more.
- The sentences that carry numbers (the reasons of the gate, the lines about what could not be read) are written by the server
  in English. Their short names are translated.
- Tokens are listed as Jupiter's directory lists them. A token it does not carry is not on the desk, and a Discount Window cannot
  hold it.

## Files

`solana/coingecko.mjs` (the client), `solana/parity-core.mjs` (the arithmetic, pure), `solana/parity.mjs` (the desk),
`solana/parity-http.mjs` (the routes), `solana/window.mjs` (the Discount Window: the gate, the guarded swap, the log), the hook in
`solana/basket.mjs` (`runBasketRound`), `src/pages/ParityPage.tsx`, `src/components/Parity*.tsx`, `src/components/WindowStudio.tsx`,
`src/lib/parity.ts`, `src/styles/parity.css`, `paybox-plugin/src/plugin.ts` (the five tools), `scripts/parity-doctor.mjs`,
`scripts/parity-smoke.mjs`, `scripts/parity-env.mjs`, `tests/parity*.test.mjs`, `tests/coingecko.test.mjs`, `tests/window.test.mjs`,
`tests/helpers/parity-*.mjs` (the test fixtures and their upstream), `tests/helpers/wallet-fixture.mjs` (the four wallet endpoints,
answered by their reference pages' rules; the Lens fixtures use it too).
