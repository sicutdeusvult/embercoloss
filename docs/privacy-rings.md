# Red Packet and Blackout: launch modules on Solana Privacy Rings

Two holder modules that pay in SOL through **Solana Privacy Rings**, the shielded pool Helius opened on mainnet on 10 November 2026 (program `ring1GaLCuJnkUMVkX2JeZLTTX17wKsV4fZmPVzXANW`, user registry `regy3WAeRXMYuMYxr5iK3Bf9Arr3PcxGxyzAddbiqDQ`, SDK `@heliuslabs/spr`, pinned to `0.9.0-alpha`). They replace nothing: every other module works as before, and with the switch off (the default) these two show as "soon" and no code path of theirs moves money.

| | 🧧 Red Packet | 🌑 Blackout |
|---|---|---|
| Cadence, floor | every 60 min, pot of $10 or more | every 240 min, pot of $10 or more |
| Who is paid | up to 45 holders in the Ring, an even draw when there are more | 15 holders in the Ring: one winner drawn by tickets, up to 14 decoys drawn by tickets |
| How much | 25% of the pot by ticket, 75% by luck (ticket × r²) | the winner takes 80%, the decoys share 20% equally |
| On chain | 1 public deposit, 3 private transfers of 15 | 1 public deposit, 1 private transfer of 15 |
| Helius credits per round | about 3,130 | about 1,070 |

A ticket is `⌊√whole tokens⌋ + 1`, the SuperLotto weight. Both modules take the holder-module share of the tax (the same as Holder rewards at 100%), and the creator receives nothing from the creator side.

## What the chain shows, and what it does not

The default Ring is confidential, not anonymous. Helius' own table: a private transfer has a **public sender and recipient** and a **private asset and amount**; a deposit and a withdrawal are public in full. `tests/rings.test.mjs` holds the adapter to that: in a built transfer every recipient's wallet is in the transaction bytes and no amount is.

| | Public | Private |
|---|---|---|
| The round's pot | yes: the deposit, with the round's commitment in its memo | |
| Which wallets were sent an envelope | yes | |
| What an envelope holds | | until the round opens (7, 30 or 90 days, chosen at launch) |
| Who won a Blackout round | | until the winner withdraws it in one piece, or the round opens |
| A holder taking SOL out | yes: wallet and amount | |

So the modules hide **how much**, never **that**. Every screen and both blurbs say so.

**Who knows the amounts of a sealed round:** Ember's keeper (it builds the transfers), the attested prover enclave run by Helius (it sees the witness to make the proof), and each recipient for their own envelope. Not the chain, explorers, other holders, or this site's visitors. `POST /api/solana/sealed/mine` gives a wallet its own amounts only against a message it signed.

**The vault is the keeper's.** A coin's vault is an ed25519 identity derived from `EMBER_RINGS_SEED` and the pool. Between the deposit and the last transfer of a round (seconds to a few minutes) the pot sits in it, and whoever holds the seed can spend it. That is the same trust a holder round already places in the platform wallet, for a shorter time.

## A round, step by step

`solana/sealed.mjs` runs it; `solana/sealed-core.mjs` is the pure part anyone can re-run.

1. **Plan.** The largest holders (top `SOLANA_SEALED_MAX_SCAN`, 0.005% of the held supply or more, the usual exclusions) are looked up in the Ring's registry. Those with a record are the round's members; the snapshot (wallet, balance) is public and is published with the round.
2. **Commit.** `commitment = sha256(domain ‖ pool ‖ round ‖ mode ‖ params ‖ snapshotHash ‖ secret)`. The secret is derived from the seed, never stored. The commitment rides in the clear in the memo of the deposit (42 bytes, tag `EMBR`).
3. **Fund.** One public deposit from the platform wallet into the coin's vault. Status `funding`, then `funded` once the deposit is **finalized**.
4. **Entropy.** The blockhash of the first finalized block at or after `deposit slot + 32`. It did not exist when the commitment landed, and the rule leaves the keeper nothing to pick.
5. **Allocate.** `seed = sha256(domain ‖ secret ‖ blockhash ‖ pool ‖ round)` drives an integer-only allocation that sums to the pot to the lamport. The Merkle root of the salted envelopes is written down before anything is delivered.
6. **Deliver.** Private transfers of up to 15 recipients, in an order shuffled by the seed. Status `delivering`, then `sealed`.
7. **Unseal.** When the seal period ends the keeper publishes the secret and every envelope. Status `unsealed`. Opening needs the seed, not the Ring, so it happens on its date with the switch off too; under a different seed the round stays sealed and the log says why.

