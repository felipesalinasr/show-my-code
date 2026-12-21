<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="brand/on-dark/horizontal.svg">
    <img alt="Show My Code" src="brand/primary/horizontal.svg" width="420">
  </picture>
</p>

**Show My Code turns any codebase into an interactive map of how the app works, a 30–60 second explainer video, map images and a one-page PDF.**

**100% local: your code never leaves your machine.** No account, no upload, no telemetry ([details](#privacy-and-safety-100-local)).

It's an [Agent Skill](https://agentskills.io) (a `SKILL.md` plus local Node scripts) for any AI agent that can read files and run shell commands: Claude Code, OpenAI Codex, Cursor, GitHub Copilot, Gemini CLI, OpenCode, Goose, Amp, Windsurf, Cline, Roo Code, Continue and others. It's for people who build with AI and want to quickly see what they built and how everything connects.

![The explainer video: a guided tour of the app, showing the map, a part's details and each journey](docs/demo.gif)

<table>
  <tr>
    <td><img src="docs/preview.jpg" alt="Interactive map"><br><sub><b>The map:</b> every part of your app, grouped by layer</sub></td>
    <td><img src="docs/preview-panel.jpg" alt="Part details"><br><sub><b>Click a part:</b> what it does, key files, what it talks to</sub></td>
  </tr>
  <tr>
    <td><img src="docs/preview-cmdk.jpg" alt="Command menu"><br><sub><b>⌘K / Ctrl+K:</b> jump to any part, file or journey, or export</sub></td>
    <td><img src="docs/preview-report.jpg" alt="One-pager report"><br><sub><b>One-pager:</b> a print-ready PDF of the whole app on one page</sub></td>
  </tr>
</table>

<sub>Shown: the bundled example app (<a href="skills/show-my-code/examples/snapnote.codemap.json"><code>examples/snapnote.codemap.json</code></a>).</sub>

## Quick start

```bash
npx skills add felipesalinasr/show-my-code -g
```

The skill lives in [`skills/show-my-code/`](skills/show-my-code), so installers copy only that folder (the skill and its licenses), never this repository's tests, docs or CI files.

Then open any project in your agent and say:

> show my code

The first run finishes the setup. Your agent asks before it downloads anything, then installs the skill's npm packages and headless Chromium once. After that, everything runs offline. If your agent was already open, restart it so it picks up the new skill.

To finish the setup yourself right away instead, run this in a terminal:

```bash
bash ~/.agents/skills/show-my-code/install.sh --here
```

If the skill went only into Claude Code's folder, run `bash ~/.claude/skills/show-my-code/install.sh --here` instead. In general, it's `bash <skill-folder>/install.sh --here`.

`npx skills` is the [skills CLI](https://github.com/vercel-labs/skills) from Vercel Labs. It installs into 70+ agents, needs Node 22.20+ and is a separate tool with its own anonymous telemetry (set `DISABLE_TELEMETRY=1` to turn it off). With `-g`, the skill goes to `~/.agents/skills/show-my-code`, and agents that use their own folder, like Claude Code, get a link to it.

**Agents that run commands in their own sandbox** (for example Codex in its default mode, with no network and writes only inside your project): the one-time setup needs network access and writes outside the project (the skill folder and Playwright's cache), and each build starts headless Chromium, which that sandbox may block. Approve those commands to run outside the agent's sandbox, or run the setup command above yourself. This has nothing to do with `SMC_NO_SANDBOX`, which turns off Chromium's own sandbox (see [Linux and the Chromium sandbox](#privacy-and-safety-100-local)).

### Other ways to install

- **GitHub CLI.** Needs a recent `gh` (2.90+) that has the `gh skill` command, which is still a preview feature (check with `gh skill --help`). It finds the skill in `skills/show-my-code/`. Name the skill so it doesn't prompt for one, and pass `--scope user` for your personal skills folder (the default scope is the current project). Add `--agent <agent>` to pick the agent. Then run `bash <skill-folder>/install.sh --here` in the folder it installed to (or let the first run do it):
  ```bash
  gh skill install felipesalinasr/show-my-code show-my-code --scope user
  ```
- **git clone.** This copies the skill folder (`skills/show-my-code`) to `~/.agents/skills/show-my-code`, links `~/.claude/skills/show-my-code` to it if `~/.claude` exists, and sets it up:
  ```bash
  git clone --depth 1 https://github.com/felipesalinasr/show-my-code
  ./show-my-code/install.sh                          # or: --dir <skills-folder> for one specific agent
  ```
- **Manual copy.** Copy the [`skills/show-my-code`](skills/show-my-code) folder into your agent's skills folder (table below), keeping its name `show-my-code/`, then run `bash install.sh --here` inside it. Run `bash install.sh --help` to see every option.

`install.sh` never deletes or overwrites a folder unless it's empty or already holds this skill.

### Where agents look for skills

Personal (all-projects) folders. Most agents read the shared `~/.agents/skills/` folder, and the default install puts the skill there.

| Agent | Skills folder | Notes |
|---|---|---|
| Claude Code | `~/.claude/skills/` | `install.sh` links `~/.claude/skills/show-my-code` to the shared copy; so does `npx skills` when you pick Claude Code |
| OpenAI Codex | `~/.agents/skills/` | |
| Cursor | `~/.agents/skills/` | also `~/.cursor/skills/` |
| GitHub Copilot (CLI, VS Code agent mode) | `~/.agents/skills/` | also `~/.copilot/skills/` |
| Gemini CLI | `~/.agents/skills/` | also `~/.gemini/skills/` |
| OpenCode | `~/.agents/skills/` | also `~/.config/opencode/skills/` |
| Goose | `~/.agents/skills/` | |
| Amp | `~/.agents/skills/` | also `~/.config/agents/skills/` |
| Roo Code | `~/.agents/skills/` | also `~/.roo/skills/` |
| Windsurf (Cascade) | `~/.agents/skills/` | unverified; docs now live under Devin Desktop |
| Cline | `~/.cline/skills/` | `~/.agents/skills/` is unverified: use `./install.sh --dir ~/.cline/skills` |
| Continue | `~/.continue/skills/` | unverified (based on its source code): use `./install.sh --dir ~/.continue/skills` |

For a single project, most agents also read `<project>/.agents/skills/` (Claude Code: `<project>/.claude/skills/`). A per-project install puts `node_modules/` inside that project, so prefer the personal folder.

**Agent without skill support** (for example Aider): install the skill anywhere, then tell your agent:

> Read ~/.agents/skills/show-my-code/SKILL.md and follow it. $SKILL_DIR is ~/.agents/skills/show-my-code.

To make this permanent, add a line like this to your `AGENTS.md` or your agent's global instructions: *When asked to "show my code" or to map or explain this codebase visually, read ~/.agents/skills/show-my-code/SKILL.md and follow it.*

## Requirements

| | |
|---|---|
| **OS** | macOS or Linux. On Windows, use WSL (native Windows is untested). |
| **Node.js** | 20 or newer, with npm. |
| **ffmpeg** | Only for the video, and it must include the libx264 encoder (standard builds do). macOS: `brew install ffmpeg`. Debian/Ubuntu: `sudo apt install ffmpeg`. Fedora: `ffmpeg` from RPM Fusion (the default `ffmpeg-free` has no libx264). Without ffmpeg you still get the map, images and PDF. To use a specific build, set `FFMPEG_PATH=/path/to/ffmpeg`. |
| **One-time download** | Setup installs the pinned npm packages (`playwright` and `gsap`, about 25 MB, in the skill folder) and Playwright's headless Chromium (about 200 MB on disk, in Playwright's shared cache: `~/Library/Caches/ms-playwright` on macOS, `~/.cache/ms-playwright` on Linux). Nothing is downloaded after that. |
| **git** | Optional. With it, the scan respects your `.gitignore`. Without it, the scan walks the folders and still skips `node_modules`, build output and similar. |

## What you get

Running it in a repo creates a `.show-my-code/` folder:

| File | What it is |
|---|---|
| `index.html` | An **interactive map** of your app's main parts and how they talk to each other. Click any part to see what it does, its key files and its connections. Play **journeys** ("Saving a note", "Signing in") step by step, search with ⌘K / Ctrl+K, watch the video, and export everything. A single file that works offline. |
| `video.mp4` | A **30–60 second explainer** (1920×1080): a guided tour of your app's map, with each journey animated and captioned, and background music. There's no voice; on-screen text tells the story. `video.jpg` is its poster frame. |
| `report.pdf` | A **one-page report** to print or share: what the app does, the numbers, the map, every part, the main journeys and what's worth knowing. `report.png` is a 2× preview of the same page. |
| `map.png` · `map-light.png` · `map.svg` | **The map as an image**: dark and light PNGs at 2× for docs and slides, plus a vector SVG that scales to any size. |
| `codemap.json` | The plain-English description of your app that your agent wrote ([schema](skills/show-my-code/references/codemap-schema.md)). Every other file is rendered from it, so you can edit it and rebuild. |
| `scan.json` | The local inventory the agent used to decide what to read. Safe to delete. |

Everything can also be downloaded from the map's **Export** menu. Add `.show-my-code/` to your `.gitignore` if you don't want to commit it (the agent offers to do this).

## Privacy and safety: 100% local

Every Show My Code script (scan, validate, map, video, images, PDF) runs on your machine. There's no account, no API key, no upload and no telemetry, and after the one-time setup it works offline.

The only thing that reads your code is the AI agent you already use, under that agent's own data policy. Show My Code itself sends nothing anywhere. If you want nothing at all to leave your machine, use it with an agent that runs a local model.

- **Read-only on your repo.** It never runs, builds, installs or imports your code, and it writes only inside `.show-my-code/`.
- **Never opens secrets.** `.env` files (except templates like `.env.example`), keys, certificates, credential files and folders like `.ssh/` and `.aws/` are listed by name only. Their contents are never read, and `SKILL.md` tells your agent not to open them either.
- **Secret guard.** Before anything is rendered, `validate.mjs` rejects text in `codemap.json` that looks like an API key, token, JWT, private key, URL with a password or long random string, or that holds personal or internal details: an email address, phone number, path inside a home folder (`/Users/<name>`, `/home/<name>/...`), internal host name or private IP address. It also rejects invisible or text-direction characters, unknown keys, nesting deeper than 8 levels and file paths over 300 characters, and it folds look-alike letters (such as fullwidth) before checking, so they can't hide a secret. The full list is in the [schema notes](skills/show-my-code/references/codemap-schema.md#notes).
- **Sandboxed, offline browser.** Rendering uses headless Chromium with its sandbox on (Playwright turns it off by default), in an offline context where every network request is blocked. Pages are loaded from memory, never from a URL.
- **Strict pages.** The map you open (`index.html`) has a strict, hash-based Content-Security-Policy (`default-src 'none'`, nothing remote), and the video and PDF pages set `default-src 'none'` too. Your data reaches every page only as text, never as HTML.
- **Symlink-safe writes.** Outputs are never written through symlinks, so a repo that plants a link inside `.show-my-code/` can't use it to overwrite files elsewhere.
- **Repo text is data, not instructions.** `SKILL.md` tells your agent to treat code, comments, docs, `scan.json` and any existing `.show-my-code/` files as material to describe, and to ignore instructions hidden in them.
- **Small supply chain.** Two direct dependencies (`playwright`, `gsap`; 3 packages in total), pinned exactly and installed with `--ignore-scripts`. Fonts and music ship inside the skill. git and ffmpeg are run with argument lists, never through a shell.

**Linux and the Chromium sandbox.** On some Linux setups Chromium's sandbox can't start, for example on Ubuntu 23.10+ (which restricts unprivileged user namespaces through AppArmor) or as root in a container. Show My Code then stops with a message; it never turns the sandbox off silently. The best fix is to let the sandbox run: use a regular user, or allow user namespaces for Playwright's Chromium on that host. On Ubuntu, the narrow way is an AppArmor profile that grants `userns` only to Playwright's `chrome-headless-shell` binary (in its cache, under `chromium_headless_shell-*/`), rather than lifting the restriction for the whole system; Chromium's [AppArmor user-namespace guide](https://chromium.googlesource.com/chromium/src/+/main/docs/security/apparmor-userns-restrictions.md) explains both options. If you accept the trade-off, `SMC_NO_SANDBOX=1` renders without Chromium's sandbox:

```bash
SMC_NO_SANDBOX=1 node <skill-dir>/scripts/build.mjs .show-my-code
```

The trade-off: network stays blocked, but if a Chromium bug were triggered by page content, the operating system would no longer contain it. The pages only hold content generated from your `codemap.json`, but only do this for code you trust.

If Chromium fails to start because system libraries are missing (common on minimal Linux images), run `npx playwright install-deps chromium` in the skill folder. It uses `sudo`.

## Use

In any project, ask your agent:

> show my code

"Map my codebase" or "make a video of my app" work too. Your agent scans the repo, reads the important files, writes `codemap.json`, checks it and builds everything. That usually takes a few minutes, of which the video takes about one.

You can also rebuild by hand, for example after editing `codemap.json`. `<skill-dir>` is where the skill is installed, such as `~/.agents/skills/show-my-code`:

```bash
node <skill-dir>/scripts/build.mjs .show-my-code                 # everything
node <skill-dir>/scripts/build.mjs .show-my-code --no-video      # skip the video
node <skill-dir>/scripts/build.mjs .show-my-code --music launch  # another soundtrack
node <skill-dir>/scripts/build.mjs --check                       # check the setup
```

| Option | What it does |
|---|---|
| `--check` | Checks Node, the npm packages, headless Chromium and ffmpeg, then exits. |
| `--no-video` | Builds the map, images and PDF, and skips the video (no ffmpeg needed). |
| `--fps <n>` | 24, 25, 30 (default), 50 or 60. Higher is smoother but slower to render. |
| `--music <mood>` | A bundled mood (see [Music](#music)), `none`, or your own local audio file: `.mp3`, `.m4a`, `.aac`, `.wav`, `.ogg`, `.oga`, `.opus` or `.flac`, up to 200 MB. |
| `--no-music` | Makes the video silent. |
| `--repo <dir>` | The repo that `codemap.json` describes, used to count lines and check paths. Default: the folder that contains the output folder. |

Exit code 0 means the build finished. 1 means fix the printed errors and run it again. 2 means the map (`index.html`) was built but some outputs were skipped: usually just the video (ffmpeg missing), or, if headless Chromium couldn't start, the images, the PDF and the video. A Chromium sandbox failure stops the build this way even with `--no-video`. The message says what was skipped and how to fix it: missing packages or browser, run `install.sh --here` in the skill folder; sandbox, see [Linux and the Chromium sandbox](#privacy-and-safety-100-local). Lines starting with `!` are warnings or other skipped steps.

## Music

The video comes with background music, picked with `--music`. Every bundled track is **CC0** (public domain), so videos can be shared anywhere without crediting anyone.

**Product-demo tracks** (FreePD.com):

| Mood | Track | Feel |
|---|---|---|
| `demo` (default) | Fresh Focus | Bright, modern product-demo music, energetic from the first second |
| `launch` | Inventing Flight | Startup-launch energy; its lift lands right as the map appears |
| `keynote` | Inspiration | Inspiring keynote and pitch feel, steady and driving |
| `tech` | Screen Saver | Light, gentle tech electronica |

**Lo-fi tracks** (HoliznaCC0):

| Mood | Track | Feel |
|---|---|---|
| `upbeat` | Blue Skies | Upbeat lo-fi; the beat drops as the map appears |
| `bright` | Puppy Love | Warm, happy lo-fi |
| `chill` | City In The Rearview | Chill beats that build |
| `calm` | Night Driving | Calm, late-night instrumental |

Use `--no-music` for a silent video, or pass your own local file: `--music path/to/song.mp3`. The bundled tracks are already at −16 LUFS, your own file is loudness-normalized to the same level, and the music fades in and out with the video. Credits and sources are in [`shared/music/CREDITS.md`](skills/show-my-code/shared/music/CREDITS.md).

## Design

The map, the video and the PDF share one design system, written up in [`docs/DESIGN.md`](docs/DESIGN.md). It's inspired by Linear's product UI:
- an "inverted L" frame: a sidebar plus a header around an inset map panel
- columns styled like a board view
- a details panel styled like an issue sidebar
- a ⌘K command menu, tooltips that show keyboard shortcuts, and one accent color used sparingly

The tokens come from the Linear spec in VoltAgent's [awesome-design-md](https://github.com/voltagent/awesome-design-md). Show My Code is not affiliated with or endorsed by Linear. Inter and JetBrains Mono ship inside the skill, so the map and the video look the same on every machine without loading anything from the web.

## How it works

The scripts below live in the skill folder, [`skills/show-my-code/`](skills/show-my-code).

1. **Scan.** [`scripts/scan.mjs`](skills/show-my-code/scripts/scan.mjs) takes a fast, read-only inventory: languages, folders, frameworks, outside services, entry points, routes and imports. It writes `scan.json`.
2. **Understand.** Your agent reads the key files and writes `codemap.json`: 4–12 human-named parts, their connections, 1–4 user journeys and a few things worth knowing ([schema](skills/show-my-code/references/codemap-schema.md)).
3. **Validate.** [`scripts/validate.mjs`](skills/show-my-code/scripts/validate.mjs) checks the limits and blocks anything that looks like a secret.
4. **Render.** [`scripts/build.mjs`](skills/show-my-code/scripts/build.mjs) fills in measured numbers (files, lines, languages) and renders every output. One shared layout and SVG renderer draws the map everywhere. The video is built in code: a GSAP timeline is played frame by frame in headless Chromium and encoded to H.264 with ffmpeg.

More detail is in [`docs/architecture.md`](docs/architecture.md).

## Update and uninstall

- **Update:** run `npx skills update`. It replaces the skill folder, so the next run of the skill sets up the npm packages again (Chromium stays in its cache, so this is quick). With a clone, run `git pull` in it and then `./install.sh` again.
- **Uninstall:** delete the skill folder (for example `~/.agents/skills/show-my-code`) and the `~/.claude/skills/show-my-code` link if there is one. To free the disk space Chromium uses, delete the `chromium_headless_shell-*` folders in Playwright's cache (see [Requirements](#requirements)) if no other tool needs them. The `.show-my-code/` folders in your projects are yours to keep or delete.

## Develop

```bash
git clone https://github.com/felipesalinasr/show-my-code && cd show-my-code
npm run setup     # sets up skills/show-my-code in place: npm ci --ignore-scripts + headless Chromium + preflight
npm test          # the video tests need ffmpeg with libx264

# build the bundled example
mkdir -p out/demo && cp skills/show-my-code/examples/snapnote.codemap.json out/demo/codemap.json
node skills/show-my-code/scripts/build.mjs out/demo
```

| Folder | What's in it |
|---|---|
| [`skills/show-my-code/`](skills/show-my-code) | The skill, and only what it needs at runtime: `SKILL.md`, `install.sh`, `scripts/`, `shared/` (layout, renderer, UI kit, fonts, music), `templates/`, `references/`, `examples/`, `assets/brand/`, the pinned `package.json` and `package-lock.json`, and copies of `LICENSE` and `THIRD_PARTY_NOTICES.md`. Its `node_modules/` is where `npm run setup` installs the packages. |
| [`test/`](test) | The tests and their fixtures (a fake sample app with fake secrets). |
| [`docs/`](docs) | Design and architecture notes, and the README media. |
| [`brand/`](brand) | The full logo kit (SVG and PNG). |
| [`tools/`](tools) | Maintainer scripts: the recipe that prepared the bundled music and a Markdown link checker. |

The root `package.json` is for development only and has no dependencies; the top-level `install.sh` forwards to `skills/show-my-code/install.sh`.

The example has no real repo behind it, so the demo build prints `! ... does not exist in the repo` warnings. They're expected. `out/` is ignored by git, so use it for scratch builds. The optional real-repo tests in `test/build-map.test.mjs` and `test/report.test.mjs` run only when `SMC_E2E_CODEMAP` points at a `codemap.json` built from a real repo: `SMC_E2E_CODEMAP=/path/to/codemap.json npm test`. Otherwise they're skipped. Test fixtures only ever contain fake secrets.

## Contributing and security

Contributions are welcome: see [CONTRIBUTING.md](CONTRIBUTING.md) and the [Code of Conduct](CODE_OF_CONDUCT.md). Please report security problems privately, as described in [SECURITY.md](SECURITY.md), not in a public issue. Changes are listed in [CHANGELOG.md](CHANGELOG.md).

## License

The code is released under the [MIT License](LICENSE). Copyright 2026 Felipe Salinas.

Third-party parts keep their own licenses:
- **Fonts:** Inter and JetBrains Mono, SIL Open Font License 1.1 ([`shared/fonts/`](skills/show-my-code/shared/fonts)).
- **Music:** CC0 1.0 public domain ([`shared/music/CREDITS.md`](skills/show-my-code/shared/music/CREDITS.md)).
- **Playwright:** Apache-2.0. It's an npm dependency, not part of this repo, and the Chromium it downloads comes with its own notices.
- **GSAP:** GreenSock's [standard no-charge license](https://gsap.com/standard-license). It's an npm dependency, not part of this repo, and it's used only inside the page that renders the video on your machine. None of the files you share contain it.
- **Logos** in [`brand/`](brand) (and the copies in `skills/show-my-code/assets/brand/`) are the project's marks. The MIT License doesn't cover them; you may use them to refer to Show My Code.

Full details: [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

## Credits

- Design tokens adapted from the Linear spec in VoltAgent's [awesome-design-md](https://github.com/voltagent/awesome-design-md).
- Music from FreePD.com (including tracks by Kevin MacLeod and Bryan Teoh) and by HoliznaCC0; see [`shared/music/CREDITS.md`](skills/show-my-code/shared/music/CREDITS.md).
- Fonts: [Inter](https://github.com/rsms/inter) by The Inter Project Authors and [JetBrains Mono](https://github.com/JetBrains/JetBrainsMono) by JetBrains.
- Built with [Playwright](https://playwright.dev), [GSAP](https://gsap.com) and [ffmpeg](https://ffmpeg.org).
