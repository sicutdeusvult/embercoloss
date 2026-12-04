# The Wall, Bedrock, Farm and Citadel: fee modules on Meteora DLMM Pro

Four modules that put a coin's creator side to work on the coin's own Meteora DLMM Pro pool. The coin keeps trading where it always did
(its bonding curve, then its DAMM v2 pool); the Pro pool is a second book, the coin against SOL, that the fees fill.

| | 🧱 The Wall | ⛰ Bedrock | 🌾 Farm | 🏰 Citadel |
|---|---|---|---|---|
| The fees become | limit bids under the price | liquidity under the price, locked for good | a daily SOL stream for liquidity in range | half Wall, three tenths Bedrock, a fifth Farm |
| What it does for the coin | buys what sellers sell into it, and the keeper burns it | buys every dip that reaches it, sells on the way back, can never be pulled | pays other people to deepen the book | all three |
| DLMM Pro feature | on-chain limit orders | concentrated liquidity, permanent lock | liquidity mining (the pool's creator reward slot) | all three |
| Can the SOL come back | yes, the wall is the coin's until it buys | no, by design | what nobody earned comes back | per part |
| Creator gets | nothing | nothing | nothing | nothing |

Switch: `EMBER_DLMM_PRO=1`. Off (the default) the four modules show as "soon", cannot be launched, and a coin already on one of them pays
its holders in the pair token every round, like a holder round.

Meteora DLMM Pro is in beta (program `dPro1D5wiqnGMH8vMDG23jh35btTHoWdyqXjqkqxe8n`, SDK `@meteora-ag/dlmm-pro-sdk` pinned at 0.1.2). Read
"What is verified, and what is not" and "What a review found" before switching it on.

## The pool

Every Pro coin gets one pool, created by the keeper on the coin's first round:

- a **launch pool**: the coin as token X, wrapped SOL as token Y. A launch pool needs no config and no permission from Meteora;
- one usable tick per 1% of price (tick spacing 100), a 0.5% base fee with Meteora's volatility surcharge on top, **fees taken in SOL**;
- liquidity mining on, no activation gate, no partner.

It costs about 0.0134 SOL, once, out of the coin's first pot. It cannot be re-configured afterwards, by anyone.

**One pool per coin, whoever comes first.** A launch pool's address is fixed by the two mints, and the first wallet to create it sets its
parameters for good. The `creator` a pool names is only what that transaction said: the creator does not sign. So a pool Ember did not
create is inspected, never trusted (`inspectPool`, `poolRefusal` in `solana/dlmmpro.mjs`), and it is used only when it is **exactly the
pool Ember would have created**: the coin as token X and SOL as token Y, a launch pool, no activation gate, fees in SOL, not paused, no
partner, the same fixed 0.5% fee, the same tick spacing, and the same volatility surcharge, parameter for parameter. "Close enough" is
not accepted: a surcharge can be set to climb to 99% after a 3% move, and a wall behind it would buy for nothing. A pool that fails any
of these is refused and the coin pays its holders instead (see below).

Where such a pool's price starts is not part of the inspection. It does not need to be: a round only places anything where the pool's
price and the market's agree (see "The price a round acts on"). A pool created by a stranger with Ember's parameters is used for the
wall and the bedrock; its reward slot belongs to the creator it names, so a Farm coin pays holders instead and a Citadel coin's farm
share joins its wall, unless the stranger named the platform wallet as creator, in which case the slot is Ember's to open.

Meteora takes its part of the fees: a fifth of what liquidity providers earn on a launch pool, half of what a limit order earns.

## A round

The keeper visits a Pro coin like any coin: it claims the fees, books the platform's part, and adds the module side to the coin's pot in
the pair token. Then, once per slot (`SOLANA_PRO_MINUTES`, default the module clock, 15 minutes):

1. **The pot becomes SOL** once it is worth `SOLANA_PRO_MIN_USD` ($10). A SOL pair's pot is SOL already. Any other pair is swapped
   through Jupiter, with two bounds: a route that says it would move the price more than 5%, or that quotes more than 4% under what the
   pot is worth by the dollar prices of the pair token and of SOL, is not taken (the pot is tried in halves, and otherwise waits); and
   the chain may pay at most 2% under the quote. With either dollar price missing, nothing is swapped. The first time, a few cents of
   the pot (`SOLANA_PRO_DUST_USD`, $0.25) buy the coin itself: a launch pool can only be created by a wallet that holds the coin, and
   moving an empty pool's price takes a few thousand coins.
2. **The SOL joins the coin's book** (`pro` in the coin's row of the module state): one budget per engine, lamports in the platform
   wallet that belong to this coin.
3. **Each engine runs on its own budget.** One that fails leaves the others alone.

A pot under $10 waits as a pot. The book is looked after every slot all the same: a coin with a live book is visited whether or not it
traded, and is never retired by the retire policy.

### 🧱 The Wall

One limit order of up to 25 ticks. Each round's new fees go on up to `SOLANA_PRO_WALL_RUNGS` bids (12), one per usable tick (1%), the
highest `SOLANA_PRO_WALL_GAP` (1) usable tick under the price the round acts on, so between 1 and 2% under it; equal SOL on each. A
first wall is stood up from `SOLANA_PRO_WALL_MIN_SOL` (0.03); small money stands on fewer rungs, and new fees join a standing wall once
they are worth two transactions (0.008 SOL).

A seller who reaches a bid is filled at that bid's exact price inside their own swap. No keeper is involved in a fill.

