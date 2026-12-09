# Security and safe publication

This is a local review release. No production service or financial transaction has been validated by this package. Do not run against real funds. The supplied source still contains original transaction and operator modules for review; a source file's presence is not permission to execute it.

## Boundaries

- The ordinary demo strips inherited application environment settings, sets `EMBER_NO_ENV_FILE=1`, uses loopback, forces sample/read-only mode, disables the keeper and emergency auto-execution, disables live rings/private-agent flags, and isolates local data. The combined fixture launcher uses the same restrictions plus synthetic local upstream settings. Never expose a development port to the internet.
- The synthetic fixture keys and public chain addresses used in existing regression tests and SDK code are not the maintainer's credentials. Never fund a deterministic test wallet or reuse its material. Test seeds are not production ring keys.
- The Vite release build uses an isolated environment directory and a restricted public prefix. The release assumes same-origin API routing; no real backend URL is embedded for the review build. If you choose a different deployment topology, review the client config separately.
- Some screens may make ordinary external requests for publicly hosted media. The separate offline tour uses an explicit HTTP allowlist and a restrictive Content Security Policy. The full demo is not represented as a network sandbox.
- `npm start`, direct `node server.mjs`, operator scripts (`npm run dlmm`, `npm run doctor`, the keeper, the claim and migration tools) and the Render blueprint are **not** the safe local launch path. Do not run those with sensitive inherited environment variables or production access. The blueprint's keeper default has been set to off for review.
- The launch engine tests (`npm run test:dlmm`, `npm run test:pro`, `npm run test:block0`) execute transactions inside a local simulator, never on a network. The simulator (LiteSVM) and the program binaries they load are not in this repository: `npm run pro:fixture` and `npm run block0:fixture` fetch the binaries from Meteora's public repositories at a pinned commit, and LiteSVM from npm at a pinned version, into the ignored `.cache/` folder, and refuse a binary whose SHA-256 is not the expected one. The keys those tests sign with are throwaway test keys, generated for the run or derived from fixed test seeds: never fund or reuse them.
- A configured deployment of the DLMM Pro engine holds two keys that must never reach a repository: the platform keypair, which creates every pool and owns its positions, and the launch signer keypair, which marks each launch. Their public addresses appear in the code and in the API; that is intended.

## Before publishing

1. Upload only this cleaned archive's contents. Keep the original ZIP and all actual deployments separate.
2. Never commit `.env`, wallet files, keypairs, rings seeds/keyrings, API credentials, RPC authentication URLs, JWTs, cookies, database backups, admin tokens, session state, or logs. `.env.example` contains blank sensitive fields only. Do not use `git add -f` on ignored files.
3. Run `npm run release:check`, then review `git status --short`, `git diff --cached --stat` and `git diff --cached` locally. The script prints categories and paths, not matched secret values. It scans selected text patterns and filenames; false negatives and false positives are possible. Binary images, unknown token formats, Git history, and local generated data need separate review. Seven reviewed synthetic fixture/vendor exceptions are retained so tests still work (the seventh is the made-up Coingecko-shaped string of the Lens fixtures, the same string the Parity fixtures already used).
4. Review the supplied images, public addresses and third-party logos for appropriate publication rights and privacy. Historical raw API captures, wallet-linked trader directory snapshots, deployment logs and old operator audit files were deliberately not included.
5. Enable GitHub secret scanning and push protection where available. If a key has ever been committed or shared, revoke/rotate the actual credential at its provider; deleting a file or adding `.gitignore` is not revocation. Do not paste actual secrets into a GitHub issue or chat.

## Reporting

Use the repository's private vulnerability reporting feature if available, or contact the maintainer privately through a trusted channel. Report the affected component, reproduction in an isolated demo, and impact, without live wallet material or credentials. Public issues are for nonsensitive bugs and documentation suggestions. This package has not been independently security-audited.
