# Ember: the core

The complete picture of the launchpad on Solana: what a coin is, the numbers, how a launch is made in the studio, how trading works, what every page is, and how the keeper behaves. Every other chapter assumes this one. Figures marked "default" are operator settings; the launch studio, the coin page and `/how` always show the live values the server reports.

## What Ember is

Ember (embercurve.fun) is a token launchpad on Solana built on Meteora's Dynamic Bonding Curve (DBC). A coin launched on Ember opens on a bonding curve at a $4,000 market cap, trades on that curve until it reaches the graduation market cap its creator picked, then migrates into a Meteora DAMM v2 pool whose liquidity is permanently locked. Every trade pays a tax of 1 to 3%. Meteora takes its share of that tax on chain; the rest is claimed by Ember's keeper and routed by the coin's fee module: to the holders, to burns, to a lottery, to a stock basket, to one person's wallet, to a perp position, and so on. The module is chosen once at launch, every claim and payout is written to a public ledger with its transaction signature, and the coin page shows every round.

Ember is one launchpad on one chain: every coin lives on Solana, on this curve, and there is no other engine, network or skin to pick (since ui.332). This chapter is the curve.

Coins launched now open in a Meteora DLMM Pro launch pool instead of the curve program (the next section). Where this chapter speaks of the curve and of the DAMM v2 pool, it describes the coins launched before; the next section says what is different for a coin launched now.

## New launches run on Meteora DLMM Pro

Every coin launched now opens in its own Meteora DLMM Pro launch pool and graduates inside that same pool (default; an operator can send new launches back to the curve program). Coins launched before stay on the bonding curve and in the DAMM v2 pool the rest of this chapter describes, and the coin page says which engine a coin runs on. For a coin launched on DLMM Pro, read the rest of this chapter with these differences:

- The life of the coin: it opens at a $4,000 market cap. The coins for sale stand as liquidity between the opening price and the graduation price, in one pool; the rest of the supply is locked above the graduation price from the first second. When the price reaches the graduation target, the keeper, in one transaction, takes what the curve raised, sends the migration fee (10% of the raise, default) to its vault and locks the rest under the graduation price for good. Nothing migrates to another program: the pool's address never changes and the coin keeps trading there with the same tax.
- The launch: the creator signs one transaction that creates the coin and pays the launch cost; the platform creates the pool and deposits the supply in the seconds after. Trading opens for everyone at the same instant, about 36 seconds after the launch transaction (default). Nobody can buy before that, the creator included; the studio's optional first buy waits for the opening.
- The cost: about 0.07 SOL, or about 0.12 SOL with a shaped curve, because the rent of the pool and of its liquidity positions is paid by the creator. About 0.01 SOL of it (0.06 with a shaped curve) returns to the creator's wallet when the coin graduates. There is still no platform launch fee. The studio shows the exact figure before the signature.
- Block 0 is the opening block: swaps in the block trading opens in pay 90%, and every swap after it pays the tax. The Sniper Shield, the Volatility Dividend, the Graduation Airdrop, the Finisher, the Gift, the eight curve shapes and the toll coins work as this chapter describes.
- The tax and its split are the same: Meteora takes 20% of the tax on chain, a fifth of that goes to the referral account or back to the trader as Cashback, and the other 80% is claimed by the keeper and split between the module side and the platform as before. Referrals and Cashback go on after graduation, because the coin never leaves its pool.
- Trading after graduation: the panel keeps trading straight in the coin's own pool (the route reads "→ Meteora DLMM Pro"), not through a router.
- Not offered on a DLMM Pro launch: Curve Guard, Gravity Fee, Self-deepening Pool, Founder's Buy, the Deep Pool and LP Farm modules, and The Wall, Bedrock, Farm and Citadel on a SOL pair (they are offered on other pairs). The Council cannot vote a DLMM Pro coin into Deep Pool or LP Farm.
- Pairs: a launch pool keeps its fees in the pair token, which Meteora's program allows for SOL, USDC and the tokens Meteora has whitelisted with a token badge. A pair without the badge shows as locked in the studio and opens by itself once Meteora creates the badge.
- Liquidity: it is locked for good in a position held by the platform, and its fees flow through the coin's module. For 30 days from the launch (default, and the longest Meteora's program allows) nobody else can add liquidity or limit orders to the pool; after that it is open to other liquidity providers like any DLMM Pro pool, and they share the pool's fees with the locked position.

## The life of a coin

1. Launch: one transaction signed by the creator's wallet creates the mint, the curve config and the DBC pool. The coin opens at a $4,000 market cap whatever the pair: the opening cap is converted into the pair token at launch with Jupiter's price, so a coin paired with NVDAx opens worth $4,000 in NVDAx, not "4,000 NVDAx".
2. Bonding curve: buys push the price up the curve, sells push it down; the curve holds the pair token raised so far. The coin page shows the progress bar (pair token raised against the migration threshold) and the market cap against the graduation cap. Fees route every 15 minutes.
3. Graduation: when the curve reaches its migration threshold (the graduation cap), the pool migrates into a Meteora DAMM v2 pool. The keeper cranks the migration for curves complete for more than 2 minutes (default on). The buy that completes the curve is a partial fill that takes only what the curve still needs.
4. DAMM v2: 100% of the liquidity is permanently locked in a position held by the platform (default; a creator-locked share is an operator option, default 0). The pool keeps the coin's tax, trading moves to Jupiter and Meteora, and the fees of the locked position keep flowing through the same module.

## Meteora Dynamic Bonding Curve, the on-chain program

