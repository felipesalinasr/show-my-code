#!/usr/bin/env node
/*
 * Show My Code — render the explainer video from a codemap.
 *
 *   node scripts/render-video.mjs <codemap.json> --out <dir/video.mp4> [--fps 1-120, default 30]
 *        [--width 1920 --height 1080] [--still <seconds>[,<seconds>…]] [--workers N]
 *
 * "Video as code": templates/video.html builds ONE paused GSAP timeline. Headless
 * Chromium (sandbox on unless SMC_NO_SANDBOX=1, offline, every request aborted) seeks it
 * frame by frame; JPEG frames are piped to ffmpeg (libx264, yuv420p). Frames are rendered
 * by a few pages in parallel and written to ffmpeg strictly in order. Outputs are written
 * symlink-safely (scripts/lib/safe-write.mjs).
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { fontFaceCss } from './lib/fonts.mjs';
import { jsonForHtml } from './lib/html.mjs';
import { launchChromium } from './lib/chromium.mjs';
import { FFMPEG, ffmpegSpawnOptions } from './lib/ffmpeg.mjs';
import { ensureOutDir, writeFileSafe, withTempOutput } from './lib/safe-write.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function readAsset(rel) {
  return fs.readFileSync(path.join(ROOT, rel), 'utf8');
}

// Inline JS/CSS must not be able to close its own <script>/<style> element.
function inlineScript(js, name) {
  if (/<!--/.test(js)) throw new Error(`refusing to inline ${name}: contains "<!--"`);
  return js.replace(/<\/(script)/gi, '<\\/$1');
}
function inlineStyle(css) {
  return css.replace(/<\/(style)/gi, '<\\/$1');
}

function svgDataUri(rel) {
  return 'data:image/svg+xml;base64,' + Buffer.from(readAsset(rel), 'utf8').toString('base64');
}

/** Build the self-contained video page (no external resources). */
export function buildVideoHtml(codemap, { width = 1920, height = 1080 } = {}) {
  if (!codemap || typeof codemap !== 'object' || Array.isArray(codemap)) throw new TypeError('codemap must be an object');
  const template = readAsset('templates/video.html');
  const data = {
    codemap,
    options: {
      width, height,
      brandLockup: svgDataUri('assets/brand/on-dark/horizontal.svg'),
      brandIcon: svgDataUri('assets/brand/on-dark/icon.svg'),   // sidebar footer
    },
  };
  const slots = {
    FONTS: inlineStyle(fontFaceCss()),       // bundled Inter + JetBrains Mono as data: URIs
    THEME_CSS: inlineStyle(readAsset('shared/theme.css')),
    // Shared app components (the same ones the map page uses).
    UI_CSS: inlineStyle(readAsset('shared/ui.css')),
    UI_JS: inlineScript(readAsset('shared/ui.js'), 'ui.js'),
    GSAP: inlineScript(fs.readFileSync(path.join(ROOT, 'node_modules/gsap/dist/gsap.min.js'), 'utf8'), 'gsap.min.js'),
    LAYOUT: inlineScript(readAsset('shared/layout.js'), 'layout.js'),
    RENDER: inlineScript(readAsset('shared/render.js'), 'render.js'),
    DATA: jsonForHtml(data),
  };
  // Single pass so inserted content is never re-scanned for slots.
  return template.replace(/\/\*@@([A-Z_]+)@@\*\//g, (m, key) => {
    if (!(key in slots)) throw new Error(`unknown template slot ${key}`);
    return slots[key];
  });
}

async function openVideoPage(browser, html, { width, height }) {
  const context = await browser.newContext({
    viewport: { width, height },
    deviceScaleFactor: 1,
    offline: true,
    serviceWorkers: 'block',
    acceptDownloads: false,
    javaScriptEnabled: true,
    colorScheme: 'dark',
  });
  await context.route('**/*', (route) => route.abort());
  const page = await context.newPage();
  const problems = [];
  page.on('pageerror', (e) => problems.push('page error: ' + (e && e.message ? e.message : String(e))));
  page.on('dialog', (d) => { problems.push('dialog: ' + d.message()); d.dismiss().catch(() => {}); });
  await page.setContent(html, { waitUntil: 'load', timeout: 30_000 });
  await page.waitForFunction(() => window.SMC && (window.SMC.ready || window.SMC.error), null, { timeout: 30_000 });
  const info = await page.evaluate(() => ({
    error: window.SMC.error, duration: window.SMC.duration, posterTime: window.SMC.posterTime,
    markers: window.SMC.markers || null,
  }));
  if (info.error) throw new Error('video template failed: ' + info.error);
  if (problems.length) throw new Error(problems.join('; '));
  const cdp = await context.newCDPSession(page);
  return { context, page, cdp, info, problems };
}

