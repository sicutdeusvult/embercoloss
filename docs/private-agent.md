# Private balances for agents: Solana Privacy Rings from a PayBox wallet

The PayBox plugin's `ember_private_*` tools (plugin 1.3.0, agent API version 4) let an agent keep a **private balance for the user's own
wallet** in Solana Privacy Rings, the shielded pool Helius opened on mainnet on 10 November 2026 (program
`ring1GaLCuJnkUMVkX2JeZLTTX17wKsV4fZmPVzXANW`, registry `regy3WAeRXMYuMYxr5iK3Bf9Arr3PcxGxyzAddbiqDQ`, SDK `@heliuslabs/spr` pinned to
`0.9.0-alpha`). It is the same pool Red Packet and Blackout pay into (docs/privacy-rings.md), reached from the other side: there Ember's
keeper pays holders, here a user's agent deposits, sends, withdraws and swaps, and **the user's wallet in PayBox signs every transaction**.

The server side is `solana/agent-private.mjs` with its routes in `solana/agent-private-http.mjs`; the plugin side is
`paybox-plugin/src/plugin.ts` and the checked proposal in `paybox-plugin/src/paybox.ts`. This page is the operator's. It ships **switched
off** (`EMBER_AGENT_PRIVATE=1` turns it on) and nothing in it has run against mainnet from the build environment: `npm run private:spike`
walks the live path first.

## What an agent can do

| tool | what it does | what the chain shows |
|---|---|---|
| `ember_private_status` | is it open, the limits, the fees, where a wallet stands | (a read) |
| `ember_private_join` | the wallet's Ring record, merging on, the first session memo: one transaction, once per wallet | that the wallet is a member, for good |
| `ember_private_unlock` | a memo-only transaction that opens a session | a memo holding a hash |
| `ember_private_session` | trades a signed join, deposit or unlock for a session (12 hours) | (a read) |
| `ember_private_balance`, `ember_private_history` | the private balance and its history, decrypted on Ember's server | (reads) |
| `ember_private_deposit` | public balance into the private one: SOL, SPL, plain Token-2022 | sender, amount, token |
| `ember_private_send` | a private payment to another member | sender, recipient, how many notes were spent. **Not the amount, not the token** |
| `ember_private_withdraw` | private balance to a public one, the wallet's own or any address | sender, recipient, amount, token |
| `ember_private_consolidate` | merges up to 8 of the wallet's notes into one | that the wallet merged notes and how many, not their amounts |
| `ember_private_swap` | withdraw, swap on Jupiter, deposit: three transactions, planned | all three, in full |
| `ember_private_proposal` | hands a prepared send, withdrawal or merge to PayBox | (the transaction above) |

The default Ring is **confidential, not anonymous**. A private send hides how much and what, never that. Every tool's description, every
answer and the status route say so in those words, and so should anything written about this feature.

How much "hidden" hides depends on what an observer already knows. Deposits are public, so a wallet that deposits 2 SOL and sends its
whole balance on has told the world the amount: a send that spends its notes whole leaves no change output, and that shows. The tools
say so when it happens. Privacy here grows with use: with payments received, with change, with time.

**The swap is public.** A swap needs liquidity, the liquidity is public, so the amount has to come out (public), trade (public) and go
back in (public). `ember_private_swap` plans exactly that and says so. A swap with hidden amounts needs a venue inside the Ring; none is
live, and this page changes when one is.

## Who holds which key, and what follows

A Ring identity has three roles. This is the decision the whole design hangs on, so it is stated plainly.

| role | who holds it | what it can do |
|---|---|---|
| spending key | **the user's wallet, in PayBox** | nothing leaves the balance without its signature: the Ring checks it on every payment |
| nullifier key | **Ember**, derived from `EMBER_RINGS_SEED` and the wallet address | needed to build any spend (it names the notes being spent). It pays nobody by itself. With merging on, which the join sets, it lets Ember merge the wallet's notes into one note **of the same wallet** without a signature |
| viewing key | **Ember**, derived the same way | reads the balance and the history |

