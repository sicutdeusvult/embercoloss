# Ember and money

The platform token, the pages that show where the money is, and the modules and views that turn a coin's fees into something
other than a plain payout. Every number below is the launchpad's own; where an operator can change one, it is called a default.

## $EMBER, the platform token

$EMBER is Ember's own coin, mint `5dvXTZ5qwgafnHtwu3Ls3QrWx1U4LQsFeCuJgkk4QEC6` (6 decimals, a 1,000,000,000 supply like every Ember
coin). It is the featured coin: pinned to the top of every market list, with its own page at `/t/5dvXTZ5qwgafnHtwu3Ls3QrWx1U4LQsFeCuJgkk4QEC6`.
The platform wallet never sells $EMBER (a global guard; `SOLANA_ALLOW_EMBER_SELL` would lift it): a module that would have to spend $EMBER
on another asset pays holders in $EMBER instead, and the only place the platform ever parts with $EMBER is inside a coin's own pool, as that
coin's locked depth.

**Pairing a coin with $EMBER.** Since ui.118 a coin launched with $EMBER as its pair runs the Buyback & burn module and nothing else: every fee
buys the coin back with $EMBER inside the coin's own pool (the curve, and after graduation its own DAMM v2 pool, never a router that would sell
$EMBER on the way) and burns it, so the $EMBER stays locked as that coin's liquidity. The launch studio switches the module to Burn the moment
$EMBER is picked and greys the others out; the server refuses any other module on an $EMBER pair; the coin is stamped and the Council cannot
move it to another module. Since ui.170 the $EMBER pairs launched before the rule whose market cap is under $10,000 (`SOLANA_EMBER_BURN_FLOOR_USD`,
default 10,000) were moved to Burn for good too; their page carries the tag "🔥 $EMBER pair · Burn only". Older $EMBER pairs above the floor
keep the module they chose, and on those a burn, dip, Conviction, Deep Pool, Basket or Predict round pays holders in $EMBER rather than sell it.

**$EMBER's own buyback.** $EMBER itself is on Buyback & burn and runs on its own lane (ui.124): every 3 minutes (`SOLANA_FEATURED_BURN_MINUTES`,
default 3) from a $1 pot (`SOLANA_FEATURED_BURN_MIN_USD`, default 1), never parked, never swept as dust, never frozen. Since ui.319 the buyback takes
80% of every fee claim on the $EMBER pool (`SOLANA_FEATURED_SHARE_BPS`, default 8000); the platform's treasury pile gets the other 20%. The $EMBER
coin page's module ticket shows the pot charging toward the next burn and what was burned so far.

**The scheduled burn.** A burn campaign from the platform wallet, on while `EMBER_BURN_ENABLED=1`: `EMBER_BURN_TOTAL` tokens (default 3,000,000)
over `EMBER_BURN_DAYS` days (default 3), one burn every 15 minutes (`EMBER_BURN_SLOT_MIN`, default 15), 288 slots for the default plan. The schedule
is generated once from a stored seed: varied sizes from 300 to 50,000 (and more where the remainder is spread, in 1,000-token steps over the
mid and large burns) that sum to the total exactly. The keeper burns every due slot, catching up at most 6 missed slots per tick, and waits for a
top-up when the wallet cannot cover a slot. Every burn is a real SPL burn with its signature in the ledger (kind `burn`, pool `ember-burn`) and in
the live feed ("🔥 Ember burned N $EMBER · x of 3M"). Where it is visible: the "Scheduled burn" card on the $EMBER coin page (burned of total,
burns done of slots, surplus rows, next burn with a countdown, the end time, the sizes coming up, the recent burns with explorer links, the seed,
and the total of earlier campaigns) and `GET /api/solana/burnplan`. Beside it runs the surplus burn
(ui.125): on every 3-minute lane pass the platform wallet burns one extra size of 100, 200, 300 or 500 $EMBER (`SOLANA_EMBER_SURPLUS_SIZES`) from
what it holds above a 1,000 $EMBER floor (`SOLANA_EMBER_BURN_FLOOR`); since ui.127 the floor is the only reserve by default (what the ledgers say the
wallet owes is shown, not subtracted; `SOLANA_EMBER_SURPLUS_RESERVE_OWED=1` brings the old rule back), a pass is skipped while a holder round is between
its swap and its payout, and `SOLANA_EMBER_SURPLUS_BURN=0` turns it off. An optional extra buy (`SOLANA_EMBER_EXTRA_BUY_SOL`, off by default) spends that
much SOL per pass on $EMBER through Jupiter and burns all of it, keeping 1 SOL for fees. Nothing is bought for the surplus burn and no pot is touched.

**EMBER Booster.** A fee module any coin on any pair can pick: every 10 minutes (`SOLANA_BOOSTER_MINUTES`, default 10), once the round is worth $5
(`SOLANA_BOOSTER_MIN_USD`, default 5), the module side is swapped into $EMBER through Jupiter (no swap when the pair already is $EMBER) and burned;
rounds under the floor wait for the next one. It carries the holder-module share (60% of what Ember claims). $EMBERCAT, paired with MET, runs it
since ui.171 by its community's request. Other burners of $EMBER: a Conviction harvest sends part of the profit to burn $EMBER (20% on the
standard split), and the Billboard module's ad budget becomes $EMBER and burns through the Booster.

**Paying rewards in $EMBER.** A Holder rewards coin on any pair other than $EMBER can choose "Pay in $EMBER" in the studio: each round the holder
share is swapped from the pair token into $EMBER on Jupiter and paid out in $EMBER, so every payout is a buy of $EMBER. Coins that pay wallets in
$EMBER follow the ui.178 rule: a wallet's share under $2 (`SOLANA_EMBER_PAY_MIN_USD`, default 2) is held on the wallet, accrues round after round and
is sent the round it reaches the floor; their payout rounds run hourly (`SOLANA_EMBER_PAY_MINUTES`, default 60). The coin page says how many wallets
are accruing.

