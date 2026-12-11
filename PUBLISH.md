# Manual GitHub publication

**Target:** https://github.com/sicutdeusvult/embercoloss

This package is an **update of that repository**, prepared on 9 December 2026 from its `main` branch as downloaded (the first upload, 702 files) and the latest Ember source. Relative to that first upload it adds 25 files, changes 74 and removes none (727 in all), so copying it over a clone of the repository is a complete update. No remote writes were made during preparation. Check the repository's current contents before proceeding: if `main` has moved since that download, review the difference instead of copying over it.

**If the repository already holds the first version of this package** (the push of 9 December whose `launch-engine` job failed), this version differs from it in seven files, all of them text: `.github/workflows/ci.yml`, `README.md`, `LOCAL_SETUP.md`, `PUBLISH.md`, `docs/HACKATHON.md`, `docs/dlmm-launch.md` and `verification/RELEASE_STATUS.md`. Copying the whole package over the clone again changes exactly those; replacing the seven by hand does the same.

**If the repository already holds that second version** (commit `1972406`, "cli fix", 9 December), the third version of 11 December differs from it in 41 files: 38 changed and three new (`src/components/ParityMovers.tsx`, `tests/helpers/megafilter-fixture.mjs`, `docs/assets/parity-movers.png`). They are Coingecko's megafilter in Parity (the Movers view) and in Lens (the Screens feed) with their tests, fixtures and write-ups, plus this file, the README, the hackathon summary and the verification report. Nothing is removed. Replacing those 41 files by hand is a complete update; the archive `embercoloss-megafilter-41-files.zip` holds exactly them at their paths. The repository was read (cloned) to confirm it matched the second version before this was prepared; nothing was written to it.

## 1. Review and test locally

Extract the prepared archive into a new folder. Do not extract the original ZIP into the same folder. Open a shell inside `embercoloss/`:

```bash
npm run release:check
npm run check:source
npm run test:offline
npm ci
npm run build
npm run start:fixtures
```

The first three checks do not require dependencies. Complete the real build and walkthrough before uploading; then stop the demo. What ran during preparation, and what did not, is in [verification/RELEASE_STATUS.md](verification/RELEASE_STATUS.md).

## 2. Update the existing repository

```bash
git clone https://github.com/sicutdeusvult/embercoloss.git embercoloss-live
cd embercoloss-live
git checkout -b dlmm-pro-update
# Copy the CONTENTS of the extracted embercoloss/ folder (here: next to this clone) over this clone, hidden files included
# (.github/, .env.example, .gitignore, .gitattributes, .npmrc, .nvmrc). Keep this clone's .git/ folder.
# node_modules/, dist/, .cache/ and .data-demo/ need not be copied if you built or tested in the extracted folder: Git ignores them.
git status --short
git add .
npm run release:check
git diff --cached --stat
git diff --cached
# Carefully review the staged diff and file list, including any previously ignored paths.
git commit -m "Ember: DLMM Pro launch engine, Lens and Watch, updated review package"
git push -u origin dlmm-pro-update
```

Then open a pull request from `dlmm-pro-update` into `main` on GitHub, read the diff once more there, and merge it. Pushing straight to `main` works too; the branch only gives you one more look. On macOS or Linux, from inside the clone, `cp -a ../embercoloss/. .` copies everything, hidden files included; on Windows, copy in Explorer with hidden items shown, or use `robocopy ..\embercoloss . /E /XD .git node_modules dist .cache .data-demo`. If you installed or built inside the extracted folder, its `node_modules/`, `dist/`, `.cache/` and `.data-demo/` come along with a plain copy; Git ignores all four, so they are not staged. After `git add .`, `git status --short` should list 25 added and 74 modified files and no deletion if `main` is still the first upload, or 7 modified files if it already holds the first version of this package.

If Git requests your identity, configure your preferred Git username and GitHub-provided no-reply address using `git config user.name` and `git config user.email` in this repository. Authenticate through Git Credential Manager, GitHub CLI, or SSH; never put an access token in the URL or source. This update changes the workflow file: if the push is refused with a message about the `workflow` scope, the credential in use is not allowed to update workflow files; add that scope to it (for the GitHub CLI, `gh auth refresh -s workflow`) or push over SSH. Do not force-push or overwrite existing history. For the browser uploader, extract first, keep folder paths, include hidden configuration files, and upload in batches; it takes a limited number of files per upload, so the Git CLI is the practical route for a tree of this size. Do not upload the ZIP itself as the source tree.

After the push, the workflow in `.github/workflows/ci.yml` runs on GitHub. Its first run, on the first version of this package, passed the `source` and `build` jobs and failed `launch-engine`: that job ran the simulator tests on an x86-64 runner, where the simulator's JIT corrupts the Node process that hosts it. The job now runs on `ubuntu-24.04-arm`, as Meteora's own simulator tests do. That change was rehearsed on emulated ARM64 during preparation, but it has not run on GitHub's machines: read the result of the next run before pointing anyone at the repository. `ubuntu-24.04-arm` is a runner for public repositories; if the repository is private, check that your plan offers it.

## 3. Repository settings

**Repository name:** `embercoloss`

**About description:** Ember: Solana launchpad on Meteora DLMM Pro, with tokenized-stock parity analytics, a perpetuals funding and risk desk, and the backend of the Seeker app's token reader. Keyless local fixture demo.

**Suggested topics:** `solana`, `meteora`, `dlmm`, `defi`, `hackathon`, `tokenized-stocks`, `perpetuals`, `coingecko`, `phoenix`, `seeker`, `typescript`, `react`, `nodejs`, `financial-markets`, `risk-analytics`, `paybox`.

**Website:** add your own verified public demo URL if you have one. Leave blank otherwise.

**Social preview:** upload `docs/assets/social-preview.png` in repository Settings > General > Social preview if that setting is available.

**Release:** create a release after validating the exact commit. The package version is unchanged (`1.39.0-ui.332`; the DLMM Pro engine and Lens and Watch are the two "Unreleased" entries at the top of `CHANGELOG_UI.md`), so name the tag for its content, for example `v1.39.0-ui.332-dlmm-pro`, with the title `Ember | DLMM Pro launches, Parity, Basis, Lens and Watch`. Describe the fixture demo, the offline tour, what passed, and what still needs verification. No license was selected for you; confirm ownership and third-party notices and choose the project license before publication.

**Hackathon portal:** use the project copy in `docs/HACKATHON.md`; fill in your actual team, track, demo video, event requirements, commit link, and verified deployment URL. Do not claim production readiness, audited security or tested on-chain fills based on this archive.
