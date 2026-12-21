// Tests for scripts/render-video.mjs + templates/video.html.
// Run: node --test test/render-video.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { renderVideo, renderStills, withVideoPage, buildVideoHtml } from '../skills/show-my-code/scripts/render-video.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'); // the repository
const SKILL = path.join(ROOT, 'skills', 'show-my-code'); // the skill folder: scripts, shared, templates, examples
const SAMPLE = JSON.parse(fs.readFileSync(path.join(SKILL, 'examples/snapnote.codemap.json'), 'utf8'));
const EVIL = '</script><img src=x onerror=alert(1)>';
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'smc-video-test-'));
test.after(() => fs.rmSync(tmp, { recursive: true, force: true }));

const clone = (o) => JSON.parse(JSON.stringify(o));

function ffprobe(file) {
  const r = spawnSync('ffprobe', ['-v', 'error', '-show_entries', 'stream=codec_name,width,height,pix_fmt:format=duration', '-of', 'json', file], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  const j = JSON.parse(r.stdout);
  return { ...j.streams[0], duration: Number(j.format.duration) };
}

// 12 nodes / 5 layers, long labels, paths and captions at the schema limits.
function bigCodemap() {
  const layers = ['Interface', 'API', 'Background work', 'Data', 'Outside services'].map((label, i) => ({ id: 'l' + i, label }));
  const spec = [
    ['dispatch', 'Dispatcher dashboard', 0, 'ui'], ['portal', 'Customer tracking page', 0, 'ui'], ['admin', 'Admin console', 0, 'config'],
    ['gateway', 'API gateway', 1, 'api'], ['auth', 'Auth & permissions', 1, 'auth'], ['booking', 'Carrier booking', 1, 'logic'],
    ['eta', 'ETA predictor', 2, 'job'], ['billing', 'Monthly billing run', 2, 'job'],
    ['db', 'Shipments database', 3, 'data'], ['cache', 'Live position cache', 3, 'data'],
    ['stripe', 'Stripe', 4, 'external'], ['mapbox', 'Mapbox', 4, 'external'],
  ];
  const nodes = spec.map(([id, label, l, kind]) => ({ id, label, layer: 'l' + l, kind, summary: 'x', files: ['services/' + id + '/src/very/deep/index.ts'] }));
  const edges = [['dispatch', 'gateway'], ['portal', 'gateway'], ['admin', 'auth'], ['gateway', 'auth'], ['gateway', 'booking'], ['gateway', 'cache'],
    ['booking', 'db'], ['eta', 'cache'], ['eta', 'mapbox'], ['billing', 'db'], ['billing', 'stripe'], ['portal', 'mapbox'], ['dispatch', 'db']]
    .map(([from, to]) => ({ from, to }));
  const cap = 'A customer opens the tracking link from their confirmation email'; // 64 chars
  return {
    version: 1,
    project: {
      name: 'Harborline Logistics Console', tagline: 'One dashboard for every shipment, carrier and warehouse',
      summary: 'Dispatchers track trucks in real time, book carriers, and get alerts when a delivery slips. Customers see live ETAs. Billing runs itself at the end of each month.',
      stack: ['React', 'Node.js', 'PostgreSQL', 'Redis', 'Stripe', 'Mapbox'],
      stats: { files: 1287, lines: 184320, languages: [{ name: 'TypeScript', share: 0.61 }, { name: 'Python', share: 0.21 }, { name: 'SQL', share: 0.09 }, { name: 'CSS', share: 0.05 }, { name: 'Shell', share: 0.04 }] },
    },
    layers, nodes, edges,
    flows: [
      { id: 'track', title: 'A customer checks where their parcel is', steps: ['portal', 'gateway', 'cache', 'eta', 'mapbox', 'eta'].map((node) => ({ node, caption: cap })) },
      { id: 'book', title: 'Booking a carrier', steps: ['dispatch', 'gateway', 'auth', 'gateway', 'booking', 'db'].map((node) => ({ node, caption: 'The booking is saved' })) },
      { id: 'bill', title: 'Month-end billing', steps: ['billing', 'db', 'billing', 'stripe'].map((node) => ({ node, caption: 'Invoices go out' })) },
      { id: 'role', title: "Changing a user's role", steps: ['admin', 'auth'].map((node) => ({ node, caption: 'Roles change' })) },
    ],
    highlights: [
      'Live truck positions never hit the database; they live only in the Redis cache for 10 minutes',
      'Every API call passes the gateway first',
      'Billing is idempotent: re-running a month never double-charges',
    ],
  };
}

// 4 nodes / 3 layers / 1 flow / no highlights.
function smallCodemap() {
  return {
    version: 1,
    project: { name: 'tiny-cli', tagline: 'Rename photos by the date they were taken', summary: 'A command-line tool that renames photos to their capture date.', stack: ['Go'], stats: { files: 9, lines: 640, languages: [{ name: 'Go', share: 1 }] } },
    layers: [{ id: 'commands', label: 'Commands' }, { id: 'core', label: 'Core' }, { id: 'storage', label: 'Storage' }],
    nodes: [
      { id: 'cli', label: 'CLI', layer: 'commands', kind: 'ui', summary: 'x', files: ['cmd/main.go'] },
      { id: 'exif', label: 'EXIF reader', layer: 'core', kind: 'logic', summary: 'x', files: ['internal/exif/'] },
      { id: 'renamer', label: 'Renamer', layer: 'core', kind: 'logic', summary: 'x', files: ['internal/rename/rename.go'] },
      { id: 'fs', label: 'Your photo folder', layer: 'storage', kind: 'data', summary: 'x', files: ['internal/fsutil/'] },
    ],
    edges: [{ from: 'cli', to: 'exif' }, { from: 'cli', to: 'renamer' }, { from: 'renamer', to: 'fs' }, { from: 'exif', to: 'fs' }],
    flows: [{ id: 'rename', title: 'Renaming a folder', steps: [{ node: 'cli', caption: 'You point the tool at a folder' }, { node: 'exif', caption: "It reads each photo's date" }, { node: 'fs', caption: 'Files are renamed in place' }] }],
    highlights: [],
  };
}

function evilCodemap() {
  const cm = clone(SAMPLE);
  cm.project.tagline = EVIL;
  cm.project.summary = EVIL + ' \u2028 line sep & <b>bold</b>';
  cm.project.stack[0] = '<svg onload=alert(1)>';
  cm.nodes[0].label = EVIL;
  cm.flows[0].title = EVIL;
  cm.flows[0].steps[0].caption = EVIL;
  cm.highlights[0] = EVIL;
  return cm;
}

// Every piece of on-screen text must sit inside the 80px safe area and every
// node label must fit its box, at the element's resting (un-animated) position.
async function safeAreaProblems(page) {
  return page.evaluate(() => {
    const stage = document.getElementById('stage');
    const sr = stage.getBoundingClientRect();
    const sc = sr.width / 1920;
    const bad = [];
    const sel = '#titles .avatar, .name, .tagline, .eyebrow, .summary, .v-chip, .stat, .v-legend, .hl, .v-keys > *, .o-lock, .o-cta, .o-brand > *';
    for (const el of document.querySelectorAll(sel)) {
      const chain = [];
      for (let e = el; e && e !== stage; e = e.parentElement) { chain.push([e, e.style.transform]); e.style.transform = 'none'; }
      const r = el.getBoundingClientRect();
      chain.forEach(([e, t]) => { e.style.transform = t; });
      const box = { l: (r.left - sr.left) / sc, t: (r.top - sr.top) / sc, r: (r.right - sr.left) / sc, b: (r.bottom - sr.top) / sc };
      if (box.l < 79.5 || box.t < 79.5 || box.r > 1840.5 || box.b > 1000.5) bad.push(`${el.className}: ${JSON.stringify(box)} "${el.textContent.slice(0, 40)}"`);
    }
    document.querySelectorAll('.smc-node').forEach((g) => {
      const bg = g.querySelector('.smc-node-bg');
      const w = +bg.getAttribute('width');
      for (const t of g.querySelectorAll('.smc-node-label, .smc-node-sub')) {
        const right = +t.getAttribute('x') + t.getComputedTextLength();
        if (right > w - 8) bad.push(`node text overflows: "${t.textContent}" ends at ${right.toFixed(1)} of ${w}`);
      }
    });
    return bad;
  });
}

test('buildVideoHtml inlines everything and escapes codemap text', () => {
  const html = buildVideoHtml(evilCodemap(), { width: 640, height: 360 });
  assert.ok(!html.includes('</script><img'), 'raw closing tag from data must not appear');
  assert.ok(!html.includes('<svg onload'), 'raw markup from data must not appear');
  assert.ok(!html.includes('\u2028'), 'U+2028 must be escaped');
  assert.ok(html.includes('\\u003c/script\\u003e\\u003cimg'), 'data is JSON-escaped');
  assert.ok(!/\/\*@@[A-Z_]+@@\*\//.test(html), 'all template slots are filled');
  assert.ok(!/\b(src|href)=["']?(https?:|file:|\/\/)/i.test(html), 'no external resources');
  assert.match(html, /GSAP 3\.15/);
  assert.match(html, /@font-face\{font-family:"Inter";src:url\(data:font\/woff2;base64,/, 'Inter is bundled');
  assert.match(html, /@font-face\{font-family:"JetBrains Mono";src:url\(data:font\/woff2;base64,/, 'JetBrains Mono is bundled');
});

// docs/DESIGN.md: bundled Inter/JetBrains Mono, no gradient text, no uppercase tracked
// labels, glow only on flow pulses and the active node ring, one accent.
test('follows the design system (fonts, no gradient text, glow only where allowed)', { timeout: 60_000 }, async () => {
  const out = await withVideoPage({ codemap: clone(SAMPLE), width: 640, height: 360 }, async (page, info) => {
    await page.evaluate((d) => window.SMC.seek(d * 0.4), info.duration);
    return page.evaluate(() => {
      const all = [...document.querySelectorAll('#stage *')];
      const cs = (e) => getComputedStyle(e);
      return {
        fontsLoaded: window.SMC.fontsLoaded,
        nameFont: cs(document.querySelector('.name')).fontFamily,
        nameOpsz: cs(document.querySelector('.name')).fontVariationSettings,
        pathFont: cs(document.querySelector('.o-path')).fontFamily,
        gradientText: all.filter((e) => /text/.test(cs(e).webkitBackgroundClip || '') || /text/.test(cs(e).backgroundClip || '')).length,
        uppercase: all.filter((e) => cs(e).textTransform === 'uppercase').length,
        glowUsers: [...document.querySelectorAll('[filter*="smc-glow"]')].map((e) => e.getAttribute('class') || e.tagName)
          .filter((c) => c !== 'smc-node-glow' && c !== 'circle'),
      };
    });
  });
  assert.equal(out.fontsLoaded, true, 'bundled fonts loaded before layout');
  assert.match(out.nameFont, /^"?Inter"?/);
  assert.match(out.nameOpsz, /"opsz" 32/);
  assert.match(out.pathFont, /^"?JetBrains Mono"?/);
  assert.equal(out.gradientText, 0, 'no gradient text');
  assert.equal(out.uppercase, 0, 'no uppercase labels');
  assert.deepEqual(out.glowUsers, [], 'glow only on the active ring and pulse heads');
});

test('renderVideo validates its arguments', async () => {
  await assert.rejects(renderVideo({ codemap: SAMPLE, outFile: path.join(tmp, 'x.mov') }), /\.mp4/);
  await assert.rejects(renderVideo({ codemap: SAMPLE, outFile: path.join(tmp, 'x.mp4'), width: 641 }), /even/);
  await assert.rejects(renderVideo({ codemap: null, outFile: path.join(tmp, 'x.mp4') }), /codemap/);
});

test('renders the sample to an H.264 MP4 (30–60s) with a poster', { timeout: 180_000 }, async () => {
  const outFile = path.join(tmp, 'nested', 'dir', 'video.mp4');
  let last = null;
  const res = await renderVideo({ codemap: SAMPLE, outFile, fps: 8, width: 640, height: 360, onProgress: (p) => { last = p; } });
  assert.equal(res.outFile, outFile);
  assert.ok(fs.statSync(outFile).size > 50_000, 'video has content');
  assert.ok(!fs.existsSync(outFile + '.partial'), 'temp file cleaned up');
  const info = ffprobe(outFile);
  assert.equal(info.codec_name, 'h264');
  assert.equal(info.pix_fmt, 'yuv420p');
  assert.equal(info.width, 640);
  assert.equal(info.height, 360);
  assert.ok(info.duration >= 30 && info.duration <= 60.1, `duration ${info.duration}`);
  assert.ok(Math.abs(info.duration - res.duration) < 0.3);
  assert.equal(res.frames, Math.round(res.duration * 8));
  assert.equal(last.frame, res.frames);
  assert.equal(res.posterFile, outFile.replace(/\.mp4$/, '.jpg'));
  const poster = fs.readFileSync(res.posterFile);
  assert.ok(poster.length > 5_000);
  assert.deepEqual([...poster.subarray(0, 3)], [0xff, 0xd8, 0xff], 'poster is a JPEG');
});

test('HTML-ish text in the codemap renders as plain text', { timeout: 60_000 }, async () => {
  const out = await withVideoPage({ codemap: evilCodemap(), width: 640, height: 360 }, async (page, info) => {
    assert.ok(info.duration >= 30 && info.duration <= 60);
    // every leaf text node that is exactly the payload, at a given time
    const textsAt = (t) => page.evaluate((s) => {
      window.SMC.seek(s);
      const leaf = [...document.querySelectorAll('#stage *')].filter((e) => e.childElementCount === 0).map((e) => e.textContent);
      return leaf;
    }, t);
    const m = info.markers;
    const atStart = await textsAt(0.5);
    const atFlow = await textsAt(m.flows[0] + 2.2);
    const atNotes = await textsAt(m.highlights + 2.0);
    const dom = await page.evaluate(() => ({
      foreignImgs: [...document.images].filter((i) => !i.src.startsWith('data:image/svg+xml')).length,
      injected: [...document.querySelectorAll('#stage svg, #stage b')].filter((e) => e.closest('#titles, .hl, .o-lock')).length,
      scripts: document.scripts.length,
      tagline: document.querySelector('.tagline').textContent,
      chip: document.querySelector('.v-chip').textContent,
    }));
    return { atStart, atFlow, atNotes, dom };
  });
  const EV = '</script><img src=x onerror=alert(1)>';
  assert.equal(out.dom.foreignImgs, 0);
  assert.equal(out.dom.injected, 0);
  assert.equal(out.dom.scripts, 6, 'no extra <script> elements were created');
  assert.equal(out.dom.tagline, EV);
  assert.equal(out.dom.chip, '<svg onload=alert(1)>');
  assert.ok(out.atFlow.some((t) => t === EV), 'journey caption / title shows the payload as text');
  assert.ok(out.atNotes.some((t) => t.includes(EV)), 'worth-knowing row shows the payload as text');
  assert.ok(out.atStart.some((t) => t.includes('</script>')), 'node label stays literal');
  const { stills } = await renderStills({ codemap: evilCodemap(), outFile: path.join(tmp, 'evil.png'), times: [20], width: 640, height: 360 });
  assert.ok(fs.statSync(stills[0].file).size > 5_000);
});

// The video is a tour of the real app: the same SMCUI components as the map page.
test('the real app components render in the video (frame, details, flow bar, command menu)', { timeout: 60_000 }, async () => {
  const out = await withVideoPage({ codemap: clone(SAMPLE), width: 960, height: 540 }, async (page, info) => {
    const m = info.markers;
    const at = (t, fn) => page.evaluate(([s, f]) => { window.SMC.seek(s); return new Function('return (' + f + ')()')(); }, [t, fn.toString()]);
    const visible = (sel) => `() => { const e = document.querySelector(${JSON.stringify(sel)}); if (!e) return null; const r = e.getBoundingClientRect(); const cs = getComputedStyle(e); return r.width > 0 && r.height > 0 && cs.visibility !== 'hidden' && cs.display !== 'none' ? (e.textContent || '').slice(0, 200) : null; }`;
    return {
      frame: await at(m.map + 2, new Function('return ' + visible('#win .smc-app'))()),
      sidebar: await at(m.map + 2, new Function('return ' + visible('#win .sb'))()),
      details: await at(m.focus + 3.2, new Function('return ' + visible('#win .details'))()),
      flowbar: await at(m.flows[0] + 2.2, new Function('return ' + visible('#win .flowbar'))()),
      cmdk: await at(m.cmdk + 2.2, new Function('return ' + visible('#win .cmdk'))()),
    };
  });
  assert.ok(out.frame, 'app frame');
  assert.ok(out.sidebar && out.sidebar.includes('Saving a note'), 'sidebar with journeys');
  assert.ok(out.details && out.details.length > 20, 'details panel with the part');
  assert.ok(out.flowbar && /1\s*\/\s*5/.test(out.flowbar), 'flow bar with the step chip');
  assert.ok(out.cmdk, 'command menu');
});

for (const [name, make] of [['sample (9 nodes, 3 flows)', () => clone(SAMPLE)], ['12 nodes / 5 layers / 4 flows', bigCodemap], ['4 nodes / 1 flow / no highlights', smallCodemap]]) {
  test(`layout fits the safe area and 30–60s: ${name}`, { timeout: 60_000 }, async () => {
    await withVideoPage({ codemap: make(), width: 960, height: 540 }, async (page, info) => {
      assert.ok(info.duration >= 30 && info.duration <= 60, `duration ${info.duration}`);
      assert.deepEqual(await safeAreaProblems(page), []);
    });
  });
}

// While a flow step plays, its node and the other end of the hop must be fully on
// screen: inside the 80px safe area and above the flow bar.
async function framingProblems(page) {
  return page.evaluate(() => {
    const stage = document.getElementById('stage');
    const sr = stage.getBoundingClientRect();
    const sc = sr.width / 1920;
    const bad = [];
    for (const c of window.SMC.flowChecks) {
      for (const u of [0.02, 0.35, 0.7, 0.98]) {
        const t = c.t0 + (c.t1 - c.t0) * u;
        window.SMC.seek(t);
        for (const id of c.ids) {
          const r = document.querySelector(`[data-node-id="${CSS.escape(id)}"] .smc-node-bg`).getBoundingClientRect();
          const b = [(r.left - sr.left) / sc, (r.top - sr.top) / sc, (r.right - sr.left) / sc, (r.bottom - sr.top) / sc];
          if (b[0] < 80 || b[1] < 80 || b[2] > 1840 || b[3] > window.SMC.captionTop) bad.push(`flow ${c.flow} @${t.toFixed(2)}s ${id}: ${b.map(Math.round)}`);
        }
      }
    }
    return { bad, checks: window.SMC.flowChecks.length };
  });
}

for (const [name, make] of [['sample', () => clone(SAMPLE)], ['12 nodes / 5 layers', bigCodemap], ['4 nodes / 1 flow', smallCodemap]]) {
  test(`flow camera keeps the active hop fully framed: ${name}`, { timeout: 60_000 }, async () => {
    await withVideoPage({ codemap: make(), width: 640, height: 360 }, async (page) => {
      const { bad, checks } = await framingProblems(page);
      assert.ok(checks > 0, 'template exposes framing checks');
      assert.deepEqual(bad, []);
    });
  });
}

test('degenerate codemaps (no flows, edges, stats or highlights) still render', { timeout: 60_000 }, async () => {
  const cm = {
    project: { name: 'Bare' },
    layers: [{ id: 'a', label: 'A' }, { id: 'b', label: 'B' }],
    nodes: [{ id: 'x', label: 'X', layer: 'a', kind: 'ui', files: ['x.js'] }, { id: 'y', label: 'Y', layer: 'b', kind: 'nope', files: [] }, { id: 'z', label: 'Z', layer: 'missing' }],
    flows: [{ id: 'f', title: 'Ghost', steps: [{ node: 'x', caption: 'a' }, { node: 'unknown', caption: 'b' }, { node: 'y', caption: 'c' }] }],
  };
  await withVideoPage({ codemap: cm, width: 640, height: 360 }, async (page, info) => {
    assert.ok(info.duration >= 30 && info.duration <= 60, `duration ${info.duration}`);
    for (const t of [0, 10, 20, info.duration]) await page.evaluate((s) => window.SMC.seek(s), t);
  });
});

test('seeking is order-independent (frames can be rendered in parallel)', { timeout: 60_000 }, async () => {
  await withVideoPage({ codemap: clone(SAMPLE), width: 640, height: 360 }, async (page, info) => {
    const state = () => page.evaluate(() => [...document.querySelectorAll('#stage, #stage *')].map((e) => {
      const cs = getComputedStyle(e);
      const style = (e.getAttribute('style') || '').split(';').map((d) => d.trim()).filter(Boolean).sort().join(';');
      return [style, e.getAttribute('transform'), e.getAttribute('marker-end'), e.getAttribute('viewBox'), e.getAttribute('cx'),
        cs.opacity, cs.transform, cs.filter, cs.strokeDashoffset, e.childElementCount ? '' : e.textContent].join('|');
    }).join('\n'));
    const times = [1, 6, 12.5, 14, 17, 22.5, 30, 40, 47, info.duration - 0.2];
    const forward = [];
    for (const t of times) { await page.evaluate((s) => window.SMC.seek(s), t); forward.push(await state()); }
    for (const i of [7, 2, 9, 0, 5, 3, 8, 1, 6, 4]) {
      await page.evaluate((s) => window.SMC.seek(s), times[(i + 3) % times.length]);
      await page.evaluate((s) => window.SMC.seek(s), times[i]);
      assert.equal(await state(), forward[i], `state at ${times[i]}s differs after jumping`);
    }
  });
});

test('CLI --still writes PNGs', { timeout: 60_000 }, () => {
  const out = path.join(tmp, 'cli', 'video.mp4');
  const r = spawnSync(process.execPath, [path.join(SKILL, 'scripts/render-video.mjs'), path.join(SKILL, 'examples/snapnote.codemap.json'), '--out', out, '--still', '3,20', '--width', '640', '--height', '360'], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  for (const t of ['3.00', '20.00']) {
    const png = fs.readFileSync(path.join(tmp, 'cli', `video-${t}s.png`));
    assert.deepEqual([...png.subarray(1, 4)], [0x50, 0x4e, 0x47]);
  }
});
