# Changelog

All notable changes to Show My Code are listed here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow
[Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [0.1.0] - 2026-12-21

First public release.

### Added

- An Agent Skill (`SKILL.md`) that works with any AI agent able to read `SKILL.md` and run shell
  commands: Claude Code, OpenAI Codex, Cursor, GitHub Copilot, Gemini CLI, OpenCode, Goose, Amp
  and others.
- The skill lives in `skills/show-my-code/`, which is all that `npx skills add`, `gh skill install`
  and `install.sh` copy: `SKILL.md`, the scripts, shared assets, templates, references, the
  example and the licenses. Tests, docs, CI files and the logo kit stay in the repository.
  (Paths below are relative to `skills/show-my-code/`.)
- `scripts/scan.mjs`: a fast, read-only inventory of a repository (languages, folders,
  frameworks, outside services, entry points, routes, imports), which never opens sensitive files.
- `scripts/validate.mjs`: checks `codemap.json` against its schema and blocks secrets, tokens,
  emails and credentialed URLs before anything is rendered.
- `scripts/build.mjs`: one command that builds every output into `<repo>/.show-my-code/`:
  - `index.html`, an interactive map of the app's parts, connections and user flows, with search,
    a command menu, guided flows and an Export menu
  - `video.mp4`, a 30-60 second explainer with CC0 background music (8 moods, `--music`) and a
    `video.jpg` poster
  - `report.pdf`, a one-page report
  - `map.png`, `map-light.png` and `map.svg`
- One design system shared by the map, video, images and report (`docs/design.md` in the
  repository), with Inter and JetBrains Mono bundled so nothing loads from the web.
- `install.sh`: from a git clone, installs the skill folder into `~/.agents/skills/show-my-code`
  (read by most agents) and links it for Claude Code, or sets up in place with `--here` (after
  `npx skills add`, `gh skill install` or a manual copy), or into one agent's folder with `--dir`.
  It never overwrites a folder that isn't empty or isn't this skill, never uses sudo, and is safe
  to re-run. The repository's top-level `install.sh` forwards to the skill's own.
- `node <skill-folder>/scripts/build.mjs --check` preflight for Node.js, headless Chromium and ffmpeg.

### Security

- Runs 100% locally: the scripts make no network calls at runtime and there is no telemetry.
  Only the install downloads anything: the npm packages pinned in `package-lock.json`
  (`playwright`, `gsap` and `playwright-core`, with install scripts disabled) and Playwright's
  headless Chromium with its small ffmpeg helper.
- Headless Chromium runs with its sandbox on, offline, with every request aborted. The only way to
  turn the sandbox off is the explicit `SMC_NO_SANDBOX=1`.
- Every generated page carries a Content-Security-Policy with `default-src 'none'`: the map
  allows only hash-listed inline scripts and styles, and the report only a per-build nonce
  script. Outputs are written without following symlinks.
- git and ffmpeg are run by absolute path, found only in absolute `PATH` entries, with the skill
  folder (never the scanned repo) as their working directory. On Windows,
  `NoDefaultCurrentDirectoryInExePath=1` is set so a program name is never looked up in the
  working directory. `install.sh` also runs its requirement checks from the skill folder.

[Unreleased]: https://github.com/felipesalinasr/show-my-code/compare/v0.1.0...HEAD
[0.1.0]: https://github.com/felipesalinasr/show-my-code/releases/tag/v0.1.0