**What holding $EMBER unlocks.** Campfire (`/forum`) reads every profile's $EMBER balance into a tier shown on the profile and beside every post:
✨ spark (0), 🪵 ember (5,000), 🔥 flame (50,000), 🌋 blaze (500,000), ☄️ inferno (5,000,000); opening a board of your own needs 5,000 $EMBER
(`FORUM_BOARD_MIN_EMBER`, default 5,000), one board per wallet per day; posting needs none by default (`FORUM_POST_MIN_EMBER`, default 0). POLY,
the Super Intelligence at `/poly` (ui.330), gives a wallet holding 50,000 $EMBER (`POLY_CHAT_EMBER_MIN`, default 50,000) 150 messages a day
(`POLY_CHAT_HOLDER_DAY`, default 150) against 40 for a signed-in wallet and 8 for a guest. Points (Embers) are earned by activity, not by holding $EMBER.

**Where $EMBER's figures live.** `/meteora` shows "$EMBER burned since launch" as a count, a share of the 1B supply and the circulating supply; its
Transparency tab counts, per UTC day, the $EMBER the keeper wallet bought (tokens and dollars) and burned, read from the chain since 2026-09-09
(ui.126), whatever the buy was paid with.

## Fee vault (/vault)

The Ember Vault is a live view of the platform wallet: everything it holds right now, which is the platform's side of every fee (48% of the
trading tax by default; the page's copy reads the live split) in every pair token, plus anything parked for the next payout round (module pots,
jackpots, escrows). The strip shows the total value, the number of assets, the largest holding and the wallet address with its explorer link; a
card per token shows the amount, the price, the value, its share of the total and its kind (Launched here, Pair token, Base, Other), and links to
the coin page or the explorer. The snapshot is recomputed about once a minute (the page polls every 60 s), prices come from Jupiter (and Helius
where it answers), assets worth under $1 are hidden (`SOLANA_VAULT_MIN_USD`, default 1) and MET is excluded by design (`SOLANA_VAULT_EXCLUDE`).
Fees land in the wallet as the keeper claims them, on its tick every 5 minutes (`SOLANA_KEEPER_INTERVAL_MIN`, default 5). The page promises nothing:
"Public, verifiable, no promises: just the balances." Read it as JSON at `GET /api/solana/vault`.

What the platform does with its share: the platform part of every claim accumulates per pair token in the keeper wallet; once a token's pile is
worth $25 (`SOLANA_TREASURY_SWEEP_MIN_USD`, default 25) the keeper sends it to the platform receiver wallet and writes it to the ledger as `treasury`,
keeping a 1 SOL fee buffer (`SOLANA_TREASURY_SOL_BUFFER`). The sweep only ever moves what is free after everything the wallet owes: every module pot,
jackpot, carry and owed holder share, the scheduled burn's unburnt slots, the X-handle escrow, basket stock not yet delivered, Veil notes queued, USDC
booked to X Money handles, the YOLO and Paper Mill pots, the Reserve holdings and any per-mint reserve the operator sets. Out of the platform wallet
also come $EMBER's own buyback and surplus burns, the Stock Basket top-up (25% more than the pot buys, from the wallet's free balance, capped at $250 a
round and $2,000 a UTC day by default), the rent of every new DBC config (about 0.01 SOL, once per parameter set) and the gas of the coin wallets the
trading modules use.

Transparency (ui.139) lives on `/meteora`, Transparency tab, polled every 30 s from the ledger and the chain: five tiles for today (platform share
of the fees claimed, paid to creators, paid by modules, $EMBER bought, $EMBER burned) and one row per UTC day since 2026-09-28 (`EMBER_TRANSPARENCY_SINCE`)
with fees claimed, the platform share at the split stamped on each claim, paid to creators (Keep it / Split wallets and X handles), paid by modules
(holders, lotto and jackpot winners, bounties, burns, pools, vaults, Predict, Conviction, Booster, Basket, Council), $EMBER bought and burned from the
keeper wallet on chain, and a total row. Treasury bookings, sweeps, custody and write-offs count for nobody. Under the table the keeper wallet is
live: its $EMBER balance and its newest transactions with what each did (bought with what, burned, paid to how many wallets, received, sold). The
Overview tab carries the volume on Ember tokens and on Meteora, the trading fees on Ember pools read from every pool's lifetime counters (hourly),
the fees shared with holders and co, Meteora's protocol fees and the $EMBER burn bar. JSON: `GET /api/solana/transparency`.

## Points

Embers are Ember's points (ui.323): a ledger of what each wallet did on Ember, read by the Ember for Seeker app and by anything else through the API,
and never a token ("Embers are points on Ember, not a token, and carry no promise of one"). What counts:

- launch: +500 per coin launched, to the creator on record (the paying wallet of an app or PayBox launch), 3 a day at most;
- graduate: +2,000 to the creator when a coin graduates;
- volume: 1 point per $1 traded on an Ember coin, net of round trips: per wallet, coin and UTC day the credited volume is the larger of bought and
  sold, so buying and selling the same $1,000 earns 1,000 points, not 2,000;
- swap: 0.5 point per $1 of any-token swaps made through Ember's app or plugin, claimed by signature and verified on chain (the claiming wallet must
  have signed; the size is the SOL or USDC leg; a swap older than a week is refused);
- first trade: +50 the first time a wallet trades on a UTC day; a streak counts consecutive days with a trade;
- daily cap: 5,000 points a day from volume and swaps together (launch and graduation bonuses sit outside it); trades under $1 do not count;
- Seeker: ×1.1 on volume and swap points for a wallet holding a Seeker Genesis Token (each token counts for one wallet; `SOLANA_POINTS_SEEKER_MULTIPLIER`,
  default 1.1).

