# Lens and Watch

Two features of the Ember Seeker app that live on this server. **Lens** reads any Solana token before a buy: is anything about it
built to trap a buyer, who got in first and are they still there, is there a way out. It reads a wallet the same way, from its
address alone: what is in it, and how much of that could be sold for what it says it is worth. **Watch** follows the tokens a wallet chooses and
pushes an alert when one moves. Both read Coingecko's onchain API with this server's key, so the phone holds none. They were built
from 1 December 2026 for Long Tail's track for Seeker apps with Coingecko data. The app is in its own repository, and
`node scripts/lens-mirror.mjs <app folder>` copies this code into its `backend/` folder, so that repository runs the same backend on
its own (`--check` says whether the copy is still the same as here).

Code: `solana/lens.mjs`, `solana/lens-wallet.mjs` (a wallet, read), `solana/watch.mjs`, `solana/lens-http.mjs`, and the Coingecko client `solana/coingecko.mjs`.

## Lens

`GET /api/solana/lens?q=<anything scanned>` answers one reading. `q` may be:

| What | Example |
|---|---|
| a mint or a pool address | `DT3fhd...gvdvz` |
| a link to a token or a pool | pump.fun, DEX Screener, Birdeye, Solscan, Jupiter (`/tokens/`, `/swap/SOL-<mint>`), Raydium (`?outputMint=`), GeckoTerminal, Photon, embercurve.fun/t/ |
| a Solana Pay request | `solana:<recipient>?spl-token=<mint>`: the token asked for |
| a coin page on coingecko.com | `/en/coins/<id>`: its Solana token, when it has one |
| text with an address in it | "CA: <mint>" |
| a ticker or a name | `$BONK`: read straight when one token owns the name, otherwise `candidates` to pick from |

A transaction signature is never mistaken for an address, and what cannot be read answers 400 or 404 with the reason in words.

### Where each part comes from

Every finding carries a `source`, and the app shows it on every line.

| Source | What |
|---|---|
| Coingecko | price, market cap, liquidity, pools (`tokens/multi`, `tokens/{mint}/pools`, `pools/{address}` with the volume by side); the honeypot flag, the score, the developer's wallet and its stake, the launchpad curve (`tokens/{mint}/info`); the largest holders (`top_holders`); the first trades (`tokens/{mint}/trades/range`, or `trades` for a token under three minutes old); liquidity added and removed (`pools/{address}/liquidity_events`) |
| Solana | the mint account: mint and freeze authority, and the Token-2022 extensions that change a transfer (fee, hook, permanent delegate, non-transferable, frozen by default). One more call names the owners of the largest holders' addresses |
| Ember | for a coin launched here: its module and fee, the fee a buy pays this minute (Sniper Shield), and its creation block as `solana/block0.mjs` recorded it |

A server with no Solana RPC (the demo) reads the two authorities from Coingecko and says so; the extensions are then listed as not read.

### The findings and the verdict

A finding is a fact with a level: `bad` (a red flag), `warn` (something to weigh), `good` (a check that came back clean), `info`.
The levels turn at the numbers in `RULES` (`solana/lens.mjs`), and `GET /lens/status` publishes them.

| Finding | Red flag | To weigh |
|---|---|---|
| honeypot | Coingecko flags it | |
| mint or freeze authority | live, on a token Coingecko does not list | live, on a token Coingecko lists (how a stablecoin works) |
| Token-2022 | non-transferable, frozen by default, permanent delegate, transfer hook, transfer fee of 10% or more | a smaller transfer fee |
| liquidity (not on a curve) | under $1,000 | under $10,000 |
| locked liquidity (when Coingecko gives it) | | under 50% (90% or more is clean) |
| liquidity removed in 24 h | half of what is there now, or more | a fifth or more |
| age of the first pool | | under a day |
| the ten largest wallets | half the supply or more | 30% or more |
| the largest wallet | 20% or more | 10% or more |
| the developer's wallet | 20% or more | 10% or more |
| the first block that traded | 20% of the supply bought in it | 5%, or three wallets or more (a bundle) |
| last hour in the main pool | | twice as much sold as bought, on $1,000 or more |
| 24 hours | | down 50% or more |
| no trade in 24 hours | | yes |
| an Ember coin | | its Sniper Shield is on: a buy pays more than the tax right now |

