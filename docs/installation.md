# Installation

## Quick start

With Node.js 20+ and Bash, run

```bash
npx show-my-code
```

The [npm installer](https://www.npmjs.com/package/show-my-code) installs the skill in `~/.agents/skills`, links Claude Code when available and finishes setup immediately. Restart your agent and say **Show my code** in a project. Video also needs ffmpeg with libx264.

Use `npx show-my-code --dir ~/.cursor/skills` for a specific agent. Run `npx show-my-code --help` to see options without installing the skill.

## Alternative using the skills CLI

```bash
npx skills add felipesalinasr/show-my-code -g
```

The skill lives in [`skills/show-my-code/`](../skills/show-my-code), so installers copy only that folder (the skill and its licenses), never this repository's tests, docs or CI files.

Then open any project in your agent and say:

> show my code

The first run finishes the setup. Your agent asks before it downloads anything, then installs the skill's npm packages and headless Chromium once. After that, everything runs offline. If your agent was already open, restart it so it picks up the new skill.

To finish the setup yourself right away instead, run this in a terminal:

```bash
bash ~/.agents/skills/show-my-code/install.sh --here
```

If the skill went only into Claude Code's folder, run `bash ~/.claude/skills/show-my-code/install.sh --here` instead. In general, it's `bash <skill-folder>/install.sh --here`.

`npx skills` is the [skills CLI](https://github.com/vercel-labs/skills) from Vercel Labs. It installs into 70+ agents, needs Node 22.20+ and is a separate tool with its own anonymous telemetry (set `DISABLE_TELEMETRY=1` to turn it off). With `-g`, the skill goes to `~/.agents/skills/show-my-code`, and agents that use their own folder, like Claude Code, get a link to it.

**Agents that run commands in their own sandbox** (for example Codex in its default mode, with no network and writes only inside your project): the one-time setup needs network access and writes outside the project (the skill folder and Playwright's cache), and each build starts headless Chromium, which that sandbox may block. Approve those commands to run outside the agent's sandbox, or run the setup command above yourself. This has nothing to do with `SMC_NO_SANDBOX`, which turns off Chromium's own sandbox (see [Linux and the Chromium sandbox](troubleshooting.md)).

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
- **Manual copy.** Copy the [`skills/show-my-code`](../skills/show-my-code) folder into your agent's skills folder (table below), keeping its name `show-my-code/`, then run `bash install.sh --here` inside it. Run `bash install.sh --help` to see every option.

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

## Update and uninstall

The bundled installer stages dependencies and checks Chromium before replacing a working copy. If setup fails, fix the reported problem and rerun the original command. A third-party installer such as `npx skills update` manages its own replacement of the skill files.

- **Update with npm** — run `npx show-my-code@latest`, repeating any custom `--dir` option.
- **Update with the skills CLI** — run `npx skills update`. It replaces the skill folder, so the next run of the skill sets up the npm packages again (Chromium stays in its cache, so this is quick). With a clone, run `git pull` in it and then `./install.sh` again.
- **Uninstall:** delete the skill folder (for example `~/.agents/skills/show-my-code`) and the `~/.claude/skills/show-my-code` link if there is one. To free the disk space Chromium uses, delete the `chromium_headless_shell-*` folders in Playwright's cache (see [Requirements](installation.md#requirements)) if no other tool needs them. The `.show-my-code/` folders in your projects are yours to keep or delete.