**A bid never moves up.** SOL that stands as a bid at a tick stays at that tick until somebody sells into it. This is the rule the whole
module rests on. A wall that follows the price can be lifted: whoever pushes the coin's own market up for as long as the price guard
needs is followed by the bids, sells into them above the fair price, and is followed again by whatever is put back, round after round,
for the trading fee of one pump. (Measured on an earlier version of this module that did follow: a pump of a fresh curve by a quarter,
which costs 0.068 SOL in fees, took 0.53 SOL out of a 4.9 SOL wall in three hours and would have gone on until it was empty.) So:

- the keeper takes a standing wall down for two reasons only: it bought (the coins are collected and burned), or new fees arrived.
  Never because the price moved. A market that doubles, or halves, with no new fees and no sale sends no transaction;
- what it bought is collected once it is worth 0.002 SOL, with the next new fees, or after six hours at the latest. Taking a wall
  down and putting it back costs three or four network fees, and anybody can sell one coin into the top bid for one fee of his own;
- when it comes down, the book writes down what each rung still holds (the order's account does not say what is left on a tick; the
  coins it bought do, the highest rung first), and exactly that goes back on exactly those ticks. The network fees paid in between
  come off the lowest bid;
- as a coin climbs, its older bids become a floor beneath it; when it falls back, they buy. A pump can only ever reach the fees that
  arrive while it lasts, which in a market that somebody is holding up are mostly that somebody's own;
- one order holds 25 ticks. When the bids need more, the two closest rungs are merged into the lower one, the deepest pair first: the
  floor gets coarser from the bottom, and that is the only time money moves down.

**And a bid is not put back lower either.** A wall is down for a moment whenever it bought or takes new fees in, and a pool with no bids
in it can be moved by anybody for a network fee: an order of one's own far below, a sale into it. The program takes no bid above the
pool's own price, so a wall put back "where the program allows" would be put back wherever somebody had just moved that price to, for
good. (The version before this one did exactly that: twelve bids from 1 to 12% under the market came back as one bid 26% under it.) So:

- before anything is put back, the keeper brings the pool's price back up to the highest bid that stood, with a price order of its
  own, wherever the market is. A bid goes back on its tick or not at all;
- what somebody left for sale on the way, at or under a bid's own price, is bought by the money of the bids above it, the highest
  first, at the seller's price. Had those bids been standing he would have sold into them, at theirs;
- when neither is enough in one round (no coin for a price order, an RPC that fails), nothing is stood up: the book keeps what goes
  back, tick by tick, `pro:status` says WALL DOWN, the coin's card says so, and the next round tries again. If his transaction lands
  between the keeper's last look and its order, the chain refuses the order, it costs its network fee, and the same happens.

**New fees buy what is cheaper first.** When the pool's own price is under the price the round acts on because somebody's offers or
liquidity stand in between, the new money does not stand under that stale price (it would stay there for good). It buys those offers,
cheapest first, up to one usable tick under the price the round acts on, with a minimum that price implies, and what it buys is burned
like what a bid buys. What is left stands as bids once the pool's price agrees. A big order parked under the market to hold the pool's
price down is therefore simply bought, at its owner's price. How much to buy is found by asking the pool: the most that can be spent
without the purchase ending above that price, down to a few thousand lamports. An order rested far above the market changes nothing
about it.

What the wall bought is burned. A burn never asks for more than the wallet holds: the platform wallet has one account of the coin and
other modules use it (a graduation airdrop hands out what is in it), so the book looks before it relies on coins, and what is no longer
there is written off, said in the log, never assumed.

An order locks about 8.5 million lamports plus 1.5 million per bid while it stands (0.0265 SOL for 12 bids, 0.046 SOL for 25). All of it
comes back when the order is cancelled and closed. A tick array the wall is the first to use costs 1,336,320 lamports once, and that
stays with the pool.

### ⛰ Bedrock

Each round the bedrock budget (from `SOLANA_PRO_BEDROCK_MIN_SOL`, 0.02) is added as SOL-only liquidity to the band that lies entirely
under the price, ten usable ticks wide (about 10.5%), and **locked permanently** in the same transaction. The program refuses any
withdrawal afterwards, from any wallet. The fees the locked liquidity earns are claimed each round and go under the price again.

**Never locked at a stale price.** What is locked can never be moved. So when the pool's own price is more than a usable tick under the
price the round acts on, nothing is locked. An empty stretch is crossed with a price order. When somebody's offers stand in the way,
the bedrock's money buys them, at their price, a usable tick or more under the price the round acts on, and burns what it buys, like
a wall's new fees: a bedrock that waited behind an offer would wait for good, and an offer of a few cents would be enough. What is
left is locked once the pool's price agrees; with no coin for a price order, or an RPC that fails, the budget waits.
And **money that waited is not lifted**: the book remembers the lowest price a round acted on while it waited, and the deposit goes
into the band under that price, whatever the market does meanwhile. The same holds for a wall's new fees that had to wait.

Before a deposit the chain is asked what the positions really hold. Liquidity the book did not put there (a deposit that landed and was
never written down, a state file restored from an older copy) was locked with this coin's SOL, and the budget is charged for it then,
so the same SOL is never locked twice.

A position holds 45 bands. As the price moves, new bands are opened under it (about 0.004 SOL each); a 46th opens a second position.

### 🌾 Farm

The pool's creator reward slot is opened by the keeper (about 0.002 SOL, once) with SOL as the reward. A day is one emission of exactly
24 hours, the shortest the program allows, paid by Meteora's program second by second to the liquidity that is in range, pro rata.

Pro rata has a consequence: with nobody else in range, a position of a few lamports takes the whole day. So a day is sized on real
liquidity, and on liquidity that stays:

- **No liquidity, no day.** The budget waits (and the reward slot is not even paid for) until somebody provides liquidity around the
  price. While the pool's price is more than two usable ticks from the price the round acts on, no day is funded either.
