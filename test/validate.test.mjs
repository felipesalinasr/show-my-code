import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { validateCodemap, findSecrets } from '../skills/show-my-code/scripts/validate.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'); // the repository
const SKILL = path.join(ROOT, 'skills', 'show-my-code'); // the skill folder: scripts, shared, templates, examples
const SAMPLE_PATH = path.join(SKILL, 'examples', 'snapnote.codemap.json');
const SAMPLE = JSON.parse(fs.readFileSync(SAMPLE_PATH, 'utf8'));
const CLI = path.join(SKILL, 'scripts', 'validate.mjs');

const clone = () => structuredClone(SAMPLE);
/** Apply `mutate` to a fresh copy of the sample and validate it. */
function run(mutate, opts) {
  const c = clone();
  mutate(c);
  return validateCodemap(c, opts);
}
function expectError(mutate, re, opts) {
  const { errors } = run(mutate, opts);
  assert.ok(errors.some((e) => re.test(e)), `expected an error matching ${re}, got:\n  ${errors.join('\n  ') || '(none)'}`);
}
function expectWarning(mutate, re, opts) {
  const { errors, warnings } = run(mutate, opts);
  assert.deepEqual(errors, [], 'expected no errors');
  assert.ok(warnings.some((w) => re.test(w)), `expected a warning matching ${re}, got:\n  ${warnings.join('\n  ') || '(none)'}`);
}
const node = (id, layer = 'server') => ({ id, label: id, layer, kind: 'logic', summary: 'Does a thing.', files: ['lib/x.ts'] });

test('sample codemap is clean (0 errors, 0 warnings)', () => {
  const { errors, warnings } = validateCodemap(SAMPLE);
  assert.deepEqual(errors, []);
  assert.deepEqual(warnings, []);
});

