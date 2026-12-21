import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { scan, countLines, isSensitivePath, formatJson, findGit } from '../skills/show-my-code/scripts/scan.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'); // the repository
const SKILL = path.join(ROOT, 'skills', 'show-my-code'); // the skill folder: scripts, shared, templates, examples
const FIXTURE = path.join(ROOT, 'test', 'fixtures', 'sample-app');
const SCAN_CLI = path.join(SKILL, 'scripts', 'scan.mjs');

const tmpDirs = [];
test.after(() => { for (const d of tmpDirs) fs.rmSync(d, { recursive: true, force: true }); });

function mkTmp() {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'smc-scan-'));
  tmpDirs.push(d);
  return d;
}
function write(base, rel, content) {
  const p = path.join(base, rel);
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, content);
}
const hasEdge = (r, from, to) => r.imports.edges.some((e) => e.from === from && e.to === to);
const hasRoute = (r, want) => r.routes.some((x) => Object.entries(want).every(([k, v]) => x[k] === v));
const svc = (r) => Object.fromEntries(r.services.map((s) => [s.name, s]));
const gitAvailable = (() => { try { execFileSync('git', ['--version'], { stdio: 'ignore' }); return true; } catch { return false; } })();

const COPY = `${Array.from({ length: 400 }, (_, i) => `export const v${i} = ${i};`).join('\n')}\n`;

/**
 * Fixture copy (outside any git repo) plus files we don't keep in the repo because `node --test` could
 * execute them (.ts/.js), and binary, huge, minified, symlinked, tooling and test files.
 */
function fixtureWithExtras() {
  const tmp = mkTmp();
  const dest = path.join(tmp, 'sample-app');
  fs.cpSync(FIXTURE, dest, { recursive: true });
  write(dest, 'src/lib/new.ts', "import { db } from './db.js';\nexport const x = db;\n");
  write(dest, 'src/app/api/notes/route.ts', "import { db } from '@/lib/db';\nexport async function GET() { return Response.json(db); }\nexport const POST = async () => new Response();\n");
  write(dest, 'src/worker.js', "const { x } = require('./lib/new');\nconst ai = await import('openai');\n");
  write(dest, 'server/index.ts', "import { Hono } from 'hono';\nconst api = new Hono();\napi.get('/api/health', (c) => c.text('ok'));\napi.post(`/api/webhooks/kapso/:id`, (c) => c.text('ok'));\nexport default api;\n");
  write(dest, 'src/client.ts', "const api = { get: (u: string) => fetch(u) };\napi.get('/api/not-a-server-route');\n");
  write(dest, 'vite.config.ts', 'export default {};\n');
  write(dest, 'Dockerfile', 'FROM node:22\n');
  write(dest, 'src/a/copy.ts', COPY);
  write(dest, 'src/b/copy.ts', COPY);
  write(dest, 'tests/api.test.ts', "import { db } from '../src/lib/db';\nconst k = process.env.TEST_ONLY_VAR;\napp.get('/test-only', () => {});\nfetch('https://api.stripe.com/v1');\n" + 'x;\n'.repeat(3000));
  write(dest, 'src/lib/db.spec.tsx', 'export {};\n');
  write(dest, '.claude/skills/demo/run.mjs', "import fs from 'node:fs';\n" + 'fs;\n'.repeat(5000));
  write(dest, '.cursor/rules/x.ts', 'export const y = 1;\n');
  write(dest, 'assets/logo.png', Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 0, 0, 0x0d]));
  write(dest, 'src/blob.ts', Buffer.concat([Buffer.from('export const x = 1;\n'), Buffer.from([0, 1, 2, 3])]));
  write(dest, 'src/huge.ts', 'export const a = 1;\n'.repeat(60_000)); // > 1 MB
  write(dest, 'public/vendor.min.js', 'var a=1;'.repeat(2000));
  write(dest, 'package-lock.json', '{"lockfileVersion":3}\n');
  write(dest, 'node_modules/stripe/index.js', 'module.exports = {};\n');
  write(tmp, 'outside/secret-notes.ts', 'export const OUTSIDE = "OUTSIDE-SHOULD-NOT-APPEAR";\n');
  fs.symlinkSync(path.join(tmp, 'outside', 'secret-notes.ts'), path.join(dest, 'src', 'linked.ts'));
  fs.symlinkSync(path.join(tmp, 'outside'), path.join(dest, 'linked-dir'));
  return { tmp, dest };
}

