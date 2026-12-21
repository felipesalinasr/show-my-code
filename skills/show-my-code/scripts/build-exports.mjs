#!/usr/bin/env node
// Show My Code: export the codebase map as images.
//
//   map.png        dark, 2× (matches the app)
//   map-light.png  light, 2× (for docs and slides)
//   map.svg        dark vector, self-contained (fonts embedded), scales to any size
//
//   import { buildExports } from './build-exports.mjs'
//   await buildExports({ codemap, outDir })   →  { png, pngLight, svg }
//   CLI: node scripts/build-exports.mjs <codemap.json> --out <dir>
//
// Rendered in headless Chromium with its sandbox ON (lib/chromium.mjs; opt-out: SMC_NO_SANDBOX=1) and every network
// request blocked. A nonce CSP (default-src 'none') lets only the page's own inline script and style run.
// Codemap text reaches the DOM only via textContent (shared/render.js) and is escaped by XMLSerializer.
// Files are written symlink-safely (lib/safe-write.mjs).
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
const SCALE = 2; // 2× pixel density

/** The page's Content-Security-Policy: nothing loads or runs except data: fonts/images and the nonced inline code. */
export function exportPageCsp(nonce) {
  return `default-src 'none'; script-src 'nonce-${nonce}'; style-src 'nonce-${nonce}'; img-src data:; font-src data:; ` +
    "base-uri 'none'; form-action 'none'";
}

/** The self-contained page one export is rendered from (exported for tests). */
export function exportPageHtml(codemap, theme, { nonce = crypto.randomBytes(16).toString('base64') } = {}) {
  if (theme !== 'dark' && theme !== 'light') throw new TypeError(`theme must be "dark" or "light" (got ${JSON.stringify(theme)})`);
  const brandSvg = fs.readFileSync(path.join(ROOT, 'assets', 'brand', 'primary', 'icon.svg'));
  const brand = 'data:image/svg+xml;base64,' + brandSvg.toString('base64');
  const themeCss = read('shared/theme.css');
  const layoutJs = read('shared/layout.js');
  const renderJs = read('shared/render.js');
  assertInlineSafe(themeCss, 'shared/theme.css');
  assertInlineSafe(layoutJs, 'shared/layout.js');
  assertInlineSafe(renderJs, 'shared/render.js');
  return `<!doctype html><html><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${exportPageCsp(nonce)}"><style nonce="${nonce}">
${fontFaceCss()}
${themeCss}
html,body{margin:0;background:transparent}
#frame{display:inline-block;box-sizing:border-box;padding:40px 48px 36px;background:var(--smc-panel);
  font-family:var(--smc-font);font-feature-settings:var(--smc-features);color:var(--smc-ink);
  background-image:radial-gradient(circle at 1px 1px, rgba(${theme === 'light' ? '15,16,18,0.07' : '255,255,255,0.045'}) 1px, transparent 0);
  background-size:24px 24px;}
.hd{display:flex;align-items:center;gap:12px;margin-bottom:8px}
.av{width:28px;height:28px;border-radius:7px;background:var(--smc-surface-4);color:var(--smc-ink);display:grid;place-items:center;font:600 14px var(--smc-font)}
.nm{font:600 20px/1.2 var(--smc-font);letter-spacing:-0.4px;font-variation-settings:'opsz' 32}
.tg{font:400 14px/1.4 var(--smc-font);color:var(--smc-ink-subtle);margin-left:2px}
.sep{color:var(--smc-ink-tertiary)}
.ft{display:flex;justify-content:space-between;align-items:center;margin-top:6px;font:500 12px var(--smc-font);color:var(--smc-ink-tertiary)}
.ft img{width:16px;height:16px;vertical-align:-3px;margin-right:6px;border-radius:4px}
svg.map{display:block}
</style></head><body class="${theme === 'light' ? 'smc-light' : ''}">
<div id="frame" class="${theme === 'light' ? 'smc-light' : ''}">
  <div class="hd"><div class="av" id="av"></div><div class="nm" id="nm"></div><div class="sep">·</div><div class="tg" id="tg"></div></div>
  <svg class="map" id="map" xmlns="http://www.w3.org/2000/svg"></svg>
  <div class="ft"><span id="st"></span><span><img src="${brand}" alt="">Made with Show My Code</span></div>
</div>
<script type="application/json" id="data">${jsonForHtml(codemap)}</script>
<script nonce="${nonce}">${layoutJs}</script>
<script nonce="${nonce}">${renderJs}</script>
<script nonce="${nonce}">
(async function () {
  try {
    await document.fonts.load('500 14px Inter'); await document.fonts.load('400 11px "JetBrains Mono"'); await document.fonts.ready;
    var cm = JSON.parse(document.getElementById('data').textContent);
    var p = cm.project || {};
    document.getElementById('nm').textContent = p.name || 'Codebase map';
    document.getElementById('av').textContent = String(p.name || '?').trim().charAt(0).toUpperCase();
    document.getElementById('tg').textContent = p.tagline || 'How it fits together';
    var st = p.stats || {};
    var parts = (cm.nodes || []).length, layers = (cm.layers || []).length;
    var bits = [parts + ' parts', layers + ' layers'];
    if (st.files) bits.push(Number(st.files).toLocaleString('en-US') + ' files');
    if (st.lines) bits.push(Number(st.lines).toLocaleString('en-US') + ' lines');
    document.getElementById('st').textContent = bits.join(' · ');
    var theme = ${JSON.stringify(theme)};
    var L = SMCLayout.layout(cm, { theme: theme });
    var svg = document.getElementById('map');
    var refs = SMCRender.renderMap(svg, cm, L, { edgeLabels: false, theme: theme });
    // Crop to content: lanes + nodes (+ small margin), so the image has no dead space.
    var bb = refs.root.getBBox(), m = 8;
    var vb = [bb.x - m, bb.y - m, bb.width + 2 * m, bb.height + 2 * m];
    svg.setAttribute('viewBox', vb.join(' '));
    var W = Math.min(1500, Math.max(900, vb[2]));
    svg.setAttribute('width', String(Math.round(W)));
    svg.setAttribute('height', String(Math.round(W * vb[3] / vb[2])));
    window.__ready = true;
  } catch (e) { window.__error = String(e && e.stack || e); }
})();
</script></body></html>`;
}