test('top level: object, version, required sections, unknown keys', () => {
  assert.match(validateCodemap([]).errors[0], /must be a JSON object/);
  assert.match(validateCodemap(null).errors[0], /must be a JSON object/);
  expectError((c) => { c.version = 2; }, /^version must be 1/);
  expectError((c) => { delete c.version; }, /^version must be 1/);
  expectError((c) => { delete c.project; }, /^project is missing/);
  expectError((c) => { delete c.layers; }, /^layers is missing/);
  expectError((c) => { delete c.nodes; }, /^nodes is missing/);
  expectError((c) => { delete c.edges; }, /^edges is missing/);
  expectError((c) => { delete c.flows; }, /^flows is missing/);
  expectError((c) => { c.nodes = {}; }, /^nodes must be an array \(got object\)/);
  // unknown keys are errors: the whole file is embedded in the shared pages
  expectError((c) => { c.theme = 'dark'; }, /^unknown top-level key "theme"; remove it \(allowed: version, project/);
  expectError((c) => { c.nodes[0].color = 'red'; }, /^nodes\[0\] has unknown key "color"; remove it/);
  expectError((c) => { c.flows[0].steps[0].note = 'x'; }, /^flows\[0\]\.steps\[0\] has unknown key "note"/);
  // highlights are optional
  assert.deepEqual(run((c) => { delete c.highlights; }).errors, []);
});

test('required fields and types', () => {
  expectError((c) => { delete c.project.name; }, /^project\.name is missing/);
  expectError((c) => { c.project.tagline = 42; }, /^project\.tagline must be a string \(got number\)/);
  expectError((c) => { c.project.summary = '   '; }, /^project\.summary is empty/);
  expectError((c) => { c.project.stats = 'many'; }, /^project\.stats must be an object \(got string\)/);
  expectError((c) => { c.project.stats.files = '142'; }, /^project\.stats\.files must be a whole number/);
  expectError((c) => { c.project.stats.lines = -1; }, /^project\.stats\.lines must be a whole number/);
  expectError((c) => { c.project.stats.languages[0] = 'TypeScript'; }, /languages\[0\] must be an object/);
  expectError((c) => { delete c.nodes[2].summary; }, /^nodes\[2\]\.summary is missing/);
  expectError((c) => { c.nodes[2].files = 'lib/a.ts'; }, /^nodes\[2\]\.files must be an array/);
  expectError((c) => { c.nodes[2].loc = 1.5; }, /^nodes\[2\]\.loc must be a whole number/);
  expectError((c) => { c.edges[0] = 'web-app->notes-api'; }, /^edges\[0\] must be an object/);
  expectError((c) => { delete c.flows[0].steps[1].caption; }, /^flows\[0\]\.steps\[1\]\.caption is missing/);
  expectError((c) => { c.highlights = 'one'; }, /^highlights must be an array/);
});

test('stats and loc are optional (filled by the build step) but checked when present', () => {
  const bare = run((c) => { delete c.project.stats; for (const n of c.nodes) delete n.loc; });
  assert.deepEqual(bare, { errors: [], warnings: [] });
  assert.deepEqual(run((c) => { c.project.stats = { files: 3 }; }).errors, [], 'partial stats are fine');
  assert.deepEqual(run((c) => { c.project.stats = {}; }).errors, []);
  expectError((c) => { c.project.stats.files = 'lots'; }, /^project\.stats\.files must be a whole number/);
  expectError((c) => { c.nodes[0].loc = -5; }, /^nodes\[0\]\.loc must be a whole number/);
  // tiny language shares warn instead of failing
  expectWarning((c) => { c.project.stats.languages.push({ name: 'Shell', share: 0.004 }); }, /languages\[3\] "Shell" has a share under 1% \(0\.004\)/);
  expectWarning((c) => { c.project.stats.languages[2].share = 0; }, /languages\[2\] "SQL" has a share under 1%/);
});

test('max lengths (reports actual length, limit and a preview)', () => {
  const cases = [
    ['project.name', (c, s) => { c.project.name = s; }, 32],
    ['project.tagline', (c, s) => { c.project.tagline = s; }, 60],
    ['project.summary', (c, s) => { c.project.summary = s; }, 180],
    ['project.stack[1]', (c, s) => { c.project.stack[1] = s; }, 20],
    ['layers[0].label', (c, s) => { c.layers[0].label = s; }, 18],
    ['nodes[3].label', (c, s) => { c.nodes[3].label = s; }, 22],
    ['nodes[3].summary', (c, s) => { c.nodes[3].summary = s; }, 140],
    ['edges[0].label', (c, s) => { c.edges[0].label = s; }, 22],
    ['flows[1].title', (c, s) => { c.flows[1].title = s; }, 36],
    ['flows[1].steps[0].caption', (c, s) => { c.flows[1].steps[0].caption = s; }, 64],
    ['highlights[2]', (c, s) => { c.highlights[2] = s; }, 90],
  ];
  for (const [p, set, max] of cases) {
    const ok = 'a'.repeat(max);
    assert.deepEqual(run((c) => set(c, ok)).errors, [], `${p} at exactly ${max} should pass`);
    const long = 'word '.repeat(Math.ceil((max + 1) / 5) + 1).trim();
    const n = [...long].length;
    const esc = p.replace(/[[\].]/g, '\\$&');
    expectError((c) => set(c, long), new RegExp(`^${esc} is ${n} chars \\(max ${max}\\): "word word`));
  }
  // emoji count as one character each
  assert.deepEqual(run((c) => { c.project.name = '🚀'.repeat(32); }).errors, []);
});

test('counts', () => {
  expectError((c) => { c.layers = c.layers.slice(0, 1); }, /^layers has 1 item \(allowed 2–5\)/);
  expectError((c) => { c.layers.push({ id: 'a', label: 'A' }, { id: 'b', label: 'B' }); }, /^layers has 6 items \(allowed 2–5\)/);
  expectError((c) => { c.nodes = c.nodes.slice(0, 3); }, /^nodes has 3 items \(allowed 4–12\)/);
  expectError((c) => { for (let i = 0; i < 4; i++) c.nodes.push(node(`extra-${i}`, 'data')); }, /^nodes has 13 items \(allowed 4–12\)/);
  expectError((c) => { for (const n of c.nodes.slice(0, 8)) n.layer = 'server'; }, /^layer "server" has 8 nodes \(max 7\)/);
  expectError((c) => { c.project.stack = []; }, /^project\.stack has 0 items \(allowed 1–6\)/);
  expectError((c) => { c.project.stack = ['a', 'b', 'c', 'd', 'e', 'f', 'g']; }, /^project\.stack has 7 items/);
  expectError((c) => { c.project.stats.languages = []; }, /^project\.stats\.languages has 0 items \(allowed 1–5\)/);
  expectError((c) => { c.project.stats.languages = Array.from({ length: 6 }, (_, i) => ({ name: `L${i}`, share: 0.1 })); }, /languages has 6 items/);
  expectError((c) => { c.project.stats.languages[0].share = 82; }, /languages\[0\]\.share must be a number from 0 to 1/);
  expectError((c) => { c.project.stats.languages[0].share = -0.1; }, /languages\[0\]\.share must be a number from 0 to 1/);
  expectError((c) => { c.flows = []; }, /^flows has 0 items \(allowed 1–4\)/);
  expectError((c) => { c.flows.push(structuredClone(c.flows[0]), structuredClone(c.flows[1])); c.flows[3].id = 'x-1'; c.flows[4].id = 'x-2'; }, /^flows has 5 items/);
  expectError((c) => { c.flows[2].steps = c.flows[2].steps.slice(0, 1); }, /^flows\[2\]\.steps has 1 item \(allowed 2–6\)/);
  expectError((c) => { const s = c.flows[0].steps; c.flows[0].steps = [...s, s[3], s[4]]; }, /^flows\[0\]\.steps has 7 items/);
  expectError((c) => { c.highlights.push('Four'); }, /^highlights has 4 items \(allowed 0–3\)/);
  expectError((c) => { c.nodes[0].files = []; }, /^nodes\[0\]\.files has 0 items \(allowed 1–8\)/);
  expectError((c) => { c.nodes[0].files = Array.from({ length: 9 }, (_, i) => `f${i}.ts`); }, /^nodes\[0\]\.files has 9 items/);
});

test('ids: kebab-case and unique; references', () => {
  expectError((c) => { c.nodes[0].id = 'WebApp'; }, /^nodes\[0\]\.id "WebApp" must be kebab-case.*"web-app"/);
  expectError((c) => { c.nodes[0].id = 'web_app'; }, /must be kebab-case/);
  expectError((c) => { c.nodes[0].id = 'web--app'; }, /must be kebab-case/);
  expectError((c) => { c.layers[1].id = 'Server Side'; }, /^layers\[1\]\.id "Server Side" must be kebab-case/);
  expectError((c) => { c.flows[0].id = 'SaveNote'; }, /^flows\[0\]\.id "SaveNote" must be kebab-case/);
  expectError((c) => { c.nodes[1].id = 'web-app'; }, /^nodes\[1\]\.id "web-app" is already used by nodes\[0\]/);
  expectError((c) => { c.layers[1].id = 'interface'; }, /^layers\[1\]\.id "interface" is already used by layers\[0\]/);
  expectError((c) => { c.flows[1].id = 'save-note'; }, /^flows\[1\]\.id "save-note" is already used by flows\[0\]/);
  expectError((c) => { c.nodes[2].layer = 'backend'; }, /^nodes\[2\]\.layer "backend" does not match any layers\[\]\.id/);
  expectError((c) => { c.nodes[2].kind = 'service'; }, /^nodes\[2\]\.kind "service" is not allowed; use one of: ui, api, logic/);
});

test('edges and flows', () => {
  expectError((c) => { c.edges[0].to = 'nope'; }, /^edges\[0\]\.to "nope" is not a node id/);
  expectError((c) => { c.edges[0].from = 'nope'; }, /^edges\[0\]\.from "nope" is not a node id/);
  expectError((c) => { c.edges.push({ from: 'jobs', to: 'jobs' }); }, /^edges\[11\] is a self-loop \(jobs → jobs\)/);
  expectError((c) => { c.edges.push({ from: 'web-app', to: 'notes-api', label: 'again' }); }, /^edges\[11\] duplicates edges\[0\] \(web-app → notes-api\)/);
  expectError((c) => { c.flows[0].steps[1].node = 'ghost'; }, /^flows\[0\]\.steps\[1\]\.node "ghost" is not a node id/);
});

test('warnings: missing flow edge, unconnected node, empty layer', () => {
  expectWarning((c) => { c.flows[2].steps[1].node = 'openai'; }, /^flows\[2\] steps 0→1 \(login → openai\) have no edge between them/);
  expectWarning((c) => { c.edges = c.edges.filter((e) => e.from !== 'jobs'); }, /^node "jobs" has no edges/);
  expectWarning((c) => { c.layers.push({ id: 'extra', label: 'Extra' }); }, /^layer "extra" has no nodes/);
  // reverse-direction edges satisfy flow adjacency (sample relies on this)
  assert.deepEqual(validateCodemap(SAMPLE).warnings, []);
});

test('paths: absolute or .. are errors; missing files are warnings with --repo', () => {
  for (const bad of ['/Users/me/app/page.tsx', 'C:\\app\\page.tsx', 'C:/app/page.tsx', '~/app/page.tsx', 'file:///etc/passwd', '\\\\server\\share']) {
    expectError((c) => { c.nodes[0].files[0] = bad; }, /^nodes\[0\]\.files\[0\] .* is an absolute path/);
  }
  for (const bad of ['../secrets/app.ts', 'src/../../etc/passwd', '..', 'src/..']) {
    expectError((c) => { c.nodes[0].files[0] = bad; }, /^nodes\[0\]\.files\[0\] .* contains "\.\."/);
  }
  expectError((c) => { c.nodes[0].files[0] = 7; }, /^nodes\[0\]\.files\[0\] must be a string path/);

  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'smc-validate-'));
  try {
    fs.mkdirSync(path.join(repo, 'app', '(notes)', '[id]'), { recursive: true });
    fs.mkdirSync(path.join(repo, 'components'));
    fs.writeFileSync(path.join(repo, 'app', '(notes)', 'page.tsx'), '');
    fs.writeFileSync(path.join(repo, 'app', '(notes)', '[id]', 'page.tsx'), '');
    const only0 = (c) => { c.nodes = c.nodes.map((n, i) => (i === 0 ? n : { ...n, files: [n.files[0]] })); };
    const r = run(only0, { repo });
    assert.deepEqual(r.errors, []);
    assert.ok(!r.warnings.some((w) => w.startsWith('nodes[0].')), r.warnings.join('\n'));
    assert.ok(r.warnings.some((w) => /^nodes\[2\]\.files\[0\] "app\/api\/notes\/route\.ts" does not exist in the repo/.test(w)));
    expectWarning((c) => { c.nodes[0].files[2] = 'components'; }, /^nodes\[0\]\.files\[2\] "components" is a directory; add a trailing \//, { repo });
    expectWarning((c) => { c.nodes[0].files[0] = 'app/(notes)/page.tsx/'; }, /ends with \/ but is a file/, { repo });
  } finally {
    fs.rmSync(repo, { recursive: true, force: true });
  }
  expectError((c) => { c.nodes[0].files[0] = '.env'; }, /points at a sensitive file/);
});

