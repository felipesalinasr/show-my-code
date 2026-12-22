# Contributing to Show My Code

Thanks for helping. Show My Code is an Agent Skill: a `SKILL.md` plus a few Node scripts that any
AI agent able to read `SKILL.md` and run shell commands can follow. It turns a codebase into an
interactive map, an explainer video, map images and a one-page PDF, all on the user's own machine.

Bug reports, fixes, docs and design improvements are all welcome. For anything bigger than a small
fix, please open an issue first so we can agree on the approach.

## Review process

Fork the repository and open a pull request against `main`. @felipesalinasr reviews every change, including dependency updates. New commits require fresh approval. Both macOS and Ubuntu checks must pass.

## Repository layout

The skill is the [`skills/show-my-code/`](skills/show-my-code) folder, and that folder is all that
`npx skills add`, `gh skill install` and `./install.sh` copy to a user's machine. Keep it to what
the skill needs at runtime:

- `skills/show-my-code/`: `SKILL.md`, `install.sh` (the real installer), `package.json` and
  `package-lock.json` (the pinned runtime dependencies), `scripts/`, `shared/`, `templates/`,
  `references/`, `examples/`, `assets/brand/` (only the logo files the scripts read), and copies of
  `LICENSE` and `THIRD_PARTY_NOTICES.md`
- `test/`: every test, plus the fixtures (a fake sample app with fake secrets)
- `docs/`: design and architecture notes, README media
- `docs/brand/`: the full logo kit
- `tools/`: maintainer-only scripts
- the top-level `install.sh` only forwards to `skills/show-my-code/install.sh`, and the top-level
  `package.json` (development only, no dependencies) holds the `setup` and `test` scripts

Tests, docs, CI files and anything else a user doesn't need at runtime belong outside
`skills/show-my-code/`. If you change `LICENSE` or `THIRD_PARTY_NOTICES.md`, change the copy in
`skills/show-my-code/` too (a test checks that they match).

## Set up

You need Node.js 20+, npm, git, and ffmpeg with libx264 (only for the video).

```bash
git clone https://github.com/felipesalinasr/show-my-code
cd show-my-code
npm run setup                                       # sets up skills/show-my-code in place
node skills/show-my-code/scripts/build.mjs --check  # preflight: Node.js, headless Chromium, ffmpeg
```

`npm run setup` runs `skills/show-my-code/install.sh --here` (the same as `./install.sh --here`):
`npm ci --ignore-scripts` in `skills/show-my-code/` (so its `node_modules/` is there, gitignored),
Playwright's headless Chromium, and the preflight, and it explains anything that's missing (no
ffmpeg, no libx264, a Chromium sandbox that can't start).

To try your working copy as an installed skill, run `./install.sh` with no flags. It copies
`skills/show-my-code` to `~/.agents/skills/show-my-code` (and links it into `~/.claude/skills` for
Claude Code). Run it again after each change. `./install.sh --help` lists the other options.

## Run the tests

```bash
npm test                          # every test/*.test.mjs, with node --test
node --test test/scan.test.mjs    # one file
node tools/check-links.mjs        # every relative link and image in the Markdown files (npm test runs it too)
```

The tests render real pages in headless Chromium, so the setup above must be done first. Video
tests also need ffmpeg.

- **Real-repo end-to-end tests (optional).** `test/build-map.test.mjs` and `test/report.test.mjs`
  can also check a `codemap.json` written for a real repository. Run
  `SMC_E2E_CODEMAP=/path/to/codemap.json npm test`. Without `SMC_E2E_CODEMAP`, those tests are
  skipped.
- **Linux sandbox.** Show My Code always starts Chromium with its sandbox on. On some Linux setups
  the sandbox can't start (Ubuntu 23.10+ restricts unprivileged user namespaces; containers and
  root block it too). There, set `SMC_NO_SANDBOX=1` for your local runs. It's an explicit,
  documented opt-out: never add code that turns the sandbox off silently or falls back to no
  sandbox. Every launch goes through `skills/show-my-code/scripts/lib/chromium.mjs` (tests too:
  import `launchChromium` from it rather than `playwright`). CI sets `SMC_NO_SANDBOX=1` on
  Ubuntu only, for the same reason.

