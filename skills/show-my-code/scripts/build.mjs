#!/usr/bin/env node
// Show My Code — one-command build: validate → map images + one-pager → interactive map → explainer video (+ music).
//
//   node scripts/build.mjs <outDir>            # outDir contains codemap.json (usually <repo>/.show-my-code)
//   node scripts/build.mjs <outDir> --no-video # everything except the video (no ffmpeg needed)
//   node scripts/build.mjs <outDir> --fps 60
//   node scripts/build.mjs <outDir> --music launch  # demo (default) | launch | keynote | tech | upbeat | bright | chill | calm | none | file
//   node scripts/build.mjs <outDir> --no-music
//   node scripts/build.mjs --check             # preflight: node, deps, chromium, ffmpeg
//
// Exit codes: 0 = every planned file was built; 1 = fix the printed errors and run again;
// 2 = the map (index.html) is ready but some planned files are missing; the last lines name them and say why.
//
// Headless Chromium runs with its sandbox ON; SMC_NO_SANDBOX=1 is the explicit opt-out (lib/chromium.mjs).
// Every file in <outDir> is written symlink-safely, and a symlinked <outDir> is refused (lib/safe-write.mjs).
import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { launchChromium } from './lib/chromium.mjs';
import { FFMPEG, ffmpegSpawnOptions } from './lib/ffmpeg.mjs';
import { ensureOutDir, writeFileSafe, readFileNoFollow } from './lib/safe-write.mjs';

const run = promisify(execFile);

function parseArgs(argv) {
  const a = { _: [], video: true, fps: 30, check: false, repo: null, music: undefined };
  for (let i = 0; i < argv.length; i++) {
    const v = argv[i];
    if (v === '--no-video') a.video = false;
    else if (v === '--check') a.check = true;
    else if (v === '--fps') a.fps = Number(argv[++i]);
    else if (v === '--repo') a.repo = argv[++i];
    else if (v === '--music') a.music = argv[++i];
    else if (v === '--no-music') a.music = 'none';
    else if (v === '-h' || v === '--help') a.help = true;
    else a._.push(v);
  }
  return a;
}

/** Start and stop headless Chromium once. → { ok, problem, kind } */
async function checkChromium() {
  try {
    const b = await launchChromium();
    await b.close();
    return { ok: true, problem: null, kind: null };
  } catch (e) {
    return { ok: false, problem: e.message, kind: e.kind || 'other' };
  }
}

/** ffmpeg must run and have the libx264 (video) and aac (music) encoders. → { ok, problem } */
async function checkFfmpeg() {
  const fix = 'macOS: brew install ffmpeg · Linux: apt install ffmpeg';
  try { await run(FFMPEG, ['-version'], ffmpegSpawnOptions()); }
  catch { return { ok: false, problem: `ffmpeg missing (needed for the video) → ${fix}` }; }
  try {
    const { stdout } = await run(FFMPEG, ['-hide_banner', '-encoders'], ffmpegSpawnOptions({ maxBuffer: 1 << 22 }));
    const missing = [];
    if (!/^\s*V\S*\s+libx264\s/m.test(stdout)) missing.push('libx264 (video)');
    if (!/^\s*A\S*\s+aac\s/m.test(stdout)) missing.push('aac (music)');
    if (missing.length) return { ok: false, problem: `ffmpeg has no ${missing.join(' or ')} encoder → install a full ffmpeg build (${fix})` };
  } catch { /* could not list encoders; rendering will report a real problem */ }
  return { ok: true, problem: null };
}

async function preflight() {
  const major = Number(process.versions.node.split('.')[0]);
  const chromium = await checkChromium();
  const ffmpeg = await checkFfmpeg();
  const problems = [];
  if (major < 20) problems.push(`Node.js 20+ required (found ${process.version})`);
  if (chromium.problem) problems.push(chromium.problem);
  if (ffmpeg.problem) problems.push(ffmpeg.problem);
  console.log(`${major >= 20 ? '✓' : '✗'} node ${process.version}`);
  console.log(`${chromium.ok ? '✓' : '✗'} headless chromium`);
  console.log(`${ffmpeg.ok ? '✓' : '✗'} ffmpeg`);
  problems.forEach((p) => console.log('  → ' + p));
  return { ok: problems.length === 0 };
}