async function seek(vp, t) {
  await vp.page.evaluate((s) => window.SMC.seek(s), t);
}

async function captureJpeg(vp, quality = 92) {
  const { data } = await vp.cdp.send('Page.captureScreenshot', { format: 'jpeg', quality, optimizeForSpeed: true });
  return Buffer.from(data, 'base64');
}

function checkSize(width, height) {
  for (const [k, v] of [['width', width], ['height', height]]) {
    if (!Number.isInteger(v) || v < 160 || v > 4096) throw new RangeError(`${k} must be an integer 160–4096`);
    if (v % 2) throw new RangeError(`${k} must be even (yuv420p)`);
  }
}

/**
 * Open the video page and hand it to fn(page, info). For tests and tooling.
 */
export async function withVideoPage({ codemap, width = 1920, height = 1080 }, fn) {
  checkSize(width, height);
  const html = buildVideoHtml(codemap, { width, height });
  const browser = await launchChromium();
  try {
    const vp = await openVideoPage(browser, html, { width, height });
    const out = await fn(vp.page, vp.info);
    if (vp.problems.length) throw new Error(vp.problems.join('; '));
    return out;
  } finally {
    await browser.close();
  }
}

/** Write PNG stills at the given times (seconds). Returns [{ time, file }]. */
export async function renderStills({ codemap, outFile, times, width = 1920, height = 1080 }) {
  checkSize(width, height);
  const list = (Array.isArray(times) ? times : [times]).map(Number);
  if (!list.length || list.some((t) => !Number.isFinite(t) || t < 0)) throw new RangeError('times must be numbers ≥ 0');
  const base = outFile.replace(/\.(mp4|png)$/i, '');
  ensureOutDir(path.dirname(path.resolve(base)));
  const html = buildVideoHtml(codemap, { width, height });
  const browser = await launchChromium();
  try {
    const vp = await openVideoPage(browser, html, { width, height });
    const out = [];
    for (const t of list) {
      const time = Math.min(t, vp.info.duration);
      await seek(vp, time);
      const file = list.length === 1 && /\.png$/i.test(outFile) ? outFile : `${base}-${time.toFixed(2)}s.png`;
      writeFileSafe(file, await vp.page.screenshot({ type: 'png' }));
      out.push({ time, file });
    }
    if (vp.problems.length) throw new Error(vp.problems.join('; '));
    return { stills: out, duration: vp.info.duration };
  } finally {
    await browser.close();
  }
}

function spawnFfmpeg({ fps, outFile }) {
  const args = [
    '-hide_banner', '-loglevel', 'error', '-y',
    '-f', 'image2pipe', '-framerate', String(fps), '-c:v', 'mjpeg', '-i', '-',
    '-an',
    // JPEG frames are full-range BT.601; tag and convert to standard BT.709 video.
    '-vf', 'scale=in_range=full:out_range=tv:in_color_matrix=bt601:out_color_matrix=bt709,format=yuv420p',
    '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-crf', '18', '-preset', 'medium',
    '-color_primaries', 'bt709', '-color_trc', 'bt709', '-colorspace', 'bt709', '-color_range', 'tv',
    '-movflags', '+faststart', '-f', 'mp4', path.resolve(outFile),
  ];
  const ff = spawn(FFMPEG, args, ffmpegSpawnOptions({ stdio: ['pipe', 'ignore', 'pipe'] }));
  let stderr = '';
  ff.stderr.on('data', (d) => { stderr = (stderr + d).slice(-4000); });
  const done = new Promise((resolve, reject) => {
    ff.on('error', (e) => reject(new Error(`could not start ffmpeg (${FFMPEG}): ${e.message}`)));
    ff.on('close', (code, sig) => (code === 0 ? resolve() : reject(new Error(`ffmpeg exited with ${code ?? sig}: ${stderr.trim()}`))));
  });
  done.catch(() => {}); // observed via `done` later; avoid unhandled rejection
  ff.stdin.on('error', () => {}); // EPIPE surfaces through `done`
  return { ff, done };
}

