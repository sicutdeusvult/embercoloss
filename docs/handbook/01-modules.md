# Modules

## What a module is

Every Ember coin trades on a Meteora Dynamic Bonding Curve (and, after graduation, in a Meteora DAMM v2 pool) with a trading tax of 1%, 2% or 3% that the creator picks at launch. Meteora's program keeps 20% of that tax on-chain (`SOLANA_METEORA_TAX_PCT`, default 20); Ember claims the rest and divides it between the platform and the creator side. A module is the rule that says where the creator side goes. The creator picks one module at launch; the platform keeper then claims the fees and routes the creator side by that rule, round after round, on the curve and after graduation, with no action from the creator. A module never touches the coin's liquidity, which is locked, and never changes the tax, which is on-chain.

The product copy on the pages says "your 80%" for the creator side. That phrase is a placeholder: the site swaps the number for the live share the economics endpoint reports (the `shareBps` and `pctOfTax` per module served with `/api/solana/quotes` and `/api/solana/markets`). The real share a module routes is a share of what Ember claims and depends on the module family (see "Shares of the tax by module family"); it is not a fixed 80.

Each module has a cadence (the interval in minutes), a minimum pot (the round waits below it, so a payout is never mostly transaction fees) and, for holder-type modules, a recipient cap. The keeper runs rounds on a wall-clock grid (every 15 minutes: :00 :15 :30 :45; SuperLotto :00 and :30), at most once per slot, and the coin page counts down to the next slot. Every round is written to the public ledger with its transaction signatures. Pots are in the pair token (SOL, USDC, a tokenized stock, a pre-IPO share, $EMBER …), so almost every module pays in the pair token.

A "holder round" below always means: every 30 minutes (`SOLANA_HOLDERS_MINUTES`, default 30), once the pot is worth $10 (`SOLANA_HOLDERS_MIN_USD`), to the largest 2,000 wallets (`SOLANA_HOLDERS_MAX_RECIPIENTS`) holding at least 0.005% of the eligible supply, pro-rata by balance, in the pair token. The creator wallet, the platform wallet, Split recipients and program addresses (pool vaults) never count as holders.

## Shares of the tax by module family

These are the defaults; every one is operator-configurable and the economics endpoint is the authority for a running deployment.

- Meteora keeps 20% of the tax on-chain. Ember claims the other 80%. The base split, as shares of the whole tax: 20 Meteora · 32 creator side · 48 platform (`SOLANA_CREATOR_TAX_PCT` 32, `SOLANA_PLATFORM_TAX_PCT` 48).
- Keep it, Split and X Money (money to one person) route the standard creator share: 40% of what Ember claims, 32% of the tax (`SOLANA_CREATOR_SHARE_BPS`, 4000 bps). The platform keeps 60% of the claim.
- Community modules route the holder-module share: 60% of the claim, 48% of the tax (`SOLANA_HOLDER_MODULE_SHARE_BPS`, 6000 bps). The policy's list: Holder rewards, Buyback & burn, Dip Defender, Top Buyer Bounty, Deep Pool, LP Farm, Diamond Hands, Milestone Vault, Sister coin, Conviction, Predict, EMBER Booster, SuperLotto, Ghost, Veil, Paper Mill, Tollgate, Reflection, Turnstile, IPO Bell and Friends.
- Holder rewards and Top Buyer Bounty scale with the creator's pick: 100% to holders routes the full 60% of the claim, 50/50 routes 50%, a coin that keeps everything for the creator stays at 40%.
- Stock Basket has no creator side: 95% of the claim is the holders' pot and 5% the platform's (`SOLANA_BASKET_HOLDERS_BPS` 9500), 76% of the tax.
- Gacha: 95% of the claim buys packs (`SOLANA_GACHA_SHARE_BPS` 9500) and, by default, the platform's own 5% is added to the same pack pot instead of the treasury (`SOLANA_GACHA_PLATFORM_BOOST_PCT` 100), so 100% of the claim buys packs.
- fomode: 80% of the claim, 64% of the tax, to the FOMO trader (`SOLANA_FOMO_SHARE_BPS` 8000). Nothing to the creator.
- The platform coin $EMBER on Buyback & burn routes 80% of the claim (`SOLANA_FEATURED_SHARE_BPS` 8000).
- The Floor modules (Earnings Call, Roadshow, Price Target, Billboard), the Tessera modules (Mosaic, Relay, Pulse) and YOLO are not on the holder-module list of the policy as it stands, so the policy gives them the standard creator share (40% of the claim, 32% of the tax). What the economics endpoint reports for them is what the keeper routes.
- After graduation the platform's DAMM v2 position claims the fees; the module share is the same unless `SOLANA_MODULE_SHARE_GRADUATED_BPS` is set lower for graduated coins. Keep it, Split and X Money keep the creator share before and after.
- Dividend (a white-label module) is a fixed 3% fee: 50% buys the coin back and burns it, 17% to the deployer, 33% to the platform.

## keep — Keep it

- What it does: the creator side lands in the creator's wallet, in the pair token. The recipient is the on-chain creator of the pool, never a wallet typed later; if the creator wallet is the platform's own wallet nothing moves and the share is booked as "kept in place".
- Cadence: every 15 minutes (`SOLANA_MODULE_MINUTES`, default 15), once the round is worth $1.
- Share: the standard creator share, 40% of the claim.
- Panel: the countdown to the next payout, the pending amount, the number of rounds and the last payouts with their Solscan links.

## split — Split

- What it does: the creator side is forwarded to up to 5 recipients by weight. A recipient is a wallet address, an X handle (`@handle`), `github:username` or `twitch:username`; weights are normalised to exactly 100%; duplicates and platform or program addresses are refused.
- Cadence: every 15 minutes, from a $1 round.
- Handles: a handle that has signed in on Ember is paid to its linked wallet; one that has not is escrowed under its name, in the pair token, until the person signs in (ledger kind `xescrow`); /paid lists what waits.
- Share: the standard creator share.
- Panel: each recipient and its percentage; a handle not yet on Ember is marked "held until they sign in".

## holders — Holder rewards

- What it does: the creator picks how much of the module side goes to holders, pro-rata by balance; the rest goes to the creator wallet.
- Option: a slider from 10% to 100% in steps of 5 at launch (the server accepts 10% to 100%; the Council offers 25/50/75/100%). Default 100%.
- Cadence: a holder round (30 minutes, $10 floor, 2,000 wallets, 0.005% eligibility). The creator's own part is paid from $1 while the holders' part keeps accruing until it is worth $10. The platform coin $EMBER keeps its own 15-minute / $10 / 300-wallet cadence.
- Paid in: the pair token (default), $EMBER (see "Paying rewards in $EMBER") or converted to SOL ("Convert to SOL").
- Share: 40% to 60% of the claim, scaling with the holders' percentage.
- Small shares: a wallet with no token account for the pair token is paid, and its account created, the round its share reaches $0.75 (`SOLANA_ATA_CREATE_MIN_USD`); smaller shares accrue as owed.
- Panel: the eligible holders of the last round, how many were paid and how many accrue, the pot against the $10 floor, the countdown, the recent rounds.