Seasons are ISO weeks (Monday 00:00 UTC); the leaderboard is the season's and lifetime totals are kept beside it. The API: `GET /api/solana/points?wallet=`
(season points, lifetime, rank, today's points and the cap left, the breakdown, launches, streak, recent entries, the rules, the Seeker status),
`GET /api/solana/points/leaderboard?limit=` (50 by default, 200 at most) and `POST /api/solana/points/claim` with a wallet, a signature and a kind
(`trade` or `swap`). Points touch no wallet and no key; `SOLANA_POINTS=0` turns the ledger off. The website itself has no points page: the app shows them.

## Referrals

Every wallet has a referral link to every coin on its curve: `/t/<mint>?ref=<wallet>`, copied from the "Share & earn" card on the coin page
("Copy link" once a wallet is connected). The referrer is remembered in the visitor's browser per coin, with a global fallback, and sent with every
curve buy. The payment is Meteora's, not Ember's: a swap that carries the referral account pays it 20% of the protocol fee, which is 4% of the
trading tax (0.08% of a trade on a 2% tax, 0.12% on 3%), in the pair token, by the program itself the moment the trade lands. No claiming, no
keeper. Ember keeps the leaderboard: per coin, the referrers by referred buy volume with their buys, distinct wallets, estimated earnings and last
buy (the card shows the top 8; `GET /api/solana/referrals/<pool>` the top 20, `GET /api/solana/referrals/wallet/<wallet>` one wallet's totals). The
limits: a self-referral is never recorded; a referrer is never credited on its own buys; referral rewards run while the coin is on its curve, and
after graduation trades route through Jupiter. Cashback (ui.143, on by default, `SOLANA_CASHBACK=0` turns it off): a curve trade with no referrer
carries the trader's own account as the referral account, so the same 4% of the tax comes straight back to the buyer ("Cashback to you" in the trade
panel); a buy routed end to end through Jupiter carries no cashback. The Roadshow module (PreStocks pairs) pays the day's referrers the whole fee
side at the New York close on top of the on-chain 4%.

## Portfolio (/portfolio)

The connected wallet's own page. Without a wallet it shows the wallet landing and the claims card for social handles. With one: a header with the
address, a "Public payout page" button (to `/w/<wallet>`) and "Launch a coin"; the claims card (fees sent to an `@handle`, `github:name` or
`twitch:name` named in a Split are escrowed until that person signs in with that account and claims them here); four figures (holdings value,
coins held, coins created, creator fees paid); and three tabs:

- Holdings: every Ember coin the wallet holds, read from its token accounts (SPL and Token-2022), with balance, value, share of the 1B supply and a
  countdown to the coin's next payout round; sorted by value.
- Created: the coins launched from this wallet with market cap, tax collected, paid to you, pending, and for a graduated coin the LP fees with a
  Claim button. The note on the tab: nothing is claimed on the curve, the keeper pays the creator's share of every round straight to the wallet
  (Keep it: the whole module side; Holder rewards and Top Buyer Bounty: the part the creator kept; other modules: routed as promised); a graduated
  coin's locked LP position is the only thing claimed by hand, and only where the launch gave the creator a share of the locked liquidity (by default
  the platform holds 100% of it: `SOLANA_LOCKED_PLATFORM_PCT` 100, `SOLANA_LOCKED_CREATOR_PCT` 0).
- Payouts received: the newest 100 payouts to this wallet from Ember coins, each with its kind (holder reward, SuperLotto round, Daily Jackpot,
  top buyer bounty, LP reward, graduation airdrop, Gacha card, creator share), amount in the token actually received, time and the Solscan link
  (a Gacha row links the card on Collector Crypt).

Polled every 30 s. In the demo the balances cannot be read.

## Payout lookup (/w)

