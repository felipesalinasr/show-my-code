// The repository layout: skills/show-my-code holds the skill and only what it needs at runtime
// (that folder is what `npx skills add`, `gh skill install` and install.sh copy to users), and the
// rest of the repository (tests, docs, tools, the brand kit) stays outside it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { checkLinks } from '../tools/check-links.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'); // the repository
const SKILL = path.join(ROOT, 'skills', 'show-my-code'); // the skill folder
const readJson = (f) => JSON.parse(fs.readFileSync(f, 'utf8'));

function walk(dir, skip = new Set(['node_modules'])) {
  const out = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) { if (!skip.has(e.name)) out.push(...walk(p, skip)); } else out.push(p);
  }
  return out;
}

test('skills/ holds one skill whose SKILL.md name matches its folder name', () => {
  const dirs = fs.readdirSync(path.join(ROOT, 'skills'), { withFileTypes: true }).filter((e) => !e.name.startsWith('.'));
  assert.deepEqual(dirs.map((e) => e.name), ['show-my-code']);
  const md = fs.readFileSync(path.join(SKILL, 'SKILL.md'), 'utf8');
  const front = /^---\n([\s\S]*?)\n---\n/.exec(md);
  assert.ok(front, 'SKILL.md starts with YAML frontmatter');
  assert.match(front[1], /^name: show-my-code$/m);
  assert.match(front[1], /^description: \S/m);
  assert.ok(!fs.existsSync(path.join(ROOT, 'SKILL.md')), 'no SKILL.md at the repository root (installers would copy the whole repo)');
});

