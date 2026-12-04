# Side projects

A side project is a site on its own domain that owns exactly one coin on Ember. Holdfast is the first: its own name, logo and pages, one coin, launched from the side's own admin page and from nowhere else. Ember stays the engine underneath: the launch, the market, the keeper's rounds and the ledger are Ember's, read by the side's site over the API.

Unreleased. Guide to the two files (`solana/side.mjs`, `solana/side-http.mjs`), the setting, the routes and what was and was not verified.

## What a side coin is

The shape is the side's, not the caller's:

| | |
|---|---|
| Fee | 3% (`feeBps` 300) |
| Module | Citadel: the whole module side goes to the coin's own Meteora DLMM Pro pool, half as The Wall, three tenths as Bedrock, a fifth as the Farm ([dlmm-pro.md](dlmm-pro.md)) |
| Pair | SOL, so a round's pot needs no swap before it goes to work |
| Creator | nothing: no share of the fees, no add-on, no first buy inside the launch |

The admin picks the name, the ticker, the artwork, the description, the links and the graduation cap. Anything else a request carries (a fee, a module, add-ons, another creator) is not read.

## The setting

```
SOLANA_SIDES=holdfast=<admin wallet>
```

A comma list of `slug=adminWallet`. The slug is the side's name in the routes (lowercase letters, digits and dashes). The admin wallet is the only wallet that can launch the side's coin, and it is public: it is the coin's creator on chain.

`slug=adminWallet:mint` pins a coin that already exists as the side's coin, whoever launched it. Use it when a launch record was lost and recovered without its tag, or to point a side at an existing coin. A pinned side launches nothing.

An entry that cannot be read is left out, and the server says which one when it starts (`[side] SOLANA_SIDES: ...`). A misspelt entry closes its side; it never opens it to anyone. A good entry prints `[side] holdfast: admin <wallet>`.

Two more settings the side needs:

- `SOLANA_CORS_ORIGINS=https://holdfast.example` (comma list, `https://*.onrender.com` for previews): the side's origin, so its pages may read the API. Nothing set means no cross-origin header.
- `EMBER_DLMM_PRO=1`: Citadel is a DLMM Pro module. With the switch off the launch is refused in words, and the admin page says so before anything is signed.

## The routes

Mounted under `/api/solana`, live and in the demo.

**`GET /side`** lists the sides: slug, admin wallet, whether the coin exists.

**`GET /side/<slug>`** answers everything the side's site shows, in one call:

| Field | What it is |
|---|---|
| `admin` | the admin wallet |
| `deployed` | whether the coin exists |
| `terms` | the shape above |
| `open` | `{ ok, why }`: whether this server can build a launch right now (the DLMM Pro switch, read-only, demo) |
| `launch` | graduation caps on offer, the default, the opening market cap, the migration fee, the supply |
| `split` | where a trade's fee goes: Meteora's share, the platform's, and the module side divided as Citadel divides it, each as a share of the fee and of the trade. From this server's own settings (`policy.mjs`), not from a constant |
| `policy` | the DLMM Pro numbers (`/pro/status`): round interval, the wall's bids, the bedrock's band, the farm's day |
| `coin` | the coin's market row (as `/market/<mint>`), with the record's creator and launch signature; `null` before the launch |
| `pro` | the coin's DLMM Pro card exactly as `/pro/<mint>` answers it: the wall's bids, the bedrock's bands, the farm's day, the last steps |
| `ledger` | the coin's latest 200 rows of the ledger, newest first (`pro` rows with their `step`, `burn`, `holders`) |
| `days` | the whole ledger of the coin folded into days, oldest first, for charts: `inSol`, `bedrockSol`, `farmSol`, `burned`, `burnSol` add up; `wallSol` is the wall's standing after the day's last wall step, a level and not a flow |
| `ember` | this server's address and the coin's page on it |

A part that cannot be read arrives as `null` (the card, the market row) or empty (the ledger) and the answer still stands: the site draws what there is. The answer is put together at most once in four seconds per side, whoever asks; the day history once a minute. A launch that lands empties both.

**`POST /side/<slug>/launch`** is the coin's launch, in the two steps of the studio:

```
{ "action": "prepare", "creatorWallet": "<admin wallet>", "name": "...", "symbol": "...", "uri": "ipfs://...",
  "image": "ipfs://...", "description": "...", "links": { "website": "", "x": "", "telegram": "" }, "graduateUsd": 35000 }
  -> { "launchId", "transaction" (base64, unsigned by the creator), "versioned", "mint", "pool", ... }

{ "action": "submit", "launchId": "...", "signedTransaction": "<base64>" }
  -> { "signature", "mint", "pool" }
```

