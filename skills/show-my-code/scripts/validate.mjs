#!/usr/bin/env node
/**
 * validate.mjs — checks codemap.json against references/codemap-schema.md.
 *
 *   node scripts/validate.mjs <codemap.json> [--repo <dir>] [--json]
 *   import { validateCodemap } from './validate.mjs'; const { errors, warnings } = validateCodemap(obj, { repo })
 *
 * Exit code 1 when there are errors, 0 otherwise (warnings never fail). Error messages name the JSON
 * path and say how to fix it. Secret-looking values are never echoed back in full.
 *
 * The whole codemap is embedded in the shared pages, so anything outside the schema is an error: unknown
 * keys, nesting deeper than the schema needs, and any string carrying a secret, email, phone number,
 * home-folder path, internal host or invisible character.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { isSensitivePath } from './scan.mjs';

const KINDS = ['ui', 'api', 'logic', 'data', 'auth', 'external', 'config', 'job', 'util'];
const KEBAB = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

const KEYS = {
  top: ['version', 'project', 'layers', 'nodes', 'edges', 'flows', 'highlights'],
  project: ['name', 'tagline', 'summary', 'stack', 'stats'],
  stats: ['files', 'lines', 'languages'],
  language: ['name', 'share'],
  layer: ['id', 'label'],
  node: ['id', 'label', 'layer', 'kind', 'summary', 'files', 'loc'],
  edge: ['from', 'to', 'label'],
  flow: ['id', 'title', 'steps'],
  step: ['node', 'caption'],
};

// ───────────────────────── secret / PII guard ─────────────────────────
// Every pattern is linear-time: a match may only start where its token starts (lookbehind), so a long
// string can't make the engine retry the same characters from every position.

const SECRET_PATTERNS = [
  ['a private key block', /-----BEGIN [A-Z0-9 ]*PRIVATE KEY(?: BLOCK)?-----/],
  ['an AWS access key', /\b(?:AKIA|ASIA|ABIA|ACCA|AGPA|AIDA|AIPA|ANPA|ANVA|AROA|APKA)[A-Z0-9]{16}\b/],
  ['a GitHub token', /\b(?:gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{20,})/],
  ['a Slack token', /\bxox[abprs]-[A-Za-z0-9-]{10,}/],
  ['a Slack webhook URL', /hooks\.slack\.com\/services\/[A-Za-z0-9/_-]{8,}/],
  ['a Stripe key', /\b(?:sk|rk|pk)_(?:live|test)_[A-Za-z0-9]{8,}|\brk_[A-Za-z0-9]{20,}|\bwhsec_[A-Za-z0-9]{16,}/],
  ['an Anthropic API key', /\bsk-ant-[A-Za-z0-9_-]{16,}/],
  ['an OpenAI-style API key', /(?<![A-Za-z0-9_-])sk-(?!ant-)(?:proj-|svcacct-|admin-|or-v1-)?(?=[A-Za-z0-9_-]*[0-9])[A-Za-z0-9_-]{20,}/],
  ['a Google API key', /\bAIza[0-9A-Za-z_-]{35}/],
  ['a JWT', /(?<![A-Za-z0-9_-])eyJ[A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]{8,}/],
  ['a URL with an embedded username/password', /(?<![a-z0-9+.-])[a-z][a-z0-9+.-]*:\/\/[^\s:/?#@]+:[^\s/?#@]*@/i],
];

// Emails: like name@host.tld, but not file names such as `logo@2x.png` or `foo@bar.ts` (TLD that is only a
// file extension). md/py/rs/sh are real country TLDs too, so there only `@2x.md`-style scale suffixes pass.
const EMAIL_RE = /(?<![A-Za-z0-9._%+-])[A-Za-z0-9._%+-]+@((?:[A-Za-z0-9-]+\.)+)([A-Za-z]{2,})\b/g;
const FILE_EXT_TLDS = new Set(('png jpg jpeg gif svg webp avif ico bmp tiff pdf ts tsx js jsx mjs cjs json css scss sass less html htm '
  + 'mdx txt rb go java kt swift php vue svelte astro yaml yml toml xml csv sql lock map wasm woff woff2 ttf otf mp4 mp3 webm').split(' '));
const CCTLD_EXTS = new Set(['md', 'py', 'rs', 'sh']);
const SCALE_SUFFIX_RE = /^\d+(?:\.\d+)?x\.$/i;

// Phone numbers: +country form with 8–15 digits (E.164), or North American (415) 555-0199 / 415-555-0199.
const PHONE_INTL_RE = /(?<![\w+])\+\d{1,3}(?:[ .-]?\(?\d{1,4}\)?){2,5}(?![\w-]|\.\d)/g;
const PHONE_NANP_RE = /(?<![\w+.-])(?:\([2-9]\d{2}\) ?|[2-9]\d{2}[ .-])[2-9]\d{2}[ .-]\d{4}(?![\w-]|\.\d)/;

// Absolute paths inside someone's home folder (they name the person and their machine). Route-style
// segments (`/Users/:id`, `/home/[slug]`) are not paths.
const SEG = String.raw`(?![:\[{<$])[^\s/\\'"\`]+`;
const USER_PATH_RE = new RegExp(String.raw`(?<![\w.-])(?:(?:/mnt/[a-z])?/Users/${SEG}|/home/${SEG}/${SEG}|[A-Za-z]:[\\/]+Users[\\/]+${SEG})`);

// Internal host names and private IPs: in a URL, with a port, or (for unambiguous suffixes) on their own.
// `.local` is only flagged in a URL or with a port, because file names like `settings.local.json` use it.
const PRIVATE_IP = String.raw`(?:10(?:\.\d{1,3}){3}|192\.168(?:\.\d{1,3}){2}|172\.(?:1[6-9]|2\d|3[01])(?:\.\d{1,3}){2}|169\.254(?:\.\d{1,3}){2})`;
const INTERNAL_SUFFIX = String.raw`(?:internal|local|localdomain|corp|lan|intranet|home\.arpa)`;
const HOST_END = String.raw`(?![a-z0-9-]|\.[a-z0-9])`;
const INTERNAL_HOST_RES = [
  new RegExp(String.raw`(?<![a-z0-9+.-])[a-z][a-z0-9+.-]*://(?:[^\s/@]*@)?(?<h>(?:[a-z0-9-]+\.)+${INTERNAL_SUFFIX}|${PRIVATE_IP})${HOST_END}`, 'gi'),
  new RegExp(String.raw`(?<![\w.-])(?<h>(?:[a-z0-9-]+\.)+${INTERNAL_SUFFIX}):\d{2,5}\b`, 'gi'),
  new RegExp(String.raw`(?<![\w.])(?<h>${PRIVATE_IP})(?![\w]|\.\d)`, 'g'),
  new RegExp(String.raw`(?<![\w.-])(?<h>(?:[a-z0-9-]+\.)+(?:internal|localdomain|corp|intranet|home\.arpa))(?![\w-]|\.[\w-])`, 'g'),
];
const WELL_KNOWN_INTERNAL = /(?:^|\.)docker\.internal$|^metadata\.google\.internal$/i;

// Invisible / text-direction characters: format characters (Cf: zero-width space/joiners, bidi controls,
// soft hyphen, word joiner, tag characters…) plus other invisible fillers and variation selectors. They are
// removed before matching secrets (so a key split by U+200C is still caught) and reported as errors,
// except the joiners and variation selectors that build emoji.
const INVISIBLE_CLASS = String.raw`\p{Cf}\u034F\u115F\u1160\u17B4\u17B5\u180B-\u180F\u2028\u2029\u3164\uFE00-\uFE0F\uFFA0\u{E0100}-\u{E01EF}`;
const INVISIBLE_ALL_RE = new RegExp(`[${INVISIBLE_CLASS}]`, 'gu');
const INVISIBLE_RE = new RegExp(`[${INVISIBLE_CLASS}]`, 'u');
const EMOJI_GLUE_RE = /(?<=[\p{Extended_Pictographic}\p{Emoji_Modifier}\uFE0F])\u200D(?=\p{Extended_Pictographic})|[\uFE0E\uFE0F]/gu;

/** The text secrets are matched against: invisible characters removed, look-alike forms (fullwidth…) folded. */
const forMatching = (s) => s.replace(INVISIBLE_ALL_RE, '').normalize('NFKC');