- Everything that holds money or enforces a rule is Meteora's program, not Ember's server. Each coin's config is written by Ember at launch (opening cap, graduation cap, tax, fee scheduler, curve shape, leftover supply, migration settings) and the DBC program enforces it; a config is immutable once written.
- Fees are collected in the quote (pair) token, so a coin paired with NVDAx pays NVDAx.
- The whole trading fee accrues to the platform partner (the fee claimer of every Ember config); the creator's share on chain is 0 and the keeper pays the creator side by module.
- The mint authority is revoked at creation (immutable token) and the supply is fixed. There is no locked vesting for anyone: no supply is set aside for the creator or the platform; the only tokens that leave the curve unbought are the reserves of add-ons the creator picked (Graduation Airdrop, Finisher, Gift, fomode's trader airdrop).
- Ember runs Meteora DBC 0.2.2 (SDK 2.0), live since 16 October 2026, which allows Token-2022 pairs with a transfer fee (through a Meteora token badge) and coins that carry their own transfer fee (the toll modules).

## The keeper

- The keeper is Ember's server process that, for every pool, claims the accrued partner fee, keeps the platform's part and hands the module side to the coin's module.
- Exactly one instance runs. It ticks every 5 minutes (default `SOLANA_KEEPER_INTERVAL_MIN`), about 20 seconds after each 5-minute boundary, and visits coins in parallel.
- It never holds user keys: it only signs with the platform wallet, which is the fee claimer of every pool.
- Every claim, payout, burn, draw and airdrop it makes is a row in the public ledger (`/api/solana/payouts`) with its signature; the Fee vault page shows what the platform wallet holds right now.
- It also cranks DAMM v2 migrations, withdraws graduation surpluses and migration fees, runs airdrops and the Finisher's bag, and applies Council votes.

## The numbers

- Opening market cap: $4,000 (`SOLANA_OPEN_USD`, default 4000), fixed for every coin.
- Graduation market cap, the creator's pick: $15,000 (a sprint, "fast · smallest raise"), $25,000, $35,000 (the default, `SOLANA_GRADUATE_USD`), $40,000, $69,000 (a meme cap) or $100,000 (a marathon, "deepest liquidity"). fomode coins are fixed at $40,000. Older copy on `/how` names $25K / $35K / $40K; the studio offers all six.
- Supply: 1,000,000,000 tokens, 6 decimals, mint authority revoked at creation. No founder, team or platform allocation.
- Trading tax options: 1% ("lowest friction"), 2% ("standard", the default), 2.5% and 3% ("max payouts · SuperLotto"). SuperLotto and Turnstile force 3%; fomode forces 2%. An operator can replace the list (`SOLANA_FEE_BPS`) within Meteora's bounds of 0.25% to 99%.
- Meteora's protocol share: 20% of the tax, taken on chain by the program.
- Launch cost: about 0.02–0.03 SOL of account rent, no platform launch fee, pool creation fee 0.
- Round clock: module rounds every 15 minutes on the wall clock (:00 :15 :30 :45); SuperLotto every 30 minutes (:00 :30); holder rounds every 30 minutes once the pot is worth $10.
- Referral and Cashback: 4% of the tax, paid by the program on the spot, on the curve.

## The trading tax and how it is split

- Shares are of the whole tax. Meteora's 20% is taken by the program before anything else; Ember only ever claims the remaining 80%.
- Of what Ember claims, a fixed share is the module side (the "creator side", routed by the coin's module) and the rest is the platform's.
- The split is read live from the server's economics and shown in the studio's fee preview, the coin page's About tab ("Tax" row) and `/how`. UI copy that still reads "80% / 20%" (shares of the claim) is rewritten to the live numbers at render time.
- Code defaults: creator side 32% of the tax and platform 48% (`SOLANA_CREATOR_TAX_PCT` / `SOLANA_PLATFORM_TAX_PCT`; the three shares must sum to 100). That is 40% / 60% of the claim for a Keep it or Split coin.
- Modules whose money goes to the community get a bigger slice: 60% of the claim (`SOLANA_HOLDER_MODULE_SHARE_BPS`, default 6000) = 48% of the tax, the platform 32%.
- On Holder rewards and Top Buyer Bounty the creator picks how much of the side is the holders' (10–100%, steps of 5) and the bonus scales with that pick: 100% to holders earns the full 48% of the tax, a coin that keeps everything for the creator stays at 32%.
- The split is applied at claim time, so it is global for every coin on file.
- After graduation the module share is the same as on the curve unless an operator lowers it (`SOLANA_MODULE_SHARE_GRADUATED_BPS`, unset by default; never applied to Keep it, Split or X Money).

## Module families and their share of the tax

| Family | Of what Ember claims | Of the whole tax | Modules |
|---|---|---|---|
| Base share | 40% (default) | 32% | Keep it, Split, X Money (money to a person); also the Floor (Earnings Call, Roadshow, Price Target, Billboard), Tessera (Mosaic, Relay, Pulse) and YOLO, which are not on the policy's community list and route the base share |
| Community modules | 60% (default) | 48% | Holder rewards, Buyback & burn, SuperLotto, Dip Defender, Top Buyer Bounty, LP Farm, Deep Pool, Diamond Hands, Milestone Vault, Sister coin, Conviction, Predict, EMBER Booster, Ghost, Veil, Tollgate, Reflection, Turnstile, IPO Bell, Friends, Paper Mill |
| fomode | 80% (default `SOLANA_FOMO_SHARE_BPS`) | 64% | fomode Standard (to the trader), Flame 50 / Flame 60 (to the holders) |
| Stock Basket | 95% (default `SOLANA_BASKET_HOLDERS_BPS`) | 76% | Stock Basket; the platform keeps the other 5% of the claim (4% of the tax) |
| Gacha | 95% plus the platform's part boosted into the pot (default boost 100%, so 100% of the claim) | 80% | Gacha |

- Nothing goes to the creator on Stock Basket, Gacha, fomode, Ghost, Veil, IPO Bell, the Floor, Tessera and Predict: the whole module side goes where the module says.
- The platform coin $EMBER's own Buyback & burn takes 80% of its claims (default).
- The per-module share, cadence and floor appear in the module table of `/how` and in the economics the server serves; the modules themselves are described in their own chapters.

## The round clock

- Fees accrue on chain with every trade. The keeper claims a pool's fees when they are worth at least $0.25 (`SOLANA_MIN_CLAIM_USD`), books the platform part and adds the module side to the coin's pot ("Pending" on the coin page).
- Rounds fire on a wall-clock grid, at most once per slot. Every 15 minutes at :00, :15, :30 and :45 (`SOLANA_MODULE_MINUTES`): Keep it, Split, Top Buyer Bounty, X Money, fomode, Gacha and the toll collections.
- Every 30 minutes at :00 and :30 (`SOLANA_LOTTO_MINUTES`): SuperLotto and Turnstile's lotto.
- Every 30 minutes (`SOLANA_HOLDERS_MINUTES`, default 30): holder rounds, that is Holder rewards, LP Farm and Deep Pool while on the curve, Ghost, Veil, Diamond Hands, Sister coin and Reflection's pool-fee side.
- Every 5 minutes: Buyback & burn (`SOLANA_BURN_MINUTES`), the Dip Defender's price check, Milestone Vault and Conviction. Every 10 minutes: EMBER Booster.
- Every hour: Stock Basket, Predict, YOLO and Paper Mill.
- Once a day at the 4 pm New York close, Monday to Friday: IPO Bell, the Floor and Tessera (weekend fees ride into Monday). Once a day at the coin's chosen hour (default 00:00 UTC): the Daily Jackpot of a SuperLotto coin.
- The keeper ticks right after each boundary, so the countdown on the coin page ("Next payout") and the actual payout line up; payouts land within about a minute of a round running.

## Floors, pending and dust

- A holder round pays when the pot is worth at least $10 (`SOLANA_HOLDERS_MIN_USD`), to the top 2,000 wallets (`SOLANA_HOLDERS_MAX_RECIPIENTS`) holding at least 0.005% of the supply, pro-rata by balance, in the pair token (or SOL, or $EMBER, the creator's pick). The creator's own wallet, the platform and pool vaults are excluded.
- $EMBER itself keeps a 15-minute, $10, top-300 cadence.
- Keep it and Split pay from $1; the creator's own slice of a Holder rewards coin pays from $1 too. A pot under its floor rolls into the next slot.
- A recipient's token account is created only when the payout covers the rent ($0.75, `SOLANA_ATA_CREATE_MIN_USD`); smaller shares are held on the wallet and keep accruing until they reach it ("accruing" on the coin page).
- Payouts in $EMBER have a per-wallet floor of $2 (`SOLANA_EMBER_PAY_MIN_USD`); shares under it accrue and are re-checked hourly.
- After 10 empty rounds a pot under $0.50 (`SOLANA_SWEEP_DUST_USD`), or a pot under $5 of a coin with no trade for 12 hours, is booked to the platform treasury as dust. A Gacha pot and $EMBER's burn pot are never swept.
- Rounds are at most once per slot, so a coin can never be paid twice for the same slot.

## After graduation

- At the graduation cap the curve migrates to a Meteora DAMM v2 pool; the keeper cranks the migration once the curve has been complete for 2 minutes.
- The pair token raised and the remaining supply form the pool, after two deductions written in the config: Meteora's protocol migration fee (0.2%) and the partner migration fee, default 10% of the quote raised (`SOLANA_MIGRATION_FEE_PCT`), which the platform withdraws and forwards to its migration-fee vault; the ledger carries a note row for it.
- The quote the curve collected above its threshold (the surplus) is withdrawn too: on a plain coin the partner's 80% of it is treated exactly like a fee claim (split between the module and the platform at the coin's share); on an airdrop or Gift coin 80% of the surplus goes to the holders and 20% to the platform.
- The liquidity is 100% permanently locked in the platform's position (default), so it can never be pulled. Deep Pool and the Self-deepening Pool add to that locked depth.
- The pool charges the same tax the coin launched with (a 3% coin stays a 3% coin; Meteora allows 0.1% to 10%), unless an operator pinned one fixed pool fee for every new launch (`SOLANA_DAMM_FEE_BPS`).
- The keeper claims the locked position's fees every 5 minutes and routes them exactly as on the curve; the coin page's trade panel shows the live "LP fee → module" (or the live Gravity fee).
- Trading moves to Jupiter and Meteora; the site's own trade panel routes "Jupiter → DAMM v2". Referrals and Cashback end at graduation because Jupiter routes carry no referral account.
- The Council can still change the module; the tax cannot change because it lives on chain.

## Referrals and Cashback

- Every coin page carries a "Share & earn" card with a share link: `/t/<mint>?ref=<wallet>`.
- A buy made through the link carries the referrer's account inside the Meteora swap as the referral account, and the program pays that account 20% of its protocol fee, which is 4% of the trading tax (0.08% of a buy on a 2% coin), instantly, on chain, with nothing to claim. It does not raise the fee the buyer pays: the rebate comes out of Meteora's protocol share, never out of the module or the platform.
- The link is remembered in the buyer's browser once per coin (and as a fallback for other coins) and sent with every curve buy. The card shows the connected wallet's own link, a note when the visitor arrived through someone's link, and the coin's referral leaderboard (buys, wallets, volume, earned).
- Cashback: a trade with no referrer is not left out. Ember passes the trader's own account as the referral account, so the same 4% of the tax comes straight back to the trader, in the pair token, on buys and sells. The trade panel shows "Cashback to you" or "Referrer earns" with the amount; the toast after a buy says what came back.
- A real referrer always wins over Cashback; a self-referral is never recorded on the leaderboard.
- Both run on the curve only (`SOLANA_CASHBACK=0` turns Cashback off). The Founder's Buy inside a launch transaction (coins launched before Block 0 became the rule of every launch) carried no referral account, so there was no Cashback on that one buy.
- Roadshow coins pay the day's referrers a share of the fee side on top of the 4%.

## What a launch costs

- There is no platform launch fee and the pool creation fee is 0.
- The network cost is about 0.02–0.03 SOL of account rent for the mint, the metadata, the config and the pool. The studio checks the wallet holds about 0.03 SOL before building (0.035 with a first buy) and asks the creator to send SOL first if not.
- The first launch of a brand-new combination of pair, tax, cap, shape and add-ons creates its DBC config, about 0.01 SOL of rent paid by the platform and reused by every later launch of the same combination.
- The creator's wallet signs one transaction and is the on-chain creator; Ember is the fee claimer.
- The optional first buy is funded from the creator's own wallet in the pair token; for a stock or meme pair, the pair token has to be bought on Jupiter first.

## The launch studio, step 1: Token

- The studio lives at `/launch` ("Create a coin" in the sidebar, "Create" on the mobile tab bar). Five steps: Token, Pair, Curve, Fee module, Review.
- Name: up to 32 characters. Ticker: 2–10 letters or digits, uppercased. Artwork: PNG, JPG, WebP or GIF up to 4.5 MB, square works best. Description: up to 600 characters. Links: website, X / Twitter, Telegram, all optional.
- Supply is fixed at 1B with mint authority revoked; none of this can be changed later.
- A preview card shows the coin, its tags, the opening and graduation caps, the supply, the token fees are paid in, and the fee split per $1,000 traded (tax, module side, platform, Meteora, cadence).

## The launch studio, step 2: Pair

- The pair (the quote token) is what the coin trades against and what its fees are paid in: pair with NVDAx and the holders earn NVDAx, pair with WIF and they earn WIF.
- The picker searches 150+ registered tokens with tabs: All, SOL · USDC, 🔥 $EMBER, 🐸 Memes, ◎ Majors, and one tab per stock provider (xStocks, Ondo, PreStocks, Backpack, Tessera and others). Any Jupiter-listed SPL or badged Token-2022 mint can be registered by the platform.
- A pair that charges a transfer fee (every PreStocks and Tessera pre-IPO share so far) shows "needs Meteora badge" until Meteora whitelists it; Ember re-checks every ten minutes and opens the pair the moment the badge exists.
- What the pair decides: SOL and USDC are the only pairs for Stock Basket and Paper Mill (YOLO adds JupUSD); pre-IPO pairs (PreStocks, Tessera) are required by IPO Bell, the Floor and the Tessera modules; $EMBER as the pair locks the module to Buyback & burn (every fee buys the coin back with $EMBER inside its own pool and burns it; nothing paired with $EMBER is ever sold; buying it with SOL routes SOL → $EMBER → curve in one transaction).
- Holder payouts arrive in the pair token unless the creator picks "Convert to SOL" or "Pay in $EMBER".
- The Stock pairs page (`/pairs`) explores the same registry and carries the selection into the studio (`/launch?pair=<mint>`).

## The launch studio, step 3: Curve

- Every coin opens at $4,000. The Curve Studio draws the bonding curve live from the SDK's own builder (money in on the x axis, market cap on the y axis) with the markers of a $100, $1K and $10K first buy (tokens bought, cap after), the amount raised at graduation, the share of the supply sold on the curve, and the reserved band of any airdrop or gift.
- The graduation cap is picked by dragging the handle or tapping a chip: $15K, $25K, $35K (default), $40K, $69K, $100K; locked at $40K on fomode.
- Eight curve shapes, same $4K start, same cap, same supply; the shape decides how fast the price moves per dollar at each stage and how much the pool holds after graduation. Classic: constant product, the price moves the same way at every stage. Steady: a slightly livelier start, a deeper pool at graduation. Rocket: thin at the start, the price jumps on little money, the last stretch is slow, the deepest pool. Whale wall: thick at the start, a big early buy barely moves the price, the last stretch is a sprint, the thinnest pool. Stairs: four shelves, each thinner than the last. Slingshot: flat and cheap for the first half, then a hard ramp. Dome: gently front-loaded, a soft landing. Inferno: thin at both ends, thick in the middle. All but Classic are Meteora's 16-segment weighted curves.
- The trading tax chips follow (1%, 2%, 2.5%, 3%); the hint shows the live split to the module, the platform and Meteora.
- Below them sit the launch add-ons and the "Opening at" note: a $4,000 market cap equals that much of the pair token to start, converted with Jupiter at launch, so the curve is always worth the same in USD whatever the pair.

## Launch add-ons

Optional extras picked in the Curve step. Each is written into the coin's own Meteora config and enforced by the program, not the keeper; a coin with a different set of add-ons gets its own config.

- Block 0 (every launch, not a choice): every swap that lands in the same block as the launch pays 90%, and every swap after that block pays the normal tax. It is the pool's own fee schedule (one period of one slot at 90%, on the slot clock), so it holds for every bot, bundle and site, and for the creator: a buy inside the creation transaction pays 90% too. Those fees are ordinary fees and follow the module. The studio shows it as "Always on"; agent and side launches have it as well. The coin page gets a Block 0 tag and a Block 0 tab that lists who bought in the creation block, what they spent and what the pool took; the tab also appears on an older coin that somebody bought in the creation block of. Full write-up: `docs/block0.md`.
- Sniper Shield: the trading fee starts at 90% and decays exponentially to the normal tax over 10, 20 or 30 minutes (20 by default), on chain. It starts at 90% because what a Shield starts at is what the creation block pays, and every launch charges 90% there (coins launched before that rule could start at 50% or 75% and keep it). The whole first minute pays 90%. Shield fees are ordinary fees and follow the module, so on a holders coin the snipers fund the holders; the coin page shows the live fee and a countdown.
- Founder's Buy: closed. It was the creator's first buy riding inside the launch transaction of a Shield coin, charged the floor fee (the coin's tax) instead of the Shield's peak, because the DBC program charges the first swap of a pool the scheduler's floor when it sits in the same transaction as the pool's initialization. That is a buy in block 0, so every new coin's config has that exception off and the studio no longer offers it; a buy inside the creation transaction pays 90%. Coins launched with a Founder's Buy before still show it.
- Volatility Dividend: Meteora's dynamic fee; when the price moves fast the fee rises by up to 20% of the base tax and the extra follows the module.
- Graduation Airdrop: 5%, 10% or 15% of the supply (10% when switched on) is reserved as curve leftover the curve never sells. The moment the coin graduates, the keeper airdrops it plus 80% of the quote surplus to everyone holding, pro-rata (20% of the surplus to the platform), excluding the creator, the platform and pool vaults. fomode fixes it at 10% to the trader (50% or 60% on Flame).
- Finisher: 1%, 2% or 5% of the supply (2% when switched on) is reserved for whoever completes the curve. A buy over the end of the curve is a DBC partial fill that takes only what the curve still needs and leaves the rest in the wallet; at migration the keeper sends the bag to that wallet and engraves it on the coin page ("Graduated by @alice", with the linked X, Twitch or GitHub handle).
- Gift: 50%, 75% or 90% of the supply (75% when switched on) is reserved as curve leftover and sent whole, the moment the coin graduates, to one wallet the creator names; the holders get the quote surplus. The curve sells only the rest, so the price per token is 2×, 4× or 10× a normal launch for the same cap. The wallet is checked hard (a real wallet, never the creator, the platform or a program) and cannot be changed. Not together with an airdrop, the Finisher or fomode.
- Curve Guard (offered when the guard program is deployed): the coin is a Token-2022 mint whose transfer hook refuses any buy that would put a wallet over 1%, 2% or 5% of the supply (2% when switched on) and any wallet-to-wallet transfer while the coin is on its curve; sells into the curve always pass. The swap that completes the curve revokes the hook, so after graduation the token is free. The trade panel shows how much a wallet can still take.
- Gravity Fee: after graduation the DAMM v2 pool runs Meteora's market-cap fee scheduler. The fee is 5%, 7.5% or 10% at the graduation price (10% when switched on; the peak must be above the coin's tax), falls one step for every few percent the price climbs over 20 steps, and reaches the coin's own tax once the market cap is 2×, 5× or 10× the graduation cap (5× by default); a dump back toward the graduation price puts it back up. After 7, 30 or 90 days (30 by default) the scheduler expires and the fee is the tax for good. The coin page shows the fee live, read from the pool.
- Self-deepening Pool: the graduated pool is a Meteora compounding pool; 25%, 50% or 75% of every LP fee (50% when switched on) is folded straight back into the reserves as permanently locked liquidity, with no keeper, and the rest is claimed by the locked position and routed by the module as usual. The compounded part can never be withdrawn.
- Curve Guard is the only add-on that puts a rule on the token itself; modules decide where the fees go, the guard decides how much a wallet may take on the curve, and they stack.
- The review step lists the extras on one line, Block 0 first because every launch has it, for example "0️⃣ Block 0 · 90% in the creation block · 🛡️ Shield 90% → 20 min · 🎓 10% airdrop at graduation · 🪐 Gravity 10% → 2% @ 5× · 30d · ♻️ 50% compounds".

## The launch studio, step 4: Fee module

- Where the creator side of every tax goes: set once, runs forever, verifiable on the coin page, changeable later only by a Council vote.
- The list offers 35 modules with their requirement tags ("3% tax" on SuperLotto, "2% · $40K" on fomode, "SOL / USDC" on Stock Basket, "pre-IPO" on IPO Bell, "PreStocks" on the Floor, "Tessera" on Mosaic / Relay / Pulse, "≤ 5 wallets" on Split, "new · toll" on the toll family). A module whose venue is not rehearsed or whose pair does not fit is greyed with the reason.
- Holder rewards (the default module) opens a dial: a slider for the holders' share (10–100%, steps of 5, default 100%), a toggle for the payout token (pay in the pair token, pay in $EMBER, or convert to SOL) and the live split of the tax between holders, creator and platform. Paying in $EMBER means each round the holder share is swapped from the pair into $EMBER on Jupiter and paid out in $EMBER, so every payout is a buy.
- SuperLotto: 3% tax locked, prizes in the pair token or converted to SOL, Daily Jackpot share 10–50% (default 20%), jackpot hour in UTC (default 00:00), rollover odds never / 25% / 50%, ticket model ⌊√bal⌋+1 / per token / one per wallet.
- Split: up to 5 recipients, each a wallet, an @x_handle, a github:name or a twitch:name, weights normalised to 100%; platform and program addresses are rejected; left empty, everything goes to the creator's wallet.
- Dip Defender: buy when the price is 15%, 25% or 40% below its 24h high (default 25%); the chest is released anyway after 48 hours without a dip.
- Top Buyer Bounty: the bounty's share of the side (10–100%); 50 / 30 / 20 to the three biggest net buyers of each 15-minute window.
- Milestone Vault: caps 2×/5×/10×, 3×/10×/25×, 2×/4×/8×/16× or 5×/25×/100× of the graduation cap, deadline 7–180 days.
- Tollgate / Reflection / Turnstile: a 1, 2, 3, 4, 5 or 10% transfer fee on the coin itself (default 2%).
- fomode: Standard, Flame 50 or Flame 60, and the FOMO leaderboard trader by handle; the wallet comes from fomo.family, never from a form.
- X Money: the X handle paid in dollars, milestone speed (fast from $2, standard from $5, whale from $100), a charity option, up to two more handles.
- Stock Basket: up to 25 tokenized stocks plus 5 extras, 30 at most. Gacha: the machine or the roll, and Turbo. Veil: $5, $10 or $25 notes. Conviction, Predict, Paper Mill, YOLO, the Floor and Tessera each have their own dial.
- Pairing with $EMBER fixes the module to Buyback & burn. Each module has its own chapter.

## The launch studio, step 5: Review and launch

- The review lists the coin, the pair, the curve ($4,000 → the cap · the tax · the shape), the extras and the module summary.
- One transaction creates the mint, the curve config and the pool; the creator's wallet is the creator and Ember is the fee claimer.
- An optional first buy in the pair token can be entered. It is a second transaction right after launch (5% slippage), in a later block than the creation, so it pays the normal tax and not the 90% of block 0; the launch stands even if that buy fails. With a Sniper Shield on, the field is closed and no first buy is sent: it would land in the Shield's first minute and pay 90%, so the creator buys from the coin page once the fee has come down.
- The flow: check the SOL balance, upload the artwork, write the metadata, build the curve, sign in the wallet, confirm on Solana. The coin page opens at `/t/<mint>` and a toast offers a prefilled "Share on X" post.
- The launch button is off until a wallet is connected, the server is configured and every step is valid; on a demo server launching is disabled.

## Trading on the curve

- The trade panel on the coin page buys and sells against the DBC pool. A buy can be paid in the pair token (direct on the curve) or in SOL or USDC: the SOL or USDC is swapped into the pair on Jupiter and hits the curve in the same transaction, and any change in the pair token stays in the wallet. A sell returns the pair token.
- Quick amounts: 0.1 / 0.5 / 1 / 2 SOL, 25 / 100 / 250 / 500 USDC, 25–100% of the bag on a sell; a Max button (SOL keeps 0.01 for fees). Slippage: 1%, 3% (default) or 5%.
- The panel shows the route, the tax in dollars ("Tax 2% → Holders"), the Cashback or referrer row, the minimum received and, for a buy that would pass the end of the curve, a "This buy completes the curve" notice with the amount used, the refund and the Finisher's bag; the button then reads "Finish the curve 🏁".
- A route that comes back more than 1% poorer than the quote is shown for confirmation before anything is signed.
- On a Curve Guard coin the panel shows the room left under the cap and refuses a buy over it before anything is signed.
- A wallet is required; every transaction is built by the server and signed in the trader's own wallet. The trades tab shows the first buy within about 15 seconds.
- While the coin is on its curve the page also offers a Blink: a Solana Action link that renders as a buy button in wallets, Blink clients and bots, with Ember building the swap.

## Trading after graduation

- The same panel routes through Jupiter into the DAMM v2 pool ("Jupiter → DAMM v2"), paying with the pair token, SOL or USDC, and shows the route.
- The fee row shows the pool's LP fee (or the live Gravity fee) and the module it feeds. No Cashback or referral on Jupiter routes.
- The coin trades on Jupiter, Meteora and every terminal that lists the pool; the coin page links the DAMM v2 pool on Meteora. A toll coin (Token-2022 transfer fee) trades on Jupiter and every terminal that supports transfer-fee tokens.

## The coin page

- Address: `/t/<mint or pool>` (also `/solana/token/<pool>`). A shared link opens the coin directly; a coin not yet in the market list is fetched every 2 seconds until the snapshot catches up (about 30 seconds after launch).
- Header: artwork, name, ticker, the creator's linked handle, and tags: pair, module (with the holders' share), tax, toll, "On the curve" or "Graduated", Shield countdown, Volatility fee, airdrop, Gravity (live fee and step), compounds, $EMBER pair, Founder's Buy, Finisher's bag or "Graduated by", Gift, Curve Guard. Then the contract address with Copy, Share on X, Blink, the website / X / Telegram / Discord links, the description, a Mint explorer link, a Share button and a watchlist star.
- KPIs: price and 24h change; market cap with progress to the graduation cap; 24h volume and trades; fees 24h and what goes to the module; holders and age; next payout (or next draw) countdown with the cadence.
- Chart: opens on 1h candles, with a market-cap mode. Under it the curve bar shows the pair token raised against the migration threshold, or "Liquidity locked on DAMM v2" with the pool link.
- Tabs: Trades (the last 50: time, side, amounts, value, trader, explorer link); Top holders (the top 50 in pages of 10 with balance and share, the creator tagged); Payouts (every round: holders paid, winners, burns, baskets, packs, with the transaction); About (pool, mint, creator, pair and its price, curve, tax and split, launch time and transaction); a Predict tab on Predict coins.
- Side column: the trade panel; "Your bag" (balance, share of supply, estimated per round or lottery tickets); the module ticket (what the module does, the pending pot, the countdown or the floor gauge, rounds, the last winners or recipients, the Daily Jackpot, the toll, the perp or venue account, warnings when a round failed or is overdue, custody and pause notices); module cards (Deep Pool, Stock Basket, Gacha, Conviction, Predict, X Money, Burn); the creator's own panel when the creator is connected (tax collected, creator side, paid to the wallet, pending, a "Claim now" that runs the round early with a signed message); a locked-LP claim for creators with their own position; the "Share & earn" referral card; the "Your share, if you held…" calculator on holders, lotto and bounty coins; the Council card.
- On phones the trade panel sits in a Buy / Sell sheet behind a sticky bar.

## Markets

- `/markets` is the first page of the launchpad: the Ember door on the front page opens here, and the old addresses `/discover` and `/home` redirect here (since ui.332 there is no Discover page and no Galaxy view; the market list is the explorer).
- Views: All coins, Trending (ranked by 24h volume), New launches, Graduated, Watchlist (stars saved on the device; `/markets?view=watch`).
- Pair filter: All pairs, Stocks, Memes, Crypto. A search box (name, ticker, pair, mint, pool). A fee-module select (every module, plus "Launched via PayBox" and "Drafted by POLY"). Grid or list layout.
- Sort: 24h volume, Market cap (default), Newest, Curve progress, Holders, Fees collected. 18 coins per page. $EMBER is pinned to the top of every list; suspect coins are hidden.
- Each card shows the pair art, market cap and change, a sparkline, 24h volume and holders, and bursts a splash the moment the live feed reports a trade on that coin; the list adds price, 24h change, trend and a Trade button. A PayBox, Seeker or POLY launch wears its tile beside the name.

## Cooking

- `/cooking` lists every coin still on its bonding curve, sorted "Closest to graduation" (default) or "Newest", with the counts of coins cooking, the closest progress and the graduated total.
- The 👑 card at the top is the coin closest to graduation: its market cap against its cap, pair, holders, volume and the countdown to its next payout.
- Each row: pair and module tags, age, market cap and the percentage of the cap, 24h volume and trades, holders, the next payout countdown and a progress ring.

## Curated

- `/curated` shows the coins the Ember team looked into and marked, newest first, each on a wide plate with the curator's note, the description, market cap and progress, 24h volume, holders, what its module has paid out and in how many rounds, its links and a Trade button. A curated coin wears the hallmark on its page and in lists.
- The standards: the people (known and talked to before the mark goes on), the fees (the routing checked against the public ledger), the record (it did what it said; the mark is reviewed and can be taken away).
- The mark is an opinion of a project, not financial advice and not a promise about price.

## Stock pairs

- `/pairs` explores the pair registry: tabs All tokens, Stocks, Pre-IPO (PreStocks), Tessera, Crypto, Memes, with counts; a search, a provider filter and a sort (Most paired, Name A–Z, Price).
- Each card shows the provider, ticker, name, price and how many coins are paired with it. The selection panel shows the price, coins paired, reported liquidity, holders, the mint address to copy, and "Launch with X" into the studio; a locked pair shows why ("needs Meteora badge").
- Tokenized stocks are not direct company shares; availability and mechanics depend on the issuer.

## Parity

- `/parity` is the desk for tokenized stocks: what every tokenized stock on Solana costs against the real share it stands for, in basis points (100 basis points are 1%). Negative means the token is cheaper than the share.
- How the gap is made: the token's onchain price, divided by the shares one token stands for (a multiplier in the token's mint that the issuer raises on dividends and splits; read from the chain), against the share's price. The token's price, pools, depth, volume and trades come from the Coingecko API; the share's price from Jupiter's stocks directory (and Pyth where the server has a key).
- The board: a rail with every token as a dot at its gap around par, then a table with the gap, how many dollars can be bought within half a percent of price impact, the 24 hour volume and what the desk says (buyable, careful, not buyable) with the reasons: a stale share price, a closed market, thin pools, pools that disagree, a multiplier change ahead.
- Which pools count: a pool counts when what stands against the token is SOL or a dollar stablecoin (USDC, USDT, PYUSD, USD1, USDG, USDS, JupUSD), it holds at least $1,000 and it has traded within a day. A pool against any other token is listed on the token's page as not counted, and a token whose price comes from such a pool shows "price from an odd pool" and is not buyable on the desk.
- "Deepest pool only" and a "≥" before a size on the board: the desk has read only that token's most liquid pool so far (it reads each token's full list of pools in turn, a few tokens a refresh after a restart). The size shown is then a floor; the token's own page always counts every pool.
- One token, `/parity/<symbol>`: every pool with its own gap, depth and fee, how much fits inside 0.1% to 2% of impact, the gap's history, candles, trades, the same share from other issuers, and a ticket with a size calculator.
- The guarded buy on that ticket: the buyer sets a cap (the most to pay over the share, the size's own impact included). The swap is built only if Jupiter's quote for that size fills within the cap, and its slippage is the room left under the cap, so the chain refuses a worse fill. Refused, the page lists the reasons. The wallet signs; Ember holds nothing.
- Also there: the movers (`/parity/movers`: the tokenized stocks that rose and fell the most over a window, from Coingecko's megafilter, each with its gap to the share), the Discount Window tried on the live board (`/parity/window`), any wallet's tokenized stocks read from its address, with nothing connected and nothing signed (`/parity/wallet`: paste an address or a link to a wallet's page; what it holds at the market and at the shares' prices, the price it bought each at and what it is up or down by Coingecko's count, and its trades of the last seven days with what each paid against the share), and how every number is made (`/parity/method`).
- The US session matters: outside the regular session (9:30 to 16:00 New York time) the share trades thinly or not at all, and the page says that a gap then means less. Tokenized stocks are not direct company shares; availability and mechanics depend on the issuer.
- Where the server has no Coingecko key the page says the desk is off and shows no numbers.

## The site map

- Explore: Markets `/markets` (the first page); Cooking `/cooking`; Stock pairs `/pairs` (NEW); Parity `/parity` (NEW: every tokenized stock on Solana against the real share it stands for); Curated `/curated`; Ghost `/ghost` (NEW: go ghost to be paid at one-time addresses by Ghost and Veil coins); POLY `/poly` (SI: the Super Intelligence of Ember; Talk is the chat that answers anything about Ember and drafts launches, Desk at `/poly/desk` is her Polymarket desk with the busiest prediction markets, signals and her read; `/si` and `/metsumi`, her old addresses, lead here). The old addresses `/discover`, `/home`, `/hooks`, `/furnace` and `/rekt` redirect to the markets; `/developers/hooks` redirects to `/developers`.
- Your ecosystem: Portfolio `/portfolio` (holdings, coins created, creator fees paid, a link to the public payout page); Campfire `/forum` (the community forum: boards, threads, polls, profiles); Fee vault `/vault` (everything the platform wallet holds right now: the platform side of every fee in every pair token, plus anything parked for the next round).
- Resources: How it works `/how` (the lifecycle, the split drawn from live settings, the module table, referrals, add-ons, Council, trust); Meteora × Ember `/meteora` (volume, fees, payouts and Meteora protocol fees, with a Transparency tab); Developers `/developers` (the public API); Payout lookup `/w` ("Did I get paid?": paste any wallet, no connection needed; `/w/<wallet>` lists every reward it received, grouped by coin, in the token actually received); Council `/council`; Arena `/arena` (the Conviction coins' positions). On a tight row the trailing entries fold into a More menu.
- Also: the front door `/`; the fomode leaderboard `/fomo`; module statistics `/stats`; `/paid` and `/xmoney` (handle payouts); `/partners`; `/privacy`, `/terms`, `/contact`.
- The sidebar foot links Ember on X (@embercurve), "Get in touch" and the version. The mobile tab bar holds Markets, Cooking, Create, Stock pairs and Portfolio.

## The front door

- `/` is one screen with one way in, outside the app's frame (no header, no tabs). The wordmark is a bed of coals: it catches when the page opens, glows hotter where the pointer has just been, and flares when you go in (nothing moves under reduced motion).
- The page says what Ember is: "Coins whose fees go somewhere." and, under it, that Ember is a launchpad on Solana where every trade pays a small fee and each coin decides where it goes, chosen at launch and paid on chain every few minutes.
- **Enter Ember** (or the Enter key) opens the launchpad at `/markets`; a `?ref=` in the address is carried along. Beside it the page shows what coins on Ember have paid out so far and the latest thing a coin's fees did. Nothing on the page links anywhere but the app.
- Nothing is saved and no chain is chosen. A language toggle (English / 中文) sits at the top.

## The network card

- The network card at the bottom of the sidebar (top of the drawer on phones) shows the one network the site runs on: Solana · Meteora DBC → DAMM v2, with the API's state (Mainnet network, Connecting, Connection interrupted, Demo environment or API not configured). There is nothing to switch (it was the chain switch until ui.332).
- The pill in the header shows Solana and opens the network's explorer.
- Every coin, module and payout lives on Solana; a shared coin link always opens the coin.

## Header: language, theme, search and wallet

- The header carries a breadcrumb, the global search (the "/" key: coins by name, ticker or pair, stocks to pair with, or a pasted wallet address to open its payout page), the $EMBER price pill (links to the $EMBER page), the X sign-in button, the Council bell (proposals and votes), the language toggle (English / 中文, re-rendering the whole site), the light / dark theme switch and the wallet button.
- Connect a wallet: Phantom, Backpack, Solflare or any wallet that supports the Solana wallet standard; on Android the Mobile Wallet Adapter ("Wallet app on this phone"). On a phone the dialog offers "Open in Phantom / Backpack / Solflare", which reopens the page inside the wallet's browser.
- When the operator has enabled social sign-in, "Sign in with X" (or GitHub / Twitch) makes a wallet for the visitor with no wallet app.
- The platform never holds a user's keys or tokens; every launch and trade is signed in the user's wallet.

## $EMBER, the platform coin

- $EMBER is Ember's own coin (mint 5dvXTZ5qwgafnHtwu3Ls3QrWx1U4LQsFeCuJgkk4QEC6), pinned to the top of every list, its price in the header.
- Its own module is Buyback & burn: 80% of every fee claim on $EMBER buys it back and burns it (default), on a fast lane every 3 minutes once the pot is worth $1.
- Any holders coin, whatever its pair, can pay its holders in $EMBER (each round the holder share is swapped into $EMBER on Jupiter, so every payout is a buy), chosen at launch or by a Council vote.
- $EMBER is itself a pair: a coin paired with it runs Buyback & burn, collects its fees in $EMBER and never sells the $EMBER it holds.
- EMBER Booster swaps a coin's module side into $EMBER every 10 minutes and burns it.
- The platform wallet also burns $EMBER on a public schedule: one burn every 15 minutes, in sizes from 300 to 50,000+ that add up to a fixed total, generated once from a stored seed. The $EMBER page and the Meteora page show the burn total against the 1B supply.

## Council, in brief

- Modules are set once by the creator, but holders can change them at `/council` or from the coin page's Council card.
- The creator, or any holder with at least 0.5% of the supply, can propose a new module, a new holder share, a new creator (CTO), a pause or resume of the creator side, new links, or on a fomode coin a new trader, fees to the holders, or leaving fomode.
- Holders vote for 24 hours by signing a message (no gas); weight is the smaller of the balance when voting and when the vote closes; a proposal passes when wallets holding at least 10% of the circulating supply vote and yes wins by weight.
- The keeper switches the module at the next tick and records it in the ledger and the feed. One change per coin per 3 days; the tax never changes because it lives on chain. The Council chapter has the details.

## Keeper speed, claims and what "pending" means

- The keeper ticks every 5 minutes (default), visiting the coins that need work. A coin with no trade since its last visit and no round due is skipped without a fetch and is still revisited within 30 minutes (default).
- After a 1-hour grace from launch, it concentrates on coins at or above a $10,000 market cap (default `SOLANA_KEEPER_MIN_MCAP_USD`); graduated coins, the platform coin and any coin with money parked are always visited. Fees of a skipped coin stay accrued on chain and are claimed when it is next visited.
- A coin older than 3 days with under $500 of lifetime volume and under $10 parked is retired (defaults): off the market list, no more rounds; the token and its curve still trade on chain, and the coin page says so.
- Every keeper transaction carries a priority fee (default 100,000 micro-lamports, about 0.00002 SOL) and is re-broadcast every 4 seconds until it confirms, within a 90-second window. A claim whose confirmation timed out is parked and settled on the next run from the on-chain transaction, so a late-landing claim is routed exactly once and never twice.
- "Pending" on the module ticket is the module side already claimed and waiting for the next slot or for the pot floor; the floor gauge shows how far a small pot is from $10; "until the next payout" counts down to the next grid boundary.
- "The last round failed … the keeper retries every tick; nothing is lost, the pot keeps accumulating" and "No round for … the keeper retries every 5 minutes; the pot keeps accumulating" mean exactly that. A Gacha pack whose reveal did not answer in time is opened on the next visit.
- Under congestion a payout batch can take most of the confirmation window, and holder rounds with many wallets go out in several transactions.
- A creator can run their coin's round early with "Claim now" (a signed message, at least $1 pending); payouts land within a minute.

## Trust and verification

- Mint authority is revoked at creation and the supply is fixed at 1B. The launch transaction is signed by the creator's wallet; the platform never holds keys or tokens.
- Every claim, payout, burn, draw, airdrop and migration fee is written to the public ledger at `/api/solana/payouts` with its transaction signature. The same rows feed the coin page's Payouts tab, the wallet page (`/w/<wallet>`), the module statistics and the Transparency tab of `/meteora` (fees claimed, platform share, paid to creators, paid by modules, $EMBER bought and burned, per UTC day, plus the keeper wallet's live transactions).
- Recipients of the creator side are validated against the on-chain creator; platform and program addresses can never receive a creator-side payout, and every holder snapshot refuses program-derived addresses (pools, vaults).
- Lottery draws publish their seed (sha256 of a finalized blockhash, the pool and the round) so anyone can recompute the winners.
- The Fee vault page shows the platform wallet's balances live. The Developers page documents the read-only API that every page is built from.
