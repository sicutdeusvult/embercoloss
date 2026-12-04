# Social sign-in on Ember (X, GitHub, Twitch)

Ember signs people in through Privy. Whatever account they use, Privy gives them an embedded Solana wallet, and that wallet is what every module sees: launching, trading, Council votes, claims, splits. So a person who signs in with GitHub can do everything a person who signs in with X can. What changes with ui.140 is that the server records who they are by any of these accounts, and a creator can name them as a Split recipient by that account.

## How a person is named

| Signed in with | Recorded as | A creator writes (Split recipient) | Profile link |
|---|---|---|---|
| X | `alice` (as before) | `@alice` | x.com/alice |
| GitHub | `github:octocat` | `github:octocat` | github.com/octocat |
| Twitch | `twitch:ninja` | `twitch:ninja` | twitch.tv/ninja |

A person with more than one of these linked to the same Privy account is one record: X is the identity when they have it, the others are aliases, and a share addressed to any of them pays the same wallet. A share addressed to someone who has not signed in yet is held in escrow under that key until they do, then shows in their portfolio to claim, exactly as it has worked for X handles.

X Money and fomode stay X-only (they pay X handles from X's own data).

## Switching a provider on

Two switches, both needed:

1. **Render env** `PRIVY_LOGIN_METHODS=twitter,github,twitch` (comma-separated, in the order you want the buttons; default `twitter`). The site reads it from `/api/solana/x/config` and passes it to Privy as its login methods.
2. **Privy dashboard** → your app → **Login methods** → toggle the provider on. For X you already did this. For the others Privy asks for the provider's own OAuth credentials (a client ID and secret you create at the provider). Privy's callback URL, the one every provider will ask you for, is shown on that same dashboard page; it is `https://auth.privy.io/api/v1/oauth/callback` for hosted apps. Copy it from the dashboard rather than from here in case it differs for your app.

Then `npm run x:smoke` (no keys needed) proves the pipeline for every provider, and after a real sign-in `npm run x:smoke -- --token <privy access token> --site https://embercurve.fun` shows what the site recorded for that account. The token is in the browser after sign-in: DevTools → Application → Local Storage → `privy:token`.

## GitHub

1. github.com → Settings → Developer settings → **OAuth Apps** → New OAuth App.
2. Application name `Ember`, Homepage URL `https://embercurve.fun`, Authorization callback URL = Privy's callback URL.
3. Register. Copy the **Client ID**; click **Generate a new client secret** and copy it (shown once).
4. Privy dashboard → Login methods → GitHub → paste both → Save.

No review, works immediately. GitHub gives Privy the username, name and email; Ember uses the username.

## Twitch

1. dev.twitch.tv → **Your Console** → Applications → Register Your Application. The Twitch account needs two-factor authentication on before the console lets you.
2. Name `Ember`, OAuth Redirect URLs = Privy's callback URL, Category `Website Integration`, Client Type `Confidential`.
3. Create, then **Manage** → copy the **Client ID**, click **New Secret** and copy it.
4. Privy dashboard → Login methods → Twitch → paste both → Save.

No review. Twitch gives the login name (lowercase) and display name; Ember uses the login name.

## What the site shows (ui.141)

The header button reads **Socials** and carries the marks of every method in `PRIVY_LOGIN_METHODS` (X, GitHub, Twitch); Privy's modal offers those three. After sign-in the chip shows the account with its provider's mark. A coin launched by a signed-in creator carries that mark on its market card and on the coin page ("Launched by github:octocat · signed in with GitHub"), so a coin launched with a social account is told apart from a wallet-only launch at a glance. Every sign-in, whichever provider, gets a Privy embedded Solana wallet (`createOnLogin: all-users`); the server waits for it before filing the identity.

TikTok and Instagram are not offered (ui.141): a `tiktok:` or `instagram:` recipient is refused in a Split, and a Privy account whose only social login is one of those is refused with the list of accepted logins.

## Twitch and the server SDK (ui.142)

`@privy-io/server-auth` 1.32.x parses `getUser()` through a fixed list of account types and drops any it does not know, and Twitch is one of them. So a Twitch-only sign-in reached the server with no social account, `/api/solana/x/link` refused it, and the header sat on "Finishing sign-in…" while the client retried. Since ui.142 the server reads the raw linked-account list from Privy's REST API (`GET https://auth.privy.io/api/v1/users/<id>`, app id + secret) whenever a method the SDK cannot parse is offered, and merges it with the SDK's list. Nothing to configure: it uses `PRIVY_APP_ID` / `PRIVY_APP_SECRET`. `PRIVY_API_URL` overrides the base URL if Privy ever moves it. If the API call fails and the account has no social the SDK could read, the link fails with "Could not read your linked accounts from Privy (…)" and the header button says "Sign-in failed · sign out" (click to sign out and try again) instead of spinning.

## Checking a provider end to end

1. Sign in on the site with the new provider. The header chip should show the account (`github:octocat`), the wallet in its menu, and the portfolio's claims card.
2. `npm run x:smoke -- --token <privy:token from DevTools> --site https://embercurve.fun` prints what was recorded and finds it back by wallet.
3. Launch a test coin with a Split to that account, or to an account that has not signed in (escrow), and watch the coin page's fee flow: a linked account shows its avatar and is paid direct; an unlinked one shows 🪪 and is held.

If the chip stays on "Finishing sign-in…", the server refused the link: `/api/solana/x/link` answers with the reason (usually "no social login Ember can use", which means the account signed in with something that is not a social account, such as an email or a bare wallet; keep those off in the Privy dashboard).
