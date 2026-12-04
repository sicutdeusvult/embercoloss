# Block 0

The rule of every launch on Ember. On every coin launched here, every swap that lands in the coin's creation block pays a **90%** fee,
and every swap after that block pays the coin's own tax. The pool program charges it, not Ember, so it holds for every bot, every
bundle and every site, and for the creator too. It does not depend on the module, the pair, the add-ons or on who launches: the
studio, an agent and a side project all go through the same door.

This file is the whole of it: what block 0 is, what the rule writes on chain, what it does to the Sniper Shield and the Founder's
Buy, what it does not do, where the fee goes, the record Ember keeps of every creation block, and how each claim here was checked.

## What block 0 is

A coin is launched by one transaction, and a transaction lands in one block. On Solana a block is a slot: about 400 ms, one leader.
That block is the coin's **block 0**. A buy that lands in the same block is a **block 0 buy**: the earliest there can be, at the
lowest price the curve will ever show, placed before the coin appears on any site or explorer.

It is nearly always done with a **bundle**. A Jito bundle is up to five signed transactions that run in the order given, inside one
slot, all of them or none ([Alchemy's summary of the Jito API](https://www.alchemy.com/docs/chains/solana/solana-jito-bundles-and-transactions),
[QuickNode's guide](https://www.quicknode.com/guides/solana-development/transactions/jito-bundles)). The creation goes first, the
buys behind it, and nobody can get a transaction in between. A deployer who does this to their own launch is "bundling"; the wallets
are "bundlers" or "block 0 snipers"; a buy the creator places with the launch is a "dev buy". The supply usually ends up spread over
several fresh wallets so that no single holder looks large.

How common it is: Pine Analytics measured pump.fun launches and found that more than half were bought in their creation block, and
calls same-block buying "the dominant launch pattern" ([Exit Liquidity Machines](https://pineanalytics.substack.com/p/exit-liquidity-machines)).
Looking only at wallets the deployer had funded beforehand, the same report counts over 15,000 launches, with 85% of those
wallets out within five minutes ([BeInCrypto's account of it](https://beincrypto.com/pump-fun-meme-coin-snipers-systematic-problem)).
The report's point about method is worth keeping: landing in the creation block takes pre-signed transactions, coordination off
chain, or infrastructure shared with the deployer. So a block 0 buy is either someone who knew the launch was coming or a bot that
fires at everything, and the report tells the two apart by who funded the wallet.

## What the rule does

| | |
|---|---|
| A swap in the creation block | pays 90% of what is spent (a sale: 90% of what comes out) |
| A swap in any later block | pays the coin's tax (1%, 2%, 2.5% or 3%) |
| A buy placed inside the creation transaction itself | pays 90% as well |
| Who enforces it | Meteora's Dynamic Bonding Curve program, from the coin's own config |
| Which launches | every one: any module, any pair, any add-ons, from the studio, an agent (PayBox) or a side |

What that means in tokens, from a run against Meteora's program (below): 10 SOL spent in block 0 puts 1 SOL on the curve and 9 SOL in
fees, and buys exactly the tokens that 1.0204 SOL buys on a coin without Block 0. One block later the same 10 SOL pays 0.2 SOL in fees
and buys about seven times as many tokens.

It is not a choice in the studio. The curve step shows it as a fact of the launch, and `prepareLaunch`, the one function every launch
goes through, applies it whatever a form or an agent sends (`solana/block0.mjs` `block0Rule`). It first shipped as an option a creator
switched on; `SOLANA_BLOCK0=optin` brings that back on a server, and `SOLANA_BLOCK0=0` turns it off (see "For the operator").

### What is written on chain

A pool has one base-fee schedule, and what that schedule starts at is what the creation block pays. So the rule is written in one of
two ways (`solana/dbc.mjs` `curveFor`).

**A coin without a Sniper Shield** gets a schedule that is exactly one block long:

| Field | Value | Why |
|---|---|---|
| base fee | linear scheduler, cliff 90%, **one** period, period length **one**, reduction = 90% minus the tax | 90% at period 0, the tax from period 1 |
| activation type | **Slot** | the scheduler counts slots, and a pool's activation point is the slot it was created in |
| first swap at the floor fee | **off** | closes the program's one exception (see below) |
| everything else | as on any Ember coin | fee in the pair token, all of it claimable by the platform, DAMM v2 at graduation |

The program's rule is `period = (current point - activation point) / period length` and
`fee = cliff - min(period, periods) x reduction` (`base_fee/fee_scheduler.rs`). With one period of one slot, the creation slot is
period 0 and pays the cliff; every later slot is period 1 or more and pays the tax.

**Why slots and not seconds.** The cluster clock moves in whole seconds and two or three blocks share one. The same schedule
counted in seconds would tax block 1 and often block 2 as well. Counted in slots it is exactly one block. Nothing else in the
program reads this clock, and the graduated DAMM v2 pool is opened on the timestamp clock whatever the curve used
(`migrate_damm_v2_initialize_pool.rs`), so Gravity Fee and everything after graduation are untouched.

**A coin with a Sniper Shield** keeps the Shield's own schedule, and the Shield carries the rule:

| Field | Value | Why |
|---|---|---|
| base fee | exponential scheduler, cliff **90%**, one period a minute for 10, 20 or 30 minutes, down to the tax | the creation block is in the first period, so it pays 90% |
| activation type | Timestamp | a schedule of minutes is counted in seconds, as the Shield always was |
| first swap at the floor fee | **off** | the same exception, closed |

Two things follow for the Shield. It starts at 90% and nowhere lower: the 50% and 75% starts are gone, because a Shield that starts
at 75% would charge 75% in block 0. And the whole first minute pays 90%, not only the creation block, before the fee steps down
minute by minute. A launch that asks for a lower start is refused in words before anything is built.

**The exception that is closed, and the end of the Founder's Buy.** DBC lets a config say that the first swap of a pool pays the
schedule's floor fee when it sits in the same transaction as the pool's creation (`enableFirstSwapWithMinFee`). Ember's Founder's Buy
was built on it: on a Shield coin the creator's first buy rode in the launch transaction at the tax while everyone behind it paid the
Shield. That is a dev buy in block 0, so the flag is off in every Block 0 config and the studio no longer offers a Founder's Buy. A
buy inside the creation transaction now pays 90% like any other buy of that block. A launch that sends a Founder's Buy with an amount
is refused in words, so nobody is charged 90% by surprise; coins launched with one before keep it and still show it.

**The creator's own first buy.** On a coin without a Shield, the studio's optional first buy is a second transaction sent after the
launch has landed. It is in a later block and pays the tax. A creator who wants tokens at launch buys there, in the open, like
everyone else. On a coin with a Shield the studio sends no first buy at all, because it would land in the Shield's first minute and
pay 90%: the creator buys from the coin page once the fee has come down, and the page shows the fee live.

### What it does not do

- Without a Shield, it does not tax block 1. A bot that lands one block later pays the tax. What it can no longer do is sit *with*
  the creation: by block 1 the coin is on chain and anyone watching can be in the same block at the same price. The first minutes
  are what the Sniper Shield taxes, and the two now go together.
- It does not stop anyone buying in block 0. It makes it cost nine tenths.
- The least a block 0 buyer can pay is 86.4%, not 90%. The program pays 20% of its own protocol fee (4% of the fee) to a referral
  account named in the swap, and it lets that account be the swapper's own. That comes out of Meteora's share, not the coin's.
- It changes nothing on a coin that is already launched. A config is fixed when it is created: coins from before the rule keep the
  schedule they have, a Shield that started lower and a Founder's Buy included.

## Where the 90% goes

It is an ordinary pool fee and it is divided like every fee of the coin:

- the program rounds the fee up, keeps 20% of it as Meteora's protocol fee (less the referral's fifth, when one is named), and
  credits the other 80% to the partner, which is Ember;
- Ember's keeper claims that 80% and routes it by the coin's module, in the same proportions as any claim.

So on a holders coin the block 0 fees go to holders, on a burn coin they buy and burn, and so on.

One consequence to know about, and with the rule it now applies to every launch. On a module that pays the creator (Keep it, Split,
X Money), the creator's side of the fee is 40% of what Ember claims. A creator who bundles their own launch therefore gets 28.8% of
that spend back as creator fees, and their net cost is 61.2%, not 90%. On a holder module the module's side is larger and goes to
whoever holds at the next round, the bundler included. The fee is still charged in full on chain; this is about where Ember routes it
afterwards. Keeping the creation block's fees out of the module's side is a change to the keeper's accounting and is not part of
this release.

## The record of the creation block

For every coin launched, Ember reads the coin's creation block from the chain and keeps it on the launch record (`block0`): the slot,
each swap in it (wallet, amount spent, tokens, fee and its split), and the totals. `solana/block0.mjs` `scanBlock0` does it with
three read-only calls: the slot of the creation transaction, the pool's transactions in that slot, and each of those transactions.
The figures come from the program's own swap events; when an event cannot be decoded they are worked out from the vaults' balance
changes and marked as such.

- It is read about 8 seconds after the launch and up to twice more over the next three minutes, until the read is final (taken
  after the block was finalized, with everything listed and fetched), and never again after that. A record still open is retried by the hourly
  chain-metrics pass and when the coin page is opened, up to 12 times.
- `GET /api/solana/block0/<pool or mint>` serves it. Market rows carry a short form (`block0`: on, slot, buys, wallets, share of
  the supply).
- The coin page shows it in a **Block 0** tab and a tag in the header on every Block 0 coin, and the tab alone on an older coin
  somebody bought in the creation block of.
- Coins launched before the record existed have none. `npm run block0:scan -- --pool <pool or mint>` prints one for any coin on file,
  and `--save` keeps it.

### Figures that depend on it

Three of Ember's figures read volume from fees (`fees / tax`), and one draws prices from the vaults' balances. A 90% fee would bend
all four, so the record corrects them:

- **Chain metrics, the market row and the day-by-day history** count the creation block at what was traded there and only the rest
  at `fees / tax`. Without this a 10 SOL bundle reads as 360 SOL of volume on the market row (from the partner's part of the fee)
  and 450 SOL in the chain metrics (from the pool's counters).
- **The chart** prices a swap of the creation block from what reached the curve. Priced from the vaults, a buy at 90% is a candle
  ten times too high and a day that reads -90%.

While a coin's record is on its way, no volume is read from its fees at all and the trades up to the moment the launch was
recorded are left off the chart. Every new coin is a Block 0 coin now, so that wait has an end: once the record has been tried 12 times, or the launch is a
day old, or reads are switched off, the figures stop waiting and read the counters as they stand, as on every coin before Block 0
(`block0Waiting`). No coin sits at zero volume because a node did not answer. If such a coin was bundled, its creation block then
counts at `fees / tax` until `npm run block0:scan -- --pool <pool> --save` reads it.

On a coin with a Sniper Shield the record corrects the creation block and nothing after it: the minutes the Shield is high still
read as more volume than was traded and draw high candles, as they did on Shield coins before this release.

## How it was checked

**Against Meteora's program.** `tests/block0-svm.test.mjs` runs Ember's config, built by Ember's own builders, on a local bank
(LiteSVM) that executes the Dynamic Bonding Curve binary Meteora's toolkit ships for its own tests
([meteora-invent](https://github.com/MeteoraAg/meteora-invent), `studio/src/tests/artifacts`), loaded at the program's mainnet
address. Transactions sent before the bank moves on land in one slot, which is what a bundle is. What is asserted is what the
program did: its fee counters, the tokens it handed out, the events it emitted.

| Test | What the program did |
|---|---|
| the config | accepted it (`create_config2`) and stores it as written |
| a bundle | three buys in the creation slot each paid 90% to the lamport, split 80 / 20 |
| the same tokens | 10 SOL in block 0 bought exactly what 1.020408164 SOL buys on a coin without Block 0 |
| the next slot | 2% (and 1%, 3% on coins with those taxes) |
| a buy inside the creation transaction | 90% (and 2.003% on a Shield coin from before the rule with a Founder's Buy, which is the flag doing its work) |
| a referral | 0.36 SOL of a 9 SOL fee paid to the referral account, the partner's 7.2 SOL untouched |
| a sale in block 0 | 90% of what came out |
| a coin without Block 0 | the same bundle paid 2% |
| the timestamp clock | the one-slot schedule in seconds still charged 90% one block later; in slots it did not |
| Ember's quote | equals the fill in the creation slot and a slot later |
| the record | equals the program's counters to the lamport; volume read as 20 SOL where `fees / tax` says 372 |
| a Sniper Shield under the rule | stored with the exception off; the creator's buy inside the creation paid 90%, a bundled buy paid 90%, block 1 paid 90% and so did a buy 56 seconds in, the second minute paid less, and after ten minutes the fee was the tax |
| other add-ons under the rule | an airdrop on a Rocket curve with a Finisher, a toll coin (Token-2022 with a transfer fee), Gravity with a self-deepening pool: each paid 90% in block 0 and 2% a block later |
| the volatility fee under the rule | the first swap paid 90%, the next buy of the block 90% and the volatility fee on top, a block later the tax plus at most a fifth of the tax |
| the door itself | `prepareLaunch` and `submitLaunch`, run whole against the bank as the RPC node: a launch sent with no add-ons at all (as an agent sends it) got a Block 0 config and its creation block paid 90%; a Shield launch got the Shield's config with the exception off; a Shield under 90% and a Founder's Buy with an amount were refused before anything was sent |

That binary is Meteora's build for local testing. It is not a copy of the account deployed on mainnet, and these tests do not claim
the two are the same. The doctor closes that gap.

**On the chain itself.** `npm run block0:doctor` asks your RPC node to simulate, unsigned, a Block 0 config, the config of the same
coin with a Sniper Shield, as a toll coin and (where the server has it) with a Curve Guard, and then a launch with a buy inside it,
and reads the fee from the program's own counters in the simulated pool. A Curve Guard coin is the one kind the program tests above
do not run, because its transfer-hook program is not part of that local bank: the doctor's simulation on the chain is its check. Nothing is signed or sent. Its last check needs a Block 0 config to exist on chain, and Ember creates one (about
0.01 SOL of rent, paid by the platform wallet) when the first launch reaches the wallet prompt, before the creator signs anything.

The last row is `tests/block0-door.test.mjs`: nothing in it is stubbed, so it is the proof that the rule reaches the chain through the
functions the studio, the agents and the sides actually call.

**Logic.** `tests/block0.test.mjs` (who gets it, the rule applied to a launch and each refusal, the two schedules, the fee
arithmetic, the reader, the record, the views, the figures and the end of their wait, unchanged config keys for a launch built
without Block 0) and `tests/block0-doctor.test.mjs`.

On Windows the program tests skip themselves (LiteSVM has no Windows build) and the rest run. The doctor and the scan end without
`process.exit()`: on Windows with Node 23 or later, an exit that close to a request aborts inside libuv after the output is printed
(nodejs/node#56645), and the exit code is then a crash code instead of 0 or 1. Node 22, which Render runs, does not do this.

```
npm run test:block0        # the logic tests anywhere; the program tests too where the fixture is
npm run block0:fixture     # fetch Meteora's binaries and LiteSVM into .cache/block0-svm (Linux, macOS or WSL; about 500 MB of memory to run)
npm run block0:doctor      # the same questions asked of the deployed program, by simulation
npm run block0:scan -- --pool <pool or mint> [--save] [--json]
```

## After deploying this, before the first launch on mainnet

1. `npm run block0:doctor`. `node`, `rule` and `config` should pass: every launch is a Block 0 launch on this server, and the
   deployed program accepts each kind of config. If `config` fails, launches of that kind would fail too: set `SOLANA_BLOCK0=optin`
   (or `0`) on the server until it is understood, and launches go back to what they were.
2. In the studio, start a launch and go as far as the wallet prompt, then cancel in the wallet. The config now exists on chain.
3. `npm run block0:doctor` again. `on chain` and `charge` should pass, and `charge` says in SOL what the program took from a buy
   placed inside the creation.
4. Launch.

## For the operator

- `SOLANA_BLOCK0` says who gets it. Unset (or `1`, `on`, `all`): every launch, which is the rule. `optin`: the creator's choice,
  with a switch in the studio, as it first shipped; a launch without it is built exactly as before the rule, lower Shield starts and
  the Founder's Buy included. `0`: nobody; the studio hides it and a launch that asks for it is refused. A coin keeps what it was
  launched with whatever the setting is later.
- `SOLANA_BLOCK0_SCAN=0` stops the reads of creation blocks (after a launch, on the hourly pass and from the coin page). With it
  off there are no records, and the volume figures are read from fees as they were before Block 0.
- Every Block 0 config is a new config: another fee schedule, another clock, the exception closed. So after this deploy the first
  launch of each combination of pair, tax, graduation and add-ons creates its config once, for about 0.01 SOL of rent from the
  platform wallet, and later launches reuse it. The configs made before stay on chain, unused by new launches.
- A studio page that was open before the deploy still shows the old choices until it is reloaded. The server holds the rule either
  way: such a page's launch is a Block 0 launch, a Shield under 90% is refused with a sentence that says to pick 90%, and a
  Founder's Buy with an amount is refused with a sentence that says to launch without it.
- Agent launches (the PayBox plugin) and side launches go through the same door and are Block 0 launches. The agent API says so in
  its capabilities (`launch.block0`).