/** First invisible character in `s` that is not part of an emoji sequence, or null. */
function firstInvisible(s) {
  const m = INVISIBLE_RE.exec(s.replace(EMOJI_GLUE_RE, ''));
  return m ? m[0] : null;
}

const charClass = (c) => (c >= 'a' && c <= 'z' ? 1 : c >= 'A' && c <= 'Z' ? 2 : c >= '0' && c <= '9' ? 3 : 0);

function entropy(s) {
  const f = new Map();
  for (const c of s) f.set(c, (f.get(c) || 0) + 1);
  let h = 0;
  for (const n of f.values()) { const p = n / s.length; h -= p * Math.log2(p); }
  return h;
}

/**
 * Random-looking token (API key, hash, base64 secret)? Needs ≥ 24 alphanumerics with letters AND digits,
 * short same-class runs (random strings switch class often; camelCase/snake_case words do not) and
 * reasonable entropy. Paths like `app/(notes)/page.tsx` or `OnboardingStepThree2.tsx` don't qualify.
 */
function looksRandom(tok) {
  const alnum = tok.replace(/[^A-Za-z0-9]/g, '');
  if (alnum.length < 24) return false;
  if (!/[0-9]/.test(alnum) || !/[A-Za-z]/.test(alnum)) return false;
  let runs = 1;
  for (let i = 1; i < alnum.length; i++) if (charClass(alnum[i]) !== charClass(alnum[i - 1])) runs++;
  return alnum.length / runs <= 2.6 && entropy(alnum) >= 3.3;
}

