import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { TRACKS, DEFAULT_MUSIC, resolveMusic, planSync, addMusic, musicCredit } from '../skills/show-my-code/scripts/lib/music.mjs';
import { findOnPath, ffmpegSpawnOptions, hardenExeLookup, resolveFfmpeg, SKILL_DIR } from '../skills/show-my-code/scripts/lib/ffmpeg.mjs';

const run = promisify(execFile);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'); // the repository
const SKILL = path.join(ROOT, 'skills', 'show-my-code'); // the skill folder: scripts, shared, templates, examples

async function probe(file) {
  const { stdout } = await run('ffprobe', ['-v', 'error', '-show_entries', 'stream=codec_type,codec_name,sample_rate,channels:format=duration', '-of', 'json', file]);
  return JSON.parse(stdout);
}

test('bundled tracks exist, are AAC, long enough for a 60s video + sync offset, and are credited', async () => {
  const credits = fs.readFileSync(path.join(SKILL, 'assets', 'music', 'CREDITS.md'), 'utf8');
  assert.ok(Object.keys(TRACKS).includes(DEFAULT_MUSIC));
  for (const [id, t] of Object.entries(TRACKS)) {
    const file = path.join(SKILL, 'assets', 'music', t.file);
    assert.ok(fs.existsSync(file), `${id}: ${t.file} missing`);
    const p = await probe(file);
    assert.equal(p.streams.length, 1, `${id}: exactly one stream`);
    assert.equal(p.streams[0].codec_name, 'aac');
    assert.ok(Number(p.format.duration) >= 68, `${id}: at least 68s long (60s video + up to 8s sync offset)`);
    assert.ok(credits.includes(t.title), `${id}: "${t.title}" credited in CREDITS.md`);
    assert.ok(credits.includes(t.file), `${id}: file listed in CREDITS.md`);
  }
});

test('resolveMusic: moods, off switches, and safe handling of user paths', () => {
  assert.equal(resolveMusic().id, DEFAULT_MUSIC);
  assert.equal(resolveMusic(undefined).id, DEFAULT_MUSIC);
  assert.equal(resolveMusic('CHILL').id, 'chill');
  for (const off of ['none', 'off', false, null]) assert.equal(resolveMusic(off), null);
  assert.equal(musicCredit(resolveMusic('upbeat')), 'Blue Skies · HoliznaCC0 · CC0');
  assert.equal(musicCredit(resolveMusic('demo')), 'Fresh Focus · FreePD.com · CC0');
  assert.equal(resolveMusic('launch').drop, 14.7);

  // URLs and ffmpeg protocol strings must never reach ffmpeg.
  for (const bad of ['https://example.com/a.mp3', 'http://x/a.m4a', 'concat:a.mp3|b.mp3', 'pipe:0', 'file:/etc/passwd', 'data:audio/mp3;base64,AA']) {
    assert.throws(() => resolveMusic(bad), /must be one of/, bad);
  }
  assert.throws(() => resolveMusic('missing-song.mp3'), /not found/);
  assert.throws(() => resolveMusic('README.md', { cwd: ROOT }), /not a known mood/);
  assert.throws(() => resolveMusic('sparkly'), /not a known mood/);

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'smc-music-'));
  fs.mkdirSync(path.join(tmp, 'dir.mp3'));
  assert.throws(() => resolveMusic('dir.mp3', { cwd: tmp }), /not a file/);
  fs.copyFileSync(path.join(SKILL, 'assets', 'music', TRACKS.calm.file), path.join(tmp, 'my song.m4a'));
  const custom = resolveMusic('my song.m4a', { cwd: tmp });
  assert.equal(custom.bundled, false);
  assert.equal(custom.title, 'my song');
  fs.rmSync(tmp, { recursive: true, force: true });
});

test('planSync lands the beat drop on the map reveal, within limits', () => {
  const up = resolveMusic('upbeat');
  const early = planSync(up, { map: 10 });              // drop later than reveal → skip into the track
  assert.ok(early.offset > 0 && early.delay === 0 && early.synced);
  assert.ok(Math.abs(up.drop - early.offset - (10 + 0.55)) < 1e-9);
  const late = planSync(up, { map: 13 });               // reveal later than drop → hold the track back
  assert.ok(late.delay > 0 && late.offset === 0 && late.synced);
  assert.ok(Math.abs(up.drop + late.delay - (13 + 0.55)) < 1e-9);
  assert.equal(planSync(up, { map: 40 }).delay, 3);     // capped
  assert.equal(planSync(up, { map: 40 }).synced, false);
  assert.deepEqual(planSync(resolveMusic('calm'), { map: 10 }), { offset: 0, delay: 0, synced: false });
  assert.deepEqual(planSync(up, null), { offset: 0, delay: 0, synced: false });
});

