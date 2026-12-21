# Security policy

Show My Code reads other people's code, and often code that holds secrets, so security reports
are very welcome.

## Supported versions

| Version | Supported |
|---|---|
| 0.1.x (latest on `main`) | Yes |
| Older commits | No. Update first: `git pull && ./install.sh`, or `npx skills update` and then `install.sh --here` |

## Reporting a vulnerability

**Please don't open a public issue for a security problem.**

Report it privately through GitHub's private vulnerability reporting: open the repository's
**Security** tab, choose **Report a vulnerability**, or go straight to
https://github.com/felipesalinasr/show-my-code/security/advisories/new.
If that button or link isn't available, open an issue that only asks for a private contact,
with no details of the problem, and we'll set one up with you.

Please include:

- what an attacker can do, and what they need first (for example "a repo the victim scans")
- steps to reproduce, ideally with a minimal repo or `codemap.json`
- the output of `node <skill-folder>/scripts/build.mjs --check` (for example
  `~/.agents/skills/show-my-code`, or `skills/show-my-code` in a clone), your OS, `node -v` and
  `ffmpeg -version`
- whether `SMC_NO_SANDBOX=1` was set

What to expect: an acknowledgement within 7 days, a fix or a mitigation plan once the issue is
confirmed, and credit in the advisory and the changelog unless you'd rather stay anonymous.
Please give us a reasonable chance to ship a fix before you disclose publicly.

## The local-only guarantee

These are the promises Show My Code makes. Anything that breaks one of them is a security bug.

- **Show My Code's scripts never send your code anywhere.** The scan, validation and rendering
  scripts make no network calls and upload nothing. There is no telemetry. Your AI agent reads
  your code to write `codemap.json`, and it does so under its own provider's data policy, as it
  does for any other task. Use an agent with a local model if nothing may leave the machine.
- **Only the install downloads anything.** `install.sh` fetches the npm packages pinned in the
  skill's `package-lock.json` (`playwright`, `gsap` and Playwright's `playwright-core`, with install
  scripts disabled) and Playwright's headless Chromium, plus the small ffmpeg helper (a few MB)
  that Playwright always downloads with it. Nothing else is downloaded, ever.
- **Rendering is walled off.** Headless Chromium runs with its sandbox **on**, offline, and with
  every network request aborted. Turning the sandbox off takes an explicit `SMC_NO_SANDBOX=1`;
  it's never a silent fallback. Every generated page carries a Content-Security-Policy with
  `default-src 'none'`, so it can't load anything from the network. The map allows only inline
  scripts and styles whose hashes are listed in its policy, and the report only its per-build
  nonce script. The video frame page, which is only ever opened inside that offline, sandboxed
  Chromium, allows its own inline scripts.
- **Read-only on your code.** It never runs, builds, installs or imports the code it scans. It
  writes only inside `<repo>/.show-my-code/`, and it refuses to write through symlinks there.
- **No secrets in the outputs.** It never opens `.env`, key or credential files, and
  `scripts/validate.mjs` (in the skill folder) rejects API keys, tokens, private keys, emails and credentialed URLs in
  `codemap.json` before anything is rendered.

## In scope

- **Secret leakage into outputs.** Anything that gets a secret, credential, personal data or an
  internal URL from a scanned repo into `codemap.json`, `index.html`, `video.mp4`, `report.pdf`,
  the map images, or the terminal output, including ways around `validate.mjs`.
- **Sandbox and CSP escapes.** A generated page, or text from a scanned repo, that runs script it
  shouldn't, reaches the network, reads local files, or gets out of the Chromium sandbox or the
  Content-Security-Policy of the map, report or video pages.
- **Malicious-repo attacks on the scanner and build.** A repo crafted so that scanning or building
  it writes outside `.show-my-code/` (symlinks, path traversal), reads files outside the repo,
  runs commands (file names, git config or hooks, manifests), or hangs or crashes the tools in a
  way that harms the user.
- **The install script.** `install.sh` (the skill's installer, or the repository's top-level one
  that forwards to it) deleting or overwriting anything it shouldn't, copying more than the skill
  folder, downloading more than it says, running package install scripts, or using `sudo`.

## Out of scope

- Bugs in Node.js, Playwright, Chromium, GSAP or ffmpeg themselves. Please report those upstream
  (we'll still want to know if Show My Code makes one reachable).
- Problems that need an attacker who can already change files in the installed skill folder or
  run commands as you.
- What happens after you opt out of the sandbox with `SMC_NO_SANDBOX=1`, beyond the documented
  trade-off.
- Prompt injection that only changes how your AI agent behaves. If repo content can push secrets
  past `validate.mjs` or into an output, that part is in scope.