const isEmail = (m) => {
  const tld = m[2].toLowerCase();
  if (FILE_EXT_TLDS.has(tld)) return false;
  return !(CCTLD_EXTS.has(tld) && SCALE_SUFFIX_RE.test(m[1]));
};
const firstMatch = (re, s, ok = () => true) => { for (const m of s.matchAll(re)) if (ok(m)) return m[0]; return null; };
const digitCount = (m) => m[0].replace(/\D/g, '').length;

// Personal / infrastructure details that are not credentials but must not be published either.
const PII_CHECKS = [
  ['a phone number', (s) => firstMatch(PHONE_INTL_RE, s, (m) => digitCount(m) >= 8 && digitCount(m) <= 15) ?? (PHONE_NANP_RE.exec(s) || [null])[0]],
  ['an absolute path inside a home folder', (s) => (USER_PATH_RE.exec(s) || [null])[0]],
  ['an internal host name or private IP address', (s) => {
    for (const re of INTERNAL_HOST_RES) { const hit = firstMatch(re, s, (m) => !WELL_KNOWN_INTERNAL.test(m.groups.h)); if (hit) return hit; }
    return null;
  }],
];

/** Find secret / PII-looking substrings. Returns [{ type, preview }] with masked previews. */
export function findSecrets(str) {
  const s = forMatching(String(str));
  const out = [];
  const mask = (m) => `${m.slice(0, 4)}…`;
  for (const [type, re] of SECRET_PATTERNS) {
    const m = re.exec(s);
    if (m) out.push({ type, preview: mask(m[0]) });
  }
  if (!out.some((o) => o.type.startsWith('a URL with'))) {
    const email = firstMatch(EMAIL_RE, s, isEmail);
    if (email) out.push({ type: 'an email address', preview: mask(email) });
  }
  for (const [type, find] of PII_CHECKS) {
    const hit = find(s);
    if (hit) out.push({ type, preview: mask(hit) });
  }
  if (!out.length) {
    for (const m of s.matchAll(/[A-Za-z0-9+/_=-]{32,}/g)) {
      const run = m[0];
      const cands = [run, ...run.split('/').filter((x) => x.length >= 32)];
      if (cands.some(looksRandom)) { out.push({ type: 'a long random-looking token (key, password or hash)', preview: mask(run) }); break; }
    }
  }
  return out;
}

