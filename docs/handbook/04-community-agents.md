# Community and agents

What surrounds the curve: the community, POLY, the agents and the public surface of Ember.

## Campfire (/forum)

Campfire is Ember's own community forum, at `/forum` (since ui.87). It is Reddit-shaped: boards, threads, threaded comments,
polls, up and down votes, profiles, a mod queue. It wears the site's design, speaks Chinese too, and uses the wallet the visitor
already connects with on Ember.

Boards. `e/embercurve` is the root board ("the main campfire: everything Ember, every coin, every module") and exists from the
first start. Any wallet holding 5,000 $EMBER (the default, operator-configurable) can open one board a day per wallet at
`/forum/new-board`: an emoji, a name of 3 to 24 letters, numbers and dashes (`e/cat-coins`; reserved names such as `ember`,
`admin`, `mod`, `api`, `campfire`, `forum` are refused and the name itself goes through the word filter), a title of up to 48
characters, an about of up to 300 and optional rules of up to 1,200 shown under the board header. Whoever opens a board moderates
it and can name more mods (wallet addresses); a board's mods can lock it so only mods start threads. The house rules apply on
every board.

Sign-in. Reading needs nothing. Writing needs the connected wallet to sign one plain message ("Ember Campfire · sign in · …
this signature costs nothing and moves nothing"), valid 5 minutes; the server answers with a session that lasts 30 days and is
kept per wallet in the browser, so changing wallets swaps the session and disconnecting keeps it for next time. At most 6 sessions
per wallet; a site-wide ban closes them all. By default any signed-in wallet can post (the minimum $EMBER to post is 0,
operator-configurable; when set, the composer says how much is needed).

Threads and comments. A thread has a title of 3 to 140 characters, a text of up to 4,000 characters and optionally a poll (a
thread needs a text or a poll). Comments are up to 2,000 characters and nest 8 levels deep. Polls have 2 to 6 options of up to
60 characters and run from 1 hour to 14 days (the composer offers 1 h, 6 h, 12 h, 24 h, 3 d and 7 d); one choice per wallet,
changeable until the poll closes. Every post and comment has a 🔥 "fan the flame" and a 💧 "douse it" button, one vote per wallet
per item (the author's own post starts at +1); the score is ups minus downs. Lists sort by Hot (Reddit's formula: score and age),
New, Top (day, week or month) and Active; comments by Best, New or Old; pinned threads lead their board. Edits are open for
15 minutes after posting; an author can delete a thread (the comments stay) or a comment; every thread has a share link
(`/forum/p/<id>`) and a report button. The same thread twice within an hour, or the same comment within ten minutes, is refused.

What a message can carry. Text and emojis (a picker of about seventy), links (http or https only, at most 3 per message,
shown as text links that open in a new tab), `$CASHTAGS` and `e/board` mentions. Never an image: the body is tokenised and
rendered as text, so nothing embedded can display. A `$SYMBOL` becomes a chip linking to the Ember coin with that symbol (the
featured or biggest one when several share it) or to a registered pair token; a post's first cashtag unfolds into the coin's card
under the post: identity, pair, module, price, 24 h move and sparkline from the same market list the site polls. A pair token
(a stock such as `$NVDAx`) gets a pair card with a "Pair with it" link.

Mentions of POLY. POLY, the Super Intelligence of Ember, is a real author in Campfire with her own wallet and profile. A watcher
reads the newest threads on a short cycle (every 150 seconds by default, operator-configurable) and answers `@poly` mentions in
posts and comments as threaded replies, at most three per pass so she is present rather than spammy, each kept under 120 words.
She used to be called METSUMI, and `@metsumi` was the mention then.

Heat, tiers and badges. Heat is the votes a camper's posts and comments received (ups minus downs, plus the author's own first
vote on everything they write); it shows on the profile and in the sidebar. The $EMBER tag on every author line shows the tier
and how much $EMBER the wallet holds, refreshed from the chain every 5 minutes: ✨ Spark (any amount), 🪵 Ember at 5,000,
🔥 Flame at 50,000, 🌋 Blaze at 500,000, ☄️ Inferno at 5,000,000. A profile says how much more $EMBER the next tier needs. Under
"Holding on Ember" a profile wears badges for the Ember coins the wallet holds, the top 6 by value (10-minute cache), each
linking to the coin page. Roles show as "Ember team" (admin), "mod" (site-wide) or "board mod".

Profiles (`/forum/u/<wallet>`). A display name of 2 to 24 characters, unique, never a wallet address; a bio of up to 200
characters; a round avatar in jpg, png or gif of at most 500 KB; heat, threads, comments and when the wallet joined; the boards
the camper opened or moderates; the last ten threads and comments. Notifications: a comment on your thread, a reply to your
comment or a mod removing something of yours appears in the site's bell next to payouts and votes (since ui.89) and opens the
thread; nobody is told about their own comments; the 60 most recent are kept per wallet.