## ghost — Ghost

- What it does: holder rewards nobody can trace. A Ghost round is a holder round at 100%, but a holder who "went ghost" at /ghost is paid at a fresh one-time address only they can find and spend; the chain never shows which wallet a reward went to. Holders who did not go ghost are paid as usual. Any pair works. Nothing to the creator.
- Going ghost: one signed message derives a spend key and a scan key in the browser; the resulting meta-address is registered with a second signature; leaving is another signature. The keys live in the tab's memory only.
- Paying a ghost: the keeper derives a one-time address from a fresh ephemeral key, pays it like any recipient, adds a memo and, for SPL rewards, a little SOL for the later sweep (`SOLANA_GHOST_DUST_LAMPORTS`, 2,500,000 lamports; SOL rewards need none). A public log carries the ephemeral key, the one-time address, the amount and the signature, never the wallet; no wallet page on Ember shows a ghost payout.
- Sweeping: the holder's browser scans the log, recognises its payouts and sweeps each to any destination; the one-time address pays its own fee, so a fresh wallet keeps the payout unlinkable.
- Cadence and share: a holder round; the holder-module share.
- Panel: how many wallets are ghosts right now, plus the holder-round figures.

## veil — Veil

- What it does: private mode. A Veil round is a holder round at 100%, but nothing is paid on the spot: each ghost holder's share is cut into equal notes, and every note is queued with its own random moment inside the next half hour and paid alone to a fresh one-time address, with the memo and the dust of a ghost payout. On chain: a stream of equal notes to addresses that appear once, at moments that belong to no round.
- Option: the note size, $5, $10 or $25, picked at launch (default $10). The remainder under one note stays on the holder's carry.
- Who is paid: only ghost holders; everyone else accrues (carry reason `not-ghost`) until they go ghost. Queued notes are booked as money owed, so no other module can spend them.
- Cadence and share: a holder round; the holder-module share. Nothing to the creator.
- Panel: the note size, how many notes are queued for how many holders, the ghost count.

## burn — Buyback & burn

- What it does: the creator side buys the coin back and burns it. On the curve the buy is a DBC swap from the platform wallet (chunked and halved when a big pot would overflow the curve; the remainder waits); after graduation a Jupiter swap; on an $EMBER pair the buy happens inside the coin's own pool so no $EMBER is ever sold. Everything bought is burned with an SPL burn; the ledger row carries the buy and the burn signatures.
- Cadence: every 5 minutes (`SOLANA_BURN_MINUTES`, default 5), once the pot is worth $10. The platform coin $EMBER burns every 3 minutes from $1 (`SOLANA_FEATURED_BURN_MINUTES`, `SOLANA_FEATURED_BURN_MIN_USD`), never swept or frozen.
- Share: the holder-module share (the platform coin: 80% of the claim).
- Panel: the tokens burned so far and that amount as a share of the 1,000,000,000 supply, the pot against the $10 floor, the countdown, the buy and burn links.

## dip — Dip Defender

- What it does: the creator side fills a war chest in the pair token. The keeper samples the price (at most every 4 minutes, from the market snapshot) and keeps a 24-hour log; when the price is the chosen percentage below its 24-hour high the whole chest buys the coin and burns it. The coin buys its own dip.
- Option: the trigger, 15%, 25% or 40% at launch (default 25%); a Council vote can set 10 to 50%.
- Idle release: a chest that never triggers is bought and burned anyway after 48 hours (`SOLANA_DIP_IDLE_HOURS`).
- Cadence: slots every 15 minutes, $10 floor.
- Share: the holder-module share.
- Panel: the dip gauge (24-hour high, price, drawdown against the trigger), the war chest, the dip buys so far, the tokens burned by the chest.

## bounty — Top Buyer Bounty

- What it does: the 3 biggest net buyers of the round (buys minus sells in the pair token since the previous round; the creator, the platform and Split wallets excluded) split the bounty 50 / 30 / 20, paid in the pair token. A volume engine.
- Option: the bounty's share of the module side, 10% to 100% (default 100%); the rest goes to the creator wallet.
- Cadence: every 15 minutes, once the pot is worth $10. A round with no net buyer carries the bounty into the next one.
- Share: 40% to 60% of the claim, scaling with the bounty share.
- Panel: a live leaderboard (the podium of net buys since the last round), the bounty of the current round; the ledger row keeps every winner with rank, net buys and signature.

## deep — Deep Pool

- What it does: the creator side becomes the coin's own liquidity. On the curve there is no pool yet, so the module pays holders (a holder round at 100%). After graduation each round splits 70 / 30 (fixed): 70% buys the coin with half of it and adds both sides to the platform's position on the coin's DAMM v2 pool (platform-owned depth; with `SOLANA_DEEP_LOCK` the added liquidity is permanently locked), and 30% funds the pool's Meteora reward slot (slot 0, the pair token), streamed to every liquidity provider over 7 days (`SOLANA_DEEP_REWARD_DAYS`).
- Limits: the module's own floor is $20 (`SOLANA_DEEP_MIN_USD`); an own-pool buy is halved until its quoted price impact is under 15% (`SOLANA_DEEP_MAX_IMPACT_PCT`); once fees make up 50% of the pool's depth, everything goes to rewards.
- The reward slot: Meteora requires the pool's creator to open it, with one signature from the Deep Pool card; until then every round goes to depth. If the platform holds no liquidity position on the pool, the round pays holders in the pair token and says why. On an $EMBER pair the module pays holders in $EMBER unless the in-pool zap is enabled.
- Share: the holder-module share.
- Panel (Deep Pool card): liquidity added by fees, the LP reward stream per day, the depth target, the pool's liquidity, the platform-owned share, the viewer's own position and a link to add liquidity on Meteora.

## lp — LP Farm

- What it does: the creator side goes to holders while the coin is on its curve (a holder round at 100%); after graduation it goes to the liquidity providers of the coin's DAMM v2 pool, pro-rata by liquidity, the platform's own positions excluded. If nobody else provides liquidity yet, the round pays holders.
- Cadence: every 30 minutes, once the pot is worth $10, before and after graduation.
- Share: the holder-module share.
- Panel: the pot, the countdown, the recent rounds (how many LPs were paid).

## diamond — Diamond Hands

- What it does: holder rewards that grow the longer a wallet holds. Weight = balance × a tenure multiplier: 1× on the first day, 1.5× after 24 hours, 2× after 3 days, 3× after 7 days. The clock runs per wallet; any drop in balance restarts it at 1×.
- Cadence: a holder round (30 minutes, $10, 2,000 wallets, 0.005%), paid in the pair token (or $EMBER).
- Share: the holder-module share.
- Panel: the multiplier ladder and how many wallets have an active streak.

## vault — Milestone Vault