"Did I get paid?" is a ledger lookup that needs no wallet connection: paste any Solana address at `/w` (or open `/w/<wallet>`) and the page shows
every payout that wallet received from Ember coins. The strip: received all time in USD, number of payouts, how many coins paid it, the address.
"Which coins paid you" groups the payouts by coin, in the token actually received (plus SOL where a round was converted), with a count per kind and
the last payout; "Holding now" lists the Ember coins in the wallet with amount, share of supply, value and when each pays next; "Every payout" is one
row per transaction, newest first, with the kind (🌾 LP reward, 🎓 Graduation airdrop, 🏁 Finisher's bag, 🪙 Holder reward, 🎟️ SuperLotto win, 🎰 Daily
Jackpot, 🏆 Top buyer bounty, 👤 Creator share, 🎴 Gacha card), the round number, the amount, its USD and the Solscan link ("kept in place" for a
booking with no transfer). USD is as recorded at payout time (older rows: today's price). The row list holds the newest 100 entries per wallet; the
all-time sums per coin cover everything. JSON: `GET /api/solana/wallet/<address>`, updated as the keeper pays.

The "Paid" page, `/paid`, is the public board of fees sent to social handles: creators name an `@handle` in the Split module, and if that person is
on Ember the share lands in their wallet every round, otherwise it waits under their handle (escrowed per handle, in the pair token, inside the keeper
wallet) until they sign in with X and claim it from the Portfolio; every payment and claim is a public transaction. The board lists, per handle,
what is waiting, claimed and paid directly, the coins it came from and the last activity, then the receipts; a ✓ marks a handle already signed in,
🪪 one held for. Nothing is converted to fiat. The page is open only where the operator set `EMBER_PAID_PAGE`; otherwise it says it is paused and that
fees sent to handles still accrue and are claimed from the Portfolio after signing in with X.

## Stock pairs (/pairs)

The pairs page ("A world of pairs") lists every pair token a coin can be priced in: the registered quote tokens with their price, name, provider and
how many coins are paired with each. Tabs: All tokens, Stocks, Pre-IPO (PreStocks), Tessera, Crypto, Memes, with a provider filter and a sort (most
paired, name, price). SOL and USDC are always there; the stocks come from issuers registered by the operator, among them xStocks (Backed), PreStocks,
Ondo, Backpack, Shift, Trado and Sunrise, plus crypto pairs (ZEC, PUMP, MET, JUP, BONK, …) and memes. Selecting a pair opens its panel: token price,
coins paired, reported liquidity, token holders, the mint address to copy, and "Launch with X", which opens the studio with that pair preselected
(`/launch?pair=<mint>`). The pair is what the coin trades against, what its fees are collected in and what its module pays holders in: a coin paired
with NVDAx pays its holders NVDAx, a coin paired with a PreStocks share pays its holders that pre-IPO share (the IPO Bell, the Floor and the Tessera
modules pay at the New York close). A pair that charges a Token-2022 transfer fee (every PreStocks and Tessera share so far) is listed but locked
until it is open: "needs Meteora badge" while Meteora has not created the token badge (the server re-checks every ten minutes and opens the pair
the moment it exists) or "needs DBC 0.2.2" on a server that does not run the new program (live since 16 October 2026). The disclaimer on every
selection: "Tokenized stocks are not direct company shares. Availability and token mechanics depend on the issuer. Check the token before launching."
The local stock graphics are presentation artwork, not a token registry or proof of affiliation; mints and availability come from the registry.

Buying a stock-paired coin: the trade panel has a "Pay with" choice. Paying with the pair token goes straight to the curve. Paying with SOL or USDC
routes through Jupiter to the pair token and buys the coin in the same transaction, signed once ("SOL → NVDAx → COIN · one tx"); any pair token above
the route's guaranteed minimum is change that stays in the wallet. Since ui.302 the route the page quoted is the route the wallet gets: the Jupiter
leg takes half the slippage budget, the curve is told the page's own minimum, a prepared route poorer than the quote by more than 1% is shown before
the signature, and when no composed route fits the buy goes to Jupiter end to end (no cashback on that route) or is refused with the shortfall, in
which case the page says to pay with the pair token directly. A sell returns the pair token. After graduation every trade routes through Jupiter into
the DAMM v2 pool. Quotes: `GET /api/solana/swap/quote?pool=&amountIn=&side=buy|sell&inputMint=`.

The Stock Basket module is the other side of the stocks: on a SOL or USDC pair only, nothing to the creator, 95% of what Ember claims
(`SOLANA_BASKET_HOLDERS_BPS`, default 9500) fills a pot and 5% is the platform's; every hour (`SOLANA_BASKET_MINUTES`, default 60), once the pot is worth $10
(`SOLANA_BASKET_MIN_USD`) and $1 per asset (`SOLANA_BASKET_MIN_PER_ASSET_USD`), it buys the basket the creator picked at launch (up to 25 tokenized
stocks plus up to 5 extras such as ZEC, MET, JUP, HYPE or INJ, 30 at most, one equal slice per asset) and the stocks are divided among every wallet
holding at least 100,000 of the coin (`SOLANA_BASKET_MIN_HOLD`), by balance, up to 2,000 wallets; pushed to wallets automatically or claimed from the coin
page at any time. Only xStocks are in the basket menu by default (`SOLANA_BASKET_PROVIDERS`); the platform adds 25% on every round from its own free
balance (ui.101).

Stock logos: a pair's avatar is, in order, the operator's logo override, a local logo bundled with the site, the registry's icon (the issuer's own,
proxied and cached by the server), else the ticker's initials. Local SVGs exist for AAPL, NVDA, TSLA, MSFT, GOOGL/GOOG, AMZN, META, COIN, HOOD, SPY/QQQ/TQQQ,
BTC and ETH/WETH; a ticker's x, on or PRE suffix is stripped first, so NVDAx and NVDAon wear the same mark; local PNGs cover WIF, PENGU, POPCAT, TRUMP,
FARTCOIN, PNUT, MOODENG, JUP, SEEKER, CARD and INJ; SOL, USDC and USDG have their own marks and EMBER wears the brand.

## Curated (/curated)

Curated launches are coins the Ember Curve team has reviewed and put its mark on. Anyone can still launch; the mark is an editorial flag that only
an admin wallet can set, with a note of up to 280 characters saying why the coin was picked. The hallmark is a struck medallion with the Ember flame
(never a checkmark): it sits beside the coin's name on cards and on the coin page, and `/curated` lists every marked coin as a wide
plate, newest pick first, with the curator's note set large, the description, market cap and progress to graduation, 24h volume, holders, what its
module has paid out and in how many rounds, the links, the date it was curated and a Trade button. The page states its standards (the people behind
the coin are known and were talked to; the fee routing is checked against the public ledger; the record is reviewed and the mark can be taken away)
and its disclaimer: the mark is an opinion, not financial advice and not a promise about price; curated coins can go to zero like any other coin.
Rules of the mark: the curated date is set once, when the mark is first given; taking the mark away clears the note and the date; a hidden coin
cannot carry it; the admin wallet that gave it is never exposed. The same hallmark with the label "Verified" marks a fomode coin whose recipient
wallet was taken from the FOMO leaderboard by the server rather than typed by the launcher.

## Listings and partners

