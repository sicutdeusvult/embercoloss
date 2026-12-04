# 🎴 Gacha (ui.160)

The module side of a coin's fees plays Jupiter Gacha: Collector Crypt's Pokemon pack machines (real graded slabs, vaulted with PSA Vault / OmniVault, tokenized on Solana). Every hour the pot opens as many packs as it affords and each card goes to a holder drawn by lot. Collector Crypt lives on Solana, where every Ember coin lives.

## The round (`solana/gacha.mjs`, `runGachaRound`, called from `routeShare` once per hour slot)

1. **Share.** Like the Stock Basket, nothing to the creator: `SOLANA_GACHA_SHARE_BPS` (95%) of what Ember claims fills the pot, the platform keeps 5%. The pot is in the pair token (SOL, USDC, a stock).
2. **Machine.** The creator picked a Pokemon machine at launch (`gachaPack`, e.g. `pokemon_50`) and Turbo on or off. The machine table (`GET /api/machines`, filtered to `pokemon_*`) is cached 5 minutes in memory and on disk (`.data/solana-gacha-machines.json`); the pack price is the round floor (`modeParams`). A machine that is closed or gone makes the round wait, nothing spent.
3. **How many.** `n = min(⌊(pot + USDC on hand) / price⌋, SOLANA_GACHA_MAX_PACKS_PER_ROUND (10), eligible holders)`. Under one pack the round waits (`emptyRounds` is not counted).
4. **Draw.** `drawWinners` (the SuperLotto draw): `n` distinct holders, tickets `⌊√balance⌋+1`, seed = sha256(finalized blockhash · pool · `gacha:<round>`). Blocked wallets, the creator, the platform and program addresses are excluded. The seed, blockhash, participants and ticket total are saved (`lastDraw`) and written to the ledger row.
5. **USDC.** A USDC-paired coin pays from the pot. Any other pair swaps on Jupiter (`swapResilient`, 3% slippage, 5% impact ceiling) only what the packs cost beyond the USDC the coin already holds, plus `SOLANA_GACHA_SWAP_CUSHION_PCT` (2%), never more than the pot. The wallet's USDC balance is read before and after the round: the difference is what this coin holds now (`usdcRaw`), and that figure is an obligation (`gachaObligations`) the treasury sweep leaves alone.
6. **Packs.** For each winner: `POST /api/generatePack { playerAddress: platform, packType, turbo, altPlayerAddress: winner, altFundsRecipient: platform }` → the platform signs Collector Crypt's partially signed transaction (`signB64`, versioned or legacy) → `POST /api/submitTransaction` → `POST /api/openPack { memo }`, polled up to 12 times 5 s apart while the purchase confirms (404). Collector Crypt sends the card to the winner in its own transaction; Ember never holds a card. `GET /api/pack/status` adds the insured value, prize tier, VRF proof and the send signature.
7. **Records.** Each card (`nft`, name, image, rarity, tier, insured value, grade, cert, winner, memo, signatures, VRF) goes into `ps.gacha.cards` (last 60), the ledger (`kind: 'gacha'`, with the draw's inputs) and the wallet ledger (the winner's Portfolio shows the card at its insured value). The live feed gets a `gacha` event.
8. **Turbo.** With Turbo on, a Common pull is sold back by Collector Crypt on the spot and the USDC (`altFundsRecipient`) returns to the coin's USDC on hand for the next round; the card row says `sold back`.
9. **Pending and refunds.** A pack whose reveal did not answer is kept as a pending memo and opened at the start of the next visit. Past Collector Crypt's 2 h 10 min deadline an unopened pack is refunded to the platform wallet; the status endpoint says so and the price joins the USDC on hand. A memo with neither a reveal nor a refund after twice the deadline is dropped with its last error in the log.
10. **429 / 503 / 500** from the API (backlog guard, machine busy or empty) stop the round after the packs already bought; the rest of the pot waits for the next hour.

