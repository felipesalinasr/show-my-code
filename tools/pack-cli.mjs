// Build from tracked files only. Keep the CLI dependency-free and stage
// the skill's locked dependencies only when the user runs the installer.
import { execFileSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

process.chdir(fileURLToPath(new URL('../', import.meta.url)));
const skill = 'skills/show-my-code';
const stage = mkdtempSync(join(tmpdir(), 'show-my-code-pack-'));
try {
  const { name, version, description, keywords, homepage, bugs, repository, license, author, engines } =
    JSON.parse(readFileSync(skill + '/package.json'));
  writeFileSync(join(stage, 'package.json'), JSON.stringify({
    name, version, description, keywords, homepage, bugs, repository: { ...repository, directory: 'npm' },
    license, author, engines, bin: { [name]: 'cli.mjs' }
  }, null, 2));
  for (const file of ['cli.mjs', 'README.md']) cpSync('npm/' + file, join(stage, file));
  cpSync('LICENSE', join(stage, 'LICENSE'));
  const files = execFileSync('git', ['ls-files', '-z', '--', skill], { encoding: 'utf8' })
    .split('\0').filter(Boolean).map(file => file.slice(skill.length + 1));
  for (const file of files) cpSync(join(skill, file), join(stage, 'runtime', file));
  mkdirSync('out', { recursive: true });
  const [pkg] = JSON.parse(execFileSync('npm', ['pack', '--ignore-scripts', '--json', '--pack-destination', join(process.cwd(), 'out')], { cwd: stage }));
  const expected = new Set(['package.json', 'README.md', 'LICENSE', 'cli.mjs', ...files.map(f => 'runtime/' + f)]);
  for (const file of pkg.files) if (!expected.delete(file.path)) throw Error('Unexpected file ' + file.path);
  if (expected.size) throw Error('Missing files: ' + [...expected].join(', '));
  console.log('out/' + pkg.filename);
} finally {
  rmSync(stage, { recursive: true, force: true });
}
