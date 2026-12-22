# Troubleshooting

Run `node ~/.agents/skills/show-my-code/scripts/build.mjs --check` to check Node, Chromium and ffmpeg. Adjust the path for your agent. For missing dependencies, follow [setup](installation.md).

**Linux and the Chromium sandbox.** On some Linux setups Chromium's sandbox can't start, for example on Ubuntu 23.10+ (which restricts unprivileged user namespaces through AppArmor) or as root in a container. Show My Code then stops with a message; it never turns the sandbox off silently. The best fix is to let the sandbox run: use a regular user, or allow user namespaces for Playwright's Chromium on that host. On Ubuntu, the narrow way is an AppArmor profile that grants `userns` only to Playwright's `chrome-headless-shell` binary (in its cache, under `chromium_headless_shell-*/`), rather than lifting the restriction for the whole system; Chromium's [AppArmor user-namespace guide](https://chromium.googlesource.com/chromium/src/+/main/docs/security/apparmor-userns-restrictions.md) explains both options. If you accept the trade-off, `SMC_NO_SANDBOX=1` renders without Chromium's sandbox:

```bash
SMC_NO_SANDBOX=1 node <skill-dir>/scripts/build.mjs .show-my-code
```

The trade-off: network stays blocked, but if a Chromium bug were triggered by page content, the operating system would no longer contain it. The pages only hold content generated from your `codemap.json`, but only do this for code you trust.

If Chromium fails to start because system libraries are missing (common on minimal Linux images), run `npx playwright install-deps chromium` in the skill folder. It uses `sudo`.
