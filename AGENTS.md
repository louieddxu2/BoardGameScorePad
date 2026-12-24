# Workflow

- When a requested change is done, run the relevant checks, summarize what goes in, and commit it locally with a clear message. Stage only files that belong to the change.
- The message `git` or `/git` means: summarize the changes and commit them.
- Push only when the user asks ("push", "推到雲端"); a request to publish V3test goes through the script below. If that push is rejected, run `git pull --rebase origin <current-branch>`, resolve conflicts conservatively and push again.

# Checks

- Match the effort to the risk. Small text, style or display changes need only the checks they touch; documentation needs none. Save broad regression runs for multiplayer, async races and data persistence.
- Type-check: `npx tsc --noEmit`. Core tests: `npm test`.
- Visible text or i18n changes: `powershell -ExecutionPolicy Bypass -File scripts\scan-hardcoded-chinese.ps1`.
- Tests and type-check are the default evidence. Browser verification is for when the user asks for it.

# Publishing V3test

1. Bring the undated first entry of `src/data/releaseNotes.ts` up to date and commit it. If the first entry is already in `main`, start a new undated one.
2. Run `npm run publish:v3test` from a clean `V3test`. It runs the dependency audit, type-check, theme check and core tests, bumps the service-worker cache and pushes, so the full suite need not run beforehand. A failed check stops the publish: fix the cause and rerun, or ask first when the fix is more than a small change.

# Releasing to main

1. Run `npm run sync:builtins` to copy newer bundled official scoreboards from the cloud into the app; it also raises `CURRENT_BUILTIN_VERSION`. If it reports that the content packs are out of date, ask the owner to press "Rebuild official catalog snapshot" in the admin card, then rerun; hand edits are not a way around that stop. Review its report and `git diff --stat`; open a single board only to investigate a problem. If anything changed, run the type-check and core tests and commit it separately.
2. Reread the first release-notes entry as a whole, condense it by the rules below, set its release date and commit.
3. Local `main` is the record of what was released, so it moves first: check `git merge-base --is-ancestor main V3test`, run `git branch -f main V3test`, then `git push origin main`.

# Release Notes

Shown to users in Settings → About. A reader should see at a glance what is different for them, and every statement should be backed by the code or history.

- One entry per release to `main`, compared with the previous release (use the `main` reflog for fast-forwards). Fixes to a feature that has not been released yet belong to that feature's item. Internal-only work gets no item, and a release with nothing else gets no entry.
- `new`: something users could not do before. `improved`: existing behavior changed, including a feature that moved. `fixed`: wrong behavior corrected.
- Write only what a user would notice and understand without knowing how the app works; leave out small adjustments and fixes that need explaining. Merge related changes into one item.
- One short sentence per item: name the feature or game and say what happens now. Add a condition only when users must act or their data is replaced.
- State the specific behavior; leave out anything the evidence does not support. Historical dates, version names and counts come from that release itself.
- Write zh-TW and en naturally, with the same meaning, scope and certainty. Correct published entries only on evidence.

# Code

- Keep each production TypeScript/JavaScript file at 600 lines or fewer; tests, static data and translations are exempt. Split by responsibility, keeping formatting and useful comments.
- A split changes only where code lives: hook and effect order, DOM nesting, keys, gestures and cleanup stay the same, with no added reads, observers, timers or repeated calculations. Afterwards run the type-check, related tests and a production build.

# User-Selected Colors

A color the user picked keeps its exact RGB and alpha in the UI and photo exports; legibility comes from outlines, shadows or backing. Read `docs/development/theme-contract.md` before changing colors, themes, text outlines or photo-export styling.

# Antigravity

Set sub-agent `Model` to `flash` or `flash_lite` for routine work.
