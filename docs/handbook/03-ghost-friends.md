# 03 · Ghost, Veil, fomode, Friends and the guardrails

The modules that pay in private, the module that pays a FOMO trader, the module that launches a pixel collection with the coin, how people sign in, the one add-on that puts a rule on the token, and the guardrails that keep the books honest. Every number below is a default unless the text says otherwise.

## Ghost (/ghost): holder rewards nobody can trace

Ghost (since ui.187) is a holder module that pays the way nobody can trace. On a normal holder round the chain shows the platform wallet paying wallet A, B and C with the amounts. A holder who **went ghost** is
paid instead at a one-time address that appears once and belongs, as far as the chain can tell, to nobody; holders who did not go ghost are paid as usual. Rounds run on the holder-round clock: every 30 minutes
by default (operator-configurable through `SOLANA_HOLDERS_MINUTES`), once the pot is worth $10 (`SOLANA_HOLDERS_MIN_USD`), to the top 2,000 wallets (`SOLANA_HOLDERS_MAX_RECIPIENTS`) holding at least 0.005% of
the supply, in the pair token; a coin that pays in $EMBER runs hourly. Any pair Ember lists works.

**Going ghost** happens once, at `/ghost`, with two wallet signatures. The first signs the fixed message `Ember · ghost · v1 · <wallet>`; from that signature the browser derives, deterministically (the same
keys on any device), a spend key and a scan key, and nothing private ever leaves the tab. The second signs `Ember · ghost · register · <wallet> · <meta-address>` and registers the public half (the 64-byte
meta-address) with Ember. From the next round of any Ghost or Veil coin the wallet holds, rewards land at addresses only that holder can find. A program-derived address cannot go ghost.
**Leaving** signs `Ember · ghost · leave · <wallet>`: Ghost coins pay the wallet directly again, Veil coins stop paying it until it comes back, and nothing already at the one-time addresses is touched.
**Refresh keys** re-registers.

**Finding and sweeping.** "Unlock my ghost book" asks for the first signature again (nothing is stored; the scan runs in the tab every time) and scans the public payout log (the newest 2,000 rows) with the scan
key: a match shows the coin, the amount, the one-time address, what it holds now, and a Sweep button. A sweep moves everything a one-time address holds (the reward, and its lamports) to any address the holder
types: their own wallet, a fresh one, an exchange deposit address. The one-time address pays its own fee from the dust every SPL payout carries (2,500,000 lamports by default, about $0.4, operator-configurable
through `SOLANA_GHOST_DUST_LAMPORTS`; SOL rewards need none), so the sweep links the address only to the destination the holder chose: a fresh wallet keeps the payout unlinkable, the main wallet links that one
payout.

**What is private, what is public.** Private: which wallet a reward went to. Public: that the platform wallet paid some address, the amount, the moment, the memo `ghost:<R>` on the transaction, and the public
log (`GET /api/solana/ghost/log`: the ephemeral key, the one-time address, the mint, the amount, the pool, the signature, never the wallet; the log keeps the last 50,000 rows). Ember itself knows the holder
list (it has to compute shares) and the meta-addresses; it never stores which one-time address went to which wallet, and no wallet page on Ember shows ghost payouts. The math is plain ed25519 and x25519
(one-time address P = A + t·G, one-time key a + t), no sidechain, no extra signer. The routes the page uses: `POST /api/solana/ghost/register` and `/leave` (signed), `GET /api/solana/ghost/status/:wallet` (with
the ghost count), `GET /api/solana/ghost/log?since=&limit=`, `GET /api/solana/ghost/balances?addrs=&mint=` (what up to 100 one-time addresses hold now) and `POST /api/solana/ghost/sweep` (prepare an unsigned
sweep whose fee payer is the one-time address, then submit it signed). The page lists every Ghost and Veil coin with its mode and note size.

## Veil: private mode in equal notes

