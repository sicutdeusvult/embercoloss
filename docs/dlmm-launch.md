# Launches on Meteora DLMM Pro

Every new coin on Ember is launched in a **Meteora DLMM Pro launch pool** and graduates **inside that same pool**. The bonding-curve program (DBC) and its migration to a DAMM v2 pool are no longer used for new launches. Every coin launched before this change stays where it is and runs exactly as it did: its code is all still here, and each launch record carries its engine (`dbc` or `dlmm`).

This page says what changed, what did not, what a launch costs, how the opening and the graduation work, what an operator has to set, and what could not be carried over.

- Program: `dPro1D5wiqnGMH8vMDG23jh35btTHoWdyqXjqkqxe8n` (Meteora DLMM Pro; **in beta**, as Meteora's own SDK says)
- SDK: `@meteora-ag/dlmm-pro-sdk@0.1.2` (the pin Ember's DLMM Pro fee modules already used; 0.1.4 has the same program interface)
- Code: `solana/dlmm-curve.mjs` (the economics, pure), `solana/dlmm-chain.mjs` (the chain side), `solana/dlmm-launch.mjs` (a launch, start to open), `solana/dlmm-engine.mjs` (state, quotes, swaps, fees, the graduation), `solana/dlmm-keeper.mjs` (the keeper's visit and the watch). `solana/dbc.mjs` asks "is this a DLMM coin?" in every function that used to mean the curve, so its 180 importers did not have to change.
- Switch: `SOLANA_LAUNCH_ENGINE=dbc` sends new launches back to the curve program. Unset (or `dlmm`) is DLMM Pro.

## What stayed the same

| | |
|---|---|
| Opening market cap | $4,000 (on a usable price tick: within half a percent) |
| Graduation caps | the same list ($15K … $100K) |
| Tax | 1 / 2 / 2.5 / 3% (or the server's own list), taken in the pair token on buys and on sells |
| Meteora's cut | 20% of the tax (a launch pool's protocol fee) |
| Referral / Cashback | 4% of the tax, paid by the program to the swap's referral account (the trader's own account when there is no referrer). It now goes on after graduation too. |
| What the keeper claims | the other 80%, in the pair token, and routes it by the coin's module: the creator's side and the platform's side exactly as before (`solana/policy.mjs` is untouched) |
| Migration fee | `SOLANA_MIGRATION_FEE_PCT` (10%) of what the curve raised, to `SOLANA_MIGRATION_FEE_VAULT`, in the pair token |
| Supply | 1,000,000,000, six decimals, mint authority revoked in the launch transaction, no freeze authority |
| How much the curve sells and raises | the same as the DBC curve of the same launch, within one price tick (`tests/dlmm-curve.test.mjs` compares the two: e.g. $35K classic on SOL at $150: 76.7% of the supply for 60.7 SOL against 60.5 SOL) |
| One signature | the creator signs one transaction |
| Block 0, Sniper Shield, Volatility fee | as before (see "The opening") |
| Graduation Airdrop, Finisher, Gift, fomode's trader | as before: the reserved supply waits in an escrow instead of the curve's leftover, and is paid out by the same code |
| Curve shapes | all eight; a shaped curve is sixteen ranges with the same weights |
| Toll coins (Tollgate, Reflection, Turnstile, Friends) | as before: Token-2022 with the transfer fee, collected by the platform |
| Fee modules | all of them, except the two named under "What a DLMM Pro launch cannot carry" |
| Who earns the pool's fees | the platform's positions alone for the pool's first 30 days; after that, whoever has liquidity in range shares them (see "Other liquidity providers") |
| Council votes, custody | as before. Deep Pool and LP rewards cannot be voted in or set by an admin on a DLMM coin (refused in words, and left off its vote screen); a vote's quorum is counted against the coins in wallets, not the pool's or the escrow's |
| The creator who is paid | the creator on the record. A DLMM Pro pool has no creator role to hand over on chain, so a Council CTO or an admin's change is what moves it (a curve coin's keeper pays the pool's on-chain creator when the two differ) |
| Live trades | read from what the pool's two reserves gained and lost, by the poller and by the LaserStream subscription alike: the platform's deposits, the graduation and a fee claim are not trades |
| The launch signer | the same wallet, the same memo (`ember-launchpad:<SYMBOL>`), on the coin's creation and on the pool's creation (see "For indexers and terminals") |
| Blinks (Solana Actions) | a coin's buy Action goes on after graduation, since the same pool builds the same swap (a curve coin's Action still ends when it graduates) |
| A coin's volume and fees | the 24-hour figures come from the trade index, as before. The all-time figures of a curve coin are read from the lifetime counters its pools keep; a DLMM Pro pool keeps none, so a DLMM coin's come from the ledger: what the keeper claimed is the liquidity's 80% of every fee, so the fees are the claims over 0.8 and the volume is those fees over the tax (`DLMM_LIQUIDITY_FEE_SHARE` in `solana/dbc.mjs`; `tests/dlmm-door.test.mjs` checks both against what was traded). They are floors once other liquidity shares the pool's fees. The Meteora page adds the DLMM Pro pools to its totals the same way and says so. |

## How a coin lives in its pool

One launch pool per coin: the coin is token X, the pair token is token Y. Its address is fixed by the two mints.

- **The curve** is a position the platform owns: the coins for sale as concentrated liquidity between the opening price and the graduation price. One range for `classic`, sixteen for the other shapes.
- **The reserve** is a second position: the coins the curve does not sell, as asks from the graduation price to the top of the price range. It is **locked for good at launch**.
- **The gate** is the pool's own `ActivationAccess` extension with two slots: a bonding curve (nobody adds or removes liquidity until the price has reached the target; the flag never clears) and a time gate (nobody swaps before the opening point). The platform is the one whitelisted depositor. Nobody is whitelisted to withdraw or to swap, the platform included. The same time gate keeps everybody else's liquidity and limit orders out for the pool's first 30 days, graduated or not (see "Other liquidity providers").
- **Graduation** happens when the price reaches the target. The keeper then, in **one transaction**: withdraws the pair token the curve raised, sends the migration fee to its vault, and deposits the rest as bids under the graduation price into the locked position. Bids and asks then carry the same liquidity: a full-range pool, locked for good, which is what the DAMM v2 pool of a curve was. The coin keeps trading in the same pool, at the same address, with the same fee.

Fees accrue to the liquidity, which is the platform's two positions; the keeper claims them (before and after graduation) and routes them by the module.

## Other liquidity providers

On a curve, a graduated coin's fees came from Ember's locked share of a DAMM v2 pool: whoever wanted part of them had to add liquidity in proportion to the whole pool. A DLMM Pro pool is made of price ranges, and liquidity placed in a narrow band around the price earns as if the pool were that deep everywhere. Measured on Meteora's program (`tests/dlmm-launch.test.mjs`): a band of about ±5% holding three times the locked position's liquidity cost 4.6 SOL and 1.8% of the supply, beside a pool holding 59 SOL and a quarter of the supply, and **took 75% of the liquidity's fees** for as long as the price stayed inside it. A limit order is a second way in: its owner earns the fee on what the order fills. Those fees are what the creator's side, the module and the platform's side are paid from.

A plain launch pool is open to everybody's liquidity from the moment the coin graduates. An Ember pool keeps it out for as long as the program allows:

- The pool's time gate carries a **liquidity point**. Until it, only the platform (the pool's whitelisted depositor) can add liquidity or place a limit order, graduated or not; the program refuses everybody else (`InvalidActivationAccess`). The graduation is the platform adding liquidity, so it is not held back.
- `SOLANA_DLMM_LP_DELAY_DAYS` sets it: **30 by default, the most the program accepts** (2,592,000 seconds after the pool's creation; on the slot clock, which every pool without a Sniper Shield uses, a day is counted as 216,000 slots). The days run from the launch, not from the graduation: a coin that graduates on day 20 has ten protected days after it. `0` is the plain launch pool, open from graduation.
- The limit is Meteora's to change. If the program on chain ever refuses the configured point, the launch is not left without its pool: the pool is made with the longest of 7 days, 1 day or none that the program takes, the record says so (`dlmm.lpFallback`) and the log carries a warning.
- It is fixed when the pool is created: no later setting changes a pool that exists, in either direction. The record carries `dlmm.lpPoint` and `dlmm.lpOpensAt`, the market row `dlmm.lpOpensAt`, and `npm run dlmm -- status` shows the date.
- **After that point nothing keeps other liquidity out.** From then on the coin's fee income is its locked position's share of the liquidity in range, as in any DLMM Pro pool, and it can be far less than 80% of the tax. This is the one part of "the fees stay the same" that the program does not let a launchpad guarantee past 30 days.

## A launch, step by step

1. **The creator's transaction** (one signature). It creates the mint (classic SPL with a Metaplex record; Token-2022 with the transfer fee and its own metadata for a toll coin), mints the supply (the pool's part to the platform's account, a reserved part to an escrow), revokes the mint authority, pays the platform the **launch cost** and carries the launch signer's memo `ember-launchpad:<SYMBOL>`. From this transaction on nobody but the platform and the escrow holds a single coin, which is why nobody can open the coin's launch pool before Ember does: the program asks a pool's payer to hold both tokens.
2. **The platform, right after** (three transactions; four with a shaped curve; two more for a toll coin): the pool; the two positions; the curve, the reserve and the lock. The pool's transaction carries the same memo, signed by the same launch signer (see "For indexers and terminals"). Every step is decided from what the chain shows, so an opening that is interrupted is picked up where it stopped by the keeper's watch (or `npm run dlmm -- resume`), and nothing is sent twice. `submitLaunch` answers when the pool is live (it waits up to `SOLANA_DLMM_OPEN_WAIT_MS`, 45 s), with `opening: { stage, opensAt }`.
3. **The opening.** Trading opens at the pool's activation point, `SOLANA_DLMM_OPEN_SLOTS` slots after the pool is created (90: about 36 seconds). Everybody can trade from the same instant; before it a quote answers "trading on X opens in about N seconds". The studio's optional first buy waits for it.

### The opening block (Block 0) and the Sniper Shield

On a curve the creation block paid 90%. A DLMM Pro pool exists a few seconds before anyone can trade, so **the block that pays 90% is the opening block**: the pool's fee schedule starts at its activation point (one period of one slot at 90%, then the tax). The 90% is an ordinary pool fee: 80% of it reaches the coin's fee pot. With a Sniper Shield the pool counts seconds instead of slots and the fee decays from the Shield's peak to the tax over its minutes. The Block 0 record on the coin page is the opening block's (`solana/block0.mjs` reads it from the pool's reserves).

If the platform's deposits land after the opening point (an RPC that stalls for longer than the delay), nothing breaks: nobody can trade against an empty pool, and the coin opens when the liquidity lands. The opening block's 90% is then already over; the record says so (`dlmm.missedOpening`). Raise `SOLANA_DLMM_OPEN_SLOTS` if your RPC is slow.

## What a launch costs

A DLMM Pro pool, its positions and their price ticks need rent, which the creator pays inside the launch transaction (to the platform, which lays it out a moment later). Measured against dlmm-pro 0.1.0 on LiteSVM, at the default priority fee:

| | from the creator | of which the coin's own rent | back at graduation |
|---|---|---|---|
| classic curve | about 0.069 SOL | 0.017 | about 0.012 SOL |
| shaped curve (16 ranges) | about 0.118 SOL | 0.017 | about 0.058 SOL |
| toll coin, classic | about 0.057 SOL | 0.005 | about 0.012 SOL |

`npm run dlmm -- cost` prints the table for this server. The part that comes back is the curve position's rent: it is closed at graduation and its rent is sent to the wallet that paid for the launch. `prepareLaunch` answers the exact figure (`launchCost`), and the studio shows it before the signature. A curve launch cost about 0.02 to 0.03 SOL.

## Pair tokens

A launch pool keeps its fees in the pair token (`CollectFeeMode.OnlyY`), and Meteora's program allows that only when the pair token is **SOL or USDC**, or when Meteora has created a **token badge** for it (an account of their access registry; theirs to create). Anything else is refused by the program (`InvalidTokenBadge`).

- `/api/solana/quotes` carries `launch: { open, why }` for every registered pair; the studio shows a closed pair as locked ("needs Meteora badge") and opens it by itself once the badge exists (checked every two minutes).
- `npm run dlmm -- pairs` lists every registered pair and whether it can carry a launch today.
- For every pair but SOL the **platform wallet must hold some of the pair token** (any amount): the program asks a pool's payer for proof of both tokens. `prepareLaunch` refuses with that sentence when it holds none; `npm run dlmm -- pairs` flags it.

So on the day this ships: SOL and USDC pairs launch. $EMBER, the stock tokens, the pre-IPO tokens and the meme pairs launch as soon as Meteora badges them. Until then `SOLANA_LAUNCH_ENGINE=dbc` keeps those pairs launching on the curve program (it is a server-wide switch, not per pair).

## What a DLMM Pro launch cannot carry

Refused in words by `prepareLaunch`. The studio leaves the four add-ons out of a DLMM Pro launch, and says the same sentence as the server when one of the modules below is picked:

| | Why |
|---|---|
| **Curve Guard** | its transfer hook would need a Meteora token badge for every single coin |
| **Gravity Fee** | the pool keeps one fee schedule for its whole life, and the opening block and the Sniper Shield are that schedule |
| **Self-deepening liquidity** | was a setting of the DAMM v2 pool a curve graduated into |
| **Founder's Buy** | nobody trades before the opening, the creator included (it was already closed wherever every launch is a Block 0 launch) |
| **Deep Pool, LP rewards** (modules) | both are built on the DAMM v2 pool of a graduated curve; a DLMM Pro coin never has one. They are not ported yet. |
| **The Wall, Bedrock, Farm, Citadel on a SOL pair** | these four keep their own DLMM Pro book of the coin against SOL, and a SOL-paired coin's launch pool already sits at that address. On any other pair they work as before. |
| `SOLANA_LP_LOCK_DAYS`, `SOLANA_LOCKED_CREATOR_PCT` above zero | the liquidity is locked for good and is the platform's position; the creator's side is paid by the keeper |

Tools that stay with the curve:

- `scripts/solana-transfer-creator.mjs` refuses a DLMM coin: there is nothing to transfer on chain. A Council CTO, or an admin's `npm run council:set -- <coin> --creator <wallet> --go`, moves the creator on the record, and that is the wallet the keeper pays.
- The retire policy (`solana/retire.mjs`) judges a coin by the lifetime counters of the curve program's pool, which a DLMM Pro pool does not keep: **a DLMM coin is never retired by the policy**, so dead ones stay in the market list until retired by hand. A coin retired by hand is not watched for its graduation any more; `npm run coins:retire -- <coin> --revive` brings it back.
- The emergency fee collector (`solana/emergency-fees.mjs`) leaves DLMM coins out and lists them under its exclusions.
- `npm run solana:recover-launch` rebuilds a lost launch record from the curve program's accounts. **Nothing rebuilds a DLMM coin's record yet: keep the launches file backed up.** Without its record the keeper does nothing for that coin (no claims, no graduation) until the record is restored. Nothing is lost meanwhile: the pool trades on chain, and the positions and the escrow are found from the platform key and the coin's mint.

## The graduation, in detail

The keeper's watch (`SOLANA_DLMM_WATCH_SECONDS`, 8) reads the pools of the coins still on their curve, a hundred per RPC call, and hands a coin whose flag is set to the keeper's own round for that coin. The round (`solana/dlmm-keeper.mjs` → `dlmm-engine.mjs graduate`):

1. names the buy that reached the target (from the pool's coin balance after each swap: before graduation that balance and the price move together) and writes it on the record; the Finisher's bag goes to that wallet;
2. sends the migration: withdraw the curve, pay the fee, deposit and lock. Every amount is capped at exactly what the plan computed, so if the price moves between the plan and the transaction the program refuses the whole transaction, nothing happens, and the next pass plans again;
3. claims the curve position's last fees (they join the round's claim and are routed by the module), closes the position, and sends its rent to the wallet that paid for the launch;
4. moves the reserved supply out of its escrow; the Graduation Airdrop, the Gift and the Finisher then pay it out with the code they always ran;
5. stamps the record: `graduatedAt`, `migrationFeeForwarded`, and a ledger note.

Where the liquidity goes depends on where the completing buy left the price:

- at or above the graduation tick: bids from the bottom of the range to that tick;
- inside the last tick under it (the usual case): the same range, around the price, never deeper than the curve itself was there; the few coins the curve had left go to the reserve, above the graduation price;
- further down (sellers brought it back before the migration ran): bids up to the tick under the price, and **every coin the curve gives back goes to the reserve above the graduation price**. Nobody who pushes the price down before a migration finds, after it, more coins for sale under the graduation price than before. The next buy is then filled at the graduation price or above.

`npm run dlmm -- status` shows every DLMM coin's stage; `npm run dlmm -- graduate <pool> --dry` prints one coin's plan and sends nothing.

## Trading

A DLMM coin is quoted and swapped by its own pool for its whole life; nothing depends on a router having indexed the pool. Its trades are indexed from what the pool's two reserves gained and lost (a swap is the only thing that moves them in opposite directions), by the poller and by the LaserStream subscription alike. `/swap/quote`, `/swap` and `/buy` answer as before. A buy paid in another token is the router's leg into the pair token plus the pool's own buy, in one transaction (as on a curve), and the fee modules' own buys and sells of the coin (Buyback & burn and the others) go straight to the pool too.

## Environment

| Variable | Default | |
|---|---|---|
| `SOLANA_LAUNCH_ENGINE` | `dlmm` | `dbc` sends new launches back to the curve program |
| `SOLANA_DLMM_OPEN_SLOTS` | `90` | slots between the pool's creation and the opening of trading (20 to 3000) |
| `SOLANA_DLMM_LP_DELAY_DAYS` | `30` | days from the launch during which a pool takes liquidity and limit orders from the platform only (0 to 30; 30 is the program's limit, 0 opens the pool to everybody at graduation). Fixed per pool at its creation |
| `SOLANA_DLMM_OPEN_WAIT_MS` | `45000` | how long `submitLaunch` waits for the platform's part before answering (the opening goes on either way) |
| `SOLANA_DLMM_WATCH_SECONDS` | `8` | the graduation watch; `0` turns it off (the keeper's ordinary tick still graduates) |
| `SOLANA_DLMM_FILE` | next to the launches file | the keeper's small marks (`solana-dlmm.json`) |
| `SOLANA_LAUNCH_SIGNER_KEYPAIR` | as before | the launch signer: the wallet that marks every launch for indexers and terminals. Keep the key the curve launches were signed with, so a DLMM Pro launch is recognised by the same address. Without it the platform wallet signs |
| `SOLANA_MIGRATION_FEE_PCT`, `SOLANA_MIGRATION_FEE_VAULT`, `SOLANA_PRIORITY_FEE_MICROLAMPORTS`, `SOLANA_MIN_CLAIM_USD`, `SOLANA_BLOCK0`, `SOLANA_CASHBACK` | as before | read by the DLMM engine as they were by the curve's |

The platform key (`SOLANA_PLATFORM_KEYPAIR`) creates every pool, owns its two positions and derives their NFT mints and the escrow of a reserved supply. **It must not change** while DLMM coins are live: a new key cannot claim the old positions' fees or release an escrow.

## For indexers and terminals

**The launch signer marks every launch, as it did on the curve.** A curve launch was one transaction, which made the coin and its pool, and the launch signer (`SOLANA_LAUNCH_SIGNER_KEYPAIR`) co-signed it through a Memo `ember-launchpad:<SYMBOL>`. A DLMM Pro launch is two transactions, and the same wallet signs both with the same memo:

- the transaction that **creates the mint** (paid and signed by the creator; signers: the creator, the new mint, the launch signer);
- the transaction that **creates the pool** on the DLMM Pro program (paid by the platform wallet; signers: the platform wallet, the launch signer).

So an indexer finds the same address whether it watches new mints or new DLMM Pro pools. The Memo program fails a transaction whose named signer did not sign, so nobody else can carry the mark. The launch signer pays nothing, owns nothing and signs nothing else: the positions, the deposits, the graduation and the fee claims are the platform wallet's. The launch record keeps `dlmm.poolSig` (the pool's transaction) and `dlmm.launchSigner`; `npm run dlmm -- status` prints the signer in use.

`/api/solana/configs` keeps the curve configs and adds a `dlmm` block: the program, the platform wallet (every pool's payer and the owner of its two positions), the launch signer, its memo and the two transactions it signs (`signerOn`). A pool's `creator` field is the coin's creator. A coin's creator is also the fee payer of the transaction that created its mint. The metadata file of a coin launched now says `properties.engine: "meteora-dlmm-pro"` (and `createdOn`, the site, when `PUBLIC_BASE_URL` is set), and `/healthz` and `/api/solana/status` say the same engine.

A pool made by a build before this one (the first test launch) has the launch signer on its mint's transaction only.

## Tests

`npm run test:dlmm` (in `npm run check`): `tests/dlmm-curve.test.mjs` is arithmetic and runs anywhere. `tests/dlmm-launch.test.mjs` and `tests/dlmm-door.test.mjs` execute every transaction the engine builds on Meteora's own dlmm-pro binary in LiteSVM (`npm run pro:fixture` and `npm run block0:fixture` fetch the binaries; without them those tests skip themselves): the launch, the gate, the opening block's 90%, the fee split, the graduation in each of its three cases, shaped curves, toll coins, reserved supply, a badged pair, a Sniper Shield, an interrupted opening, the liquidity gate (closed to everybody else for 30 days, and what a band takes when it is open), the live stream's reading of a pool's transactions, the Council's rules for a DLMM coin, and the whole path through `prepareLaunch`, `submitLaunch`, the swap routes and the keeper's round.

**Where the simulator tests run.** On ARM (an Apple Silicon Mac, an ARM Linux machine, GitHub's `ubuntu-24.04-arm` runner) LiteSVM interprets the programs, and that is where these tests are meant to run. On x86-64 it compiles them with a JIT whose code for an indirect call parks a register in an MMX register and never clears the MMX state (solana-sbpf 0.13.1, `jit.rs`, the routine for `emit_internal_call(Value::Register())`). That leaves the x87 stack marked full in the Node process that hosts the simulator: V8's float remainder then returns NaN once, which the test bank burns after every execution (`scrub()` in `tests/helpers/pro-svm.mjs`). The burn was enough on the Intel machine these tests were written on, where all of them pass. On GitHub's x86-64 runner both simulator files ended with `std::bad_alloc` within seconds of starting to run programs, with memory to spare; that failure could not be reproduced on other hardware, so what exactly broke there is not known. Meteora runs its own LiteSVM tests on the ARM runner and says why in its workflow ("x86_64 LiteSVM's SBF JIT corrupts Node"); this repository's CI does the same. A simulator test file that ends with `std::bad_alloc`, or is ended by a signal, on an x86-64 machine with memory to spare is this, not the engine.

**Not verified here:**

- Nothing was sent to mainnet or devnet from this work (the operator's own checks are `npm run doctor`, which now says which engine launches run on and lists the DLMM Pro launches, and `npm run dlmm -- status`). The binary under test is the one Meteora's SDK repository ships for its own tests; it is not a dump of the deployed program, and the program is in beta. The first launch on the deployed program was the owner's test coin on the live server (7 December 2026, `scripts/solana-test-launch.mjs`): the pool was created with the 30-day liquidity point, took its positions and deposits, opened and filled a first buy. No coin has graduated on mainnet yet.
- A buy paid in a third token (the router's leg into the pair token, then the pool's own buy, in one transaction) is built by the code a curve coin uses, but was not executed: the test bank has no Jupiter.
- The LaserStream subscription itself was not run: its decoder was, on the bank's own transactions.
- The studio was walked step by step in a headless browser on the sample server. The coin page and the vote screen of a DLMM Pro coin were type-checked and built, not clicked through: the sample set has no DLMM Pro coin.
- Whether outside terminals and routers (Jupiter, GeckoTerminal, DexScreener) list a DLMM Pro launch pool, and how soon after its opening, is theirs to decide. Ember's own quotes and swaps do not depend on it.

Before opening launches, run `npm run solana:test-launch -- --quote So11111111111111111111111111111111111111112 --buy 0.01` on mainnet with a throwaway creator and look at `npm run dlmm -- status`.