- **A day pays at most `SOLANA_PRO_FARM_DAY_CAP_PCT` (10%) of what the counted liquidity holds in the price's own usable tick.** For a
  position 10% wide each side that is about 1% of its value a day. A day needs `SOLANA_PRO_FARM_MIN_SOL` (0.01).
- **The first day is a small one**, `SOLANA_PRO_FARM_PROBE_SOL` (0.05) at most: the most that liquidity which shows up for the sizing
  and leaves again can take.
- **The next day is sized on what the chain says was there.** The pool's own reward counter gives the time-weighted liquidity of the
  day that just ended. Nobody can fake it by showing up for a moment, and the hours with nobody in range do not count against the
  providers who were. The counted liquidity is the lower of that and what is in range now.
- **A day taken by liquidity that did not stay** (the chain reports less than a quarter of what the day was sized on) pauses first days:
  one day, then two, four, up to 32.

When a day is over the keeper takes back what was emitted while nobody was in range, and collects the part of the stream that went to
the coin's own locked bedrock (locked liquidity is liquidity in range like any other while the price is inside its band, and nobody
else can collect for it). Both go back into the farm's budget.

### 🏰 Citadel

The pot is split 50 / 30 / 20 between the three budgets, and each engine runs as above on the same pool.

## The price a round acts on

A bid placed under a price that was pumped for a minute is a gift to whoever pumped it: they sell into the wall at the pumped price and
keep the difference. An empty Pro pool's own price only moves when the keeper moves it, so the keeper is the oracle. The rules:

- **Every visit writes the coin's price down** (at most one sample every two minutes; inside that time only a lower price replaces the
  sample). The price is the coin's own market: its curve's price, or its DAMM v2 pool's after graduation, read from the chain, crossed
  into SOL through Jupiter's prices when the pair is not SOL.
- **A round acts on the lowest price of the last `SOLANA_PRO_GUARD_MINUTES` (45), the present one and the price the window began with
  included.** That is the price new bids and new locked liquidity stand under. It follows the market down at once, and up only once
  every price on record for 45 minutes is higher. What already stands does not follow it anywhere.
- **And never more than `SOLANA_PRO_GUARD_MAX_RISE_PCT` (25%) above what the previous round acted on.** A price source that is wrong for
  an hour puts a round's new money one step too high, not all the way.
- **The watch has to be whole.** A coin's first round waits until its price has been on record since before the window began, with no
  silence longer than 25 minutes (a slot plus ten minutes). After a longer silence (a restart, a parked coin) a coin that already has a
  pool follows the price down and not up until a whole window is on record again.

**The pool's own price** is brought to that price by the keeper when it is off by a usable tick or more and there is something to place,
because a bid cannot stand above the pool's price and a provider would otherwise deposit at a stale one. When the money to place has
been waiting, the keeper aims at the price it waited at, if that is the lower one, and no higher for its sake. Up: an order of the keeper's
own, a few thousand coins for sale one usable tick above the target, then a buy worth six tenths of that order, with a minimum the
order's price implies. The buy can only ever end inside the keeper's own order, so an order somebody rests far above the market is
never bought, and cannot keep the pool's price down either. Down (for the farm's providers): the mirror image. A price order offers
0.002 SOL of the coin at most and costs about 0.00005 SOL in fees.

**It moves the price through an empty stretch of the book only.** What stands for sale between the pool's price and the target is
somebody's offer or liquidity. Money that was going to stand under the price buys that instead, a usable tick or more under the
price the round acts on: a wall's new fees, a bedrock's deposit, and the bids of a wall that is down for what stands under them. The
farm's budget does not (it may wait for weeks, and a pump would sell it coins), so on a Farm coin the price waits for traders. And
bids that stand above the target, the coin's own wall most of all after the market fell under it, are there for sellers: the keeper
does not sell into them to move a price. So with other people's liquidity in the pool, its price follows the market through their
trading and through arbitrage, not through the keeper; while it lags, a farm day and new positions wait.

One price order is not aimed at the price the round acts on: the one that brings the pool's price back up to the highest bid of a
wall that is down (above). That bid stood there before; the keeper puts the price back where the bid can stand again.

What a pump can still do: put the fees that arrive while it lasts under a price that is too high, a quarter per round at most after it
has held for the whole window. It cannot move anything that already stands, and it cannot reach money that was waiting before it began.

## The book, and what happens when something breaks

Every transaction of an engine is a step:

1. it is simulated by the chain, which prices it and refuses what the program would refuse, before anything is signed;
2. its signature, and the block height its blockhash dies at, are written into the coin's book **before** it is broadcast;
3. once it confirms, what it did to the wallet is read from the transaction's own record (the wallet's lamports plus its wrapped-SOL
   account, so SOL another module left wrapped there cancels out), and exactly that is written into the book.

A crash, a timeout or an RPC that stops answering between 2 and 3 loses nothing and counts nothing twice: the next visit asks the chain
what became of the signature. **Once a signature is written down, only the chain may say it never landed.** An error from the send is
not believed, a refusal at preflight included: Ember's RPC transport sends a request again when an answer is lost, and the second
answer to a transaction that has already landed reads exactly like a refusal. An entry leaves the journal in one of three ways:

- its record is read: it landed (written down from the record) or the chain refused it (its network fee is taken from the engine's
  budget, the step shows as "refused by the chain");
- a node that keeps history says it does not exist, **and that node has just shown a transaction known to have landed** (the book's
  last written step), and the blockhash is dead by 150 blocks. A node without history answers "nothing" for a transaction that landed
  three minutes ago, so a "nothing" alone proves nothing. Set `SOLANA_HISTORY_RPC_URL` to a node that keeps history; the pool's own
  nodes and the public endpoint are asked too;