House rules, as the sidebar lists them: be kind (slurs and harassment get you banned); no adult content, text only, emojis
welcome, no images; no scams (nobody here needs your seed phrase, ever); 3 messages a minute per wallet and 3 links per message;
tiers follow your $EMBER balance. A word filter refuses adult content, slurs and scam bait ("seed phrase", "private key",
"send me SOL to double" and their Chinese counterparts), links to adult sites, more than 3 links, thirty or more of the same
character in a row, and long texts in all caps; it never quotes the offending word back, it says only that a word is not welcome.
A refused message costs nothing; only messages that land count against the limit of 3 a minute (the default, operator-
configurable). Votes and reports are limited to 40 a minute per wallet.

Moderation. A report ("why should the mods look at this?") goes to the board's mods; site-wide mods and the Ember team see every
board. From the mod queue at `/forum/mod` a mod can remove (the item reads "[removed]", its author is told), restore, dismiss a
report, lock or unlock a thread, pin up to 3 threads per board, ban a wallet from the board for a number of days (7 is proposed)
or, for site-wide mods, from the whole campfire (30 is proposed); the board's owner or an admin names the board's mods; only
admins close a board (never the root) or name site-wide mods. Every action lands in a mod log the queue shows. A banned camper
sees until when and why.

Search (`/forum/search?q=`) finds threads by a word in the title or body, a `$cashtag`, or an `e/board`; the home page shows
every board's threads with the count of campers, threads, boards and wallets active today. Campfire talk counts elsewhere on
Ember: the Floor's social modules on pre-IPO pairs (Earnings Call, Billboard) and Tessera's Relay and Pulse read the posts and
comments carrying a coin's `$cashtag` from signed-in wallets, with votes weighted by the voter's holdings, and the Price Target
call uses the Campfire sign-in as the wallet.

## Council (/council)

The Council lets a coin's holders change what the creator set at launch, on the record. "Set once, runs forever" protects a
community from its creator; the Council lets the community itself decide. `/council` lists every open vote on the site, closing
soonest first, with the coin, the proposal, the countdown, the votes and the quorum, then the last twenty results (passed,
failed, withdrawn, turnout). Each coin page carries its own Council card with the live tally, the vote buttons, the proposal
form and the history. Since ui.274 Council and Arena sit under "More" in the navigation.

Who proposes. The coin's creator, or any holder with at least 0.5% of the circulating supply (the default,
operator-configurable); one open proposal per coin at a time; coins created by the platform itself are not votable. A proposal
can carry a reason of up to 280 characters shown with the vote, and the proposer can withdraw it while nobody else has voted.

Who votes, and how. Anyone holding the coin at the time, by a signed message: no transaction, no gas. The server hands the wallet
a one-time challenge (valid 10 minutes), the wallet signs it, the vote is yes or no; the proposer's own wallet counts as a yes.
Weight is the smaller of the wallet's balance when it voted and its balance when the window closes, so buying in mid-vote earns
nothing and selling loses weight.