test('addMusic muxes AAC audio in place and keeps the video stream untouched', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'smc-mux-'));
  const video = path.join(tmp, 'video.mp4');
  await run('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc=duration=4:size=320x180:rate=30',
    '-pix_fmt', 'yuv420p', '-c:v', 'libx264', '-preset', 'ultrafast', video]);
  const before = await probe(video);
  assert.equal(before.streams.length, 1);

  const res = await addMusic({ videoFile: video, music: resolveMusic('upbeat'), duration: 4, markers: { map: 1 } });
  assert.equal(res.title, 'Blue Skies');
  const after = await probe(video);
  const v = after.streams.find((s) => s.codec_type === 'video');
  const a = after.streams.find((s) => s.codec_type === 'audio');
  assert.equal(v.codec_name, 'h264');
  assert.equal(a.codec_name, 'aac');
  assert.equal(a.sample_rate, '48000');
  assert.equal(a.channels, 2);
  assert.ok(Math.abs(Number(after.format.duration) - 4) < 0.15, `duration ${after.format.duration}`);
  assert.deepEqual(fs.readdirSync(tmp).sort(), ['video.mp4'], 'no temp files left behind');

  // A custom (non-bundled) file is loudness-normalized and also works.
  await addMusic({ videoFile: video, music: resolveMusic(path.join(SKILL, 'assets', 'music', TRACKS.calm.file)), duration: 4 });
  assert.equal((await probe(video)).streams.filter((s) => s.codec_type === 'audio').length, 1);
  await assert.rejects(addMusic({ videoFile: path.join(tmp, 'x.mov'), music: resolveMusic('calm'), duration: 4 }), /\.mp4/);
  fs.rmSync(tmp, { recursive: true, force: true });
});

test('addMusic never writes through a symlink: the video, its folder and old temp names are all safe', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'smc-mux-link-'));
  const out = path.join(tmp, 'out');
  const victims = path.join(tmp, 'victims');
  fs.mkdirSync(out);
  fs.mkdirSync(victims);
  const victim = path.join(victims, 'rc.txt');
  fs.writeFileSync(victim, 'keep me\n');
  const video = path.join(out, 'video.mp4');
  await run('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc=duration=2:size=320x180:rate=30',
    '-pix_fmt', 'yuv420p', '-c:v', 'libx264', '-preset', 'ultrafast', video]);
  // A repo could plant a link at the temp name older versions used; it must not be touched or followed.
  fs.symlinkSync(victim, path.join(out, 'video.music.partial.mp4'));
  await addMusic({ videoFile: video, music: resolveMusic('calm'), duration: 2 });
  assert.equal(fs.readFileSync(victim, 'utf8'), 'keep me\n');
  assert.ok(fs.lstatSync(video).isFile());
  assert.equal((await probe(video)).streams.filter((s) => s.codec_type === 'audio').length, 1);
  assert.deepEqual(fs.readdirSync(out).sort(), ['video.mp4', 'video.music.partial.mp4'], 'no temp folders left behind');

  // A symlinked video.mp4 is refused (it would be read through and replaced).
  const linkedVideo = path.join(out, 'linked.mp4');
  fs.symlinkSync(video, linkedVideo);
  await assert.rejects(addMusic({ videoFile: linkedVideo, music: resolveMusic('calm'), duration: 2 }), /not a regular file/);
  assert.ok(fs.lstatSync(linkedVideo).isSymbolicLink());

  // A symlinked output folder is refused.
  fs.copyFileSync(video, path.join(victims, 'video.mp4'));
  const before = fs.readFileSync(path.join(victims, 'video.mp4'));
  const linkedDir = path.join(tmp, '.show-my-code');
  fs.symlinkSync(victims, linkedDir);
  await assert.rejects(addMusic({ videoFile: path.join(linkedDir, 'video.mp4'), music: resolveMusic('calm'), duration: 2 }), /symbolic link/);
  assert.ok(before.equals(fs.readFileSync(path.join(victims, 'video.mp4'))), 'file behind the linked folder untouched');
  assert.deepEqual(fs.readdirSync(victims).sort(), ['rc.txt', 'video.mp4']);
  fs.rmSync(tmp, { recursive: true, force: true });
});