The verdict counts them: any red flag makes it "N red flags"; otherwise anything to weigh makes it "N things to weigh"; otherwise
"No red flags found", but only when the three things a reading stands on were read (the authorities, the liquidity or the curve, the
holders). Missing one of them it says "Too little to go on". What could not be read is listed in `gaps`, and the verdict says how
many. Nothing is advice, and the answer says that too (`verdict.note`).

### Who got in first

For a token that is not Ember's: the first pool's opening time comes from Coingecko's list of the token's pools, and the token's trades
in the two minutes from there come from the range endpoint (whole minutes, at most four pages of 300, oldest first whatever order
they came in). Each trade carries its block, which on Solana is the slot. Three rings, each inside the next:

- **the first block that traded**: several wallets in one block is how a bundle looks;
- **that block and the nine after it**: a few seconds, the snipers;
- **the first minute**.

Each ring: wallets, buys, sells, tokens, the share of the supply. Each wallet of the ten blocks: what it bought, how much of that it
sold inside the window, and, crossed with today's largest holders, what it still holds. The slice of a settled token never changes,
so it is kept for six hours; who still holds is crossed in on every read.

What it says when it cannot: no opening time (`unknown`), no trade in the window because Coingecko's history starts later than the
token (`none`, with the window it looked in), more trades in the first minute than the pages hold (`busy`: the first block cannot be
singled out, and the reading says so instead of showing the last of the minute as the first).

For an Ember coin the reading is Ember's own record of the creation block: exact, and with the 90% those buyers paid.

### The holders

Coingecko's forty largest, each named for what it is: a burn address; one of the token's own pools or a known pool, curve or lock
program's account; any other address no key exists for (a program's); the developer; a wallet Coingecko has a name for (an exchange);
a wallet. Only wallets and the developer count toward "the ten largest wallets hold", and the reading says what share was left out.

### What to read when nothing was scanned

`GET /lens/feed?kind=trending&duration=5m|1h|6h|24h` and `GET /lens/feed?kind=new`: Coingecko's trending pools on Solana and the
pools that opened last, one row a token. No verdict in the list: a token is read when it is opened.

### Screens: the tokens that pass a filter

Trending and New are Coingecko's lists. A screen is one the user chooses: `GET /lens/feed?kind=screen` reads Coingecko's megafilter
for coins (`GET /coins/megafilter`, a paid plan's endpoint, read from its reference page on 11 December 2026), always held to coins
with a token on Solana (`asset_platform_id=solana`), twenty rows a page.

| Screen (`preset=`) | What it asks the megafilter for |
|---|---|
| `runners` Running today | up 15% or more in 24 hours, $250,000 or more traded, market cap $1 million or more, the biggest gain first |
| `hour` This hour | up 5% or more in the last hour, $100,000 or more traded, market cap $500,000 or more |
| `dips` Dips that still trade | down 25% or more over 7 days, $250,000 or more traded, market cap $2 million or more, the most traded first |
| `small` Small caps that trade | market cap $1 million to $25 million, $500,000 or more traded |
| `micro` Micro caps | market cap $100,000 to $1 million, $50,000 or more traded |
| `float` Low float | 30% or less of the fully diluted supply circulating (market cap over FDV), market cap $5 million or more, the largest FDV first |
| `month` Up all month | up 50% or more over 30 days, $250,000 or more traded, market cap $1 million or more |

Bounds of one's own travel as query parameters, alone or laid over a preset: `mc_min`, `mc_max`, `vol_min`, `vol_max`, `fdv_min`,
`fdv_max`, `price_min`, `price_max` in US dollars (`250k`, `1.5m` and `2b` are read), `float_min` and `float_max` in percent,
`change=1h|24h|7d|14d|30d` with `change_min` and `change_max` in percent (`-25` is 25% down), `category` (a Coingecko category id),
`order` (one of the megafilter's twenty) and `page`. What is not a filter answers 400 with every fault in words, before a request
is spent. One bound is Lens's own: `liq_min`, the least a token's pools on Solana hold ($5,000 when not sent, `0` for none). "On
Solana" is Coingecko's word for a coin with a token there, and many coins that trade elsewhere have a bridged token on Solana that
hardly anybody trades; the megafilter cannot see that, because its volume and market cap are the coin's on every venue. `GET /lens/screens` lists the presets with what each asks for in words, the parameters, and whether this server's key
can screen at all; `?categories=1` adds Coingecko's categories by id and name, the ones that read like Solana's own corners first.

The megafilter names a coin by its Coingecko id and sends no address, so a page is finished in two more steps: each coin is tied
to its Solana mint (Coingecko's list of coins with their platforms, one request kept half a day; a coin listed since then is read
by itself), and the dollars in the tokens' pools are read from the onchain side in one request for the page (`tokens/multi`).
A row has the shape of a Trending row with more beside it:

```
{ mint, symbol, name, image, coingeckoId, rank, pool, dex, priceUsd, liquidityUsd,
  volume24hUsd,          // Coingecko's volume of the coin on every venue
  onchainVolume24hUsd,   // what its pools on Solana traded
  marketCapUsd, fdvUsd, floatPct, change1hPct, change24hPct, change7dPct, change30dPct, createdAt, buys1h, sells1h }
```

and the answer carries `title`, `words` (what was asked for, a phrase a line), `page`, `pages`, `total` (Coingecko's count of every
coin that passes, from the `total` header), `more`, `liqMinUsd`, and `leftOut: { noMint, noPool, thin }`: a coin with no mint in
Coingecko's records, or with no pool its onchain data knows, cannot be read by Lens; one that has a pool nobody traded in a day
is counted with those (`noPool`), because its move happened on other venues and there is nothing on Solana to read or to buy; and
one whose pools on Solana hold less than `liq_min` is not worth listing. All of them are left out of the rows and counted, so a
list never looks complete when it is not.
`total` counts what passed Coingecko's screen, before any of that. A figure Coingecko did not send is `null`, never zero. No verdict in the list, as in the other feeds:
the app opens Lens on the row's `mint`.

On a Demo key the megafilter is not asked: the route answers 403 with `code: "PLAN"` and the reason, `GET /lens/screens` says
`available: false`, and Trending and New are untouched. A page of a screen costs two requests to Coingecko, none for the next two
minutes.

### A wallet, read

`GET /api/solana/lens/wallet?q=<anything scanned>` reads a wallet from its address: an address, a link to a wallet's page (an
explorer, a portfolio), a Solana Pay request (the wallet it pays), or text with an address in it. Nothing is connected and nothing
is signed. Coingecko's four wallet endpoints stand behind it (the Analyst plan and above; all four have covered Solana since
1 December 2026, by its changelog):

