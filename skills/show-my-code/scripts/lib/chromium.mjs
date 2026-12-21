// One way to start headless Chromium for every script (map images, one-pager, video, --check).
//
// Chromium's sandbox is ON (Playwright would otherwise pass --no-sandbox). The only way to turn it
// off is the explicit opt-out SMC_NO_SANDBOX=1. If the sandbox cannot start, launching fails with
// a message that explains the trade-off; there is never a silent fallback to no sandbox.
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const NO_SANDBOX_ENV = 'SMC_NO_SANDBOX';
const SKILL_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

/** True unless the user explicitly opted out with SMC_NO_SANDBOX=1. */
export function sandboxEnabled(env = process.env) {
  return String(env[NO_SANDBOX_ENV] ?? '').trim() !== '1';
}

/** The launch options every script uses. */
export function chromiumLaunchOptions(env = process.env) {
  return { headless: true, chromiumSandbox: sandboxEnabled(env) };
}

const SANDBOX_RE = /No usable sandbox|zygote_host_impl_linux|suid_sandbox|setuid sandbox|apparmor-userns|crbug\.com\/638180|Running as root without --no-sandbox|Failed to move to new namespace|credentials\.cc|sandbox_linux/i;
const MISSING_LIBS_RE = /missing dependencies|error while loading shared libraries/i;
const MISSING_BROWSER_RE = /Executable doesn't exist|download new browsers/i;

function firstLine(text, re) {
  const lines = String(text || '').split('\n').map((l) => l.trim()).filter(Boolean);
  const found = (re && lines.find((l) => re.test(l))) || lines[0] || 'unknown error';
  const line = found.replace(/^(\[[^\]]*\]\s*)+/, '') || found; // drop "[pid=1][err] [..:FATAL:..]" log prefixes
  return line.length > 200 ? line.slice(0, 197) + '…' : line;
}

/**
 * Turn a launch failure into an actionable error. `kind` is one of
 * 'missing-deps' | 'missing-browser' | 'missing-libs' | 'sandbox' | 'other'.
 */
export function explainLaunchError(err, { sandbox = true, skillDir = SKILL_DIR } = {}) {
  const raw = String((err && err.message) || err || '');
  const code = err && err.code;
  const inSkill = `cd "${skillDir}" && `;
  let kind = 'other';
  let message;
  if (code === 'ERR_MODULE_NOT_FOUND' || /Cannot find (package|module) 'playwright/.test(raw)) {
    kind = 'missing-deps';
    message = `Dependencies missing → run: bash "${path.join(skillDir, 'install.sh')}" --here`;
  } else if (MISSING_BROWSER_RE.test(raw)) {
    kind = 'missing-browser';
    message = `Headless Chromium missing → run: ${inSkill}npx playwright install chromium-headless-shell`;
  } else if (MISSING_LIBS_RE.test(raw)) {
    kind = 'missing-libs';
    message = `Headless Chromium is missing system libraries (${firstLine(raw, MISSING_LIBS_RE)})\n` +
      `    → Linux: ${inSkill}npx playwright install-deps chromium   (installs them with sudo)`;
  } else if (sandbox && SANDBOX_RE.test(raw)) {
    kind = 'sandbox';
    message = [
      `Headless Chromium could not start its sandbox on this machine (${firstLine(raw, SANDBOX_RE)})`,
      `    Show My Code keeps Chromium's sandbox ON, so even a bug in a rendered page stays walled off from the rest`,
      `    of your machine. Some Linux setups block it: Ubuntu 23.10+ restricts unprivileged user namespaces`,
      `    (AppArmor), and containers or running as root can too.`,
      `    → Best fix: run as a normal (non-root) user, or allow Chromium's sandbox on this system`,
      `      (on Ubuntu 23.10+, an AppArmor profile that lets Playwright's Chromium use user namespaces).`,
      `    → Or opt out on purpose: set ${NO_SANDBOX_ENV}=1, e.g. ${NO_SANDBOX_ENV}=1 node "${path.join(skillDir, 'scripts', 'build.mjs')}" .show-my-code`,
      `      Pages still render offline with every network request blocked, but without the sandbox as a`,
      `      second wall. Only do this for code you trust.`,
    ].join('\n');
  } else {
    message = `Headless Chromium could not start: ${firstLine(raw)}\n` +
      `    → Try: ${inSkill}npx playwright install chromium-headless-shell` +
      (process.platform === 'linux' ? `  (Linux: also npx playwright install-deps chromium)` : '');
  }
  const out = new Error(message, { cause: err });
  out.name = 'ChromiumLaunchError';
  out.kind = kind;
  return out;
}

let warnedNoSandbox = false;

/** Launch headless Chromium with the sandbox ON (unless SMC_NO_SANDBOX=1). Throws an explained error. */
export async function launchChromium({ env = process.env } = {}) {
  const options = chromiumLaunchOptions(env);
  let chromium;
  try {
    ({ chromium } = await import('playwright'));
  } catch (e) {
    throw explainLaunchError(e, { sandbox: options.chromiumSandbox });
  }
  if (!options.chromiumSandbox && !warnedNoSandbox) {
    warnedNoSandbox = true;
    process.stderr.write(`! ${NO_SANDBOX_ENV}=1: Chromium runs WITHOUT its sandbox (you opted out). ` +
      'Pages still render offline with every network request blocked.\n');
  }
  try {
    return await chromium.launch(options);
  } catch (e) {
    throw explainLaunchError(e, { sandbox: options.chromiumSandbox });
  }
}
