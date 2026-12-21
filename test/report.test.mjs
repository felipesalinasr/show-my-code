// Tests for scripts/build-report.mjs + templates/report.html (the one-page PDF report).
// Run: node --test test/report.test.mjs
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { buildReport, openReportPage, reportHtml, PAGE } from '../skills/show-my-code/scripts/build-report.mjs';
import { launchChromium } from '../skills/show-my-code/scripts/lib/chromium.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'); // the repository
const SKILL = path.join(ROOT, 'skills', 'show-my-code'); // the skill folder: scripts, shared, templates, examples
const SAMPLE = JSON.parse(fs.readFileSync(path.join(SKILL, 'examples/snapnote.codemap.json'), 'utf8'));
// Optional: a codemap from a real repo. Runs only when SMC_E2E_CODEMAP points at one (same as test/build-map.test.mjs).
const E2E = process.env.SMC_E2E_CODEMAP || '';
const EVIL = '</script><img src=x onerror="window.__pwned=1">';
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'smc-report-test-'));
const clone = (o) => JSON.parse(JSON.stringify(o));

let browser;
before(async () => {
  browser = await launchChromium();
});
after(async () => {
  if (browser) await browser.close();
  fs.rmSync(tmp, { recursive: true, force: true });
});

// ── helpers ──

function pdfInfo(file) {
  const s = fs.readFileSync(file).toString('latin1');
  // The page tree root: the object that says /Type /Pages carries the total /Count.
  const tree = s.split(/\bendobj\b/).filter((o) => /\/Type\s*\/Pages\b/.test(o));
  const counts = tree.map((o) => Number((/\/Count\s+(\d+)/.exec(o) || [])[1])).filter(Number.isFinite);
  const box = /\/MediaBox\s*\[\s*0\s+0\s+([\d.]+)\s+([\d.]+)\s*\]/.exec(s);
  return {
    header: s.slice(0, 5),
    pages: (s.match(/\/Type\s*\/Page(?![s\w])/g) || []).length,
    count: counts.length ? Math.max(...counts) : null,
    width: box && Number(box[1]), height: box && Number(box[2]),
    images: (s.match(/\/Subtype\s*\/Image\b/g) || []).length,
  };
}

function pngSize(file) {
  const b = fs.readFileSync(file);
  assert.equal(b.toString('latin1', 1, 4), 'PNG', 'not a PNG');
  return { width: b.readUInt32BE(16), height: b.readUInt32BE(20) };
}

function assertOnePage(res) {
  const info = pdfInfo(res.pdf);
  assert.equal(info.header, '%PDF-');
  assert.equal(info.pages, 1, `expected exactly 1 page, got ${info.pages}`);
  assert.equal(info.count, 1, 'page tree /Count should be 1');
  assert.ok(Math.abs(info.width - 612) < 1 && Math.abs(info.height - 792) < 1, `US Letter portrait expected, got ${info.width}×${info.height}pt`);
  assert.ok(res.fit.fits && res.fit.bottomGap >= 0, `content must fit the page: ${JSON.stringify(res.fit)}`);
  const png = pngSize(res.png);
  assert.deepEqual(png, { width: PAGE.width * 2, height: PAGE.height * 2 });
  return info;
}

function assertMapFillsFrame(fit, minLabelPt) {
  assert.ok(fit.map.width >= fit.map.innerWidth - 1, `map should fill its frame width (${fit.map.width} of ${fit.map.innerWidth}px)`);
  if (minLabelPt) assert.ok(fit.map.labelPt >= minLabelPt, `card labels should be about 7pt on paper (got ${fit.map.labelPt}pt)`);
}

/** Every edge still starts and ends on a card side after the columns are pulled together. */
async function detachedEdges(page) {
  return page.evaluate(() => {
    const nodes = {};
    document.querySelectorAll('#map .smc-node').forEach((g) => {
      const m = /translate\(([-\d.]+),\s*([-\d.]+)\)/.exec(g.getAttribute('transform'));
      nodes[g.dataset.nodeId] = { x: Number(m[1]), w: Number(g.querySelector('.smc-node-bg').getAttribute('width')) + 1 };
    });
    const onSide = (x, n) => Math.abs(x - n.x) < 0.3 || Math.abs(x - (n.x + n.w)) < 0.3;
    const bad = [];
    document.querySelectorAll('#map .smc-edge-g').forEach((g) => {
      const xs = [...g.querySelector('path').getAttribute('d').matchAll(/(-?\d*\.?\d+),(-?\d*\.?\d+)/g)].map((m) => Number(m[1]));
      if (!onSide(xs[0], nodes[g.dataset.from]) || !onSide(xs[xs.length - 1], nodes[g.dataset.to])) bad.push(`${g.dataset.from}→${g.dataset.to}`);
    });
    return bad;
  });
}