Veil (since ui.187) hides the recipient, the amount and the moment. A round pays nobody on the spot: each ghost holder's share is cut into equal **notes** of $5, $10 or $25 (picked at launch; $10 is the
default), at the pair's USD price, and every note is queued with its own random moment inside the next interval (at least a minute out) and paid on its own, to a fresh one-time address, with the memo and the
dust a ghost payout carries. On chain: the platform paying a stream of equal notes to addresses that appear once, at moments that belong to no round. The remainder under a note stays on the holder's carry and
joins the next round; a holder who is not ghost gets nothing until they go ghost (their whole share accrues and is cut into notes the first round after they register). Queued notes are booked as money the
platform owes, so no other module can spend them; a note whose holder left ghost waits for them to come back. The coin page shows the note size, how many notes are queued, their value, the next due moment and
how many holders have notes waiting. The Council can vote a coin into Ghost or Veil.

## fomode (/fomo)

fomode (since ui.50) is a fee module and a leaderboard. A fomode coin sends its whole module side to **one trader on the FOMO leaderboard (fomo.family)**, picked by X handle at launch; the deployer gets
nothing. The trader's wallet is never typed: it is the one on record for that handle in Ember's directory (traders the operator added by hand, plus the live fomo.family clan leaderboard when a FOMO session is
configured; a registry wallet is authoritative and a different live wallet is flagged, never paid), pinned into the coin's record at launch so a launcher cannot point a big name at a wallet of their own. A
launch refuses an unknown handle, a deployer picking their own wallet, and a directory copy older than a week. Some FOMO users have a program-derived wallet; those are accepted.

The fixed shape: **2% tax**, **$40K graduation**, a 10% migration fee to the platform, and **10% of the supply airdropped to the trader at graduation**. Of what Ember claims (Meteora keeps its 20% of the tax on
chain), the trader gets 80% by default (64% of every tax; operator-configurable through `SOLANA_FOMO_SHARE_BPS`) and the platform 20%, on the curve and after graduation, paid automatically every 15 minutes (the
module clock, operator-configurable through `SOLANA_MODULE_MINUTES`) once the pot is worth $1; the trader does nothing, not even claim. **Flame** (since ui.61, two sizes since ui.66) is the other shape, picked
at launch next to the trader: Flame 50 or Flame 60 gives the trader 50% or 60% of the supply at graduation instead of 10%, and every fee goes to the holders pro-rata (a Flame round is a holder round in the pair
token); nobody else is paid, not the deployer, not the trader. Only 40% or 50% of the supply is then sold or migrated, so graduation raises less of the pair token.

Holders of a fomode coin can vote (since ui.72): a holder with 0.5% of the supply, or the creator, can propose a new trader from the directory (only the handle travels; the wallet is read from the directory
when the vote closes), a flip between Standard and Flame fee routing from the next round, or leaving fomode (the trader stops being paid and the graduation airdrop goes to the holders pro-rata); nothing can be
voted into fomode. The module is open by default; the operator can pause it, and the page then says "paused": coins already launched keep paying their trader. fomode stays X-only (it pays X handles from FOMO's
own data).

**The board** at `/fomo` ranks the traders, not the deployers. Two views of the same money: **Traders** (one card per handle: picture, name with the Verified hallmark, @handle linking to X, clan and rank,
followers, FOMO PnL, wallet, a chip per coin, total received, the airdrop part, fees to holders on Flame coins, the last 24 hours, rounds, last payout) and **Coins** (rank, coin, the trader it pays, received
all-time and in 24 hours, market cap with the curve progress or the DAMM v2 mark, holders, Trade). Search by trader, clan, coin or wallet; sort by top paid, 24h, newest, most coins or market cap. The hero
carries the totals (paid to traders all-time, fees plus airdrops; last 24h; coins and graduated; traders paid; 24h volume) and the fixed rules as chips. Amounts are what the ledger booked in USD at the time of
each payout, the airdrop priced at graduation; hidden coins never appear; the data is `GET /api/solana/fomo/board`, refreshed every 20 seconds on the page.

## Friends: a coin paired with a pixel collection

