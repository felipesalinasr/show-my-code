// Output safety: a repo can ship <repo>/.show-my-code (or files in it) as symlinks. Nothing we write
// may ever land outside the output folder. Run: node --test test/safe-write.test.mjs
import { test, describe, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { ensureOutDir, writeFileSafe, withTempOutput, readFileNoFollow, UnsafePathError } from '../skills/show-my-code/scripts/lib/safe-write.mjs';
import { buildMap } from '../skills/show-my-code/scripts/build-map.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'); // the repository
const SKILL = path.join(ROOT, 'skills', 'show-my-code'); // the skill folder: scripts, shared, templates, examples
const SAMPLE = JSON.parse(fs.readFileSync(path.join(SKILL, 'examples', 'snapnote.codemap.json'), 'utf8'));
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'smc-safe-write-'));
after(() => fs.rmSync(TMP, { recursive: true, force: true }));

const hasFfmpeg = spawnSync('ffmpeg', ['-version']).status === 0;
let n = 0;

/** A fresh scratch area: <root>/repo/.show-my-code (real folder) and <root>/victims/ outside it. */
function setup() {
  const root = path.join(TMP, `case-${++n}`);
  const repo = path.join(root, 'repo');
  const out = path.join(repo, '.show-my-code');
  const victims = path.join(root, 'victims');
  fs.mkdirSync(out, { recursive: true });
  fs.mkdirSync(victims, { recursive: true });
  const victim = (name, text = `original ${name}\n`) => { const f = path.join(victims, name); fs.writeFileSync(f, text); return f; };
  return { root, repo, out, victims, victim };
}

describe('lib/safe-write', () => {
  test('writeFileSafe replaces a symlinked output file instead of writing through it', () => {
    const { out, victim } = setup();
    const target = victim('bashrc');
    fs.symlinkSync(target, path.join(out, 'scan.json'));
    const written = writeFileSafe(path.join(out, 'scan.json'), '{"evil":"$(touch PWNED)"}\n');
    assert.equal(written, path.join(out, 'scan.json'));
    assert.equal(fs.readFileSync(target, 'utf8'), 'original bashrc\n', 'symlink target untouched');
    assert.ok(fs.lstatSync(written).isFile(), 'the link itself was replaced by a regular file');
    assert.equal(fs.readFileSync(written, 'utf8'), '{"evil":"$(touch PWNED)"}\n');
    assert.deepEqual(fs.readdirSync(out), ['scan.json'], 'no temp files left behind');
  });

  test('writeFileSafe does not create the target of a dangling symlink', () => {
    const { out, victims } = setup();
    const target = path.join(victims, 'created-by-attacker-link');
    fs.symlinkSync(target, path.join(out, 'index.html'));
    writeFileSafe(path.join(out, 'index.html'), '<!doctype html>');
    assert.equal(fs.existsSync(target), false, 'dangling link target was not created');
    assert.equal(fs.readFileSync(path.join(out, 'index.html'), 'utf8'), '<!doctype html>');
  });

  test('a symlinked output folder is refused for every helper; nothing lands behind it', async () => {
    const { repo, victims, victim } = setup();
    victim('keep.txt');
    const linked = path.join(repo, 'linked-out');
    fs.symlinkSync(victims, linked);
    assert.throws(() => ensureOutDir(linked), UnsafePathError);
    assert.throws(() => ensureOutDir(linked, { create: false }), /symbolic link/);
    assert.throws(() => writeFileSafe(path.join(linked, 'index.html'), 'x'), /symbolic link/);
    let ran = false;
    await assert.rejects(withTempOutput(path.join(linked, 'video.mp4'), () => { ran = true; }), /symbolic link/);
    assert.equal(ran, false, 'the writer never ran');
    assert.deepEqual(fs.readdirSync(victims), ['keep.txt']);
  });

  test('ensureOutDir creates missing folders, refuses files, and reports a missing folder when asked not to create', () => {
    const { root } = setup();
    const fresh = path.join(root, 'a', 'b', '.show-my-code');
    assert.equal(ensureOutDir(fresh), fresh);
    assert.ok(fs.lstatSync(fresh).isDirectory());
    const file = path.join(root, 'not-a-dir');
    fs.writeFileSync(file, 'x');
    assert.throws(() => ensureOutDir(file), /not a folder/);
    assert.throws(() => ensureOutDir(path.join(root, 'missing'), { create: false }), (e) => e.code === 'ENOENT');
  });

  test('an output path that is a folder is refused, not replaced', async () => {
    const { out } = setup();
    fs.mkdirSync(path.join(out, 'map.png'));
    assert.throws(() => writeFileSafe(path.join(out, 'map.png'), 'x'), /is a folder/);
    await assert.rejects(withTempOutput(path.join(out, 'map.png'), (tmp) => fs.writeFileSync(tmp, 'x')), /is a folder/);
    assert.ok(fs.lstatSync(path.join(out, 'map.png')).isDirectory());
  });

  test('withTempOutput: the writer gets a fresh private path; the result replaces a symlink; temp folder removed', async () => {
    const { out, victim } = setup();
    const target = victim('video-target');
    fs.symlinkSync(target, path.join(out, 'video.mp4'));
    const seen = await withTempOutput(path.join(out, 'video.mp4'), (tmp) => {
      assert.equal(path.basename(tmp), 'video.mp4', 'same file name, so tools can detect the format');
      assert.notEqual(path.dirname(tmp), out, 'inside a private temp folder');
      assert.equal(path.dirname(path.dirname(tmp)), out, 'on the same file system as the output');
      assert.equal(fs.existsSync(tmp), false, 'nothing exists there yet');
      fs.writeFileSync(tmp, 'mp4 bytes');
      return 'done';
    });
    assert.equal(seen, 'done');
    assert.equal(fs.readFileSync(target, 'utf8'), 'original video-target\n');
    assert.ok(fs.lstatSync(path.join(out, 'video.mp4')).isFile());
    assert.equal(fs.readFileSync(path.join(out, 'video.mp4'), 'utf8'), 'mp4 bytes');
    assert.deepEqual(fs.readdirSync(out), ['video.mp4']);
  });

  test('withTempOutput: a failing writer leaves the old file and no temp folder', async () => {
    const { out } = setup();
    fs.writeFileSync(path.join(out, 'video.mp4'), 'old');
    await assert.rejects(withTempOutput(path.join(out, 'video.mp4'), (tmp) => { fs.writeFileSync(tmp, 'half'); throw new Error('boom'); }), /boom/);
    await assert.rejects(withTempOutput(path.join(out, 'video.mp4'), () => {}), /not produced/);
    assert.equal(fs.readFileSync(path.join(out, 'video.mp4'), 'utf8'), 'old');
    assert.deepEqual(fs.readdirSync(out), ['video.mp4']);
  });

  test('readFileNoFollow refuses symlinks and reads regular files', () => {
    const { out, victim } = setup();
    fs.symlinkSync(victim('secret.json', '{"token":"x"}'), path.join(out, 'scan.json'));
    assert.throws(() => readFileNoFollow(path.join(out, 'scan.json')), /symbolic link/);
    fs.writeFileSync(path.join(out, 'codemap.json'), '{}');
    assert.equal(readFileNoFollow(path.join(out, 'codemap.json')), '{}');
  });
});