/** Text that is cut off or spills: anything outside the body box, or a path wider than its slot. */
async function clippedText(page) {
  return page.evaluate(() => {
    const main = document.getElementById('main').getBoundingClientRect();
    const bad = [];
    document.querySelectorAll('#flow *').forEach((el) => {
      if (![...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim())) return;
      const r = el.getBoundingClientRect();
      if (!r.width && !r.height) return; // not displayed (e.g. the chain line while steps show)
      if (r.bottom > main.bottom + 0.5 || r.right > main.right + 0.5 || r.left < main.left - 0.5) {
        bad.push(`${el.getAttribute('class') || el.tagName}: ${el.textContent.slice(0, 50)}`);
      }
    });
    document.querySelectorAll('.sb-row.part .path').forEach((el) => {
      if (el.scrollWidth > el.clientWidth + 0.5) bad.push(`path overflows: ${el.textContent}`);
    });
    return bad;
  });
}

// 12 nodes, 5 layers, 4 flows × 6 steps; every string exactly at its schema limit.
function maxCodemap() {
  const at = (s, n) => { assert.equal([...s].length, n, `fixture string should be ${n} chars: ${s}`); return s; };
  const layers = ['Customer interface', 'Public API servers', 'Background workers', 'Databases & caches', 'External providers']
    .map((label, i) => ({ id: 'l' + i, label: at(label, 18) }));
  const spec = [
    ['dispatch', 'Dispatcher live boards', 0, 'ui'], ['portal', 'Customer tracking page', 0, 'ui'], ['admin', 'Admin console settings', 0, 'config'],
    ['gateway', 'Public API gateway hub', 1, 'api'], ['auth', 'Sign-in and permission', 1, 'auth'], ['booking', 'Carrier booking engine', 1, 'logic'],
    ['eta', 'ETA prediction service', 2, 'job'], ['billing', 'Monthly billing runner', 2, 'job'],
    ['db', 'Shipments and carriers', 3, 'data'], ['cache', 'Live truck position db', 3, 'data'],
    ['stripe', 'Stripe billing and tax', 4, 'external'], ['mapbox', 'Mapbox maps and routes', 4, 'external'],
  ];
  const summary = at('Keeps every shipment, carrier and warehouse record in one place, checks who may change what, and sends an alert when any delivery runs late.', 140);
  const nodes = spec.map(([id, label, l, kind], i) => ({
    id, label: at(label, 22), layer: 'l' + l, kind, summary,
    files: [`services/${id}/src/handlers/internal/very/deep/index.ts`, `services/${id}/README.md`], loc: 123456 + i * 1111,
  }));
  const edges = [['dispatch', 'gateway'], ['portal', 'gateway'], ['admin', 'auth'], ['gateway', 'auth'], ['gateway', 'booking'], ['gateway', 'cache'],
    ['booking', 'db'], ['eta', 'cache'], ['eta', 'mapbox'], ['billing', 'db'], ['billing', 'stripe'], ['portal', 'mapbox'], ['dispatch', 'db'],
    ['auth', 'db'], ['booking', 'cache']].map(([from, to]) => ({ from, to, label: at('reads and writes rows!', 22) }));
  const caption = at('A customer opens the tracking link from their confirmation email', 64);
  const flow = (id, title, steps) => ({ id, title: at(title, 36), steps: steps.map((node) => ({ node, caption })) });
  return {
    version: 1,
    project: {
      name: at('Harborline Logistics Console Pro', 32),
      tagline: at('One dashboard for every shipment, carrier and warehouse team', 60),
      summary: at('Dispatchers track trucks live, book carriers and get alerts when a delivery slips. Customers see real ETAs. Billing runs itself at month end, so nobody has to chase invoices again.', 180),
      stack: ['React and TypeScript', 'Node.js with Fastify', 'PostgreSQL and Redis', 'Stripe subscriptions', 'Mapbox GL and routes', 'Docker on Kubernetes'].map((s) => at(s, 20)),
      stats: { files: 12870, lines: 1843200, languages: [{ name: 'TypeScript', share: 0.61 }, { name: 'Python', share: 0.21 }, { name: 'SQL', share: 0.09 }, { name: 'CSS', share: 0.05 }, { name: 'Shell', share: 0.04 }] },
    },
    layers, nodes, edges,
    flows: [
      flow('track', 'A customer checks on a parcel status', ['portal', 'gateway', 'cache', 'eta', 'mapbox', 'eta']),
      flow('book', 'Booking a carrier for long-haul jobs', ['dispatch', 'gateway', 'auth', 'gateway', 'booking', 'db']),
      flow('bill', 'Sending month-end invoices to buyers', ['billing', 'db', 'billing', 'stripe', 'billing', 'db']),
      flow('role', "Changing a teammate's role and teams", ['admin', 'auth', 'gateway', 'auth', 'db', 'auth']),
    ],
    highlights: [
      'Live truck positions never touch the database; they live in the Redis cache for 10 minutes',
      'Every API call passes the gateway first, which checks the caller and the roles before work',
      'Billing is idempotent: re-running any month never double-charges or sends a second invoice',
    ].map((s) => at(s, 90)),
  };
}