test('secret / PII guard catches each pattern with its JSON path', () => {
  const samples = {
    'private key': `-----BEGIN ${'RSA '}PRIVATE KEY-----`,
    'openssh key': `-----BEGIN ${'OPENSSH '}PRIVATE KEY-----`,
    'aws key': `AKIA${'IOSFODNN7EXAMPLE'}`,
    'aws session key': `ASIA${'IOSFODNN7EXAMPLE'}`,
    'github token': `ghp_${'a1B2c3D4e5F6g7H8i9J0k1L2m3N4o5P6q7R8'}`,
    'github oauth': `gho_${'a1B2c3D4e5F6g7H8i9J0k1L2m3N4o5P6q7R8'}`,
    'github pat': `github_pat_${'11ABCDEFG0123456789_abcdefghijklmnop'}`,
    'slack token': `xoxb-${'123456789012-abcdefghijkl'}`,
    'stripe live': `sk_live_${'51H8abcdEFGHijkl1234'}`,
    'stripe test': `sk_test_${'4eC39HqLyjWDarjtT1zdp7dc'}`,
    'stripe restricted': `rk_live_${'51H8abcdEFGHijkl1234'}`,
    'openai key': `sk-${'proj-Ab12Cd34Ef56Gh78Ij90Kl12'}`,
    'openai legacy key': `sk-${'Ab12Cd34Ef56Gh78Ij90Kl12Mn34Op56'}`,
    'anthropic key': `sk-ant-${'api03-AbCdEf123456GhIjKl'}`,
    'google api key': `AIza${'B'.repeat(10)}${'1'.repeat(10)}${'c'.repeat(15)}`,
    jwt: `${'eyJhbGciOiJIUzI1NiJ9'}.${'eyJzdWIiOiIxMjM0NTY3ODkwIn0'}.c2ln`,
    'url credentials': `postgres://admin:${'hunter2'}@db.example.invalid:5432/app`,
    'https credentials': `https://user:${'pa55'}@example.com/path`,
    email: 'Contact jane.doe@example.com for access',
    'random token': `Zx8Qp2Lm9Rt4Vb7Nc1Ks6Hd3Wf5Gy0Ja${'Tq'}`,
    'hex secret': `da39a3ee5e6b${'4b0d3255bfef95601890afd80709'}`,
    'base64 secret': `q83vEjRWeJq8EjRW${'eJq83vEjRWeJq83vEjRWeJq8Ejs='}`,
  };
  for (const [label, secret] of Object.entries(samples)) {
    assert.ok(findSecrets(`uses ${secret} here`).length > 0, `findSecrets missed ${label}`);
    const { errors } = run((c) => { c.nodes[4].summary = `Checks ${secret}`.slice(0, 140); });
    assert.ok(errors.some((e) => e.startsWith('nodes[4].summary looks like it contains')), `${label}: ${errors.join(' | ')}`);
    // the full secret is never echoed back
    assert.ok(!errors.join('\n').includes(secret), `${label} was echoed in the error`);
  }
  // nested in an unknown key, a flow caption, an array item, and an object key
  expectError((c) => { c.extra = { deep: [`token ghp_${'a1B2c3D4e5F6g7H8i9J0k1L2m3N4o5P6q7R8'}`] }; }, /^extra\.deep\[0\] looks like it contains a GitHub token/);
  expectError((c) => { c.flows[1].steps[2].caption = 'mail bob@corp.io'; }, /^flows\[1\]\.steps\[2\]\.caption looks like it contains an email address/);
  expectError((c) => { c.project.stack[0] = `AKIA${'IOSFODNN7EXAMPLE'}`; }, /^project\.stack\[0\] looks like it contains an AWS access key/);
  expectError((c) => { c.nodes[0][`AKIA${'IOSFODNN7EXAMPLE'}`] = 1; }, /^key .* in nodes\[0\] looks like it contains an AWS access key/);
  // a length error on a secret-bearing string must not leak it via the preview
  const long = `${'x'.repeat(150)} sk_live_${'51H8abcdEFGHijkl1234'}`;
  const { errors } = run((c) => { c.nodes[0].summary = long; });
  assert.ok(errors.some((e) => /nodes\[0\]\.summary is \d+ chars .*hidden/.test(e)));
  assert.ok(!errors.join('\n').includes('51H8abcd'));
});

