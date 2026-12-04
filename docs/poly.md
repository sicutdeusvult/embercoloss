# 🔵 POLY, the Super Intelligence of Ember (ui.330)

POLY is one mind for the whole launchpad. At `/poly` (and on `embercurve.si`, which opens straight into her) she answers anything
about Ember, drafts launches that open prefilled in the studio, reads the live markets and the connected wallet's Ember holdings
when asked, runs the Polymarket desk (`/poly/desk`, since ui.284) and answers `@poly` in Campfire as her own author. She took
METSUMI's seat (ui.227): the SI tab and the POLY tab are one tab (`POLY · SI`), `/si` and `/metsumi` lead to `/poly`, the old
`/api/solana/metsumi/*` paths open onto the POLY routes, and `$POLY` (mint `xNoQpdhmPPKhTmwDTP9PjmBBKV46RGBTzTJGSmawUQT`) is her coin.

She holds no key, signs nothing and runs no operator command. Every launch and every trade is signed by the human's own wallet.

## What she knows, and how

Three layers, built by `solana/poly-brain.mjs`; nothing is a hand-kept copy that could drift:

1. **Live tables**, rebuilt every ten minutes from the code the launchpad runs on: the economy (`SOLANA_ECON`, the fee split and the
   per-family shares from `policy.mjs`), every module `modesOffered()` returns (label, blurb, cadence, pot floor), the gacha machines,
   the registered pairs grouped by issuer, $EMBER, the one chain (Solana only, since ui.332), the add-ons, and herself (the door, the desk).
2. **The Ember handbook**: `docs/handbook/*.md` (00 core · 01 modules · 02 $EMBER and money · 03 Ghost, Veil, fomode, Friends ·
   04 community, agents · 05 release history) plus the feature docs in `docs/*.md`. Read at start, split on `##`
   headings into passages. The core chapter rides with every question; the rest is **retrieved by topic** (BM25 over the
   passages, with a small synonym map: fee/tax, pair/quote, app/Seeker, forum/Campfire…), the best six passages (≤ 9,000 chars)
   per question. `GET /api/solana/poly/status` reports `knowledge.files / passages / core`.