// 4 nodes, 3 layers, 1 flow, no highlights.
function minimalCodemap() {
  return {
    version: 1,
    project: { name: 'tiny-cli', tagline: 'Rename photos by the date they were taken', summary: 'A command-line tool that renames photos to their capture date.', stack: ['Go'], stats: { files: 9, lines: 640, languages: [{ name: 'Go', share: 1 }] } },
    layers: [{ id: 'commands', label: 'Commands' }, { id: 'core', label: 'Core' }, { id: 'storage', label: 'Storage' }],
    nodes: [
      { id: 'cli', label: 'CLI', layer: 'commands', kind: 'ui', summary: 'Parses flags and walks the folder you point it at.', files: ['cmd/main.go'], loc: 120 },
      { id: 'exif', label: 'EXIF reader', layer: 'core', kind: 'logic', summary: 'Reads the capture date stored inside each photo.', files: ['internal/exif/'], loc: 210 },
      { id: 'renamer', label: 'Renamer', layer: 'core', kind: 'logic', summary: 'Builds the new file name and avoids clashes.', files: ['internal/rename/rename.go'], loc: 180 },
      { id: 'fs', label: 'Your photo folder', layer: 'storage', kind: 'data', summary: 'The files on disk, renamed in place.', files: ['internal/fsutil/'], loc: 90 },
    ],
    edges: [{ from: 'cli', to: 'exif' }, { from: 'cli', to: 'renamer' }, { from: 'renamer', to: 'fs' }, { from: 'exif', to: 'fs' }],
    flows: [{ id: 'rename', title: 'Renaming a folder', steps: [{ node: 'cli', caption: 'You point the tool at a folder' }, { node: 'exif', caption: "It reads each photo's date" }, { node: 'fs', caption: 'Files are renamed in place' }] }],
    highlights: [],
  };
}

// ── tests ──

test('sample renders to a one-page US Letter PDF (vector map) and a 2× PNG preview', async () => {
  const t0 = Date.now();
  const res = await buildReport({ codemap: clone(SAMPLE), outFile: path.join(tmp, 'sample', 'report.pdf'), browser, date: 'Dec 21, 2026' });
  const ms = Date.now() - t0;
  assert.equal(res.pdf, path.join(tmp, 'sample', 'report.pdf'));
  assert.equal(res.png, path.join(tmp, 'sample', 'report.png'));
  const info = assertOnePage(res);
  assert.equal(info.images, 0, 'the map (and everything else) must stay vector: no raster images in the PDF');
  assertMapFillsFrame(res.fit, 6.9);
  assert.ok(browser.isConnected(), 'a passed-in browser is reused, never closed');
  assert.ok(ms < 3000, `report took ${ms} ms with a warm browser`);
});

test('launches its own sandboxed browser when none is passed, under ~3s', async () => {
  const t0 = Date.now();
  const res = await buildReport({ codemap: clone(SAMPLE), outFile: path.join(tmp, 'own', 'report.pdf') });
  const ms = Date.now() - t0;
  assertOnePage(res);
  assert.ok(ms < 6000, `report took ${ms} ms including the browser launch`);
});