const CONTROL_RE = /[\u0000-\u001F\u007F-\u009F]/;
const hex = (ch) => `U+${ch.codePointAt(0).toString(16).toUpperCase().padStart(4, '0')}`;

// ───────────────────────── validation ─────────────────────────

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const typeName = (v) => (v === null ? 'null' : Array.isArray(v) ? 'array' : typeof v);
const chars = (s) => [...s].length;

const HIDDEN = '(hidden: looks secret)';
/** A value as it may appear inside a message: secrets hidden, control characters blanked, long text cut. */
function shown(v, n = 80) {
  const s = String(v);
  if (findSecrets(s).length) return HIDDEN;
  const one = s.slice(0, n * 4).replace(/[\u0000-\u001F\u007F-\u009F]/g, ' ');
  return chars(one) > n ? `${[...one].slice(0, n).join('')}…` : one;
}
const preview = (s, n = 60) => JSON.stringify(shown(s, n));
/** What a wrong value was, for "(got …)" messages. */
const got = (v) => (typeof v === 'string' ? preview(v, 40) : v !== null && typeof v === 'object' ? typeName(v) : String(JSON.stringify(v) ?? 'nothing'));

const kebabSuggest = (s) => String(s).replace(/([a-z0-9])([A-Z])/g, '$1-$2').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'my-id';