Friends (since ui.314) is a module where a coin launches together with an NFT collection drawn by an agent, every pixel on chain. In the studio the creator describes the collection (8 to 600 characters), picks
a canvas (16×16, 24×24 the default, or 32×32), the number of trait layers (2 to 8, default 5: background, body, eyes, mouth, headwear, accessory and so on, each with 2 to 16 variants and a rarity, up to 62
colors), the supply (10 to 2,000 Friends, 666 by default) and where the toll goes, then "Let the agent draw it": five samples and the rarity table appear, with the atlas size in bytes and its sha256. A wallet
may ask for 5 designs a day by default (operator-configurable), 100 a day in all; a draft lives 72 hours unless launched, belongs to the wallet that asked, and launches once.

A Friends coin is always a **4% toll coin**: a Token-2022 transfer fee written on the mint by Meteora, on the curve and after graduation, on every venue, forever, routed to the holders (reflected) or burned,
the creator's pick. The pool-fee side pays the coin's holders like Reflection, on the holder-round clock (every 30 minutes by default, $10 floor, up to 2,000 recipients). The creator also pays the collection's
mint rent in the launch transaction, printed before the signature: 5,500,000 lamports per Friend by default (operator-configurable), plus the atlas (900,000 lamports plus 6,960 per byte).