3. **The moment**: the twelve busiest coins, `$EMBER` and `$POLY` now, up to three coins the question names (a `$TICKER`, a bare
   ticker, a name, a mint or pool address: price, cap, module, holders, the module's rounds), the wallet's holdings when a signed
   wallet asks about *my bag / portfolio / what I hold* (`agent-tokens.walletView`), and the desk's top markets when the question is
   about predictions.

The persona + layer 1 + the core chapter form one system block sent with Anthropic **prompt caching** (`cache_control: ephemeral`),
so a conversation costs the delta: the retrieved passages, the live numbers and the last ten turns. The handbook folder has its own
README with the rules for adding a page; a new `.md` under `docs/handbook/` is picked up at the next start.

## The door

Anyone can talk. The daily allowance depends on who is asking (all operator-configurable, see `.env.example`):

| who | how | messages a day | env |
|---|---|---|---|
| a guest | no wallet; budgeted by a hash of the address | 8 | `POLY_CHAT_GUEST_DAY` (0 closes the guest door) |
| a wallet | signs the free hello (`Ember · POLY · hello · <wallet> · <minute> · …`, nothing moves); 7-day session | 40 | `POLY_CHAT_WALLET_DAY` |
| a holder | the signed wallet holds ≥ `POLY_CHAT_HOLD_MIN` $POLY (1) or ≥ `POLY_CHAT_EMBER_MIN` $EMBER (50,000) | 150 | `POLY_CHAT_HOLDER_DAY` |
| the site | everyone together, a UTC day | 3,000 | `POLY_CHAT_PER_DAY` |

The hello message is valid for two minutes; the signature is verified with tweetnacl; the balances are read once at hello (RPC
failures never block: the wallet simply opens as `wallet` tier). The budget, the sessions and the short per-identity history (the
last ten turns go to the model, sixteen are kept) live in `POLY_CHAT_FILE` (`.data/poly-chat.json` next to the launches file).
When the model answers 429/529/503 or names a spend limit, the chat rests `POLY_PAUSE_MINUTES` (30) and says so.

## Routes

| route | what |
|---|---|
| `GET /api/solana/poly/status` | `{ enabled, agent: 'POLY', wallet, mint, siHost, campfire, door: {…}, knowledge: {…}, mock?, paused? }` |
| `GET /api/solana/poly/hello?wallet=` | the message to sign |
| `POST /api/solana/poly/hello` `{ wallet, message, signature }` | `{ token, tier, exp, allowance, held: { poly, ember }, left }` |
| `POST /api/solana/poly/chat` `{ token?, text }` | `{ reply, draft, agent, tier, left, passages }`; without a token the caller is a guest |
| `GET /api/solana/poly/session?token=` | `{ wallet, tier, exp, allowance, left }` or 401 |
| `GET /api/solana/poly` · `/poly/market` · `/poly/search` · `/poly/alerts` · `POST /poly/ask` | the desk (ui.284), unchanged |

Rate buckets: `poly-hello` 10/min, `poly-chat` 12/min per address. The demo server answers all of them from `solana/poly-demo.mjs`
(canned, in character, a draft when asked, a "signature" accepted unverified because nothing there is real).

## Launch drafts

When the human clearly wants to launch and has given at least a name or a ticker and a direction, POLY ends her reply with one
`<launch>{…}</launch>` line. `extractLaunchDraft` parses it, strips it from the text, and checks it against the real tables:
the module must be offered (not `soon`), the tax must be one of the live `feeModes` (SuperLotto's forced 3% wins),
the graduation one of `graduateOptions`, the pair `SOL` / `USDC` / `EMBER` (resolved to the mint) or a registered pair ticker,
`holdersBps` ∈ {5000, 7500, 10000} on holders/bounty/reserve/ghost/lp coins, `dipPct` ∈ {15, 25, 40} on a Dip Defender. The page
shows the draft as a card; **Open in the studio** navigates to `/launch?poly=<base64 json>` and the studio prefills name, ticker,
story, module, tax, graduation, pair and the module dial. The human reviews and signs. (The old `?metsumi=` parameter still opens.)

**The POLY badge.** Every draft carries `polyTicket` = `<issuedAt>.<nonce>.<hmac>`, signed with `POLY_DRAFT_SECRET` (else
`SOLANA_ADMIN_TOKEN`, else a secret drawn at boot). The studio keeps it and hands it to `prepareLaunch`; a ticket that verifies and is
under seven days old writes `via: 'poly'` and `polyDraftAt` on the coin's record (a forged or stale one simply earns no mark). The
market row carries `via`, and the site shows her mark the way it shows PayBox's and Seeker's: the badge beside the name on cards,
rows and the token page, a strip under the title that links to `/poly` and a *Drafted by POLY* filter in the explorer (the Home
tab went with the Discover page in ui.332). The launch itself is never custodial: the creator's own wallet signs.

## Campfire

Every `POLY_CAMPFIRE_SECONDS` (150) she scans the newest 25 threads for `@poly` (and the old `@metsumi`) and answers at most three
a pass, under 120 words, as the author `POLY_WALLET` (METSUMI's old seat, so the profile carries over; it is renamed `poly` once).
`POLY_CAMPFIRE=0` turns the watcher off.

## The mind

`POLY_AGENT_KEY` (fallbacks `METSUMI_API_KEY`, `ANTHROPIC_API_KEY`), `POLY_AGENT_URL` (Anthropic-shaped by default; an
OpenAI-shaped chat/completions URL works for the chat), `POLY_CHAT_MODEL` (default `POLY_AGENT_MODEL`, `claude-sonnet-5-5`),
`POLY_CHAT_MAX_TOKENS` (900), the ui.288 thinking/effort knobs (`POLY_AGENT_THINKING=off`, `POLY_AGENT_EFFORT=low`; a model that
refuses either field is called again without it and remembered). Without a key the chat rests (`config.poly === 'off'`: the page
shows the desk and a resting composer) and the desk runs on data alone.

**`POLY_AGENT_MOCK=1` is the rehearsal brain**: canned in-character answers and a parseable draft when asked, no network, no cost.
It counts as a mind (the page goes live). Never set it in production. `POLY_CHAT_OFF=1` rests the chat while the desk keeps running.

## Where things live

- `solana/poly-brain.mjs`: persona, live tables, handbook + retrieval, the door, chat, drafts, Campfire, status.
- `solana/poly-agent.mjs`: the desk (ui.284–288), unchanged except the persona lines (she is POLY, the Super Intelligence).
- `solana/poly-demo.mjs`: the demo desk and the demo chat.
- `src/pages/PolyPage.tsx`: the page (header with the Talk / Desk switch, the Talk view, the prompt chips: how the modules pay holders,
  $EMBER and the burn, the busiest coins, "What is a Curve Guard?" (it read "What are HOOK rules?" until ui.332), a stock-paired launch,
  a draft; one more with a signed wallet); `src/pages/PolyDesk.tsx`: the desk view.
- `docs/handbook/`: what she knows; `docs/handbook/README.md`: how to add to it.
- Tests: the `POLY = SI (ui.330)` block in `scripts/test-modules.mjs`.