- What it does: fees are escrowed and released to holders only when the coin hits market-cap milestones. At each milestone the vault pays 1 / (remaining milestones) of what it holds as a holder round at 100%; the last milestone empties it.
- Options: the milestones are multiples of the graduation cap, default 2×, 5×, 10× (up to 5 multiples above 1 and at most 1000; the graduation cap is the one chosen at launch, $35,000 when none is recorded); the deadline is 7 to 365 days from the launch, default 30.
- Cadence: checked every 5 minutes from $1.
- Deadline: if it passes with fees still in the vault, the module stops and records that the Council decides whether to pay out, burn or extend. The Council's proposal types have no vault-specific vote, so the decision takes a module change.
- Share: the holder-module share.
- Panel: the milestone steps (hit, next), the market cap now and the way to the next step, the amount released so far, the deadline.

## sister — Sister coin

- What it does: the whole module side goes to the holders of another Ember coin, the sister picked at launch (a coin cannot be its own sister). A bigger community adopts the launch, or the coin rewards the one it grew out of.
- Cadence: a holder round on the sister coin's holder list (30 minutes, $10, 2,000 wallets, 0.005%), paid in this coin's pair token or converted to SOL.
- Share: the holder-module share.
- Panel: like Holder rewards.

## perp — Conviction

- Availability: open only when the operator enables it (`EMBER_PERP_ENABLED`); otherwise "soon". Until `EMBER_PERP_LIVE` positions are simulated at live marks ("paper") and the real quote stays parked for the coin.
- What it does: fees take a position. The conviction share of the module side is swapped to USDC and pushed into the coin's own venue account (one derived wallet per coin) as collateral for a leveraged long or short; the rest is paid as a normal holder round on a side pot.
- Options: the market (Jupiter Perps: SOL, ETH or wBTC against the JLP pool at the oracle price; Phoenix when `EMBER_PERP_VENUE` says so), the side, the leverage tier (2× · 3× · 5×, `EMBER_PERP_TIERS`), the conviction share (50% to 100%, default 70%), the harvest style and the profit split.
- Policy: the position opens once $20 of collateral has accrued (`EMBER_PERP_OPEN_USD`), $50 after a liquidation; a healthy position is topped up as collateral and size, an underwater one as collateral only; at most $1,000 of new notional per tick.
- Harvest: every time unrealized profit rises 25% of collateral above the high-water mark, 20% of the position is closed (`standard`; `steady` skims at +15% and closes 35%, `degen` at +60% and closes 10%). Realized profit is split 50% to the holder pot, 30% to buy and burn the coin, 20% to buy and burn $EMBER (`standard`; `holders` 80/10/10, `burner` 20/60/20).
- Liquidations: the venue may liquidate; the keeper records it and reopens after $50 of fresh collateral; three liquidations in 30 days put the coin back on Holder rewards.
- Cadence: every 5 minutes from $1. Share: the holder-module share.
- Council: The Flip turns the side (3-day cooldown); a coin can leave Conviction but not enter it; while real money sits on the venue a module change is refused by default (`EMBER_PERP_UNWIND` block / manage / close).
- Panel (Conviction card): side, market and leverage, unrealized PnL, collateral, notional, entry and mark, the liquidation price, the next take-profit, profit sent to holders and burned, liquidations, the coin's venue wallet and the history. /arena ranks every Conviction coin.

## predict — Predict

- Availability: open when the server has a Jupiter Prediction API key (`EMBER_PREDICT_API_KEY`, or `EMBER_PREDICT_ENABLED`); otherwise "soon". Paper mode until `EMBER_PREDICT_LIVE`.
- What it does: fees that bet on the world. Each round the module side is split: half pays the holders at once (a holder round on the side pot) and half is the stake. Holders vote with a signed message, no gas, on any open Jupiter prediction market and a side (YES or NO); then Ember buys the contracts from the coin's own prediction wallet. The position is sold at half its cost (stop) or at +80% (take-profit), otherwise held to settlement where every right contract pays $1. Whatever comes back joins the holder pot: 100% to the holders, nothing to the creator or the platform. Nobody voted: the stake waits for the next hour.
- Cadence: every hour (`EMBER_PREDICT_ROUND_MINUTES`, 60), the vote open for the first 45 minutes (`EMBER_PREDICT_VOTE_MINUTES`); $10 round floor.
- Numbers: stake share 50% (`EMBER_PREDICT_STAKE_BPS`; `timid` 0.6×, `degen` 1.4×, within 10% to 90%); $5 minimum order; $500 at most per hour (`EMBER_PREDICT_MAX_STAKE_USD`; `timid` 0.5×, `degen` 3×; the rest waits); a market must stay open at least 10 more minutes and resolve within 7 days.
- Options: appetite (timid / standard / degen), the oracle shaping vote weights (balance, √balance, or the fifty largest holders only), streak fire (+25% stake ceiling per straight win, up to 2×; a loss puts it out). The holders pick the market every hour; the creator picks nothing else.
- Fixed at launch: a Predict coin stays on Predict (the Council can change the creator, the links, or pause it).
- Share: the holder-module share.
- Panel: a Predict tab on the coin page with the vote grid (one card per event, YES/NO prices, the live tally), the open positions and the prize history.

## booster — EMBER Booster

- What it does: the module side buys $EMBER on Jupiter and burns it, whatever the pair. Every trade of the coin makes $EMBER scarcer.
- Cadence: every 10 minutes (`SOLANA_BOOSTER_MINUTES`), once the round is worth $5 (`SOLANA_BOOSTER_MIN_USD`); smaller rounds wait.
- Share: the holder-module share.
- Panel: the $EMBER burned by the coin and its rounds.

## lotto — SuperLotto

- What it does: the whole module side fills a pot. Each round a share rolls into the coin's Daily Jackpot and the rest is split equally among 10 winners (`SOLANA_LOTTO_WINNERS`) drawn from up to 5,000 of the largest holders (the creator, the platform and program addresses excluded).
- The draw: seeded by sha256(finalized blockhash ‖ pool ‖ round); anyone can replay it from the published inputs. The ledger row keeps the blockhash, the seed, the participants, the ticket total and every winner with its tickets and signature.
- Options: tickets `sqrt` (⌊√balance⌋+1, default), `linear` (one per token) or `flat` (one per wallet); the jackpot share 10/20/30/40/50% of every round (default 20%, `SOLANA_JACKPOT_BPS`); the jackpot's UTC draw hour (default 00:00, `SOLANA_JACKPOT_UTC_HOUR`); rollover odds of 0, 25 or 50% that a day's draw does not happen and the pot carries into tomorrow, decided by the same kind of blockhash seed; prizes in the pair token or converted to SOL.
- Daily Jackpot: drawn once a day at the coin's hour, one winner with the same draw, when it holds at least $1; a day the keeper wallet is short of the pair token is not burned, the next tick pays.
- Cadence: every 30 minutes (`SOLANA_LOTTO_MINUTES`), once the pot is worth $10. Requires the 3% tax, fixed on-chain at launch; the Council can switch a coin into SuperLotto only when its tax is 3%.
- Share: the holder-module share.
- Panel: the pot against the $10 floor, the countdown to the draw, the Daily Jackpot block (pot, share, draw hour, ticket model, rollover, last winner, a failed try and why), the last round's winners with links and the seeding block.