A recipient the Ring refuses at delivery (the record is gone, the wallet was blacklisted meanwhile) keeps their envelope inside the vault: it joins the next round's pot (`carryIn`), and the opened round shows it.

**Exactly once.** Every transaction's signature is written to the round file before it is sent. A send with an unknown outcome is looked up (`signatureOutcome`), never rebuilt, until its blockhash has expired. One round is open per coin at a time; the next pot waits. A restart in the middle of a delivery resumes from the file. With the emergency latch on, nothing is sent.

## The Ring needs members

A private transfer to a Solana address resolves the recipient's shielded keys in the registry, so only a wallet with a record can be sent an envelope. Joining is one ordinary (legacy) transaction from the coin page or Portfolio, once per wallet, about 0.0016 SOL of rent; the record is permanent and serves every sealed coin on Ember.

A round among very few wallets hides nothing, and a pot must never wait on a third party. So a round is paid as an ordinary **public holder round** in the pair token when:

- fewer than `SOLANA_SEALED_MIN_SET` (5) eligible holders are in the Ring. The coin page shows how many more are needed;
- the Ring has been unreachable for `SOLANA_SEALED_WAIT_HOURS` (6). Until then the pot waits and the page says so;
- Privacy Rings are switched off on the server.

On an $EMBER pair a sealed round would mean selling $EMBER for SOL, so such a coin pays its holders in $EMBER instead (new $EMBER pairs are Burn only anyway). A Council can vote a coin **out of** a sealed module, not into one: a sealed module needs a seal period chosen at launch.

## The holder's side

`src/lib/rings.ts` (browser, self-contained, the SDK loaded on demand) and `src/components/Sealed.tsx`.