async function enrich(codemap, { outDir, repo }) {
  const scanFile = path.join(outDir, 'scan.json');
  if (codemap.project && fs.existsSync(scanFile)) {
    try {
      const scan = JSON.parse(readFileNoFollow(scanFile));
      const langs = (scan.languages || [])
        .filter((l) => l && l.name && l.share >= 0.01)
        .slice(0, 5)
        .map((l) => ({ name: String(l.name), share: Math.round(l.share * 100) / 100 }));
      if (scan.totals && Number.isFinite(scan.totals.files) && langs.length) {
        codemap.project.stats = { files: scan.totals.files, lines: scan.totals.lines, languages: langs };
      }
    } catch (e) {
      console.log(`! could not read scan.json (${e.message}); keeping stats as written`);
    }
  }
  if (!repo || !fs.existsSync(repo) || !Array.isArray(codemap.nodes)) return;
  const { countLines } = await import('./scan.mjs');
  for (const n of codemap.nodes) {
    const files = Array.isArray(n.files) ? n.files.filter((f) => typeof f === 'string' && !path.isAbsolute(f) && !f.split(/[\\/]/).includes('..')) : [];
    if (!files.length) continue;
    // Only measure when the paths really exist here; otherwise we can't know, so leave it.
    if (!files.some((f) => fs.existsSync(path.join(repo, f)))) continue;
    try {
      const counts = await countLines(repo, files);
      const total = Object.values(counts || {}).reduce((s, v) => s + (Number(v) || 0), 0);
      if (total > 0) n.loc = total; else delete n.loc;
    } catch { /* leave as is */ }
  }
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help || (!args.check && !args._[0])) {
    console.log('usage: node scripts/build.mjs <outDir containing codemap.json> [--no-video] [--fps 24|25|30|50|60] [--repo <dir>]\n' +
      '                                          [--music demo|launch|keynote|tech|upbeat|bright|chill|calm|none|<audio file>] [--no-music]\n' +
      '       node scripts/build.mjs --check');
    process.exit(args.help ? 0 : 1);
  }
  if (args.check) {
    const r = await preflight();
    process.exit(r.ok ? 0 : 1);
  }

  // The output folder lives inside a repo we may not trust: it must be a real folder (not a symlink),
  // and every file in it is replaced, never written through (lib/safe-write.mjs).
  let outDir;
  try { outDir = ensureOutDir(args._[0], { create: false }); }
  catch (e) { console.error(`✗ ${e.code === 'ENOENT' ? `${path.resolve(args._[0])} not found. Write codemap.json into it first (see references/codemap-schema.md).` : e.message}`); process.exit(1); }
  const codemapFile = path.join(outDir, 'codemap.json');
  const codemapStat = fs.lstatSync(codemapFile, { throwIfNoEntry: false });
  if (codemapStat && codemapStat.isSymbolicLink()) {
    console.error(`✗ ${codemapFile} is a symbolic link. Refusing to read or replace it; delete it and write codemap.json again.`);
    process.exit(1);
  }
  if (!codemapStat) {
    console.error(`✗ ${codemapFile} not found. Write codemap.json first (see references/codemap-schema.md).`);
    process.exit(1);
  }
  if (![24, 25, 30, 50, 60].includes(args.fps)) {
    console.error('✗ --fps must be one of 24, 25, 30, 50, 60');
    process.exit(1);
  }

  let codemap;
  try { codemap = JSON.parse(readFileNoFollow(codemapFile)); }
  catch (e) { console.error(`✗ codemap.json is not valid JSON: ${e.message}`); process.exit(1); }

  const repo = args.repo ? path.resolve(args.repo) : path.dirname(outDir);

  // Music: resolve early so a bad --music value fails before any rendering.
  const { resolveMusic, addMusic, musicCredit } = await import('./lib/music.mjs');
  let music = null;
  if (args.video) {
    try { music = resolveMusic(args.music); }
    catch (e) { console.error('✗ ' + e.message); process.exit(1); }
  }

  // 0. Fill measured numbers (never trust hand-written ones): stats from scan.json, loc from real line counts.
  await enrich(codemap, { outDir, repo });
  writeFileSafe(codemapFile, JSON.stringify(codemap, null, 2) + '\n');

  // 1. Validate
  const { validateCodemap } = await import('./validate.mjs');
  const { errors, warnings } = validateCodemap(codemap, { repo });
  warnings.forEach((w) => console.log('! ' + w));
  if (errors.length) {
    errors.forEach((e) => console.error('✗ ' + e));
    console.error(`\n✗ codemap.json has ${errors.length} error(s). Fix them and run again.`);
    process.exit(1);
  }
  console.log('✓ codemap.json is valid');

  // 2. Downloads: map images (PNG dark + light, SVG) and the one-pager PDF. One shared,
  //    sandboxed, network-blocked browser for both. Failures here never block the map, but every
  //    planned file that is not made ends the build with exit code 2 and is named (see `missing`).
  const IMAGES = ['map.png', 'map-light.png', 'map.svg'];
  const REPORT = ['report.pdf', 'report.png'];
  const VIDEO = ['video.mp4', 'video.jpg'];
  const missing = [];
  const assets = { png: null, pngLight: null, svg: null, report: null, video: args.video ? 'video.mp4' : null };
  let browser = null;
  let chromiumError = null;
  try {
    browser = await launchChromium();
  } catch (e) {
    chromiumError = e;
    missing.push(...IMAGES, ...REPORT);
    console.log(`! skipped image + report exports: ${e.message}`);
  }
  if (browser) {
    try {
      const t1 = Date.now();
      const { buildExports } = await import('./build-exports.mjs');
      const ex = await buildExports({ codemap, outDir, browser });
      Object.assign(assets, { png: 'map.png', pngLight: 'map-light.png', svg: 'map.svg' });
      console.log(`✓ images → ${path.basename(ex.png)}, ${path.basename(ex.pngLight)}, ${path.basename(ex.svg)} (${Date.now() - t1} ms)`);
    } catch (e) {
      missing.push(...IMAGES);
      console.log(`! map images skipped: ${String(e && e.message).split('\n')[0]}`);
    }
    try {
      const t2 = Date.now();
      const { buildReport } = await import('./build-report.mjs');
      const rep = await buildReport({ codemap, outFile: path.join(outDir, 'report.pdf'), browser });
      assets.report = 'report.pdf';
      console.log(`✓ report → ${rep.pdf} (${Date.now() - t2} ms)`);
    } catch (e) {
      missing.push(...REPORT);
      console.log(`! one-pager skipped: ${String(e && e.message).split('\n')[0]}`);
    } finally {
      await browser.close().catch(() => {});
    }
  }

  // 3. Interactive map (fast). It links every download that exists.
  const t0 = Date.now();
  const { buildMap } = await import('./build-map.mjs');
  const mapFile = path.join(outDir, 'index.html');
  await buildMap({
    codemap, outFile: mapFile, videoFile: 'video.mp4', posterFile: 'video.jpg', assets,
    music: music ? { title: music.title, artist: music.artist === 'FreePD' ? 'FreePD.com' : music.artist, license: music.bundled ? 'CC0' : null } : null,
  });
  console.log(`✓ map    → ${mapFile} (${Date.now() - t0} ms)`);

  // Exit code 2 = the map is ready but planned files are missing; the message names them and says why.
  const stopMissing = () => {
    console.error(`✗ Not generated: ${missing.join(', ')} (the lines above say why).`);
    console.error(`✗ The map is ready: ${mapFile}. Fix the above and re-run.`);
    process.exit(2);
  };

  // Chromium could not start (sandbox, missing browser or libraries...): the images and one-pager are
  // missing, and the video needs Chromium too. Always exit 2, with or without --no-video; for the sandbox
  // the fix is the user's call (allow the sandbox, or opt out with SMC_NO_SANDBOX=1).
  if (chromiumError) {
    console.error(`✗ Skipped the ${args.video ? 'images, one-pager and video' : 'images and one-pager'}: headless Chromium could not start (see above).`);
    if (args.video) missing.push(...VIDEO);
    stopMissing();
  }

  // 4. Explainer video (+ music)
  if (args.video) {
    const ffmpeg = await checkFfmpeg();
    if (!ffmpeg.ok) {
      console.error('✗ ' + ffmpeg.problem);
      console.error('✗ Skipped the video: it needs ffmpeg.');
      missing.push(...VIDEO);
      stopMissing();
    }
    const { renderVideo } = await import('./render-video.mjs');
    const videoFile = path.join(outDir, 'video.mp4');
    let last = -1;
    const res = await renderVideo({
      codemap,
      outFile: videoFile,
      fps: args.fps,
      onProgress: (p) => {
        const pct = Math.floor(p.fraction * 100);
        if (pct >= last + 10 || pct === 100) { last = pct; process.stdout.write(`  rendering video… ${pct}%\n`); }
      },
    });
    console.log(`✓ video  → ${res.outFile} (${res.duration.toFixed(1)}s, ${(res.ms / 1000).toFixed(1)}s to render)`);
    console.log(`✓ poster → ${res.posterFile}`);
    if (music) {
      const m = await addMusic({ videoFile: res.outFile, music, duration: res.duration, markers: res.markers });
      console.log(`✓ music  → ${musicCredit(music)}${m.synced ? ' (beat synced to the map reveal)' : ''}`);
    }
  }
  if (missing.length) stopMissing();
  console.log(`\nOpen: ${mapFile}`);
}

main().catch((e) => {
  console.error('✗ ' + (e && e.stack ? e.stack : e));
  process.exit(1);
});