## Rounds, pack by pack (ui.165)

Every round is kept in the module state (`ps.gacha.rounds`, the last `SOLANA_GACHA_KEEP_ROUNDS` = 40) with one **slot per drawn holder**: the wallet and its tickets, the pack memo, the buy signature, and what became of the pack (`card`, `pending`, `not bought`, `refunded`, `dropped`, with the error when there is one). The round row also carries the machine, the price, how many packs were wanted and bought, the swap signature and amounts, the draw's seed, blockhash, participants and ticket total. A late reveal, a refund or a drop on a later visit updates the slot it belongs to. `gachaView` (`/api/solana/gacha/:pool`) returns `rounds` newest first, each slot joined to its card and to its links:

| link | where |
| --- | --- |
| `wallet` | the winner on Solscan (`/account/<wallet>`); the coin page also links `/w/<wallet>` on Ember |
| `buy` | the pack purchase, signed by Ember (`/tx/<buySig>`) |
| `sent` | Collector Crypt's transaction sending the card to the winner (`/tx/<sendSig>`) |
| `card` | the slab on Collector Crypt: `https://collectorcrypt.com/assets/solana/<nft>` (grade, certificate, vault, owner) |
| `nft` | the mint on Solscan (`/token/<nft>`) |
| `swap` | the pot swapped to USDC for that round |

The winner sees the card at **jup.ag/gacha → Collection** with the winning wallet connected; Jupiter has no per-wallet page, so the coin page says so and links the Collection. One emoji per rarity everywhere (coin page, feed, keeper log): 🌟 Legendary · 👑 Epic · 💎 Rare · ✨ Uncommon · 🎴 Common; ⏳ pending, ↩️ refunded, 🕳️ dropped, ✗ not bought, 💱 the swap, 🎁 a pack bought.

