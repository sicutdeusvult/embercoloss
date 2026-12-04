# 👻 Ghost and 🕶️ Veil: private holder rewards (ui.187)

Two holder modules that pay the way nobody can trace. Both are Solana-native: plain ed25519 arithmetic, no sidechain, no beta protocol, no extra signer. Any pair Ember lists works (SOL, USDC, a stock, anything registered).

## What they hide

On chain, a normal holder round is a list: the platform wallet paying wallet A, wallet B, wallet C, with the amounts. Anyone can read who holds the coin and who got what.

- **Ghost** hides the *recipient*: a holder who went ghost is paid at a one-time address that appears once and belongs, as far as the chain can tell, to nobody. The amount and the moment are still those of the round.
- **Veil** hides the *recipient, the amount and the moment*: every ghost holder's share is cut into equal notes ($5, $10 or $25, chosen at launch) and every note is paid on its own, to a fresh one-time address, at a random moment inside the next interval. On chain: the platform paying a stream of equal notes to addresses that appear once, at moments that belong to no round.

What neither hides: that the platform wallet paid *someone*, and the total it paid over time. Ember itself knows the holder list (it has to compute shares) and the meta-addresses; it never stores which one-time address went to which wallet, and the public log carries none of it.

## Going ghost (the holder)

`/ghost`. The wallet signs `Ember · ghost · v1 · <wallet>`. From that 64-byte signature the browser derives, deterministically (so any device recovers the same keys):

- a **spend key**: scalar `a = clamp(SHA-512("ember-ghost-v1:spend" ‖ sig)[0..32]) mod L`, public `A = a·G` (ed25519);
- a **scan key**: x25519 secret `clamp(SHA-512("ember-ghost-v1:scan" ‖ sig)[0..32])`, public `scanPub`.

The **meta-address** is `base58(A ‖ scanPub)` (64 bytes). The wallet signs `Ember · ghost · register · <wallet> · <meta>` and `POST /api/solana/ghost/register { wallet, meta, signature }` stores it (`.data/solana-ghost.json`). Leaving: `POST /api/solana/ghost/leave` with a signature of `Ember · ghost · leave · <wallet>`. Status: `GET /api/solana/ghost/status/:wallet` (also the ghost count).

The private keys live in the tab's memory only; "Unlock my ghost book" asks for the first signature again.

## Paying a ghost (the keeper)

For each registered holder in a round (`solana/ghost.mjs`, `ghostify`): draw a fresh ephemeral x25519 key `r`, `R = x25519(r)`, `shared = x25519(r, scanPub)`, tweak `t = SHA-512("ember-ghost-v1" ‖ shared) mod L`, one-time address `P = A + t·G`. The recipient row becomes `{ owner: P, ghostOf: wallet, ephemeral: R, memo: "ghost:<R>", dustLamports }`. `payQuote` pays P as any other recipient (the ATA created when needed), adds a memo instruction `ghost:<R>` and, for SPL rewards, `SOLANA_GHOST_DUST_LAMPORTS` (2,500,000 by default, about $0.4) so P can later pay its own sweep. SOL rewards need no dust.

After the payer answers, `unghostify` puts the real wallet back on every row for the carry books (`owed`, the $2 floor and so on keep working per wallet) and appends the ghost rows to the public log `.data/solana-ghost-payouts.json`: `{ id, at, R, to, mint, raw, symbol, pool, sig }`, never the wallet. `recordWalletPayouts` skips ghost rows, so no wallet page on Ember shows them.

`GET /api/solana/ghost/log?since=<id>&limit=` serves the log, newest first.

## Finding and sweeping (the holder)

The browser scans the log: for every row, `t = H(x25519(scanPriv, R))`, `P' = A + t·G`; a match means the payout is theirs and the one-time secret is `(a + t) mod L`. `GET /api/solana/ghost/balances?addrs=…&mint=` shows what each one-time address holds now.

A sweep: `POST /api/solana/ghost/sweep { action: 'prepare', from: P, to, mint }` builds an unsigned transaction whose fee payer is P: the reward (transferChecked to `to`'s ATA, created by P when missing), the ATA closed (its rent back to P), then every lamport above the fee to `to`. The browser signs it with the scalar (RFC 8032 with a raw scalar: `signWithScalar`; any ed25519 verifier accepts it) and `{ action: 'submit', signedTransaction }` sends it. P paid its own fee, so the sweep links P only to the destination the holder chose: a fresh wallet keeps the payout unlinkable, the main wallet links that one payout.

## Veil

`mode: 'veil'`, `veilNoteUsd` 5 / 10 / 25 (launch form, `normalizeMode`, the launch record and the market row). A round (`routeShare`, the holders branch with `cfg.ghost === 'veil'`): shares are computed as for holders at 100%, then `veil.planRound` cuts each ghost holder's share into notes of `noteUsd` (at the pair's USD price), the remainder is carried (`owed`, reason `under-note`), and every non-ghost holder's whole share is carried (`not-ghost`) until they go ghost. The notes go on the queue `.data/solana-veil-queue.json` with their own `dueAt` (uniform inside the next interval, at least a minute out). `pendingRaw` goes to 0; the queued notes are booked as owed (`keeper.obligationsBreakdown` row `veil-notes`), so no other module can spend them.

Every keeper tick (`runKeeperOnce`, before the pools), `veil.drainNotes` pays the due notes: each note to its own fresh one-time address (`ghostify` with `only`), one `payQuote` per coin, memo and dust on every row; paid notes leave the queue, carried ones wait for the next tick; a note whose holder left ghost waits for them to come back. A kick on one coin drains that coin's notes.

The coin page: `modeStats.veil = { noteUsd, queued, queuedQuote, nextDueAt, holdersQueued }` and `modeStats.ghost = { ghosts }`.

## Switches and files

- `SOLANA_GHOST_DUST_LAMPORTS` (2,500,000): lamports sent with every SPL ghost payout for the sweep fee.
- `SOLANA_GHOST_FILE`, `SOLANA_GHOST_LOG_FILE`, `SOLANA_VEIL_FILE`: the registry, the public log, the Veil queue (default next to the launches file).
- Demo: `PHNTM` (Ghost, USDC), `VEIL` (Veil, SOL, $10 notes), a made-up public log; `/ghost` registers in memory, no sweep.

## Tests

`scripts/test-modules.mjs` (ui.187): the keys from a signature, one-time addresses only the holder detects, the one-time scalar signing a real Solana transaction, the registry's refusals, ghostify / unghostify and the wallet-free log, note cutting and scheduling, the queue as an obligation, the drain with a fake payer, and the wiring of the round, the keeper, the routes, the form, the page and this page.