test('secret guard does not flag normal paths and prose', () => {
  const normal = [
    'app/(notes)/page.tsx', 'app/(notes)/[id]/page.tsx', 'app/(auth)/', 'components/', 'supabase/migrations/',
    'apps/web/app/[locale]/(dashboard)/settings/billing/page.tsx', 'src/components/OnboardingStepThreeVerification2.tsx',
    'createSupabaseServerClientForRouteHandler2', 'supabase/migrations/20240101120000_create_notes_table.sql',
    'packages/ui/src/components/data-table/DataTableColumnHeader.tsx', 'lib/very_long_snake_case_module_name_v2.py',
    'src/server/api/routers/v1/organizationMembershipInvitations.ts', 'tests/e2e/checkout-flow-3ds2-challenge.spec.ts',
    'scripts/migrate-2023-11-14-add-user-preferences-v2.ts', 'lib/utils/base64ToUint8Array.ts', 'public/images/logo@2x.png',
    '@supabase/supabase-js', 'next-auth@4.24.5', '@app.get("/notes")', 'https://docs.stripe.com/api', 'Next.js', 'React 18 + TypeScript 5',
    'Calls the OpenAI API with the user prompt and streams tokens back.', 'Uses sk-learn style pipelines',
    'risk-assessment-pipeline-2024-version', 'Stores the API key name (never the key) in env vars', 'Row-level security keeps each user\'s notes private',
  ];
  for (const s of normal) assert.deepEqual(findSecrets(s), [], `false positive on ${JSON.stringify(s)}`);
  const { errors } = run((c) => { c.nodes[0].files = normal.slice(0, 8); });
  assert.deepEqual(errors, []);
});