export function validateCodemap(obj, { repo } = {}) {
  const errors = [];
  const warnings = [];
  const err = (m) => errors.push(m);
  const warn = (m) => warnings.push(m);

  if (!isObj(obj)) {
    err(`codemap must be a JSON object at the top level (got ${typeName(obj)})`);
    return { errors, warnings };
  }

  // Unknown keys are errors: the whole file is embedded in the shared pages, so nothing outside the schema
  // may ride along unseen.
  const unknownKeys = (o, allowed, where) => {
    for (const k of Object.keys(o)) {
      if (!allowed.includes(k)) err(`${where ? `${where} has unknown key` : 'unknown top-level key'} "${shown(k, 40)}"; remove it (allowed: ${allowed.join(', ')})`);
    }
  };

  const str = (v, p, max, { required = true } = {}) => {
    if (v === undefined || v === null) { if (required) err(`${p} is missing (string${max ? `, max ${max} chars` : ''})`); return false; }
    if (typeof v !== 'string') { err(`${p} must be a string (got ${typeName(v)})`); return false; }
    if (!v.trim()) { err(`${p} is empty`); return false; }
    const n = chars(v);
    if (max && n > max) err(`${p} is ${n} chars (max ${max}): ${preview(v)}`);
    else if (v !== v.trim()) warn(`${p} has leading/trailing spaces`);
    return true;
  };
  const arr = (v, p, min, max, hint = '') => {
    if (v === undefined || v === null) { err(`${p} is missing (array of ${min}–${max} items)`); return null; }
    if (!Array.isArray(v)) { err(`${p} must be an array (got ${typeName(v)})`); return null; }
    if (v.length < min || v.length > max) err(`${p} has ${v.length} item${v.length === 1 ? '' : 's'} (allowed ${min}–${max})${hint ? ` — ${hint}` : ''}`);
    return v;
  };
  const obj_ = (v, p) => {
    if (v === undefined || v === null) { err(`${p} is missing (object)`); return null; }
    if (!isObj(v)) { err(`${p} must be an object (got ${typeName(v)})`); return null; }
    return v;
  };
  const count = (v, p, { required = true } = {}) => {
    if (v === undefined || v === null) { if (required) err(`${p} is missing (whole number from scan.json)`); return; }
    if (typeof v !== 'number' || !Number.isInteger(v) || v < 0) err(`${p} must be a whole number ≥ 0 (got ${got(v)})`);
  };
  const id = (v, p) => {
    if (!str(v, p)) return false;
    if (!KEBAB.test(v)) {
      const sv = shown(v);
      const hint = sv === HIDDEN ? '' : `, e.g. "${shown(kebabSuggest(v), 40)}"`;
      err(`${p} "${sv}" must be kebab-case (lowercase letters, digits and single dashes)${hint}`);
      return false;
    }
    if (v.length > 40) warn(`${p} "${shown(v)}" is long; keep ids short`);
    return true;
  };

  unknownKeys(obj, KEYS.top, '');
  if (obj.version !== 1) err(`version must be 1 (got ${got(obj.version)})`);

  // ── project ──
  const project = obj_(obj.project, 'project');
  if (project) {
    unknownKeys(project, KEYS.project, 'project');
    str(project.name, 'project.name', 32);
    str(project.tagline, 'project.tagline', 60);
    str(project.summary, 'project.summary', 180);
    const stack = arr(project.stack, 'project.stack', 1, 6, 'name only the main tools');
    if (stack) {
      const seen = new Set();
      stack.forEach((s, i) => {
        if (str(s, `project.stack[${i}]`, 20)) {
          if (seen.has(s.toLowerCase())) warn(`project.stack[${i}] "${shown(s)}" is listed twice`);
          seen.add(s.toLowerCase());
        }
      });
    }
    // stats is optional: the build step fills it from scan.json. If present, every part must be well formed.
    if (project.stats !== undefined && project.stats !== null) {
      const stats = obj_(project.stats, 'project.stats');
      if (stats) {
        unknownKeys(stats, KEYS.stats, 'project.stats');
        count(stats.files, 'project.stats.files', { required: false });
        count(stats.lines, 'project.stats.lines', { required: false });
        if (stats.languages !== undefined) {
          const langs = arr(stats.languages, 'project.stats.languages', 1, 5, 'keep the top languages from scan.json');
          if (langs) {
            let sum = 0;
            langs.forEach((l, i) => {
              const p = `project.stats.languages[${i}]`;
              if (!isObj(l)) { err(`${p} must be an object like {"name":"TypeScript","share":0.8} (got ${typeName(l)})`); return; }
              unknownKeys(l, KEYS.language, p);
              if (str(l.name, `${p}.name`) && chars(l.name) > 24) warn(`${p}.name "${shown(l.name)}" is long; it may not fit`);
              if (typeof l.share !== 'number' || !Number.isFinite(l.share) || l.share < 0 || l.share > 1) {
                err(`${p}.share must be a number from 0 to 1 (got ${got(l.share)}); use the share from scan.json`);
              } else {
                sum += l.share;
                if (l.share < 0.01) warn(`${p} "${shown(l.name)}" has a share under 1% (${l.share}); consider dropping it`);
              }
            });
            if (sum > 1.02) warn(`project.stats.languages shares add up to ${Math.round(sum * 100) / 100}; they should not exceed 1`);
          }
        }
      }
    }
  }

  // ── layers ──
  const layerIds = new Map();
  const layers = arr(obj.layers, 'layers', 2, 5, 'use 2–5 columns such as Interface, Server, Data, Outside services');
  if (layers) {
    layers.forEach((l, i) => {
      const p = `layers[${i}]`;
      if (!isObj(l)) { err(`${p} must be an object like {"id":"server","label":"Server"} (got ${typeName(l)})`); return; }
      unknownKeys(l, KEYS.layer, p);
      if (id(l.id, `${p}.id`)) {
        if (layerIds.has(l.id)) err(`${p}.id "${shown(l.id)}" is already used by layers[${layerIds.get(l.id)}]`);
        else layerIds.set(l.id, i);
      }
      str(l.label, `${p}.label`, 18);
    });
  }

  // ── nodes ──
  const nodeIds = new Map();
  const perLayer = new Map();
  const nodes = arr(obj.nodes, 'nodes', 4, 12, 'merge small parts; 6–9 is the sweet spot');
  if (nodes) {
    nodes.forEach((n, i) => {
      const p = `nodes[${i}]`;
      if (!isObj(n)) { err(`${p} must be an object (got ${typeName(n)})`); return; }
      unknownKeys(n, KEYS.node, p);
      if (id(n.id, `${p}.id`)) {
        if (nodeIds.has(n.id)) err(`${p}.id "${shown(n.id)}" is already used by nodes[${nodeIds.get(n.id)}]`);
        else nodeIds.set(n.id, i);
      }
      str(n.label, `${p}.label`, 22);
      if (str(n.layer, `${p}.layer`)) {
        if (layers && !layerIds.has(n.layer)) err(`${p}.layer "${shown(n.layer)}" does not match any layers[].id (${[...layerIds.keys()].join(', ') || 'none defined'})`);
        else perLayer.set(n.layer, [...(perLayer.get(n.layer) || []), i]);
      }
      if (str(n.kind, `${p}.kind`) && !KINDS.includes(n.kind)) err(`${p}.kind "${shown(n.kind)}" is not allowed; use one of: ${KINDS.join(', ')}`);
      str(n.summary, `${p}.summary`, 140);
      const files = arr(n.files, `${p}.files`, 1, 8, 'list 1–8 real repo paths (dirs end with /)');
      if (files) {
        const seen = new Set();
        files.forEach((f, j) => {
          checkPath(f, `${p}.files[${j}]`, repo, err, warn);
          if (typeof f === 'string') { if (seen.has(f)) warn(`${p}.files[${j}] "${shown(f)}" is listed twice`); seen.add(f); }
        });
      }
      if (n.loc !== undefined) count(n.loc, `${p}.loc`);
    });
    for (const [layer, idxs] of perLayer) {
      if (idxs.length > 7) err(`layer "${shown(layer)}" has ${idxs.length} nodes (max 7); merge some or move them to another layer`);
    }
    if (layers) for (const lid of layerIds.keys()) if (!perLayer.has(lid)) warn(`layer "${shown(lid)}" has no nodes; remove it or put a node in it`);
  }

  // ── edges ──
  const edgeKeys = new Map();
  const linked = new Set();
  const edges = obj.edges;
  if (edges === undefined || edges === null) err('edges is missing (array of {"from","to","label?"}; use [] if parts never call each other)');
  else if (!Array.isArray(edges)) err(`edges must be an array (got ${typeName(edges)})`);
  else {
    edges.forEach((e, i) => {
      const p = `edges[${i}]`;
      if (!isObj(e)) { err(`${p} must be an object like {"from":"web-app","to":"api"} (got ${typeName(e)})`); return; }
      unknownKeys(e, KEYS.edge, p);
      let ok = true;
      for (const end of ['from', 'to']) {
        if (!str(e[end], `${p}.${end}`)) { ok = false; continue; }
        if (nodes && !nodeIds.has(e[end])) { err(`${p}.${end} "${shown(e[end])}" is not a node id`); ok = false; }
      }
      if (e.label !== undefined) str(e.label, `${p}.label`, 22);
      if (!ok) return;
      if (e.from === e.to) { err(`${p} is a self-loop (${e.from} → ${e.to}); remove it`); return; }
      const k = `${e.from}\u0000${e.to}`;
      if (edgeKeys.has(k)) { err(`${p} duplicates edges[${edgeKeys.get(k)}] (${e.from} → ${e.to}); keep one`); return; }
      edgeKeys.set(k, i);
      linked.add(e.from); linked.add(e.to);
    });
    if (nodes) for (const nid of nodeIds.keys()) if (!linked.has(nid)) warn(`node "${shown(nid)}" has no edges; connect it or merge it into another node`);
  }
  const hasEdge = (a, b) => edgeKeys.has(`${a}\u0000${b}`) || edgeKeys.has(`${b}\u0000${a}`);

  // ── flows ──
  const flowIds = new Map();
  const flows = arr(obj.flows, 'flows', 1, 4, 'describe the 1–4 main things a user does');
  if (flows) {
    flows.forEach((f, i) => {
      const p = `flows[${i}]`;
      if (!isObj(f)) { err(`${p} must be an object (got ${typeName(f)})`); return; }
      unknownKeys(f, KEYS.flow, p);
      if (id(f.id, `${p}.id`)) {
        if (flowIds.has(f.id)) err(`${p}.id "${shown(f.id)}" is already used by flows[${flowIds.get(f.id)}]`);
        else flowIds.set(f.id, i);
      }
      str(f.title, `${p}.title`, 36);
      const steps = arr(f.steps, `${p}.steps`, 2, 6);
      if (!steps) return;
      let prev = null;
      steps.forEach((s, j) => {
        const sp = `${p}.steps[${j}]`;
        if (!isObj(s)) { err(`${sp} must be an object like {"node":"web-app","caption":"…"} (got ${typeName(s)})`); prev = null; return; }
        unknownKeys(s, KEYS.step, sp);
        str(s.caption, `${sp}.caption`, 64);
        let cur = null;
        if (str(s.node, `${sp}.node`)) {
          if (nodes && !nodeIds.has(s.node)) err(`${sp}.node "${shown(s.node)}" is not a node id`);
          else cur = s.node;
        }
        if (prev && cur && edges && Array.isArray(edges)) {
          if (prev === cur) warn(`${p} steps ${j - 1}→${j} stay on the same node "${shown(cur)}"; merge the two captions`);
          else if (!hasEdge(prev, cur)) warn(`${p} steps ${j - 1}→${j} (${prev} → ${cur}) have no edge between them in either direction; add an edge or a middle step`);
        }
        prev = cur;
      });
    });
  }

  // ── highlights ──
  if (obj.highlights !== undefined) {
    const hl = arr(obj.highlights, 'highlights', 0, 3, 'keep only the 3 most useful facts');
    if (hl) hl.forEach((h, i) => str(h, `highlights[${i}]`, 90));
  }

  // ── secret / PII / invisible-character guard over every string (keys too) ──
  const walked = walkStrings(obj, (p, s, isKey) => {
    const where = isKey ? `key "${shown(s, 30)}" in ${p || 'top level'}` : (p || 'value');
    for (const hit of findSecrets(s)) {
      err(`${where} looks like it contains ${hit.type} ("${hit.preview}"); remove it — never put secrets, tokens, emails, phone numbers, personal paths, internal hosts or other personal data in codemap.json`);
    }
    const c = CONTROL_RE.exec(s);
    if (c) err(`${where} contains a control character (${hex(c[0])}); use plain single-line text`);
    const b = firstInvisible(s);
    if (b) err(`${where} contains an invisible or text-direction character (${hex(b)}); remove it`);
  });
  for (const p of walked.tooDeep) err(`${p} is nested more than ${MAX_DEPTH} levels deep; codemap.json never needs that (see references/codemap-schema.md)`);
  if (walked.cut) err(`codemap.json has more than ${MAX_STRINGS} values, far more than the schema allows; only the first ${MAX_STRINGS} were checked`);

  return { errors, warnings };
}

