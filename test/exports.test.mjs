import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { buildExports, exportPageHtml, exportPageCsp } from '../skills/show-my-code/scripts/build-exports.mjs';
import { chromiumLaunchOptions, sandboxEnabled, explainLaunchError, launchChromium } from '../skills/show-my-code/scripts/lib/chromium.mjs';
import { readValidCodemap, CodemapInputError } from '../skills/show-my-code/scripts/lib/codemap-input.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'); // the repository
const SKILL = path.join(ROOT, 'skills', 'show-my-code'); // the skill folder: scripts, shared, templates, examples
const sample = () => JSON.parse(fs.readFileSync(path.join(SKILL, 'examples', 'snapnote.codemap.json'), 'utf8'));

function pngSize(file) {
  const b = fs.readFileSync(file);
  assert.equal(b.toString('ascii', 1, 4), 'PNG', `${file} is a PNG`);
  return { w: b.readUInt32BE(16), h: b.readUInt32BE(20) };
}

test('exports dark + light PNG at 2x and a self-contained SVG', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'smc-exp-'));
  const out = await buildExports({ codemap: sample(), outDir: dir });
  for (const f of [out.png, out.pngLight, out.svg]) assert.ok(fs.statSync(f).size > 10_000, `${f} non-trivial`);

  const d = pngSize(out.png), l = pngSize(out.pngLight);
  assert.deepEqual(d, l, 'dark and light are the same size');
  assert.ok(d.w >= 2000 && d.w <= 3600, `2x width in range (${d.w})`);
  assert.ok(d.w / d.h > 1.5 && d.w / d.h < 5, `sane aspect (${(d.w / d.h).toFixed(2)})`);

  const svg = fs.readFileSync(out.svg, 'utf8');
  assert.match(svg, /^<\?xml/);
  assert.match(svg, /<svg[^>]+xmlns="http:\/\/www\.w3\.org\/2000\/svg"/);
  assert.match(svg, /@font-face\{font-family:"Inter";src:url\(data:font\/woff2;base64,/, 'fonts embedded');
  assert.doesNotMatch(svg, /<script/i, 'no scripts');
  assert.doesNotMatch(svg, /(?:href|src)="https?:/i, 'no external references');
  assert.match(svg, /Notes API/, 'labels are real text (selectable, searchable)');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('codemap text cannot inject markup into the exports', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'smc-exp-xss-'));
  const cm = sample();
  cm.project.name = '</script><img src=x onerror=alert(1)>';
  cm.nodes[0].label = '<svg onload=alert(2)>';
  const out = await buildExports({ codemap: cm, outDir: dir });
  const svg = fs.readFileSync(out.svg, 'utf8');
  assert.doesNotMatch(svg, /<svg onload/i, 'label escaped in SVG');
  assert.match(svg, /&lt;svg onload/, 'label kept as text');
  assert.doesNotMatch(svg, /<img/i);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('symlinks at map.png / map-light.png / map.svg are replaced, never written through; a symlinked folder is refused', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'smc-exp-link-'));
  const dir = path.join(root, 'out');
  const victims = path.join(root, 'victims');
  fs.mkdirSync(dir);
  fs.mkdirSync(victims);
  for (const f of ['map.png', 'map-light.png', 'map.svg']) {
    fs.writeFileSync(path.join(victims, f + '.txt'), `keep ${f}\n`);
    fs.symlinkSync(path.join(victims, f + '.txt'), path.join(dir, f));
  }
  const out = await buildExports({ codemap: sample(), outDir: dir });
  for (const f of ['map.png', 'map-light.png', 'map.svg']) {
    assert.equal(fs.readFileSync(path.join(victims, f + '.txt'), 'utf8'), `keep ${f}\n`, `${f}: symlink target untouched`);
    assert.ok(fs.lstatSync(path.join(dir, f)).isFile(), `${f} is now a regular file`);
  }
  pngSize(out.png);
  assert.deepEqual(fs.readdirSync(dir).sort(), ['map-light.png', 'map.png', 'map.svg'], 'no temp files left behind');

  const linked = path.join(root, '.show-my-code');
  fs.symlinkSync(victims, linked);
  await assert.rejects(buildExports({ codemap: sample(), outDir: linked }), /symbolic link/);
  assert.deepEqual(fs.readdirSync(victims).sort(), ['map-light.png.txt', 'map.png.txt', 'map.svg.txt'], 'nothing written into the link target');
  fs.rmSync(root, { recursive: true, force: true });
});

