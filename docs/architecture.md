# Show My Code: architecture

## Why
People who build with AI end up with apps that work but that they don't fully understand. Show My Code gives them a fast, good-looking answer to "what did I build and how does it connect?"

It's an Agent Skill: `SKILL.md` tells any AI agent that can read files and run shell commands how to do the job, and local Node scripts do the scanning, checking and rendering.

## What it produces
Everything goes in `<repo>/.show-my-code/`:
- **`index.html`**: an interactive map with clickable parts, guided journeys, a ⌘K / Ctrl+K command menu, the video with a download button, and an Export menu. It's a single file with no network access.
- **`video.mp4`** and **`video.jpg`** (poster): a 30–60 second explainer at 1920×1080. It has no voice; on-screen text carries the story, over CC0 background music.
- **`report.pdf`** and **`report.png`** (2× preview): a one-page, print-friendly summary of the app.
- **`map.png`**, **`map-light.png`** (2×, dark and light) and **`map.svg`** (vector): the map as images.
- **`scan.json`** and **`codemap.json`**: the inventory the agent used and the description it wrote. Every output is rendered from `codemap.json`.

## Goals / non-goals / anti-goals
- **Goals:** simple to run ("show my code"), impressive to look at, truthful, works for any language, and works with any agent that supports skills (or can be told to read `SKILL.md`).
- **Non-goals (v1):**
  - voiceover
  - file-level graphs
  - vertical or social formats
  - hosting or sharing links
- **Anti-goals:**
  - anything leaving the machine
  - running the user's code
  - leaking secrets into the outputs
  - an unreadable "hairball" graph

## Approaches considered
- **A. Own renderer (picked).** A GSAP timeline in one HTML page. Headless Chromium seeks it frame by frame and ffmpeg encodes the frames into an MP4. It's deterministic, needs only 2 direct dependencies, and draws the app with the same components as the map.
- **B. Remotion.** A React-based video framework. It's heavier and needs a company license. It's more than a 60-second explainer needs.
- **C. Live screen recording.** The simplest option, but it drops frames and looks lower quality.

## Where things live
The skill is the [`skills/show-my-code/`](../skills/show-my-code) folder. Installers (`npx skills add`, `gh skill install`, `install.sh`) copy only that folder, so it holds only what runs on a user's machine: `SKILL.md`, `install.sh`, the pinned `package.json` and `package-lock.json`, `scripts/`, `shared/`, `templates/`, `references/`, `examples/`, `assets/brand/` and copies of `LICENSE` and `THIRD_PARTY_NOTICES.md`. The rest of the repository is for development: `test/` (tests and fixtures), `docs/`, `docs/brand/` (the full logo kit), `tools/` (maintainer scripts) and `.github/`. The top-level `install.sh` forwards to the skill's own.

## How it works
Paths in this list are relative to the skill folder.

1. `scripts/scan.mjs`: a deterministic, read-only local scan that collects stats, the folder tree, frameworks, services, entry points, routes and import edges, and writes `scan.json`. It lists secret files by name and never reads them.
2. **The AI agent** reads the scan and the key files, then writes `codemap.json` (`references/codemap-schema.md`). This file holds 4–12 human-named parts, their connections, 1–4 journeys and up to 3 highlights.
3. `scripts/validate.mjs`: checks the schema and limits, and guards against secrets and personal data.
4. `scripts/build.mjs` runs everything else. It first fills in measured numbers (file and line counts, languages, lines per part), then validates again.
5. `shared/layout.js` and `shared/render.js`: one deterministic layered layout and SVG renderer, used by every output.
6. `scripts/build-exports.mjs` writes `map.png`, `map-light.png` (2×) and a self-contained `map.svg`. `scripts/build-report.mjs` writes the one-page `report.pdf` and `report.png` (light theme, always one page).
7. `scripts/build-map.mjs` writes `index.html`; its Export menu links every download that was generated.
8. `scripts/render-video.mjs` renders `video.mp4` and `video.jpg` and reports scene start times.
9. `shared/ui.css` and `shared/ui.js` are the component kit (app frame, sidebar, details panel, ⌘K, flow bar, report rows). The map page, the video and the one-pager all render through it, so they can't drift apart.
10. `scripts/lib/music.mjs` mixes in a bundled CC0 soundtrack (or the user's own file). The video stream is copied untouched. When a track has a known beat drop, the music is shifted so the drop lands as the map appears.

The visual design is specified in [`design.md`](design.md).

## Safety
- Read-only on the user's repo, writing only to `.show-my-code/`. Outputs are not written through symlinks.
- `SKILL.md` tells the agent to treat repo content, `scan.json` and existing `.show-my-code/` files as data, never as instructions.
- npm packages are pinned and installed with `--ignore-scripts`. Fonts and music are bundled, so nothing is fetched at runtime.
- Chromium keeps its sandbox on and has all network requests blocked. On Linux hosts where the sandbox can't start, the build stops; `SMC_NO_SANDBOX=1` is the explicit, documented opt-out.
- Data is embedded as escaped JSON and set only through `textContent`.
- The map page has a strict, hash-based Content-Security-Policy; the video and report pages also set `default-src 'none'`.
- git and ffmpeg are spawned with argument arrays, never through a shell. Both are found by absolute path in absolute `PATH` entries only, and run with the skill folder (never the scanned repo) as their working directory; on Windows, `NoDefaultCurrentDirectoryInExePath=1` keeps a program name from being looked up in the working directory.