function writeChunk(stream, buf, done) {
  return new Promise((resolve, reject) => {
    if (stream.destroyed || !stream.writable) return reject(new Error('ffmpeg input closed'));
    let settled = false;
    const finish = (e) => { if (!settled) { settled = true; e ? reject(e) : resolve(); } };
    done.catch((e) => finish(e));
    if (stream.write(buf)) finish();
    else stream.once('drain', () => finish());
  });
}

/**
 * Render the explainer video.
 * @returns {Promise<{outFile:string, posterFile:string, duration:number, frames:number, ms:number, markers:object}>}  markers: scene start times in seconds (intro, about, numbers, map, flows[], highlights, outro, end)
 */
export async function renderVideo({ codemap, outFile, fps = 30, width = 1920, height = 1080, onProgress, workers } = {}) {
  const started = Date.now();
  if (typeof outFile !== 'string' || !/\.mp4$/i.test(outFile)) throw new TypeError('outFile must end with .mp4');
  if (!Number.isInteger(fps) || fps < 1 || fps > 120) throw new RangeError('fps must be an integer 1–120');
  checkSize(width, height);
  outFile = path.resolve(outFile);
  const posterFile = outFile.replace(/\.mp4$/i, '.jpg');
  ensureOutDir(path.dirname(outFile));

  const html = buildVideoHtml(codemap, { width, height });
  const cpu = (os.availableParallelism ? os.availableParallelism() : os.cpus().length) || 2;
  const nWorkers = Math.max(1, Math.min(workers || Math.min(4, Math.max(1, Math.floor(cpu / 2))), 8));

  let browser = null;
  try {
    browser = await launchChromium();
    const pages = await Promise.all(Array.from({ length: nWorkers }, () => openVideoPage(browser, html, { width, height })));
    const { duration, posterTime } = pages[0].info;
    if (!(duration > 0)) throw new Error('template reported no duration');
    const frames = Math.max(1, Math.round(duration * fps));

    // ffmpeg writes into a private temp folder; the finished file is renamed over outFile
    // (never written through a symlink that may sit there).
    await withTempOutput(outFile, async (partial) => {
      const enc = spawnFfmpeg({ fps, outFile: partial });
      try {
        await encodeFrames({ pages, enc, frames, fps, nWorkers, started, onProgress });
        for (const vp of pages) if (vp.problems.length) throw new Error(vp.problems.join('; '));
        // Poster: the settled outro (full map + project name).
        await seek(pages[0], Math.min(posterTime, (frames - 1) / fps));
        writeFileSafe(posterFile, await captureJpeg(pages[0], 90));
      } catch (err) {
        if (enc.ff.exitCode === null && enc.ff.signalCode === null) enc.ff.kill('SIGKILL');
        await enc.done.catch(() => {});
        throw err;
      }
    });
    return { outFile, posterFile, duration: frames / fps, frames, ms: Date.now() - started, markers: pages[0].info.markers };
  } finally {
    if (browser) await browser.close().catch(() => {});
  }
}