## Build something to look at

Use `out/` as your scratch folder. It's gitignored, so builds, renders and experiments there never
get committed:

```bash
mkdir -p out/demo && cp skills/show-my-code/examples/snapnote.codemap.json out/demo/codemap.json
node skills/show-my-code/scripts/build.mjs out/demo              # map, images, PDF and video
node skills/show-my-code/scripts/build.mjs out/demo --no-video   # faster: everything but the video
```

Don't commit generated files (`index.html`, `*.mp4`, `report.pdf`, map images) outside `docs/`.

## Rules that keep it safe

These matter more than anything else in a review.

- **Local only.** No network calls at runtime and no telemetry, ever. Chromium stays offline with
  every request aborted. Only setup (`install.sh` or `npm run setup`) downloads anything.
- **No new dependencies** without an issue first. The project has exactly two direct npm
  dependencies (`playwright`, `gsap`; three packages in total with `playwright-core`), pinned in
  `skills/show-my-code/package-lock.json` and installed with `--ignore-scripts`. Fonts and music
  ship inside the skill.
- **Read-only on the user's code.** Never run, build, install or import the code being scanned.
  Write only inside `<repo>/.show-my-code/`, through the symlink-safe helpers in
  `skills/show-my-code/scripts/lib/safe-write.mjs`.
- **Secrets stay out.** Never open sensitive files, and keep `skills/show-my-code/scripts/validate.mjs` strict. If you
  add a way for repo text to reach an output, make sure the validator covers it.

### Fake secrets in fixtures and tests

`test/fixtures/sample-app/` is a fake app the scanner tests run against. It stays out of the
skill folder, so it is never installed on a user's machine. It deliberately contains a
`.env` and a `keys/server.pem`, so the tests can prove they're never read. The `.gitignore`
ignores `.env*`, `*.pem` and `*.key` everywhere else and allows them only under `test/fixtures/`.

- Every secret-looking value must be obviously fake: `SECRET=should-not-appear`,
  `PEM-CONTENT-should-not-appear`, hosts under `example.com` or `.invalid`. Never paste a real
  credential, even an expired one.
- In tests, split provider-style samples so secret scanners don't flag the repo, as
  `test/validate.test.mjs` does: `` `sk_live_${'51H8abcdEFGHijkl1234'}` ``, not one literal string.

## Design

The map, the video, the images and the one-pager share one design system, described in
[`docs/design.md`](docs/design.md), with tokens in
[`skills/show-my-code/shared/theme.css`](skills/show-my-code/shared/theme.css). Please read it before
changing anything visual, keep to its tokens, and add before/after screenshots to UI pull requests.
[`docs/architecture.md`](docs/architecture.md) explains how the scripts fit together.

## Music

Only CC0 (public domain) tracks can be bundled. Prepare a track with
`node tools/prepare-music.mjs <source-audio> skills/show-my-code/assets/music/<mood>.m4a`
(70 seconds, -16 LUFS) and add its source and license to
[`skills/show-my-code/assets/music/CREDITS.md`](skills/show-my-code/assets/music/CREDITS.md).

## Pull requests

- Keep each PR focused on one change, and make sure `npm test` passes.
- Explain what changed and why, and how you tested it (include your OS).
- Add a line under "Unreleased" in [`CHANGELOG.md`](CHANGELOG.md) for anything users will notice.
- If you change how the skill behaves, update `skills/show-my-code/SKILL.md` and `README.md` too.
  `SKILL.md` must work for any agent, so avoid tool names that only one agent has.

Security problems go through private reporting, not issues: see [`SECURITY.md`](SECURITY.md).
Everyone taking part is expected to follow the [Code of Conduct](CODE_OF_CONDUCT.md).

By contributing, you agree that your contributions are licensed under the [MIT License](LICENSE).

## npm installer

The executable lives in `npm/cli.mjs`. Run `node tools/pack-cli.mjs` from the checkout to create a tarball under `out/`. The packer uses the skill version and tracked skill files from the working tree. It checks that the archive includes every runtime file and no extra files. CI installs the tarball into a temporary home on both supported platforms. Publishing is a separate maintainer action.
