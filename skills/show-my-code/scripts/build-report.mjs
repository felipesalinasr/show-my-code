#!/usr/bin/env node
// Show My Code: the downloadable one-pager.
//
//   report.pdf  one US Letter page (8.5×11in, portrait), light theme, vector map
//   report.png  2× preview of the same page, written next to the PDF
//
//   import { buildReport } from './build-report.mjs'
//   await buildReport({ codemap, outFile, browser? })  →  { pdf, png }
//   CLI: node scripts/build-report.mjs <codemap.json> --out <dir/report.pdf> [--date "Dec 21, 2026"]
//
// The page measures itself and walks a density ladder (spacing, type size, journeys as a chain
// line) until everything fits on one page, then shares out what is left. The map always fills
// its frame: columns are pulled closer for the page so card labels print at about 7pt.
// Rendered in sandboxed headless Chromium (lib/chromium.mjs; opt-out: SMC_NO_SANDBOX=1) with every
// network request aborted and a nonce CSP. Codemap text reaches the DOM only via textContent; the data
// is embedded as JSON with < > & U+2028 U+2029 escaped. Files are written symlink-safely (lib/safe-write.mjs).
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { fontFaceCss } from './lib/fonts.mjs';
import { jsonForHtml, assertInlineSafe } from './lib/html.mjs';
import { launchChromium } from './lib/chromium.mjs';
import { ensureOutDir, writeFileSafe } from './lib/safe-write.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');

// US Letter at 96 CSS px per inch.
export const PAGE = { width: 816, height: 1056 };

function formatDate(d) {
  if (typeof d === 'string' && d.trim()) return d.replace(/\s+/g, ' ').trim().slice(0, 40);
  const date = d instanceof Date && !Number.isNaN(d.getTime()) ? d : new Date();
  return new Intl.DateTimeFormat('en-US', { year: 'numeric', month: 'short', day: 'numeric' }).format(date);
}

function sanityCheck(codemap) {
  if (!codemap || typeof codemap !== 'object' || Array.isArray(codemap)) throw new TypeError('codemap must be an object');
  if (!Array.isArray(codemap.nodes) || codemap.nodes.length === 0) throw new TypeError('codemap.nodes must be a non-empty array');
  if (!Array.isArray(codemap.layers) || codemap.layers.length === 0) throw new TypeError('codemap.layers must be a non-empty array');
}

/**
 * The self-contained report page: fonts, theme.css + the shared UI kit (ui.css), and layout.js +
 * render.js + ui.js inlined; the codemap as escaped JSON. All components come from the kit (SMCUI).
 */
export function reportHtml(codemap, { date, outPath = '.show-my-code/report.pdf', nonce = crypto.randomBytes(16).toString('base64') } = {}) {
  sanityCheck(codemap);
  const themeCss = read('shared/theme.css');
  const uiCss = read('shared/ui.css');
  const sharedJs = read('shared/layout.js') + '\n' + read('shared/render.js') + '\n' + read('shared/ui.js');
  assertInlineSafe(themeCss, 'shared/theme.css');
  assertInlineSafe(uiCss, 'shared/ui.css');
  assertInlineSafe(sharedJs, 'shared/layout.js + shared/render.js + shared/ui.js');
  const values = {
    NONCE: nonce,
    FONTS_CSS: fontFaceCss(),
    THEME_CSS: themeCss,
    UI_CSS: uiCss,
    SHARED_JS: sharedJs,
    DATA_JSON: jsonForHtml({ codemap, meta: { date: formatDate(date), outPath: String(outPath).slice(0, 120) } }),
  };
  // Single pass: inserted values are never re-scanned for placeholders.
  return read('templates/report.html').replace(/\/\*\{\{([A-Z_]+)\}\}\*\/|\{\{([A-Z_]+)\}\}/g, (m, a, b) => {
    const key = a || b;
    if (!(key in values)) throw new Error(`templates/report.html: unknown placeholder ${m}`);
    return values[key];
  });
}

