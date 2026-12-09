# The Ember handbook

What POLY, the Super Intelligence of Ember, knows about the launchpad. The server reads every `.md` in this folder (and in `docs/`)
at start, splits them on `##` headings, and hands the passages that match a question to the model, next to the live tables
(modules, fees, pairs, markets) it builds from the launchpad's own code. `00-core.md` rides along with every question;
the other files are retrieved by topic.

The chapters:

- `00-core.md`: Ember, the core. One launchpad on one chain (Solana; new launches on Meteora DLMM Pro, the coins before on Meteora DBC → DAMM v2): the coin, the numbers, the studio,
  trading, every page, the keeper, the front door.
- `01-modules.md`: every fee module, its numbers, its cadence and its share of the tax; the Council's rules; the ledger.
- `02-ember-and-money.md`: $EMBER, the fee vault, points, referrals, the portfolio and payout pages, the pairs, the modules that
  trade or bet with fees, the Floor and Tessera.
- `03-ghost-friends.md`: Ghost and Veil, fomode, Friends, social sign-in, Curve Guard, the guardrails (hidden, retired, stopped,
  the send blacklist).
- `04-community-agents.md`: Campfire, the Council, the Arena, POLY, PayBox and the agent API, Ember for Seeker, the
  Developers API, X, legal and transparency.
- `05-release-history.md`: every release, newest first. History only: features it describes may since have been removed, and the
  ui.332 entry says which.

Rules for a page in this folder:

- Facts come from the repository: the pages people see, `docs/*.md`, the module tables, the changelog. Nothing invented.
- Plain English, present tense, written as the product documentation of Ember (never "we", never marketing).
- One topic per `##` section, self-contained: the heading names the thing (a page, a module, a rule), the body explains
  what it is, how it works, the numbers that apply, where it lives (the URL path), and what the user can do.
- Defaults that an operator can change are called defaults.
- No secrets, no private keys, no admin or emergency procedures, no internal file paths.