const MAX_DEPTH = 8; // the schema itself is 5 levels deep (flows[].steps[].caption)
const MAX_STRINGS = 20_000; // a valid codemap has well under 2,000 keys and strings

/** Call fn(path, string, isKey) for every string and key, up to MAX_DEPTH levels and MAX_STRINGS strings. */
function walkStrings(root, fn) {
  const tooDeep = [];
  let n = 0;
  let cut = false;
  const visit = (v, p, d) => {
    if (cut) return;
    if (typeof v === 'string') { if (++n > MAX_STRINGS) { cut = true; return; } fn(p, v, false); return; }
    if (v === null || typeof v !== 'object') return;
    if (d >= MAX_DEPTH) { if (tooDeep.length < 5) tooDeep.push(p || 'top level'); return; }
    if (Array.isArray(v)) { v.forEach((x, i) => visit(x, `${p}[${i}]`, d + 1)); return; }
    for (const [k, x] of Object.entries(v)) {
      if (cut) return;
      if (++n > MAX_STRINGS) { cut = true; return; }
      fn(p, k, true);
      const name = shown(k, 40); // paths end up in messages: never echo a secret-looking key
      visit(x, p ? `${p}.${name}` : name, d + 1);
    }
  };
  visit(root, '', 0);
  return { tooDeep, cut };
}