test('secret guard: invisible characters cannot split a secret', () => {
  const key = `sk_live_${'51H8abcdEFGHijkl1234'}`;
  for (const ch of ['\u200B', '\u200C', '\u200D', '\u2060', '\u00AD', '\u034F', '\u180E', '\uFEFF', '\u{E0041}', '\uFE0F']) {
    const split = `${key.slice(0, 10)}${ch}${key.slice(10)}`;
    const hits = findSecrets(`uses ${split}`);
    assert.ok(hits.some((h) => h.type === 'a Stripe key'), `U+${ch.codePointAt(0).toString(16)} split was missed`);
    const { errors } = run((c) => { c.nodes[4].summary = `Checks ${split}`; });
    assert.ok(errors.some((e) => /^nodes\[4\]\.summary looks like it contains a Stripe key/.test(e)), errors.join(' | '));
    assert.ok(!errors.join('\n').includes(key.slice(8)), 'the key was echoed');
  }
  // fullwidth look-alikes are folded before matching
  assert.ok(findSecrets('ｓｋ＿ｌｉｖｅ＿51H8abcdEFGHijkl').length > 0);
});

test('PII guard: phone numbers, home-folder paths, internal hosts and ccTLD emails', () => {
  const flagged = {
    'a phone number': ['+1 (415) 555-0199', '+44 20 7946 0958', `+1555${'0109999'}`, '(415) 555-0199', '415-555-0199', 'call 415.555.0199 now'],
    'an absolute path inside a home folder': ['/Users/jdoe/work/acme-internal', 'C:\\Users\\jdoe\\app', 'C:/Users/jdoe/app',
      '/home/jdoe/projects/app', 'file:///Users/jdoe/notes.md', '/mnt/c/Users/jdoe/repo'],
    'an internal host name or private IP address': ['https://admin.corp.internal/ops', 'http://10.0.3.7:8080/health', 'db.internal:5432',
      'redis://cache.lan:6379', 'http://printer.local/', 'reachable at 192.168.1.20', 'billing.corp.internal', 'http://172.20.0.5'],
    'an email address': ['owner is jane@company.md', 'ping ops@team.sh', 'bob@corp.io'],
  };
  for (const [type, samples] of Object.entries(flagged)) {
    for (const s of samples) {
      assert.ok(findSecrets(s).some((h) => h.type === type), `${type} missed in ${JSON.stringify(s)} (got ${JSON.stringify(findSecrets(s))})`);
      const { errors } = run((c) => { c.project.summary = s; });
      assert.ok(errors.some((e) => e.startsWith(`project.summary looks like it contains ${type}`)), `${s}: ${errors.join(' | ')}`);
    }
  }
  const normal = [
    'Handles 10,000 requests a day', 'Node 20.11.1 and React 18.2.0', 'Postgres on port 5432', 'Released 2024-01-15',
    'Retries HTTP 429 up to 3 times', 'supabase/migrations/20240101120000_create_notes_table.sql', 'Scores 4.5 out of 5',
    'app/users/[id]/page.tsx', 'Routes /users/:id and /home', 'src/Users/List.tsx', '/Users/:userId/settings', 'app/home/feed/page.tsx',
    'Reads .env.local in dev', '.claude/settings.local.json', 'config/settings.local.yaml', 'Runs on http://localhost:3000',
    'Talks to host.docker.internal in dev', 'https://docs.stripe.com/api', 'lib/api.internal.ts', 'public/icons/logo@2x.png',
    'docs/readme@2x.md', 'C++ 20 and C# 12', 'Phone numbers are stored hashed', 'Version 1.2.3.4 build 5678',
  ];
  for (const s of normal) assert.deepEqual(findSecrets(s), [], `false positive on ${JSON.stringify(s)}`);
});