| Endpoint | What the reading takes |
|---|---|
| `GET /onchain/wallets/{address}/balances` | every holding with its price, its value, its change over a day and the dollars in its token's pools; the wallet's total and its count of holdings (up to 200 holdings, the most valuable first) |
| `GET /onchain/wallets/{address}/pnl` | what the wallet took out and what it is sitting on, token by token, counted by Coingecko from the swaps it indexed (300 tokens) |
| `GET /onchain/networks/solana/wallets/{address}/trades` | its swaps of the last seven days (100, the newest first) |
| `GET /onchain/networks/solana/wallets/{address}/transfers` | the tokens that came in and went out in the same seven days (100; the native coin's transfers are not in Coingecko's list) |

One part is Lens's own reading of those figures and is named so on every line that carries it, **the way out**. A holding is worth
its balance at the last price only if somebody pays that price for all of it. Each holding's value is set against the dollars in
its token's pools as if they were one constant-product pool with half of them on the paying side: selling `V` dollars of a token
into `Q` dollars pays `V*Q/(Q+V)`. A holding gives up less than 2% that way (`liquid`), up to 20% (`heavy`) or more (`stuck`); one
with a price and no pool figure is `unknown` and is left out of the sum, never counted in full; one with no price is worth nothing
here. It is an estimate (a concentrated pool can pay more near the price, an empty side less) and it is called one.

The answer:

```
{ ok, kind: "wallet", address, at, updatedAt, verdict, findings, gaps, read: { pnl, trades, transfers },
  totals: { valueUsd, holdings, read, priced, unpriced, dayUsd, dayPct, exitUsd, exitOfUsd, exitPct, exitUnknownUsd },
  allocation: { top: { mint, symbol, pct }, top3Pct, solPct, dollarsPct },
  holdings: [{ mint, symbol, name, type, balance, priceUsd, valueUsd, sharePct, change24hPct, poolsUsd,
               exit: { usd, lossPct, level }, pnl: { avgBuyUsd, buys, sells, boughtUsd, soldUsd, realizedUsd, unrealizedUsd } }],
  rest: { count, valueUsd },      // holdings past the forty listed
  pnl: { realizedUsd, unrealizedUsd, tokens, best, worst },
  activity: { rows, more, swaps, in, out, lastAt },   // swaps and transfers in one list, the newest first
  came: [{ mint, symbol }] }      // held, arrived by transfer this week, never bought in a swap Coingecko indexed
```