const MAX_PATH = 300;

function checkPath(f, p, repo, err, warn) {
  if (typeof f !== 'string') { err(`${p} must be a string path (got ${typeName(f)})`); return; }
  if (!f.trim()) { err(`${p} is empty`); return; }
  const q = `"${shown(f, 120)}"`;
  if (chars(f) > MAX_PATH) { err(`${p} is ${chars(f)} chars (max ${MAX_PATH}): ${q}`); return; }
  if (/^(?:[/\\]|~|[A-Za-z]:[/\\]|file:)/i.test(f)) {
    err(`${p} ${q} is an absolute path; use a path relative to the repo root (e.g. "src/app.ts")`);
    return;
  }
  if (f.split(/[/\\]/).includes('..')) { err(`${p} ${q} contains ".."; paths must stay inside the repo`); return; }
  if (f.includes('\\')) warn(`${p} ${q} uses backslashes; use forward slashes`);
  if (f.startsWith('./')) warn(`${p} ${q} starts with "./"; drop it`);
  if (/[*?]/.test(f)) warn(`${p} ${q} looks like a glob; list real files or a directory ending with /`);
  if (isSensitivePath(f.replace(/\/$/, ''))) err(`${p} ${q} points at a sensitive file (keys/env/credentials); point at the code that uses it instead`);
  if (!repo) return;
  let st = null;
  try { st = fs.statSync(path.join(repo, f.replace(/[/\\]+$/, ''))); } catch { /* missing */ }
  if (!st) warn(`${p} ${q} does not exist in the repo`);
  else if (f.endsWith('/') && !st.isDirectory()) warn(`${p} ${q} ends with / but is a file; drop the trailing /`);
  else if (!f.endsWith('/') && st.isDirectory()) warn(`${p} ${q} is a directory; add a trailing / ("${shown(f, 120)}/")`);
}