A listing (ui.276) is a token that was not launched on Ember but belongs on its lists: an admin lists it by mint, the site reads its name, symbol,
decimals, logo, links and numbers from the chain, Jupiter's token directory and DexScreener, and the token appears on Markets at once,
shaped like a coin, wearing a badge where a coin shows its module (Listed, Partner, Ecosystem, Backed, Community, Launchpad or a custom text, in gold,
teal, coral, violet or ink). Its page at `/t/<mint>` carries the badge and Jupiter's verified tag, price, market cap and FDV, volume, liquidity and
holders, the deepest pair's chart from DexScreener, the chain's 20 largest accounts, an About card and the authorities. The numbers refresh every
minute on the server. The user-visible rule, printed on the page: "This token was not launched on Ember. An admin listed it … a buy or sell from
this page is a Jupiter swap: no Ember fee, no fee module, no holder rounds." Ember runs nothing for a listed token: no keeper lane, no rounds, no
custody; the Markets module filter has a Listed entry.

Partners are the people who integrate, index or issue the assets Ember launches on: the collaboration guide at `/partners` (also `/collab`, ui.283) is
unlisted (no nav entry, kept out of search indexes) and written for them. Its twelve sections are read from the running server as the page loads:
what identifies an Ember launch (the DBC program, the platform wallet as partner and fee claimer on every config, the launch signer that co-signs
every create-pool transaction with the Memo `ember-launchpad:<SYMBOL>`), which wallets are Ember's and not traders (the platform wallet's swaps are
buybacks, zaps and holder-round conversions; everything signed by any other wallet is organic; Ember runs no market maker), the fee split and the
anti-sniper options, graduation (DAMM v2, the derived pool, the crank, the liquidity permanently locked and held, not burned), routing, the pair
tokens with their transfer-fee state, token metadata, the data endpoints, every config key with the modules launched on it, analytics for issuers
(new-to-asset wallets, organic volume, per-coin indexing), every module in its family (creator side, holder rewards, buyback and burn, games and
races, fees that trade, the toll, pre-IPO at the New York close, Tessera), how a launch happens and what it costs (the pool rent paid by the
creator, a few hundredths of a SOL, and the first buy if any; no listing fee), and a lookup that answers "was this launched on Ember?" for a mint, a
pool, a config or a symbol. JSON: `GET /api/solana/partners`, `GET /api/solana/launches`, `GET /api/solana/lookup?q=`,
`GET /api/solana/partners/recipients?ticker=` (every wallet Ember ever paid in that token). There is no partner revenue share: a partner's economics
are the public fee split, and a listed token's badge carries no payment.

## X Money

X Money (ui.119, on-chain rail since ui.205) is the module that pays a person on X in dollars. The creator names any X handle at launch (1 to 15
letters, digits or underscores), or since ui.236 up to three handles with a split in basis points that adds up to 100%; the handle needs nothing: no
wallet, no sign-up, no idea the coin exists. Every round the module side (the creator share, 40% of what Ember claims, since one person is paid) is
swapped to USDC and booked to that handle in dollars; rounds under $1 (`XMONEY_MIN_USD`) wait. Ember keeps 30% of the module side
(`XMONEY_CUT_BPS`, default 3000, at most 50%; it funds the rail, the swaps and the sends) and 70% is the handle's; a coin launched as a charity coin
keeps the cut at 10%. The USDC stays in the platform wallet as an obligation until it is sent. Payouts fire at milestones: the handle's whole unpaid
balance goes out when it reaches $5, $10, $20, $50, $100, $250, $500, $1,000, then every $1,000 (`XMONEY_MILESTONES`); the first coin that names a
handle sets its speed: fast ($2, $5, $10, $20, $50, $100, $250, $500, $1,000), standard, or whale ($100, $250, $500, $1,000). The keeper pays the queue
on-chain: MoonPay's PayBox resolves the handle to the wallet its owner connected, the USDC goes straight there from the platform wallet and the
transaction signature is the receipt. The first wallet a handle resolves to is pinned; if PayBox ever answers with a different one the payout is
held rather than paid to a stranger. A handle not on PayBox yet keeps its money booked (retried hourly) and is paid the day it opts in: open the
PayBox app, connect the X account and turn on "Let people pay me" (off by default). A handle that would rather not be paid signs in with X on
`/xmoney` and opts out: from the next round its coins' fees go to the Ember treasury. The module is open when the server has a PayBox key
(`XMONEY_ENABLED` forces it either way) and is not available on an $EMBER pair.

The page `/xmoney` ("Paid on X Money") shows the totals (handles named and coins, booked to handles with the gross, sent on X Money with the number
of sends, waiting for a milestone with what is due now), a table per handle (booked, sent, waiting, the coins, the next milestone), the receipts
with their transactions and the opt-out box. The coin page of an X Money coin carries the same for its handle: booked from this coin and in total,
sent, waiting, the next milestone, receipts.

## Wheel (/wheel)

The Ember Wheel, a prize-wheel game for $EMBER holders, was removed entirely in ui.22 (1.37.0-ui.22): its module, page, promo, nav link, API
endpoints, keeper step and treasury prize reserve are gone, and `/wheel` is not a route. The only trace is read-only accounting that keeps
historical wheel payout rows from being miscounted, so past books stay correct. The release that removed it also set the keeper's activity gate:
after a one-hour grace a coin is visited only at or above $10,000 of market cap (`SOLANA_KEEPER_MIN_MCAP_USD`, default 10,000; `SOLANA_KEEPER_GRACE_MIN`,
default 60), except the platform coin, graduated coins, coins with money parked in a module and Conviction coins, which are always served.

## Predict

