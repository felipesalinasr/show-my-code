<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/brand/on-dark/horizontal.svg">
    <img alt="Show My Code" src="docs/brand/primary/horizontal.svg" width="420">
  </picture>
</p>

[![CI](https://github.com/felipesalinasr/show-my-code/actions/workflows/ci.yml/badge.svg)](https://github.com/felipesalinasr/show-my-code/actions/workflows/ci.yml)
[![MIT license](https://img.shields.io/badge/license-MIT-blue)](LICENSE)
[![macOS, Linux and WSL](https://img.shields.io/badge/macOS_·_Linux_·_WSL-Node_22.20%2B-444)](docs/installation.md)

## Understand the app you built with AI

See how your code fits together in an interactive map, a 30–60 second video and a one-page PDF.

![The explainer video: a guided tour of the app, showing the map, a part's details and each journey](docs/images/demo.gif)

## Install

With Node.js 22.20+ and an agent such as Claude Code, Codex or Cursor, run

```bash
npx skills add felipesalinasr/show-my-code -g
```

Open your project in the agent and say **“Show my code.”** Restart the agent if it was already open.

On first use, your agent asks before installing dependencies and downloading Chromium. Video also needs ffmpeg with libx264. [Installation and updates](docs/installation.md) · [Troubleshooting](docs/troubleshooting.md)

**Rendered locally.** Show My Code scripts don’t upload your code or collect telemetry. Your AI agent may send files to its provider. The separate skills installer has its own telemetry. [Privacy details](docs/privacy.md)

## Explore the results

Open `.show-my-code/index.html` to trace a journey through your app, inspect files and export the map, video or PDF.

<table>
  <tr>
    <td><img src="docs/images/preview.jpg" alt="Interactive map"><br><sub><b>The map:</b> every part of your app, grouped by layer</sub></td>
    <td><img src="docs/images/preview-panel.jpg" alt="Part details"><br><sub><b>Click a part:</b> what it does, key files, what it talks to</sub></td>
  </tr>
  <tr>
    <td><img src="docs/images/preview-cmdk.jpg" alt="Command menu"><br><sub><b>⌘K / Ctrl+K:</b> jump to any part, file or journey, or export</sub></td>
    <td><img src="docs/images/preview-report.jpg" alt="One-pager report"><br><sub><b>One-pager:</b> a print-ready PDF of the whole app on one page</sub></td>
  </tr>
</table>

<sub>Shown: the bundled example app (<a href="skills/show-my-code/examples/snapnote.codemap.json"><code>examples/snapnote.codemap.json</code></a>).</sub>

[Usage and music](docs/usage.md) · [Architecture](docs/architecture.md) · [Design](docs/design.md) · [Brand kit](docs/brand)

## Contributing and security

Contributions are welcome: see [CONTRIBUTING.md](CONTRIBUTING.md) and the [Code of Conduct](CODE_OF_CONDUCT.md). Please report security problems privately, as described in [SECURITY.md](SECURITY.md), not in a public issue. Changes are listed in [CHANGELOG.md](CHANGELOG.md).

## License

Show My Code is [MIT licensed](LICENSE). See [third-party notices](THIRD_PARTY_NOTICES.md) for fonts, music, dependencies and brand terms.

## Credits

- Design tokens adapted from the Linear spec in VoltAgent's [awesome-design-md](https://github.com/voltagent/awesome-design-md).
- Music from FreePD.com (including tracks by Kevin MacLeod and Bryan Teoh) and by HoliznaCC0; see [`assets/music/CREDITS.md`](skills/show-my-code/assets/music/CREDITS.md).
- Fonts: [Inter](https://github.com/rsms/inter) by The Inter Project Authors and [JetBrains Mono](https://github.com/JetBrains/JetBrainsMono) by JetBrains.
- Built with [Playwright](https://playwright.dev), [GSAP](https://gsap.com) and [ffmpeg](https://ffmpeg.org).
