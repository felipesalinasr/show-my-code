# Show My Code

Turn a codebase into an interactive map, a 30–60 second explainer video and a one-page PDF.

```sh
npx show-my-code
```

Open your project in Claude Code, Codex, Cursor or another compatible agent and say **Show my code**.

Requires Node.js 20+ and Bash on macOS, Linux or WSL. The installer copies the bundled skill into `~/.agents/skills`, links Claude Code if available, installs locked npm dependencies and downloads headless Chromium. Video also needs ffmpeg with libx264.

Run `npx show-my-code --help` for options or `npx show-my-code@latest` to update.

Scanning and rendering run locally. Your AI agent may send code to its provider.

[Documentation and license notices](https://github.com/felipesalinasr/show-my-code)