Predict (ui.103) is "fees that bet on the world", on Jupiter Prediction Markets. Every hour (`EMBER_PREDICT_ROUND_MINUTES`, default 60) the module side
is split in two: half pays the holders straight away as a normal holder round, half is the hour's stake (`EMBER_PREDICT_STAKE_BPS`, default 5000). During
the first 45 minutes of the hour (`EMBER_PREDICT_VOTE_MINUTES`, default 45) the holders vote, in the 🔮 Predict tab under the chart, on which open
Jupiter market the stake goes to and which side, YES or NO: one vote per wallet per hour, changeable until the vote closes, signed as a message with
no gas; the weight is the voter's balance when the vote closes, never more than when they voted, and selling drops the vote. The coin's oracle shapes
the weights: balance (one token one voice), √balance (whales tamed) or top50 (a council of the fifty largest). When the vote closes the keeper swaps the
stake to USDC, moves it to the coin's own prediction wallet and buys the heaviest pick's contracts; a pick that cannot be placed is passed over for the
next heaviest. Jupiter's minimum order is $5 (`EMBER_PREDICT_MIN_STAKE_USD`); a stake under it keeps building; at most $500 goes in an hour
(`EMBER_PREDICT_MAX_STAKE_USD`, default 500) and the rest waits; the coin's appetite scales both (timid 0.6× the share and 0.5× the ceiling, degen 1.4×
and 3×); streak fire, when on, raises the ceiling 25% per straight win up to 2× and one loss puts it out. A market must stay open at least 10 minutes
after the stake and resolve within 7 days. The position is then watched every tick: sold when worth half its cost (`EMBER_PREDICT_SL_PCT`, default 50),
sold at +80% (`EMBER_PREDICT_TP_PCT`, default 80), otherwise held to the result, where every right contract pays $1 and a lost one pays nothing. Whatever
comes back is swapped to the pair token and joins the holder pot: 100% to the holders with the next round. Ember charges nothing on prizes; nobody
voted, the stake waits for the next hour. Categories offered for browsing: all, crypto, sports, politics, esports, culture, economics, tech, with a
search over every open Jupiter market. Each coin bets from its own wallet, shown on the card from day one with its positions on Jupiter and Solscan.
The module is open for launches once the server can read Jupiter; positions are simulated at Jupiter's live prices ("paper") until the operator turns
the live venue on, and the card says which.

## Conviction (perps)

Conviction is "fees that take a position". At launch the creator picks a market, a side and a leverage tier; the conviction share of the module side
(50% to 100%, default 70%; the rest pays the holders) is swapped to USDC every round and pushed as collateral into the coin's own account on the venue.
The venue since ui.74 is Jupiter Perpetuals: SOL, ETH and wBTC against the JLP pool at the oracle price, no orderbook slippage, 0.06% to open and
close plus an hourly borrow fee; Phoenix Perpetuals is the alternative venue the operator can pick. Base tiers only: 2×, 3× or 5× (`EMBER_PERP_TIERS`).
The keeper runs a fixed policy: open once $20 of collateral has accrued (`EMBER_PERP_OPEN_USD`); top up a healthy position as collateral and size, an
underwater one as collateral only; harvest every time unrealized profit rises 25% of collateral above the last high-water mark by closing 20% of the
position (standard; steady is 15% steps closing 35%, degen 60% steps closing 10%); the realized profit leaves the venue and is split 50% to a holder
round, 30% to buy and burn the coin, 20% to buy and burn $EMBER (standard; "holders first" 80/10/10, "burner" 20/60/20). A liquidation is recorded
and announced, the coin rebuilds from fresh fees and reopens after $50 (`EMBER_PERP_REOPEN_USD`); three liquidations in 30 days move the coin to the
Holders module. Caps: at most $1,000 of new notional per tick and one venue action per coin per tick. Each coin trades from its own wallet derived from
the platform key, shown on the card with the venue's account; the card shows the pot opening level, the position (collateral, mark, liquidation price,
the next harvest), the harvests and what each paid holders, burned of the coin and burned of $EMBER. Positions are simulated at live prices ("paper
mode") until the operator turns the live venue on; the module shows as "soon" until `EMBER_PERP_ENABLED=1`.

## Yolo

YOLO (ui.271) trades a coin's fees on Jupiter's YOLO venue (jup.ag/yolo), 500× to 1,000× on SOL, BTC or ETH against the House, from the coin's own
Solana wallet (derived from the platform key and held by Ember; its address is on the coin page with every trade and payout), with JupUSD as
collateral and payout. Pairs: SOL, USDC or JupUSD only (the fees become JupUSD on Jupiter before they trade). The dials, set at launch: the market
(SOL by default), the stance (coin flip, momentum, which follows the last hour, or a hedge of both sides), the leverage (500, 600, 700, 800, 900 or
1,000×; 1,000 by default), how much of the bank a round deploys (25, 50 or 100%; 50 by default), what a win does (paid to the holders in JupUSD, or
compounded into the bank), a take-profit (none, 50, 100, 200 or 400% of collateral; 100 by default) and a stop (none, or −50%). A round opens every
hour (`YOLO_INTERVAL_MIN`, default 60) from the bank once the pot holds $5 (`YOLO_FUND_MIN_USD`); a bust (the price one leverage-th against the position)
ends it, hands the collateral to the House and the next round opens at once; a watch every 20 s closes a round early at the take-profit or the stop,
because the venue has neither. Every win is paid by the House in JupUSD (the venue applies a 0.2 bp deadband, adjusts the profit along its curve and
takes 2% of the adjusted profit) and goes to the holders once $5 is due (`YOLO_PAY_MIN_USD`), or compounds; every loss stays with the House. The coin
page ticket shows the live position against the market, the bank, rounds won, lost and busted, the wallet with its Solscan links, and the venue's own
state (paused, capacity full, a payout queued when the House is short). The module is open only after the operator's live rehearsal; it shows as
"soon" otherwise.

## Paper trading

Two things on Ember are "paper". First, paper mode: Conviction and Predict run their whole product (launch, card, ledger) on real markets and real
prices while the live venue is off, with positions simulated at the venue's live mark; the card says "Paper", and the fees collected for the coin
are kept and deployed once the venue goes live. Second, the Paper Mill module (ui.259), which trades on Papertrade (papertrade.xyz), a venue of
synthetic BTC and ETH perps on Hyperliquid's chain, up to 1,000×, from the coin's own account there. SOL or USDC pairs only: USDC bridges as it is,
SOL is swapped to USDC first. Dials: the market (BTC or ETH), the stance (coin flip, momentum or a hedge of both sides), the leverage (100, 500 or
1,000×), how much of the balance a round deploys (25, 50 or 100%), what wins do (keep or pay out), a take-profit (none, 50, 100, 200 or 400%) and
where dividends go (holders or compound). Every hour a round opens from the balance; the pot waits below $25 before a bridge (`PAPER_BRIDGE_MIN_USD`),
Circle's forwarding fee is about $0.35 and Papertrade charges $1 once on the first deposit. The venue is designed so the trading leg loses on average;
the product is what a loss mints: $PAPER, the venue's token, which the coin stakes at once and never unstakes, and staked $PAPER earns a share of every
fee the whole venue collects, in USDC, forever. Since ui.313 the USDC tap is closed by default: every $PAPER is staked and the staking rewards are left
on the venue to accumulate ("Dividends accumulating" on the coin page); the operator's `PAPER_CLAIM_USDC=1` reopens the claim, withdraw, bridge-home and
pay-the-holders life, with holder rounds every hour from $5. Every coin claims its leaderboard name `ember.SYMBOL` on the venue, so the board shows
whose account it is, and the coin page shows the address for anyone to check. `/stats` shows the Paper Mill's all-time figures (fees sent, notional
traded, rounds, wins, busts, $PAPER staked, dividends, what reached the holders). The module shows as "soon" until the operator enables it after a
passing live rehearsal.

