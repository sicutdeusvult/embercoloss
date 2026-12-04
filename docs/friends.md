# 👾 Friends · a coin paired with a pixel collection, every pixel on chain

Friends is an Ember module (ui.314). The creator describes a collection in the studio, the agent draws it, the coin launches as a
**4% toll coin** (a Token-2022 transfer fee written on the mint by Meteora, on the curve and after graduation, on every venue,
forever) and the collection mints on chain in the open after the launch. Every Friend out in a wallet is the deed to a fixed slice of
the coin's supply locked in the vault: stake that many coins for a random Friend, hand one back for its coins, reroll for another.
Friends trade on Tensor and Magic Eden like any Metaplex Core NFT (4% royalty). The toll goes to the holders or burns (the creator's
pick); the pool-fee side pays the coin's holders like Reflection.

## What is on chain

| thing | where | written by |
| --- | --- | --- |
| the coin | a DBC launch with `toll: { bps: 400 }` (always 400 for this module) | the creator's launch transaction |
| the mint rent | a SOL transfer creator → platform wallet in the launch transaction (`friendsFeeLamports`, printed in the studio) | the creator |
| the collection | a Metaplex Core collection, Royalties 400 bps to the creator (or `FRIENDS_ROYALTY_TO=platform`), `ProgramAllowList` = Tensor + Magic Eden + System + the vault program | the keeper (platform key = update authority) |
| the vault | `programs/friends-vault`: `["config", mint]`, the escrow, the registry, one slot per Friend, tickets | the keeper (platform key = authority) |
| the atlas | `["atlas", config]`: the palette and every trait layer's pixels in the module's encoding (`PXA1`, run-length), written in 900-byte chunks and **sealed** | the keeper, once |
| the Friends | Core assets owned by the escrow, `SYMBOL #n`, uri `https://embercurve.fun/f/<mint>/<n>.json` | the keeper, batches of 4 |
| each Friend's traits | 8 bytes in its slot (`RegisterAsset { index, traits }`) | the keeper, batches of 6 |

The image of a Friend is `compose(atlas, traits)`: deterministic, so anyone can redraw the whole collection from the chain alone.
The URLs on the assets are a mirror of that (`/f/<mint>/<n>.json|.svg|.png`, `/f/<mint>/atlas.json|.bin`, `/f/<mint>/collection.json`),
served by this server from the same two facts. `solana/friends-art.mjs` holds the encoding and the renderers; the coin page links the
atlas account and prints its sha256 next to the design's.

## The agent

`solana/friends-art.mjs`: the plan (palette, layers, variant names and weights, the body's anchor box; JSON) then one call per layer
that paints its variants as a plain sheet (`# <variant name>` then one row of palette characters per line; ui.317: JSON strings lost
their commas on long layers). The reader takes the sheet form, JSON, broken JSON, or bare rows. Every row is validated and repaired
where honest (a short row padded, a long one cut, an unknown character transparent); a layer that comes back unusable is asked once
more, then the design fails in words. Limits:
canvas 16/24/32, 2 to 8 layers, 2 to 16 variants a layer, 62 colors, 10 to 2000 Friends, 600 characters of description.

| env | default | |
| --- | --- | --- |
| `FRIENDS_AGENT_KEY` | `POLY_AGENT_KEY` / `METSUMI_API_KEY` / `ANTHROPIC_API_KEY` | the Anthropic key |
| `FRIENDS_AGENT_MODEL` | `claude-sonnet-5-5` | |
| `FRIENDS_AGENT_MOCK` | off | a procedural collection instead of the agent (it takes its hue from a color word in the description: lava, ocean, forest, gold, violet, rose, ash): the suite, the smoke, a studio without a key. Never for a launch in production. |
| `FRIENDS_DESIGNS_PER_WALLET_DAY` / `FRIENDS_DESIGNS_PER_DAY` | 5 / 100 | the quota (the agent is billed per call) |

Drafts live in `.data/friends-designs/<id>.json` for 72 hours unless launched; a launched design is pinned to its coin with the whole
assignment (`assignTraits(atlas, supply, mint)`, deterministic, unique while the layer space allows).

## The module

| env | default | |
| --- | --- | --- |
| `FRIENDS_PROGRAM_ID` | unset = Friends closed | the deployed `programs/friends-vault` (see its DEPLOY.md) |
| `FRIENDS_MINT_LAMPORTS_PER_NFT` | 5,500,000 | the mint rent the creator pays per Friend (the Core asset, the slot, the registry entry) |
| `FRIENDS_STAKE_FEE_SOL` / `FRIENDS_UNSTAKE_FEE_SOL` / `FRIENDS_REROLL_FEE_SOL` | 0 / 0 / 0.01 | the vault's SOL fees, to the platform wallet |
| `FRIENDS_ROYALTY_TO` | creator | `platform` sends the 4% NFT royalty to the platform wallet |
| `FRIENDS_ROYALTY_ALLOWLIST` | Tensor (TSWAP, TCOMP), Magic Eden (M2, MMM) | comma-separated program ids; System and the vault program are always added |
| `FRIENDS_TX_PER_VISIT` | 8 | transactions one visit of the lane may send |
| `FRIENDS_WATCH_SEC` | 10 | the keeper's Friends watch cadence (the build goes on, the draws land) |
| `FRIENDS_OFF` | off | `1` closes the module without unsetting the program |
| `SOLANA_DEMO` | off | the demo server: the module is open on the mock with a demo coin (Lava Spirits), no program, no transactions |

The build after a launch: `collection` → `atlas` (Initialize, CreateAtlas, the chunks, SealAtlas) → `mint` → `register` → `open`,
bounded per visit, resumed where it left off (the chain refuses repeats; `registeredIndices` re-reads the registry). State in
`${pool}#friends`. A 666 collection is roughly 1 + 1 + 1 + 3 + 1 + 167 + 111 = 285 transactions, about six minutes on the watch.

Draws: a stake writes a ticket; after `delay_slots` (2) the watch computes the draw from the SlotHashes sysvar and the registry and
fulfils it (permissionless: the holder can also claim from the page, `/api/friends/<mint>/tx/claim`).

## The shell

```
npm run friends -- smoke                      the fake chain, the mock agent: design, launch, build, stake, draw, unstake, reroll
npm run friends -- design "<description>"     ask the agent (or the mock) and write samples + a contact sheet to .tmp-friends/<id>/
npm run friends -- status [<coin>]            every Friends coin's shelf, the chain's counts when the RPC is configured
npm run friends -- kick <coin> [--dry]        one visit of the lane now
npm run friends -- render <coin> <n>          one Friend's SVG (or PNG with --out x.png)
npm run friends -- e2e                        the REAL programs on a local validator (WSL): see scripts/friends.mjs
```

## The API

`GET /api/friends/ready` · `POST /api/friends/design` · `GET /api/friends/design/<id>[?supply=]` · `GET /api/friends/design/<id>/<k>.svg`
`GET /api/friends/<mint>` (the shelf) · `GET /api/friends/<mint>/gallery?page=&per=&state=` · `GET /api/friends/<mint>/wallet/<owner>`
`POST /api/friends/<mint>/tx/stake|unstake|reroll|claim` (unsigned, for the wallet) · `POST /api/friends/<mint>/tx/submit`
`GET /f/<mint>/collection.json` · `/f/<mint>/<n>.json|.svg|.png` · `/f/<mint>/atlas.json|.bin`