// The scripts run with the (untrusted) repo as the working directory: ffmpeg must never be picked up from there.
test('ffmpeg is resolved from absolute PATH entries only, never from the working directory', { skip: process.platform === 'win32' && 'POSIX file modes' }, async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'smc-ffmpeg-path-'));
  const repo = path.join(tmp, 'repo');
  const bin = path.join(tmp, 'bin');
  const noexec = path.join(tmp, 'noexec');
  for (const d of [repo, path.join(repo, 'tools'), bin, noexec]) fs.mkdirSync(d);
  const fake = (file, mode) => { fs.writeFileSync(file, '#!/bin/sh\nexit 0\n'); fs.chmodSync(file, mode); };
  fake(path.join(repo, 'ffmpeg'), 0o755);           // planted in the repo
  fake(path.join(repo, 'tools', 'ffmpeg'), 0o755);  // planted, reachable via a relative PATH entry
  fake(path.join(noexec, 'ffmpeg'), 0o644);         // not executable
  fake(path.join(bin, 'ffmpeg'), 0o755);            // the real one
  const PATH = ['.', '', 'tools', noexec, bin].join(path.delimiter);
  assert.equal(findOnPath('ffmpeg', { env: { PATH }, platform: process.platform }), path.join(bin, 'ffmpeg'));
  assert.equal(findOnPath('ffmpeg', { env: { PATH: ['.', 'tools', noexec].join(path.delimiter) }, platform: process.platform }), null);
  assert.equal(findOnPath('ffmpeg', { env: {}, platform: process.platform }), null);

  // The module's FFMPEG, imported with the repo as cwd and "." first on PATH.
  const lib = path.join(SKILL, 'scripts', 'lib', 'ffmpeg.mjs');
  const code = `import(${JSON.stringify(pathToFileURL(lib).href)}).then((m) => process.stdout.write(m.FFMPEG))`;
  const env = { ...process.env, PATH: PATH };
  delete env.FFMPEG_PATH;
  const { stdout } = await run(process.execPath, ['-e', code], { cwd: repo, env });
  assert.equal(stdout, path.join(bin, 'ffmpeg'));
  // FFMPEG_PATH is still the explicit override.
  const { stdout: pinned } = await run(process.execPath, ['-e', code], { cwd: repo, env: { ...env, FFMPEG_PATH: '/opt/ffmpeg/bin/ffmpeg' } });
  assert.equal(pinned, '/opt/ffmpeg/bin/ffmpeg');
  fs.rmSync(tmp, { recursive: true, force: true });
});

test('ffmpeg on Windows: relative PATH entries are skipped and only .exe/.com count', () => {
  assert.equal(findOnPath('ffmpeg', { env: { Path: '.;tools;"relative dir"' }, platform: 'win32' }), null);
  assert.equal(findOnPath('ffmpeg', { env: { PATH: 'C:\\no-such-dir-smc', PATHEXT: '.BAT;.CMD' }, platform: 'win32' }), null);
});

test('ffmpeg runs in the skill folder, never in the scanned repo; Windows exe lookup is hardened', async (t) => {
  assert.equal(SKILL_DIR, SKILL);
  const opts = ffmpegSpawnOptions({ maxBuffer: 7, cwd: '/somewhere/else' });
  assert.equal(opts.cwd, SKILL, 'a caller cannot move ffmpeg into another working directory');
  assert.equal(opts.maxBuffer, 7);
  assert.equal(opts.windowsHide, true);

  const win = {};
  hardenExeLookup('win32', win);
  assert.equal(win.NoDefaultCurrentDirectoryInExePath, '1');
  const posix = {};
  hardenExeLookup('linux', posix);
  assert.deepEqual(posix, {});

  // FFMPEG_PATH: a path stays relative to where the command was started (made absolute up front);
  // a bare name is looked up in the absolute PATH entries.
  assert.equal(resolveFfmpeg({ FFMPEG_PATH: 'bin/ffmpeg' }, 'linux'), path.resolve('bin/ffmpeg'));
  assert.equal(resolveFfmpeg({ FFMPEG_PATH: '/opt/ffmpeg/bin/ffmpeg' }, 'linux'), '/opt/ffmpeg/bin/ffmpeg');
  assert.equal(resolveFfmpeg({ FFMPEG_PATH: 'ffmpeg-smc-missing', PATH: '' }, 'linux'), 'ffmpeg-smc-missing');

  if (process.platform === 'win32') return t.skip('POSIX shell script');
  // A fake ffmpeg that prints its working directory, started from a process whose cwd is "the repo".
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'smc-ffmpeg-cwd-'));
  const repo = path.join(tmp, 'repo');
  fs.mkdirSync(repo);
  const fake = path.join(tmp, 'ffmpeg');
  fs.writeFileSync(fake, '#!/bin/sh\npwd -P\n');
  fs.chmodSync(fake, 0o755);
  const lib = pathToFileURL(path.join(SKILL, 'scripts', 'lib', 'ffmpeg.mjs')).href;
  const code = `import(${JSON.stringify(lib)}).then(async (m) => {
    const { execFile } = await import('node:child_process');
    execFile(m.FFMPEG, ['-version'], m.ffmpegSpawnOptions(), (e, out) => { if (e) throw e; process.stdout.write(out.trim()); });
  })`;
  const { stdout } = await run(process.execPath, ['-e', code], { cwd: repo, env: { ...process.env, FFMPEG_PATH: fake } });
  assert.equal(stdout, fs.realpathSync(SKILL));
  fs.rmSync(tmp, { recursive: true, force: true });
});