## Tessera

Tessera (ui.279) is a second issuer of tokenized pre-IPO shares on Solana; its three pairs on Ember are T-SpaceX, T-Kalshi and T-OpenAI, on their own
tab of `/pairs`. Three modules exist only on Tessera pairs, each paying the day's fees in the pre-IPO share once a day at the 4 pm New York close
(16:00 New York time, Monday to Friday; weekend and holiday fees ride into the next close), nothing to the creator, a pot of at least $10
(`FLOOR_MIN_USD`), at most 300 recipients (`FLOOR_MAX_RECIPIENTS`), a holder being a wallet with at least 0.005% of the supply:

- 🧩 Mosaic: the pot in three tiles. Holders by balance; the day's net buyers by what they added, one wallet taking at most a quarter of that
  tile; the newcomers who bought for the first time and still hold at the close, equally. The creator picks the split: balanced (50 / 35 / 15),
  holders first (70 / 20 / 10) or traders first (30 / 50 / 20). A tile with nobody in it folds into the holders' tile, so the pot always pays.
- 🔁 Relay: a relay is a reply chain in Campfire about the coin (a post with the $SYMBOL cashtag, a reply, a reply to the reply), each leg a different
  holder; the pot is split among the runners by the longest relay each one ran (a four-leg relay pays its runners twice a two-leg one). Relays under
  the minimum (2 or 3 legs, 2 by default) do not count; a runner who does not hold 0.005% at the close is skipped and the relay goes on around them.
- 💓 Pulse: one post or comment with the cashtag a trading day keeps a holder's pulse; miss a trading day and the streak resets (weekends do not
  break it). The day's pulsers split the pot by streak length, capped at 7, 14 or 30 days (14 by default): the 14th day pays fourteen times the first.

Nobody relayed or pulsed, the pot carries; after 3 silent closes (`silentCloses`) the pot goes to every holder by balance, so money is never stranded.
The coin page ticket shows the day's tiles, relays or streaks, the connected wallet's own standing and the last closes. Campfire posts come from
wallets that signed in, the holdings are read from the chain at the close, and the IPO Bell module runs on Tessera pairs too.

## Floor

The Floor (ui.270) is four social modules that exist only on PreStocks pairs (OpenAI, Anthropic, Anduril, Neuralink, Figure AI, Kalshi, Polymarket,
Oura). The coin's fee side waits all day in the pre-IPO share and is paid once a day at the 4 pm New York close, Monday to Friday, to the people who
did something for the coin that day; nothing to the creator; a $10 pot floor, 300 recipients at most, holders of 0.005% or more:

- 🎤 Earnings Call: talk to earn. Holders who posted about the coin in Campfire that day ($SYMBOL in the post or its thread) split the pot weighted by
  holdings × heat; heat is holder-weighted (a vote counts by the voter's bag, one voter at most as three average holders; heat 10 doubles a speaker's
  weight, nothing beyond), so empty wallets move nothing. Quiet holders earn nothing, or 30% by balance when the creator picked the 70 / 30 split.
- 📣 Roadshow: share to earn. Beside Meteora's instant 4% of the tax per referred buy, the whole fee side of the day is split among the day's
  referrers by the buy volume their links brought, or by the new wallets they brought (the creator's pick).
- 🎯 Price Target: call the close. Every holder makes one call a day on the pre-IPO share's price at the next close (the latest call counts; a free
  signature, no transaction); prestocks.com's own feed is the oracle, Jupiter if the feed is down. The closest call, the closest three (default) or the
  closest 10% of callers split the pot by holdings; the calls are public on the coin page.
- 🪧 Billboard: ads. 25, 50 (default) or 75% of the day's pot buys the coin's placement: a seat on the Billboard, the strip at the top of the Markets page, weighted by what each
  coin spent, and a post from @embercurve; that money becomes $EMBER through the Booster and burns. The rest pays the three most-heated Campfire posts
  about the coin, 50 / 30 / 20, to whoever wrote them.

