# ui.278 · Meteora DBC 0.2.2: the cutover build

Meteora's program 0.2.2 (`create_config2`, Token-2022 transfer fees on the base and the quote mint) is live since 16 October 2026, 11:00 UTC+8,
with SDK 2.0.0. This build runs that SDK. Everything else was ready since ui.257 (`solana/dbc-sdk.mjs`, the compat layer): the same code
now takes the 2.0 branch everywhere.

## What changes by itself when this build is deployed

- Launches: every new config is made with `create_config2` (`DBC_CONFIG_V2` unset = auto; `1` pins it; `0` forces the legacy `create_config`,
  which the program still answers for plain pairs). The configs already on file are reused as before.
- The Toll modules (🛂 Tollgate, 🪞 Reflection, 🎟️ Turnstile) are open in the studio: the toll is written on the mint by `create_config2`
  (Partner withholds, authority revoked at migration). The gate is `economics.toll.ready` = the SDK builds `create_config2` and the program
  has not refused it.
- 🔔 IPO Bell and the Floor four still ask for a pre-IPO pair, so they open with the pairs below.
- Quotes on a Token-2022 pair carry the transfer-fee context (`getSwapQuoteTransferFees`): what reaches the curve is the amount after the
  pair's fee, and `minimumAmountOut` is what the buyer receives after it, as the program now checks.

## The pre-IPO pairs (PreStocks, Tessera)

The program accepts a quote mint that charges a transfer fee only through `create_config2` **with a Meteora token badge**. The badge is
Meteora's to create. Nothing else locks these pairs any more:

- `pairLock` is `badge` until the badge exists, then open. The badge watch reads the 13 badge PDAs 15 s after boot and every ten minutes
  and unlocks a pair the moment Meteora creates its badge: no script, no deploy.
- `npm run solana:prestocks` re-verifies every pre-IPO mint (fee, authority, badge) and prints the exact list to send Meteora
  ("ask Meteora for token badges on: …"). `npm run dbc:v2` is the report: SDK generation, `create_config2` available, every pair's path;
  `npm run dbc:v2 -- --probe` simulates one `create_config2` against the program.
- The 13 mints, for the ask: PreStocks `PresTj4Yc2bAR197Er7wz4UUKSfqt6FryBEdAriBoQB` (Anduril), `Pren1FvFX6J3E4kXhJuCiAD5aDmGEb7qJRncwA8Lkhw`
  (Anthropic), `PreZad18qfPtbxNpMtMuAuX2zVpvkEU8DnJx56faCWd` (Figure AI), `PreLWGkkeqG1s4HEfFZSy9moCrJ7btsHuUtfcCeoRua` (Kalshi),
  `PrekqLJvJ3qVdXmBGDiexvwUTF4rLFDa6HWS4HJbw9S` (Neuralink), `PreweJYECqtQwBtpxHL171nL2K6umo692gTm7Q3rpgF` (OpenAI),
  `Pre8AREmFPtoJFT8mQSXQLh56cwJmM7CFDRuoGBZiUP` (Polymarket), `PreANxuXjsy2pvisWWMNB6YaJNzr7681wJJr2rHsfTh` (SpaceX),
  `PreC1KtJ1sBPPqaeeqL6Qb15GTLCYVvyYEwxhdfTwfx` (xAI), `Pre9atBqkocK1QngFy7Q7zvyQictEFpXdLi6bZ2qnYy` (Oura); Tessera
  `TSPXcLV76s6V2zDiZQ18kBfcbnjaE2ZzNT3ga2Pd99v`, `TKLSidmLVt3cqGaaodG8tyRzoANfQwoh67AccjmubeZ`, `oPAiAikWTaFj9RYoRFD35ccfwhnMcB3ThgBZRHSkjTZ`.

## After the deploy

1. `npm run dbc:v2 -- --probe`: expect `SDK v2 (2.0.0)`, `create_config2 available`, the probe accepted.
2. `npm run solana:prestocks`: the fee state and the badge of every pre-IPO mint; send Meteora the list it prints for the ones without one.
3. Launch one plain coin: the keeper log says `config2` for the config; `/api/solana/quotes` → `economics.dbc` shows `sdk: v2`, `program: true`.

## What was renamed

The studio and the pairs page said "from Oct 16" / "opens Oct 16" on a locked pair or module when the server lacked SDK 2.0. The date is
history: the chip is now "needs DBC 0.2.2", the sentences say "once this server runs Meteora DBC 0.2.2 (SDK 2.0)". With this build deployed
neither shows; they return only if an older SDK is ever installed again.