// ───────────────────────── CLI ─────────────────────────

const USAGE = 'usage: node scripts/validate.mjs <codemap.json> [--repo <dir>] [--json]';

function main(argv) {
  let file = null; let repo = null; let asJson = false;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--repo') { repo = argv[++i]; if (!repo) { console.error(USAGE); return 2; } }
    else if (a.startsWith('--repo=')) repo = a.slice(7);
    else if (a === '--json') asJson = true;
    else if (a === '-h' || a === '--help') { console.log(USAGE); return 0; }
    else if (a.startsWith('-')) { console.error(`validate: unknown option ${a}\n${USAGE}`); return 2; }
    else if (!file) file = a;
    else { console.error(`validate: unexpected argument ${a}\n${USAGE}`); return 2; }
  }
  if (!file) { console.error(USAGE); return 2; }

  let result;
  let text;
  try { text = fs.readFileSync(file, 'utf8'); } catch (e) {
    result = { errors: [`cannot read ${file}: ${e.code || e.message}`], warnings: [] };
  }
  if (!result && repo) {
    let ok = false;
    try { ok = fs.statSync(repo).isDirectory(); } catch { /* missing */ }
    if (!ok) result = { errors: [`--repo ${repo} is not a directory`], warnings: [] };
  }
  if (!result) {
    let obj;
    try { obj = JSON.parse(text.replace(/^\uFEFF/, '')); } catch (e) {
      result = { errors: [`${file} is not valid JSON: ${e.message}`], warnings: [] };
    }
    if (!result) result = validateCodemap(obj, { repo });
  }

  if (asJson) {
    console.log(JSON.stringify({ file, ok: result.errors.length === 0, ...result }, null, 2));
  } else {
    const { errors, warnings } = result;
    const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
    if (errors.length) {
      console.log(`✗ ${file}: ${plural(errors.length, 'error')}, ${plural(warnings.length, 'warning')}\n\nErrors (must fix):`);
      for (const e of errors) console.log(`  - ${e}`);
    } else {
      console.log(`✓ ${file}: valid (${plural(warnings.length, 'warning')})`);
    }
    if (warnings.length) {
      console.log(`${errors.length ? '\n' : '\n'}Warnings (should fix):`);
      for (const w of warnings) console.log(`  - ${w}`);
    }
  }
  return result.errors.length ? 1 : 0;
}

const isMain = (() => { try { return !!process.argv[1] && fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(import.meta.url)); } catch { return false; } })();
if (isMain) process.exitCode = main(process.argv.slice(2));