- it was seen to land and no node serves its record for an hour: it is written down from its simulation, marked as estimated. An entry
  somebody saw land is never dropped.

Until then the coin's round waits, and after half an hour the log says so on every visit. The swap of a pair token into SOL is a step
like any other, and the pot is taken off in the same write that credits the SOL.

**What the book lost, the chain still has.** The NFT mints of orders and positions are derived from the platform key, the pool, their
kind and a number on a small ring (8 for a wall, 4 for a price order; the first 16 positions are scanned). So after a state file is
restored from a backup:

- a wall or a position the book does not know is found on chain and adopted, and the budget is charged what its opening really cost,
  read from the transaction that created it;
- a wall the book believes in and the chain has closed is written down from the order's own history. When no node can show what closed
  it, nothing is guessed: the round says so and asks again, the other engines go on, and after a day the wall is written off as
  **unexplained** (a line of its own in `pro:status`; the SOL itself came back to the wallet when the order closed);
- a farm day the chain has and the book does not is charged to the farm's budget.

A book restored from an older copy can still be off by what the forgotten rounds paid in network fees and price syncs (a few thousand
lamports to 0.002 SOL). Restore the newest copy you have.

`audit` in `npm run pro:status` is the book checking itself: every lamport that came in is waiting in a budget, standing in the wall,
or written down as spent, locked, streamed, handed back, paid in rent and fees, or unexplained. It should always read 0.

**One writer.** A visit takes the coin's lock before it does anything: a file in `pro-locks/` beside the module state, created in a way
the operating system grants to one process only, renewed on every write of the book, given back at the end, and taken over after three
minutes without a renewal (a visit that died). With the lock in hand the visit checks that the book on disk is still the one it read,
and steps back if it is not. So two visits cannot both turn one pot into SOL or both move one wall.

What the lock does not change is how Ember writes its module state: a coin's row is written whole, last writer wins, as for every
module. That is why `npm run pro:unwind` does not work a book itself while a keeper runs: it writes a request (`pro-unwind.json`, same
folder) and the keeper winds the coin down on its next tick. **Run one keeper per state folder**, as Ember always assumed.

## When the pot pays the holders instead

The round becomes an ordinary holder round in the pair token, and the coin's card says why, when:

- `EMBER_DLMM_PRO` is off;
- the coin's launch pool already exists and is not exactly the pool Ember would have created;
- the coin runs Farm and its pool's reward slot belongs to another wallet;
- the program refuses to create a pool for the coin's mint (asked by simulation before the pot is turned into SOL; asked again daily);
- the pair is $EMBER (the platform never sells $EMBER).

SOL already in the book of a coin that cannot have a pool goes back into its pot (a SOL pair) or its SOL carry (any other pair).

A Council cannot vote a coin **into** a Pro module. It can vote one **out**: the keeper's upkeep then takes the wall down, burns what it
bought, collects a finished farm day, the bedrock's share of the stream and its fees, and hands every lamport of the book back to the
coin. Each part is tried on its own: one that fails is tried again on the next tick, and what can be handed back is handed back at
once. Locked bedrock stays, and its fees are collected four times a day. A book that has been wound down no longer brings the keeper
every round.

## What a holder can do on the coin page