After the launch the collection builds on chain in the open, and the coin page shows each stage: the Metaplex Core collection (a 4% royalty, to the creator by default or to the platform by operator setting,
movable only by Tensor, Magic Eden, the System program and the vault program), the vault, the atlas (the palette and every layer's pixels, written in 900-byte chunks and sealed forever), the Friends minted into
the escrow in batches of 4 as `SYMBOL #n`, and each one registered with its 8 trait indices. A Friend's image is the atlas composed with its traits, deterministic, so anyone can redraw the whole collection from
the chain; the metadata mirrors it at `/f/<mint>/collection.json`, `/f/<mint>/<n>.json`, `.svg`, `.png` and `/f/<mint>/atlas.json`.

Every Friend is the deed to a fixed slice of the supply locked in the vault: the **unit**, the total supply divided by the number of Friends, rounded down to three significant digits (666 Friends: 1,500,000
coins each; 30 Friends: 33,300,000). From the coin page, with a wallet connected: **Stake for a Friend** sends the deposit (the unit grossed up for the 4% toll, so exactly the unit lands) and writes a ticket;
the keeper's watch draws a random available Friend from the SlotHashes sysvar after 2 slots and sends it, usually within seconds, and the holder can also claim their own draw from the page. **Unstake** hands a
Friend back for its unit of coins. **Reroll** hands one back and draws another; the coins never move. Vault fees by default: stake 0, unstake 0, reroll 0.01 SOL (operator-configurable). The shelf shows how many
Friends are available, in wallets and drawing, what the vault holds, and the counts of stakes, unstakes and rerolls; the gallery shows every Friend's state and owner. Friends trade on Tensor and Magic Eden like
any Core NFT; buying one there buys its deed. When every Friend is out, staking waits for an unstake. The module is closed until the operator deploys the vault program; the demo server shows it on a rehearsal
collection. The routes: `GET /api/friends/ready` (the limits and fees), `POST /api/friends/design` and `GET /api/friends/design/<id>` (the studio), `GET /api/friends/<mint>` (the shelf),
`GET /api/friends/<mint>/gallery?page=&per=&state=`, `GET /api/friends/<mint>/wallet/<owner>` (a wallet's Friends, tickets and draws ready to claim), and
`POST /api/friends/<mint>/tx/stake|unstake|reroll|claim` (an unsigned transaction for the wallet) then `/tx/submit`.

## Social sign-in: X, GitHub and Twitch

Ember signs people in through Privy. Whatever account they use, Privy gives them an embedded Solana wallet, and that wallet is what every module sees: launching, trading, Council votes, claims, splits. The
methods offered are X by default and, when the operator switches them on (`PRIVY_LOGIN_METHODS`), GitHub and Twitch (since ui.140); the header button reads **Socials** and carries the marks of every method
offered, and the chip after sign-in shows the account with its provider's mark. TikTok and Instagram are not offered (ui.141). A person is recorded as `alice` for X (written `@alice` as a Split recipient),
`github:octocat` or `twitch:ninja`; a person with several of these linked to one Privy account is one record, X the identity when they have it and the others aliases, and a share addressed to any of them pays
the same wallet. A share addressed to someone who has not signed in yet is held in escrow under that key until they do, then shows in their portfolio to claim. X Money and fomode stay X-only. A coin launched by
a signed-in creator carries that provider's mark on its card and page ("Launched by github:octocat · signed in with GitHub").

## Curve Guard

Curve Guard (since ui.168) is a launch add-on with an on-chain program of its own (`curve-guard`): a Token-2022 transfer hook with two rules that live only while the coin is on its curve. It is the only rule Ember writes on a token; the fee module decides where the money goes, the guard decides how much a wallet may take, and the two stack. **Max bag**:
no wallet can hold more than 1, 2 or 5% of the supply, picked at launch; a buy that would put the buyer over fails inside the token program, whatever route. **Wallet-locked**: the coin only moves between the
curve's vault and a wallet, so wallet-to-wallet transfers are refused and a sniper cannot spread one bag across ten wallets. Sells into the curve always pass. The cap is written once in the launch transaction,
right after the pool initialization, and nobody can change it. The swap that completes the curve revokes the hook, so after graduation the token moves freely. The quote tells a wallet its room under the cap and
the trade panel disables a buy over it; the coin page tags "🧱 Guard 2% max per wallet" while armed and "Guard lifted" afterwards. The add-on is offered only when the operator has deployed the guard program.

## Hidden, retired and stopped coins, and the send blacklist

Four neutral guardrails protect traders and keep the books honest; none of them touches a coin's curve or the tokens in a wallet.

**Hidden.** A hidden coin is removed from every public surface: the markets list, cooking, the feed, stats, search, link previews, the `/fomo` board, and its own coin page answers 404. The token exists on chain
and trades there; the keeper keeps honouring its obligations, so holders of a hidden coin are still paid. Hiding is Ember's "delete". A hidden fomode coin may also have its payouts paused (since ui.59): its pot
keeps accumulating and nothing reaches a wallet that may be wrong until it is unhidden.

**Retired** (since ui.99). A coin that never found a market is retired by policy once per keeper tick: older than 3 days (default), lifetime on-chain volume under $500 (default), and under $10 (default) parked
in its modules, which is booked to the platform treasury like a stale pot so nothing stays owed. A retired coin leaves the keeper's rounds, the market list and the snapshot; its page still opens with the note
"Retired: this coin never reached $<volume> of trading volume, so Ember no longer runs its rounds and it is off the market list. The token and its curve still trade on chain; anything holders were owed has been
settled." Its ledger and holders' rows stay; nothing is deleted; a kick brings it back for one visit and it can be revived. Never retired by the policy: the featured coin, graduated coins, Conviction, Stock
Basket and Predict coins, a coin in custody, a coin whose pair token has no price yet, or one with a carry waiting in the pay token.

**Stopped** (since ui.198). A stopped coin is out of every keeper path for good: no fee claim, no module round, no owed-share settlement, no airdrop, no Veil notes, no kick, no trade polling, no market-list
refresh; it works on graduated coins too. Unlike retiring, nothing is swept: pots, jackpots, carries and owed shares stay where they are and stay counted as owed, so the treasury sweep can never spend them.
Surfaces that take part in rounds answer "this coin is out of the rounds". A stopped coin can be resumed exactly as it was. Trading on chain is untouched in every case: the curve is Meteora's.

**The send blacklist.** The platform wallet never sends SOL or any token to an address on the outbound blacklist, by any path: module payouts, sweeps, claims, swaps, refunds, token-account creation. It is
checked twice, before recipients are built (payouts skip them) and again on every instruction of every transaction the platform signs; a transaction that would pay a blocked address is refused with `BLOCKED`.
Receiving from such an address is fine. The list is set by the operator (`SOLANA_SEND_BLACKLIST`) and is empty by default.