test('unknown keys, deep nesting and huge files are errors, so nothing unchecked reaches the page', () => {
  let deep = `sk_live_${'51H8abcdEFGHijkl1234'}`;
  for (let i = 0; i < 52; i++) deep = [deep];
  const r = run((c) => { c.nodes[0].notes = deep; c.internal = 'call +1 555 010 9999'; });
  assert.ok(r.errors.some((e) => /^nodes\[0\] has unknown key "notes"/.test(e)));
  assert.ok(r.errors.some((e) => /^unknown top-level key "internal"/.test(e)));
  assert.ok(r.errors.some((e) => /^nodes\[0\]\.notes(?:\[0\])* is nested more than 8 levels deep/.test(e)), r.errors.join('\n'));
  assert.ok(r.errors.some((e) => /^internal looks like it contains a phone number/.test(e)));
  // a very deep value is reported, not recursed into (no stack overflow)
  let veryDeep = {};
  for (let i = 0; i < 20000; i++) veryDeep = { x: veryDeep };
  assert.ok(run((c) => { c.extra = veryDeep; }).errors.some((e) => /nested more than 8 levels deep/.test(e)));
  // too many values: stops checking and says so
  const many = run((c) => { c.edges = Array.from({ length: 12000 }, () => ({ from: 'jobs', to: 'db' })); });
  assert.ok(many.errors.some((e) => /has more than 20000 values/.test(e)));
  // long file paths are errors and never echoed in full
  expectError((c) => { c.nodes[0].files[0] = `src/${'a'.repeat(400)}.ts`; }, /^nodes\[0\]\.files\[0\] is 407 chars \(max 300\)/);
});