// One launch helper for every script: sandbox ON unless SMC_NO_SANDBOX=1, clear messages on failure.
test('Chromium launch helper: sandbox ON by default, SMC_NO_SANDBOX=1 is the only opt-out', () => {
  assert.deepEqual(chromiumLaunchOptions({}), { headless: true, chromiumSandbox: true });
  assert.equal(sandboxEnabled({}), true);
  for (const v of ['0', 'true', 'yes', '', ' ']) assert.equal(sandboxEnabled({ SMC_NO_SANDBOX: v }), true, `"${v}" keeps the sandbox on`);
  assert.equal(sandboxEnabled({ SMC_NO_SANDBOX: '1' }), false);
  assert.deepEqual(chromiumLaunchOptions({ SMC_NO_SANDBOX: '1' }), { headless: true, chromiumSandbox: false });
});

test('Chromium launch helper: failures become actionable messages (never a silent fallback)', () => {
  const sandboxLogs = [
    'browserType.launch: Target page, context or browser has been closed\nBrowser logs:\n[FATAL:zygote_host_impl_linux.cc(128)] No usable sandbox! If you are running on Ubuntu 23.10+ ...',
    'browserType.launch: Browser closed.\n[FATAL:zygote_host_impl_linux.cc(90)] Running as root without --no-sandbox is not supported. See https://crbug.com/638180.',
  ];
  for (const raw of sandboxLogs) {
    const e = explainLaunchError(new Error(raw), { sandbox: true, skillDir: '/skills/show-my-code' });
    assert.equal(e.kind, 'sandbox');
    assert.match(e.message, /could not start its sandbox/);
    assert.match(e.message, /SMC_NO_SANDBOX=1/, 'names the explicit opt-out');
    assert.match(e.message, /Only do this for code you trust/, 'explains the trade-off');
    assert.ok(e.cause instanceof Error, 'keeps the original error');
  }
  // With the sandbox already off, a crash is not reported as a sandbox problem.
  assert.notEqual(explainLaunchError(new Error(sandboxLogs[0]), { sandbox: false }).kind, 'sandbox');

  const missing = explainLaunchError(new Error("browserType.launch: Executable doesn't exist at /x/chrome-headless-shell"), { skillDir: '/s' });
  assert.equal(missing.kind, 'missing-browser');
  assert.match(missing.message, /npx playwright install chromium-headless-shell/);
  assert.doesNotMatch(missing.message, /SMC_NO_SANDBOX/);

  const libs = explainLaunchError(new Error('browserType.launch: Host system is missing dependencies to run browsers.'), { skillDir: '/s' });
  assert.equal(libs.kind, 'missing-libs');
  assert.match(libs.message, /install-deps/);

  const deps = explainLaunchError(Object.assign(new Error("Cannot find package 'playwright'"), { code: 'ERR_MODULE_NOT_FOUND' }), { skillDir: '/s' });
  assert.equal(deps.kind, 'missing-deps');
  assert.match(deps.message, /install\.sh" --here/);

  const other = explainLaunchError(new Error('something odd\nmore detail'), { skillDir: '/s' });
  assert.equal(other.kind, 'other');
  assert.match(other.message, /could not start: something odd/);
});

test('the export page has a default-src \'none\' nonce CSP; only its own scripts run', async () => {
  const nonce = 'dGVzdC1ub25jZS0xMjM0NQ==';
  const html = exportPageHtml(sample(), 'dark', { nonce });
  const csp = exportPageCsp(nonce);
  assert.match(csp, /^default-src 'none';/);
  assert.match(csp, /script-src 'nonce-dGVzdC1ub25jZS0xMjM0NQ=='/);
  assert.doesNotMatch(csp, /unsafe-inline|unsafe-eval|https?:/);
  assert.ok(html.indexOf(`content="${csp}"`) > 0 && html.indexOf(`content="${csp}"`) < html.indexOf('<script'), 'CSP comes before any script');
  const scripts = [...html.matchAll(/<script(\s[^>]*)?>/gi)].map((m) => m[1] || '');
  for (const attrs of scripts) {
    if (!/application\/json/.test(attrs)) assert.match(attrs, new RegExp(`nonce="${nonce}"`), `every executable script is nonced: <script${attrs}>`);
  }
  assert.throws(() => exportPageHtml(sample(), 'blue'), /theme/);

  // Rendered: no CSP violations, and markup that slipped past escaping could not run.
  const browser = await launchChromium();
  try {
    const context = await browser.newContext({ offline: true });
    await context.route('**/*', (r) => r.abort());
    const page = await context.newPage();
    const errors = [];
    page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
    await page.setContent(html, { waitUntil: 'load' });
    await page.waitForFunction(() => window.__ready || window.__error, null, { timeout: 30000 });
    assert.equal(await page.evaluate(() => window.__error), undefined);
    assert.deepEqual(errors, [], 'no CSP violations while rendering');
    const injected = html.replace('</body>', '<script>window.__pwned = 1</script><img src=x onerror="window.__pwned = 2"></body>');
    await page.setContent(injected, { waitUntil: 'load' });
    await page.waitForFunction(() => window.__ready || window.__error, null, { timeout: 30000 });
    assert.equal(await page.evaluate(() => window.__pwned), undefined, 'an inline script without the nonce is blocked');
    await context.close();
  } finally {
    await browser.close();
  }
});

// The standalone CLIs embed the codemap just like build.mjs, so they validate it first.
test('standalone CLIs validate codemap.json first: unknown keys and secrets are refused, nothing is written', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'smc-cli-validate-'));
  const bad = sample();
  bad.internal = 'call +1 555 010 9999';
  bad.nodes[0].notes = [[['sk_live_' + 'a1B2c3D4e5F6g7H8i9J0k1L2']]];
  const badFile = path.join(dir, 'codemap.json');
  fs.writeFileSync(badFile, JSON.stringify(bad));
  const out = path.join(dir, 'out');
  const clis = [
    ['build-map.mjs', [badFile, '--out', path.join(out, 'index.html')]],
    ['build-exports.mjs', [badFile, '--out', out]],
    ['build-report.mjs', [badFile, '--out', path.join(out, 'report.pdf')]],
    ['render-video.mjs', [badFile, '--out', path.join(out, 'video.mp4'), '--still', '1']],
  ];
  for (const [cli, args] of clis) {
    const r = spawnSync(process.execPath, [path.join(SKILL, 'scripts', cli), ...args], { encoding: 'utf8', timeout: 30_000 });
    assert.equal(r.status, 1, `${cli} exits 1: ${r.stdout}${r.stderr}`);
    assert.match(r.stderr, /unknown top-level key "internal"/, `${cli} names the unknown key`);
    assert.match(r.stderr, /nodes\[0\] has unknown key "notes"/, `${cli} names the nested unknown key`);
    assert.match(r.stderr, /error\(s\); nothing was written/, cli);
    assert.doesNotMatch(r.stdout + r.stderr, /555 010 9999|a1B2c3D4e5F6/, `${cli} never echoes the values`);
    assert.equal(fs.existsSync(out), false, `${cli} wrote nothing`);
  }
  // Unreadable or broken JSON: a clear message and exit 1.
  fs.writeFileSync(badFile, '{ nope');
  const r = spawnSync(process.execPath, [path.join(SKILL, 'scripts', 'build-map.mjs'), badFile, '--out', path.join(out, 'index.html')], { encoding: 'utf8' });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /✗ could not read .*codemap\.json/);
  assert.throws(() => readValidCodemap(badFile), CodemapInputError);
  // A valid codemap passes through unchanged; warnings are reported, not fatal.
  fs.writeFileSync(badFile, JSON.stringify(sample()));
  const warnings = [];
  assert.deepEqual(readValidCodemap(badFile, { onWarning: (w) => warnings.push(w) }), sample());
  // --out before the codemap path still finds the codemap (build-exports).
  const r2 = spawnSync(process.execPath, [path.join(SKILL, 'scripts', 'build-exports.mjs'), '--out', out, path.join(dir, 'missing.json')], { encoding: 'utf8' });
  assert.equal(r2.status, 1);
  assert.match(r2.stderr, /could not read .*missing\.json/);
  fs.rmSync(dir, { recursive: true, force: true });
});

