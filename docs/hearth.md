# Hearth: the look of the site

Hearth is the look Ember wears by default. It changes how the whole front end is drawn and nothing else: the server, the keeper, the programs, the API and the dependencies are untouched, and the two looks that came before it (Foundry, and the classic workspace) are still in the build.

The idea: a room at night, lit from below by its own coals. Surfaces are soot and char, text is ash, and the brand's coral, orange and gold are used as light instead of paint: on the lower edge of a plate, under a title, along a chart. A few sparks drift up behind every page and a buy landing on the live line lifts a handful more. The light theme is the same room by day, paper and ash.

## Switching looks

Add `?look=` to any URL. The pick is stored in the browser (`localStorage`, key `ember-look`) and stays until another one is asked for.

| URL | Look |
|---|---|
| `?look=hearth` | Hearth (the default when nothing is stored) |
| `?look=foundry` | Foundry, the control room (ui.256) |
| `?look=classic` | The classic workspace with the sidebar |

Nothing is stored for a visitor who never used `?look=`, so they get Hearth from the first load after the deploy. A browser that once opened `?look=foundry` or `?look=classic` keeps that look until it opens a page with `?look=hearth`: if your own browser still shows the old site after deploying, that is why.

`index.html` writes `data-look` on `<html>` before the first paint, so a stored pick never flashes. To make another look the default again, change the fallback in `src/lib/look.ts` (`readPick`) and in the inline script of `index.html`; the pins in `scripts/test-modules.mjs` (the ui.256 block and the Hearth block) say what both must read.

## Where things are

| File | What it holds |
|---|---|
| `src/lib/look.ts` | The three looks, which one is picked, `isHearth()` |
| `src/styles/look-hearth.css` | The whole look. Every rule sits under `html[data-look=hearth]` |
| `src/components/look/HearthShell.tsx` | The bar, the live line under it, the dock on phones |
| `src/components/look/HearthMarkets.tsx` | Markets: the figures, the trending five, cards, list |
| `src/components/look/HearthDoor.tsx` | The front door (`/`) |
| `src/lib/hearthFire.ts` | The fire on the front door: one WebGL fragment shader |
| `src/lib/hearthSparks.ts` | The sparks behind every page |
| `src/lib/hearth.ts` | `calm()` (less motion asked for) and the count-up of a figure |
| `scripts/hearth-legible.mjs` | Writes the raised small print into the stylesheet |

`App.tsx` picks the header, the tab bar and the front door by look; `MarketsPage.tsx` hands over to `HearthMarkets` under Hearth and keeps the shared explorer for the other two. Every other page is the same component in all three looks: Hearth restyles it from the stylesheet.

## What the figures on Markets are

| On screen | Where it comes from |
|---|---|
| Volume, last 24 hours | The sum of `volume24hUsd` over the coins the API returned |
| Paid out by coins, all time | `totals.paidUsd` from `/api/solana/markets` |
| Coins launched, last 24 hours | Coins whose `createdAt` is within the last 86,400 seconds |
| Trending (five faces) | The five highest `volume24hUsd`, suspect coins left out. Featured coins are not pinned here, unlike in the lists: the caption says "by 24h volume" |
| How strongly a card glows | Where the coin's 24h volume stands among all of them, on a log scale between the 10th and the 94th percentile |
| The colour of a chart | Height: ember red at the lowest price of the window, gold at the highest (in the light theme dark ember to orange, which can be read on paper). It is not a return |
| 24h change | Shown only when the API reports `change24h` |

The views, the pair and fee-mode filters, the sort, the search, the watchlist and the stored layout are the ones `MarketExplorer` uses (`filterMarkets`, `paginate`, `ember-market-layout`, `ember-watch`), so a watchlist or a layout chosen in one look is there in the others.

## The live line, and data nobody here controls

The tape under the bar shows the last fourteen events of the feed (`/api/solana/feed`). What one event looks like is decided in one place, `tickOf()` in `src/lib/hearth.ts`:

