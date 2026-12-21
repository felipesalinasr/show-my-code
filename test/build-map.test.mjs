// Tests for scripts/build-map.mjs + templates/map.html.
//   node --test test/build-map.test.mjs
// The browser suite opens the generated page via a real file:// URL in headless Chromium,
// blocks every non-file request, and saves screenshots to out/map-shots/linear-*.png.
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import http from 'node:http';
import { buildMap, jsonForHtml } from '../skills/show-my-code/scripts/build-map.mjs';
import { launchChromium } from '../skills/show-my-code/scripts/lib/chromium.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'); // the repository
const SKILL = path.join(ROOT, 'skills', 'show-my-code'); // the skill folder: scripts, shared, templates, examples
const SAMPLE_FILE = path.join(SKILL, 'examples', 'snapnote.codemap.json');
const SAMPLE = JSON.parse(fs.readFileSync(SAMPLE_FILE, 'utf8'));
const SHOTS = path.join(ROOT, 'out', 'map-shots');
// Optional: a codemap from a real repo. Runs only when SMC_E2E_CODEMAP points at one.
const E2E_FILE = process.env.SMC_E2E_CODEMAP || '';
const XSS = '</script><img src=x onerror=alert(1)>';

const clone = (o) => JSON.parse(JSON.stringify(o));
const tmpDir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'smc-map-'));

function xssCodemap() {
  const cm = clone(SAMPLE);
  cm.project.name = XSS;
  cm.project.tagline = '<b>bold</b> & "quotes" \u2028 line-sep';
  cm.project.summary = 'Summary with U+2028 \u2028 and U+2029 \u2029 and </SCRIPT ><!-- comment';
  cm.project.stack = [XSS, '<svg/onload=alert(2)>'];
  cm.nodes[0].label = XSS;
  cm.nodes[0].summary = `${XSS} <script>window.__pwned=1</script>`;
  cm.nodes[0].files = [`${XSS}.ts`, 'app/"quoted"/<x>.tsx'];
  cm.edges[0].label = '<img src=y onerror=alert(3)>';
  cm.flows[0].title = `<iframe srcdoc="<script>alert(4)</script>">`;
  cm.flows[0].steps[0].caption = XSS;
  cm.highlights = [XSS, '<a href="javascript:alert(5)">click</a> lib/db.ts'];
  return cm;
}

// 12 nodes / 5 layers, long labels, missing loc/edge labels/highlights, a reversed hop and a non-edge hop.
const BIG = {
  version: 1,
  project: {
    name: 'Ledgerline Platform Suite',
    tagline: 'Invoices, payouts and reconciliation for small teams',
    summary: 'A billing platform: customers get invoices, teams get paid through Stripe, and a nightly reconciler checks that every cent matches the bank feed.',
    stack: ['Remix', 'tRPC', 'Prisma', 'PostgreSQL', 'Redis', 'Stripe'],
    stats: { files: 486, lines: 61240, languages: [{ name: 'TypeScript', share: 0.71 }, { name: 'Go', share: 0.14 }, { name: 'SQL', share: 0.07 }, { name: 'CSS', share: 0.05 }, { name: 'Shell', share: 0.03 }] },
  },
  layers: [
    { id: 'interface', label: 'Interface' }, { id: 'api', label: 'API' }, { id: 'core', label: 'Core logic' },
    { id: 'data', label: 'Data' }, { id: 'external', label: 'Outside services' },
  ],
  nodes: [
    { id: 'dashboard', label: 'Customer dashboard', layer: 'interface', kind: 'ui', summary: 'Where customers see invoices, download PDFs and update their card.', files: ['apps/web/app/routes/dashboard/'], loc: 8400 },
    { id: 'admin', label: 'Admin console', layer: 'interface', kind: 'ui', summary: 'Internal tool for refunds, disputes and manual adjustments.', files: ['apps/admin/'], loc: 5200 },
    { id: 'signup', label: 'Sign-up & login', layer: 'interface', kind: 'auth', summary: 'Passwordless email login with magic links.', files: ['apps/web/app/routes/auth/'] },
    { id: 'trpc', label: 'tRPC router', layer: 'api', kind: 'api', summary: 'Typed API every screen talks to. Checks permissions on each call.', files: ['packages/api/src/router.ts', 'packages/api/src/procedures/'], loc: 6100 },
    { id: 'webhooks', label: 'Stripe webhooks', layer: 'api', kind: 'api', summary: 'Receives payment events from Stripe and queues them for processing.', files: ['apps/web/app/routes/webhooks.stripe.ts'], loc: 740 },
    { id: 'invoicing', label: 'Invoice generator', layer: 'core', kind: 'logic', summary: 'Builds invoices from usage, applies taxes and discounts, renders the PDF.', files: ['packages/billing/src/invoice/', 'packages/billing/src/tax.ts'], loc: 9300 },
    { id: 'payouts', label: 'Payout engine', layer: 'core', kind: 'logic', summary: 'Splits incoming money between team members and schedules transfers.', files: ['services/payouts/main.go', 'services/payouts/split.go'], loc: 7800 },
    { id: 'reconciler', label: 'Nightly reconciliation', layer: 'core', kind: 'job', summary: 'Every night, matches Stripe balance transactions against the ledger.', files: ['services/reconciler/'], loc: 4100 },
    { id: 'notifier', label: 'Notification scheduler', layer: 'core', kind: 'job', summary: 'Sends reminder emails for unpaid invoices on a schedule.', files: ['packages/notify/'] },
    { id: 'ledger', label: 'Ledger database', layer: 'data', kind: 'data', summary: 'Double-entry ledger in Postgres. Nothing is ever deleted, only reversed.', files: ['packages/db/prisma/schema.prisma', 'packages/db/migrations/'], loc: 2300 },
    { id: 'cache', label: 'Redis queue & cache', layer: 'data', kind: 'data', summary: 'Job queue for webhooks and a short-lived cache for exchange rates.', files: ['packages/queue/'] },
    { id: 'stripe', label: 'Stripe', layer: 'external', kind: 'external', summary: 'Card payments, payouts and the balance feed.', files: ['packages/billing/src/stripe.ts'] },
  ],
  edges: [
    { from: 'dashboard', to: 'trpc', label: 'loads invoices' }, { from: 'admin', to: 'trpc', label: 'refunds' }, { from: 'signup', to: 'trpc' },
    { from: 'trpc', to: 'invoicing', label: 'create invoice' }, { from: 'trpc', to: 'ledger', label: 'reads' },
    { from: 'webhooks', to: 'cache', label: 'queues event' }, { from: 'payouts', to: 'cache', label: 'takes jobs' },
    { from: 'invoicing', to: 'ledger', label: 'writes entries' }, { from: 'payouts', to: 'ledger' },
    { from: 'payouts', to: 'stripe', label: 'transfers' }, { from: 'reconciler', to: 'stripe', label: 'balance feed' },
    { from: 'reconciler', to: 'ledger', label: 'compares' }, { from: 'notifier', to: 'ledger' },
    { from: 'stripe', to: 'webhooks', label: 'payment events' }, { from: 'invoicing', to: 'stripe', label: 'charges card' },
  ],
  flows: [
    { id: 'pay-invoice', title: 'Paying an invoice', steps: [
      { node: 'dashboard', caption: 'A customer clicks Pay on an invoice' },
      { node: 'trpc', caption: 'The API checks they can see this invoice' },
      { node: 'invoicing', caption: 'The generator charges the saved card' },
      { node: 'stripe', caption: 'Stripe takes the payment' },
      { node: 'webhooks', caption: 'Stripe tells us it worked' },
      { node: 'cache', caption: 'The event waits in the queue' },
    ] },
    { id: 'payout', title: 'Paying the team', steps: [
      { node: 'cache', caption: 'A paid invoice event is picked up' },
      { node: 'payouts', caption: 'The engine splits the money' },
      { node: 'stripe', caption: 'Transfers go out through Stripe' },
      { node: 'notifier', caption: 'Everyone gets a payout email' },
    ] },
  ],
};