- **Ember can read a private balance opened here and builds every transaction on it. Ember cannot pay anyone from it.** This is privacy
  from the public, not from the operator. The join tool tells the user so, in three numbered points, before the one step that cannot be
  undone.
- **What the user signs is a transaction Ember built.** The plugin reads everything in it that is in the clear (below) and refuses what
  does not match the answer: so a withdrawal can only pay the stated recipient the stated amount, and a private send's value can only go
  to the named recipient or back to the sender. What stays the server's word is how a private send splits between the two.
- **The seed and the server must outlive every balance.** A spend needs the nullifier key, the record is permanent and that key never
  changes. If `EMBER_RINGS_SEED` is lost, nobody can spend the balances joined under it, the users included. It is the same seed that
  derives every coin vault; back it up apart from the server. A **changed** seed is refused, not papered over: wallets joined under the
  old one read as "another app's record" (`OTHER_KEYS`) and nothing is built for them. While the server is down, nothing can be read or
  withdrawn.
- **A user can leave with their balance.** `npm run private:spike -- --keys <wallet>` prints the two secrets; with them and the wallet
  itself any Rings client opens the same balance (`LocalKeys.fromKeys`). Hand them over a private channel only. A user can also replace
  the record's **viewing** key in another Rings app: what arrives afterwards is that app's to read, and what the wallet still holds
  under the keys derived here can be read and withdrawn here (not merged, not topped up). Such a wallet reads as `rotated`.
- **Who else sees amounts:** the attested prover enclave Helius runs (it needs the witness to make each proof), the recipient of a
  payment, and the agent the figures pass through. Not the chain, explorers or other users.

Why not keys from a signature of the wallet, as the browser does for holders? A PayBox plugin can only propose transactions: it cannot
ask the wallet to sign a message, and a wallet behind MPC is not known to sign deterministically, so the keys could come out different
the next day. Deriving them here is what makes the feature possible inside the plugin contract. If PayBox ever offers a deterministic
message signature to plugins, new wallets should join with their own keys; the nullifier key of an existing record cannot change.

## How a Ring transaction fits a PayBox proposal

PayBox signs one **legacy or v0** transaction per proposal, at most **1,232 bytes**, whose **only signer is the fee payer**. The Rings SDK
builds **version 1** transactions (4,096 bytes). The Ring program does not look at the envelope, so `toLegacy` re-compiles the SDK's
instructions, byte for byte and in order, into a legacy message with the compute budget as two instructions. With the wallet as its
own fee payer that fits, for a limited number of notes (a note is one deposit or one payment received):

| transaction | bytes | notes that fit |
|---|---|---|
| join (register, merging on, memo) | 462 | |
| SOL deposit with the session memo | 500 | |
| private send, change comes back | 873 + 66 per note | **5** |
| private send, the notes spent whole (no change) | 904 + 66 per note | **4** |
| SOL withdrawal to the wallet itself | 885 + 66 per note | **5** (4 to another wallet: + 32) |
| token withdrawal (creates the token account when missing) | 1,059 + 66 per note | **2** |
| merge paid by the wallet | 708 + 65 per note | **8** |
| Ember's fee transfer, when set | + 49 | one note less |

`legacySize` in `solana/agent-private.mjs` is this table, and `tests/agent-private.test.mjs` builds every row with the real SDK and
compares, so an SDK release that moves a byte fails in the tests and not at a user's signature (and if one slipped through, the user is
told to consolidate, never handed a transaction PayBox would reject). A balance spread over more notes is refused before any proof
with the tool that fixes it (`ember_private_consolidate`, one approval); `amount: "max"` spends the largest notes that fit whole.