## fomo — fomode

- What it does: nothing to the creator. 80% of what Ember claims (`SOLANA_FOMO_SHARE_BPS`; 64% of the tax) goes to one trader on the FOMO leaderboard (fomo.family), picked by X handle at launch. The wallet is never typed: it is the one fomo.family publishes for the handle, resolved by the server and pinned on the launch record. At graduation 10% of the supply is airdropped to the same wallet.
- Fixed: 2% tax, $40,000 graduation.
- Cadence: every 15 minutes from $1, on the curve and after graduation.
- Flame: the trader gets 50% or 60% of the supply at graduation instead of 10%, and every fee goes to the holders pro-rata every 15 minutes (a holder round at 100%); nothing to the trader or the creator.
- Availability: the operator can pause new fomode launches (`SOLANA_FOMO_PAUSED`); coins already launched keep paying.
- Council: the holders can change the trader (the new wallet is read from the directory when the vote closes), send the fees to the holders or back to the trader, or leave fomode for any module; leaving sends the graduation airdrop to the holders instead of the trader.
- Panel: the trader's handle and wallet and what it has been paid, plus the usual pot and rounds.

## xmoney — X Money

- Availability: open when the PayBox rail is configured (`PAYBOX_API_KEY`, or forced with `XMONEY_ENABLED`); otherwise "soon".
- What it does: name any X handle; the module side is swapped to USDC and booked to that person in dollars, net of the platform's cut. At milestones the keeper sends the whole unpaid balance on-chain to the wallet MoonPay's PayBox links to that X account, the transaction being the public receipt.
- Numbers: the cut is 30% (`XMONEY_CUT_BPS` 3000; a coin marked charity keeps it at 10%), 70% is the handle's; the standard milestone ladder is $5, $10, $20, $50, $100, $250, $500, $1,000 and then every $1,000; `fast` starts at $2 and `whale` at $100 (the first coin to book a handle sets its speed); an unclaimed send returns after 14 days (`XMONEY_EXPIRY_DAYS`).
- Claiming: a handle not on PayBox yet keeps its money booked under its name until it opens PayBox, connects X and turns on "Let people pay me"; a handle that opts out sends its coins' fees to the Ember treasury.
- Options: up to three handles sharing one coin with percentages adding up to 100; the speed; the charity flag.
- Cadence: every 15 minutes from $1. Share: the standard creator share (money to a person).
- Council: a vote can name a new handle; what is booked stays with the old one, new rounds pay the new one.
- Panel (X Money card): the handle, what is booked, unpaid and paid, the next milestone and the receipts; /paid lists every handle Ember pays.

## gacha — Gacha