function extractScript(html, id) {
  const m = html.match(new RegExp(`<script type="application/json" id="${id}">([\\s\\S]*?)</script>`));
  assert.ok(m, `missing #${id}`);
  return m[1];
}

// ------------------------------------------------------------------ static checks
describe('buildMap (static)', () => {
  test('writes ONE self-contained file with inlined assets, data and a strict CSP', async () => {
    const dir = tmpDir();
    const out = path.join(dir, 'index.html');
    const r = await buildMap({ codemap: SAMPLE, outFile: out });
    assert.equal(r.outFile, out);
    assert.deepEqual(fs.readdirSync(dir), ['index.html'], 'only the HTML file is written');
    const html = fs.readFileSync(out, 'utf8');

    assert.ok(!/\{\{[A-Z_]+\}\}/.test(html), 'all placeholders replaced');
    assert.ok(!/<script[^>]*\ssrc=/i.test(html), 'no external scripts');
    assert.ok(!/<link[^>]*rel=["']?stylesheet/i.test(html), 'no external stylesheets');
    assert.ok(!/(src|href)\s*=\s*["']?(https?:)?\/\//i.test(html), 'no remote src/href');
    assert.ok(!/url\(\s*["']?(https?:)?\/\//i.test(html), 'no remote CSS urls');
    assert.ok(!/@import/i.test(html), 'no CSS imports');
    const faces = [...html.matchAll(/@font-face\{[^}]*\}/g)].map((m) => m[0]);
    assert.equal(faces.length, 2, 'Inter + JetBrains Mono bundled');
    for (const f of faces) assert.match(f, /src:url\(data:font\/woff2;base64,[A-Za-z0-9+/=]+\) format\("woff2"\)/, 'fonts are inlined data: URIs');
    assert.ok(html.includes('SMCLayout') && html.includes('SMCRender'), 'shared layout + renderer inlined');
    assert.ok(html.includes('--smc-chrome') && html.includes('--smc-surface-3'), 'theme tokens inlined');

    const csp = html.match(/<meta http-equiv="Content-Security-Policy" content="([^"]+)">/);
    assert.ok(csp, 'CSP meta present');
    assert.equal(csp[1], r.csp);
    assert.match(csp[1], /default-src 'none'/);
    assert.match(csp[1], /script-src 'sha256-[A-Za-z0-9+/=]+'(;|$)/, 'script-src is a single hash (no unsafe-inline)');
    assert.match(csp[1], /style-src 'sha256-[A-Za-z0-9+/=]+'/);
    assert.ok(!/unsafe-inline|unsafe-eval|\*/.test(csp[1]), 'no unsafe-* or wildcards');
    assert.match(csp[1], /media-src 'self'/);
    assert.match(csp[1], /font-src data:(;|$)/, 'fonts only from inlined data: URIs');
    assert.match(csp[1], /base-uri 'none'/);
    assert.ok(html.includes('<meta name="referrer" content="no-referrer">'));
    assert.match(html, /<link rel="icon" type="image\/svg\+xml" href="data:image\/svg\+xml;base64,/);

    const data = JSON.parse(extractScript(html, 'smc-data'));
    assert.deepEqual(data, SAMPLE, 'data round-trips');
    const cfg = JSON.parse(extractScript(html, 'smc-config'));
    assert.equal(cfg.video, 'video.mp4');
    assert.equal(cfg.poster, 'video.jpg');
  });

  test('escapes data so it cannot break out of its <script> block', async () => {
    const cm = xssCodemap();
    const dir = tmpDir();
    const out = path.join(dir, 'index.html');
    await buildMap({ codemap: cm, outFile: out });
    const html = fs.readFileSync(out, 'utf8');
    const block = extractScript(html, 'smc-data');
    assert.ok(!/[<>&\u2028\u2029]/.test(block), 'no raw < > & U+2028 U+2029 in data block');
    assert.ok(block.includes('\\u003c/script\\u003e\\u003cimg'), 'payload escaped as \\u003c');
    assert.deepEqual(JSON.parse(block), cm, 'escaped JSON still round-trips exactly');
    assert.ok(!html.includes(XSS), 'raw payload appears nowhere in the file');
    assert.ok(!/<img src=x/i.test(html));
    const title = html.match(/<title>([^<]*)<\/title>/);
    assert.ok(title && title[1].startsWith('&lt;/script&gt;'), 'title is HTML-escaped');
    const executable = [...html.matchAll(/<script(\s[^>]*)?>/gi)].length;
    assert.equal(executable, 3, 'exactly 2 data blocks + 1 app script');
    assert.equal([...html.matchAll(/<\/script>/gi)].length, 3, 'no extra </script> sequences');
  });

  test('jsonForHtml escapes the dangerous characters', () => {
    assert.equal(jsonForHtml({ a: '</script>&\u2028\u2029' }), '{"a":"\\u003c/script\\u003e\\u0026\\u2028\\u2029"}');
  });

  test('rejects video/poster paths that are not plain relative paths', async () => {
    const out = path.join(tmpDir(), 'index.html');
    for (const bad of ['javascript:alert(1)', 'https://example.com/v.mp4', '/etc/passwd', '//evil/v.mp4', 'C:\\v.mp4']) {
      await assert.rejects(buildMap({ codemap: SAMPLE, outFile: out, videoFile: bad }), /relative path/, bad);
    }
    await assert.rejects(buildMap({ codemap: SAMPLE, outFile: out, posterFile: 'data:image/png;base64,AA' }), /relative path/);
    const r = await buildMap({ codemap: SAMPLE, outFile: out, videoFile: 'my video#1.mp4' });
    assert.equal(JSON.parse(extractScript(fs.readFileSync(r.outFile, 'utf8'), 'smc-config')).video, 'my%20video%231.mp4');
  });

  test('assets: export links are validated relative paths, missing ones are null', async () => {
    const out = path.join(tmpDir(), 'index.html');
    const cfgOf = async (o) => JSON.parse(extractScript(fs.readFileSync((await buildMap({ codemap: SAMPLE, outFile: out, ...o })).outFile, 'utf8'), 'smc-config'));
    let cfg = await cfgOf({});
    assert.deepEqual(cfg.assets, { png: null, pngLight: null, svg: null, report: null }, 'no assets → all "Not generated"');
    assert.equal(cfg.video, 'video.mp4');
    assert.match(cfg.brandIcon, /^data:image\/svg\+xml;base64,/);
    cfg = await cfgOf({ assets: { png: 'map.png', pngLight: 'map-light.png', svg: 'map.svg', report: 'report.pdf', video: 'clip one.mp4' } });
    assert.deepEqual(cfg.assets, { png: 'map.png', pngLight: 'map-light.png', svg: 'map.svg', report: 'report.pdf' });
    assert.equal(cfg.video, 'clip%20one.mp4', 'assets.video overrides videoFile');
    cfg = await cfgOf({ assets: { png: 'map.png', svg: null } });
    assert.deepEqual(cfg.assets, { png: 'map.png', pngLight: null, svg: null, report: null });
    for (const bad of [{ png: 'https://x.test/map.png' }, { svg: '/abs/map.svg' }, { report: 'javascript:alert(1)' }]) {
      await assert.rejects(buildMap({ codemap: SAMPLE, outFile: out, assets: bad }), /relative path/, JSON.stringify(bad));
    }
    await assert.rejects(buildMap({ codemap: SAMPLE, outFile: out, assets: { gif: 'map.gif' } }), /not a known export/);
    await assert.rejects(buildMap({ codemap: SAMPLE, outFile: out, assets: 'map.png' }), /assets must be an object/);
    const res = spawnSync(process.execPath, [path.join(SKILL, 'scripts', 'build-map.mjs'), SAMPLE_FILE, '--out', out, '--png', 'map.png', '--png-light', 'map-light.png', '--svg', 'map.svg', '--report', 'report.pdf'], { encoding: 'utf8' });
    assert.equal(res.status, 0, res.stderr);
    assert.deepEqual(JSON.parse(extractScript(fs.readFileSync(out, 'utf8'), 'smc-config')).assets, { png: 'map.png', pngLight: 'map-light.png', svg: 'map.svg', report: 'report.pdf' });
  });

  test('CLI builds the page', () => {
    const out = path.join(tmpDir(), 'nested', 'index.html');
    const res = spawnSync(process.execPath, [path.join(SKILL, 'scripts', 'build-map.mjs'), SAMPLE_FILE, '--out', out, '--video', 'video.mp4'], { encoding: 'utf8' });
    assert.equal(res.status, 0, res.stderr);
    assert.match(res.stdout, /map →/);
    assert.ok(fs.statSync(out).size > 20000);
    const bad = spawnSync(process.execPath, [path.join(SKILL, 'scripts', 'build-map.mjs')], { encoding: 'utf8' });
    assert.notEqual(bad.status, 0);
  });
});


// ------------------------------------------------------------------ browser checks
// Every launch goes through scripts/lib/chromium.mjs: sandbox ON unless SMC_NO_SANDBOX=1.
let launchError = null;
const hasFfmpeg = spawnSync('ffmpeg', ['-version']).status === 0;
const MUSIC = { title: 'Blue Skies', artist: 'HoliznaCC0', license: 'CC0' };
const NOT_FOUND = /Failed to load resource: net::ERR_FILE_NOT_FOUND/; // the probed video/poster when absent

function makeVideo(dir) {
  spawnSync('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc=duration=2:size=640x360:rate=30', '-pix_fmt', 'yuv420p', path.join(dir, 'video.mp4')]);
  spawnSync('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc=duration=1:size=640x360:rate=1', '-frames:v', '1', path.join(dir, 'video.jpg')]);
}

describe('map page in headless Chromium (file://)', () => {
  let browser = null;
  before(async () => {
    fs.mkdirSync(SHOTS, { recursive: true });
    try { browser = await launchChromium(); } catch (e) {
      launchError = e;
      // Locally a missing browser skips these checks; in CI they must run, so fail loudly instead.
      if (process.env.CI && process.env.CI !== 'false') throw e;
    }
  });
  after(async () => { if (browser) await browser.close(); });

  const skip = () => (browser ? false : `chromium unavailable: ${launchError && launchError.message.split('\n')[0]}`);

  async function open(file, { width = 1440, height = 900, reducedMotion = 'no-preference', init = null } = {}) {
    const ctx = await browser.newContext({ viewport: { width, height }, reducedMotion });
    try { await ctx.grantPermissions(['clipboard-read', 'clipboard-write']); } catch { /* not supported for file: */ }
    const log = { requests: [], blocked: [], errors: [], dialogs: [] };
    await ctx.route('**/*', (route) => {
      const url = route.request().url();
      log.requests.push(url);
      if (url.startsWith('file:')) return route.continue();
      log.blocked.push(url);
      return route.abort();
    });
    const page = await ctx.newPage();
    if (init) await page.addInitScript(init);
    page.on('console', (m) => { if (m.type() === 'error') log.errors.push(m.text()); });
    page.on('pageerror', (e) => log.errors.push('pageerror: ' + e.message));
    page.on('dialog', (d) => { log.dialogs.push(d.message()); d.dismiss(); });
    await page.goto(pathToFileURL(file).href);
    await page.waitForSelector('html[data-settled="1"]', { timeout: 10000 });
    await page.waitForTimeout(120);
    return { ctx, page, log };
  }
  const shot = (page, name) => page.screenshot({ path: path.join(SHOTS, `linear-${name}.png`) });
  // An empty spot in the view header (between the stats and the actions): no hover, no tooltip.
  const park = (page) => page.mouse.move(Math.round(page.viewportSize().width * 0.62), 24);
  const text = (page, sel) => page.textContent(sel).then((s) => s.trim());
  const errorsExcept = (log, re) => log.errors.filter((e) => !(re && re.test(e)));

  // Nothing overlaps: cards sit inside the visible canvas, clear of floating controls; text fits its
  // card; header pieces never collide; sidebar and details rows stay inside their columns.
  async function assertLayout(page) {
    const bad = await page.evaluate(() => {
      const R = (el) => el.getBoundingClientRect();
      const out = [];
      const insetEl = document.getElementById('inset');
      const inset = R(insetEl);
      const det = document.getElementById('details');
      const detOpen = insetEl.classList.contains('dt-open');
      const right = detOpen ? R(det).left : inset.right;
      const blockers = [R(document.getElementById('zoom'))];
      const fb = document.getElementById('flowbar');
      if (!fb.hidden) blockers.push(R(fb));
      // With a part selected, the details panel may cover far-away parts: the selection and
      // its neighbours must stay visible. Otherwise every part must be on screen.
      const selected = document.querySelector('.smc-node.is-selected');
      let focus = null;
      if (detOpen && selected) {
        const sid = selected.getAttribute('data-node-id');
        focus = new Set([sid]);
        document.querySelectorAll('.smc-edge-g').forEach((e) => {
          if (e.getAttribute('data-from') === sid) focus.add(e.getAttribute('data-to'));
          if (e.getAttribute('data-to') === sid) focus.add(e.getAttribute('data-from'));
        });
      }
      document.querySelectorAll('.smc-node').forEach((g) => {
        const b = g.querySelector('.smc-node-bg').getBoundingClientRect();
        const id = g.getAttribute('data-node-id');
        if (focus && !focus.has(id)) return;
        if (b.left < inset.left || b.right > right || b.top < inset.top || b.bottom > inset.bottom) out.push(id + ' is outside the visible canvas');
        blockers.forEach((k) => { if (b.left < k.right && b.right > k.left && b.top < k.bottom && b.bottom > k.top) out.push(id + ' is under a floating control'); });
        g.querySelectorAll('text').forEach((t) => { const r = t.getBoundingClientRect(); if (r.width && r.right > b.right - 2) out.push(id + ' text overflows its card'); });
      });
      const crumbs = R(document.querySelector('.crumbs'));
      const acts = R(document.querySelector('.vh-actions'));
      const st = document.getElementById('vh-stats');
      const sr = st.hidden || getComputedStyle(st).display === 'none' ? null : R(st);
      if (sr && sr.width) {
        if (crumbs.right > sr.left + 1) out.push('breadcrumb overlaps stats');
        if (sr.right > acts.left + 1) out.push('stats overlap header actions');
      } else if (crumbs.right > acts.left + 1) out.push('breadcrumb overlaps header actions');
      const sb = R(document.getElementById('sb'));
      document.querySelectorAll('#sb .sb-row, #sb .sb-group, #sb .ws').forEach((el) => {
        const r = R(el);
        if (r.width && r.right > sb.right + 0.5) out.push('sidebar row overflows: ' + el.textContent.trim().slice(0, 32));
      });
      if (detOpen) {
        const d = R(det);
        document.querySelectorAll('#details .dt-row, #details .prop, #details .dt-head > *').forEach((el) => {
          const r = R(el);
          if (r.width && r.right > d.right + 0.5) out.push('details row overflows: ' + el.textContent.trim().slice(0, 32));
        });
      }
      return out;
    });
    assert.deepEqual(bad, [], bad.join(' | '));
  }

  test('sample map 1440×900: every component, zero network, zero console errors', async (t) => {
    if (skip()) return t.skip(skip());
    if (!hasFfmpeg) return t.skip('ffmpeg not installed');
    const dir = tmpDir();
    const file = path.join(dir, 'index.html');
    await buildMap({ codemap: SAMPLE, outFile: file, music: MUSIC });
    makeVideo(dir);
    const { ctx, page, log } = await open(file);

    // ---- initial
    assert.equal(await page.locator('.smc-node').count(), SAMPLE.nodes.length);
    assert.equal(await text(page, '#crumb-project'), 'Snapnote');
    assert.ok(await page.evaluate(() => document.fonts.check('500 14px "Inter"') && document.fonts.check('400 11px "JetBrains Mono"')), 'bundled fonts loaded');
    await page.waitForFunction(() => document.documentElement.dataset.video === 'ready');
    assert.equal(await page.evaluate(() => document.getElementById('video').paused), true, 'never autoplays on load');
    assert.match(await text(page, '#watch-dur'), /^0:0[12]$/);
    assert.equal(await page.locator('#journey-list .sb-row').count(), SAMPLE.flows.length);
    assert.equal(await page.locator('#part-list .sb-row').count(), SAMPLE.nodes.length);
    assert.equal(await page.locator('#part-list .sb-group').count(), SAMPLE.layers.length);
    assert.ok(!(await page.isVisible('#details')), 'details panel starts closed below 1680px');
    await assertLayout(page);
    await shot(page, '01-initial');

    // ---- hover: node + neighbours, others dim to 25%, connecting edges strong with labels
    await page.hover('[data-node-id="notes-api"]');
    await page.waitForTimeout(250);
    const hover = await page.evaluate(() => ({
      dim: [...document.querySelectorAll('.smc-node.is-dim')].map((g) => g.getAttribute('data-node-id')).sort(),
      hi: document.querySelectorAll('.smc-edge-g.is-hi').length,
      labels: document.querySelectorAll('.smc-edge-label-g.is-on').length,
      opacity: getComputedStyle(document.querySelector('.smc-node.is-dim')).opacity,
    }));
    assert.deepEqual(hover.dim, ['jobs', 'login', 'openai', 'supabase-auth']);
    assert.equal(hover.hi, 4);
    assert.equal(hover.labels, 4);
    assert.equal(hover.opacity, '0.25');
    await shot(page, '02-hover');

    // ---- select: Linear issue sidebar
    await page.click('[data-node-id="notes-api"]');
    await park(page);
    await page.waitForTimeout(450);
    assert.ok(await page.isVisible('#details'));
    assert.equal(await text(page, '#dt-title'), 'Notes API');
    const panel = await page.textContent('#details');
    for (const s of ['Properties', 'Layer', 'Server', 'Kind', 'API', 'Lines of code', '1,100', 'Share of code', '9%', 'Connections', 'Key files', 'app/api/notes/route.ts', 'Talks to', 'Session check', 'who is this?', 'Used by', 'In journeys']) {
      assert.ok(panel.includes(s), 'details shows ' + s);
    }
    assert.ok(await page.evaluate(() => document.querySelector('[data-node-id="notes-api"]').classList.contains('is-selected')), 'accent ring on the selection');
    assert.ok(await page.evaluate(() => document.querySelector('#part-list [data-node="notes-api"]').classList.contains('active')), 'sidebar row is active');
    await assertLayout(page);
    await shot(page, '03-selected');

    // ---- copy a key file path → toast
    await page.hover('#details .dt-row.file');
    await page.click('#details .dt-row.file .btn');
    await park(page);
    await page.waitForSelector('#toasts .toast');
    assert.match(await text(page, '#toasts .toast'), /^Copied app\/api\/notes\/route\.ts$|^Could not copy/);
    await page.waitForTimeout(250);
    await shot(page, '10-toast');

    // ---- "Talks to" selects that part; Esc closes a panel that the selection opened
    await page.click('#details .dt-row:has-text("Notes database")');
    await page.waitForTimeout(250);
    assert.equal(await text(page, '#dt-title'), 'Notes database');
    await page.keyboard.press('Escape');
    await page.waitForTimeout(300);
    assert.ok(!(await page.isVisible('#details')));

    // ---- ⌘K command menu
    await page.keyboard.press('Meta+K');
    assert.ok(await page.isVisible('#cmdk'));
    assert.deepEqual(await page.$$eval('.cmdk-group', (els) => els.map((e) => e.textContent)), ['Journeys', 'Actions', 'Export'], 'empty query lists journeys, actions and exports');
    await page.keyboard.type('summ');
    await page.waitForTimeout(150);
    assert.deepEqual(await page.$$eval('.cmdk-group', (els) => els.map((e) => e.textContent)), ['Parts', 'Journeys', 'Files']);
    assert.equal(await text(page, '.cmdk-row.active .lbl'), 'Summarizer');
    assert.equal(await text(page, '.cmdk-row.active .lbl b'), 'Summ', 'matched characters are emphasised');
    await shot(page, '04-command-menu');
    await page.keyboard.press('Enter');
    await page.waitForTimeout(350);
    assert.ok(!(await page.isVisible('#cmdk')));
    assert.equal(await text(page, '#dt-title'), 'Summarizer', 'Enter jumps to the part');
    await page.keyboard.press('Escape');
    await park(page);
    await page.waitForTimeout(250);
    const labelled = SAMPLE.edges.filter((e) => e.label).length;
    await page.keyboard.press('Control+K');
    assert.ok(await page.isVisible('#cmdk'));
    await page.keyboard.type('edge lab');
    await page.keyboard.press('Enter');
    await page.waitForTimeout(200);
    assert.equal(await page.locator('.smc-edge-label-g.is-on').count(), labelled, 'actions run from the menu');
    await page.keyboard.press('l');
    await page.waitForTimeout(100);
    assert.equal(await page.locator('.smc-edge-label-g.is-on').count(), 0, 'L toggles edge labels');
    await page.keyboard.press('/');
    assert.ok(await page.isVisible('#cmdk'), '/ opens the command menu');
    await page.keyboard.press('Escape');
    await page.waitForTimeout(150);

    // ---- Display popover
    await page.click('#display-btn');
    await page.waitForTimeout(250);
    assert.ok(await page.isVisible('#display-pop'));
    assert.equal(await page.getAttribute('#sw-labels', 'aria-checked'), 'false');
    await shot(page, '05-display');
    await page.click('#sw-paths');
    assert.equal(await page.getAttribute('#sw-paths', 'aria-checked'), 'false');
    assert.equal(await page.locator('.smc-node-sub:visible').count(), 0, 'file paths hidden on cards');
    await page.click('#sw-paths');
    await page.keyboard.press('Escape');
    await page.waitForTimeout(200);
    assert.ok(!(await page.isVisible('#display-pop')));

    // ---- tooltip with kbd chip
    await page.hover('#z-fit');
    await page.waitForSelector('#tip.show');
    assert.equal(await page.textContent('#tip'), 'Fit to screenF');
    await page.waitForTimeout(150);
    await shot(page, '11-tooltip');
    await park(page);

    // ---- journey playback (flow bar)
    await page.click('#journey-0');
    await page.waitForTimeout(200);
    assert.ok(await page.isVisible('#flowbar'));
    assert.equal(await text(page, '#fb-count'), '1 / 5');
    await page.click('#fb-next');
    await park(page);
    await page.waitForTimeout(260);
    assert.equal(await text(page, '#fb-count'), '2 / 5');
    assert.equal(await text(page, '#fb-caption'), SAMPLE.flows[0].steps[1].caption);
    assert.equal(await page.locator('.fx-hop').count(), 1, 'a pulse travels along the hop');
    await shot(page, '06-flow');
    await page.waitForTimeout(900);
    assert.ok(await page.evaluate(() => document.querySelector('[data-node-id="notes-api"]').classList.contains('is-active')), 'active step gets the accent ring');
    await assertLayout(page);
    await page.keyboard.press('ArrowRight');
    assert.equal(await text(page, '#fb-count'), '3 / 5');
    await page.keyboard.press('ArrowLeft');
    assert.equal(await text(page, '#fb-count'), '2 / 5');
    await page.click('#fb-play');
    assert.equal(await page.getAttribute('#fb-play', 'aria-label'), 'Play', 'paused');
    await park(page);
    await page.keyboard.press('Escape');
    await page.waitForTimeout(250);
    assert.ok(!(await page.isVisible('#flowbar')));

    // ---- zoom, wheel/pinch, drag
    const k0 = await text(page, '#z-pct');
    await page.click('#z-in');
    await page.waitForTimeout(300);
    assert.notEqual(await text(page, '#z-pct'), k0);
    await page.keyboard.press('f');
    await page.waitForTimeout(400);
    assert.equal(await text(page, '#z-pct'), k0);
    await page.mouse.move(820, 700);
    await page.keyboard.down('Control');
    await page.mouse.wheel(0, -120);
    await page.keyboard.up('Control');
    await page.waitForFunction((k) => parseInt(document.querySelector('#z-pct').textContent, 10) > parseInt(k, 10), k0, { timeout: 5000 }); // pinch / ctrl+wheel zooms
    const tf = () => page.getAttribute('.smc-root', 'transform');
    const before0 = await tf();
    await page.mouse.move(820, 720);
    await page.mouse.down();
    await page.mouse.move(920, 680, { steps: 6 });
    await page.mouse.up();
    assert.notEqual(await tf(), before0, 'drag pans');
    assert.ok(!(await page.isVisible('#details')), 'a drag is not a click');
    await page.keyboard.press('f');
    await park(page);
    await page.waitForTimeout(400);

    // ---- explainer dialog: plays with sound on open, pauses on close
    await page.click('#watch');
    await page.waitForTimeout(500);
    const v = await page.evaluate(() => { const el = document.getElementById('video'); return { muted: el.muted, volume: el.volume, paused: el.paused }; });
    assert.equal(v.muted, false);
    assert.equal(v.volume, 0.8);
    assert.equal(v.paused, false, 'opening is a user gesture: it plays');
    assert.ok(await page.isVisible('#vm-download'));
    assert.equal(await page.getAttribute('#vm-download', 'href'), 'video.mp4');
    assert.equal(await text(page, '#vm-credit'), 'Music: Blue Skies \u00b7 HoliznaCC0 (CC0)');
    await page.evaluate(() => { const el = document.getElementById('video'); el.pause(); el.currentTime = 0.6; });
    await page.waitForTimeout(250);
    await shot(page, '07-explainer');
    await page.evaluate(() => document.getElementById('video').play().catch(() => {}));
    await page.keyboard.press('Escape');
    await page.waitForTimeout(150);
    const afterClose = await page.evaluate(() => { const el = document.getElementById('video'); return { paused: el.paused, t: el.currentTime }; });
    assert.equal(afterClose.paused, true, 'Esc pauses (music never keeps playing)');
    assert.ok(afterClose.t > 0.5, 'position kept when it had not ended');
    await page.click('#watch');
    await page.evaluate(() => new Promise((res) => {
      const el = document.getElementById('video');
      el.addEventListener('ended', res, { once: true });
      el.currentTime = Math.max(0, el.duration - 0.12);
      el.play().catch(res);
      setTimeout(res, 3000);
    }));
    assert.ok(await page.evaluate(() => document.getElementById('video').ended), 'played to the end');
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => document.getElementById('video').currentTime === 0, null, { timeout: 2000 });
    assert.equal(await page.evaluate(() => document.getElementById('video').paused), true, 'rewinds only after it ended');

    // ---- ? shortcuts dialog
    await page.keyboard.press('?');
    await page.waitForTimeout(250);
    assert.ok(await page.isVisible('#keys'));
    assert.ok((await page.textContent('#keys')).includes('Toggle details panel'));
    await shot(page, '09-shortcuts');
    await page.keyboard.press('Escape');

    assert.deepEqual(log.blocked, [], 'no non-file requests');
    assert.ok(log.requests.length > 0 && log.requests.every((u) => u.startsWith('file:')));
    assert.deepEqual(log.errors, [], 'no console errors (incl. CSP violations)');
    assert.deepEqual(log.dialogs, []);
    await ctx.close();
  });

  test('explainer: missing video shows a friendly note; a blocked play() shows a quiet hint', async (t) => {
    if (skip()) return t.skip(skip());
    const file = path.join(tmpDir(), 'index.html');
    await buildMap({ codemap: SAMPLE, outFile: file });
    const a = await open(file);
    await a.page.waitForFunction(() => document.documentElement.dataset.video === 'missing');
    await a.page.click('#watch');
    await a.page.waitForTimeout(350);
    assert.ok(await a.page.isVisible('#vm-missing'));
    assert.ok(!(await a.page.isVisible('#video')));
    assert.ok(!(await a.page.isVisible('#vm-download')));
    assert.ok(!(await a.page.isVisible('#vm-credit')), 'no credit without music data');
    assert.match(await a.page.textContent('#vm-missing'), /Run the video step to generate it/);
    await shot(a.page, '08-explainer-missing');
    await a.page.keyboard.press('Escape');
    await a.page.click('[data-node-id="summarizer"]');
    await a.page.waitForTimeout(300);
    assert.equal(await text(a.page, '#dt-title'), 'Summarizer', 'the rest of the page keeps working');
    await a.page.keyboard.press('d');
    await a.page.waitForSelector('#toasts .toast');
    assert.match(await text(a.page, '#toasts .toast'), /No video yet/);
    assert.deepEqual(a.log.blocked, []);
    assert.deepEqual(errorsExcept(a.log, NOT_FOUND), []);
    await a.ctx.close();

    if (!hasFfmpeg) return;
    const dir = tmpDir();
    const file2 = path.join(dir, 'index.html');
    await buildMap({ codemap: SAMPLE, outFile: file2 });
    makeVideo(dir);
    const b = await open(file2, { init: () => { HTMLMediaElement.prototype.play = function () { return Promise.reject(new DOMException('blocked', 'NotAllowedError')); }; } });
    await b.page.waitForFunction(() => document.documentElement.dataset.video === 'ready');
    await b.page.click('#watch');
    await b.page.waitForSelector('#vm-hint', { state: 'visible' });
    assert.equal(await text(b.page, '#vm-hint'), 'Click to play');
    assert.ok(await b.page.isVisible('#video'), 'native controls stay available');
    await b.page.keyboard.press('Escape');
    assert.ok(!(await b.page.isVisible('#vm-hint')));
    assert.deepEqual(b.log.errors, []);
    await b.ctx.close();
  });

  test('1280×800 laptop: nothing overlaps; details panel fits', async (t) => {
    if (skip()) return t.skip(skip());
    const file = path.join(tmpDir(), 'index.html');
    await buildMap({ codemap: SAMPLE, outFile: file });
    const { ctx, page, log } = await open(file, { width: 1280, height: 800 });
    await assertLayout(page);
    await shot(page, '12-laptop-1280');
    await page.click('[data-node-id="web-app"]');
    await park(page);
    await page.waitForTimeout(500);
    await assertLayout(page);
    await shot(page, '13-laptop-1280-selected');
    assert.deepEqual(log.blocked, []);
    assert.deepEqual(errorsExcept(log, NOT_FOUND), []);
    await ctx.close();
  });

  test('1920×1080: Overview open by default (Linear issue sidebar layout)', async (t) => {
    if (skip()) return t.skip(skip());
    const file = path.join(tmpDir(), 'index.html');
    await buildMap({ codemap: SAMPLE, outFile: file });
    const { ctx, page, log } = await open(file, { width: 1920, height: 1080 });
    assert.ok(await page.isVisible('#details'));
    const ov = await page.textContent('#details');
    for (const s of ['Overview', 'Snapnote', 'Notes that summarize themselves', 'Properties', 'Stack', 'Next.js', 'Languages', 'TypeScript', 'Parts', 'Worth knowing']) assert.ok(ov.includes(s), s);
    await assertLayout(page);
    await shot(page, '14-wide-1920');
    await page.keyboard.press(']');
    await page.waitForTimeout(350);
    assert.ok(!(await page.isVisible('#details')), '] toggles the details panel');
    assert.deepEqual(log.blocked, []);
    assert.deepEqual(errorsExcept(log, NOT_FOUND), []);
    await ctx.close();
  });

  test('real-repo codemap (optional) at 1440, 1280 and 1920', async (t) => {
    if (skip()) return t.skip(skip());
    if (!E2E_FILE || !fs.existsSync(E2E_FILE)) return t.skip('no real-repo codemap (set SMC_E2E_CODEMAP=/path/to/codemap.json)');
    const cm = JSON.parse(fs.readFileSync(E2E_FILE, 'utf8'));
    const file = path.join(tmpDir(), 'index.html');
    await buildMap({ codemap: cm, outFile: file });
    for (const [w, hgt, name] of [[1440, 900, '15-e2e-1440'], [1280, 800, '16-e2e-1280'], [1920, 1080, '17-e2e-1920']]) {
      const { ctx, page, log } = await open(file, { width: w, height: hgt });
      await assertLayout(page);
      await shot(page, name);
      if (w === 1440) {
        const long = cm.flows.reduce((best, f, i) => (f.title.length > cm.flows[best].title.length ? i : best), 0);
        await page.click('#journey-' + long);
        await page.waitForTimeout(150);
        await page.click('#fb-next');
        await park(page);
        await page.waitForTimeout(500);
        await assertLayout(page);
        const fit = await page.evaluate(() => {
          const fb = document.getElementById('flowbar').getBoundingClientRect();
          const inset = document.getElementById('inset').getBoundingClientRect();
          return fb.left >= inset.left && fb.right <= inset.right && fb.width <= 720.5;
        });
        assert.ok(fit, 'flow bar stays inside the canvas, max 720px');
        await shot(page, '18-e2e-flow');
        await page.keyboard.press('Escape');
      }
      assert.deepEqual(log.blocked, []);
      assert.deepEqual(errorsExcept(log, NOT_FOUND), []);
      await ctx.close();
    }
  });

  test('12 nodes / 5 layers: no crowding; reversed and non-edge hops play', async (t) => {
    if (skip()) return t.skip(skip());
    const file = path.join(tmpDir(), 'index.html');
    await buildMap({ codemap: BIG, outFile: file });
    for (const [w, hgt, name] of [[1440, 900, '19-twelve-1440'], [1280, 800, '20-twelve-1280']]) {
      const { ctx, page, log } = await open(file, { width: w, height: hgt });
      await assertLayout(page);
      await shot(page, name);
      if (w === 1440) {
        await page.click('#journey-1');
        await page.waitForTimeout(150);
        await page.click('#fb-next'); // cache → payouts runs backwards along payouts→cache
        await park(page);
        await page.waitForTimeout(300);
        await shot(page, '21-twelve-flow-reversed');
        await page.click('#fb-next');
        await page.click('#fb-next'); // stripe → notifier has no edge: ghost connector
        await park(page);
        await page.waitForTimeout(300);
        assert.equal(await text(page, '#fb-count'), '4 / 4');
        await shot(page, '22-twelve-flow-ghost');
        await page.keyboard.press('Escape');
      }
      assert.deepEqual(log.blocked, []);
      assert.deepEqual(errorsExcept(log, NOT_FOUND), []);
      await ctx.close();
    }
  });

  test('minimal codemap (4 nodes, 2 layers, no optional fields)', async (t) => {
    if (skip()) return t.skip(skip());
    const cm = {
      version: 1,
      project: { name: 'tiny-cli', tagline: 'A small command line tool' },
      layers: [{ id: 'commands', label: 'Commands' }, { id: 'core', label: 'Core' }],
      nodes: [
        { id: 'cli', label: 'CLI entry', layer: 'commands', kind: 'ui', files: ['bin/tiny.js'] },
        { id: 'parser', label: 'Argument parser', layer: 'core', kind: 'util', files: ['src/args.js'] },
        { id: 'runner', label: 'Task runner', layer: 'core', kind: 'logic', files: ['src/run.js'] },
        { id: 'config', label: 'Config loader', layer: 'core', kind: 'config', files: ['src/config.js'] },
      ],
      edges: [{ from: 'cli', to: 'parser' }, { from: 'cli', to: 'runner' }, { from: 'runner', to: 'config' }],
    };
    const file = path.join(tmpDir(), 'index.html');
    await buildMap({ codemap: cm, outFile: file });
    const { ctx, page, log } = await open(file);
    assert.ok(!(await page.isVisible('#sec-journeys')), 'no journeys section');
    assert.ok(!(await page.isVisible('#sec-notes')), 'no worth-knowing section');
    assert.ok(!(await page.isVisible('#vh-stats')), 'no stats');
    await assertLayout(page);
    await page.click('[data-node-id="runner"]');
    await park(page);
    await page.waitForTimeout(450);
    assert.equal(await text(page, '#dt-title'), 'Task runner');
    await assertLayout(page);
    await shot(page, '23-minimal');
    assert.deepEqual(log.blocked, []);
    assert.deepEqual(errorsExcept(log, NOT_FOUND), []);
    await ctx.close();
  });

  test('injected markup never executes and renders as plain text', async (t) => {
    if (skip()) return t.skip(skip());
    const cm = xssCodemap();
    const file = path.join(tmpDir(), 'index.html');
    await buildMap({ codemap: cm, outFile: file, music: { title: XSS, artist: '<b>x</b>', license: 'CC0' } });
    const { ctx, page, log } = await open(file);
    await page.click(`[data-node-id="${cm.nodes[0].id}"]`);
    await page.waitForTimeout(250);
    await page.click('#journey-0');
    await page.keyboard.press('Meta+K');
    await page.keyboard.type('script');
    await page.waitForTimeout(200);
    const r = await page.evaluate(() => ({
      pwned: typeof window.__pwned !== 'undefined',
      imgs: [...document.images].map((i) => i.getAttribute('src')).filter((s) => !s.startsWith('data:')),
      iframes: document.querySelectorAll('iframe').length,
      scripts: document.scripts.length,
      title: document.title,
      crumb: document.getElementById('crumb-project').textContent,
      ws: document.getElementById('ws-name').textContent,
      label: document.querySelector('.smc-node-label').textContent,
      panel: document.getElementById('dt-title').textContent,
      flowTitle: document.getElementById('fb-title').textContent,
      credit: document.getElementById('vm-credit').textContent,
      rows: document.querySelectorAll('.cmdk-row').length,
    }));
    assert.equal(r.pwned, false);
    assert.deepEqual(r.imgs, [], 'no injected <img>');
    assert.equal(r.iframes, 0);
    assert.equal(r.scripts, 3);
    assert.equal(r.title, `${XSS} · Codebase map`);
    assert.equal(r.crumb, XSS);
    assert.equal(r.ws, XSS);
    assert.ok(r.label.startsWith('</script>'), 'card label shown as text: ' + r.label);
    assert.equal(r.panel, XSS);
    assert.equal(r.flowTitle, cm.flows[0].title);
    assert.equal(r.credit, `Music: ${XSS} \u00b7 <b>x</b> (CC0)`);
    assert.ok(r.rows > 0, 'search finds the injected text as plain text');
    assert.deepEqual(log.dialogs, [], 'no alert() fired');
    assert.deepEqual(log.blocked, []);
    assert.deepEqual(errorsExcept(log, NOT_FOUND), []);
    await ctx.close();
  });

  test('keyboard-first + reduced motion', async (t) => {
    if (skip()) return t.skip(skip());
    const file = path.join(tmpDir(), 'index.html');
    await buildMap({ codemap: SAMPLE, outFile: file });
    const { ctx, page, log } = await open(file, { reducedMotion: 'reduce' });
    let id = null;
    for (let i = 0; i < 80 && !id; i++) {
      await page.keyboard.press('Tab');
      id = await page.evaluate(() => document.activeElement && document.activeElement.getAttribute('data-node-id'));
    }
    assert.ok(id, 'map parts are reachable with Tab');
    await page.keyboard.press('Enter');
    await page.waitForSelector('#details', { state: 'visible', timeout: 5000 });
    await page.keyboard.press('Escape');
    await page.waitForSelector('#details', { state: 'hidden', timeout: 5000 });
    assert.equal(await page.evaluate(() => document.activeElement.getAttribute('data-node-id')), id, 'focus returns to the part');
    await page.keyboard.press(']');
    await page.waitForSelector('#details', { state: 'visible', timeout: 5000 }); // '] opens the overview'
    assert.equal(await text(page, '#dt-title'), 'Overview');
    await page.keyboard.press(']');
    await page.keyboard.press('[');
    assert.ok(await page.evaluate(() => document.querySelector('.smc-app').classList.contains('sb-hidden')), '[ hides the sidebar');
    await page.keyboard.press('[');
    assert.ok(!(await page.evaluate(() => document.querySelector('.smc-app').classList.contains('sb-hidden'))));
    await page.click('#journey-2');
    await page.keyboard.press('ArrowRight');
    assert.equal(await text(page, '#fb-count'), '2 / 3');
    assert.equal(await page.locator('.fx-hop.arrived').count(), 1, 'reduced motion: the hop is drawn instantly');
    assert.deepEqual(errorsExcept(log, NOT_FOUND), []);
    await ctx.close();
  });
  // ---------------------------------------------------------------- Export menu
  async function openUrl(url, { width = 1440, height = 900, allow = null } = {}) {
    const ctx = await browser.newContext({ viewport: { width, height }, acceptDownloads: true });
    const log = { blocked: [], errors: [] };
    await ctx.route('**/*', (route) => {
      const u = route.request().url();
      if (u.startsWith('file:') || (allow && u.startsWith(allow))) return route.continue();
      log.blocked.push(u);
      return route.abort();
    });
    const page = await ctx.newPage();
    page.on('console', (msg) => { if (msg.type() === 'error') log.errors.push(msg.text()); });
    page.on('pageerror', (e) => log.errors.push('pageerror: ' + e.message));
    await page.goto(url);
    await page.waitForSelector('html[data-settled="1"]', { timeout: 10000 });
    await page.waitForTimeout(120);
    return { ctx, page, log };
  }
  const rows = (page) => page.$$eval('#export-menu .menu-row', (as) => as.map((a) => ({
    id: a.getAttribute('data-export'), href: a.getAttribute('href'), download: a.getAttribute('download'),
    target: a.getAttribute('target'), disabled: a.getAttribute('aria-disabled') === 'true', meta: a.querySelector('.meta').textContent,
    label: a.querySelector('.lbl').textContent })));

  test('Export menu: real exports, E shortcut, downloads over http, new tab over file://', async (t) => {
    if (skip()) return t.skip(skip());
    if (!hasFfmpeg) return t.skip('ffmpeg not installed');
    const dir = tmpDir();
    const { buildExports } = await import('../skills/show-my-code/scripts/build-exports.mjs');
    await buildExports({ codemap: SAMPLE, outDir: dir, browser });
    fs.writeFileSync(path.join(dir, 'report.pdf'), '%PDF-1.4\n%stub\n');
    makeVideo(dir);
    const file = path.join(dir, 'index.html');
    await buildMap({ codemap: SAMPLE, outFile: file, assets: { png: 'map.png', pngLight: 'map-light.png', svg: 'map.svg', report: 'report.pdf' } });

    const { ctx, page, log } = await openUrl(pathToFileURL(file).href);
    await page.waitForFunction(() => document.documentElement.dataset.video === 'ready');
    await page.keyboard.press('e');
    await page.waitForTimeout(250);
    assert.ok(await page.isVisible('#export-menu.open'), 'E opens the Export menu');
    assert.equal(await page.getAttribute('#export-btn', 'aria-expanded'), 'true');
    assert.equal(await page.evaluate(() => document.activeElement.getAttribute('data-export')), 'png', 'focus on the first row');
    assert.deepEqual(await rows(page), [
      { id: 'png', href: 'map.png', download: 'snapnote-map.png', target: '_blank', disabled: false, meta: 'PNG', label: 'Map image' },
      { id: 'pngLight', href: 'map-light.png', download: 'snapnote-map-light.png', target: '_blank', disabled: false, meta: 'PNG', label: 'Map image, light' },
      { id: 'svg', href: 'map.svg', download: 'snapnote-map.svg', target: '_blank', disabled: false, meta: 'SVG (vector)', label: 'Map' },
      { id: 'report', href: 'report.pdf', download: 'snapnote-one-pager.pdf', target: '_blank', disabled: false, meta: 'PDF', label: 'One-pager' },
      { id: 'video', href: 'video.mp4', download: 'snapnote-explainer.mp4', target: '_blank', disabled: false, meta: 'MP4', label: 'Explainer video' },
    ]);
    await page.keyboard.press('ArrowDown');
    assert.equal(await page.evaluate(() => document.activeElement.getAttribute('data-export')), 'pngLight', 'arrow keys move');
    await page.keyboard.press('ArrowUp');
    await shot(page, '24-export-menu');
    // file://: Chrome ignores `download` and opens the file — in a new tab, never over the map.
    const [opened] = await Promise.all([
      Promise.race([
        ctx.waitForEvent('page', { timeout: 5000 }).then((p) => p.url()),
        page.waitForEvent('download', { timeout: 5000 }).then((d) => 'download:' + d.suggestedFilename()),
      ]),
      page.click('#export-menu [data-export="png"]'),
    ]);
    assert.ok(/map\.png$/.test(opened) || opened === 'download:snapnote-map.png', 'opened ' + opened);
    assert.equal(page.url(), pathToFileURL(file).href, 'the map page stays');
    assert.ok(!(await page.isVisible('#export-menu.open')), 'menu closes after choosing');
    assert.deepEqual(log.blocked, []);
    assert.deepEqual(log.errors, []);
    await ctx.close();

    // http: real downloads with friendly names; only this local server is reachable.
    const types = { '.html': 'text/html', '.png': 'image/png', '.svg': 'image/svg+xml', '.pdf': 'application/pdf', '.mp4': 'video/mp4', '.jpg': 'image/jpeg' };
    const srv = http.createServer((req, res) => {
      const f = path.join(dir, decodeURIComponent(new URL(req.url, 'http://x').pathname));
      if (!f.startsWith(dir) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); res.end(); return; }
      res.writeHead(200, { 'content-type': types[path.extname(f)] || 'application/octet-stream' });
      fs.createReadStream(f).pipe(res);
    });
    await new Promise((r) => srv.listen(0, '127.0.0.1', r));
    const origin = `http://127.0.0.1:${srv.address().port}/`;
    try {
      const h = await openUrl(origin + 'index.html', { allow: origin });
      for (const [id, name] of [['png', 'snapnote-map.png'], ['svg', 'snapnote-map.svg'], ['report', 'snapnote-one-pager.pdf']]) {
        await h.page.click('#export-btn');
        await h.page.waitForSelector('#export-menu.open');
        const [d] = await Promise.all([h.page.waitForEvent('download', { timeout: 5000 }), h.page.click(`#export-menu [data-export="${id}"]`)]);
        assert.equal(d.suggestedFilename(), name);
        assert.equal(h.page.url(), origin + 'index.html');
      }
      // ⌘K runs the same export.
      await h.page.keyboard.press('Meta+K');
      await h.page.keyboard.type('download light');
      const [d2] = await Promise.all([h.page.waitForEvent('download', { timeout: 5000 }), h.page.keyboard.press('Enter')]);
      assert.equal(d2.suggestedFilename(), 'snapnote-map-light.png');
      assert.deepEqual(h.log.blocked, [], 'nothing but the local server');
      assert.deepEqual(h.log.errors, []);
      await h.ctx.close();
    } finally {
      srv.close();
    }
  });

  test('Export menu: missing assets are disabled with "Not generated"; ⌘K export actions', async (t) => {
    if (skip()) return t.skip(skip());
    const dir = tmpDir();
    fs.writeFileSync(path.join(dir, 'map.png'), Buffer.from('89504e470d0a1a0a', 'hex'));
    const file = path.join(dir, 'index.html');
    await buildMap({ codemap: SAMPLE, outFile: file, assets: { png: 'map.png' } });
    const { ctx, page, log } = await openUrl(pathToFileURL(file).href);
    await page.waitForFunction(() => document.documentElement.dataset.video === 'missing');
    await page.click('#export-btn');
    await page.waitForSelector('#export-menu.open');
    const r = await rows(page);
    assert.deepEqual(r.map((x) => [x.id, x.disabled, x.meta, x.href]), [
      ['png', false, 'PNG', 'map.png'],
      ['pngLight', true, 'Not generated', null],
      ['svg', true, 'Not generated', null],
      ['report', true, 'Not generated', null],
      ['video', true, 'Not generated', null], // the video failed to load → its row turns disabled
    ]);
    await page.hover('#export-menu [data-export="report"]');
    await page.waitForTimeout(150);
    await shot(page, '25-export-disabled');
    await page.click('#export-menu [data-export="report"]', { force: true });
    await page.waitForSelector('#toasts .toast');
    assert.match(await text(page, '#toasts .toast'), /Not generated yet/);
    assert.ok(await page.isVisible('#export-menu.open'), 'a disabled row keeps the menu open');
    assert.equal(page.url(), pathToFileURL(file).href);
    await page.keyboard.press('Escape');
    await page.waitForTimeout(150);
    assert.ok(!(await page.isVisible('#export-menu.open')));
    assert.equal(await page.evaluate(() => document.activeElement.id), 'export-btn', 'esc returns focus to the button');

    await page.keyboard.press('Meta+K');
    await page.keyboard.type('download');
    await page.waitForTimeout(150);
    assert.deepEqual(await page.$$eval('.cmdk-group', (g) => g.map((x) => x.textContent)), ['Export']);
    assert.deepEqual(await page.$$eval('.cmdk-row .lbl', (l) => l.map((x) => x.textContent)),
      ['Download map image', 'Download map image, light', 'Download map', 'Download one-pager', 'Download explainer video'], 'menu order');
    assert.equal(await text(page, '.cmdk-row.active .lbl'), 'Download map image', 'the active row is never a disabled one');
    assert.equal(await page.locator('.cmdk-row.disabled').count(), 4);
    await page.keyboard.press('ArrowDown');
    assert.equal(await text(page, '.cmdk-row.active .lbl'), 'Download map image', 'arrow keys skip disabled rows');
    await shot(page, '26-cmdk-export');
    await page.keyboard.press('Escape');
    await page.keyboard.press('?');
    await page.waitForTimeout(200);
    assert.match(await page.textContent('#keys'), /Export menuE/);
    await page.keyboard.press('Escape');
    assert.deepEqual(log.blocked, []);
    assert.deepEqual(log.errors.filter((e) => !NOT_FOUND.test(e)), []);
    await ctx.close();
  });
});