test('markup in labels renders as text, never as HTML; no network requests', async () => {
  const cm = clone(SAMPLE);
  cm.project.name = EVIL.slice(0, 32);
  cm.project.tagline = EVIL;
  cm.project.summary = 'Summary ' + EVIL;
  cm.project.stack = [EVIL.slice(0, 20), 'Next.js'];
  cm.project.stats.languages[0].name = '<b>TS</b>';
  cm.layers[0].label = '<i>Interface</i>';
  cm.nodes[0].label = EVIL;
  cm.nodes[0].summary = EVIL + ' & more';
  cm.nodes[0].files = ['app/<script>.tsx'];
  cm.flows[0].title = EVIL;
  cm.flows[0].steps[0].caption = EVIL + ' \u2028 \u2029';
  cm.highlights[0] = EVIL;
  const html = reportHtml(cm, { date: 'today' });
  const data = /<script type="application\/json" id="smc-data">([\s\S]*?)<\/script>/.exec(html)[1];
  assert.ok(!/[<>&\u2028\u2029]/.test(data), 'embedded JSON must escape < > & U+2028 U+2029');
  assert.match(html, /Content-Security-Policy" content="default-src 'none'; script-src 'nonce-/);
  assert.ok(!/(?:src|href)\s*=\s*["']?https?:/i.test(html), 'nothing may load from the network');

  const { context, page, requests } = await openReportPage(browser, cm, { date: 'today' });
  try {
    const out = await page.evaluate(() => ({
      pwned: window.__pwned,
      imgs: document.images.length,
      brand: document.querySelectorAll('.foot svg.brand').length,
      scripts: document.scripts.length,
      bold: document.querySelectorAll('#flow b b, .legend b').length,
      text: document.body.innerText,
    }));
    assert.equal(out.pwned, undefined, 'injected handler must not run');
    assert.equal(out.imgs, 0, 'no <img> at all: the brand mark is the kit\'s inline SVG');
    assert.equal(out.brand, 1);
    assert.equal(out.scripts, 3, 'no injected <script> elements');
    assert.equal(out.bold, 0, 'markup in data must not become elements');
    assert.ok(out.text.includes('<img src=x onerror="window.__pwned=1">'), 'the label shows as literal text');
    assert.ok(out.text.includes('<b>TS</b>') && out.text.includes('<i>Interface</i>'));
    assert.deepEqual(requests, [], 'every request would be aborted, and none are even attempted');
    assert.deepEqual(await clippedText(page), []);
  } finally {
    await context.close();
  }
  assertOnePage(await buildReport({ codemap: cm, outFile: path.join(tmp, 'xss', 'report.pdf'), browser }));
});

test('12 nodes, 5 layers, 4 flows × 6 steps, max-length strings: still exactly one page, nothing clipped', async () => {
  const cm = maxCodemap();
  const res = await buildReport({ codemap: cm, outFile: path.join(tmp, 'max', 'report.pdf'), browser });
  assertOnePage(res);
  assert.ok(res.fit.zoom >= 0.85, `max content should only need a gentle final scale (got ${res.fit.zoom})`);
  assert.equal(res.fit.chained, true, 'six-step journeys collapse to chain lines when space runs out');
  assertMapFillsFrame(res.fit);
  const { context, page } = await openReportPage(browser, cm);
  try {
    assert.deepEqual(await clippedText(page), []);
    const n = await page.evaluate(() => ({ parts: document.querySelectorAll('.sb-row.part').length, journeys: document.querySelectorAll('.journeys > .journey').length, notes: document.querySelectorAll('.dt-row.note').length }));
    assert.deepEqual(n, { parts: 12, journeys: 4, notes: 3 }, 'everything is still on the page');
  } finally {
    await context.close();
  }
});

test('minimal codemap looks balanced: map scaled up to full width, no big empty gaps', async () => {
  const res = await buildReport({ codemap: minimalCodemap(), outFile: path.join(tmp, 'min', 'report.pdf'), browser });
  assertOnePage(res);
  const f = res.fit;
  assert.equal(f.level, 0, 'sparse content uses the most comfortable density');
  assert.equal(f.chained, false, 'journey steps keep their captions');
  assertMapFillsFrame(f, 9);
  assert.ok(Math.max(...f.gaps) <= 64, `section gaps should stay modest: ${f.gaps}`);
  assert.ok(f.bottomGap <= 64, `no pool of white above the footer: ${f.bottomGap}px`);
  assert.ok(f.used / f.avail >= 0.92, `content should fill the page (${f.used}/${f.avail})`);
});

test('typical sample keeps every journey caption and a full-width map (columns pulled closer, edges intact)', async () => {
  const { context, page, fit } = await openReportPage(browser, clone(SAMPLE));
  try {
    assert.equal(fit.chained, false, 'the sample keeps every step caption');
    assertMapFillsFrame(fit, 6.9);
    assert.deepEqual(await clippedText(page), []);
    assert.deepEqual(await detachedEdges(page), [], 'pulling columns together keeps every edge on its cards');
    const gaps = await page.evaluate(() => {
      const xs = [...document.querySelectorAll('#map .smc-lane')].map((r) => Number(r.getAttribute('x'))).sort((a, b) => a - b);
      const w = Number(document.querySelector('#map .smc-lane').getAttribute('width'));
      return xs.slice(1).map((x, i) => Math.round(x - xs[i] - w));
    });
    assert.ok(gaps.length === 3 && gaps.every((g) => g === gaps[0] && g <= 64), `columns are pulled closer, evenly: ${gaps}`);
    const heads = await page.evaluate(() => [...document.querySelectorAll('.dt-sec-h')].map((e) => e.firstChild.textContent));
    assert.deepEqual(heads, ['How it fits together', 'Parts', 'Journeys', 'Worth knowing']);
  } finally {
    await context.close();
  }
});

test('built from the shared UI kit (SMCUI + ui.css), with only print layout in the template', async () => {
  const { context, page } = await openReportPage(browser, clone(SAMPLE));
  try {
    const k = await page.evaluate(() => {
      const n = (sel) => document.querySelectorAll(sel).length;
      return {
        kit: typeof window.SMCUI === 'object' && window.SMCUI.version,
        builders: ['model', 'statBand', 'journey', 'partRow', 'layerHead', 'section', 'noteRow', 'chips', 'brandMark'].filter((b) => typeof window.SMCUI[b] !== 'function'),
        doc: document.getElementById('page').classList.contains('smc-doc'),
        chips: n('.overview .ov-chips > .chips > .chip'), statband: n('.statband > .cell'), langs: n('.statband .langs .lb-track > span'),
        sections: n('section.dt-sec > h3.dt-sec-h'), layerHeads: n('.cols .sb-group .dot'),
        partRows: n('.cols .sb-row.part[data-node] > .ic > svg.i'), paths: n('.sb-row.part > .path'), sums: n('.sb-row.part > .sum'),
        journeys: n('.journeys > .journey > .sb-row.journey'), steps: n('.journey ol.jsteps > li.jstep > .jn'), chains: n('.journey > p.jchain'),
        notes: n('ul.dt-rows > li.dt-row.note > .ic'), code: n('.dt-row.note code'), brand: n('#made > svg.brand'),
        // the kit's stat band and steps are styled by ui.css (not the template)
        bandBorder: getComputedStyle(document.querySelector('.statband')).borderTopStyle,
        ringRadius: getComputedStyle(document.querySelector('.jn')).borderTopLeftRadius,
      };
    });
    assert.deepEqual(k, {
      kit: 1, builders: [], doc: true, chips: 4, statband: 5, langs: 3, sections: 4, layerHeads: 5, partRows: 9, paths: 9, sums: 9,
      journeys: 3, steps: 13, chains: 3, notes: 3, code: 1, brand: 1, bandBorder: 'solid', ringRadius: '50%',
    });
  } finally {
    await context.close();
  }
  // The template keeps print layout only: no component styles of its own.
  const tpl = fs.readFileSync(path.join(SKILL, 'templates', 'report.html'), 'utf8');
  const css = tpl.slice(tpl.indexOf('/*{{UI_CSS}}*/'), tpl.indexOf('</style>'));
  for (const cls of ['.chip', '.dot', '.legend', '.statband', '.lb-track', '.sb-row', '.sb-group', '.dt-sec', '.dt-row', '.journey', '.jstep', '.jsteps', '.jchain', '.jn', '.brand']) {
    assert.ok(!new RegExp('\\' + cls + '\\b').test(css), `templates/report.html must not style the kit component ${cls}`);
  }
  assert.match(tpl, /\/\*\{\{UI_CSS\}\}\*\//, 'ui.css is inlined');
  const html = reportHtml(clone(SAMPLE));
  assert.ok(html.indexOf('root.SMCUI') > html.indexOf('root.SMCRender'), 'ui.js is inlined after layout.js + render.js');
});

test('stats and loc are optional: the stat row falls back to counts', async () => {
  const cm = clone(SAMPLE);
  delete cm.project.stats;
  cm.nodes.forEach((n) => delete n.loc);
  cm.highlights = [];
  const { context, page } = await openReportPage(browser, cm);
  try {
    const out = await page.evaluate(() => ({
      labels: [...document.querySelectorAll('.statband .cap')].map((e) => e.textContent),
      bar: !!document.querySelector('.statband .lb-track'), locs: [...document.querySelectorAll('.sb-row.part .meta')].filter((e) => e.textContent).length,
      notes: !!document.querySelector('.notes'),
    }));
    assert.deepEqual(out, { labels: ['Parts', 'Layers', 'Connections', 'Journeys'], bar: false, locs: 0, notes: false });
  } finally {
    await context.close();
  }
  assertOnePage(await buildReport({ codemap: cm, outFile: path.join(tmp, 'nostats', 'report.pdf'), browser }));
});

test('real repo map (SMC_E2E_CODEMAP) is one page', { skip: !(E2E && fs.existsSync(E2E)) && 'no real-repo codemap (set SMC_E2E_CODEMAP=/path/to/codemap.json)' }, async () => {
  const before = fs.readFileSync(E2E, 'utf8');
  const res = await buildReport({ codemap: JSON.parse(before), outFile: path.join(tmp, 'e2e', 'report.pdf'), browser });
  assertOnePage(res);
  assertMapFillsFrame(res.fit, 6.9);
  const { context, page } = await openReportPage(browser, JSON.parse(before));
  try {
    assert.deepEqual(await clippedText(page), []);
    assert.deepEqual(await detachedEdges(page), []);
  } finally {
    await context.close();
  }
  assert.equal(fs.readFileSync(E2E, 'utf8'), before, 'the input map is never modified');
});

test('CLI writes report.pdf and report.png', () => {
  const file = path.join(tmp, 'cli-in.json');
  fs.writeFileSync(file, JSON.stringify(SAMPLE));
  const out = path.join(tmp, 'cli', 'report.pdf');
  const r = spawnSync(process.execPath, [path.join(SKILL, 'scripts', 'build-report.mjs'), file, '--out', out], { encoding: 'utf8', timeout: 60000 });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /✓ pdf/);
  assert.equal(pdfInfo(out).pages, 1);
  assert.ok(fs.existsSync(path.join(tmp, 'cli', 'report.png')));
  const bad = spawnSync(process.execPath, [path.join(SKILL, 'scripts', 'build-report.mjs')], { encoding: 'utf8' });
  assert.equal(bad.status, 1);
  assert.match(bad.stderr, /usage/);
});

test('symlinks at report.pdf / report.png are replaced, never written through; a symlinked folder is refused', async () => {
  const dir = path.join(tmp, 'symlinks');
  const victims = path.join(tmp, 'victims');
  fs.mkdirSync(dir, { recursive: true });
  fs.mkdirSync(victims, { recursive: true });
  const victimPdf = path.join(victims, 'pdf.txt');
  const victimPng = path.join(victims, 'png.txt');
  fs.writeFileSync(victimPdf, 'keep me\n');
  fs.writeFileSync(victimPng, 'keep me too\n');
  fs.symlinkSync(victimPdf, path.join(dir, 'report.pdf'));
  fs.symlinkSync(victimPng, path.join(dir, 'report.png'));
  const res = await buildReport({ codemap: clone(SAMPLE), outFile: path.join(dir, 'report.pdf'), browser });
  assert.equal(fs.readFileSync(victimPdf, 'utf8'), 'keep me\n', 'the symlink target is untouched');
  assert.equal(fs.readFileSync(victimPng, 'utf8'), 'keep me too\n', 'the symlink target is untouched');
  for (const f of [res.pdf, res.png]) assert.ok(fs.lstatSync(f).isFile(), `${path.basename(f)} is now a regular file`);
  assert.equal(pdfInfo(res.pdf).header, '%PDF-');
  assert.deepEqual(fs.readdirSync(dir).sort(), ['report.pdf', 'report.png'], 'no temp files left behind');

  const linked = path.join(tmp, 'linked-out');
  fs.symlinkSync(victims, linked);
  await assert.rejects(buildReport({ codemap: clone(SAMPLE), outFile: path.join(linked, 'report.pdf'), browser }), /symbolic link/);
  assert.deepEqual(fs.readdirSync(victims).sort(), ['pdf.txt', 'png.txt'], 'nothing was written into the link target');
});

test('rejects bad input early', async () => {
  await assert.rejects(buildReport({ codemap: null, outFile: path.join(tmp, 'x.pdf'), browser }), /codemap/);
  await assert.rejects(buildReport({ codemap: { nodes: [], layers: [] }, outFile: path.join(tmp, 'x.pdf'), browser }), /nodes/);
  await assert.rejects(buildReport({ codemap: clone(SAMPLE), browser }), /outFile/);
});