Every input is checkable: Campfire posts and votes come from signed-in wallets, referrals are Meteora's on-chain attribution, the oracle is the
issuer's public feed, holdings are the chain. After 3 silent closes a pot with nobody to pay goes to every holder by balance. The coin page ticket
shows the day's speakers, referrers, calls or ad budget, the connected wallet's standing and the last closes.

## Deep Pool

Deep Pool turns the module side into the coin's own liquidity and its own LP farm. On the curve there is no pool yet, so the module side pays the
holders every round like Holder rewards (the holder-round clock: every 30 minutes once the pot is worth $10). At graduation the coin gets its DAMM v2
pool, and from then on each round, once the pot is worth $20 (`SOLANA_DEEP_MIN_USD`, default 20), is split: 70% is the zap (half of it buys the coin, then both sides are added to the platform's position on the pool)
and 30% funds Meteora's reward slot of the pool in the pair token, streamed over 7 days (`SOLANA_DEEP_REWARD_DAYS`) to every liquidity provider
pro-rata, so outside liquidity earns a visible yield for sitting next to the coin's own depth. Once the platform's position holds 50% of the pool's
liquidity, every round goes to rewards. The reward slot has to be opened once by the pool's creator (migrated pools are created by Meteora's migrator,
so the coin's creator signs it once from the coin page; Ember funds it every round after); until a fundable slot exists, the whole round is zapped as
depth. A zap buys the coin with no more than 15% of quoted price impact (`SOLANA_DEEP_MAX_IMPACT_PCT`), halving the buy until it fits and leaving the
rest for the next round; every transaction is simulated before it is sent, and a refusal leaves the pot for the next round.

The liquidity is built, not withdrawn: it is platform-owned, from fees ("Platform-owned (from fees)" on the card), the migration position is
permanently locked on chain, and with the lock switch on (`SOLANA_DEEP_LOCK`, ui.132) everything a zap adds is permanently locked too, so the fees on
that depth flow to the holders forever and the book only ever gets deeper. The creator never holds or withdraws it. A holder's own liquidity, added on
Meteora, stays theirs: since ui.96 the card reads the pool (total liquidity in both legs and USD, the platform's slice and its share) and, for the
connected wallet, its own position (value, share of the pool, both legs, unclaimed fees, locked or not) with a link to manage it on Meteora. On an
$EMBER pair the zap is off by default, because the platform never sells $EMBER, and the module side pays holders in $EMBER; with `SOLANA_DEEP_EMBER_ZAP`
on, the zap buys the coin with $EMBER inside the coin's own pool only and locks both sides there forever. Deep Pool carries the holder-module share
(60% of what Ember claims) and is not offered on a deployment with a timed LP lock.

## Fees paid to Meteora and to the platform

Every Ember coin is a Meteora Dynamic Bonding Curve pool whose trading tax (1, 2, 2.5 or 3%, the creator's pick; 2% by default) is collected in the
pair token. Meteora's protocol share, 20% of the tax (`SOLANA_METEORA_TAX_PCT`, default 20), is taken on chain by the program itself; Ember never
touches it and only ever claims the rest, 80% of the tax. Of what Ember claims, the module side and the platform share are divided by the coin's module
(the split is shown on the coin page, the launch studio and `/how`, which read the live values):

- Keep it, Split and X Money (money to one person): the module side is 40% of the claim (`SOLANA_CREATOR_TAX_PCT` 32 of the tax; the platform keeps 48%);
- every module whose money goes to the community (Holder rewards, Diamond Hands, SuperLotto, Sister coin, LP Farm, Milestone Vault, Deep Pool,
  Buyback & burn, Dip Defender, Top Buyer Bounty, Conviction, Predict, EMBER Booster, the toll family, the pre-IPO and Tessera modules):
  60% of the claim (`SOLANA_HOLDER_MODULE_SHARE_BPS`, default 6000), that is 48% of the tax, the platform keeping 32%; on Holder rewards and Top Buyer
  Bounty the bonus scales with the share the creator gives the holders (100% to holders earns the full 60, 50/50 earns 50, all to the creator stays at 40);
- Stock Basket: 95% to the holders' pot, 5% to the platform; Gacha: 95% buys packs by default; fomode: 80% to the picked trader; $EMBER's own
  buyback: 80%.

A graduated coin keeps the same split by default (`SOLANA_MODULE_SHARE_GRADUATED_BPS` can lower the module share after graduation, never below the
creator share). At graduation 10% of the quote raised by the curve (`SOLANA_MIGRATION_FEE_PCT`, default 10) goes to the partner, Ember, as Meteora's
migration fee; the graduated liquidity is permanently locked on chain, 100% held by the platform by default so the keeper can claim the pool's fees
and keep routing them by module (the pool keeps the coin's own tax). Referral and cashback (4% of the tax) come out of Meteora's protocol share, never
out of the trader's fee or Ember's. Small money: a module round under its floor accumulates; after 10 empty rounds a pot under $0.50 (`SOLANA_SWEEP_DUST_USD`)
is booked to the platform as dust, and a curve coin with no trade for 12 hours (`SOLANA_STALE_HOURS`) runs its round at a $5 floor (`SOLANA_STALE_FLOOR_USD`)
so holders get what is there, anything still under $5 going to the platform. The platform coin's burn pot and a Gacha pot are never swept. The
platform's share is swept to the treasury wallet once a token's pile reaches $25 and written to the ledger as `treasury`; every claim, payout, burn and
sweep is in the public ledger (`GET /api/solana/payouts`), and the day table on `/meteora` folds it into what the platform kept, what creators were paid
and what the modules paid out.