async function renderOne(browser, codemap, theme) {
  const context = await browser.newContext({ viewport: { width: 1700, height: 1200 }, deviceScaleFactor: SCALE, offline: true, javaScriptEnabled: true });
  await context.route('**/*', (r) => r.abort());
  try {
    const page = await context.newPage();
    await page.setContent(exportPageHtml(codemap, theme), { waitUntil: 'load' });
    await page.waitForFunction(() => window.__ready || window.__error, null, { timeout: 30000 });
    const err = await page.evaluate(() => window.__error);
    if (err) throw new Error('map export failed: ' + err);
    const png = await page.locator('#frame').screenshot({ type: 'png', omitBackground: false });
    let svg = null;
    if (theme === 'dark') {
      svg = await page.evaluate(({ css }) => {
        const src = document.getElementById('map');
        const clone = src.cloneNode(true);
        clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
        const vb = clone.getAttribute('viewBox').split(/\s+/).map(Number);
        const style = document.createElementNS('http://www.w3.org/2000/svg', 'style');
        style.textContent = css;
        const bg = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
        bg.setAttribute('x', vb[0]); bg.setAttribute('y', vb[1]); bg.setAttribute('width', vb[2]); bg.setAttribute('height', vb[3]);
        bg.setAttribute('fill', '#0d0e10');
        clone.insertBefore(bg, clone.firstChild);
        clone.insertBefore(style, clone.firstChild);
        return '<?xml version="1.0" encoding="UTF-8"?>\n' + new XMLSerializer().serializeToString(clone);
      }, { css: fontFaceCss() + '\n' + read('shared/theme.css') });
    }
    return { png, svg };
  } finally {
    await context.close();
  }
}

/** Write map.png, map-light.png and map.svg into outDir. */
export async function buildExports({ codemap, outDir, browser: shared } = {}) {
  if (!codemap || typeof codemap !== 'object') throw new TypeError('codemap is required');
  outDir = ensureOutDir(outDir);
  const browser = shared || await launchChromium();
  try {
    const dark = await renderOne(browser, codemap, 'dark');
    const light = await renderOne(browser, codemap, 'light');
    const out = { png: path.join(outDir, 'map.png'), pngLight: path.join(outDir, 'map-light.png'), svg: path.join(outDir, 'map.svg') };
    writeFileSafe(out.png, dark.png);
    writeFileSafe(out.pngLight, light.png);
    writeFileSafe(out.svg, dark.svg);
    return out;
  } finally {
    if (!shared) await browser.close().catch(() => {});
  }
}

// CLI
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const oi = args.indexOf('--out');
  const file = args.find((a, i) => !a.startsWith('--') && (oi < 0 || i !== oi + 1));
  if (!file || oi < 0 || !args[oi + 1]) {
    console.error('usage: node scripts/build-exports.mjs <codemap.json> --out <dir>');
    process.exit(1);
  }
  // Validate before embedding (same check as build.mjs): nothing outside the schema reaches the page.
  const { readValidCodemapOrExit } = await import('./lib/codemap-input.mjs');
  const codemap = readValidCodemapOrExit(file);
  buildExports({ codemap, outDir: args[oi + 1] })
    .then((o) => { for (const [k, v] of Object.entries(o)) console.log(`✓ ${k.padEnd(8)} → ${v}`); })
    .catch((e) => { console.error('✗ ' + (e && e.stack || e)); process.exit(1); });
}
