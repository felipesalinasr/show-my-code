# Privacy and safety

Your AI agent may send files to its model provider. Use a local model and check your agent settings for fully offline analysis. Review generated files before sharing them.

The separate skills CLI collects anonymous telemetry by default. Set `DISABLE_TELEMETRY=1` when using that CLI to opt out.

Every Show My Code script (scan, validate, map, video, images, PDF) runs on your machine. There's no account, no API key, no upload and no telemetry, and after the one-time setup it works offline.

- **Read-only on your repo.** It never runs, builds, installs or imports your code, and it writes only inside `.show-my-code/`.
- **Never opens secrets.** `.env` files (except templates like `.env.example`), keys, certificates, credential files and folders like `.ssh/` and `.aws/` are listed by name only. Their contents are never read, and `SKILL.md` tells your agent not to open them either.
- **Secret guard.** Before anything is rendered, `validate.mjs` rejects text in `codemap.json` that looks like an API key, token, JWT, private key, URL with a password or long random string, or that holds personal or internal details: an email address, phone number, path inside a home folder (`/Users/<name>`, `/home/<name>/...`), internal host name or private IP address. It also rejects invisible or text-direction characters, unknown keys, nesting deeper than 8 levels and file paths over 300 characters, and it folds look-alike letters (such as fullwidth) before checking, so they can't hide a secret. The full list is in the [schema notes](../skills/show-my-code/references/codemap-schema.md#notes).
- **Sandboxed, offline browser.** Rendering uses headless Chromium with its sandbox on (Playwright turns it off by default), in an offline context where every network request is blocked. Pages are loaded from memory, never from a URL.
- **Strict pages.** The map you open (`index.html`) has a strict, hash-based Content-Security-Policy (`default-src 'none'`, nothing remote), and the video and PDF pages set `default-src 'none'` too. Your data reaches every page only as text, never as HTML.
- **Symlink-safe writes.** Outputs are never written through symlinks, so a repo that plants a link inside `.show-my-code/` can't use it to overwrite files elsewhere.
- **Repo text is data, not instructions.** `SKILL.md` tells your agent to treat code, comments, docs, `scan.json` and any existing `.show-my-code/` files as material to describe, and to ignore instructions hidden in them.
- **Small supply chain.** Two direct dependencies (`playwright`, `gsap`; 3 packages in total), pinned exactly and installed with `--ignore-scripts`. Fonts and music ship inside the skill. git and ffmpeg are run with argument lists, never through a shell.