describe('builders write through the safe helpers', () => {
  test('buildMap replaces a symlinked index.html and refuses a symlinked output folder', async () => {
    const { repo, out, victims, victim } = setup();
    const target = victim('zshrc');
    fs.symlinkSync(target, path.join(out, 'index.html'));
    const r = await buildMap({ codemap: SAMPLE, outFile: path.join(out, 'index.html') });
    assert.equal(fs.readFileSync(target, 'utf8'), 'original zshrc\n');
    assert.ok(fs.lstatSync(r.outFile).isFile());
    assert.match(fs.readFileSync(r.outFile, 'utf8'), /^<!doctype html>/i);

    const linked = path.join(repo, 'other-out');
    fs.symlinkSync(victims, linked);
    await assert.rejects(buildMap({ codemap: SAMPLE, outFile: path.join(linked, 'index.html') }), /symbolic link/);
    assert.deepEqual(fs.readdirSync(victims), ['zshrc']);
  });

  test('build.mjs refuses a symlinked .show-my-code folder before writing anything', () => {
    const { repo, victims, victim } = setup();
    fs.rmSync(path.join(repo, '.show-my-code'), { recursive: true });
    victim('codemap.json', JSON.stringify(SAMPLE));
    fs.symlinkSync(victims, path.join(repo, '.show-my-code'));
    const r = spawnSync(process.execPath, [path.join(SKILL, 'scripts', 'build.mjs'), path.join(repo, '.show-my-code'), '--no-video'],
      { encoding: 'utf8', timeout: 60_000 });
    assert.equal(r.status, 1, r.stdout + r.stderr);
    assert.match(r.stderr, /symbolic link/);
    assert.deepEqual(fs.readdirSync(victims), ['codemap.json'], 'nothing written behind the link');
    assert.equal(fs.readFileSync(path.join(victims, 'codemap.json'), 'utf8'), JSON.stringify(SAMPLE), 'codemap not rewritten');
  });

  test('build.mjs refuses a symlinked codemap.json', () => {
    const { out, victim } = setup();
    const target = victim('codemap.json', JSON.stringify(SAMPLE));
    fs.symlinkSync(target, path.join(out, 'codemap.json'));
    const r = spawnSync(process.execPath, [path.join(SKILL, 'scripts', 'build.mjs'), out, '--no-video'], { encoding: 'utf8', timeout: 60_000 });
    assert.equal(r.status, 1, r.stdout + r.stderr);
    assert.match(r.stderr, /codemap\.json is a symbolic link/);
    assert.equal(fs.readFileSync(target, 'utf8'), JSON.stringify(SAMPLE));
    assert.deepEqual(fs.readdirSync(out), ['codemap.json']);
  });

  test('build.mjs (--no-video) replaces symlinked outputs and never touches their targets', { timeout: 120_000 }, () => {
    const { out, victim } = setup();
    fs.writeFileSync(path.join(out, 'codemap.json'), JSON.stringify(SAMPLE, null, 2));
    const names = ['index.html', 'map.png', 'map-light.png', 'map.svg', 'report.pdf', 'report.png'];
    const targets = names.map((f) => { const t = victim(`${f}.target`); fs.symlinkSync(t, path.join(out, f)); return t; });
    // scan.json pointing outside is not read (and stays a link: build never writes scan.json).
    fs.symlinkSync(victim('outside.json', JSON.stringify({ totals: { files: 999999, lines: 1 }, languages: [{ name: 'Leak', share: 1 }] })), path.join(out, 'scan.json'));
    const r = spawnSync(process.execPath, [path.join(SKILL, 'scripts', 'build.mjs'), out, '--no-video'], { encoding: 'utf8', timeout: 110_000 });
    assert.ok(r.status === 0 || r.status === 2, `build exit ${r.status}: ${r.stdout}${r.stderr}`);
    names.forEach((f, i) => assert.equal(fs.readFileSync(targets[i], 'utf8'), `original ${f}.target\n`, `${f}: symlink target untouched`));
    assert.ok(fs.lstatSync(path.join(out, 'index.html')).isFile(), 'index.html is a regular file now');
    assert.match(r.stdout, /could not read scan\.json \(refusing to read .*symbolic link/);
    const codemap = JSON.parse(fs.readFileSync(path.join(out, 'codemap.json'), 'utf8'));
    assert.notEqual(codemap.project.stats && codemap.project.stats.files, 999999, 'stats were not taken from the linked file');
    assert.ok(!fs.readdirSync(out).some((f) => f.startsWith('.')), `no temp files left behind: ${fs.readdirSync(out).join(', ')}`);
  });

  test('renderVideo and renderStills replace symlinked video.mp4 / video.jpg / stills', { timeout: 180_000, skip: !hasFfmpeg && 'ffmpeg not installed' }, async () => {
    const { renderVideo, renderStills } = await import('../skills/show-my-code/scripts/render-video.mjs');
    const { out, victim } = setup();
    const names = ['video.mp4', 'video.jpg', 'video.mp4.partial', 'still.png'];
    const targets = names.map((f) => { const t = victim(`${f}.target`); fs.symlinkSync(t, path.join(out, f)); return t; });
    const res = await renderVideo({ codemap: SAMPLE, outFile: path.join(out, 'video.mp4'), fps: 1, width: 320, height: 180 });
    await renderStills({ codemap: SAMPLE, outFile: path.join(out, 'still.png'), times: [5], width: 320, height: 180 });
    names.forEach((f, i) => assert.equal(fs.readFileSync(targets[i], 'utf8'), `original ${f}.target\n`, `${f}: symlink target untouched`));
    for (const f of [res.outFile, res.posterFile, path.join(out, 'still.png')]) assert.ok(fs.lstatSync(f).isFile(), `${path.basename(f)} is a regular file`);
    assert.deepEqual([...fs.readFileSync(res.posterFile).subarray(0, 3)], [0xff, 0xd8, 0xff], 'poster is a JPEG');
    assert.ok(!fs.readdirSync(out).some((f) => f.startsWith('.')), `no temp files left behind: ${fs.readdirSync(out).join(', ')}`);
  });
});