test('the skill folder holds only runtime files', () => {
  const allowed = new Set(['SKILL.md', 'install.sh', 'package.json', 'package-lock.json', 'LICENSE', 'THIRD_PARTY_NOTICES.md',
    'scripts', 'shared', 'templates', 'references', 'examples', 'assets', 'node_modules', '.DS_Store']);
  const extra = fs.readdirSync(SKILL).filter((n) => !allowed.has(n));
  assert.deepEqual(extra, [], 'move anything that is not needed at runtime out of skills/show-my-code');
  for (const d of ['scripts', 'shared', 'templates', 'references', 'examples', 'assets/brand']) {
    assert.ok(fs.statSync(path.join(SKILL, d)).isDirectory(), d);
  }
  const files = walk(SKILL).map((f) => path.relative(SKILL, f).split(path.sep).join('/'));
  const bad = files.filter((f) => /(^|\/)(\.env[^/]*|[^/]+\.pem|[^/]+\.key|[^/]+\.png|[^/]+\.test\.mjs)$/.test(f) || /(^|\/)(test|docs|tools|\.github|dev)\//.test(f));
  assert.deepEqual(bad, [], 'no tests, docs, tools, CI files, brand PNGs or secret-looking files in the skill');
  assert.ok(fs.statSync(path.join(SKILL, 'install.sh')).mode & 0o100, 'install.sh is executable');
});

test('the skill carries the same LICENSE and THIRD_PARTY_NOTICES.md as the repository', () => {
  for (const f of ['LICENSE', 'THIRD_PARTY_NOTICES.md']) {
    assert.equal(fs.readFileSync(path.join(SKILL, f), 'utf8'), fs.readFileSync(path.join(ROOT, f), 'utf8'), `${f} copies differ`);
  }
});

test('every brand file the scripts read ships in assets/brand and matches the brand kit', () => {
  const used = new Set();
  for (const f of walk(path.join(SKILL, 'scripts'))) {
    const js = fs.readFileSync(f, 'utf8');
    for (const m of js.matchAll(/'assets\/brand\/([^']+)'/g)) used.add(m[1]);
    for (const m of js.matchAll(/'assets', 'brand', ((?:'[^']+'(?:, )?)+)\)/g)) used.add(m[1].split(', ').map((s) => s.slice(1, -1)).join('/'));
    assert.ok(!/['"]brand\//.test(js) && !/\(ROOT, 'brand'/.test(js), `${path.relative(ROOT, f)} reads brand/ (use assets/brand/)`);
  }
  assert.ok(used.size >= 3, `found the brand files the scripts read: ${[...used].join(', ')}`);
  const shipped = walk(path.join(SKILL, 'assets', 'brand')).map((f) => path.relative(path.join(SKILL, 'assets', 'brand'), f).split(path.sep).join('/'));
  assert.deepEqual(shipped.filter((f) => f !== '.DS_Store').sort(), [...used].sort(), 'assets/brand holds exactly the files the scripts read');
  for (const f of used) {
    assert.ok(fs.readFileSync(path.join(SKILL, 'assets', 'brand', f)).equals(fs.readFileSync(path.join(ROOT, 'brand', f))), `${f} matches brand/${f}`);
  }
});

test('runtime dependencies are pinned in the skill; the root package.json is dev-only', () => {
  const root = readJson(path.join(ROOT, 'package.json'));
  assert.equal(root.private, true);
  for (const k of ['dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies']) assert.equal(root[k], undefined, `root ${k}`);
  assert.match(root.scripts.test, /node --test test\/\*\.test\.mjs/);
  assert.match(root.scripts.setup, /skills\/show-my-code\/install\.sh --here/);

  const pkg = readJson(path.join(SKILL, 'package.json'));
  const lock = readJson(path.join(SKILL, 'package-lock.json'));
  assert.deepEqual(Object.keys(pkg.dependencies).sort(), ['gsap', 'playwright']);
  for (const [name, version] of Object.entries(pkg.dependencies)) {
    assert.match(version, /^\d+\.\d+\.\d+$/, `${name} is pinned to an exact version`);
    assert.equal(lock.packages[`node_modules/${name}`].version, version, `${name} matches package-lock.json`);
  }
  assert.deepEqual(lock.packages[''].dependencies, pkg.dependencies);
});

test('tests start Chromium through the skill\'s launcher, never by importing playwright', () => {
  for (const f of fs.readdirSync(path.join(ROOT, 'test')).filter((n) => n.endsWith('.mjs'))) {
    const js = fs.readFileSync(path.join(ROOT, 'test', f), 'utf8');
    assert.ok(!/from\s+['"]playwright(-core)?['"]|import\(\s*['"]playwright(-core)?['"]\s*\)/.test(js), `${f} imports playwright directly`);
  }
});

test('every relative link and image in the Markdown files resolves', () => {
  const problems = checkLinks(ROOT);
  assert.deepEqual(problems.map((p) => `${p.file}: ${p.link} (${p.problem})`), []);
});

test('the link checker reports missing files and anchors', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'smc-links-'));
  try {
    fs.writeFileSync(path.join(dir, 'a.md'), '# Title\n\n## Two words\n\n[ok](#two-words) [ok2](b.md#b) [bad](missing.md) ![img](x.png) [anchor](#nope)\n\n```\n[ignored](nowhere.md)\n```\n');
    fs.writeFileSync(path.join(dir, 'b.md'), '# B\n');
    const problems = checkLinks(fs.realpathSync(dir)).map((p) => p.link).sort();
    assert.deepEqual(problems, ['#nope', 'missing.md', 'x.png']);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('the top-level install.sh forwards to the skill\'s installer, which recognizes the repository', () => {
  const wrapper = fs.readFileSync(path.join(ROOT, 'install.sh'), 'utf8');
  const inner = fs.readFileSync(path.join(SKILL, 'install.sh'), 'utf8');
  const marker = /^REPO_MARKER="([^"]+)"$/m.exec(inner);
  assert.ok(marker, 'skills/show-my-code/install.sh defines REPO_MARKER');
  assert.equal(wrapper.split('\n')[1], `# ${marker[1]}`, 'line 2 of install.sh is the marker the skill installer looks for');
  assert.match(wrapper, /exec bash "\$skill_installer" "\$@"/);
  assert.ok(fs.statSync(path.join(ROOT, 'install.sh')).mode & 0o100, 'install.sh is executable');
  const help = spawnSync('bash', [path.join(ROOT, 'install.sh'), '--help'], { encoding: 'utf8' });
  assert.equal(help.status, 0, help.stderr);
  assert.match(help.stdout, /skills\/show-my-code/);
  assert.match(help.stdout, /--here/);
  const bad = spawnSync('bash', [path.join(ROOT, 'install.sh'), '--nope'], { encoding: 'utf8' });
  assert.equal(bad.status, 2);
  assert.match(bad.stderr, /Unknown argument: --nope/);
});

test('install.sh --dir never writes into a folder that is not this skill', { skip: process.platform === 'win32' && 'bash' }, () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'smc-install-home-'));
  try {
    const dest = path.join(home, 'skills', 'show-my-code');
    fs.mkdirSync(dest, { recursive: true });
    fs.writeFileSync(path.join(dest, 'notes.txt'), 'keep');
    const r = spawnSync('bash', [path.join(ROOT, 'install.sh'), '--dir', path.join(home, 'skills')],
      { encoding: 'utf8', env: { ...process.env, HOME: home }, timeout: 60_000 });
    assert.equal(r.status, 1, r.stdout + r.stderr);
    assert.match(r.stderr, /already exists and is not Show My Code/);
    assert.deepEqual(fs.readdirSync(dest), ['notes.txt']);
    assert.equal(fs.readFileSync(path.join(dest, 'notes.txt'), 'utf8'), 'keep');
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test('install.sh from a clone at ~/.claude/skills/show-my-code says so and leaves the clone alone', { skip: process.platform === 'win32' && 'bash' }, () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'smc-install-home-'));
  try {
    // An older install: a git clone of the repository in Claude Code's skills folder, now on the new layout.
    const clone = path.join(home, '.claude', 'skills', 'show-my-code');
    const cloneSkill = path.join(clone, 'skills', 'show-my-code');
    fs.mkdirSync(path.join(clone, '.git'), { recursive: true });
    fs.mkdirSync(cloneSkill, { recursive: true });
    fs.writeFileSync(path.join(clone, '.git', 'HEAD'), 'ref: refs/heads/main\n');
    fs.copyFileSync(path.join(ROOT, 'install.sh'), path.join(clone, 'install.sh'));
    for (const f of ['SKILL.md', 'install.sh', 'package.json', 'package-lock.json']) fs.copyFileSync(path.join(SKILL, f), path.join(cloneSkill, f));
    // A stand-in npm: answers `npm -v` and fails `npm ci`, so the run stops after the Claude Code link step
    // without downloading anything.
    const bin = path.join(home, 'bin');
    fs.mkdirSync(bin);
    fs.writeFileSync(path.join(bin, 'npm'), '#!/bin/sh\nif [ "$1" = -v ]; then echo 10.0.0; exit 0; fi\nexit 1\n', { mode: 0o755 });
    const snapshot = () => walk(clone, new Set()).map((f) => `${path.relative(clone, f)}:${fs.readFileSync(f, 'utf8').length}`).sort();
    const before = snapshot();

    const env = { ...process.env, HOME: home, PATH: `${bin}${path.delimiter}${process.env.PATH}` };
    delete env.CLAUDE_CONFIG_DIR;
    const r = spawnSync('bash', [path.join(clone, 'install.sh')], { cwd: clone, encoding: 'utf8', env, timeout: 60_000 });
    assert.equal(r.status, 1, r.stdout + r.stderr); // the stand-in `npm ci` fails
    assert.match(r.stderr, /npm ci failed/);
    assert.match(r.stdout, /~\/\.claude\/skills\/show-my-code is this clone of the repository\. Its skill is in skills\/show-my-code, so Claude Code can't load it from there\./);
    assert.match(r.stdout, /Move the clone elsewhere \(for example ~\/src\/show-my-code\), then run \.\/install\.sh from it to link Claude Code to ~\/\.agents\/skills\/show-my-code\./);
    assert.doesNotMatch(r.stdout, /isn't Show My Code/);

    assert.ok(!fs.lstatSync(clone).isSymbolicLink(), 'the clone is not replaced by a link');
    assert.deepEqual(snapshot(), before, 'the clone is untouched');
    assert.ok(fs.existsSync(path.join(home, '.agents', 'skills', 'show-my-code', 'SKILL.md')), 'the skill is copied to ~/.agents/skills');
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});
