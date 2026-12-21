#!/usr/bin/env node
// Show My Code — build the interactive codebase map.
//
//   node scripts/build-map.mjs <codemap.json> --out <dir/index.html> [--video video.mp4] [--poster video.jpg]
//                              [--png map.png] [--png-light map-light.png] [--svg map.svg] [--report report.pdf]
//                              [--music-title T --music-artist A --music-license L]
//
// Produces ONE self-contained HTML file: bundled fonts (as data: URIs), theme.css, the shared
// UI kit (ui.css + ui.js), layout.js, render.js and the template's own CSS/JS are inlined; codemap data is
// embedded as escaped JSON. No network requests, no CDNs. A hash-based CSP only lets the
// exact inline script/style we ship run, so even if data escaping ever failed,
// injected markup could not execute. The file is written symlink-safely (lib/safe-write.mjs).
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { fontFaceCss } from './lib/fonts.mjs';
import { jsonForHtml, assertInlineSafe } from './lib/html.mjs';
import { writeFileSafe } from './lib/safe-write.mjs';

export { jsonForHtml };

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const TEMPLATE = path.join(ROOT, 'templates', 'map.html');
const SHARED = path.join(ROOT, 'shared');
const BRAND_ICON = path.join(ROOT, 'assets', 'brand', 'primary', 'icon.svg');

function escapeHtml(s) {
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** Video/poster must be plain relative paths that sit next to (or below/above) the HTML. */
function relUrl(p, name) {
  if (typeof p !== 'string' || !p.trim()) throw new Error(`${name} must be a non-empty relative path`);
  const s = p.trim();
  if (/^[a-z][a-z0-9+.-]*:/i.test(s) || s.startsWith('/') || s.startsWith('\\') || s.includes('\\')) {
    throw new Error(`${name} must be a relative path next to the HTML file (got "${p}")`);
  }
  // Encode each segment so '#', '?', spaces etc. stay part of the file name.
  return s.split('/').map((seg) => (seg === '.' || seg === '..' ? seg : encodeURIComponent(seg))).join('/');
}

function sha256(text) {
  return `'sha256-${crypto.createHash('sha256').update(text, 'utf8').digest('base64')}'`;
}

function brandIconDataUri() {
  return 'data:image/svg+xml;base64,' + fs.readFileSync(BRAND_ICON).toString('base64');
}

/** Optional music credit for the explainer ({ title, artist, license }); plain, short strings only. */
function musicCredit(m) {
  if (!m || typeof m !== 'object' || Array.isArray(m)) return null;
  const pick = (v) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, 80) : '');
  const out = { title: pick(m.title), artist: pick(m.artist), license: pick(m.license) };
  return out.title ? out : null;
}

/** Export links for the Export menu: plain relative paths next to the page; missing → "Not generated". */
const ASSET_KEYS = ['png', 'pngLight', 'svg', 'report', 'video'];
function exportAssets(assets) {
  if (assets == null) return {};
  if (typeof assets !== 'object' || Array.isArray(assets)) throw new Error('assets must be an object like { png, pngLight, svg, report, video }');
  const out = {};
  for (const k of Object.keys(assets)) {
    if (!ASSET_KEYS.includes(k)) throw new Error(`assets.${k} is not a known export (${ASSET_KEYS.join(', ')})`);
    if (assets[k] != null && assets[k] !== '') out[k] = relUrl(assets[k], `assets.${k}`);
  }
  return out;
}

function sanityCheck(codemap) {
  if (!codemap || typeof codemap !== 'object' || Array.isArray(codemap)) throw new Error('codemap must be an object');
  if (!Array.isArray(codemap.nodes) || codemap.nodes.length === 0) throw new Error('codemap.nodes must be a non-empty array');
  if (!Array.isArray(codemap.layers) || codemap.layers.length === 0) throw new Error('codemap.layers must be a non-empty array');
}

/**
 * Build the self-contained map page.
 * @returns {{ outFile: string, bytes: number, csp: string }}
 */