/**
 * Lay the report out in a sandboxed, offline page. Caller closes `context`.
 * @returns {Promise<{ context, page, fit, requests: string[] }>}
 */
export async function openReportPage(browser, codemap, opts = {}) {
  const html = reportHtml(codemap, opts);
  const context = await browser.newContext({
    viewport: { width: PAGE.width, height: PAGE.height }, deviceScaleFactor: 2,
    offline: true, javaScriptEnabled: true, colorScheme: 'light', reducedMotion: 'reduce',
  });
  const requests = [];
  try {
    await context.route('**/*', (r) => { requests.push(r.request().url()); return r.abort(); });
    const page = await context.newPage();
    await page.emulateMedia({ media: 'print', colorScheme: 'light' });
    await page.setContent(html, { waitUntil: 'load' });
    await page.waitForFunction(() => window.__ready || window.__error, null, { timeout: 30000 });
    const err = await page.evaluate(() => window.__error);
    if (err) throw new Error('report layout failed: ' + err);
    const fit = await page.evaluate(() => window.__fit);
    return { context, page, fit, requests };
  } catch (e) {
    await context.close().catch(() => {});
    throw e;
  }
}

/** Write report.pdf (one page) and report.png (2× preview) next to each other. */
export async function buildReport({ codemap, outFile, browser: shared, date } = {}) {
  sanityCheck(codemap);
  if (!outFile || typeof outFile !== 'string') throw new TypeError('outFile is required (e.g. .show-my-code/report.pdf)');
  const t0 = Date.now();
  const pdfFile = path.resolve(outFile);
  const pngFile = pdfFile.replace(/\.pdf$/i, '') + '.png';
  ensureOutDir(path.dirname(pdfFile));
  const outPath = '.show-my-code/' + path.basename(pdfFile);
  const browser = shared || await launchChromium();
  try {
    const { context, page, fit } = await openReportPage(browser, codemap, { date, outPath });
    try {
      const pdf = await page.pdf({
        width: '8.5in', height: '11in', printBackground: true, preferCSSPageSize: true,
        margin: { top: '0', right: '0', bottom: '0', left: '0' },
      });
      const png = await page.screenshot({ type: 'png', clip: { x: 0, y: 0, width: PAGE.width, height: PAGE.height } });
      writeFileSafe(pdfFile, pdf);
      writeFileSafe(pngFile, png);
    } finally {
      await context.close().catch(() => {});
    }
    return { pdf: pdfFile, png: pngFile, fit, ms: Date.now() - t0 };
  } finally {
    if (!shared) await browser.close().catch(() => {});
  }
}

// CLI
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const oi = args.indexOf('--out');
  const di = args.indexOf('--date');
  const file = args.find((a, i) => !a.startsWith('--') && i !== oi + 1 && (di < 0 || i !== di + 1));
  if (!file || oi < 0 || !args[oi + 1]) {
    console.error('usage: node scripts/build-report.mjs <codemap.json> --out <dir/report.pdf> [--date "Dec 21, 2026"]');
    process.exit(1);
  }
  // Validate before embedding (same check as build.mjs): nothing outside the schema reaches the page.
  const { readValidCodemapOrExit } = await import('./lib/codemap-input.mjs');
  const codemap = readValidCodemapOrExit(file);
  buildReport({ codemap, outFile: args[oi + 1], date: di >= 0 ? args[di + 1] : undefined })
    .then((o) => {
      console.log(`✓ pdf → ${o.pdf}`);
      console.log(`✓ png → ${o.png}`);
      console.log(`  1 page · density ${o.fit.level + 1}/${o.fit.levels}${o.fit.zoom < 1 ? ` · scaled to ${Math.round(o.fit.zoom * 100)}%` : ''} · ${o.ms} ms`);
    })
    .catch((e) => { console.error('✗ ' + (e && e.stack || e)); process.exit(1); });
}