| The event | On the tape |
|---|---|
| `buy`, `sell` | Buy / Sell, the money, the ticker |
| `burn`, `booster` | Burned, the money, the ticker |
| `launch`, `graduate` | Launched / Graduated, the ticker |
| `holders`, `lotto`, `bounty`, `jackpot`, `airdrop`, `lp`, `payout`, `vault`, `xclaim` | Paid out, the money, the ticker |
| Anything else (a bet opened, a vote, a toll, POLY's desk, a kind added later) | The feed's own sentence, cut where it runs long |
| Any event with no ticker | The feed's own sentence, with a coal where the coin's face would be |

The feed is wider than its type in `src/lib/api.ts`. An event about no coin has no `pool`, no `mint` and no `symbol` (the server passes a missing symbol on as missing), and that is what took the first build of this look down in production on 17 November: the tape gave the missing symbol to an avatar. Three rules came out of it, and `tests/hearth-data.test.mjs` holds them:

- Nothing drawn from the feed or from a coin reads a field as if it had to be there. The tape reads an event through `tickOf()`, never field by field.
- The helpers under every avatar (`hue`, `initials`, `imageUrl`, `localStockLogo`) take anything and never throw. This holds in every look.
- A part of the page drawn from live data sits in `Hold` (`src/components/look/Hold.tsx`): the live line, each event on it, the trending five, each coin's card and row. If one throws while it draws, it is left out and written to the console (`[Ember UI] … could not be drawn and was left out`), the rest of the page stays, and it is tried again when its data changes. The bar is outside the route's error boundary, so without this one bad event is the whole site.

A tape longer than the line scrolls; a quiet feed (production's held two events that day) stands still at the start of the line.

## The fire on the front door

One fragment shader, no image: five tongues of flame over a pile of coals. The pointer near the coals blows on them, the flames lean away from the side the pointer is on, and Enter Ember lifts the whole fire before the page changes. The headline and the button take their light from it (`--fire`, set about twenty times a second).

The page must not be slow because of its picture, so the fire steps down:

| Situation | What is shown |
|---|---|
| The browser has no WebGL, or declines the context because it would draw without a graphics card (the fire asks with `failIfMajorPerformanceCaveat`) | A painted fire from the stylesheet, still |
| Under 22 frames in a second (counted after the first second) | The same fire on a canvas 55% as wide and as high |
| Under 22 again, or under 12 at any point | One still frame; the sparks stop; the hint to touch the coals goes |
| `prefers-reduced-motion` | One still frame from the start; going in is a plain navigation |
| The tab is hidden | Nothing is drawn |

The test browser has no graphics card and was started with software WebGL forced on, so it was given a context all the same: there the frame-rate rule is what stopped the fire, about two seconds in, and the first row was checked by taking WebGL away.

## The small print

The classic sheets set type as small as 6 px, which the classic workspace was drawn around. Under Hearth nothing that is text is under 10.5 px. `scripts/hearth-legible.mjs` reads `app.css`, `redesign.css` and `forum.css`, and for every rule that sets a size under 12 px writes the same selector with a readable size into `look-hearth.css`, between the two "small print" markers:

| Classic size | Under Hearth |
|---|---|
| under 5.5 px (marks, not text) | left alone |
| up to 7 px | 10.5 px |
| 8 px | 11 px |
| 9 px | 11.5 px |
| 10 and 11 px | 12 px |

After changing a small size in a classic sheet:

```
node scripts/hearth-legible.mjs          # writes the block again
node scripts/hearth-legible.mjs --check  # says whether it is current
```

`node scripts/test-modules.mjs` fails when the block is out of date.

## Rules a change to the look has to keep

The Hearth block in `scripts/test-modules.mjs` holds these (the last one is `python3 i18n_check.py`):

- Every rule in `look-hearth.css` starts with `html[data-look=hearth]`, and every `@keyframes` is named `hx-…`. Nothing of the look reaches Foundry or the classic workspace.
- Classes of the look's own parts start with `hx-`. The classic sheets own short names like `.bar`, `.empty`, `.curve` and `.tb`, and borrowing one breaks a page somewhere else.
- No `mix-blend-mode`, and nothing the size of the screen that is redrawn on every frame. A blended grain layer took a third of the frame rate in a browser without a graphics card (49 frames a second down to 31). The grain is plain specks, the light of the coals moves in 24 steps over nine seconds, the sparks are drawn thirty times a second.
- Glass blur (`backdrop-filter`) on the bar, the dock and behind sheets only.
- With less motion asked for: no sparks, no tape, no count-up, no flicker, a still fire.
- The second copy of the tape (it closes the loop of the scroll) is hidden from screen readers and the keyboard, and the tape stops under the pointer and under keyboard focus.
- What comes from the API may be missing or of another type: see "The live line, and data nobody here controls".
- Every string goes through `t()` and has its entry in `src/lib/zh.ts`.

## What was checked, and what was not

Checked, as screenshots from a headless Chrome against the demo API (`npm run preview`): every page of the app at 1440 px in the dark theme; the front door, Markets (cards and list) and the coin page also on a 390 px phone, and Markets and the coin page in the light theme; Markets and the front door in Chinese; the front door with less motion and without WebGL; the search palette, the wallet dialog, the More menu and the phone menu; Markets under Foundry and under the classic workspace through `?look=`, unchanged.

Measured in the same browser, which has no graphics card (so everything is drawn by the processor, the worst case), production build, 1440 x 900: Markets draws its first cards 0.44 to 0.51 s after navigation under Hearth and 0.40 to 0.44 s under Foundry, and then runs at 52 to 56 frames a second under Hearth against 58 to 59 under Foundry; the coin page appears after 0.39 s in both and runs at 57 against 58.

Checked with damaged data: the production build behind a proxy that sends what a demo never does. The two events production's feed held on 17 November; a feed of nothing else; every feed event damaged in one of 22 ways and every coin in one of 49 (a field missing, null, of another type, absurd). Markets (all three pages, as cards and as a list, every view, on a phone, in Chinese), the front door, a coin page and Cooking showed no error screen and logged no error. With harsher damage (a coin whose pair is an object, which the shared pair tag cannot draw) that one card was left out and logged and the other 23 were drawn.

Not checked: nobody moved a pointer over it (hover states, blowing on the coals and the flare on the way in were read in the code and seen as states, not felt); no real wallet was connected; apart from reading the shape of the live feed and of the first 30 coins of the live API, it has not run against production data; it has not run on a real phone, or in Safari and Firefox.