The findings keep Lens's vocabulary (`{ id, level, title, text, source }`, the red ones first): `exit` (how much of the wallet
could come out: red under half, to weigh under 90%, clean above), `out:<mint>` (a holding larger than its pools can pay, the
three largest), `one` (one token is half the wallet or more: a fact when it is SOL or a dollar, to weigh otherwise), `worth`,
`unpriced`, `pnl`, `came` and `activity`. The verdict counts them: "Worth less than it says", "N things to weigh", "What it says
it is worth, it could sell"; a wallet that holds nothing reads "Nothing to read", and one whose way out could not be estimated
"Too little to go on", never clean. A part Coingecko could not send (its PnL, its trades, its transfers) is a line in `gaps` and
`false` in `read`, so "not read" is never taken for "nothing happened"; the holdings are what the reading stands on, and without
them the route answers Coingecko's error.

`GET /lens?q=<address>` on an address that is no token now answers its 404 with `readAs: "wallet"`, so the app can offer the
wallet reading for the same scan. A reading costs four requests (five for a wallet of over a hundred tokens) and is kept
`LENS_WALLET_SEC`. An address is something anybody may type, and every new one spends the server's key: the server reads
`COINGECKO_WALLET_READS` wallets fresh in a minute (30) and `COINGECKO_WALLET_DAILY` in a day by UTC (1,000), both counted
together with Parity's wallet view, and past either answers 429 with `code: "WALLET_BUSY"` and when to come back; the route
takes 20 requests a minute from one visitor. The day's count is what protects the key's month: 5,000 requests a day at the most,
whoever types. On a Demo key the endpoints are not asked: the route answers 403 with `code: "PLAN"`. `GET /lens/status` carries
`wallets: { available, keptSec, perMin, perDay, readToday }`.

## Watch

A wallet's list of tokens, each with rules, checked once a minute.

| Rule | Fires when | Read from |
|---|---|---|
| `up`, `down` (percent) | the price crosses the line, counted from the price when the watch was set (asked for at that moment: an answer older than ten seconds is not taken for it) | Coingecko `tokens/multi`, fifty tokens a request |
| `liq` (percent) | the dollars in the token's pools fall that far | the same request |
| `holder` | one of the ten largest wallets gave up a quarter of its stake and half a percent of the supply between two reads | Coingecko `top_holders`, a token at most every five minutes, ten tokens a round |
| an Ember coin | it graduated; its Sniper Shield ended | this server |

After an alert the baseline moves to where the market is, and a rule speaks at most once in fifteen minutes. Where the token stood
when it was first followed is kept apart, so the list always says what it did since.

**Signing in.** `POST /watch/challenge { wallet }` answers a message in Sign in with Solana's layout (the site, the wallet, a nonce,
five minutes to sign). The wallet signs it as a message through Mobile Wallet Adapter: free, no transaction. `POST /watch/session`
checks the ed25519 signature, the site's name on the first line, the wallet on the second and the nonce, and answers a session good
for thirty days, kept here as a hash. The session travels in the body of every other call, never in an address.

**Push.** The app registers an Expo push token (`POST /watch/device`). An alert goes to Expo's push service
(`https://exp.host/--/api/v2/push/send`), which delivers through Firebase Cloud Messaging; Firebase's key lives with Expo, not here.
A device Expo no longer knows is dropped. A wallet is pushed to at most forty times a day; the alert is kept on its list either way,
and the app shows the list whenever it is open, so a phone that cannot be pushed to loses nothing.

**Limits.** Eight tokens a wallet, twenty-four for a wallet holding a Seeker Genesis Token (the check `solana/points.mjs` already
makes). Four devices a wallet, six sessions.

**Where it is kept.** `solana-watch.json` beside the launches (`SOLANA_WATCH_FILE` moves it): the lists, the alerts, the devices'
push tokens, the sessions' hashes. A demo server asks for no signature, so it keeps all of it in memory and writes nothing.