`uri` is the metadata address from `POST /api/upload/metadata`, `image` the address from `POST /api/upload/image`, as in the studio.

- `prepare` for another wallet than the admin's: `403`, and nothing is built.
- `submit` of a transaction the admin wallet has not signed (unsigned, signed by another wallet, not a transaction): `403`, and nothing is sent.
- The side already has its coin, or its coin is pinned: `409`.
- A second submission of the admin while one is on its way to the chain: `409`.
- Demo, read-only, Solana not configured: `503` in words, after the wallet was checked.

## Why only the admin wallet can launch

The transaction that `prepare` returns names the admin wallet as the payer and the pool's creator. Only that wallet's signature makes it valid, so a stranger who asks for it (with the admin's address, which is public) holds a transaction that cannot land. `prepare` is refused for any other wallet, so no transaction with another creator is ever built by this route.

`submit` does not leave that to the chain. Before anything else it checks the signature itself (`signedPayer` in `solana/side.mjs`: the payer of the transaction, when the payer's ed25519 signature on the message is good): a transaction the admin wallet has not really signed is answered with `403` and goes nowhere. This matters because one launch of a side is sent at a time, and sending waits on the chain for up to a quarter of a minute when the RPC stumbles: without the check, anybody could have taken the side's turn with a transaction carrying random bytes for a signature, again and again, while the admin's own launch was told to wait.

The record written when the launch lands carries `side: <slug>`. The side's coin is the oldest record that carries the tag and was created by the admin wallet, so it never changes under the site's visitors. The public launch route (`POST /launch`) drops a `side` field before it prepares anything: a coin launched in the studio is never a side's coin, whoever launched it.

## The demo

`npm run preview` answers the same routes from the fixtures. Without `SOLANA_SIDES` the demo has one side, `holdfast`, with a made-up admin wallet; its Citadel coin (KEEP) stands in for the side's coin, with three weeks of ledger history drawn for the charts (the same for the same coin every time). `GET /side/holdfast?pre=1` shows the side before its launch; on a live server `?pre=1` means nothing. The demo signs nothing: a launch is refused with `503` after the wallet check, so the admin page's closed door can be looked at with any wallet (`SOLANA_SIDES=holdfast=<your wallet>` opens it for yours). The demo server allows every origin.

## Going live

1. Set `SOLANA_SIDES=holdfast=<admin wallet>` and add the side's origin to `SOLANA_CORS_ORIGINS`. Deploy. Read the `[side]` line in the log.
2. Check `EMBER_DLMM_PRO=1` (it is, where a Citadel coin already runs) and that `GET /api/solana/side/holdfast` answers `"open": { "ok": true }`.
3. The admin opens the side's deploy page with the admin wallet, fills the form and signs once. About 0.03 SOL of rent.
4. The coin trades on its bonding curve at once. Its DLMM Pro pool is created by the keeper on the coin's first round, once $10 of fees have collected and a 45 minute price window is on record ([dlmm-pro.md](dlmm-pro.md), "The price a round acts on"). Until then the card says the pool is not there yet, and the side's site shows the ground before the first block.

## Verified, and not

Verified here: `npm run test:side` (15 tests, no chain): the setting's parsing, who may launch, the shape that reaches `prepareLaunch` whatever the request asked for, one coin once, forged and unsigned transactions refused at submit, two submissions at once, the signature check against transactions built and signed by `@solana/web3.js` (legacy, versioned, and a launch the mint has signed and the creator has not), the split's arithmetic, the day history, the one call with parts missing, the demo, and the wiring in `server.mjs` and `dbc.mjs`. The routes were called on the demo server, with the Holdfast site reading them from another origin.

Not verified here: a launch on mainnet through this route. `prepareLaunch` and `submitLaunch` are the studio's own, unchanged but for the tag; the route was run against fakes that record what they were given. Nothing here has an RPC or a key. The first real launch is the first time the whole path runs: read the transaction in the wallet before signing (one new mint, one pool, Ember's memo, the admin wallet as payer).

## Files

| File | |
|---|---|
| `solana/side.mjs` | the setting, the coin of a side, who may launch, the launch body, who signed a transaction, the split, the day history, the answer. Pure. |
| `solana/side-http.mjs` | the routes, the caches, the demo's history. |
| `tests/side.test.mjs` | `npm run test:side`, part of `npm run check`. |
| `server.mjs` | mounts the routes before the demo handler, drops `side` on the public launch route, prints the sides at start. |
| `solana/dbc.mjs` | `prepareLaunch` takes `side` and writes it into the record. |