- **Provide liquidity** (the Farm's audience). One position around the price, 5, 10 or 25% each side, both tokens in the ratio the price
  dictates; the page says how much of the coin a given amount of SOL needs. One transaction opens it (about 0.014 SOL for its accounts,
  returned when it is closed). Collect the stream and the trading fees at any time; close it and everything comes back.
  **A position is deposited at the pool's price**, whatever the coin trades at on its own market, and when the two are apart the next
  trader takes the difference out of the position. So the server reads the coin's market price from the chain for every quote and every
  new position, and builds one only while the pool's price is within two usable ticks (2%) of it. Otherwise the card shows both prices
  and says which way they differ. With no market price to be had, no position is built.
- **Sell into the wall.** A quote and a swap on the Pro pool: the bid's price less the pool's fee.

Every one of these transactions is built for the connected wallet and signed by it alone. The platform key signs none of them. Collecting
and closing stay open during an emergency. A wallet's list of positions is cached for eight seconds.

There is no Meteora interface for DLMM Pro pools that this integration relies on, and nothing here assumes Jupiter routes through them.

**Host fee.** Meteora pays a fifth of its own part of a swap's fee to a referral account. Set `EMBER_PRO_REFERRAL_TOKEN` to a wrapped-SOL
**token account that is never closed** (not the platform wallet's associated account, which Meteora's SDK closes on every use) and sales
from the coin page carry it. Unset, nothing changes.

## Settings

| Variable | Default | |
|---|---|---|
| `EMBER_DLMM_PRO` | `0` | `1` opens the four modules and runs their rounds |
| `SOLANA_PRO_MINUTES` | module clock (15) | the round's slot |
| `SOLANA_PRO_MIN_USD` | `10` | the pot is turned into SOL from here |
| `SOLANA_PRO_WALL_RUNGS` | `12` | bids a round's new fees stand on, 1 to 25 |
| `SOLANA_PRO_WALL_GAP` | `1` | usable ticks between the price and the top bid |
| `SOLANA_PRO_WALL_MIN_SOL` | `0.03` | no wall under this |
| `SOLANA_PRO_BEDROCK_MIN_SOL` | `0.02` | no deposit under this |
| `SOLANA_PRO_FARM_MIN_SOL` | `0.01` | no day under this |
| `SOLANA_PRO_FARM_DAY_CAP_PCT` | `10` | a day pays this share of what the counted liquidity holds in the price's tick, at most |
| `SOLANA_PRO_FARM_PROBE_SOL` | `0.05` | the most a first day pays |
| `SOLANA_PRO_GUARD_MINUTES` | `45` | the price window |
| `SOLANA_PRO_GUARD_MAX_RISE_PCT` | `25` | the most the price a round acts on rises from one round to the next |
| `SOLANA_PRO_DUST_USD` | `0.25` | the coin bought for price orders, once, and again only when it is gone |
| `SOLANA_HISTORY_RPC_URL` | unset | a node that keeps history: what decides that a transaction never landed (Ember's existing setting) |
| `EMBER_PRO_REFERRAL_TOKEN` | unset | Ember's wrapped-SOL account for Meteora's host fee |

The pool's own parameters (tick spacing 100, 0.5% fee, the 50 / 30 / 20 split), the size from which new fees join a standing wall
(0.008 SOL) and the price order's size (0.002 SOL) are constants in `solana/pro-core.mjs`.

`render.yaml` carries the switch. An operator's checkout keeps its own `.env.example`, so that file is not part of this change; the
lines for it:

```
# DLMM Pro modules (docs/dlmm-pro.md): The Wall, Bedrock, Farm, Citadel on Meteora DLMM Pro (beta). Off until `npm run pro:spike` has walked the live path.
EMBER_DLMM_PRO=0
# SOLANA_PRO_MINUTES=15
# SOLANA_PRO_MIN_USD=10
# SOLANA_PRO_WALL_RUNGS=12
# SOLANA_PRO_WALL_GAP=1
# SOLANA_PRO_WALL_MIN_SOL=0.03
# SOLANA_PRO_BEDROCK_MIN_SOL=0.02
# SOLANA_PRO_FARM_MIN_SOL=0.01
# SOLANA_PRO_FARM_DAY_CAP_PCT=10
# SOLANA_PRO_FARM_PROBE_SOL=0.05
# SOLANA_PRO_GUARD_MINUTES=45
# SOLANA_PRO_GUARD_MAX_RISE_PCT=25
# SOLANA_PRO_DUST_USD=0.25
# EMBER_PRO_REFERRAL_TOKEN=
```

## Tools

- `npm run pro:status` every coin with a Pro book: what stands, what waits (and whether money waits to be placed), what is in flight, a
  farm that is paused, lamports written off as unexplained, SOL owed to a coin whose pair is not SOL, the audit. `-- SYMBOL` reads one from chain.
- `npm run pro:unwind -- SYMBOL --yes` asks the keeper to take one coin's wall down and hand its book back to the coin: it happens on the
  keeper's next tick, switched on or off, and `pro:status` shows the request until it is served. With the keeper **stopped**, add `--now`
  and the script does it itself.
- `npm run pro:spike` the live path with small amounts (below).
- `npm run pro:fixture` then `npm run test:pro` the tests against Meteora's program binary: on your own computer or in CI, not in a
  shell on the server ("Where the tests run").

## Going live

1. `npm install` (the SDK is a new dependency). `npm run check` passes with or without the fixture.
2. **On your own computer or in CI, not on the server** (Linux, macOS or WSL, about 2 GB of free memory): `npm run pro:fixture`, then
   `npm run test:pro`. Every test should pass, none skipped. In a shell on the server the runner runs the logic tests only and says
   why ("Where the tests run").
3. Set `SOLANA_HISTORY_RPC_URL` to a node that keeps transaction history, if it is not set already.
4. Launch a coin for the rehearsal, or pick one you own. **Its Pro pool will be created for good.**
5. On the server (the production env): `npm run pro:spike -- --view --coin SYMBOL`. The pool line should say "not created yet", and the
   price line should match the coin's page.
6. `--dust 0.002`, then `--wall 0.1`. Expect two Solscan links (the pool, the wall), a wall of about eight bids, `audit 0`.
7. Sell a little of the coin into the wall from another wallet, then `--round`: the burn, and the wall back on the ticks it stood on,
   less what was sold into; `audit 0`. Without a sale and without new money `--round` says the wall stands and sends nothing: that is
   the rule, however the price has moved.
8. Optional: `--bedrock 0.02 --yes` (never comes back). `--farm 0.06` puts the money in the farm's budget; the round then says it waits
   for liquidity, which is the rule. To see a day funded, provide liquidity on the pool from another wallet first.
9. `--unwind`: the wall's SOL is free again, `audit 0`. Run `--view` once more.
10. **Before real money: have the wall and the price order read by somebody who did not write them.** Two reviews read the first
    cut; both reworks since were checked by their author only, and the second of them found a flaw in the first ("What a review
    found, and what changed"). `solana/pro.mjs` from `syncPrice` to `wallRound`, and `planWall` / `sizeWall` in
    `solana/pro-core.mjs`, are the 300 lines that decide where SOL stands.
11. Set `EMBER_DLMM_PRO=1` and deploy. The four modules open in the launch studio and on the agent rail (the PayBox plugin lists what
    the server offers; no plugin release is needed).
12. Watch the first coin's first rounds: `npm run pro:status`, the keeper's log (lines starting with 🧱 ⛰ 🌾 🏰), the coin's card. The
    first 45 minutes the card says the keeper is watching the price: that is the rule, not a fault.

To stop: set `EMBER_DLMM_PRO=0`. Coins pay holders from the next round; what stands on chain stays where it is until you run
`npm run pro:unwind -- SYMBOL --yes` for each coin (the wall is the coin's money: do not leave it standing forgotten). The keeper serves
those requests while the modules are off, and moves nothing else of theirs.

## What it costs

Measured against the program binary in the test bank; network fees assume the server's priority fee.

| | SOL | comes back |
|---|---|---|
| The pool, once per coin | about 0.0134 | no |
| The platform wallet's token account for the coin, once per coin | about 0.002 | no (paid by the wallet, not the coin's book) |
| A wall of 12 bids while it stands | about 0.0265 | yes, when it comes down |
| A wall of 25 bids while it stands | about 0.046 | yes, when it comes down |
| A tick array a wall is the first to use | 0.00134 | no |
| Taking a wall down and putting it back (when it bought, or for new fees) | about 0.00004 | no |
| Moving the pool's price (three transactions around a trade of 0.0012 SOL at most) | about 0.00005 | no (the coins of the price order come back) |
| A bedrock position, once | about 0.0138 | no |
| A new band | about 0.004 | no |
| The farm's reward slot, once | about 0.002 | no |

A round with nothing to do sends nothing and costs a handful of RPC reads (about six for a wall).

## Known limits

- **One keeper per state folder.** The lock keeps two visits off one book; it does not make Ember's module state safe for two writers.
- **A wall does not hug the price.** That is the price of the rule above. After a coin has climbed, most of its wall stands where the
  fees were collected, under the price; only the latest fees stand right under it. The bids are real and they are the coin's, but a
  wall that looks tight to the price at all times is a wall that can be drained.
- **The fees that arrive during a pump can be sold into too high.** A pump held for the whole window puts that round's new bids up to a
  quarter too high. In a market somebody is holding up, most of those fees are that somebody's own, and holding costs him every sale
  made into his price. Nothing else is within his reach.
- **Other people's liquidity sets the pool's price.** The keeper's price order moves an empty stretch only. With providers in range
  (the Farm's whole point) the pool follows the coin's market through trading and arbitrage; a wall's new fees and a bedrock's
  deposit help by buying what is cheaper. While the pool lags by more than two usable ticks, the Farm funds no day and no new
  position is built. Nothing in this integration assumes that an aggregator routes through DLMM Pro pools.
- **A Farm coin can be held up for the price of a coffee.** Coins left for sale on its pool more than 2% under the market keep the
  pool's price there, and nothing of the farm's buys them: no day is funded and no position is built while they stand. The budget
  waits, nothing is lost, and whoever buys those coins (they are cheaper than the market) frees the pool. The same is true of a bid
  left above the market, which any holder can sell into from the coin page. A coin with a wall or a bedrock buys such an offer itself.
- **A pair that is not SOL, on the way out.** SOL a book hands back (the coin left its module, or its pool cannot be used) goes into the
  coin's SOL carry, and only a round paid in SOL pays a carry out (Red Packet, Blackout, holders or lotto set to pay in SOL). On any
  other module it stays owed to the coin in the platform wallet, counted in the keeper's obligations and listed by `pro:status`, until
  it is paid out by hand or the coin moves to a module that pays SOL. This is how Ember already treats SOL drained from a sealed vault.
- **A wall that is down may wait for a price order.** Bringing the pool's price back up to a bid takes a few thousand atoms of the coin
  in the platform wallet. Another module can empty that account (a graduation airdrop does). A wall that just bought coins keeps one
  and a half price orders' worth of them instead of burning it; one that came down for new fees with nothing bought waits until the
  router has bought the coin again, which it does with that same pot.
- **A paused or stopped coin's wall stands unattended.** Its bids keep buying at their prices; what they buy is burned when the keeper
  comes back. Run `pro:unwind` for a coin you stop for long. A retired coin's wall is taken down by the upkeep lane while the modules
  are on; a coin with a live book is not retired by the policy in the first place.
- **A Council vote moves the pot with the coin.** A coin voted from The Wall to Keep takes the unwound wall's SOL into a pot that Keep
  pays to the creator. That is the Council's rule for every module's pot, not a Pro rule.
- **The farm pays liquidity that stays a day, then may pay it once more.** A provider who stays a whole day and leaves right after the
  next day is funded can take that second day with a dust position if nobody else is in range. It costs the farm one day (a tenth of
  what that liquidity held in the price's tick, at most) and pauses first days after.
- **The first few cents are not a journaled step.** The coin a pool's creation and its price orders need (`SOLANA_PRO_DUST_USD`) is
  bought through Ember's ordinary buy, like every module's buy. A crash between that purchase and the write that takes it off the pot
  leaves the pot a quarter of a dollar too high, once, at the platform wallet's expense.
- **A coin parked on a repeated error** is not visited until a trade or a kick brings it back, like every module. Its price is not
  written down meanwhile, so after the park a round follows the price down and not up until a whole window is on record.

## What a review found, and what changed

Before release two independent reviews worked through the money paths, one for correctness and one as an adversary, each with the real
program in the test bank. What they found, all of it fixed unless it says otherwise, and covered by a test that fails on the old code:

| Found | Now |
|---|---|
| A send error was read as "never broadcast" while the transaction had landed: the RPC transport re-sends after a lost answer and the second answer reads like a refusal | Only the chain may say never (see "The book"). A refusal at preflight keeps the entry in the journal |
| A journal entry was dropped on one empty answer after five minutes | Dropped only on proof from a node that keeps history and has just shown a known transaction; an entry seen to land is never dropped |
| A wall the book lost was looked for at one address, on a counter every kind shared | Rings per kind, scanned; the adopted wall is charged what its opening really cost |
| A book whose wall had been closed on chain never healed, and a wind-down stopped at its first failure | Written down from the order's history, or written off as unexplained after a day; every part of a wind-down is tried on its own |
| A Citadel's farm paid the coin's own locked bedrock while the price was in its band, and nobody collected it | Collected at the end of every day and at a wind-down, back into the farm's budget |
| The book relied on coins in an account other modules empty | It looks first; a burn never asks for more than is there |
| A pool created by a stranger at a tenth of the market's price, with an offer parked above it, kept the pool's price down: bedrock locked at the stale price | Nothing is locked while the pool lags; the price order cannot be blocked by an order above the market; money that waited keeps the price it waited at |
| The price sync bought whatever stood in the way, at any price: about 0.002 SOL a round to whoever parked an order there | It moves an empty stretch only, with a price ceiling and a size limit; what stands in the way is bought by the money that was going to stand there (a wall's new fees, a bedrock's deposit) at its own price, under the round's, and burned |
| The lease in the coin's row did not keep two processes apart | A lock file one process only can create, and a check that the book on disk is the one that was read |
| A holder's position was centred on the pool's price, whatever the market's | The price check on every quote and every new position |
| A position of 20,000 lamports took a whole 4.98 SOL farm day | No liquidity no day, the day cap, the small first day, the chain's own count of who stayed, the pause |
| The inspection passed a pool with a 99% volatility surcharge, and one with a tick spacing of 10 | Exact match with Ember's own parameters |
| After a gap in the watch the guard believed a short window; a wall followed the price, so its size had nothing to do with what a pump costs | A first round waits for a whole window; a bid never moves up |
| The swap of the pot accepted 5% impact and 3% slippage on the router's word | A bound against the dollar prices, 2% slippage |
| A wallet's position list cost nine chain reads per request | Cached, and a malformed wallet is refused before any read |
| A coin that left its module was visited every round for ever; a retired coin's wall stood unattended | A wound-down book is quiet; a live book keeps a coin from the retire policy; a retired coin's wall comes down |
| SOL handed back on a pair that is not SOL waits in the coin's carry | **Not changed.** Listed by `pro:status`; see "Known limits" |

The first review also ran 244 crash points against the code as it stood then, with an RPC that tells the truth: every one ended with
the wallet equal to the book. The journal's rules were tightened afterwards, and the crash tests in `tests/pro.test.mjs` cover them as
they are now.

**And two things the reviews did not find.** Both were found by going over the reworked module as an adversary, with the program in
the test bank, and both are about the wall.

The first answer to "a wall's size has nothing to do with what a pump costs" was a size rule: a cap on what stands near the price, the
rest further down. It does not hold: a pump that is HELD is followed again every round by whatever the wall is refilled with, so a cap
bounds one round, not the pump (the 0.53 SOL above). The size rule was thrown out for the rule the module has now: a bid never moves
up. `tests/pro-route.test.mjs` keeps that experiment as "THE DRAIN".

The second was in that rule's own implementation, and was found in the last check before this was handed over. A wall that had come
down was put back "where the program allows", and the program allows no bid above the pool's own price. Anybody can move the price of
a pool with no bids in it. So somebody who moved it in the moment a wall was down had the whole wall put back at the price he chose,
for good: in the test, twelve bids from 1 to 12% under the market came back as one bid 26% under it, for two network fees. Now what
stood goes back where it stood or waits ("And a bid is not put back lower either", above), and
`tests/pro.test.mjs` keeps the attack as "WHAT STOOD GOES BACK WHERE IT STOOD". The same pass closed three smaller holes, none of
which lost money and each of which let somebody stop a module for the price of a network fee: an offer of a few cents left under
the market stopped a Bedrock coin for good (its money buys such an offer now); a small offer in the way was never bought when a big
order rested far above the market, because every purchase the keeper tried ended inside the big one (the purchase is sized by
halving now, down to what stands under the price); and one coin sold into the top bid every round made a wall pay for three
transactions every round (what it bought is collected once it is worth collecting).

**Neither rework has been seen by an independent reviewer.** The two reviews read the first cut. That the second flaw sat in code
written to fix the first is the reason to say it plainly: have the wall reviewed by somebody who did not write it before real money
stands on it.

## What is verified, and what is not

Verified, by `npm run test:pro` executing every transaction in LiteSVM against `dlmm_pro.so` from Meteora's SDK repository (version
0.1.0, the fixture their own tests use, checked by SHA-256):

- the pool Ember creates and every refusal of a pool it did not create, the 99% surcharge and the wrong tick spacing among them;
- a wall from an empty pool to a fill, a burn and a new wall, with the books matching the wallet to the lamport; a wall sold into down
  to its last bid; a wall of 25 bids;
- a wall under a market that rises, doubles, falls: every bid where it was, to the lamport, new fees under the new price, and never a
  transaction for a price that merely moved; 25 ticks kept by merging downward;
- a pump held for hours with a seller at every bid above the fair price: nothing above it to sell into but the fees that arrived
  meanwhile; money that waited (a wall's and a bedrock's) placed under the price it waited at after a pump staged while it waited;
- the pool's price moved by somebody in the moment a wall is down: every bid back on its own tick; coins he left for sale under the
  bids bought with the highest bid's money at his price; his transaction landing just before the keeper's order (refused by the
  chain, nothing stood up lower, everything back the round after); one coin sold into the top bid four rounds running (no
  transaction, collected after six hours);
- an adversary with a free hand in the pool (`tests/pro-fuzz.test.mjs`): a seeded random trader who sells into the wall, moves the
  empty pool's price down and up with orders of his own, leaves coins for sale at any tick, rests a huge order far above the market,
  cancels again, and provides liquidity and takes it out, between the keeper's rounds and in the moment a wall is down, for 30 rounds
  a seed, against a wall and against a Citadel. After every round the books balance, no bid has moved up and none was put back
  lower; six quiet rounds after he leaves the wall stands with everything back (or its money bought the coins he left for sale
  under it, at his price). Five seeds run with the suite; thirty-six more, at 50 rounds each, were run on this version, and some sixty on the versions
  just before it. Run
  against the engine as it stood before "a bid is not put back lower", every seed fails within fifteen rounds;
- the price order against an order parked far above the market, an offer in the way bought out by a wall's new fees at its own price, a
  small offer in the way with a big order rested far above the market (exactly the small one is bought), a pool pinned by a big offer
  under the market (a Bedrock coin and a coin with a wall both buy it out at its price and burn it);
- every crash window: sent and unconfirmed, landed and unseen, never landed, landed with no record served, an answer lost and the
  request sent again, a node without history, refused on chain after its simulation passed (seen at once, and only after a restart);
- a wall the book lost, a wall the chain closed behind the book's back (healed from history, not guessed without it, written off after
  a day), coins another module took before they were burned;
- bedrock: locked, bought into and sold out of, fees re-locked, never locked at a stale price, a deposit and a position the book lost,
  and the lock itself: six ways the program offers to take liquidity out or close the position, each refused with nothing moved, beside
  the same call taking unlocked liquidity out of another position;
- the farm: no day for nobody, a small first day, a provider paid for exactly the time it was in range, the next day sized on the
  chain's count, a dust position that gets nothing, liquidity that leaves and the pause that follows, a day earned in full, the
  bedrock's share coming back;
- the router's side: the price guard against a pump, the whole-window watch, the journaled swap of a pair token and its bounds, every
  fallback, the lock (held by another process, dead, taken twice, a book that changed on disk), the wind-down with a part that fails,
  and a wind-down asked for through the keeper;
- a holder's position (the price check, open, collect, close) and a sale into the wall, signed by that wallet alone, with the host fee;
- every transaction at or under 1,232 bytes, with 25 bids too.

Not verified:

- **Nothing has run on mainnet.** The fixture is the SDK repository's build of the program, not a dump of the deployed account. Run the
  spike.
- Jupiter in the loop: the swap of a pair token is tested with a stand-in router that behaves like one (a versioned transaction, the
  wallet's signature last). The real quote, route and compute budget are Jupiter's.
- Token-2022 coins. The adapter passes the right token program and the tests use classic SPL coins, which is what Ember launches
  outside the toll family. A toll coin cannot run a Pro module today; if that changes, test it first.
- What a real RPC pool does under load. The engine never guesses when a record is missing, it waits; that is slower, never wrong.
- The program is in beta. An upgrade can change account layouts or rent. The SDK is pinned; upgrade it deliberately and run
  `npm run test:pro` against the new fixture.

### Where the tests run

`npm run test:pro` is a development check, for your own computer or CI. The logic tests (`tests/pro-core.test.mjs`) run anywhere.
The others start a Solana simulator (LiteSVM) with Meteora's program inside the test process, and a simulator is not given back
before its process ends: the largest file peaks at about 1.1 GB. So the runner (`scripts/pro-test.mjs`) runs the files one after
another, about a minute in all, and looks at the machine first: with less than 1.4 GB to give it runs the logic tests only and
says so. `EMBER_PRO_TEST_FORCE=1 npm run test:pro` insists.

**Not in a shell on the server.** The shell of a live instance shares that instance's memory with the service that runs there, and
a Render Starter instance has 512 MB in all. Run there, the four simulator files died at start, all at once, with `terminate called
after throwing an instance of 'std::bad_alloc'`: the machine refusing memory to the simulator, not a test failing, and memory taken
from the live keeper while it lasted. When a file's process is ended like that, the runner now says so under the report. What the
server is for is the rehearsal, `npm run pro:spike` (above): it sends real transactions and starts no simulator.

On x86_64 the simulator's JIT leaves a trace in Node (Meteora runs its own LiteSVM tests on ARM for that reason).
`tests/helpers/pro-svm.mjs` works around the one effect met here and the suite passes on x86_64 Linux. If a file's process dies on an
x86_64 machine with memory to spare, run the suite on ARM: an Apple Silicon Mac, or GitHub's `ubuntu-24.04-arm` runner.

## Files

| | |
|---|---|
| `solana/pro-core.mjs` | policy numbers, tick arithmetic, the price guard, where a wall's money stands, the size of a farm day, the book and its audit. Pure. |
| `solana/dlmmpro.mjs` | every account read and every transaction, built with Meteora's SDK. Decides nothing. |
| `solana/pro.mjs` | the engine: steps, the journal, the price sync, the three engines, a round, the wind-down, the coin's view. |
| `solana/pro-route.mjs` | the fee router's side: the pot, the price, the fallbacks, the lock, the upkeep lane. |
| `solana/pro-lp.mjs` | a holder's transactions: liquidity (and its price check), collecting, closing, selling into the pool. |
| `solana/pro-http.mjs` | the routes under `/api/solana/pro`, and the demo's cards. |
| `src/components/Pro.tsx`, `src/styles/pro.css` | the coin page's card. |
| `tests/pro-core.test.mjs` | the pure part. Runs everywhere. |
| `tests/pro.test.mjs`, `tests/pro-route.test.mjs`, `tests/pro-lp.test.mjs` | the real program. Need `npm run pro:fixture`. |
| `tests/pro-fuzz.test.mjs` | the real program against a seeded random adversary. `EMBER_PRO_FUZZ_SEEDS=1,2,3,4,5,6,7,8 EMBER_PRO_FUZZ_ROUNDS=60` for a longer run. |
| `scripts/pro-spike.mjs`, `scripts/pro-ops.mjs`, `scripts/pro-fixture.mjs` | the rehearsal, the operator's tools, the fixture. |
| `scripts/pro-test.mjs`, `scripts/pro-room.mjs` | `npm run test:pro`: one file at a time, after a look at the machine's memory. |
