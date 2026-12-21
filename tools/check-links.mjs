#!/usr/bin/env node
// Dev-only: checks that every relative link and image in every Markdown file of the repository
// resolves: [text](path), ![alt](path), <img src>, <a href>, <source srcset>, plus #anchors (to a
// heading in the same file or in the linked .md file, GitHub-style slugs). Web links are not fetched.
//
//   node tools/check-links.mjs            # exit 1 and list the broken links, if any
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SKIP_DIRS = new Set(['node_modules', '.git', 'out', '.show-my-code']);

export function markdownFiles(dir = REPO) {
  const out = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.isDirectory()) { if (!SKIP_DIRS.has(e.name)) out.push(...markdownFiles(path.join(dir, e.name))); }
    else if (e.isFile() && /\.md$/i.test(e.name)) out.push(path.join(dir, e.name));
  }
  return out.sort();
}

/** Text without fenced code blocks and inline code spans (links there are examples, not links). */
function proseOf(md) {
  return md
    .replace(/^ {0,3}(```|~~~)[^\n]*\n[\s\S]*?^ {0,3}\1[^\n]*$/gm, '')
    .replace(/(`+)(?!`)[\s\S]*?(?<!`)\1(?!`)/g, (m) => (/\]\(|src=|href=/.test(m) && !m.includes('\n') ? '' : m.replace(/[^\n]/g, ' ')));
}

/** GitHub heading anchors of a Markdown file. */
export function anchorsOf(md) {
  const seen = new Map();
  const out = new Set();
  for (const line of md.replace(/^ {0,3}(```|~~~)[^\n]*\n[\s\S]*?^ {0,3}\1[^\n]*$/gm, '').split('\n')) {
    const h = /^#{1,6}\s+(.*?)\s*#*\s*$/.exec(line);
    if (!h) continue;
    const base = h[1].replace(/`/g, '').replace(/\[([^\]]*)\]\([^)]*\)/g, '$1').trim().toLowerCase()
      .replace(/[^\p{L}\p{N}\s_-]/gu, '').replace(/\s/g, '-');
    const n = seen.get(base) || 0;
    seen.set(base, n + 1);
    out.add(n ? `${base}-${n}` : base);
  }
  return out;
}

export function linksOf(md) {
  const text = proseOf(md);
  const links = [];
  for (const m of text.matchAll(/!?\[(?:[^\]\\]|\\.)*\]\(\s*<?([^)\s>]+)>?(?:\s+"[^"]*")?\s*\)/g)) links.push(m[1]);
  for (const m of text.matchAll(/\b(?:src|href)\s*=\s*"([^"]+)"/g)) links.push(m[1]);
  for (const m of text.matchAll(/\bsrcset\s*=\s*"([^"]+)"/g)) {
    for (const part of m[1].split(',')) { const url = part.trim().split(/\s+/)[0]; if (url) links.push(url); }
  }
  return links;
}

/** → [{ file, link, problem }] for every broken relative link in the repository's Markdown. */
export function checkLinks(root = REPO) {
  const problems = [];
  const cache = new Map();
  const read = (f) => { if (!cache.has(f)) cache.set(f, fs.readFileSync(f, 'utf8')); return cache.get(f); };
  for (const file of markdownFiles(root)) {
    for (const link of linksOf(read(file))) {
      if (/^[a-z][a-z0-9+.-]*:/i.test(link) || link.startsWith('//')) continue; // https:, mailto:, ...
      const [rawPath, anchor] = link.split('#');
      const rel = decodeURIComponent(rawPath);
      const report = (problem) => problems.push({ file: path.relative(root, file), link, problem });
      if (rel.startsWith('/')) { report('absolute path (use a path relative to this file)'); continue; }
      const target = rel ? path.resolve(path.dirname(file), rel) : file;
      if (!target.startsWith(root + path.sep) && target !== root) { report('points outside the repository'); continue; }
      if (!fs.existsSync(target)) { report('missing file or folder'); continue; }
      if (anchor && /\.md$/i.test(target) && fs.statSync(target).isFile() && !anchorsOf(read(target)).has(anchor.toLowerCase())) {
        report(`no heading for #${anchor}`);
      }
    }
  }
  return problems;
}

const isMain = (() => { try { return fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(import.meta.url)); } catch { return false; } })();
if (isMain) {
  const files = markdownFiles();
  const problems = checkLinks();
  const total = files.reduce((n, f) => n + linksOf(fs.readFileSync(f, 'utf8')).length, 0);
  for (const p of problems) console.error(`✗ ${p.file}: ${p.link}  (${p.problem})`);
  console.log(`${problems.length ? '✗' : '✓'} ${files.length} Markdown files, ${total} links and images, ${problems.length} broken`);
  process.exit(problems.length ? 1 : 0);
}