The feed gets one line per round (`🎴 PIKAPOT Gacha round #3: 2 packs of Hyper Pokémon Gacha opened for 2 drawn holders · $200 · best pull: …`) and one per card with the winner on it (`💎 5Gh2…9kQa pulled a Rare from PIKAPOT's Gacha round #3: 2019 Pokemon … (GEM MT 10) · insured $120`); the line carries `extra` (action, round, rarity, name, nft, insured). The ledger row (`kind: 'gacha'`) keeps the machine, the swap signature, every drawn wallet and, per card, the buy and send signatures; the winner's wallet ledger row keeps `nft`, `rarity`, `grade`, `cardImage`, `buySig` and the send signature, so the Portfolio and `/w/<wallet>` link the card. The coin's Payouts tab shows a round as one chip per card (emoji, winner, card name → the card's page); the trade panel's recent list does the same in short.

## Answers without a card, blank cards, rebuilt rounds (ui.166)

Seen live on the first real rounds: `POST /api/openPack` can answer 200 with `code: WAITING_FOR_WEBHOOK` (the payment not seen yet) or `code: SEND_PENDING` (the card on its way) and no NFT. Those are waits: `reveal` asks again 5 s later and, past `SOLANA_GACHA_OPEN_TRIES`, keeps the memo pending for the next visit. Any other 200 without a card is logged (`answered without a card (…)`) and treated the same. Cards that were recorded blank before this (a mint from `pack/status` but no name or rarity, or nothing at all) are re-read every visit by `repairCards` (up to 8 per visit, 30 tries per card): Collector Crypt answers an already-opened memo with the full award and never sends a second card. A blank whose pack turns out refunded is taken off the list and its price rejoins the USDC on hand. A missing `rarity` is named from the send's `prize_tier` (0 Legendary · 1 Epic · 2 Rare · 3 Uncommon · 4 Common); with no tier at all the tier is 9, never Legendary. The page shows an incomplete card as "details follow" until then.

Rounds that ran before the round list existed are rebuilt from their cards and pending memos (`allRounds`): the winner, memo, buy and send signatures are on the card; the newest of them also carries the draw from `lastDraw`. They are marked `backfilled` and the page says the draw details were not kept.

**The interval.** Every number read from the environment goes through `envNum`: the leading number counts (`60   # a draw every hour` reads 60, `1h` reads 1 and is floored at 5), anything unreadable falls back to the default and is said once in the log. Before this, `SOLANA_GACHA_MINUTES` with a pasted comment read as NaN, the hourly slot was NaN, NaN never equals the last slot, and the round fired on every keeper tick the pot could afford a pack (five rounds in 55 minutes) while the page showed no countdown. `routeShare` and `nextRun` also guard the slot (`safeIntervalMin`) for every mode.

`npm run gacha:card -- --memo <memo> [--open]` prints Collector Crypt's raw `pack/status` (and `openPack`) answer for one pack and how Ember reads it; `--coin PIKAPOT` lists that coin's incomplete cards from the state file on this machine.

## Running rounds by hand (ui.167)

- **One coin:** its page → Admin card (admin wallet connected) → **⚡ Pay this coin now**: claims the fees and runs the round at once, the hourly slot ignored. Or `npm run coin:kick -- PIKAPOT` where the server's state and keypair live.
- **Every Gacha coin:** the same card → **⚡⚡ Run every Gacha coin now** (admin op `kick-mode`, the module name signed in place of the mint): every live Gacha coin (not retired, paused or in custody) is kicked one after the other and the answer lists each coin's result. Or `npm run coin:kick -- --mode gacha [--dry]`.
- A kick never lowers the Gacha floor: the pot (plus USDC on hand) must still cover one pack; under it the round answers `waiting` and spends nothing. Every kick runs the pending reveals and the repair pass first.
- Rounds are serialized (`gachaLock`): one Gacha round at a time on the whole server, whatever the keeper concurrency or a bulk kick, because a round books the platform wallet's USDC delta to its coin. ui.169: the wait for the lock is bounded (`SOLANA_GACHA_LOCK_WAIT_MIN`, 10 min). A round that cannot get it answers `busy`, keeps its pot, does not consume its slot and goes on the next tick; an abandoned place in the queue frees itself when it comes up, so a slow round (a long holder scan, a slow Collector Crypt call) delays the others by one tick instead of growing a queue nothing drains.

## Why is my Gacha coin not running? (ui.169)

`npm run gacha:status` (one coin: `-- SYM`; `--refresh` re-reads the pack prices) runs the keeper's own gate functions on the files and says, per coin, whether the next tick runs it and, if not, exactly why: keeper off, `SOLANA_GACHA_LIVE` not set (paper rounds), pot under one pack, pack price unknown, retired / paused / custody, parked after repeated hard errors (until when), quiet until the next hourly slot, or the market-cap activity gate. Seen live and fixed in ui.169: the keeper's $10K market-cap activity gate skipped small Gacha coins entirely, so their curve fees were never claimed and the pot never reached one pack. Gacha coins are now always visited (like Conviction), their USDC on hand (`gacha.usdcRaw`, from a swap or a Collector Crypt refund) counts as parked money in every gate, and a Gacha coin is always "work" for a tick, so the hourly slot is honoured whatever the cap.

## The roll: a mixed coin across every category (ui.172)

A coin launched with `gachaPack: 'mix'` plays every open Collector Crypt machine, whatever the category (Pokémon, Watches, One Piece, Sport, Riftbound: the category is the part of the machine code before the first underscore; `GET /api/solana/gacha/machines?all=1` lists them with a `categories` summary). Each round `planFor` builds the plan from the pot:

- **The roll** (`rollMix`, pure): seeded by the round's finalized blockhash exactly like the holder draw (a sha256 chain over seed, pool and round), so anyone can replay it from the published seed (`lastRoll.seed`). Pack by pack, among the machines the remaining pot can still afford, one is picked with weight `1/sqrt(price)`: cheap packs come up more often (more holders drawn), big ones still come. Up to `maxPacks`, until no pack fits; the rest carries to the next round.
- **Whale rounds**: a pot that covers the whale machine buys one of those packs first and then rolls the rest like any round (ui.179; before, the rest was carried). `SOLANA_GACHA_WHALE_USD` (or the coin's `gachaWhaleUsd`) moves the bar: the cheapest machine at or above it is the whale pack.
- The USDC: the plan is priced per pack; a non-USDC pair swaps for the sum; the plan is trimmed from the end until the USDC really on hand covers it (never a pack the wallet cannot pay). Each pack is generated on its own machine (`packType` per `generatePack`); cards, slots and the round row carry `machine`, `machineCode`, `category`, `categoryLabel`, `priceUsdc`; the round row says `machine: 'the roll'`, `mix: true`, `whaleRound`, `carriedUsd`; the state keeps `lastRoll` (seed, plan, steps).
- The floor for a mixed coin is one of the cheapest open packs (`machinePriceCached('mix')`).

**Per-coin share** (operator only): `gachaShareBps` on the record (1000 to 10000) overrides `GACHA_SHARE_BPS` in `shareBpsFor`, so a coin can send 100% of the module side to packs; the platform cut is unchanged. `prepareLaunch` takes `gachaShareBps` and `gachaWhaleUsd`; the server strips both unless `creatorWallet` is an admin or the platform wallet.

**The pulls archive**: every card a coin ever pulled goes to `.data/solana-gacha-pulls.json` (`SOLANA_GACHA_PULLS_FILE`), by pool, 5000 per coin, deduplicated by memo (the coin page keeps the last 60 in the module state as before).

**The show**: `GET /api/solana/gacha/:pool/show` answers everything a side site needs in one call: the view, `machines` (open, cheapest first, `unlocked` by the pot), `whaleMeter`, every `pull` (with the winner's public handle when linked, links to the card, the NFT, the buy and send transactions), `cardbooks` (wallets by insured value), `stats` (packs, delivered, sold back, fees to packs, insured value delivered, buybacks, by category, the biggest hit, rounds, next slot) and `roll` (the next round's plan projected from the pot right now, `preview: true`; the real roll uses the blockhash at round time) plus `lastRoll`. `GET /api/solana/gacha/:pool/pulls?limit=100&category=watches` pages the archive.

**CORS**: `SOLANA_CORS_ORIGINS=https://thepull.fun,https://*.onrender.com` (or `*`) lets a side domain read the API and the SSE feed; nothing set means no cross-origin header, as before. The demo server allows every origin.

## Every machine, every category (ui.173)

Collector Crypt keeps adding lines (Dragon Ball arrived on 2 Oct 2026: Zenith $50, Storm $100). The module reads the machine table live, so a new line is in the roll the moment it is open; what ui.173 adds is that every machine is **offered to launchers** too: the launch picker groups them by category (All, Pokémon, Dragon Ball, Watches, One Piece, Sport, Riftbound…) and puts **the roll** (`mix`) first. `normalizeMode` accepts any machine code and `prepareLaunch` checks it against the live table (unknown or closed: refused). `SOLANA_GACHA_CATEGORY` is now empty by default (every category); set it to one code to restrict the picker. The category of a code is the part before the price: `pokemon_50` → Pokémon, `dragonball_100` or `dragon_ball_100` or `dbz_50` → Dragon Ball, `one_piece_100` → One Piece; unknown prefixes keep their own name. `npm run gacha:smoke` lists every machine by category with the real codes, which is how to see what Collector Crypt calls a new line.

## Busy machines, and settings after launch (ui.177)

Collector Crypt answers `generatePack` with 429 / 503 / 500 when a machine is busy. `buyWithRetry` retries with 4 s, 8 s and 16 s pauses; a machine that stays busy is skipped (slot `not bought`, the error on it) and the round goes on; three busy machines in a row end the round for this slot. Each round row keeps `planned`, `packs`, `trimmed` (the USDC trim, spelled out) and `walletUsd`; `npm run gacha:status` prints "last round #n: x of y pack(s) bought" with the reasons.

`npm run gacha:set -- <coin> [--turbo on|off] [--max-packs N] [--whale USD] [--share-bps N] [--reason "why"] [--go]` changes a Gacha coin's settings after launch through the signed admin op `gacha-set` (admin wallets and the platform wallet): `applyGachaSettings` validates (`maxPacks` 1 to `SOLANA_GACHA_MAX_PACKS_CAP`, 30; `shareBps` 1000 to 10000; `whale` 0 clears the bar), the server saves the record, refreshes the market row and leaves a ledger note; `maxPacksFor(l)` is what the round, the view and the show use.

## The books: USDC on hand, and a reset (ui.183)

A coin's pot is its pending fees (quote token) plus `gacha.usdcRaw`, the USDC the coin holds in the platform wallet from swaps, Turbo sell-backs and refunds. Before ui.183 a round booked the wallet's whole USDC *delta* over the round to the coin, so any USDC that moved meanwhile for another reason (a fee claim, another coin's round or payout, a `coin:kick` running in its own process next to the server's keeper, which the per-process lock cannot see) landed in that pot: $PULL showed "$800 already in USDC" the wallet did not hold, and planned whale packs it could not pay. Now:

- The round books its own amounts: the swap in, the packs out (a USDC coin pays from its pending fees first), the Commons Collector Crypt reports sold back (`turboBuyback`, late reveals included), refunds of expired packs.
- Before the roll, the books are capped by what the wallet really holds for this coin: the wallet's USDC minus everything else owed in USDC (`keeper.obligationsRaw`: other pots, every USDC coin's pending fees, holders owed, basket stock, X money, reserves) minus the coin's own pending fees. The plan is sized to real money, and the trim never spends what is owed elsewhere.
- After the round, the same ceiling again (a reported sell-back whose USDC never landed cannot stay on the books). The round row carries `books` (`bookedUsd`, `buybackUsd`, `walletDeltaUsd`, `walletEndUsd`, `owedElsewhereUsd`, `capped`), and `npm run gacha:status` prints it; `--wallet` reads the platform wallet and says whether it covers everything the books owe.
- `npm run gacha:reset -- <coin> [--usdc N] [--wipe] [--reason "why"] [--go]` (dry by default) fixes books that already drifted, through the signed admin op `gacha-reset`, inside the server (refused while a round runs). Books only: the USDC on hand goes to `--usdc` (default 0), the refund counter to 0; rounds, cards, the pulls archive and paid-but-unrevealed packs stay. `--wipe`: the whole module state goes back to empty (round 0, no cards, pending packs dropped) and the coin's pulls are set aside in the archive file under `<pool>@wiped-<ts>`, so the pull's hall starts empty. Both leave a ledger note and a `modeHistory` entry.
- ui.186: a coin may always spend its OWN fresh money (a USDC coin's pending fees, a swapped coin's USDC from the round's swap), even when the wallet is short of what every pot together is owed: spending it leaves the shortfall toward the others exactly where it was. Before, a shortfall (money an over-booked pot had spent before ui.183) froze every Gacha coin ("plan trimmed to 0 of 1"). What is owed, row by row: `npm run gacha:status -- --wallet`. To start every pot over as if just launched (the fees waiting in the pots written off, rounds and cards kept): `npm run gacha:reset -- --all --pot --go`.
- `npm run coin:kick -- SYM` (ui.183) kicks through the server's signed `kick` op when the server answers (`SITE_URL` / `PUBLIC_URL` / `--site`), so one process runs rounds; `--local` runs it in the shell's own process as before. `npm run test:ops` boots the real server without an RPC and exercises `gacha-reset` and `kick` end to end.

## Switches

`SOLANA_GACHA_MINUTES` (ui.176: 20 by default, floor 5) is the round interval for every Gacha coin: slots at :00, :20, :40; the keeper's 5-minute tick runs the round in the first tick of a slot. `SOLANA_GACHA_LIVE=1` is what makes the round spend money. Without it the round runs "paper": it computes the packs and the winners, logs what it would buy and buys nothing; the coin page says so. `COLLECTOR_CRYPT_API_KEY` is optional (it tags purchases with a memo prefix and unlocks `/api/v1/*`; the play endpoints work without it). `COLLECTOR_CRYPT_GACHA_URL` points at devnet for a rehearsal (`https://dev-gacha.collectorcrypt.com`).

## Routes

- `GET /api/solana/gacha/machines` (public, 60 s cache): the Pokemon machines with price, odds, EV, buyback %, stock, plus `live`, `intervalMin`, `maxPacks`, `defaultPack`, `shareBps`, `whaleUsd`; `?all=1` every category with a `categories` summary (ui.172).
- `GET /api/solana/gacha/:pool/show` and `GET /api/solana/gacha/:pool/pulls` (ui.172): see the roll above.
- `GET /api/solana/gacha/:pool` (10 s cache): the coin's view (`gachaView`): pot, packs affordable, round, packs opened, spent, by rarity, pending reveals, the last draw and the cards.
- `/fees/pool/:pool` carries the same view as `modeStats.gacha`.
- Card photos (ui.182): every pull row carries `image` (Collector Crypt's full scan) plus `imageThumb` (320 px) and `imageLarge` (720 px), resized and edge-cached through an image CDN. `SOLANA_IMG_CDN` is the pattern (`{w}` the width, `{u}` the scan's URL; default `https://cdn.helius-rpc.com/cdn-cgi/image/width={w},quality=78,format=auto/{u}`, the CDN the logo proxy already uses; empty = the originals). Front ends load the thumbnail and fall back to `image` on an error. The grader and grade come from the metadata, or off the name ("… PSA 10", "… CGC 9.8") when the metadata has none.

## Launch

`prepareLaunch` accepts `gachaPack` and `gachaTurbo` (and, for operators, `gachaShareBps` and `gachaWhaleUsd`); `normalizeMode` requires a `pokemon_*` code or `mix` (ui.172) and `prepareLaunch` checks it against the live machine table (a mixed coin needs at least one open machine). The studio (`GachaPicker`) lists the machines with Collector Crypt's numbers and a Turbo toggle. The Council cannot switch a coin into Gacha yet (a switch needs a machine pick); it can switch away.

## Smoke test on your machine (ui.161)

`npm run gacha:smoke` talks to the real Collector Crypt API, read-only: it prints every machine by category (code, price, odds, EV, buyback %, stock, open or closed), the API's status, and with `--coin PIKA` runs a **paper round** for that coin (what the pot affords, which holders would be drawn) without buying, signing or generating anything. `--wallet <pubkey>` stands in for the platform keypair on a machine that does not have it; `--pack pokemon_250 --turbo` simulate a machine and Turbo for a coin that is not on Gacha; `--key` proves `COLLECTOR_CRYPT_API_KEY` on `/api/v1/machines`. Exit 0 when the API answers and a machine is open.

## Tests

`scripts/test-modules.mjs` (ui.160) runs a whole round against a fake API and a fake chain: paper vs live, a pack whose reveal needs a second poll, a Turbo Common refund, four distinct winners, the swap sized to the packs, the USDC accounting, a pending memo opened late and an expired one refunded, the view, obligations, and the wiring. ui.172 adds the roll (determinism, affordability, the whale rule, `maxPacks`, the `1/sqrt(price)` weights over 400 seeds), a mixed round end to end (a whale round, then a rolled round with one `generatePack` per machine, replayed from the published seed), the archive, the show answer, the per-coin share, the operator-only knobs and the CORS helper.