A proof is good while its tree root is in the Ring's history (500 slots with updates, 200 seconds at the busiest), and the SDK holds a
build's notes for 120 seconds. So a proposal expires `EMBER_AGENT_PRIVATE_PROOF_TTL_S` (115) after its proof, inside both, and is not
handed out with less than 40 seconds left. A proposal approved too late fails PayBox's own simulation and moves nothing.

The plugin gives one call ten seconds; syncing, proving and simulating can take longer. So a send, a withdrawal and a merge are **jobs**:
the prepare tool answers with a job id at once, `ember_private_proposal` collects the transaction (and says "still preparing" until it is
there). A private tool therefore either always carries a proposal or never does, which is what PayBox's contract wants. The same
payment asked for again while its transaction can still be signed is the same job and the same transaction, so a retry is never a
second payment; a busy wallet is told to wait and is never given another job's id.

## Sessions

Reading a balance or building a spend reveals amounts and costs Helius credits, so it needs proof that the caller controls the wallet.
A plugin cannot ask for a signed message, so the proof is a **transaction**: the join, every deposit and the memo-only unlock carry the
memo `ember:private:session:<sha256(claim, wallet)>`. The claim is 18 random bytes the tool returned with the transaction; the chain
shows only its hash. `ember_private_session` checks on chain that the wallet signed a transaction with that memo in the last 15
minutes and answers with an HMAC token (`ep1.<wallet>.<expiry>.<mac>`, 12 hours, nothing stored).

A session reads and prepares. It signs nothing. The memo counts only in a transaction that is nothing but a join, a deposit or an
unlock (the Ring, its registry, the compute budget, the memo program): smuggled into a swap or a transfer the wallet signed for some
other reason, it opens nothing. What remains is the usual risk of signing to log in: someone who gets a user to sign *their*
memo-only unlock could read that user's balance for 12 hours. The memo names itself (`ember:private:session:`), so a careful reader
of a PayBox approval can tell what it is.

The **demo** server (`SOLANA_DEMO=1`) gives a session to anyone, so its tokens are another kind (`ed1.`), signed with a key that lives
only in that process and never comes from the seed. A demo started with the production env by mistake cannot mint a token the live
server takes.

## What the plugin checks on its own

Every private transaction is read by the plugin (`checkPrivate` in `paybox-plugin/src/paybox.ts`) before it becomes a proposal, and
refused unless it is what the answer describes. Everything a Ring transaction says in the clear is read:

- **the envelope:** legacy, at most 1,232 bytes, unsigned, paid and signed by the sender alone;
- **the programs:** nothing but the Ring, its registry, the compute budget, the memo program and (for a token withdrawal) the
  associated token program; the System program only for one transfer of exactly the declared fee, at most 0.005 SOL, to the declared
  wallet; a priority fee under 0.01 SOL, priced at the runtime's own limit when the transaction sets none;
- **a join:** the registry's `register` and `setMergeEncryption` for the sender, and no third registry instruction;
- **a deposit:** one deposit, taken from the sender, of exactly the amount that was **asked for** (not the amount the answer repeats),
  in the token asked for when it was named as SOL or by mint, into the Ring's vault for that token;
