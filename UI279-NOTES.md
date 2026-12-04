# ui.279 · Tessera: Mosaic, Relay, Pulse (and the Tessera tab)

Three modules that exist only on Tessera pairs (T-OpenAI, T-SpaceX, T-Kalshi), on the Floor's rails: the fee side of the day is paid once, at the
4 pm New York close, Monday to Friday, in the pre-IPO share, to the day's people. Nothing to the creator, nothing to configure: they are open the
moment this build is deployed (the three Tessera mints were badged by Meteora on the 16th; the pairs are open since ui.278).

## The three

- 🧩 **Mosaic** (rewards, holders and traders). Three tiles: holders by balance (0.005%+ of the supply), the day's net buyers by what they added
  (bought minus sold in the pair token; one wallet takes at most 25% of that tile, the excess flows to the other traders), and the newcomers,
  wallets whose first ever buy of the coin was that day and that still hold at the close, equally. Dial at launch: `mosaicSplit` balanced
  (50 / 35 / 15), holders (70 / 20 / 10) or traders (30 / 50 / 20). An empty tile folds into the holders' tile. The coin's mode row keeps the
  wallets it has seen buying (`tessera.seen`, capped at `TESSERA_SEEN_CAP`, default 5000) so a newcomer is one the coin has never seen.
- 🔁 **Relay** (social). Every thread in Campfire about the coin (the cashtag in the post or in the thread; older threads replied to today
  count from their first leg of the day) is read as a reply tree; every root-to-leaf path is a relay whose legs are its distinct holder runners
  (a wallet replying to itself or already in the chain adds no leg; a non-holder's reply keeps the thread going without one). Runners are paid
  by the longest relay they ran. Dial: `relayMin` 2 or 3 legs. The ticket shows the longest relay of the day and the baton (the last leg) with
  a link to the thread.
- 💓 **Pulse** (social). One post or comment with the cashtag a trading day keeps a holder's pulse; the day's pulsers split the pot by streak
  length. Dial: `pulseCap` 7, 14 or 30 (the weight stops growing there; the ledger itself runs to 30). A trading day settled without a pulse
  resets that wallet's streak; a settled close with nobody pulsing resets everyone. Weekends never count (the window is close to close).
  The streak ledger lives on the mode row (`tessera.streaks`); the ticket shows the board and, with the Campfire sign-in, whether the viewer's
  pulse is in for today.

A close with nobody to pay carries the pot; after three silent closes it goes to every holder by balance. A pot under $10 waits. The modules
are fixed at launch: the Council refuses to move a Floor or Tessera coin to another module (an admin still can).

## Where things are

- `solana/tessera.mjs`: the table (`TESSERA`), the dials (`normalizeTessera`), the pair rule, the planners (`planMosaic`, `planRelay`,
  `planPulse`, `planHolders`), the books (`seenAfter`, `streaksAfter`), the live standings and the ticket view (`tesseraView`). Pure over
  their inputs; the suite runs them on fixtures.
- `solana/modes.mjs`: the `MODES` rows (`tessera: true`, 1440 min, $10), the normalizer branch, the settle branch in `routeShare` (after the
  Floor's), `tesseraViewSync` for `modeStats`. `solana/forum.mjs`: `cashtagActivity` carries `parent` and `depth`. `solana/dbc.mjs`: the dials
  through `prepareLaunch` and on the market row. `solana/council.mjs`: the lock. `server.mjs`: `economics.tessera`.
- Frontend: `src/components/Tessera.tsx` (the ticket), the studio cards and dials in `Launch.tsx`, the coin page explainer and payout rows in
  `Trade.tsx`, the feed, the How page section (`#tessera`), the Pairs page **Tessera** tab (the Pre-IPO tab is PreStocks only now), the
  `Mode` union and `TesseraView` in `api.ts`, 90-odd zh entries.
- Demo: TILES (Mosaic on T-OpenAI), BATON (Relay on T-SpaceX), BEAT (Pulse on T-Kalshi).

## Checking a coin

- `npm run coin:kick -- <coin> --dry` prints the plan for the day that would settle now (eligible holders, trades or items, the plan summary),
  without paying.
- The ledger row of each close carries `tessera: { close, winners, … }`; the feed carries `tessera` events (paid, carried, fallback).
