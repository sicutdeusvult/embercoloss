# Launch add-ons and Cashback (ui.143, ui.168)

Add-ons are extras a creator picks in the curve step of the launch form. Each one is written into the coin's own Meteora config at launch, so the DBC or DAMM v2 program enforces it; Ember's keeper only reads it. A coin with a different set of add-ons gets its own DBC config (the add-ons are part of the config key, `configKeyFor` in `solana/dbc.mjs`), and the launch record carries them (`l.shield`, `l.volatilityFee`, `l.airdropPct`, `l.curveShape`, `l.gravity`, `l.compoundingBps`).

| Add-on | Where it lives | Program |
|---|---|---|
| **Block 0** (every launch, not a choice) | DBC base fee scheduler: one period of one slot at 90% on the slot clock, or the Sniper Shield's own schedule from 90%; no floor fee for a buy inside the creation | DBC, in the creation block |
| Sniper Shield | DBC base fee scheduler (exponential) | DBC, on the curve |
| Volatility Dividend | DBC dynamic fee | DBC, on the curve |
| Graduation Airdrop | fixed supply + leftover + surplus | DBC, at graduation |
| Curve shape | 16-segment liquidity weights | DBC, on the curve |
| **Gravity Fee** (ui.143) | migrated pool: market-cap fee scheduler | DAMM v2, after graduation |
| **Self-deepening Pool** (ui.143) | migrated pool: Compounding collect mode | DAMM v2, after graduation |
| **Founder's Buy** (ui.168; closed where Block 0 is the rule) | the first buy inside the launch transaction (`enable_first_swap_with_min_fee`) | DBC, in the launch |
| **Finisher** (ui.168) | leftover for whoever completes the curve; `swap2` PartialFill | DBC on the curve, the keeper at graduation |
| **Curve Guard** (ui.168) | Token-2022 transfer hook (Ember's `curve-guard` program), revoked by the completing swap | Token-2022 on every transfer, DBC at completion |
| **Gift** (ui.184) | 50 / 75 / 90% of the supply as curve leftover, to ONE named wallet at graduation | DBC holds it on the curve, the keeper sends it after migration |

## Block 0

The rule of every launch, not an add-on a creator picks: every swap that lands in the coin's creation block pays 90%, and every swap after it pays the tax. `prepareLaunch` applies it to every launch (`block0Rule` in `solana/block0.mjs`); `SOLANA_BLOCK0=optin` makes it the creator's choice on a server and `SOLANA_BLOCK0=0` turns it off.

A pool has one base-fee schedule, and what it starts at is what the creation block pays, so there are two configs (`curveFor` in `solana/dbc.mjs`):

- without a Sniper Shield: `baseFeeParams = { FeeSchedulerLinear, startingFeeBps: 9000, endingFeeBps: tax, numberOfPeriod: 1, totalDuration: 1 }`, `activationType = Slot`, `enableFirstSwapWithMinFee = false`. Exactly one block at 90%.
- with a Sniper Shield: the Shield's own schedule, `{ FeeSchedulerExponential, startingFeeBps: 9000, endingFeeBps: tax, numberOfPeriod: minutes, totalDuration: minutes * 60 }`, `activationType = Timestamp`, `enableFirstSwapWithMinFee = false`. The Shield starts at 90% (the 50% and 75% starts are gone), so the creation block and the rest of the first minute pay 90%.

With the floor-fee exception off there is no Founder's Buy: a buy inside the creation transaction pays 90% too. The creation block of every new coin is read from the chain and shown in the coin page's Block 0 tab. Everything else, including what it does not do, where the fee goes and how it was checked against Meteora's program: [block0.md](block0.md).

## Gravity Fee

The graduated DAMM v2 pool runs Meteora's **market-cap fee scheduler** (cp-amm `BaseFeeMode::FeeMarketCapSchedulerExponential`, mode 4; `base_fee/fee_market_cap_scheduler.rs`). The fee is a function of the pool's √price relative to its opening √price:

- at or below the graduation price: the **peak** (5%, 7.5% or 10%; the program caps a migrated pool's fee at 10%);
- one step lower for every `sqrt_price_step_bps` of √price above the opening price, over **20 steps**, exponentially;
- the **floor** is the coin's own graduated fee (its tax, `migratedFeeBpsFor`), reached once the market cap is **2×, 5× or 10×** the graduation cap;
- it is **not one-way**: a dump back toward the graduation price puts the fee back up, step by step;
- after **7, 30 or 90 days** (`scheduler_expiration_duration`) the scheduler expires and the fee is the floor for good.

Config: `migratedPoolFee.poolFeeBps = peak`, `baseFeeMode = 4`, `marketCapFeeSchedulerParams = { endingBaseFeeBps: tax, numberOfPeriod: 20, priceMultiple: multiple, schedulerExpirationDuration: days × 86400 }` (`migratedPoolFeeFor` in `solana/dbc.mjs`; the SDK derives `sqrt_price_step_bps = floor((√multiple − 1) × 10000 / 20)` and the reduction factor). The peak must be above the floor: with `SOLANA_DAMM_FEE_BPS` pinned at 1000 the add-on is refused.

Live reading: `gravityFeeNow(state)` in `solana/damm.mjs` decodes the pool's pod-aligned fee block and runs the SDK's `getFeeMarketCapBaseFeeNumerator` with the pool's `activationPoint`, `poolFees.initSqrtPrice` and `sqrtPrice`. Market rows carry it as `gravityNow = { feeBps, peakBps, floorBps, period, periods, stepBps, expiresAt, expired }`; the coin page tag and the trade panel show it; the graduated fee rate used for volume estimates follows it.

Why: an anti-dump tax. Selling into a crash pays the peak, and every fee of the graduated pool is claimed by the platform's locked position and routed by the coin's module (buyback, holders, lotto…), so a dump feeds the module hardest exactly when it matters.

## Self-deepening Pool

The graduated pool is a Meteora **compounding pool** (`MigratedCollectFeeMode::Compounding`, collect fee mode 2, `compounding_fee_bps` = 2500, 5000 or 7500). Of every LP fee, that share is folded back into the reserves as liquidity instead of being claimable; the rest (the "claiming" part) is claimed by the platform's locked position in the quote token and routed by the module as usual.

Facts from the program (`damm-v2/programs/cp-amm/src/liquidity_handler/compounding_liquidity.rs`, `state/fee.rs`):

- a compounding pool is full-range constant product (x·y = k); `DEAD_LIQUIDITY = 100 << 64` is locked at creation;
- `fee → protocol 20% → lp = fee − protocol → compounding = lp × bps / 10000 → claiming = lp − compounding`; only `claiming` goes to `fee_per_liquidity`;
- liquidity deltas are pro-rata to the reserves, so `getDepositQuote` must be told the mode (`solana/deeppool.mjs` passes `collectFeeMode`, `tokenAAmount`, `tokenBAmount`, `liquidity`); Deep Pool's zap and the permanent lock work unchanged;
- the compounded part can never be withdrawn: it is liquidity under the permanently locked positions.

DBC side (`dynamic-bonding-curve/.../migration_handler/compounding_liquidity.rs`): the migration base amount is `ceil(quote << 128 / √P_mig²)` and `create_config` checks that the pool's opening √price (from the amounts after the 0.2% protocol migration fee) is within 1% of the curve's migration √price and that the liquidity exceeds the dead liquidity. `solana/dbc-supply.mjs` mirrors both (`migrationBaseAmountCompounding`, `compoundingInitialCheck`) so `curveFor` fits the curve to the program before anything is sent.

Revenue: with 50% compounding, the platform and the module receive half of what a plain pool would pay after graduation; the other half is depth that never leaves. The launcher chooses.

## Founder's Buy (ui.168)

> Closed where Block 0 is the rule, which is every launch by default: a buy inside the creation transaction is a buy in block 0 and pays 90% (see Block 0 above). What follows describes coins launched before the rule, and a server run with `SOLANA_BLOCK0=optin` (for a launch without Block 0) or `SOLANA_BLOCK0=0`.

Every Ember config from before the rule has `enable_first_swap_with_min_fee` on. The DBC program charges the **first swap of a pool** the base-fee scheduler's floor (the coin's tax) instead of its starting fee when, and only when, that swap is in the same transaction as the pool's initialization, carries no referral account and is not a CPI (`process_swap.rs`: `config.is_first_swap_with_min_fee_enabled() && pool.is_first_swap() && validate_contain_initialize_pool_ix_and_no_cpi(...)`). Ember never used it: the creator's first buy was a second transaction after the launch and paid the Shield like everyone else.

With the Founder's Buy toggle on (Shield card; it needs a Shield, otherwise the first swap already pays the tax), `prepareLaunch` builds the launch with the SDK's `createPoolWithFirstBuy`: pool init, the creator's ATA, wrap (for SOL), the swap, unwrap, then the memo. The swap's `referralTokenAccount` is null (the program refuses a referral on the min-fee swap, so no Cashback on that one buy) and carries the instructions sysvar. The buy is sized from the curve itself, `walkCurve(params, amountIn − ceil(amountIn × tax))` stopping at the migration price (the program's `migration_sqrt_price`, `getMigrationThresholdPrice`), and `minimumAmountOut` is 1.5% under the result (the exponential scheduler's floor is a hair above the tax). Nobody can trade before the pool exists in the same transaction, so the fill is deterministic. A buy larger than the whole curve is refused ("the first buy cannot complete the curve"); on a guard coin a buy over the cap is refused too.

Record: `l.founderBuy = { amountIn, expectedOut, feeBps, shieldBps }`; the coin page tags `🥇 Founder's Buy`; the launch page skips its old second transaction when `prepare` answered with `founderBuy`. Size: 1,149 bytes with a 23-character name and a 90-character uri (limit 1,232).

## Finisher (ui.168)

`finisherPct` (1, 2 or 5) reserves that share of the supply as curve leftover, on top of any airdrop (`leftoverFor`; both are in the config key). Whoever completes the curve gets it, with the handle engraved on the coin page.

**Completing the curve.** DBC 0.2 refuses an exact-in buy that would go past the migration threshold (`InsufficientLiquidity`), and the SDK's quote throws "Insufficient Liquidity", which is what the trade panel used to show. `quoteOnCurve` catches exactly that case and re-quotes the buy as `swap2` **PartialFill** (`swapQuotePartialFill`): the program takes `included_fee_input_amount` (what the curve still needs, fee included), leaves the rest in the wallet, and completes the curve in that swap (`finish_curve_timestamp` is stamped, the transfer hook of a guard coin is revoked). The quote carries `fill { partial, usedRaw, refundRaw, completes }`; `buildCurveSwapTx` sends `swap2` with `SwapMode.PartialFill` (or `swap2_with_transfer_hook` on a guard coin); the panel explains the refund and the bag, the button reads "Finish the curve 🏁". Sells never partial-fill. Because PartialFill stops exactly at the threshold, the quote surplus above the threshold (`partner_withdraw_surplus`) is rounding dust in 0.2: it keeps its usual route; the Finisher's prize is the supply slice.

**At graduation** (`solana/finisher.mjs`, run by the keeper before the Graduation Airdrop, which waits for it): the completing buy is the newest buy at or before the pool's `finishCurveTimestamp`, from the trade store (`tradesBetween`), after a fresh `indexPool` if needed, else from the pool's own signatures decoded like the indexer does (`finisherFromChain`). It is engraved on the launch record at once (`l.finisher = { wallet, signature, at, quoteAmount, bagRaw, paidSignature }`, `finisherView` adds the linked handle through `creatorXOf`), then the leftover is withdrawn (the same `ps.airdrop.leftoverSig` the airdrop uses, so it is withdrawn once whichever runs first) and `finisherPct` of the supply is sent to that wallet (ATA idempotent + transferChecked with the mint's program). A send that is not confirmed in time is parked and looked up next tick, never resent blind; after 8 failed sends or 10 empty wallets the step gives up with a note. Ledger: a `finisher` payout row (base value counted like an airdrop's) and a wallet row; event `finisher` (feed: "🏁 @alice completed the curve of X and took the Finisher's bag"); the wallet page labels it "🏁 Finisher's bag".

## Curve Guard (ui.168)

A Token-2022 transfer hook that lives only while the coin is on its curve. The config is a `ConfigWithTransferHook` (`createConfigWithTransferHook`, `tokenType: Token2022`, `transferHookProgram` = Ember's deployed `curve-guard` program; part of the config key), the pool an `initialize_virtual_pool_with_token2022_transfer_hook` (`createPoolWithTransferHook`, or `createPoolWithFirstBuyWithTransferHook` with the Founder's Buy, whose hook accounts are passed statically since the mint does not exist yet). The launch transaction inserts the guard's `InitializeExtraAccountMetaList` (data: discriminator + `max_bps` u16) right after the pool init: the program reads the mint's supply (just minted to the vault), writes `guard = { version 1, max_raw = supply × bps / 10000, max_bps, bump }` into the PDA `["guard", mint]` and an extra-account-meta list with one entry, that PDA by seeds. Permissionless, once per mint, and nobody can get in first because the mint is created in the same transaction.

On every transfer Token-2022 calls the guard with `source, mint, destination, owner, extra-account-metas, guard`. Both token accounts must be mid-transfer (`TransferHookAccount.transferring`), so the program cannot be called outside a transfer. `source.owner == DBC pool authority` is a buy: the destination's balance after the transfer must be `<= max_raw` (error 0, `OverCap`). `destination.owner == DBC pool authority` is a sell: allowed. Anything else is error 1, `WalletToWallet`: a bag cannot be spread across wallets to dodge the cap. The DBC program revokes the hook on the mint inside the swap that completes the curve (`process_swap.rs` `revoke_transfer_hook`: hook program to None, then the authority), so migration, the leftover withdrawal, DAMM v2 and Jupiter never see it.

Server: `solana/guard.mjs` (env `SOLANA_CURVE_GUARD_PROGRAM`, PDAs, the arm instruction, the static remaining accounts `[guard, program, extra-metas]` in the order Token-2022 resolves them, `guardStateOf` with `armed`, `roomFor`). Curve swaps on a guard coin are `swap2_with_transfer_hook`; the quote endpoint takes `owner` and answers `guard { maxRaw, maxBps, heldRaw, roomRaw, over }`; `prepareSwap` refuses a buy over the room before anything is signed (a route that bypasses Ember hits the same rule in the token program). Holder scans of a Token-2022 mint filter by mint only (the accounts carry the TransferHookAccount extension and are not 170 bytes). The add-on is offered only when the program is set and executable (`assertGuardProgram`, hourly; `npm run guard:verify [mint]`). The program source, the one-time deploy and the error numbers are in `programs/curve-guard/README.md`.

## Gift (ui.184)

`gift: { pct: 50 | 75 | 90, wallet }` reserves that share of the supply as curve leftover (`leftoverFor`, in the config key as `gift: pct`; the wallet is on the launch record only: `giftPct`, `giftWallet`) and, the moment the coin graduates, sends it whole to the wallet. The path is the Graduation Airdrop's (`solana/airdrop.mjs`): the keeper withdraws the leftover and the quote surplus, the "holders" snapshot is the one named wallet (`giftOnly`, exactly like a fomode trader), the surplus share goes to the real holders pro-rata (like Flame), and `engraveGift` writes `l.gift = { raw, signature, at, note }` on the launch record and the market row (`giftView`: wallet, linked handle, pct, amount, paid, signature). The curve fits the program's supply check at every size on every pair tried (SOL, USDC, WBTC, a sub-cent pair, the shaped curves); `npm run config:probe -- --quote <mint> --gift all` simulates the three configs against the program without sending.

The wallet is the only address a launcher ever types on Ember, so `prepareLaunch` refuses: a key that is not on the curve (a PDA, a typo), the creator's own wallet, the platform wallet, the launch signer, every program and pool authority (`forbiddenRecipients`). The form checks the shape (`looksLikeWallet`) and keeps the launch button off while the address is bad or the creator's. Not together with a Graduation Airdrop, the Finisher or fomode (`prepareLaunch` refuses; the form greys the card). With 90% gifted only 10% of the supply is on the curve and in the pool, so for the same graduation cap the price per token is 10× a normal launch; the card says so.

## Cashback (platform-wide, not a launch add-on)

Meteora's swap takes an optional `referral_token_account` and pays it 20% of the protocol fee (4% of the trading tax) on the spot. The account is `#[account(mut, dup)]` with no owner check, and self-referral is in Meteora's own tests (`tests/referral_swap.tests.ts`). Ember used it for the Share & earn link only; since ui.143 a trade **with no referrer** carries the trader's own quote ATA as the referral account:

- the trader pays the same fee ("Referral and host fees do not increase the total trading fee paid by the swapper", docs `protocol/protocol-revenues.mdx`); the rebate is carved out of Meteora's protocol share, never out of the coin's module or Ember's share;
- the SDK's swap creates the trader's quote ATA before the swap and, for SOL, unwraps it after, so the rebate lands as SOL with no extra instruction (`cashbackAccountFor` in `solana/dbc.mjs`);
- a real referrer (the `?ref=` link) still wins; a self-referral is never recorded on the referral leaderboard;
- the quote (`/api/solana/swap/quote`) returns `cashback: { raw, shareOfTax }`; the trade panel shows "Cashback to you" or "Referrer earns"; the toast after a buy says what came back;
- `SOLANA_CASHBACK=0` turns it off (`CASHBACK.enabled`); `/api/solana/quotes` economics carry `cashback: { enabled, shareOfTax }`;
- it runs on the curve. After graduation trades route through Jupiter, which does not carry the referral account.

## Where it shows

- Launch form: the cards under Launch add-ons (`GravityAddon`, `CompoundingAddon`, ui.168 `FinisherAddon`, ui.184 `GiftAddon` (share chips + the wallet field), `GuardAddon` when the guard program is set, the Founder's Buy toggle inside the Shield card, in `src/components/Launch.tsx`), the Extras line of the summary.
- Coin page: `🪐 Gravity 6.20% · 6/20` (live, purple when active; "Gravity done" once expired; the launch's peak → floor before graduation) and `♻️ 50% compounds` tags; the module card's Graduated sentence; the trade panel's fee row shows the live gravity fee and the Cashback row.
- `/how`: Gravity Fee, Self-deepening Pool, Cashback sections.
- Demo: `GRAV` (graduated, both add-ons), `FRYER` (on the curve); ui.168 `LAP` (graduated, Finisher engraved), `FKEEP` (Shield 90% with a Founder's Buy, Finisher 5% waiting), `WALL2` (Curve Guard 2%); ui.184 `KEYED` (Gift 75% waiting), `NINE` (Gift 90% sent, graduated).
- Coin page (ui.184): `🎁 75% to @handle at graduation` before, `🎁 75% gifted to @handle` linking the transfer after; the wallet page lists the transfer as a graduation airdrop.

## 中文摘要

- **创始人首买**：开启狙击护盾时，创建者的首笔买入直接打包进发射交易。DBC 只在首笔兑换与池子初始化同在一笔交易、无推荐账户且无 CPI 时收取底价费率，因此创建者付税率（2%），下一时隙的狙击者付护盾费率（最高 90%）。
- **终结者**：预留供应量的 1%、2% 或 5% 给完成曲线的人。超过曲线终点的买入是 DBC 的 PartialFill 兑换：只取曲线尚需的部分，其余留在钱包。迁移后 keeper 找到完成曲线的买入，发送礼包并把账号名刻在代币页面上。
- **曲线护栏**：代币是 Token-2022 铸币，转账钩子是 Ember 的护栏程序：曲线期间每个钱包不得超过上限，钱包之间不能转账，由代币程序强制执行；完成曲线的兑换撤销钩子，毕业后代币自由。需要部署一次 `programs/curve-guard` 并设置 `SOLANA_CURVE_GUARD_PROGRAM`。

- **引力费率**：毕业后的 DAMM v2 池运行 Meteora 的市值费率调度器。费率在毕业价位为 5%、7.5% 或 10%，价格每上涨一档（共 20 档）就降低一级，市值达到毕业市值的 2、5 或 10 倍时降至代币自身的税率；砸盘回落时费率重新升高；7、30 或 90 天后永久固定为税率。由链上程序执行，代币页面实时显示。
- **自增厚池**：毕业后的池子是 Meteora 复投池，每笔 LP 手续费的 25%、50% 或 75% 直接折回储备成为永久流动性，其余部分照常由模块分配。无需 keeper。
- **返现**：曲线上没有推荐人的交易，会把交易者自己的账户作为 Meteora 的推荐账户传入，程序当场返还税费的 4%。手续费不变，返利来自 Meteora 的协议份额。有推荐人时付给推荐人。`SOLANA_CASHBACK=0` 关闭。