test('messages never echo a secret in full (ids, paths, keys, wrong values)', () => {
  const key = `sk_live_${'51H8abcdEFGHijkl1234'}`;
  const cases = [
    (c) => { c.nodes[0].id = key; },
    (c) => { c.nodes[0].layer = key; },
    (c) => { c.nodes[0].kind = key; },
    (c) => { c.edges[0].to = key; },
    (c) => { c.flows[0].steps[0].node = key; },
    (c) => { c.nodes[0].files[0] = key; },
    (c) => { c.nodes[0].files[0] = `/${key}`; },
    (c) => { c[key] = 1; },
    (c) => { c.extra = { [key]: 'tab\there', [`${key}2`]: [[[[[[[['deep']]]]]]]] }; },
    (c) => { c.version = key; },
    (c) => { c.nodes[0].loc = key; },
    (c) => { c.project.stats.languages[0].share = key; },
  ];
  for (const mutate of cases) {
    const { errors, warnings } = run(mutate, { repo: ROOT });
    assert.ok(errors.length > 0, mutate.toString());
    const all = [...errors, ...warnings].join('\n');
    assert.ok(!all.includes('51H8abcd'), `secret echoed for ${mutate}: ${all}`);
  }
});

test('findSecrets stays fast on long hostile strings', () => {
  const inputs = ['a'.repeat(200_000), 'a.'.repeat(100_000), 'sk-'.repeat(60_000), 'eyJ-'.repeat(50_000), 'a://'.repeat(50_000),
    `x@${'a.'.repeat(100_000)}`, `+${'1 '.repeat(100_000)}`, '/Users/'.repeat(30_000), 'http://a.'.repeat(30_000), '10.'.repeat(60_000)];
  const t0 = Date.now();
  for (const s of inputs) findSecrets(s);
  const ms = Date.now() - t0;
  assert.ok(ms < 3000, `findSecrets took ${ms} ms`);
  const t1 = Date.now();
  validateCodemap({ ...clone(), extra: 'a.'.repeat(100_000) });
  assert.ok(Date.now() - t1 < 3000);
});