/** Render every frame across the worker pages and feed ffmpeg strictly in order; resolves when ffmpeg is done. */
async function encodeFrames({ pages, enc, frames, fps, nWorkers, started, onProgress }) {
  // Workers render frames i ≡ w (mod n) at most `ahead` frames past the writer;
  // the writer feeds ffmpeg strictly in order.
  const ahead = nWorkers * 6;
  const ready = new Map();      // frame index -> jpeg buffer
  const waiting = new Map();    // frame index -> resolver (writer waiting on it)
  let written = 0;
  let stop = false;
  let tick = null, tickP = null;
  const nextTick = () => tickP || (tickP = new Promise((r) => { tick = r; }));
  const fireTick = () => { if (tick) { const r = tick; tick = null; tickP = null; r(); } };
  const deliver = (i, buf) => {
    const r = waiting.get(i);
    if (r) { waiting.delete(i); r(buf); } else ready.set(i, buf);
  };
  const take = (i) => {
    if (ready.has(i)) { const b = ready.get(i); ready.delete(i); return Promise.resolve(b); }
    return new Promise((r) => waiting.set(i, r));
  };
  let rejectWorkers;
  const workerFailure = new Promise((_, rej) => { rejectWorkers = rej; });
  workerFailure.catch(() => {});
  pages.forEach(async (vp, w) => {
    try {
      for (let i = w; i < frames && !stop; i += nWorkers) {
        while (i >= written + ahead && !stop) await nextTick();
        if (stop) return;
        await seek(vp, i / fps);
        deliver(i, await captureJpeg(vp));
      }
    } catch (e) {
      if (!stop) rejectWorkers(e);
    }
  });

  try {
    for (let i = 0; i < frames; i++) {
      const buf = await Promise.race([take(i), workerFailure]);
      await writeChunk(enc.ff.stdin, buf, enc.done);
      written = i + 1;
      fireTick();
      if (onProgress) onProgress({ frame: written, frames, fraction: written / frames, elapsedMs: Date.now() - started });
    }
  } finally {
    stop = true;
    fireTick();
  }
  enc.ff.stdin.end();
  await enc.done;
}

// ---------------------------------------------------------------- CLI
function parseArgs(argv) {
  const opts = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--help' || a === '-h') opts.help = true;
    else if (a.startsWith('--')) {
      const [k, inline] = a.slice(2).split('=', 2);
      opts[k] = inline !== undefined ? inline : argv[++i];
      if (opts[k] === undefined) throw new Error(`missing value for --${k}`);
    } else opts._.push(a);
  }
  return opts;
}

const USAGE = `Usage: node scripts/render-video.mjs <codemap.json> --out <dir/video.mp4> [--fps 1-120, default 30]
       [--width 1920 --height 1080] [--still <seconds>[,<seconds>…]] [--workers N]`;

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help || opts._.length !== 1) { console.log(USAGE); process.exit(opts.help ? 0 : 2); }
  // Validate before embedding (same check as build.mjs): nothing outside the schema reaches the page.
  const { readValidCodemapOrExit } = await import('./lib/codemap-input.mjs');
  const codemap = readValidCodemapOrExit(opts._[0]);
  const outFile = opts.out || path.join('.show-my-code', 'video.mp4');
  const fps = opts.fps ? Number(opts.fps) : 30;
  const width = opts.width ? Number(opts.width) : 1920;
  const height = opts.height ? Number(opts.height) : 1080;

  if (opts.still !== undefined) {
    const times = String(opts.still).split(',').map((s) => Number(s.trim()));
    const { stills, duration } = await renderStills({ codemap, outFile, times, width, height });
    for (const s of stills) console.log(`still ${s.time.toFixed(2)}s → ${s.file}`);
    console.log(`(video duration ${duration.toFixed(2)}s)`);
    return;
  }

  const tty = process.stderr.isTTY;
  let lastPct = -1;
  const res = await renderVideo({
    codemap, outFile, fps, width, height,
    workers: opts.workers ? Number(opts.workers) : undefined,
    onProgress: ({ frame, frames, elapsedMs }) => {
      const pct = Math.floor((frame / frames) * 100);
      if (tty) process.stderr.write(`\rRendering video  ${frame}/${frames} frames  ${pct}%  ${(elapsedMs / 1000).toFixed(1)}s `);
      else if (pct >= lastPct + 10 || frame === frames) { lastPct = pct; process.stderr.write(`Rendering video ${pct}% (${frame}/${frames})\n`); }
    },
  });
  if (tty) process.stderr.write('\n');
  console.log(`✓ ${res.outFile}  (${res.duration.toFixed(1)}s, ${res.frames} frames, rendered in ${(res.ms / 1000).toFixed(1)}s)`);
  console.log(`✓ poster ${res.posterFile}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main().catch((e) => { process.stderr.write('\n'); console.error('render-video: ' + (e && e.message ? e.message : e)); process.exit(1); });
}