Passing. A proposal passes when the weight that voted reaches the quorum, 10% of the circulating supply (the default,
operator-configurable; circulating is the total supply minus what still sits in the curve's vault), and yes outweighs no. The
result applies the moment the window ends (the tally is checked on every read, not only on the keeper's tick): the record changes,
the card and the lists show the new module at once, the keeper runs on the pool right away, and a ledger note and a feed line
record the outcome.

Windows, quorums and cooldowns by type (defaults; the module window, quorum and cooldown are operator-configurable):

- Module change: a 24-hour vote, 10% quorum, one module change per coin every 3 days.
- Creator takeover (CTO), pause and resume of the creator side: the emergency track, a 6-hour vote, 15% quorum, no cooldown.
- Links (website, X, Telegram, description): a 24-hour vote, 10% quorum, one change a day.
- fomode trader, fomode fee route and X Money handle: the module window, quorum and cooldown.
- The Flip (a Conviction coin turns long to short or short to long): the module window and quorum, a 3-day cooldown.

What a module vote can switch to: Keep it, Holder rewards, Buyback & burn, SuperLotto, Split, Dip Defender, Top Buyer Bounty,
LP Farm, Deep Pool, EMBER Booster, Sister coin, Diamond Hands, Milestone Vault, Stock Basket, Predict, X Money, Ghost and Veil.
A Holder rewards or Bounty vote sets the holders' share (25, 50, 75 or 100%) and, for holders, what they are paid in: the pair
token, $EMBER or SOL. A Dip Defender vote sets the dip (10, 15, 20, 25, 30, 40 or 50% under the 24 h high). A Milestone Vault
vote sets the caps (2×, 5×, 10× by default) and the days (7 to 365, 30 by default). A Sister coin vote names another Ember
coin. A Stock Basket vote picks the basket (the coin must be paired with SOL or USDC). An X Money vote names the handle to pay.

What a vote cannot do. The trading tax is on-chain and never changes, so SuperLotto can only be voted onto a coin with the 3%
tax. A coin cannot vote into Conviction (it needs a market, a side and a leverage), only away from it, and not while its position
is open with money at stake. fomode is entered at launch only; a fomode coin votes its trader (a wallet read from the FOMO
directory, never typed), sends its fees to the holders or back to the trader, or leaves fomode for any module (the trader stops
being paid from the next round and the graduation airdrop goes to the holders instead). A coin paired with $EMBER under the burn
rule runs Buyback & burn only. A Toll coin, a Floor module, a Tessera module and IPO Bell keep their module: the Council can
change their creator, their links, or pause them. A Predict coin stays on Predict.

Creator takeover. A CTO names a new wallet that receives the creator side from then on: Ember routes the creator side, so the
vote alone moves it; the on-chain DBC creator role can only be handed over by the current creator's own signature. A passed CTO
also ends custody when a coin was in it. Pause stops the creator side; resume restarts it.

## Arena (/arena)

The Conviction Arena at `/arena` is the leaderboard of the coins that chose the Conviction module: coins backed by a live
position, ranked by the profit paid to their holders, refreshed every 5 minutes (the table polls every 20 seconds). A Conviction
coin's fees become collateral for a position on Jupiter Perps, long or short the asset it believes in (SOL, ETH or wBTC). Every
+25% is harvested and paid out: 50% to the holders, 30% to buy and burn the coin, 20% to burn $EMBER. A position under water
keeps adding collateral until the market turns; one that gets liquidated rebuilds from fresh fees.

The table shows, per coin: the position (long or short, the market, the leverage, "paper" when simulated), how long it has been
alive, what it paid to holders, the unrealized profit or loss with a sparkline (or "opens at $20" with the reserve gathered so
far), and the streak: harvests, "underwater · topping up", "rebuilding after liquidation" or "opened recently". The page says that
leverage cuts both ways, that a Base-tier position on the wrong side of a big move can be liquidated by the venue, and that nothing
there is financial advice. The Council's Flip turns a Conviction coin the other way.

## POLY, the Super Intelligence of Ember (/poly)

POLY is Ember's AI. She answers any question about Ember, the modules, the fees, the add-ons, the pairs, $EMBER and the coins,
from this handbook and the live tables the server builds from the launchpad's own code (modules, fees, pairs, markets), so she
cannot drift from what the keeper does. Ember runs on Solana only, and she says so when asked about other chains. She drafts
launches, she is a Campfire author who answers `@poly`, and she runs the Polymarket desk. Her page is `/poly`. She used to be called METSUMI (`@metsumi` in Campfire; `/si` and `/metsumi` were her
addresses, and embercurve.si her realm); the name changed, the role did not.

What she never does: hold a key, sign anything, move funds, run an operator command, change a module or promise returns. Every
launch and every trade is signed by the human's own wallet. Prices move; she gives no financial advice and says so when pushed.

The chat. It is open to everyone with a daily allowance of messages, and the allowance is bigger for wallets holding $POLY or
$EMBER. One signed message (free, moves nothing) proves the wallet to her; with the wallet proven she can read that wallet's
Ember holdings when asked. She answers in the language she is spoken to (English and Chinese most often).

Launch drafts. When someone clearly wants to launch a coin and has given at least a name or a ticker and a direction, she
appends one draft to her reply. The server checks it against the real tables (the module must be offered, the tax one of the
live options, the graduation cap one of the studio's caps, the pair SOL, USDC, $EMBER or a registered pair ticker) and the page
renders a draft card: the name, the ticker (2 to 10 letters and digits), the module and its dial (the holders' share, or the
Dip Defender's drawdown), the tax, the graduation cap, the pair and a short story. The card's one button opens the studio at
`/launch` prefilled with all of it; the creator's wallet signs there. She drafts, she never deploys. A coin launched from one of
her drafts wears the POLY mark (her portrait beside the name, a strip on its page and the "Drafted by POLY" filter on Markets),
the way a PayBox or Seeker launch wears its own.

The Polymarket desk (since ui.284, at `/poly/desk` since ui.330). The busiest prediction markets on Polymarket right now, read by
POLY as an analyst. The desk is the server's; the page draws it (polling every 30 seconds) and remembers what the visitor follows.

- Markets. The desk watches the busiest open markets by 24 h volume (24 by default, operator-configurable), refreshed every
  2 minutes (default) from Polymarket's public read APIs (Gamma, CLOB and Data API v2; no key, no wallet). Settled-looking
  markets (YES at 1% or under, or at 99% or over) are left out; sports and esports lines are out unless the operator turns them
  on (since ui.286). Every market has a topic (politics, crypto, business, tech & science, culture, sports, other); the page has
  a topic selector, filters (All, Moves, Whales, Closing, Briefed, Following), a pager of eight markets, and a search of
  Polymarket whose results open on polymarket.com.
- Signals. Per market: the YES price with bid, ask and spread; moves over 1 h, 24 h and 7 d in probability points and the week's
  range; 24 h volume against the weekly daily pace; open interest, liquidity, trades in 24 h and net flow; the biggest recent
  trade when it is at least the whale line of $5,000 (default); hours to the close when under 72. A heat score of 0 to 100
  (volume, moves, spikes, whales, a close coming) orders the desk.
- Briefs. Poly's read of a market, written through the Anthropic API: a direction (YES, NO or WAIT), a confidence (honest,
  never above 90), a headline, up to three "why" bullets, two "watch", two "risks", up to three news items with their sources
  when the web was searched, and a note. Briefs are on a budget (since ui.285): a market is briefed once, then on a real signal
  (an 8-point hour or a whale twice the line, at most hourly), then on its cadence (the hottest 12 every 60 minutes, the tail
  every 180) and only if it moved 2 points or saw a whale since the last brief; two briefs per refresh; hard ceilings per UTC day
  of 240 briefs, 120 web searches and 200 questions (defaults, operator-configurable). When a ceiling or the API's limit is hit
  the desk says so and keeps running on the data alone. The page names the agent "POLY Agent", never a model id (since ui.287).
- Alerts. New on the desk; a move of 5 points or more since the last reading; a volume spike of 3× the daily pace; a whale trade;
  a close within 24 hours; a new direction in a brief. They run on a tape at the top, in a side list, on each market's Alerts tab,
  and reach the site's live feed with a route to the market (`/poly?m=<id>`).
- Follow and notifications. "Follow · get alerts" on a market keeps it in the browser's follow list; "Turn on notifications"
  asks the browser's permission, and from then on new alerts on followed markets arrive as browser notifications, or every alert
  with the "every alert, not only the markets I follow" box ticked.
- Ask Poly. Under a market's read, a question of 3 to 400 characters gets her answer in 2 to 4 sentences from the market's
  numbers, its recent trades, the community's comments and her last brief (6 questions a minute per visitor; the day's budget of
  questions applies, also to agents asking through PayBox).
- Also on the page: a market's week of prices, recent trades, top holders per outcome, Polymarket's comments, today's top traders
  on Polymarket, the day's budget (briefs, searches, questions, tokens, re-briefs skipped), and "Trade on Polymarket", which opens
  the market there. The page says: prices are probabilities set by traders, a brief is a read of the data and the news, never
  financial advice; trading happens on polymarket.com, in your own account.

The $POLY coin. The desk's hero links "$POLY, the coin behind the desk" to its Ember page. Its mint is
`xNoQpdhmPPKhTmwDTP9PjmBBKV46RGBTzTJGSmawUQT` (the default, operator-configurable); when the coin is on Ember the link shows its
module and pair, otherwise it points to the mint on Solscan.

## PayBox and the agent API

PayBox is the wallet for AI agents: it holds the user's wallet, shows every transaction, asks for the passkey and signs. Ember
is on PayBox as a plugin, "Ember for PayBox" (since ui.289), so an agent inside PayBox can use the launchpad while the user keeps
the keys. The plugin holds no key, keeps no state and calls only embercurve.fun; it proposes transactions, PayBox signs them
after the user's review. The same public routes under `/api/solana/agent/*` serve the Android app. What an agent can do (the
plugin's 48 tools, version 1.5.0):

- Read: the coins on Ember with six sorts (hot, new, graduating, volume, market cap, holders) and a word filter; one coin in
  full by symbol, mint or pool; the pairs a coin can launch on or be paid with, the modules, the fee and graduation options and
  the ticket price; a quote of what an amount buys or sells; the POLY desk, one market in full, a Polymarket search and a
  question to Poly (her daily budget applies); X Money: what an X handle earned and whether PayBox can pay it.
- Trade: a buy or a sell as one unsigned transaction for the user's wallet, on the curve, through Jupiter after graduation, or a
  routed buy paid in SOL or USDC on any pair; slippage 3% by default (0.5% to 15%). Since ui.321 any Solana token, by mint or a
  ticker Jupiter knows; an ambiguous ticker is refused with the candidates so the agent asks for the mint.
- Wallet (since ui.321): research any token before touching it (program and Token-2022 extensions, authorities, the ten largest
  accounts' share, liquidity and the deepest pair, Jupiter's audit and organic score, plain-language warnings); swap any token
  for any token through Jupiter; send SOL or any token to an address or an SNS name with an optional memo; the address to receive
  at with a Solana Pay link; a wallet's balances with prices; its recent transactions as balance changes. And launch: a new coin
  on any pair with a reward module.
- Parity (plugin 1.4; where the server reads the desk): the board of tokenized stocks against their real shares, one token in
  full, what a size costs against the share, and a guarded buy: a swap proposed only when Jupiter's quote fills within the user's
  cap against the share, with the reasons when it is not. Also the Discount Window: a coin's cap and rounds, or a simulation for
  a basket. The token-side figures come from the Coingecko API and every answer says so.
- Perps (since ui.331): Jupiter Perps from the user's own wallet, longs and shorts on SOL, ETH and wBTC with take profit and
  stop loss, each action one transaction the user approves.
- Private balances (plugin 1.3; only where the operator has switched them on, and the status tool says whether): a private
  balance for the user's own wallet in Solana Privacy Rings, the shielded pool Helius opened on Solana mainnet in November 2026.
  The agent can join the wallet to the Ring (once, a permanent public record, about 0.0016 SOL of rent), deposit SOL or a token,
  send it privately to another member, withdraw it, merge its notes, and read the balance and its history. What is hidden and
  what is not: a private send hides the amount and the token and shows who paid whom; a deposit and a withdrawal are public in
  full (who, how much, which token); that a wallet is a member is public. It is confidential, not anonymous. A swap out of the
  private balance is three public transactions (withdraw, swap on Jupiter, deposit) and the tool says so; a swap with hidden
  amounts needs a venue inside the Ring and none is live yet. The user's wallet in PayBox signs every transaction, and nothing
  leaves the balance without that signature. Ember derives the wallet's two privacy keys, so Ember can read a private balance
  opened this way and builds its transactions: privacy from the public, not from Ember. Three things a user should know before
  joining, and the join tool says them: the record is permanent; the balance can only be spent through Ember's server (it waits
  while the server is offline, and Ember must never lose its key seed); and Ember can merge the wallet's notes into one note of
  the same wallet without a signature, though it cannot pay anyone from them. How much a private send hides depends on what is
  already public: sending a whole deposit on right after making it lets anyone who saw the deposit work out the amount. The
  recipient of a private send must have joined too; someone who has not is paid with a public withdrawal to their address
  instead. Network fees come from the public balance, so a little SOL stays public. Ember's own fee on private transactions is
  zero unless the operator sets one (at most 0.005 SOL). A withdrawal is always possible, also while Ember takes nothing new in.

How a launch works. Meteora's pool creation needs two signatures (the creator's and the new mint's) and PayBox signs one key per
transaction, so the agent's user cannot be the on-chain creator. Instead the launch is a ticket: the agent opens it (name of 2 to
32 characters, symbol of 2 to 10, pair, module, fee, graduation cap, description, image and links, and for X Money the handle or
up to three handles with a split, the milestone speed and a charity flag); the user pays it in PayBox, 0.05 SOL (the default,
operator-configurable: rent plus Ember's fee) to the platform wallet with the memo `ember:launch:<ticket>`; Ember verifies the
payment on chain (the memo, the paying wallet, the amount, a signature counted once) and launches within a minute, custodially:
the platform wallet is the payer and the on-chain creator, the record names the paying wallet as the creator, and the keeper pays
the module's creator side to that wallet. A ticket expires unpaid after 30 minutes (default); a wallet may hold 3 open tickets
and the site 60; a launch the program refuses after payment is marked failed with the reason and refunded by hand. Modules an
agent may pick: Keep it, Holder rewards (with the holders' share, 10 to 100%), Buyback & burn, Top Buyer Bounty, Dip Defender,
Diamond Hands, SuperLotto, Deep Pool, EMBER Booster, Milestone Vault, Ghost, Veil, Tollgate, Reflection, Turnstile, and X Money
where its rail is open. Fee options 1, 2, 2.5 or 3% (2% by default; SuperLotto and Turnstile force 3%); graduation caps $15K,
$25K, $35K, $40K, $69K or $100K ($35K by default); SOL is the default pair.

How it shows on the site (since ui.291). A coin launched this way carries the PayBox tile beside its name on the coin page, the
market table and the explorer, and a strip that says how it came to be: "the agent proposed this coin, the creator approved and
paid the launch ticket in PayBox with a passkey, and Ember launched it. The creator never shared a key; the keeper pays the
creator side of the fees to that wallet." The explorer filters to "Launched via PayBox".

Endpoints users may hear about, all under `/api/solana`: `GET /agent` (what the plugin reads first: the ticket price, the
modules, the fee and graduation options, the pairs), `GET /agent/markets`, `GET /agent/coin?q=`, `GET /agent/quote`,
`POST /agent/trade`, `POST /agent/launch` (opens a ticket), `GET /agent/launch?id=&signature=` (its status), `GET /agent/launches`
(every coin launched by ticket, since ui.322; `?via=paybox` or `?via=seeker`, `?wallet=`, `?status=`), `GET /agent/xmoney?handle=`,
`GET /agent/token?q=`, `GET /agent/swap/quote`, `POST /agent/swap`, `POST /agent/transfer`, `GET /agent/wallet?address=` and
`GET /agent/history?address=`. Reads are limited to 60 a minute per visitor (history 30), ticket status 30, trades 60, tickets 10.
Ember may add its own cut to any-token swaps through Jupiter's platform fee; it is off by default (operator-configurable).
PayBox also serves X Money the other way round: for a handle that opened the PayBox app, connected X and turned on "Let people
pay me" (off by default), PayBox tells Ember which wallet it pays and the X Money module pays that wallet in USDC; the lookup moves
no money by itself, and a handle not on PayBox is booked and waits.

## Ember for Seeker (Android app)

Ember for Seeker is Ember's Solana Mobile app, built for the Solana dApp Store and the Seeker phone's Seed Vault wallet (package
`fun.embercurve.app`, version 1.0.6). One Android app, dark and light, four tabs: Home (the curves: hot, new, graduating, volume;
search any mint), Trade (buy or sell any token with presets and slippage, or swap any token for any), Launch (image, name,
symbol, module, pair, fee, graduation; one tap, 0.05 SOL) and You (wallet, embers, holdings, activity, a receive QR, the theme),
plus a token page for any mint, symbol or Ember pool (price, curve progress, module, holders, on-chain facts, Buy and Sell).

How it signs. Every money action is one unsigned transaction built by Ember's server for the connected address, through the
same agent routes the PayBox plugin uses, and signed on the phone through Mobile Wallet Adapter (on a Seeker, Seed Vault:
double-tap the side button and a fingerprint). The app holds no key, ever, and never asks for a message signature; the only
thing it keeps is the wallet's authorization token, which only re-authorizes this app and can be revoked in the wallet. Launches
from the app are plain SPL coins on Solana. The
app asks Android for internet, network state and vibration, nothing else. `https://embercurve.fun/t/<mint>` links open in the
app, and a Mobile Wallet Adapter wallet verifies the app against embercurve.fun (since ui.324).

Embers, the points (since ui.323). The server keeps "embers" for every wallet that uses Ember, from facts it already has:
1 point per $1 traded on an Ember coin, counted net of round trips per wallet, coin and UTC day; +500 to the creator for a
launch (three a day); +2,000 when your coin graduates; 0.5 per $1 of any-token swaps through the app, claimed by signature and
verified on chain; +50 for the first trade of a day and a streak of trading days; a cap of 5,000 a day over volume and swaps
(bonuses outside it); ×1.1 on volume and swaps for a wallet holding a Seeker Genesis Token (one token counts for one wallet).
Seasons are ISO weeks and the leaderboard is the season's; lifetime totals sit beside it. Embers are points, not a token, and
every answer says so. Routes: `GET /api/solana/points?wallet=`, `GET /api/solana/points/leaderboard`, `POST /api/solana/points/claim`.

Seeker launches wear their own mark (since ui.325). A coin launched from the app used to carry the PayBox badge, because the app
and the plugin share the launch route; now the ticket says where it came from (`paybox` by default, or `seeker`), the coin's
record keeps it, and the site shows a Seeker tile (Solana Mobile's mark) with its own strip: "Launched from Ember for Seeker: the
creator opened this coin in the Ember app on a Solana phone, paid the launch there and signed with the phone's wallet; Ember
launched it." The token page shows the badge and the strip, `/api/solana/agent/launches?via=seeker`
lists them; coins launched before that release keep the PayBox mark. Since ui.326 the agent routes hand out coin images as
absolute URLs, so the app shows the artwork instead of initials.

The store. The app is distributed through the Solana dApp Store (deep link `solanadappstore://details?id=fun.embercurve.app`),
listed as "Ember — launch coins, trade anything, earn embers"; the store charges no fees, and the app links to embercurve.fun's
terms and privacy pages. It needs an Ember server at 1.38.3-ui.323 or later; on an older one the embers screens say "opening soon".

## Developers API (/developers)

`/developers` documents Ember's public JSON API: no key, reasonable rate limits per visitor, and "Try it" buttons that fetch a
live example. Everything the site shows comes from these endpoints, the same ledger and the same prices. Reads are free;
trading and launching endpoints build transactions the user's own wallet signs, and Ember never holds keys. The base URL is the
site's own, `https://embercurve.fun`.

Read: `/api/solana/markets` (every coin: price, market cap, curve progress, volume, fees, holders, module state with the next
payout, the DAMM pool after graduation, plus platform totals; refreshed every 15 s), `/api/solana/quotes` (the pair registry
with the platform economics), `/api/solana/curve/preview` (the curve a launch would create, for a fee, cap, airdrop and shape),
`/api/solana/trades/:pool`, `/api/solana/candles/:pool` (USD candles at 60 to 86,400 seconds), `/api/solana/holders/:pool`
(top 50, 10 per page), `/api/solana/fees/pool/:pool` (fee and module state).

Ledger and more: `/api/solana/payouts` (every claim, round, draw with its seed and winners, jackpot, bounty, burn and creator
payout, each with its signature), `/api/solana/wallet/:address` (everything a wallet received, grouped by coin), `/api/solana/vault`,
`/api/solana/history?format=csv` (every UTC day since launch), `/api/solana/pools.csv`, `/api/solana/council` and `/council/:pool`,
`/api/solana/arena` and `/perp/:pool`, `/api/solana/fomo/board` and the fomode directory, `/api/solana/inbox`, `/api/solana/x/config`,
`/x/resolve` and `/x/me`, `/api/solana/deep/:mint`, `/api/solana/configs` (for indexers: the DBC program, the fee-claimer wallet on
every config, the common signer that co-signs every launch), `/api/solana/poly` with `/poly/market`, `/poly/search`, `/poly/alerts`
and `POST /poly/ask`, `/api/solana/partners`, `/api/solana/launches` (every launch as JSON, filterable), `/api/solana/lookup?q=`
("was it launched on Ember?", 404 when not), `/api/solana/partners/recipients?ticker=`, `/api/solana/stats/modules` and
`/api/solana/meteora-stats`.

Live: `/api/solana/feed`, server-sent events for buys, sells, holder rounds, lotto, jackpots, burns, dips, bounties, payouts,
launches and graduations (`?poll=1&since=<id>` gives a JSON backlog instead); `/api/solana/status`. Transact (your wallet
signs): `GET /api/solana/swap/quote`, `POST /api/solana/buy` and `/swap` (`action: "prepare"` returns a base64 transaction to
sign, `action: "submit"` broadcasts it), `POST /api/solana/launch` (prepare builds the create-config-and-pool transaction from
the name, symbol, metadata URI, pair, fee, graduation cap, module and its settings; submit sends the signed transaction and
registers the coin).

Metadata. `POST /api/upload/image` takes an image of up to 4.5 MB and answers an `ipfs://` URL; `POST /api/upload/metadata`
takes the token JSON (name and symbol required; description, image, website, X and Telegram) and answers the `ipfs://` URI to
pass as `uri` when launching. The JSON Ember writes carries `properties.standard: "ember-solana-metadata-v1"`, the chain
(`solana`), the engine (`meteora-dbc`) and the creation time; since ui.328 also the site it was created on when configured.

Rate limits and terms, as the page states them: reads are cached server-side (5 to 60 s) and served from snapshots, so one
request a second per endpoint is plenty; the RPC proxy (`/api/solana/rpc`) is for the site's wallet and limited per visitor (use
your own RPC for anything else); transaction endpoints are limited per visitor; higher limits on request; attribution appreciated
("data by embercurve.fun"). The page ends with a dependency-free JavaScript example for the markets and the feed.

## X (Twitter) features

Sign in with X. When the operator has it on, the header offers "Sign in with X" (or "Socials" when GitHub and Twitch are
offered too, since ui.140): Privy signs the person in and gives them an embedded Solana wallet, which becomes a normal wallet on the site: launching, trading, Council votes, claims, splits. The chip's
menu shows the wallet address (copy, Solscan), "Add SOL to this wallet" (card or transfer through Privy; about 0.03 SOL to launch
and a little for every trade), "Export private key" (shown by Privy on the person's device only, for import into Phantom or
Backpack) and sign out. A coin launched by a signed-in creator carries their `@handle` on its card and coin page ("Launched by
@handle · signed in with X").

Fees to a handle. A creator can name an X handle (or `github:name`, `twitch:name`) as a Split recipient. A handle already on Ember
is paid straight to its wallet every round; a handle that has not signed in yet has its share held in escrow under that name
until it does, then it shows in their portfolio to claim. `/paid` ("Paid by @handle") lists every handle paid, what is waiting,
what was claimed and what was paid directly, with a "Sign in with X to check your handle" button. Claims are paid by the platform
wallet to the person's X wallet (SOL as SOL, tokens to the recipient's token account, created if needed), recorded in the ledger
and announced in the live feed. When the operator enables posting, Ember's own X account, @embercurve, tells a handle the first
time its waiting balance crosses $5, $10, $20, $50, $100, $250, $500 and $1,000 ("you have $N in trading fees waiting for you on
Ember … sign in with your X account to claim it, no wallet needed: https://embercurve.fun/paid"), at most five notices a pass;
the Billboard module's placement post and X Money's payout notices use the same account.

Share on X. Every coin page has a "Share on X" button that opens a pre-filled post with the coin's link; the page carries the
coin's image or the Ember banner as its preview, and nothing is posted without the person's own click in X. X Money and fomode
pay X handles from X's own data and stay X-only; a handle can opt out of X Money.

## Legal, risk and privacy

Three pages, last updated 2026-09-14: `/terms`, `/privacy` and `/contact` (ember@embercurve.fun, @embercurve on X; a business
day to answer; for a coin include its contract address, for a payout question your wallet address).

What Ember is, as the terms say. A software interface to Meteora's Dynamic Bonding Curve and DAMM v2 programs on Solana. Coins
are created by their creators, not by Ember. Ember is the fee partner on pools launched here and routes fees according to rules
the creator chose at launch and holders may change by vote. Ember is non-custodial: you control your wallet and sign every
transaction; the keeper wallet holds fees only while routing them, and every payout is a public transaction. Trading taxes are
set per coin (1 to 3%) and split between the creator side, the platform and Meteora, with the exact split on every coin page;
Ember charges no launch fee beyond Solana network costs.

Risk. Crypto assets are volatile and can lose all value; bonding curves, buybacks, lotteries, leveraged positions and any other
module can result in loss. Nothing on the site is investment, financial, legal or tax advice. Smart contracts and infrastructure
can fail; the service is provided as is, without warranties, and Ember is not liable for losses from blockchain congestion,
program bugs, third-party outages or the user's own transactions. Users are responsible for the laws of their jurisdiction
(restrictions on crypto assets, gambling-like features or securities included); tokenized stocks are issued by third parties under
their own terms. Coins that infringe rights, impersonate people or brands, or defraud users may be hidden from the interface (the
on-chain assets remain); automated abuse and exploitation of bugs are prohibited.

Privacy. Ember collects wallet addresses you connect or paste and the public on-chain activity tied to them (public by nature,
indexed to show it to you); with Sign in with X, the X username, display name, picture and user id that Privy provides (never the
password or messages); technical data to run the site (IP address, browser, pages, error logs, kept a short time); and
preferences stored in the browser (language, theme, watchlist, cookie choice). It is used to operate the launchpad, to link an X
account to a wallet so fee shares can be claimed, and to keep the site secure; Ember sells no personal data and builds no
advertising profiles. Third parties: X and Privy, Solana RPC and data providers (Helius, GetBlock, QuickNode, Jupiter, Meteora),
hosting (Render) and IPFS for coin artwork. Blockchain data cannot be deleted; for the data held off-chain, email
ember@embercurve.fun. EU and UK users: legitimate interest for the service, consent for third-party cookies, withdrawable from
the cookie notice.

Cookies. Ember itself uses essential storage only (preferences and a session token when signed in with X) and runs no
advertising pixels. X embeds and Sign in with X may set third-party cookies or pixels, so a notice at the bottom of the page asks
"Essential only" or "Allow all"; the choice is kept in the browser until changed.

## Transparency and audits

The Transparency tab of the `/meteora` page (since ui.139; also `GET /api/solana/transparency`) shows what the platform kept,
what creators were paid, what the modules paid out and what the keeper wallet bought and burned of $EMBER, per UTC day since
2026-09-28 (the default start, operator-configurable), refreshed every 30 seconds from the ledger and the chain.

Today's tiles: the platform share so far (of the fees claimed, and the number of claims), paid to creators, paid by modules,
$EMBER bought (and what the keeper wallet spent on it) and $EMBER burned; the day table carries the same columns per day with a
total since the start. Definitions, as the page gives them: fees claimed is what Ember claimed from its pools that day after
Meteora's share; platform share is the platform's part of every claim at the split of that coin's module; paid to creators is
every payout to a Keep it or Split wallet or an X handle; paid by modules is every payout to holders, lotto and jackpot winners,
bounties, burns, pools and vaults. $EMBER bought and burned are read from the keeper wallet on chain, whatever the buy was paid
with; a day whose chain reading is still partial is marked (⛓). Below the table, the keeper wallet live from the chain: its
address, how much $EMBER it holds, and its newest transactions (bought N $EMBER with what, burned N, paid N to how many wallets,
received, sold), each linking to Solscan. The fee-split model in dollars lives on `/how` (since ui.203).

The audit of the keeper wallet. A read-only audit of the keeper's $EMBER buys and burns exists as a command-line tool and a daily
CSV (`/api/solana/history?format=csv` keeps the chain columns and the ledger columns apart). Its definitions: "bought" is $EMBER
acquired in an identified swap involving the tracked wallet, whatever the input token (not by itself a discretionary buyback);
"burned" is an executed SPL burn from a wallet-owned $EMBER account; a transfer to another address is not a burn. Dollar figures
are a priced subtotal beside the exact token quantities; days are UTC. The audit document calls itself an offline-tested candidate,
not a verified mainnet reconciliation, and the page keeps partial chain figures visible with a label rather than falling back to
ledger values. The $EMBER mint is `5dvXTZ5qwgafnHtwu3Ls3QrWx1U4LQsFeCuJgkk4QEC6`.