test('control and bidi characters are errors', () => {
  expectError((c) => { c.nodes[0].summary = 'line one\nline two'; }, /^nodes\[0\]\.summary contains a control character \(U\+000A\)/);
  expectError((c) => { c.nodes[0].label = 'tab\there'; }, /^nodes\[0\]\.label contains a control character \(U\+0009\)/);
  expectError((c) => { c.project.name = 'nul\u0000'; }, /control character \(U\+0000\)/);
  expectError((c) => { c.flows[0].title = 'abc\u202Edef'; }, /^flows\[0\]\.title contains an invisible or text-direction character \(U\+202E\)/);
  expectError((c) => { c.highlights[0] = 'x\u2066y\u2069'; }, /^highlights\[0\] contains an invisible or text-direction character \(U\+2066\)/);
  expectError((c) => { c.nodes[1].files[0] = 'app/\u200Bauth/'; }, /U\+200B/);
  for (const [ch, code] of [['\u200C', '200C'], ['\u2060', '2060'], ['\u00AD', '00AD'], ['\u034F', '034F'], ['\u{E0041}', 'E0041'], ['\u3164', '3164']]) {
    expectError((c) => { c.nodes[0].label = `Web${ch}app`; }, new RegExp(`^nodes\\[0\\]\\.label contains an invisible or text-direction character \\(U\\+${code}\\)`));
  }
  // emoji sequences (zero-width joiner, variation selector) are fine
  assert.deepEqual(run((c) => { c.highlights[0] = 'Built by 👩‍💻 devs who ❤️ notes'; }).errors, []);
});

test('CLI: exit 0 on the sample, 1 on errors / invalid JSON, readable report', () => {
  const ok = spawnSync(process.execPath, [CLI, SAMPLE_PATH], { encoding: 'utf8' });
  assert.equal(ok.status, 0, ok.stdout + ok.stderr);
  assert.match(ok.stdout, /valid \(0 warnings\)/);

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'smc-validate-cli-'));
  try {
    const bad = clone();
    bad.nodes[3].summary = 'x'.repeat(171);
    bad.nodes[2].kind = 'service';
    const badPath = path.join(tmp, 'bad.json');
    fs.writeFileSync(badPath, JSON.stringify(bad));
    const r = spawnSync(process.execPath, [CLI, badPath], { encoding: 'utf8' });
    assert.equal(r.status, 1);
    assert.match(r.stdout, /2 errors/);
    assert.match(r.stdout, /nodes\[3\]\.summary is 171 chars \(max 140\)/);

    const j = spawnSync(process.execPath, [CLI, badPath, '--json'], { encoding: 'utf8' });
    assert.equal(j.status, 1);
    const parsed = JSON.parse(j.stdout);
    assert.equal(parsed.ok, false);
    assert.equal(parsed.errors.length, 2);

    const garbage = path.join(tmp, 'garbage.json');
    fs.writeFileSync(garbage, '{ "version": 1,');
    const g = spawnSync(process.execPath, [CLI, garbage], { encoding: 'utf8' });
    assert.equal(g.status, 1);
    assert.match(g.stdout, /not valid JSON/);

    const withRepo = spawnSync(process.execPath, [CLI, SAMPLE_PATH, '--repo', tmp], { encoding: 'utf8' });
    assert.equal(withRepo.status, 0);
    assert.match(withRepo.stdout, /does not exist in the repo/);

    const missing = spawnSync(process.execPath, [CLI, path.join(tmp, 'nope.json')], { encoding: 'utf8' });
    assert.equal(missing.status, 1);
    const usage = spawnSync(process.execPath, [CLI], { encoding: 'utf8' });
    assert.notEqual(usage.status, 0);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