Routes, all `POST` with `{ session }` unless said: `/watch/list`, `/watch/add { mint, rules }`, `/watch/rules { mint, rules }`,
`/watch/remove { mint }`, `/watch/device { token, platform }`, `/watch/device/remove { token }`, `/watch/seen`, `/watch/test`,
`/watch/signout`; `GET /watch/status` (counts and the last round, no wallet and no token); and on demo servers only
`POST /watch/round`, which runs a round at once.

Watch's routes stay open while emergency fee routing is on: they move nothing.

## Settings

`COINGECKO_API_KEY` is the only one that is needed, and Parity already needs it. The holders, the trades in a range, the liquidity
events and the four wallet endpoints are on the Analyst plan and above.

| Setting | Default | |
|---|---|---|
| `LENS_CACHE_SEC` | 45 | how long one token's reading is kept |
| `LENS_FIRST_PAGES` | 4 | pages of 300 trades read for a token's first minutes |
| `LENS_WALLET_SEC` | 60 | how long one wallet's reading is kept (at least 10) |
| `COINGECKO_WALLET_READS` | 30 | wallets the server reads fresh in a minute, Lens and Parity together (600 at most) |
| `COINGECKO_WALLET_DAILY` | 1000 | wallets the server reads fresh in a day by UTC, both together |
| `SOLANA_WATCH` | on | `0` turns Watch off |
| `SOLANA_WATCH_FILE` | beside the launches | where the lists are kept |
| `WATCH_EVERY_S` | 60 | seconds between rounds (at least 20) |
| `WATCH_PUSH` | on | `0` keeps alerts in the app only |
| `EXPO_ACCESS_TOKEN` | none | only if the Expo project has push security turned on |

What a reading costs: seven requests to Coingecko the first time a token is read by its mint (one more when it came as a pool, a
name or a Coingecko page), none for the next 45 seconds, and six after that for a settled token (its first trades are kept). A round
of Watch costs one request per fifty watched tokens, plus at most ten holder reads. A page of a screen costs two (the megafilter and
the pools of its tokens), plus one for Coingecko's list of coins twice a day. A wallet's reading costs four (five for a wallet of
over a hundred tokens), none for the next minute.

## Checking it

```
npm run test:lens        45 tests on fixtures in Coingecko's shapes, offline
npm run lens:smoke       14 checks over HTTP on a throwaway demo server, offline
npm run lens:fixtures    the same server kept up, to look at the app against it (every screen says "Test fixtures, not market data")
npm run lens:doctor      LIVE: every endpoint with your own key, that a trade's block is its Solana slot, that the range endpoint
                         reaches a new token's first minute, that the megafilter keeps the bounds and the order it was sent,
                         and a wallet through the four wallet endpoints: the one behind a trade it has just read, so that swap
                         has to be in the wallet's own trades, on the same side (the screener and the wallet reading were
                         written from their reference pages and have not been called from here);
                         --wallet <address or link> reads another wallet; --push "ExponentPushToken[...]" sends one real notification
```

The doctor is the half that cannot run here: it needs the key and the network. Run it before a deploy and after a plan change.

## What it does not do

- It reads public data. A token with no red flags can still go to zero, and the reading says so.
- "The first block" is the first block that *traded*. A pool that opened and saw no trade for a while has no bundle to show, and a
  token whose first pool is not among the twenty Coingecko lists first is read from the oldest pool that is.
- Coingecko keeps liquidity events for PumpSwap and Meteora DAMM v2 pools only, from May 2026 on; for any other pool the card says so.
- A screen is held to coins Coingecko lists (a coin id, a market cap): a token that only its onchain data knows is in Trending and
  New and in no screen. A screen's volume is the coin's on every venue, not its pools' on Solana; the row carries both, and a
  coin whose pools on Solana traded nothing in a day is left out (it passed the screen on another chain's trading).
- Coingecko's holders are in beta there. A list that does not come is a gap in the reading, never a clean one.
- A wallet's way out is an estimate from the dollars in each token's pools, not a quote: it does not know how a pool's liquidity
  is spread, and it prices each holding alone (two holdings sold into one pool pay less than the sum). A wallet's PnL is
  Coingecko's count from the swaps it indexed, so a token that came in by transfer has no buying price. The reading lists forty
  holdings of the 200 it reads and the last thirty moves of seven days, and says what it left out.
- An address says nothing about what it is: a token's mint read as a wallet is a wallet that holds nothing, and the answer says so.
- A top holder moving tokens to another wallet reads as selling: the chain does not say why a balance fell.