// README: exit code 0 means the build finished. Anything planned that was not made is exit 2, --no-video included.
test('build.mjs --no-video exits 2 and names the missing files when Chromium cannot start (not only for the sandbox)', () => {
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'smc-nochromium-'));
  const out = path.join(repo, '.show-my-code');
  fs.mkdirSync(out);
  fs.writeFileSync(path.join(out, 'codemap.json'), JSON.stringify(sample()));
  const r = spawnSync(process.execPath, [path.join(SKILL, 'scripts', 'build.mjs'), out, '--no-video'], {
    encoding: 'utf8', timeout: 60_000,
    env: { ...process.env, PLAYWRIGHT_BROWSERS_PATH: path.join(repo, 'no-browsers-here'), SMC_NO_SANDBOX: '' },
  });
  assert.equal(r.status, 2, `${r.stdout}${r.stderr}`);
  assert.match(r.stdout, /Headless Chromium missing/);
  assert.match(r.stderr, /Not generated: map\.png, map-light\.png, map\.svg, report\.pdf, report\.png/);
  assert.match(r.stderr, /The map is ready: .*index\.html/);
  assert.doesNotMatch(r.stderr, /video\.mp4/, '--no-video never lists the video as missing');
  assert.deepEqual(fs.readdirSync(out).sort(), ['codemap.json', 'index.html']);
  fs.rmSync(repo, { recursive: true, force: true });
});