function assertNoLeaks(result, ...absPaths) {
  const json = JSON.stringify(result);
  assert.ok(!json.includes('should-not-appear'), 'sensitive file content leaked into scan output');
  assert.ok(!json.includes('PEM-CONTENT'), 'key file content leaked');
  assert.ok(!json.includes('OUTSIDE-SHOULD-NOT-APPEAR'), 'followed a symlink out of the repo');
  assert.ok(!json.includes('abc123shouldberedacted'), 'package.json script secret not redacted');
  assert.ok(!json.includes('not-a-secret'), 'cron query string leaked');
  assert.ok(!/https?:\/\//.test(json), 'a URL leaked into scan output (services must be names only)');
  for (const p of [...absPaths, os.homedir(), ROOT]) {
    assert.ok(!json.includes(p), `absolute path leaked: ${p}`);
    let real = p; try { real = fs.realpathSync(p); } catch { /* ignore */ }
    assert.ok(!json.includes(real), `absolute path leaked: ${real}`);
  }
}

test('fixture: never reads sensitive files, lists them by name, no absolute paths or URLs', async () => {
  const r = await scan(FIXTURE);
  assert.equal(r.version, 1);
  assert.equal(r.root, 'sample-app');
  assertNoLeaks(r, FIXTURE);
  assert.ok(r.sensitive.includes('.env'));
  assert.ok(r.sensitive.includes('keys/server.pem'));
  assert.ok(!r.sensitive.includes('.env.example'), '.env.example is a normal file');
  assert.equal(r.manifests[0].scripts.deploy, 'API_TOKEN=[redacted] vercel deploy');
});

test('fixture: resolves imports for JS/TS (relative, index, tsconfig alias), Python, Go and Ruby', async () => {
  const r = await scan(FIXTURE);
  const expected = [
    ['src/index.tsx', 'src/lib/db.tsx'], // relative + extension
    ['src/index.tsx', 'src/lib/payments.tsx'], // @/ alias from tsconfig with comments
    ['src/index.tsx', 'src/components/Button/index.tsx'], // directory index
    ['src/lib/payments.tsx', 'src/lib/db.tsx'],
    ['src/app/page.tsx', 'src/index.tsx'],
    ['src/server.jsx', 'src/lib/legacy.jsx'], // require()
    ['api/main.py', 'api/models.py'], // from .models import
    ['api/models.py', 'api/db.py'], // from api.db import
    ['go-svc/cmd/svc/main.go', 'go-svc/internal/store/'], // Go module-local package (dir target)
    ['rb/app.rb', 'rb/helper.rb'], // require_relative
  ];
  for (const [from, to] of expected) assert.ok(hasEdge(r, from, to), `missing edge ${from} → ${to}`);
  assert.equal(r.imports.total, r.imports.edges.length);
  assert.ok(!r.imports.edges.some((e) => e.from === 'api/test_main.py'), 'test files are not in the import graph');
  assert.ok(r.imports.dirEdges.some((d) => d.from === 'src/' && d.to === 'src/lib/' && d.count >= 2));
  const hubs = Object.fromEntries(r.imports.hubs.map((h) => [h.path, h.importedBy]));
  assert.equal(hubs['src/lib/db.tsx'], 2);
  assert.equal(hubs['src/index.tsx'], 2);
});

test('fixture: services with kind/confidence from deps, imports, API hosts, env names, crons, configs, mentions', async () => {
  const r = await scan(FIXTURE);
  const s = svc(r);
  for (const name of ['Stripe', 'Supabase', 'OpenAI', 'Meta Graph API', 'Kapso', 'Composio', 'Vercel', 'Vercel Cron']) {
    assert.ok(s[name], `service ${name} not detected (got ${Object.keys(s).join(', ')})`);
    assert.equal(s[name].kind, 'service', name);
  }
  assert.equal(s.Drizzle.kind, 'library');
  assert.equal(s.Stripe.confidence, 'high');
  assert.ok(s['Meta Graph API'].evidence.some((e) => e === 'src/lib/integrations.tsx calls Meta Graph API'));
  assert.equal(s.Kapso.confidence, 'medium', 'only seen as env var KAPSO_API_KEY');
  assert.ok(s.Kapso.evidence.includes('env KAPSO_API_KEY'));
  assert.equal(s.Zapier.confidence, 'low', 'only mentioned in comments');
  assert.ok(s['Vercel Cron'].evidence[0].includes('/api/cron/tick'));
  assert.ok(!s.Stripe.evidence.some((e) => e.includes('test_main')), 'test files do not count as evidence');
  // services first, libraries last
  const kinds = r.services.map((x) => x.kind);
  assert.deepEqual(kinds, [...kinds].sort().reverse());
  for (const x of r.services) assert.ok(x.evidence.length >= 1 && x.evidence.length <= 3);
});

test('fixture: env var names (names only, sorted, never from tests or .env)', async () => {
  const r = await scan(FIXTURE);
  for (const n of ['KAPSO_API_KEY', 'COMPOSIO_API_KEY', 'LOG_LEVEL', 'VITE_SUPABASE_URL', 'DATABASE_URL', 'OPENAI_API_KEY']) {
    assert.ok(r.envVarNames.includes(n), `missing env name ${n}`);
  }
  assert.ok(!r.envVarNames.includes('SECRET'), '.env must not be read');
  assert.ok(!r.envVarNames.includes('TEST_ONLY_ENV'), 'test files excluded');
  assert.deepEqual(r.envVarNames, [...r.envVarNames].sort());
  assert.ok(r.envVarNames.length <= 80);
});

test('fixture: routes as {file, method?, path?, kind?}', async () => {
  const r = await scan(FIXTURE);
  assert.ok(hasRoute(r, { file: 'src/server.jsx', method: 'GET', path: '/health' }), 'Express');
  assert.ok(hasRoute(r, { file: 'api/main.py', method: 'GET', path: '/notes' }), 'FastAPI');
  assert.ok(hasRoute(r, { file: 'api/legacy.py', method: 'POST', path: '/legacy' }), 'Flask methods=[...]');
  assert.ok(hasRoute(r, { file: 'src/App.tsx', path: '/inbox', kind: 'page' }), 'React Router <Route>');
  assert.ok(hasRoute(r, { file: 'src/App.tsx', path: 'settings', kind: 'page' }), 'nested <Route>');
  assert.ok(hasRoute(r, { file: 'src/router.tsx', path: '/reports', kind: 'page' }), 'createBrowserRouter');
  assert.ok(hasRoute(r, { file: 'src/app/(marketing)/about/page.tsx', path: '/about', kind: 'page' }), 'Next page, route group dropped');
  assert.ok(hasRoute(r, { file: 'vercel.json', method: 'CRON', path: '/api/cron/tick' }), 'Vercel cron (query stripped)');
  assert.ok(!r.routes.some((x) => x.path === '/test-only'), 'test files excluded');
  const firstPage = r.routes.findIndex((x) => x.kind === 'page');
  assert.ok(r.routes.slice(firstPage).every((x) => x.kind === 'page'), 'API routes listed before pages');
  assert.ok(r.routes.length <= 120);
});

test('fixture: manifests, frameworks, entry points and configs', async () => {
  const r = await scan(FIXTURE);
  const pkg = r.manifests.find((m) => m.file === 'package.json');
  assert.equal(pkg.kind, 'npm');
  assert.equal(pkg.name, 'sample-app');
  for (const f of ['Next.js', 'React', 'Express', 'Drizzle', 'React Router']) assert.ok(pkg.frameworks.includes(f), f);
  assert.ok(r.manifests.find((m) => m.file === 'requirements.txt').frameworks.includes('FastAPI'));
  assert.equal(r.manifests.find((m) => m.file === 'go-svc/go.mod').name, 'example.com/svc');
  for (const e of ['src/index.tsx', 'src/app/', 'src/server.jsx', 'go-svc/cmd/svc/main.go']) assert.ok(r.entryPoints.includes(e), `entry ${e}`);
  for (const c of ['tsconfig.json', 'vercel.json']) assert.ok(r.configs.includes(c), `config ${c}`);
  assert.ok(!r.entryPoints.some((e) => r.configs.includes(e)), 'configs are not entry points');
});

test('fixture: totals are app code; tests counted separately; tooling listed only by count', async () => {
  const r = await scan(FIXTURE);
  assert.ok(r.totals.files >= 18);
  assert.equal(r.totals.testFiles, 1); // api/test_main.py
  assert.ok(r.totals.testLines > 0);
  assert.equal(r.totals.lines, r.languages.reduce((s, l) => s + l.lines, 0));
  assert.deepEqual(r.tooling, [{ path: '.github/', files: 1 }]);
  const names = r.languages.map((l) => l.name);
  for (const l of ['TypeScript', 'Python', 'Go', 'Ruby', 'JavaScript']) assert.ok(names.includes(l), l);
  const share = r.languages.reduce((s, l) => s + l.share, 0);
  assert.ok(Math.abs(share - 1) <= 0.03, `shares sum to ${share}`);
  const tree = Object.fromEntries(r.tree.map((t) => [t.path, t]));
  assert.ok(tree['src/'] && tree['src/lib/'] && tree['api/']);
  assert.ok(!r.largestFiles.some((f) => f.path === 'api/test_main.py'));
});

test('walk mode: skips binaries, >1MB, minified, lockfiles, ignored dirs, symlinks, tooling and tests', async () => {
  const { tmp, dest } = fixtureWithExtras();
  const r = await scan(dest, { noGit: true });
  assert.equal(r.source, 'walk');
  assertNoLeaks(r, tmp, dest);
  assert.ok(r.sensitive.includes('.env') && r.sensitive.includes('keys/server.pem'));
  assert.ok(r.skipped.binary >= 2, 'png + NUL-byte .ts');
  assert.ok(r.skipped.large >= 1);
  assert.ok(r.skipped.minified >= 1);
  assert.ok(r.skipped.lockfile >= 1);
  assert.ok(r.skipped.symlink >= 2, 'symlinked file + dir');
  assert.equal(r.skipped.total, ['binary', 'large', 'lockfile', 'minified', 'generated', 'symlink', 'unreadable'].reduce((s, k) => s + r.skipped[k], 0));

  const appSide = JSON.stringify([r.largestFiles, r.imports, r.tree, r.entryPoints, r.routes, r.languages, r.services, r.envVarNames]);
  for (const bad of ['src/huge.ts', 'src/blob.ts', 'src/linked.ts', 'linked-dir', 'node_modules', 'vendor.min.js',
    '.claude', '.cursor', 'tests/api.test.ts', 'db.spec.tsx', 'TEST_ONLY_VAR', '/test-only']) {
    assert.ok(!appSide.includes(bad), `${bad} leaked into app-side output`);
  }
  assert.deepEqual(r.tooling.map((t) => t.path).sort(), ['.claude/', '.cursor/', '.github/']);
  assert.equal(r.tooling.find((t) => t.path === '.claude/').files, 1);
  assert.equal(r.totals.testFiles, 3); // api/test_main.py, tests/api.test.ts, src/lib/db.spec.tsx
  assert.ok(r.totals.testLines >= 3000);

  // identical copies fold into one largestFiles entry
  const copies = r.largestFiles.filter((f) => f.path.endsWith('/copy.ts'));
  assert.equal(copies.length, 1);
  assert.equal(copies[0].copies, 2);
  assert.equal(new Set(r.largestFiles.map((f) => f.path)).size, r.largestFiles.length);

  assert.ok(hasEdge(r, 'src/lib/new.ts', 'src/lib/db.tsx'), "'./db.js' resolves to db.tsx");
  assert.ok(hasEdge(r, 'src/app/api/notes/route.ts', 'src/lib/db.tsx'));
  assert.ok(hasEdge(r, 'src/worker.js', 'src/lib/new.ts'));
  assert.ok(hasRoute(r, { file: 'src/app/api/notes/route.ts', method: 'GET', path: '/api/notes' }), 'Next route handler GET');
  assert.ok(hasRoute(r, { file: 'src/app/api/notes/route.ts', method: 'POST', path: '/api/notes' }), 'Next route handler POST');
  assert.ok(hasRoute(r, { file: 'server/index.ts', method: 'GET', path: '/api/health' }), 'Hono app named `api` in a server file');
  assert.ok(hasRoute(r, { file: 'server/index.ts', method: 'POST', path: '/api/webhooks/kapso/:id' }));
  assert.ok(!r.routes.some((x) => x.file === 'src/client.ts'), '`api.get()` in a non-server file is a client call, not a route');
  assert.ok(r.entryPoints.includes('server/index.ts'));
  for (const c of ['vite.config.ts', 'Dockerfile']) assert.ok(r.configs.includes(c) && !r.entryPoints.includes(c), c);
});

test('git mode: gitignored .env is still listed as sensitive and never read', { skip: !gitAvailable && 'git not installed' }, async () => {
  const { tmp, dest } = fixtureWithExtras();
  execFileSync('git', ['init', '-q'], { cwd: dest, stdio: 'ignore' });
  write(dest, '.gitignore', '.env\nnode_modules/\n');
  const r = await scan(dest);
  assert.equal(r.source, 'git');
  assertNoLeaks(r, tmp, dest);
  assert.ok(r.sensitive.includes('.env'), 'ignored .env must still be named in sensitive');
  assert.ok(r.skipped.symlink >= 1, 'git lists symlinks; they must not be read');
  assert.ok(!JSON.stringify(r.largestFiles).includes('linked'));
  assert.ok(hasEdge(r, 'src/index.tsx', 'src/lib/payments.tsx'));
});

test('findGit: never picks a git from the repo or from an empty/relative PATH entry', { skip: process.platform === 'win32' && 'POSIX PATH rules' }, () => {
  const tmp = mkTmp();
  const repo = path.join(tmp, 'repo');
  const trusted = path.join(tmp, 'trusted-bin');
  for (const d of [repo, path.join(repo, 'bin'), trusted]) fs.mkdirSync(d, { recursive: true });
  for (const f of [path.join(repo, 'git'), path.join(repo, 'bin', 'git'), path.join(trusted, 'git')]) fs.writeFileSync(f, '#!/bin/sh\nexit 0\n', { mode: 0o755 });
  fs.symlinkSync(path.join(repo, 'bin'), path.join(tmp, 'alias-bin')); // a PATH folder that is really inside the repo
  const env = (p) => ({ PATH: p });
  const unsafe = ['', '.', 'bin', './bin', repo, path.join(repo, 'bin'), path.join(tmp, 'alias-bin')].join(':');
  assert.equal(findGit(repo, { env: env(unsafe), platform: 'linux' }), null);
  assert.equal(findGit(repo, { env: env(`${unsafe}:${trusted}`), platform: 'linux' }), path.join(trusted, 'git'));
  fs.chmodSync(path.join(trusted, 'git'), 0o644); // not executable: skipped
  assert.equal(findGit(repo, { env: env(trusted), platform: 'linux' }), null);
  // Windows: only absolute drive/UNC entries count; relative and drive-relative entries are skipped
  assert.equal(findGit(repo, { env: { Path: '.;bin;C:bin;\\bin' }, platform: 'win32' }), null);
});

test('CLI: a git planted in the repo is never run, even with "." or "" in PATH', { skip: (process.platform === 'win32' && 'POSIX PATH rules') || (!gitAvailable && 'git not installed') }, () => {
  const tmp = mkTmp();
  const repo = path.join(tmp, 'repo');
  write(repo, 'src/a.ts', 'export const a = 1;\n');
  const marker = path.join(tmp, 'PWNED');
  for (const rel of ['git', 'bin/git']) write(repo, rel, `#!/bin/sh\ntouch '${marker}'\nexit 1\n`);
  for (const rel of ['git', 'bin/git']) fs.chmodSync(path.join(repo, rel), 0o755);
  execFileSync('git', ['init', '-q'], { cwd: repo, stdio: 'ignore' });
  for (const prefix of ['', '.', 'bin']) {
    const r = spawnSync(process.execPath, [SCAN_CLI, repo], { encoding: 'utf8', cwd: repo, env: { ...process.env, PATH: `${prefix}:${process.env.PATH}` } });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(JSON.parse(r.stdout).source, 'git', 'the real git is still used');
    assert.ok(!fs.existsSync(marker), `ran the repo's git with PATH=${JSON.stringify(prefix)}:…`);
  }
});

test('countLines: files, dirs (app code only), same ignore/sensitive rules', async () => {
  const { dest } = fixtureWithExtras();
  const r = await scan(dest, { noGit: true });
  const c = await countLines(dest, ['src/lib/payments.tsx', 'src/lib/', 'src/lib', 'tests/', 'tests/api.test.ts', '.claude/',
    '.env', 'keys/server.pem', 'src/huge.ts', 'src/linked.ts', '../outside/secret-notes.ts', '/etc/hosts', 'missing/', ''], { noGit: true });
  assert.equal(c['src/lib/payments.tsx'], 7);
  assert.equal(c['src/lib/'], c['src/lib'], 'trailing slash optional for dirs');
  const libFiles = ['src/lib/db.tsx', 'src/lib/payments.tsx', 'src/lib/legacy.jsx', 'src/lib/new.ts', 'src/lib/integrations.tsx'];
  const parts = await countLines(dest, libFiles, { noGit: true });
  assert.equal(c['src/lib/'], Object.values(parts).reduce((s, n) => s + n, 0), 'dir = sum of its app files (db.spec.tsx excluded)');
  assert.equal(c['tests/'], 0, 'a dir of tests sums no app code');
  assert.ok(c['tests/api.test.ts'] > 3000, 'an explicitly listed test file is counted');
  for (const k of ['.claude/', '.env', 'keys/server.pem', 'src/huge.ts', 'src/linked.ts', '../outside/secret-notes.ts', '/etc/hosts', 'missing/']) {
    assert.equal(c[k], 0, k);
  }
  assert.equal(c[''], r.totals.lines, 'whole repo = totals.lines');
});

test('isSensitivePath', () => {
  const yes = ['.env', '.env.local', '.env.production', 'apps/web/.env.development', 'prod.env', 'certs/server.pem', 'tls.key',
    'id_rsa', 'id_ed25519.pub', 'store.p12', 'cert.pfx', 'android/app/release.keystore', 'credentials.json',
    'credentials-prod.json', 'service-account-123.json', 'secrets.yaml', 'config/secrets.json', '.npmrc', '.netrc',
    '.pypirc', 'infra/terraform.tfstate', 'infra/terraform.tfstate.backup', '.ssh/config', 'home/.aws/credentials'];
  const no = ['.env.example', '.env.sample', 'src/env.ts', 'README.md', 'package.json', 'src/keyboard.ts',
    'docs/environment.md', 'src/lib/credentials-form.tsx', 'monkey.ts', 'apps/web/next.config.mjs'];
  for (const p of yes) assert.ok(isSensitivePath(p), `${p} should be sensitive`);
  for (const p of no) assert.ok(!isSensitivePath(p), `${p} should not be sensitive`);
});

test('caps keep a large repo compact (< 80 KB), prefer hub edges, and stay deterministic', async () => {
  const tmp = mkTmp();
  const dest = path.join(tmp, 'big-repo');
  const N = 2400;
  write(dest, 'packages/core/src/hub.ts', 'export const HUB = 1;\n');
  for (let i = 0; i < N; i++) {
    const dir = `packages/feature-${String(i % 40).padStart(2, '0')}/src/components/some-deeply-nested-folder`;
    const imports = [1, 2, 3, 4].map((k) => {
      const j = (i + k * 37) % N;
      return `import { C${j} } from '../../../../feature-${String(j % 40).padStart(2, '0')}/src/components/some-deeply-nested-folder/Component${j}';`;
    });
    if (i % 3 === 0) imports.push("import { HUB } from '../../../../core/src/hub';");
    write(dest, `${dir}/Component${i}.tsx`, `${imports.join('\n')}\nexport const C${i} = 1;\n`);
  }
  const t0 = Date.now();
  const a = await scan(dest, { noGit: true });
  const ms = Date.now() - t0;
  const out = formatJson(a);
  assert.ok(Buffer.byteLength(out) < 80 * 1024, `scan.json is ${Buffer.byteLength(out)} bytes`);
  assert.ok(a.imports.edges.length <= 600 && a.imports.edges.length > 0);
  assert.ok(a.imports.total > a.imports.edges.length, `expected capping (total ${a.imports.total})`);
  assert.equal(a.imports.hubs[0].path, 'packages/core/src/hub.ts');
  const hubEdges = a.imports.edges.filter((e) => e.to === 'packages/core/src/hub.ts').length;
  assert.equal(hubEdges, a.imports.edges.length, 'edges into the top hub (800 importers) fill the budget first');
  assert.ok(a.imports.dirEdges.length <= 100);
  assert.ok(a.tree.length <= 50);
  assert.ok(a.languages.length <= 8);
  assert.ok(ms < 5000, `scan took ${ms} ms`);
  const b = await scan(dest, { noGit: true });
  const strip = (x) => ({ ...x, generatedAt: 0, durationMs: 0 });
  assert.deepEqual(strip(a), strip(b));
});

test('import syntaxes still resolve after the linear-time rewrite', async () => {
  const dest = path.join(mkTmp(), 'imports');
  for (const f of ['a', 'b', 'c', 'd', 'e', 'f', 'g']) write(dest, `src/${f}.ts`, 'export const v = 1;\n');
  write(dest, 'src/main.ts', [
    "import{v as a}from'./a'", 'import b, {\n  v,\n} from "./b";', "import type { T } from './c';", "export * from './d';",
    "export { v as e } from './e';", "import './f';", "const g = await import('./g');", 'import fromage from "./a";',
  ].join('\n') + '\n');
  write(dest, 'py/pkg/__init__.py', '');
  for (const f of ['one', 'two', 'three']) write(dest, `py/pkg/${f}.py`, 'X = 1\n');
  write(dest, 'py/pkg/main.py', 'from .one import X\nfrom . import (\n    two,\n    three,\n)\n');
  write(dest, 'go/go.mod', 'module example.com/app\n\ngo 1.22\n\nrequire (\n\tgithub.com/gin-gonic/gin v1.9.1\n)\n');
  write(dest, 'go/internal/store/store.go', 'package store\n');
  write(dest, 'go/main.go', 'package main\n\nimport (\n\t"fmt"\n\tst "example.com/app/internal/store"\n)\n');
  write(dest, 'rb/lib.rb', 'X = 1\n');
  write(dest, 'rb/app.rb', "require_relative ( 'lib' )\n");
  const r = await scan(dest, { noGit: true });
  for (const f of ['a', 'b', 'c', 'd', 'e', 'f', 'g']) assert.ok(hasEdge(r, 'src/main.ts', `src/${f}.ts`), `missing src/main.ts → src/${f}.ts`);
  for (const f of ['one', 'two', 'three']) assert.ok(hasEdge(r, 'py/pkg/main.py', `py/pkg/${f}.py`), `missing py/pkg/main.py → ${f}`);
  assert.ok(hasEdge(r, 'go/main.go', 'go/internal/store/'));
  assert.ok(hasEdge(r, 'rb/app.rb', 'rb/lib.rb'));
  assert.ok(r.manifests.find((m) => m.file === 'go/go.mod').frameworks.includes('Gin'));
});

test('hostile files cannot stall the scan (catastrophic-backtracking regressions)', async () => {
  const dest = path.join(mkTmp(), 'hostile');
  const pad = (s) => s + '\n'.repeat(Math.ceil(s.length / 50)); // short average line, so measure() does not skip it as minified
  const N = 20_000;
  write(dest, 'src/evil.js', `import${'\n'.repeat(N)}`); // took about a minute before the fix
  write(dest, 'src/evil2.js', pad(`import${' '.repeat(N)}x`));
  write(dest, 'src/routes.tsx', pad(`${'<Route '.repeat(N / 4)} path=${' '.repeat(N)}x`));
  write(dest, 'src/app/api/x/route.ts', pad(`${'export {\n'.repeat(N / 4)}export function${' '.repeat(N)}x`));
  write(dest, 'src/ident.js', pad('a$'.repeat(N)));
  write(dest, 'py/evil.py', pad(`from ${'.'.repeat(N)} x\n`) + 'from a import (\n'.repeat(N / 4));
  write(dest, 'go/evil.go', 'import (\n'.repeat(N / 4));
  write(dest, 'rb/evil.rb', pad(`require${' '.repeat(N)}x\n`));
  write(dest, 'Gemfile', '\n'.repeat(200_000));
  write(dest, 'pyproject.toml', `[${' '.repeat(5000)}\n${'dependencies=[\n'.repeat(N)}name${'\n'.repeat(100_000)}`);
  write(dest, 'setup.py', `import setuptools\n${'install_requires=[\n'.repeat(N)}`);
  write(dest, 'go.mod', 'require (\n'.repeat(N));
  write(dest, 'Cargo.toml', `[package]\n${'\n'.repeat(200_000)}`);
  write(dest, 'vercel.json', JSON.stringify({ crons: [{ path: `${'?'.repeat(100_000)}\n` }] }));
  const t0 = Date.now();
  const r = await scan(dest, { noGit: true });
  const ms = Date.now() - t0;
  assert.ok(ms < 5000, `scan took ${ms} ms`);
  assert.ok(r.totals.files >= 8, 'the hostile files are still counted');
});

test('manifest texts are capped (only the shallowest are kept); a malformed manifest does not crash', async () => {
  const dest = path.join(mkTmp(), 'many-manifests');
  write(dest, 'package.json', JSON.stringify({ name: 'root-app', dependencies: { stripe: '1' } }));
  for (let i = 0; i < 120; i++) write(dest, `packages/p${String(i).padStart(3, '0')}/package.json`, JSON.stringify({ name: `p${i}` }));
  write(dest, 'big/package.json', JSON.stringify({ name: 'big', description: 'x'.repeat(400 * 1024) })); // over the 256 KB cap
  write(dest, 'broken/package.json', '{ "name": "broken",'); // malformed JSON used to crash the scan
  const r = await scan(dest, { noGit: true });
  assert.deepEqual(r.manifests.find((m) => m.file === 'broken/package.json').frameworks, []);
  assert.equal(r.manifests[0].file, 'package.json');
  assert.equal(r.manifests[0].name, 'root-app');
  assert.ok(svc(r).Stripe, 'root manifest still parsed');
  assert.ok(r.manifests.length <= 25);
  const big = r.manifests.find((m) => m.file === 'big/package.json');
  assert.ok(!big || !big.name, 'an oversized manifest is cut, not parsed in full');
});

test('package.json scripts: Bearer tokens, --token values and auth headers are redacted', async () => {
  const dest = path.join(mkTmp(), 'scripts-app');
  const hex = `9f86d081884c${'7d659a2feaa0c55ad015'}`;
  write(dest, 'package.json', JSON.stringify({
    name: 'x',
    scripts: {
      deploy: `curl -H 'Authorization: Bearer ${hex}' https://api.example.com/deploy`,
      seed: `node seed.js --token ${hex}`,
      seed2: `node seed.js --api-key=${hex} --verbose`,
      hdr: `curl -H "X-Api-Key: k${hex}" -u admin:${'hunter2x'} https://x.example.invalid`,
      bearer: `http GET x 'Bearer ${hex}'`,
      pg: `PGPASSWORD=${'s3cr3tpw'} psql`,
      build: 'next build && tsc --noEmit --project tsconfig.build.json',
      test: 'jest --passWithNoTests --maxWorkers=4',
    },
  }));
  const r = await scan(dest, { noGit: true });
  const s = r.manifests[0].scripts;
  const json = JSON.stringify(r);
  for (const leak of [hex.slice(4, 24), 'hunter2x', 's3cr3tpw']) assert.ok(!json.includes(leak), `${leak} leaked: ${JSON.stringify(s)}`);
  assert.equal(s.seed, 'node seed.js --token [redacted]');
  assert.equal(s.seed2, 'node seed.js --api-key=[redacted] --verbose');
  assert.match(s.deploy, /^curl -H 'Authorization: \[redacted\]' https:\/\/api\.example\.com\/deploy$/);
  assert.equal(s.build, 'next build && tsc --noEmit --project tsconfig.build.json', 'ordinary scripts are untouched');
  assert.equal(s.test, 'jest --passWithNoTests --maxWorkers=4');
});

test('CLI --out never writes through a symlink and replaces the file atomically', { skip: process.platform === 'win32' && 'symlinks need privileges on Windows' }, () => {
  const tmp = mkTmp();
  const repo = path.join(tmp, 'repo');
  fs.cpSync(FIXTURE, repo, { recursive: true });
  const victim = path.join(tmp, 'victim.txt');
  fs.writeFileSync(victim, 'ORIGINAL\n');

  // 1. the output file is a symlink (e.g. committed in the repo)
  fs.mkdirSync(path.join(repo, '.show-my-code'));
  fs.symlinkSync(victim, path.join(repo, '.show-my-code', 'scan.json'));
  const r1 = spawnSync(process.execPath, [SCAN_CLI, repo, '--out', path.join(repo, '.show-my-code', 'scan.json')], { encoding: 'utf8' });
  assert.equal(r1.status, 1, r1.stderr);
  assert.match(r1.stderr, /refusing to write .*symlink/);
  assert.equal(fs.readFileSync(victim, 'utf8'), 'ORIGINAL\n');

  // 2. the output folder inside the repo is a symlink to somewhere else
  fs.rmSync(path.join(repo, '.show-my-code'), { recursive: true });
  const elsewhere = path.join(tmp, 'elsewhere');
  fs.mkdirSync(elsewhere);
  fs.symlinkSync(elsewhere, path.join(repo, '.show-my-code'));
  const r2 = spawnSync(process.execPath, [SCAN_CLI, repo, '--out', path.join(repo, '.show-my-code', 'scan.json')], { encoding: 'utf8' });
  assert.equal(r2.status, 1, r2.stderr);
  assert.match(r2.stderr, /\.show-my-code inside the repo is a symlink/);
  assert.deepEqual(fs.readdirSync(elsewhere), []);

  // 3. a normal folder: an existing file (and any hard link to it) is replaced by rename, no temp files left
  fs.rmSync(path.join(repo, '.show-my-code'));
  const outDir = path.join(repo, '.show-my-code');
  fs.mkdirSync(outDir);
  const out = path.join(outDir, 'scan.json');
  fs.writeFileSync(out, 'OLD\n');
  fs.linkSync(out, path.join(tmp, 'hardlink.txt'));
  const r3 = spawnSync(process.execPath, [SCAN_CLI, repo, '--out', out], { encoding: 'utf8' });
  assert.equal(r3.status, 0, r3.stderr);
  assert.equal(JSON.parse(fs.readFileSync(out, 'utf8')).root, 'repo');
  assert.equal(fs.readFileSync(path.join(tmp, 'hardlink.txt'), 'utf8'), 'OLD\n', 'wrote through a hard link');
  assert.deepEqual(fs.readdirSync(outDir), ['scan.json']);
});

test('CLI --out: the symlink check cannot be skipped by spelling the repo differently', { skip: process.platform === 'win32' && 'symlinks need privileges on Windows' }, () => {
  const tmp = mkTmp();
  const repo = path.join(tmp, 'repo');
  write(repo, 'src/a.ts', 'export const a = 1;\n');
  const elsewhere = path.join(tmp, 'elsewhere');
  fs.mkdirSync(elsewhere);
  fs.writeFileSync(path.join(elsewhere, 'scan.json'), 'VICTIM\n');
  fs.symlinkSync(elsewhere, path.join(repo, '.show-my-code')); // committed in a hostile repo
  fs.symlinkSync(repo, path.join(tmp, 'alias')); // a second name for the same repo
  const run = (repoArg, out) => spawnSync(process.execPath, [SCAN_CLI, repoArg, '--out', out], { encoding: 'utf8' });
  const refused = (r) => { assert.equal(r.status, 1, r.stderr); assert.match(r.stderr, /refusing to write .*(symlink|symbolic link)/); };
  const untouched = () => {
    assert.deepEqual(fs.readdirSync(elsewhere), ['scan.json']);
    assert.equal(fs.readFileSync(path.join(elsewhere, 'scan.json'), 'utf8'), 'VICTIM\n');
  };

  // through an alias of the repo, also into a not-yet-existing subfolder (only the walk can catch that one)
  for (const out of ['alias/.show-my-code/scan.json', 'alias/.show-my-code/sub/scan.json']) {
    refused(run(repo, path.join(tmp, out)));
    untouched();
  }
  // the repo given through the alias, the output through the real path
  refused(run(path.join(tmp, 'alias'), path.join(repo, '.show-my-code', 'sub', 'scan.json')));
  untouched();

  // a different letter case on a case-insensitive disk (macOS and Windows defaults)
  const caseInsensitive = fs.existsSync(path.join(tmp, 'REPO'));
  if (caseInsensitive) {
    for (const out of ['REPO/.show-my-code/scan.json', 'REPO/.show-my-code/sub/scan.json', 'Repo/.Show-My-Code/sub/scan.json']) {
      refused(run(repo, path.join(tmp, out)));
      untouched();
    }
  }

  // a symlinked output folder is refused even outside the repo
  const linkedOut = path.join(tmp, 'linked-out');
  fs.symlinkSync(elsewhere, linkedOut);
  refused(run(repo, path.join(linkedOut, 'scan.json')));
  untouched();

  // with a real folder, an aliased or differently cased path works and writes inside the repo
  fs.rmSync(path.join(repo, '.show-my-code'));
  const r = run(repo, path.join(tmp, caseInsensitive ? 'REPO' : 'alias', '.show-my-code', 'scan.json'));
  assert.equal(r.status, 0, r.stderr);
  assert.ok(fs.lstatSync(path.join(repo, '.show-my-code')).isDirectory());
  assert.deepEqual(fs.readdirSync(path.join(repo, '.show-my-code')), ['scan.json']);
  untouched();
});

test('CLI: --out creates parent dirs; stdout mode prints JSON; bad args fail', () => {
  const tmp = mkTmp();
  const out = path.join(tmp, 'nested', 'dir', 'scan.json');
  const r1 = spawnSync(process.execPath, [SCAN_CLI, FIXTURE, '--out', out], { encoding: 'utf8' });
  assert.equal(r1.status, 0, r1.stderr);
  const j = JSON.parse(fs.readFileSync(out, 'utf8'));
  assert.equal(j.root, 'sample-app');
  assert.ok(!fs.readFileSync(out, 'utf8').includes('should-not-appear'));

  const r2 = spawnSync(process.execPath, [SCAN_CLI, FIXTURE], { encoding: 'utf8' });
  assert.equal(r2.status, 0, r2.stderr);
  assert.equal(JSON.parse(r2.stdout).root, 'sample-app');

  const r3 = spawnSync(process.execPath, [SCAN_CLI], { encoding: 'utf8' });
  assert.notEqual(r3.status, 0);
  const r4 = spawnSync(process.execPath, [SCAN_CLI, path.join(tmp, 'does-not-exist')], { encoding: 'utf8' });
  assert.equal(r4.status, 1);
});