- **Join.** The wallet signs the SDK's key-derivation message (twice: keys that do not come back the same are refused, since they could never be derived again) and one legacy transaction that writes its two public Ring keys.
- **Open the private balance.** Two message signatures, never a transaction: the derivation message (the keys stay in the tab's memory and are gone when it closes) and a session message for this site's gateway (below). The balance is decrypted in the tab.
- **Withdraw.** Private balance to the same wallet's public balance. It is a **version 1 transaction** (4,096 bytes; live on mainnet since epoch 1035, 15 September 2026), signed once by the wallet as fee payer and owner. No relayer, no server key. One withdrawal spends up to 40 envelopes.
- **My envelopes** (Portfolio, Private): every envelope the wallet was sent, with its amount and a Merkle proof it can hand to anyone.

**Wallets and version 1.** The page reads the versions the connected wallet lists under the Wallet Standard `solana:signTransaction` feature and says so before any proof is paid for. Support is uneven as of November 2026: Backpack announced it; Phantom documents exactly this feature check and adds that Ledger does not sign version 1 transactions, even through Phantom, and that an extension test says nothing about its mobile app or embedded wallets. A wallet can therefore list version 1 and still fail at signing: the page then says a hardware wallet may be the reason. Nothing is lost in any of these cases. A private balance has no deadline, and its keys come from the wallet's own signature over a fixed message, so the same key in a wallet that signs version 1 can withdraw here later.

**What a withdrawal reveals.** Wallet and amount, and the page says so next to the button. Taking a Blackout prize out in one piece therefore shows who won; taking several envelopes out together, or later, says less about any one of them.

## Verifying

- **Coin page.** An opened round has "Re-run this round in my browser": the browser loads `sealed-core.mjs`, recomputes the snapshot hash, the commitment, the allocation, the root and every envelope, and checks the deposit memo on chain through the RPC.
- **`npm run sealed:verify -- <site> <mint|pool> <round> [--rpc <url>]`.** The same from a terminal, with your own RPC for the chain side: the deposit carries the commitment and the pot, the entropy block is the right one, every transfer landed. `--proof <file>` checks one envelope against its root. Exit code 1 when anything fails.
- **While a round is sealed** a holder can prove their own envelope: the salted leaf and its path to the published root.

What verification proves: the draw was fixed before its luck existed, the luck came from the chain, and the published envelopes are the ones committed. What it cannot prove by itself is that the private transfers carried those amounts; each recipient can check their own against their private balance.

## Switching it on

Nothing here has run against mainnet from the build environment. The tests drive the real SDK against local mocks and prove what the code builds, signs and refuses; only the chain can say whether it accepts the result. So the order matters.

1. `npm install` (adds `@heliuslabs/spr@0.9.0-alpha`; Node 22.16 or newer as before).
2. Set `EMBER_RINGS_SEED` to 32 random bytes (`openssl rand -hex 32`). **Keep it for as long as the site exists and back it up apart from the server.** It derives every coin's vault key and every round's secret: lose it and sealed rounds can never be opened and vault balances cannot be reached; change it and the engine refuses to continue (`RINGS_SEED_CHANGED`) rather than draw a round again.
3. A Helius key: `HELIUS_API_KEY`, or a Helius URL already in `SOLANA_RPC_URL(S)`, or `EMBER_RINGS_RPC_URL`.
4. **`npm run rings:spike`** with real money, small amounts (0.1 SOL at most without `--force`): `--view`, `--register`, `--deposit 0.01`, `--pay 0.004`, `--withdraw recipient`, `--withdraw vault`. Every step uses the calls a round uses, prints the signature before sending and waits for the chain. Go on only when all of them confirm and the deposit's memo reads back from the chain.
5. `EMBER_RINGS_LIVE=1`. The two modules open for launches; the launch form offers the seal period. A deployment that sets `SOLANA_MODES_ALLOWED` offers only the modules it names: add `redpacket,blackout` there too.
6. Launch one small coin on each module, join the Ring with a handful of wallets, and watch a round on the coin page and in the keeper log.

`npm run sealed:sim` shows what a coin's rounds would look like (who gets what, how lumpy the luck is, credits) on the in-memory Ring, with no network and no money.

### Environment

| Variable | Default | |
|---|---|---|
| `EMBER_RINGS_LIVE` | off | the switch |
| `EMBER_RINGS_SEED` | none | root of every vault key and round secret, 64 hex characters |
| `HELIUS_API_KEY` / `EMBER_RINGS_RPC_URL` | from the RPC pool | RPC, indexer and prover are one Helius URL under `/v1/spr` |
| `EMBER_RINGS_NETWORK` | `mainnet` | or `devnet` |
| `EMBER_RINGS_INDEXER_URL`, `EMBER_RINGS_PROVER_URL` | none | overrides for a self-hosted stack |
| `EMBER_RINGS_PRIORITY_LAMPORTS` | 50000 | priority fee of a keeper transaction |
| `EMBER_RINGS_GATEWAY` | on | `0` turns the browser gateway off (holders then cannot read or withdraw here) |
| `EMBER_RINGS_PROOFS_PER_DAY` / `EMBER_RINGS_READS_PER_DAY` | 300 / 30000 | the gateway's budget for the whole server, per UTC day |
| `EMBER_RINGS_PROOFS_PER_WALLET` / `EMBER_RINGS_READS_PER_WALLET` | 8 / 600 | one wallet's allowance inside it |
| `SOLANA_REDPACKET_MINUTES`, `_MIN_USD`, `_ENVELOPES`, `_LUCK_BPS` | 60, 10, 45, 7500 | envelopes 15 to 150, in transfers of 15 |
| `SOLANA_BLACKOUT_MINUTES`, `_MIN_USD`, `_WINNER_BPS` | 240, 10, 8000 | winner 50% to 99% |
| `SOLANA_SEALED_MIN_SET` | 5 | fewer members than this: a public round |
| `SOLANA_SEALED_MAX_SCAN` | 1000 | largest holders checked against the registry |
| `SOLANA_SEALED_WAIT_HOURS` | 6 | how long a pot waits for an unreachable Ring |
| `SOLANA_SEALED_ENTROPY_SLOTS` | 32 | slots between the deposit and the entropy block |
| `SOLANA_SEALED_KEEP_DAYS` | 90 | an opened round's file is kept this long (30 at least), then only its summary line |
| `SOLANA_SEALED_CENSUS_S` | 600 | how often the coin page's "holders in the Ring" count is refreshed |
| `EMBER_RINGS_SIM` | off | the in-memory Ring of the tests and the demo. Refused on a production server |

A round's parameters are part of its commitment, so changing a variable never re-draws an old round. The blurbs take their numbers from the engine; their Chinese text matches the defaults only.

## What it costs

Helius prices a read at 10 credits and a proof at 1,000. A deposit needs no proof.

| | per round | per day and coin |
|---|---|---|
| Red Packet, hourly, 45 envelopes | 3 proofs and a few reads, about 3,130 credits; 4 transactions | about 75,000 credits |
| Blackout, every 4 hours | 1 proof, about 1,070 credits; 2 transactions | about 6,400 credits |

The platform wallet pays the network fee of every keeper transaction; a recipient pays nothing to receive. Holders' reads and withdrawals go through the gateway on the server's key: a withdrawal is one proof. The two daily budgets bound that at `300 × 1,000 + 30,000 × 10 = 600,000` credits a day at the defaults; set them to what your plan can carry.

The Ring's tree has a fee schedule (`feePerNullifier`) that the SDK creates as sponsored, zero today. The Ring's fee authority can change it. The engine does not model a tree fee, so re-run `rings:spike` after an SDK update and compare balances.

## The browser gateway

A holder's balance is read and spent in the browser, and the indexer and the prover sit behind the server's Helius key, so `/api/solana/rings/gw` relays them. It is not an open relay:

- a wallet first posts a signed session message (`Ember · private balance session`, wallet, time) to `/rings/gw/session` and gets a half-hour token, **only if it has a record in the Ring's registry**. The token is an HMAC under a key derived from the seed: nothing is stored and every instance accepts it;
- every forwarded request needs that token and is counted against the wallet's allowance and the server's budget, on top of per-IP rate limits;
- only read methods of the indexer and the prover's own routes pass; the visitor's token, cookies and address are never forwarded, and a visitor cannot bring an API key;
- proof requests are encrypted by the SDK to the attested enclave, so the server forwards bytes it cannot read. The signed enclave policy the SDK checks is served as a copy (`/rings/gw/tee-policy/<network>.json`); the SDK verifies its signatures against keys pinned in the SDK.

The gateway is same-origin: the page and the API must be served by the same host, as on embercurve.fun.

## Operating

| | |
|---|---|
| `GET /api/solana/rings/status` | the switch, why it is off, program ids, the modules' numbers, today's gateway use |
| `GET /api/solana/status` → `rings` | the same switch in the server status |
| Keeper log | `🧧` / `🌑` lines per round, `🔓` when a round opens, `🔒` when a due round cannot open |
| `npm run sealed:vault` | every coin that ran a sealed round: rounds, SOL, what its vault carries |
| `npm run sealed:vault -- <mint>` | what is written down next to what the vault really holds (indexer read, no proof) |
| `npm run sealed:vault -- <mint> --drain` | everything the vault holds back to the platform wallet in one public withdrawal. Refused while a round is open, and safe next to a running keeper: the coin opens no round while it is under way, and a run that dies after sending is booked by the keeper's next tick. The SOL stays owed to the coin (its carry) and the coin page shows the withdrawal |
| `npm run sealed:vault -- <mint> --topup 0.05` | adds SOL to a vault, for a round that stays open on `RINGS_INSUFFICIENT` because someone withdrew by hand |

**Disk.** A round's file is about 80 bytes per Ring member plus 2 KB, and 80 bytes per envelope more once opened. An hourly Red Packet coin with 100 members writes about 240 KB a day and levels off near 30 to 40 MB with a 7-day seal and the default 90 days of keeping; with 1,000 members, ten times that. Raise `SOLANA_REDPACKET_MINUTES` or lower `SOLANA_SEALED_KEEP_DAYS` if the disk is small.

**Backups.** `<data>/sealed/` (the rounds) sits next to `solana-launches.json` and is **not** in `/admin/export`. A sealed round whose file is lost can never be opened, and an open round whose file is lost is not finished: back the directory up with the rest, and the seed apart from it. `<data>/rings/` holds each vault's synced notes, encrypted with a key from the seed; losing it only costs a rescan.

**Deploys.** A round in progress survives a restart; nothing needs draining first.

## Limits, stated plainly

- **Not tested on mainnet.** See "Switching it on". The SDK is an alpha (`0.9.0-alpha`) and is pinned exactly; the tests reach into a few of its internals by file path, so a release that moves them fails loudly in `npm run check`, not in production.
- **Recipients are public.** Blackout's decoys exist because of it. A winner who withdraws the prize at once is visible.
- **The keeper knows the amounts**, and so does the prover enclave. This is privacy from the public, not from the operator.
- **Withdrawals need a wallet that signs version 1.** Not every wallet does yet, and hardware wallets may not.
- **Many small envelopes.** An hourly Red Packet gives an active holder up to 24 notes a day; a withdrawal spends 40. The SDK can merge notes; this build does not use it.
- **The emergency latch.** With `EMERGENCY_FEES_ENABLED` on, the keeper sends no Ring transaction, and the public RPC proxy refuses version 1 transactions, so holders cannot withdraw through this site until it is off. Balances are untouched.
- **A different origin for the API** would need CORS for the SDK's `Spr-Tee` headers and the session header. Not built.
- **Transaction readers.** Unrelated to these modules but worth a look in the same release: most of the codebase already reads transactions with `maxSupportedTransactionVersion: 255`, and three readers still pass `0`: the agent launch payment (`solana/agent-launch.mjs`), points (`solana/points.mjs`) and the agent token list (`solana/agent-tokens.mjs`). Since 15 September 2026 a version 1 transaction read that way returns an error.

## Files

New: `solana/rings.mjs` (the adapter and the in-memory Ring), `solana/sealed.mjs` (the engine), `solana/sealed-core.mjs` + `.d.mts` (the verifiable core, also loaded by the browser), `solana/sealed-http.mjs` (routes and gateway), `solana/sealed-demo.mjs` (sample rounds for the demo server), `src/lib/rings.ts`, `src/components/Sealed.tsx`, `src/styles/sealed.css`, `scripts/rings-spike.mjs`, `scripts/sealed-sim.mjs`, `scripts/sealed-verify.mjs`, `scripts/sealed-vault.mjs`, `tests/sealed.test.mjs`, `tests/rings.test.mjs`, `tests/sealed-route.test.mjs`, `tests/rings-browser.test.mjs`.

Changed: `solana/modes.mjs` (the two modules, the sealed branch of `routeShare`, the census, the drain credit), `solana/dbc.mjs` (`sealDays` on the launch record and the market row), `solana/policy.mjs`, `solana/keeper.mjs` (upkeep, treasury obligations), `solana/events.mjs`, `solana/demo.mjs`, `solana/partners.mjs` (both are in the holders family), `solana/agent-launch.mjs` (their names in the agent API's coin list; agents are not offered them), `server.mjs` (routes, status, demo rounds), `src/lib/api.ts`, `src/lib/zh.ts`, the launch form, the coin page, Portfolio, How it works, the feed and the home page's colour maps. Under the Foundry look the boxes of the sealed cards take the look's own corners (`src/styles/sealed.css`).

Checks: `npm run test:sealed` (28 engine tests on the simulated Ring, 14 adapter and gateway tests against the real SDK, 6 runs of the fee router end to end, 10 browser-library tests) is part of `npm run check`, with four blocks in `scripts/test-modules.mjs`.

## The entrance page

`/` has one door (`src/pages/IntroPage.tsx`, `src/lib/emberBed.ts`, `src/styles/intro.css`): the wordmark as a bed of coals (one WebGL fragment shader, pointer heat, a single ignition on load), one sentence, and one way in, **Enter Ember**, to `/markets` (the Enter key does the same; a `?ref=` in the address is carried along). It replaces the two-door front page: the page has no navigation and no outside link, and `scripts/test-modules.mjs` holds it to exactly one link.

The page wears the look the site wears (`src/lib/look.ts`). In Foundry, the default, the word is EMBER in the rail's own caps, the headline and the readout are set in the same signage face, and the way in is a plate with a cut corner; in the classic workspace the word is the lowercase wordmark and the way in is a pill. On a screen 960 px wide or more the two sentences stand beside the headline, and the word takes the height the text around it leaves free, at most half the screen, so nothing overlaps on a short laptop window. Links that meant "home" inside the app point at `/markets`. With reduced motion the coals are a still frame; without WebGL the word stays as plain text. The two lines under the button are live: what coins on Ember have paid out so far and the latest payout from the feed.

## Sources

- Helius, Privacy overview and pricing (reads 10 credits, proofs 1,000; private asset and amount, public sender and recipient): https://www.helius.dev/docs/privacy
- Helius, Introducing Solana Privacy Rings (10 November 2026): https://www.helius.dev/blog/solana-privacy-rings
- SDK and programs: https://github.com/helius-labs/privacy-rings
- Solana, Larger Transaction Sizes (version 1 transactions, SIMD-0296 and SIMD-0385): https://solana.com/upgrades/larger-transaction-sizes
- Chainstack, Solana transaction v1 (activation at the first slot of epoch 1035, 15 September 2026): https://docs.chainstack.com/docs/solana-transaction-v1
- Phantom, Wallet Standard: checking version 1 signing support, and Ledger: https://docs.phantom.com/developer-powertools/wallet-standard
- Solana Compass, Backpack adds version 1 support (2 October 2026): https://solanacompass.com/news/backpack-wallet-adds-solana-v1-transaction-support-and-launches-ai-search
- Ring Explorer, what an observer sees of the Ring: https://ringexplorer.com/