export async function buildMap({ codemap, outFile, videoFile = 'video.mp4', posterFile = 'video.jpg', music = null, assets = null }) {
  sanityCheck(codemap);
  if (!outFile) throw new Error('outFile is required');

  const template = fs.readFileSync(TEMPLATE, 'utf8');
  const themeCss = fs.readFileSync(path.join(SHARED, 'theme.css'), 'utf8');
  const layoutJs = fs.readFileSync(path.join(SHARED, 'layout.js'), 'utf8');
  const renderJs = fs.readFileSync(path.join(SHARED, 'render.js'), 'utf8');
  const uiCss = fs.readFileSync(path.join(SHARED, 'ui.css'), 'utf8');
  const uiJs = fs.readFileSync(path.join(SHARED, 'ui.js'), 'utf8');
  for (const [code, what] of [[themeCss, 'shared/theme.css'], [uiCss, 'shared/ui.css'], [layoutJs, 'shared/layout.js'],
    [renderJs, 'shared/render.js'], [uiJs, 'shared/ui.js']]) {
    assertInlineSafe(code, what);
  }

  const name = (codemap.project && codemap.project.name) || 'Codebase';
  const icon = brandIconDataUri();
  const links = exportAssets(assets);
  const config = {
    video: links.video || relUrl(videoFile, 'videoFile'),
    poster: posterFile ? relUrl(posterFile, 'posterFile') : null,
    music: musicCredit(music),
    assets: { png: links.png || null, pngLight: links.pngLight || null, svg: links.svg || null, report: links.report || null },
    brandIcon: icon,
  };

  const cspToken = `__SMC_CSP_${crypto.randomBytes(8).toString('hex')}__`;
  const values = {
    CSP: cspToken,
    TITLE: escapeHtml(`${name} · Codebase map`),
    FAVICON: icon,
    FONTS_CSS: fontFaceCss(),
    THEME_CSS: themeCss,
    UI_CSS: uiCss,
    SHARED_JS: `${layoutJs}\n${renderJs}\n${uiJs}`,
    DATA_JSON: jsonForHtml(codemap),
    CONFIG_JSON: jsonForHtml(config),
  };

  // Single pass: inserted values are never re-scanned for placeholders.
  let html = template.replace(/\/\*\{\{([A-Z_]+)\}\}\*\/|\{\{([A-Z_]+)\}\}/g, (m, a, b) => {
    const key = a || b;
    if (!(key in values)) throw new Error(`templates/map.html: unknown placeholder ${m}`);
    return values[key];
  });

  // Hash every executable inline script and every inline style block for the CSP.
  const scriptHashes = [];
  const styleHashes = [];
  html.replace(/<script(\s[^>]*)?>([\s\S]*?)<\/script>/gi, (m, attrs = '', body) => {
    if (/type\s*=\s*["']?application\/json/i.test(attrs)) return m;
    if (/\ssrc\s*=/i.test(attrs)) throw new Error('external <script src> is not allowed');
    scriptHashes.push(sha256(body));
    return m;
  });
  html.replace(/<style(\s[^>]*)?>([\s\S]*?)<\/style>/gi, (m, attrs, body) => {
    styleHashes.push(sha256(body));
    return m;
  });

  const csp = [
    "default-src 'none'",
    `script-src ${scriptHashes.join(' ')}`,
    `style-src ${styleHashes.join(' ')}`,
    "img-src 'self' data:",
    "font-src data:",
    "media-src 'self'",
    "base-uri 'none'",
    "form-action 'none'",
  ].join('; ');
  const at = html.indexOf(cspToken);
  if (at < 0) throw new Error('templates/map.html is missing the CSP placeholder');
  html = html.slice(0, at) + csp + html.slice(at + cspToken.length);

  return { outFile: writeFileSafe(outFile, html), bytes: Buffer.byteLength(html), csp };
}

// ---------------------------------------------------------------- CLI
function parseArgs(argv) {
  const a = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const v = argv[i];
    if (v === '--out' || v === '-o') a.out = argv[++i];
    else if (v === '--video') a.video = argv[++i];
    else if (v === '--poster') a.poster = argv[++i];
    else if (v === '--png') a.png = argv[++i];
    else if (v === '--png-light') a.pngLight = argv[++i];
    else if (v === '--svg') a.svg = argv[++i];
    else if (v === '--report') a.report = argv[++i];
    else if (v === '--music-title') a.musicTitle = argv[++i];
    else if (v === '--music-artist') a.musicArtist = argv[++i];
    else if (v === '--music-license') a.musicLicense = argv[++i];
    else if (v === '-h' || v === '--help') a.help = true;
    else a._.push(v);
  }
  return a;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help || !args._[0]) {
    console.log('usage: node scripts/build-map.mjs <codemap.json> --out <dir/index.html> [--video video.mp4] [--poster video.jpg]\n' +
      '                                  [--png map.png] [--png-light map-light.png] [--svg map.svg] [--report report.pdf]\n' +
      '                                  [--music-title T --music-artist A --music-license L]');
    process.exit(args.help ? 0 : 1);
  }
  const src = path.resolve(args._[0]);
  // Validate before embedding (same check as build.mjs): nothing outside the schema reaches the page.
  const { readValidCodemapOrExit } = await import('./lib/codemap-input.mjs');
  const codemap = readValidCodemapOrExit(src);
  const outFile = path.resolve(args.out || path.join(path.dirname(src), 'index.html'));
  try {
    const r = await buildMap({
      codemap,
      outFile,
      videoFile: args.video || 'video.mp4',
      posterFile: args.poster || 'video.jpg',
      music: args.musicTitle ? { title: args.musicTitle, artist: args.musicArtist, license: args.musicLicense } : null,
      assets: { png: args.png, pngLight: args.pngLight, svg: args.svg, report: args.report },
    });
    console.log(`✓ map → ${r.outFile} (${(r.bytes / 1024).toFixed(0)} KB)`);
  } catch (e) {
    console.error(`✗ ${e.message}`);
    process.exit(1);
  }
}

const invoked = process.argv[1] && (() => {
  try { return pathToFileURL(fs.realpathSync(process.argv[1])).href === import.meta.url; } catch { return false; }
})();
if (invoked) main();
