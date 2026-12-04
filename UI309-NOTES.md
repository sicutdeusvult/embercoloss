# UI 1.37.0-ui.309: every module board, admin op and ops script sees the Fuse coins

## What you saw, and what it meant

`npm run coin:kick -- --mode gacha` on Render listed `8 live gacha coin(s): PULL, OVERNINE, PACKZ, CHASE, POKE, GACHA, POKEMON, PIKAPOT`
and not $GRAIL. GRAIL's module was fine: its Fuse card already said "Sharing config: attached", which means the Fuse keeper visited it,
attached the config (ui.308's sweep + collect + create) and runs its Gacha round through the same `routeShare` every Meteora Gacha coin
uses. What was missing: the Fuse coins live in their own file (`.data/pump-launches.json`) and every module-wide surface on the Solana
rail walked `listLaunches()`, the Meteora rail's own list. The round ran; the coin was invisible to the boards and the operator tools
(coin:kick, modules:check, the admin console's kick-mode, the token page's Gacha card, the gacha/basket/xmoney routes and ops, the CSV).

## What changed

- `solana/dbc.mjs`: `listLaunchesAll()` = the Meteora list + every registered rail's rows. The Fuse rows moved to `pump/launches.mjs`
  (no dependency on the Solana rail, so `dbc.mjs` imports it without a cycle and registers the Fuse source itself: rows while
  `PUMP_ENABLED` is on, none otherwise). `pump/store.mjs` re-exports the same functions, so nothing else moved.
- `saveLaunches()` routes: a Fuse row edited through the combined list is saved by the Fuse store and never written into the
  Meteora file or memory (the Meteora keeper keeps walking `listLaunches()` and never sees a Fuse row).
- Switched to the combined list: the admin console's `kick-mode` (a Fuse coin is kicked through the Fuse keeper), the Gacha, basket
  and X Money routes and ops, the payout pool lookup, `/fees/creator/<wallet>`, `/agent/coin`, the launch CSV, `modeStats`' fallback,
  the Gacha-to-holders fallback, retire / revive / write-off, `applyStop`, the basket catalog walks, the transparency and
  history boards, and the ops scripts (`coin:kick`, `modules:check`, `modules:reset`, `checkup`, `pools`, `gacha:*`, `jackpot:*`,
  `holders:owed`, `holder:why`, `pot:credit`, `pots:writeoff`, `coins:retire`, `coins:stop`, `coin:meta`, `coin:fees`, `solana:hide`,
  `basket:*`, `xmoney:queue`).
- `solana:hide` holds on the Fuse rail's own routes and on the hand-off too.
- A graduated Fuse coin carries `graduatedAt` like a Meteora row (day table, CSV).

## On $GRAIL (Fdd4VZC1qsX9ob7i1ouGdEG5wrZCqggdzah9gzFBBE1Y)

Nothing to do by hand. After the deploy, `npm run coin:kick -- --mode gacha` lists `GRAIL · fuse` with the eight Meteora coins and kicks it
through the Fuse keeper; `npm run coin:kick -- Fdd4VZC1qsX9ob7i1ouGdEG5wrZCqggdzah9gzFBBE1Y` kicks it alone (through the server when it is
up). A Gacha round needs the pot to reach one pack's price; until then a kick logs the pot and `waiting`. The token page's Gacha card
answers now (it asked `/api/solana/gacha/<pool>` and got 404 before).

## Local gate, PowerShell

```powershell
cd C:\Users\akanb\desktop\ember
Expand-Archive -Force .\emberGG-ui.309.zip .
npm install
npm run fuse:smoke      # 19 steps; the new last step proves the boards and ops see the Fuse coins
npm run check           # the whole gate (test-modules is ~10 min)
```

Then deploy to Render as usual. No new environment variables.
