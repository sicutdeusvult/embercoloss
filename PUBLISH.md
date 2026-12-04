# Manual GitHub publication

**Target:** https://github.com/sicutdeusvult/embercoloss (repository existed with size 0 and default branch `main` when checked). No remote writes were made during preparation. Check its current contents before proceeding.

## 1. Review and test locally

Extract the prepared archive. Do not extract the original ZIP into the same folder. Open a shell inside `embercoloss/`:

```bash
npm run release:check
npm run check:source
npm run test:offline
npm ci
npm run build
npm run start:fixtures
```

The first three checks do not require dependencies. Complete the real build and walkthrough before uploading; then stop the demo. If you cannot complete the build, keep the limitation prominent in the submission and provide the offline tour.

## 2. First commit (for an empty remote only)

```bash
git init -b main
git remote add origin https://github.com/sicutdeusvult/embercoloss.git
git status --short
git add .
npm run release:check
git diff --cached --stat
git diff --cached
# Carefully review the staged diff and file list, including any previously ignored paths.
git commit -m "Prepare Ember hackathon release and local fixture demo"
git push -u origin main
```

If Git requests your identity, configure your preferred Git username and GitHub-provided no-reply address using `git config user.name` and `git config user.email` in this repository. Authenticate through Git Credential Manager, GitHub CLI, or SSH; never put an access token in the URL or source. If an origin already exists, use `git remote -v` to inspect it (do not share a credential-bearing URL). If the remote has commits, clone it into a fresh folder and copy the reviewed release contents into that clone, keeping its `.git/` directory. Do not force-push or overwrite existing history. For the browser uploader, extract first, keep folder paths, include hidden configuration files, and upload in batches if necessary. Git CLI is preferred for the full tree. Do not upload the ZIP itself as the source tree.

## 3. Repository settings

**Repository name:** `embercoloss`

**About description:** Ember: Solana launchpad, tokenized-stock parity analytics, and perpetuals funding, execution-cost and liquidation-risk desks. Keyless local fixture demo.

**Suggested topics:** `solana`, `meteora`, `defi`, `hackathon`, `tokenized-stocks`, `perpetuals`, `coingecko`, `phoenix`, `typescript`, `react`, `nodejs`, `financial-markets`, `risk-analytics`, `paybox`.

**Website:** add your own verified public demo URL if you have one. Leave blank otherwise.

**Social preview:** upload `docs/assets/social-preview.png` in repository Settings > General > Social preview if that setting is available.

**Release:** create a release after validating the exact commit. Suggested tag `v1.39.0-ui.332-hackathon` and title `Ember | Hackathon local review`. Describe the fixture demo, the offline tour, what passed, and what still needs verification. No license was selected for you; confirm ownership and third-party notices and choose the project license before publication.

**Hackathon portal:** use the project copy in `docs/HACKATHON.md`; fill in your actual team, track, demo video, event requirements, commit link, and verified deployment URL. Do not claim production readiness, audited security or tested on-chain fills based on this archive.