- What it does: nothing to the creator. The pot buys Jupiter Gacha packs from Collector Crypt's machines (Pokémon, Dragon Ball, One Piece, Sport, Riftbound slabs and vaulted watches, real graded items tokenized on Solana). One holder is drawn per pack with the SuperLotto draw (tickets ⌊√balance⌋+1, seed published) and Collector Crypt sends the card straight to the winner's wallet: Ember never holds a card.
- Options: one machine code (for example `pokemon_50`) or "the roll" (`mix`: every open machine; the round's blockhash picks the packs with weight 1/√price, and a pot that covers the priciest machine buys one of those first); Turbo on or off (a Common pull is sold back on the spot and the USDC returns to the pot).
- Cadence: every 15 minutes (`SOLANA_GACHA_MINUTES`, floor 5); as many packs as the pot affords, up to 10 per round (`SOLANA_GACHA_MAX_PACKS_PER_ROUND`); the floor of a round is one pack, at least $10 (`SOLANA_GACHA_MIN_USD`).
- Money: the pot is swapped to USDC only for what the packs cost; USDC the coin holds is an obligation the treasury never touches; a pack whose reveal did not answer is opened on the next visit and refunded after Collector Crypt's deadline. Purchases are real only when `SOLANA_GACHA_LIVE` is on; otherwise rounds run "paper" and say what they would buy.
- The winner: sees the card at jup.ag/gacha with that wallet connected; keep it, sell it back within 3 days at the pack's buyback rate, or ship it home. Pack odds are Collector Crypt's; most pulls are worth less than the pack.
- Share: 95% of the claim plus the platform's boost (100% of the claim by default).
- Council: cannot switch a coin into Gacha (a switch needs a machine pick); can switch away.
- Panel (Gacha card): the pot against one pack, the countdown, packs opened and spent, the net cost against the insured value delivered, the cards pulled (rarity, grade, certificate, winner) and every round pack by pack with the buy, send, card and NFT links and the draw's seed.

## basket — Stock Basket

- What it does: SOL or USDC pairs only, nothing to the creator. The pot buys one equal slice of each asset of the basket picked at launch and the bought assets are booked to every wallet holding 100,000 or more of the coin (`SOLANA_BASKET_MIN_HOLD`; 99,999 is not eligible), by balance.
- The basket: up to 25 tokenized stocks (xStocks by default, `SOLANA_BASKET_PROVIDERS`) plus up to 5 extras (ZEC, MET, JUP, HYPE, INJ), 30 at most. An asset with no Jupiter route takes no slice until it routes again.
- Cadence: every hour (`SOLANA_BASKET_MINUTES`), once the pot is worth $10 and at least $1 per asset (`SOLANA_BASKET_MIN_USD`, `SOLANA_BASKET_MIN_PER_ASSET_USD`; a 30-asset basket waits for $30). The largest 2,000 eligible wallets (`SOLANA_BASKET_MAX_RECIPIENTS`).
- Delivery: pushed automatically when the wallet already has a token account for the stock and the share is worth $1 (`SOLANA_BASKET_PUSH_MIN_USD`); pushed with the account created by the platform from $5 (`SOLANA_BASKET_ATA_MIN_USD`); or claimed from the coin page any time once the pile is worth $2 (`SOLANA_BASKET_CLAIM_MIN_USD`; the holder pays about 0.002 SOL of refundable rent per new account, the platform pays the network fee). Booked shares stack round after round and never expire.
- Bonus: Ember adds 25% on top of every round from its own wallet (`SOLANA_BASKET_BONUS_PCT`, capped at $250 per round and $2,000 per day), never from a pot or from anything owed.
- Share: 95% of the claim (76% of the tax); the platform keeps 5%.
- Council: a vote can bring a SOL or USDC coin into Stock Basket with a picked basket, and a basket coin can vote its basket changed.
- Panel (basket card): the pot against the floor, bought all-time, delivered and held, every asset with its price, the viewer's booked shares and a claim button, the last rounds with every buy and push transaction.

## window — Discount Window

- What it does: a Stock Basket that buys a stock only at or under par. SOL or USDC pairs only, nothing to the creator. Every hour the pot is cut into one slice per stock of the basket, and a stock is bought only when its whole cost against the real share (the gap between the pool's price and the share, plus the slice's own price impact) is within the cap picked at launch. The bought stocks are booked to every wallet holding 100,000 or more of the coin, by balance, exactly as in the Stock Basket.
- The cap, picked at launch: 0.50% or 0.25% under the share, par, 0.25% over (the default), 0.50% over or 1.00% over. The sessions, picked at launch: the US regular session only (the default), also pre-market and after hours, or any hour.
- A closed window: the stock is skipped and its slice is not spent on another stock. It stays in the pot, and the next round cuts the whole pot again. Over time the pot goes to the stocks that trade at or under their shares.
- The buy: one attempt per stock. Jupiter's quote for the slice has to fill within the cap against the share, and the swap's slippage is the room left under the cap (at most 0.5% by default, `EMBER_WINDOW_SLIPPAGE_BPS`). The basket's wider swap is never used for a window coin.
- The basket: tokenized stocks that Parity carries and the Stock Basket can buy, 25 at most. A token Parity does not carry has no share to be measured against and is refused at launch.
- It fails closed: without a Coingecko key on the server, with a desk that cannot be read, a stale or missing share price, an unknown share multiplier, a session that is not allowed, thin or disagreeing pools, a stock whose price comes from a pool the desk does not count, or a quote over the cap, nothing is bought and the pot is carried.
- Depth: before a round is judged the desk counts every pool of each stock in the basket (pools against SOL or a dollar stablecoin, with a trade in the last day), so the slice's price impact and the spread between pools are those of the whole market for that stock.
- The log: every round publishes, per stock, the gap, the slice's impact, whether the window was open and why not, and for every buy what the wallet really paid against the share with its transaction.
- Cadence, floors, delivery, claims and Ember's top-up are the Stock Basket's. Share: 95% of the claim (76% of the tax).
- Where it runs: only where the operator has switched it on (`EMBER_WINDOW=1`) and the server reads Parity; until then the studio shows it locked and says why.
- Council: launch-only. A vote cannot put a window on a basket or take it off; a vote that changes a window coin's basket is held to stocks Parity carries.
- Panel: the Discount Window card on the coin page (the cap, what a round would decide this minute, the last round with its fills, the rounds before it), beside the basket card with the pot and the claims.

## tollgate — Tollgate

- The Toll family (Meteora DBC 0.2.2): the coin itself carries a Token-2022 transfer fee, the toll, withheld in the coin on every transfer on every venue (the curve, the DAMM v2 pool, Jupiter, Raydium, a wallet send), forever. The creator picks 1%, 2%, 3%, 4%, 5% or 10% at launch (default 2%); the fee authority is revoked at graduation, so it never changes.
- What Tollgate does: every 15 minutes (`SOLANA_TOLL_MINUTES`) the keeper harvests the withheld toll (up to 4,000 accounts a round, largest first, `SOLANA_TOLL_MAX_ACCOUNTS`) and burns it. The pool-fee side (the creator share of the trading fee, in the pair token) runs the twin module, Buyback & burn: every 5 minutes from $10, the coin bought back and burned. Supply only ever shrinks, long after graduation.
- Fixed at launch: a toll coin keeps its module; the Council can change its creator, its links or pause it.
- Share: the holder-module share.
- Panel: a toll block with the toll percentage, when it collects next, what was burned from the toll, what was harvested, the rounds and what waits in the pot, plus the Buyback & burn figures.

## reflection — Reflection

- What it does: the toll flows to the holders. The coin carries the 1 to 10% transfer fee; every 15 minutes the keeper collects it and sends it to every holder pro-rata, in the coin itself: hold, and the supply flows to you from every trade anyone makes, anywhere.
- Numbers: the toll pot waits below $5 (`SOLANA_TOLL_HOLDERS_MIN_USD`); at most 2,000 recipients (`SOLANA_TOLL_MAX_RECIPIENTS`).
- The pool-fee side: a holder round at 100% in the pair token (30 minutes, $10, 2,000 wallets).
- Fixed at launch. Share: the holder-module share.
- Panel: the toll block with what was reflected to holders, the last round's recipients and the pot.

## turnstile — Turnstile

- What it does: every transfer pays the toll, one holder takes the pot. The coin carries the 1 to 10% transfer fee; every 15 minutes the keeper collects it and, once the toll pot is worth $5 (`SOLANA_TOLL_LOTTO_MIN_USD`), one holder wins all of it, drawn with weight ⌊√balance⌋+1 from a finalized blockhash.
- The pool-fee side: the SuperLotto on top, ten winners every 30 minutes and the Daily Jackpot (the creator can pick the jackpot share). 3% tax.
- Fixed at launch. Share: the holder-module share.
- Panel: the toll block with the last pot and its winner, plus the SuperLotto figures.

## ipobell — IPO Bell

- Pairs: pre-IPO pairs only (a PreStocks or Tessera share: OpenAI, Anthropic, Anduril, Neuralink and the others on the Pre-IPO tab).
- What it does: hold the meme, earn the pre-IPO stock. Every fee of the day waits in the pre-IPO share and at the 4 pm New York closing bell (16:00 America/New_York, Monday to Friday) the whole pot is paid to every holder pro-rata, in the share: one dividend a day, weekend fees ride into Monday. Nothing to the creator.
- Numbers: a holder round at 100% on the bell's clock: $10 floor, the largest 2,000 wallets with at least 0.005%.
- Fixed at launch (the Council can change the creator, the links, or pause it). Share: the holder-module share.
- Panel: the closing-bell countdown (and whether New York's session is open), the pot and the holders paid.

## earnings — Earnings Call

- The Floor: four social modules on PreStocks pairs only, paid once a day at the New York close in the pre-IPO share to the people who did something for the coin that day. Every input is checkable: Campfire posts and votes come from signed-in wallets, referrals are Meteora's on-chain attribution, the oracle is prestocks.com's public feed, holdings are the chain. Shared numbers: eligible holders hold at least 0.005% of the supply, at most 300 recipients a close (`FLOOR_MAX_RECIPIENTS`), the pot waits below $10 (`FLOOR_MIN_USD`), and after 3 silent closes with nobody to pay the pot goes to every holder by balance, so money is never stranded. The day runs from the previous close to this close, so weekend activity counts for Monday. Nothing to the creator; fixed at launch.
- What Earnings Call does: talk to earn. The day's pot goes to the holders who posted or commented with the coin's cashtag ($SYMBOL) in Campfire that day, weighted by holdings × heat.
- Heat: holder-weighted. A vote counts by the voter's bag over the average eligible bag, capped at 3 average bags; an author's own vote does not count; heat 10 doubles a speaker's weight and nothing beyond.
- Option: speakers take 100% (default) or 70%, the other 30% going to every eligible holder by balance.
- Panel (Floor ticket): the closing bell, the pot, who is talking today with their votes, the last close's speakers and what each earned, the silent-close count and the totals.

## roadshow — Roadshow

- What it does: share to earn. Every wallet has a referral link to the coin; Meteora pays it 4% of the tax on every buy it brings, instantly, on-chain. At the New York close the whole fee side of the day is split among the day's referrers too, in the pre-IPO share.
- Option: by the buy volume their links brought (default) or by the new wallets they brought. Excluded wallets never earn; at most 300 referrers a close.
- Empty day: no referred buy, the pot carries; after 3 silent closes it goes to every holder by balance.
- Panel: today's referrers, the volume referred and the new wallets, the last close.

## target — Price Target

- What it does: call the close. Every holder makes one call a day (it can be changed; the latest counts) on the pre-IPO share's price at the next 4 pm New York close, placed from the coin page through the Campfire sign-in (one signature, no transaction). The oracle is prestocks.com's own feed for the share (Jupiter's price if the feed is down). Only eligible holders' calls count.
- Option: the closest call, the closest 3 (default) or the closest 10% of callers split the day's fee side by holdings, in the share; ties go to the earlier call.
- Empty day: no oracle price or no eligible call, the pot carries.
- Panel: the call box, today's calls (count, median, low and high), the last close's price and winners with how far off they were.

## billboard — Billboard

- What it does: ads. At the New York close a share of the day's fees buys the coin's placement: a seat on the Billboard, the strip at the top of the Markets page (`GET /api/solana/billboard`, rotated among the Billboard coins of the last day in proportion to what each spent) and a post from the @embercurve account (`FLOOR_X_POST`). That money runs through the EMBER Booster on a side pot, so it becomes $EMBER and burns. The rest pays the three most-heated Campfire posts about the coin that day, 50 / 30 / 20, to whoever wrote them (holders or not: the heat has to come from holders), one prize per author.
- Option: the placement budget, 25%, 50% (default) or 75% of the pot.
- Empty day: no heated post, the posters' part carries; the placement budget still runs.
- Panel: the placement budget, today's posts with their votes, the $EMBER burned so far, the last close's paid posts and the countdown to the next close.

## mosaic — Mosaic

- Tessera: three modules on Tessera pairs only (T-SpaceX, T-Kalshi, T-OpenAI), paid once a day at the New York close in the pre-IPO share, on the Floor's rails: the same $10 floor, 300-recipient cap, 0.005% eligibility and 3 silent closes before the pot goes to every holder by balance. Nothing to the creator; fixed at launch.
- What Mosaic does: every tile counts. The day's pot is paid in three tiles: the holders by balance; the day's net buyers by what they added (one wallet takes at most a quarter of that tile, the excess flows to the other traders); the newcomers who bought for the first time and still hold at the close, equally. An empty tile folds into the holders' tile, so the pot always pays when anyone holds.
- Option: the split, balanced (50 / 35 / 15, default), holders first (70 / 20 / 10) or traders first (30 / 50 / 20).
- Panel (Tessera ticket): the split, today's net buyers and newcomers, the volume traded, the last close's three tiles.

## relay — Relay

- What it does: keep the baton moving. A relay is a reply chain in Campfire about the coin ($SYMBOL): a post, a reply, a reply to the reply, each leg a different holder (a wallet replying to itself or already in the relay adds no leg; a non-holder's reply keeps the thread going without a leg). At the close the day's fees are paid to the runners by the longest relay each one ran: a four-leg relay pays its runners twice a two-leg one.
- Option: the minimum legs a relay needs to count, 2 (default) or 3. Nobody relayed, the pot carries.
- Holdings: weighed at the close; a runner under 0.005% is skipped and the relay goes on around them.
- Panel: the longest relay of the day with its chain of runners and who holds the baton, the last close.

## pulse — Pulse

- What it does: show up every day. One post or comment about the coin in Campfire per trading day keeps a holder's pulse; a trading day without one resets the streak (weekends do not break it). At the close the day's fees are paid to the holders who pulsed, by streak length: the 14th day pays fourteen times the first.
- Option: the streak cap, 7, 14 (default) or 30 days. Nobody pulsed, the pot carries and every streak resets.
- Panel: the streak cap, who pulsed today, the viewer's own pulse and streak, the streak board, the last close.

## yolo — YOLO

- Availability: open only after the operator enables it and a live rehearsal has passed (`YOLO_ENABLED`); otherwise "soon". SOL, USDC or JupUSD pairs only.
- What it does: the fees trade on YOLO, Jupiter's 500× to 1,000× venue on Solana, against the House, from the coin's own wallet (derived from the platform key and shown on the coin page), with JupUSD as collateral and payout. The pot becomes JupUSD and moves to the coin's wallet; a round opens from the bank by the coin's stance; a bust ends the round and the next one opens at once; a take-profit and a stop-loss, watched every 20 seconds, close it early because the venue has neither. Every win is paid by the House in JupUSD; every loss stays with the House.
- Options: the market (SOL, BTC or ETH), the stance (coin flip, momentum, or a hedge of both sides), the leverage (500 to 1,000×, default 1,000×), the deploy (25%, 50% (default) or 100% of the bank a round), wins to the holders in JupUSD (default) or compounding into the bank, the take-profit (0, 50, 100 (default), 200 or 400% of collateral), the stop (none by default, or −50%).
- Cadence: every hour (`YOLO_INTERVAL_MIN`, 60); the pot moves from $5; profit for the holders waits below $5.
- Share: the policy gives YOLO the standard creator share (see the shares section).
- Panel (YOLO ticket): the live mark, the bust band, the entry, the take-profit and stop lines, the PnL, the coin's wallet and the rounds so far.

## friends — Friends

- Availability: open when the Friends vault program is configured (`FRIENDS_PROGRAM_ID`); otherwise "soon".
- What it does: a coin paired with a pixel collection, every pixel on chain. The creator describes the collection in the studio and the agent draws it (a palette, 2 to 8 trait layers, rarities, 10 to 2,000 Friends, default 666). At launch the collection mints into the vault's escrow in the open, the art is sealed on chain, and every Friend becomes the deed to a fixed slice of the supply: stake that many coins (plus the toll) for a random Friend, hand one back for its coins, reroll for another. Friends trade on Tensor and Magic Eden like any NFT with a 4% royalty.
- The toll: the coin is a toll coin at 4%, always; the toll on every transfer, on every venue, goes to the holders in the coin or burns (the creator's pick, default holders).
- The pool-fee side: a holder round at 100% (30 minutes, $10, 2,000 wallets). Share: the holder-module share.
- Panel (Friends ticket): the build stages, the collection, the unit per Friend, the shelf and the viewer's Friends.

## paper — Paper Mill

- Availability: open only after the operator enables it and a rehearsal has passed (`PAPER_ENABLED`); otherwise "soon". SOL or USDC pairs only.
- What it does: the fees trade on Papertrade, 1000× synthetic BTC and ETH perps on Hyperliquid's chain, from the coin's own account (named `ember.SYMBOL` on the venue's leaderboard). The pot becomes USDC and is bridged to the account; a round opens from the balance by stance; a loss mints $PAPER, the venue's token, which the coin stakes at once and never unstakes: staked $PAPER earns a share of every fee the whole venue collects, in USDC. The trading leg loses on average by the venue's design; the product is the staked $PAPER the fees buy.
- Options: the market (BTC or ETH), the stance (coin flip, momentum or a hedge), the leverage (100×, 500× (default) or 1,000×), the deploy (25%, 50% (default) or 100%), the dividends to the holders (default) or compounding, wins kept in the account (default) or paid out, the take-profit (0, 50, 100 (default), 200 or 400% of the margin).
- Cadence and floors: every hour (`PAPER_INTERVAL_MIN`, 60); the pot moves from $5; a bridge waits below $25 (`PAPER_BRIDGE_MIN_USD`); dividends back on Solana wait below $5 before a holder round.
- The tap: with `PAPER_CLAIM_USDC` off (the default) the staking rewards accumulate on the venue and nothing is claimed or bridged home; on, they are claimed, bridged home and paid to the holders every hour.
- Share: the holder-module share.
- Panel: the open position, the account balance, the rounds won and lost, the take-profit, the $PAPER staked, the dividends and what was paid to holders, the account address with explorer links; /stats aggregates every Paper Mill coin.

## wall — The Wall

- Availability: open only when the operator has switched the DLMM Pro modules on (`EMBER_DLMM_PRO=1`); otherwise "soon". Any pair except $EMBER. Launched, never voted in.
- What it does: the creator side is turned into SOL and stands as limit bids under the price on the coin's own Meteora DLMM Pro pool (the coin against SOL, 0.5% fee taken in SOL, created by the keeper on the coin's first round): each round's fees on up to 12 bids, about 1% apart, the highest 1 to 2% under the price. A seller who reaches a bid is filled at that bid's exact price in their own transaction. The keeper burns what the wall bought, puts what is left back on the same ticks, and adds the new fees; what a wall bought is collected once it is worth 0.002 SOL, with the next new fees, or after six hours.
- A bid never moves up: SOL that stands as a bid at a price stays at that price until somebody sells into it. A wall that followed the price could be lifted by whoever pushes the price for an hour, sold into above the fair price, and put back to be sold into again. So as a coin climbs, its older bids become a floor beneath it; when it falls, they buy. One order holds 25 ticks: when the bids need more, the two closest are merged into the lower one, the deepest pair first.
- And a bid is not put back lower: a wall is down for a moment whenever it bought or takes new fees in, and anybody can move the price of a pool with no bids in it. Before a wall goes back the keeper brings the pool's price back up to its highest bid; coins left for sale on the way, at or under a bid's price, are bought with the money of the bids above them; and when that is not possible in one round the wall waits (the card and `npm run pro:status` say so) rather than stand lower.
- The price rule: new bids stand under the lowest price of the last 45 minutes, never under the price of the moment, and never more than 25% above what the previous round acted on. A coin's first round waits until its price has been watched for the whole 45 minutes without a gap. Money that has to wait is not placed above the lowest price a round acted on while it waited.
- Offers under the market: when somebody's offers or liquidity stand on the pool under the price the round acts on, the new fees buy those first, at their price, and what they buy is burned.
- Cadence and floors: every 15 minutes; the pot is turned into SOL from $10; a wall needs 0.03 SOL.
- Share: the holder-module share. Nothing to the creator.
- Panel: the bids with their prices, the SOL standing, the coins bought and burned, the last steps with their transactions, and a "Sell into the wall" quote. Guide: docs/dlmm-pro.md.

## bedrock — Bedrock

- Availability: as The Wall.
- What it does: each round the creator side is added as SOL to the band just under the price (about 10% wide) on the coin's Meteora DLMM Pro pool and locked permanently by the program: no wallet, Ember's included, can withdraw it. It buys every dip that reaches it and sells again on the way back up; the trading fees it earns are locked under the price again. Nothing is locked while the pool's own price lags the price the round acts on: what is locked can never be moved. Coins somebody left for sale on the pool under the market are bought with the bedrock's money first, at their price, and burned.
- Cadence and floors: every 15 minutes; the pot is turned into SOL from $10; a deposit needs 0.02 SOL. The same price rule as The Wall.
- Share: the holder-module share. Nothing to the creator.
- Panel: the locked bands with what each holds, the SOL locked, the fees earned.

## farm — Farm

- Availability: as The Wall. If somebody else created the coin's Pro pool first, its reward slot is theirs and the coin pays its holders instead.
- What it does: the creator side is streamed in SOL, 24 hours at a time, by Meteora's program, to whoever provides liquidity in range on the coin's Meteora DLMM Pro pool, by liquidity, second by second. What a day emits while nobody is in range comes back and joins the next day.
- How big a day is: no liquidity in range, no day. A day pays at most a tenth of what the counted liquidity holds in the price's own tick (about 1% a day for a position 10% wide each side). A first day is 0.05 SOL at most; the next is sized on the liquidity the pool's own reward counter says was there over the day, and a day taken by liquidity that left pauses first days (one day, then two, up to 32).
- For holders: on the coin page, open a position around the price (5, 10 or 25% each side; the coin and SOL in the ratio the price dictates; one transaction; about 0.014 SOL for its accounts, returned when it is closed), collect the stream and the trading fees at any time, close it and take everything back. A position is only built while the pool's price is within 2% of the coin's market price; otherwise the card shows both and says why.
- Cadence and floors: every 15 minutes; a day needs 0.01 SOL.
- Share: the holder-module share. Nothing to the creator.

## citadel — Citadel

- Availability: as The Wall.
- What it does: all three on one pool: half the creator side as The Wall, three tenths as Bedrock, a fifth as the Farm. On a pool whose reward slot is somebody else's, the farm's fifth joins the wall.
- Share: the holder-module share. Nothing to the creator.

## dividend and reserve — white-label modules

Two opt-in modules exist for white-label deployments only: they appear where `SOLANA_MODES_ALLOWED` names them, and Ember itself never lists, launches or routes them.

- Dividend: a fixed 3% fee; half of it buys the coin back and burns it, 17% goes to the deployer, 33% to the platform, on the Buyback & burn clock from $10.
- Reserve: fees buy up to five tokenized stocks into a reserve (one equal slice per asset, a $10 floor, every 15 minutes); the creator picks how much of the module side goes into it; holders burn their coins to redeem their share of the reserve at any time.

## Picking a module

The module is chosen in the launch studio with the pair and the tax, and the studio only offers what the deployment lists (`SOLANA_MODES_ALLOWED` can narrow the table). Modules marked "soon" are not open for launches on that server.

Choices tied together:

- SuperLotto and Turnstile need the 3% tax; fomode fixes the 2% tax and the $40,000 graduation.
- Stock Basket runs on SOL or USDC pairs; YOLO on SOL, USDC or JupUSD; Paper Mill on SOL or USDC; IPO Bell on a pre-IPO pair; the Floor on PreStocks pairs; Tessera on Tessera pairs.
- A coin paired with $EMBER launches on Buyback & burn only: the fees buy the coin back inside its own pool, so $EMBER is never sold.

Set once, runs forever, except by the Council: the holders of a coin can change its module by vote, on the record, from the Council card on the coin page (/t/:pool) or from /council.

- Votable modules: Keep it, Holder rewards (with the share, the pay token and SOL conversion), Buyback & burn, SuperLotto (3% coins only), Split, Dip Defender (10 to 50%), Top Buyer Bounty, LP Farm, Deep Pool, EMBER Booster, Sister coin, Diamond Hands, Milestone Vault, Stock Basket (SOL/USDC pairs, with a basket), Predict, X Money (with a handle), Ghost and Veil.
- Leave only: a coin can leave Conviction (a position needs a market, a side and a leverage, so nobody votes into it), fomode and Gacha.
- Fixed at launch, no module vote: a Predict coin, the toll family (Tollgate, Reflection, Turnstile, Friends), IPO Bell, the Floor and the Tessera modules. Their Council can still change the creator, the links, or pause and resume the creator side.

The rules (defaults, operator-configurable):

- Who proposes: the on-chain creator, or a holder with at least 0.5% of the circulating supply (`SOLANA_COUNCIL_PROPOSE_MIN_PCT`). One open proposal per coin. A proposal may carry a reason (280 characters). The proposer can withdraw it while nobody else has voted.
- Who votes: any wallet holding the coin, yes or no, with a signed message, no gas. The window is 24 hours (`SOLANA_COUNCIL_WINDOW_HOURS`).
- Weight: the smaller of the balance when voting and the balance when the window closes, so buying in mid-vote earns nothing and selling loses weight.
- Passing: the votes reach 10% of the circulating supply (`SOLANA_COUNCIL_QUORUM_PCT`) and yes outweighs no. The result applies the moment the window ends and the keeper runs the coin's new rule right away.
- Cooldown: one module change per coin every 3 days (`SOLANA_COUNCIL_COOLDOWN_DAYS`).
- Other proposal types: a new creator (CTO), pause and resume run on the emergency track (6-hour window, 15% quorum, no cooldown); links and description (24 hours, 10%, 1-day cooldown); a fomode coin's trader or fee route, an X Money coin's handle, and Conviction's Flip (3-day cooldown) on the standard window and quorum.
- A paused coin parks its creator side until a resume vote. The tax is on-chain and cannot change.

## Module rounds and the ledger

A round is one visit of the keeper to a coin's pot. The keeper claims the coin's fees from the curve (or, after graduation, from the platform's DAMM v2 position), books the platform's part for the treasury and adds the module's share to the coin's pending pot. At the first tick of each slot on the module's clock it checks the pot: below the module's minimum it waits and counts an empty round; at or above it, the module's rule runs and the payments go out in batches (several in flight when the RPC budget allows, each retried; a batch that may still land is never re-sent blind).

- Carried shares: a share that could not be delivered (a wallet with no token account and a share under the rent, a program address, a blocked wallet, a failed send, a share under a pay floor) is carried as owed, with its reason, and merged into the next round.
- Dust: after 10 empty rounds with a pot under $0.50 (`SOLANA_SWEEP_DUST_USD`) the dust is booked to the platform treasury; a coin on the curve with no trade for 12 hours (`SOLANA_STALE_HOURS`) runs its round at a $5 floor (`SOLANA_STALE_FLOOR_USD`), anything still under $5 going to the treasury. The platform coin's burn pot and a Gacha pot are never swept.
- Parked pots: a coin paused by the Council, a coin in custody (the creator left; the module side goes to the Ember treasury until a CTO vote) or a global routing freeze parks the pot; it pays out in full when routing resumes.

Every claim and every round is a row in the append-only payout ledger: the claim with the share routed, and the round with its kind (`payout` for a creator or Split payment, `holders`, `lp`, `lotto`, `jackpot`, `bounty`, `burn`, `basket`, `gacha`, `vault`, `perp`, `xmoney`, `xescrow`, `deep-zap`, `deep-reward`, the Floor and Tessera kinds, `paper`, `treasury`, `sweep`, and `note` for a line with no money), the amount, the recipients, the proofs (the blockhash and the seed of a draw) and the transaction signatures. Where to see it:

- The coin page (/t/:pool): a Payouts tab with every row of that coin, and the module card with the last five, each linked to Solscan (a burn links both the buy and the burn).
- /w and /w/:wallet, "Did I get paid?": paste any Solana address and see every payout it received from Ember coins, grouped by coin and in the token actually received, labelled by kind (Holder reward, SuperLotto win, Daily Jackpot, Top buyer bounty, Creator share, LP reward, Graduation airdrop, Finisher's bag, Gacha card), each row a transaction; plus what the wallet holds now and when each coin pays next. No wallet connection is needed. Ghost payouts never appear on any wallet page, by design.
- /paid: the X handles creators pay (Split recipients and X Money): what waits for a handle that has not signed in, what was claimed, what was paid directly, and the receipts.
- /stats (Module statistics): what a module has done since its first coin, all-time; the Paper Mill block is the first, the other modules join under the same shape.
- The live feed: one line per round (holders paid, a draw, a burn, a jackpot, a close) with the coin and the amount.

## Paying rewards in $EMBER

Holder rewards can be paid in $EMBER instead of the pair token. The launch studio offers "Pay in $EMBER" next to "Pay in <pair>" and "Convert to SOL" (not when the pair is already $EMBER), and a Council vote into Holder rewards can set the same pay token.

- How: each round the holders' share is swapped from the pair token into $EMBER on Jupiter and distributed pro-rata in $EMBER, so every payout buys $EMBER.
- The floor: a wallet's share is sent only once it is worth $2 (`SOLANA_EMBER_PAY_MIN_USD`); below that it is held on the wallet, accrues round after round and is sent the round it reaches the floor. The module card says "Paid in EMBER: a wallet's share is sent only once it reaches $2" and how many wallets are accruing.
- The clock: a coin that pays in $EMBER runs its payout rounds hourly (`SOLANA_EMBER_PAY_MINUTES`, 60) for Holder rewards, Diamond Hands, Sister coin, Top Buyer Bounty, SuperLotto and LP Farm, so the held shares are re-checked once an hour.
- $EMBER pairs: the same floor applies to a coin whose pair is $EMBER and whose module pays the quote. An $EMBER pair is never converted: new $EMBER pairs launch on Buyback & burn only, and the pairs launched before that rule keep their module, except that a module that would spend $EMBER on another asset (Buyback & burn after graduation without the in-pool buy, Dip Defender, Conviction, Deep Pool, Stock Basket, Predict) pays its holders in $EMBER instead. The Daily Jackpot of an $EMBER-paired SuperLotto coin is paid in $EMBER as well.
