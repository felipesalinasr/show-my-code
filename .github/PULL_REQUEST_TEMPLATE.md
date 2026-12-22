## What and why

<!-- What does this change, and why? Link the issue if there is one (Fixes #123). -->

## How I tested it

<!-- Commands you ran and on which OS. For visual changes, add before/after screenshots. -->

- [ ] `npm test` passes
- OS:

## Checklist

- [ ] Still 100% local: no network calls at runtime, no telemetry, no uploads.
- [ ] No new npm dependencies (or an issue agreed on one first).
- [ ] Chromium still starts only through `skills/show-my-code/scripts/lib/chromium.mjs`, sandbox on unless `SMC_NO_SANDBOX=1`.
- [ ] `skills/show-my-code/` still holds only runtime files (tests, docs, tools and CI stay outside it).
- [ ] Outputs are still written only inside `<repo>/.show-my-code/`.
- [ ] Any secret-looking value in tests or fixtures is obviously fake (see CONTRIBUTING.md).
- [ ] Visual changes follow `docs/design.md`.
- [ ] Docs updated where behavior changed (`README.md`, `skills/show-my-code/SKILL.md`, `CHANGELOG.md` under "Unreleased").
- [ ] `SKILL.md` wording still works for any agent, not just one.