- **a private send:** no public settlement at all, and every output owned by the sender (change) or by the named recipient;
- **a withdrawal:** exactly one public settlement, a withdrawal of the stated amount in the stated token, to the stated recipient (for
  a token: one idempotent creation of that recipient's own token account, and nothing for anyone else); every output is change;
- **a merge** is a merge and a job is only ever a send, a withdrawal or a merge.

What it cannot read is what the proof hides: how a private send's value is split between the recipient and the change, and which
shielded owner a deposit is credited to. For those two the plugin trusts Ember's server, as every other tool trusts it for the
transaction it builds. `scripts/agent-private-test.mjs` drives the bundled plugin against real Ring transactions of every kind and
against 33 that are not what they claim.

## Routes (`/api/solana`)

| route | body | answers |
|---|---|---|
| `GET /agent/private?address=` | | open or not and why, visibility, limits, fees, the wallet's record state |
| `POST /agent/private/join` | `{ sender }` | `{ transactionBase64, claim, record, rentSol, warnings, … }` |
| `POST /agent/private/unlock` | `{ sender }` | `{ transactionBase64, claim, memo, … }` |
| `POST /agent/private/session` | `{ sender, claim, signature }` | `{ session, expiresAt }` |
| `POST /agent/private/balance` | `{ session }` | every token: amount, notes, `sendableNow`, `withdrawableNow`, `held`, USD |
| `POST /agent/private/history` | `{ session, limit }` | deposits, private transfers, withdrawals, merges |
| `POST /agent/private/deposit` | `{ sender, token, amount }` | `{ transactionBase64, claim, … }` |
| `POST /agent/private/send` | `{ sender, session, to, token, amount }` | `{ job, status, repeated, next }` |
| `POST /agent/private/withdraw` | `{ sender, session, to?, token, amount }` | `{ job, status, repeated, next }` |
| `POST /agent/private/consolidate` | `{ sender, session, token }` | `{ job, status, next }` |
| `POST /agent/private/swap` | `{ sender, session, from, to, amount, slippage_bps }` | `{ job, swap, plan }` |
| `POST /agent/private/proposal` | `{ sender, session, job }` | `{ transactionBase64, expiresAt, kind, … }`, or 409 `NOT_READY` |

Everything that carries a session is a POST, so a token never lands in an access log. A refusal is `{ error, code }` with the status the
code implies: 401 `SESSION` / `CLAIM`, 409 `NOT_READY` / `NOT_CONFIRMED` / `BUSY`, 410 `EXPIRED`, 429 `BUDGET`, 502 `UPSTREAM`, 503
`PRIVATE_OFF` / `EXIT_ONLY` / `EMERGENCY`, and 400 for the rest (`NOT_JOINED`, `OTHER_KEYS`, `KEYS_ROTATED`, `RECIPIENT_NOT_IN_RING`,
`INSUFFICIENT`, `NEEDS_CONSOLIDATION`, `NO_SOL`, `TOKEN`, `CHAIN_REFUSED`, `NOTHING_TO_MERGE`). `GET /agent` reports `version: "4"` and a
`private` block. The demo server answers every route with an in-memory Ring and memo transactions. A server whose Ring is on devnet
offers nothing over these routes: a PayBox proposal is a mainnet transaction.

The routes without a session (status, join, unlock, deposit) read only public chain state and are bounded by the per-address rate
limits, like the other agent routes. The status route says nothing about how busy the server is.

## Environment

| variable | default | |
|---|---|---|
| `EMBER_AGENT_PRIVATE` | off | the switch: `1` is on, **`exit` winds it down** (see below), anything else is off. Needs `EMBER_RINGS_SEED` and a Helius key; does not need `EMBER_RINGS_LIVE` |
| `EMBER_RINGS_SEED` | | shared with the sealed modules. **Keep it forever**: without it no balance joined here can be spent |
| `HELIUS_API_KEY` / `EMBER_RINGS_RPC_URL` | | the Ring's indexer and prover; not needed when `SOLANA_RPC_URL` is a Helius URL |
| `EMBER_AGENT_PRIVATE_FEE_LAMPORTS` | 0 | Ember's flat fee on a send or a withdrawal, a public SOL transfer in the same transaction; capped at 5,000,000 here and in the plugin. Under 890,880 lamports it is only charged while the fee wallet exists (an account must hold that much): fund the wallet first |
| `EMBER_AGENT_PRIVATE_FEE_WALLET` | the platform wallet | where that fee goes |
| `EMBER_AGENT_PRIVATE_MERGE` | off | the platform wallet pays for merging a wallet's notes when a send or withdrawal needs it (a merge cannot move value to anyone else) |
| `EMBER_AGENT_PRIVATE_MERGES_PER_WALLET` / `_MERGES_PER_DAY` | 2 / 50 | what that service may cost |
| `EMBER_AGENT_PRIVATE_PROOFS_PER_WALLET` / `_PROOFS_PER_DAY` | 12 / 300 | private transactions prepared per UTC day (1,000 Helius credits each): the two ceilings |
| `EMBER_AGENT_PRIVATE_EXITS_PER_WALLET` | 4 | withdrawals and merges a wallet may **always** prepare in a day, outside both ceilings (see below) |
| `EMBER_AGENT_PRIVATE_READS_PER_WALLET` / `_READS_PER_DAY` | 300 / 30,000 | balance syncs per UTC day (about 10 credits per indexer call); a wallet's first 10 are outside both |
| `EMBER_AGENT_PRIVATE_SESSION_HOURS` | 12 | 1 to 72 |
| `EMBER_AGENT_PRIVATE_CLAIM_MINUTES` | 15 | how old the memo transaction may be when it is traded for a session |
| `EMBER_AGENT_PRIVATE_PROOF_TTL_S` | 115 | 60 to 240; how long after its proof a transaction is offered. Over 120 a second build may pick notes a waiting proposal still needs (only one of the two can land) |
| `EMBER_AGENT_PRIVATE_PRIORITY_MICROLAMPORTS` | `SOLANA_PRIORITY_FEE_MICROLAMPORTS`, else 100,000 | the priority fee of a private transaction (the user pays it) |
| `EMBER_AGENT_PRIVATE_SOL_RESERVE` | 0.005 | public SOL a deposit must leave: every private transaction is paid from the public balance |
| `EMBER_AGENT_PRIVATE_MIN_DEPOSIT_SOL` | 0.001 | smaller notes cost more to spend than they hold |

Add the ones you change to your own `.env`; `render.yaml` lists the switch. State on disk: one sealed snapshot per wallet under
`<data>/rings/agents/` (AES-256-GCM under a key from the seed; a cache, safe to delete, the next read rescans). Jobs and the day's
counters live in the server's memory: one server process; after a restart the tool says to prepare the transaction again and the
day's counters start over.

**What it costs the operator.** Helius credits only: 1,000 per prepared send, withdrawal or merge, and about 10 per indexer call of a
balance read. With the defaults the ceiling on new business is 300 proofs a day; on top of it every wallet has its 4 guaranteed
withdrawals or merges, which is the one cost that grows with the number of wallets (a wallet costs 0.0016 SOL of rent to exist, and
needs a balance to withdraw). The user pays everything on chain: the network fee of every transaction, the rent to join, the rent of
a token account a withdrawal creates. The Ring's own fee per transaction is zero today; its fee authority can raise it to at most
0.001 SOL.

## Winding down, an emergency, a busy day: the way out stays open

A private balance joined here cannot be spent without this server. So nothing the operator sets, and nothing other wallets do, may be
the thing that locks one in:

- **`EMBER_AGENT_PRIVATE=exit`** is how the feature is switched off once anybody has used it. Nothing new comes in (no join, no
  deposit, no private send, no swap: refused with `EXIT_ONLY` and the way out), and every wallet can still open a session, read its
  balance, merge its notes and **withdraw**, to itself or to any address. Leave it on `exit` until the balances are out, or hand the
  keys to the owners who ask (`--keys`). `EMBER_AGENT_PRIVATE=0` after users have joined strands their balances for as long as it stays
  off; nothing is lost, and nothing can be moved.
- **The emergency latch** does the same for as long as it is on: joins, deposits, private sends and swaps answer `EMERGENCY`; sessions,
  balance reads, merges and withdrawals keep working (the wallet pays for them, no platform money moves). `server.mjs` lets
  `/agent/private/*` through its emergency gate for exactly this, and the module decides. The merge service never runs in either state.
- **The daily ceilings** stop new business, not the way out: a wallet's first `EMBER_AGENT_PRIVATE_EXITS_PER_WALLET` withdrawals and
  merges of a day are outside both ceilings, and the read a withdrawal needs to pick its notes is not counted as a balance read. A
  handful of wallets that prepare transactions all day and sign none can use up the day's sends for everybody; they cannot keep
  anybody's balance in.

What this does not cover, said once more: while the server itself is down, and if the seed is lost, there is no way out but the keys.

## Checks

- `npm run test:private` (`tests/agent-private.test.mjs`, 25 tests): the real SDK against a local mock of the RPC, the indexer and the
  prover. Every transaction legacy, at most 1,232 bytes, the wallet the only signer; the SDK's instructions byte for byte; the size
  table against 60 real builds; keys from the seed; sessions, and that a demo session opens nothing real; every refusal, and that a
  refusal costs no proof; the ceilings and the floor under the way out; the fee; the merge service; winding down and the emergency
  latch; a replaced viewing key; the routes; the demo; and the spike script itself, walked as a process against the mock.
- `node scripts/agent-private-test.mjs` (62 checks): the **bundled plugin** over stdio against the real routes and SDK: real Ring
  transactions of every kind pass the plugin's own reading, 33 tampered ones are refused.
- `npm run plugin:smoke`: all 48 tools against a demo Ember, the private flow included. All three are part of `npm run check`.

None of them can tell whether mainnet **accepts** a legacy transaction around a Ring instruction. The spike can.

## Going live

1. Deploy Ember with `EMBER_AGENT_PRIVATE` unset. Check `GET /api/solana/agent/private`: `enabled: false` and the reason.
2. `npm run private:spike -- --view`, then with small real amounts (about 0.04 SOL from the platform wallet, most of it comes back),
   one step per run: `--fund 0.03`, `--fund 0.005 --as peer`, `--join`, `--join --as peer`, `--deposit 0.01`, `--deposit 0.01` (two
   notes), `--unlock`, `--send 0.004`, `--consolidate`, `--withdraw max`, `--withdraw max --as peer`, `--sweep`. Add `--dry` to a step
   to build, sign and simulate without sending (a `--dry` send, withdrawal or merge still buys its proof). Each step must print
   `simulated: accepted`, a confirmed signature, and for the join, the deposit and the unlock `session from this transaction's memo:
   opened`. The send must print that the amount is **not there**. Note what a transaction really cost the spike wallet: the tools
   quote the network fee only. If the chain refuses a legacy envelope, the script says so and the feature stays off; the fallback is
   to wait until PayBox carries version 1 transactions.
3. Set `EMBER_AGENT_PRIVATE=1`, restart, read the status route again.
4. On developer.paybox.sh upload `paybox-plugin/dist/plugin.mjs` (1.3.0; hosts unchanged: `embercurve.fun`), Test & configure,
   then **Validate transaction** with `ember_private_join` for a wallet of yours: that is PayBox's own verdict on the envelope. Submit.
5. First real use from PayBox, small: join, deposit 0.01 SOL, read the balance, send 0.004 to a second wallet of yours that has
   joined, withdraw the rest.

## What is not here

- **A private swap.** See above. When a venue inside the Ring is live, `ember_private_swap` becomes one transaction.
- **Anonymity.** The default Ring shows who pays whom. Custom Rings with other rules exist in the protocol; none is used here.
- **More than 5 notes in one send.** A PayBox proposal is 1,232 bytes. If PayBox signs version 1 transactions one day, the limit
  goes to the SDK's own and `toLegacy` goes away.
- **A sponsor for fees.** The Ring has a relayer rail for wallets without SOL; it is switched off in the program's default build, and
  a sponsored transaction would need a second signer, which a PayBox proposal cannot carry. The wallet keeps a little public SOL.
- **Budgets that survive a restart, and budgets for the routes without a session.** The day's counters are in memory; the public
  routes rely on the server's per-address rate limits.
