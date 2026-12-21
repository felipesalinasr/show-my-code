/*
 * Show My Code — shared UI kit (browser only, plain script, no imports/exports).
 * The single source of truth for the app's components. The map page (templates/map.html) and the
 * explainer video render the SAME markup from these builders, styled by shared/ui.css, so they
 * can never drift apart. Needs shared/layout.js + shared/render.js loaded first.
 *
 * Safety: DOM APIs + textContent only, never innerHTML with data; styles only via CSSOM.
 * No event listeners: pages wire behaviour on top (map.html delegates on the data-* hooks below).
 * Deterministic rendering: put class "smc-static" on <body> to switch off all CSS motion.
 *
 *   const L = SMCLayout.layout(codemap);
 *   const m = SMCUI.model(codemap, L, { mod: '⌘' });        // derived data every builder takes
 *
 * Primitives
 *   SMCUI.icon(name, size=16)             <svg class="i">         names: Object.keys(SMCUI.ICONS)
 *   SMCUI.kindIcon(kind, size=16)         <svg class="i">         part kinds: ui api logic data auth external config job util
 *   SMCUI.kbd(key) · SMCUI.kbds('⌘ K')    <kbd> · <span class="kbds">
 *   SMCUI.button(o)                       <button|a class="btn primary|secondary|ghost [sm] [icon]">
 *        o = { label, icon, variant='secondary', size:'sm', iconOnly, id, tip, kbd, tipSide, pill, href, download,
 *              ariaLabel, disabled, attrs:{…} }
 *   SMCUI.toast(text, kind)               <div class="toast">     kind 'success' (default) | 'info'
 *   SMCUI.toastStack()                    <div class="toasts">    bottom-right container
 *   SMCUI.tooltip(text, kbd, el?)         <div class="tip">       add class "show" to make it visible
 *   SMCUI.brandMark(size)                 inline <svg class="brand"> of the Show My Code icon
 *
 * App frame (inverted L)
 *   SMCUI.frame(m, o) -> { app, sidebar, header, inset, grid, svg, zoom, flowbar, details }
 *        app  <div class="smc-app">        size it from the page (map.html: position:fixed; inset:0)
 *        svg  <svg class="map" id="map">   empty slot for SMCRender.renderMap(svg, cm, L, …)
 *        o = { brandIcon: 'data:…', activeNode, activeFlow, details: SMCUI.detailsPart(m,id)|…Overview(m),
 *              flow: { fi, step, progress, playing, ended }, sidebarHidden, zoomPct: '93%', videoDuration: '1:00' }
 *   SMCUI.sidebarJourneys(m, { activeFlow })  <section class="sb-sec" id="sec-journeys">  rows button.sb-row.journey[data-flow]
 *   SMCUI.sidebarParts(m, { activeNode })     <section class="sb-sec" id="sec-parts">     rows button.sb-row.part[data-node]
 *   SMCUI.sidebarNotes(m)                     <section class="sb-sec" id="sec-notes">     rows button.sb-row.note[data-note]
 * Details panel (Linear issue sidebar) — returns { head: div.dt-head, body: div.dt-body, view }
 *   SMCUI.detailsOverview(m, { flashNote })
 *   SMCUI.detailsPart(m, nodeId)              hooks: [data-action=back|close-details] [data-copy] [data-node] [data-flow][data-step]
 *   SMCUI.setDetails(detailsAside, view)      swap a view in; open the panel with inset.classList.add('dt-open')
 * Command menu (⌘K)
 *   SMCUI.search(m, query, { actions, assets }) -> [[groupTitle, items]]  (Parts · Journeys · Files · Actions · Export)
 *   SMCUI.commandMenu(m, { query, active, assets })   <dialog class="cmdk" id="cmdk"> with results filled in
 *   SMCUI.fillCommandList(listEl, m, groups, { query, active }) -> [{ it, row }]   rows div.cmdk-row[data-index]
 * Journey playback
 *   SMCUI.flowBar(m, fi, step, { progress, playing, ended })   <div class="flowbar" id="flowbar"> (fi == null → hidden shell)
 *   SMCUI.updateFlowBar(el, m, fi, step, st) · SMCUI.flowProgress(el, step, p 0..1)
 * Popovers + dialogs
 *   SMCUI.displayPopover({ labels, paths, dim, details })   <div class="popover" id="display-pop">  (+ class "open", left/top)
 *   SMCUI.projectMenu(m)                    <div class="popover menu" id="ws-menu">       rows [data-action]
 *   SMCUI.exportMenu(m, assets)             <div class="popover menu export" id="export-menu">  rows a.menu-row[data-export]
 *   SMCUI.exportItems(m, assets)            the 5 export entries (map.png, map-light.png, map.svg, report.pdf, video.mp4)
 *   SMCUI.explainerDialog(m, { music })     <dialog class="dlg vm" id="vm">
 *   SMCUI.shortcutsDialog(m)                <dialog class="dlg keys" id="keys">
 * Shared rows + primitives (the sidebar, details panel and the one-pager all build these)
 *   SMCUI.chip(text) · SMCUI.chips(list) · SMCUI.dot(color)   <span class="chip"> · <div class="chips"> · <span class="dot">
 *   SMCUI.section(title, count?)          <section class="dt-sec"> with <h3 class="dt-sec-h"> (+ <span class="n">)
 *   SMCUI.layerHead(column, count)        <div class="sb-group">  layer dot + label + count (column from L.columns)
 *   SMCUI.partRow(m, id, o)               <button|div class="sb-row part" data-node>  kind icon (layer color) + label + loc
 *        o = { active, tag:'div', iconSize, path: true → <span class="path" data-full> (first key file),
 *              summary: true → <span class="sum"> }
 *   SMCUI.journeyRow(m, fi, o)            <button|div class="sb-row journey" data-flow>  play glyph + title + step count
 *        o = { active, tag:'div', iconSize, long: true → meta reads "5 steps" }
 *   SMCUI.noteRow(text, o)                <li class="dt-row note">  bulb + text (paths become <code>); o = { flash, iconSize }
 *   SMCUI.languages(m, o)                 <div class="langs">  .lb-track bar + .legend; o = { mono: true } → ink ramp, not layer hues
 * Document components (the one-pager; the app may use them later). Sizes read --doc-* custom properties.
 *   SMCUI.statBand(m, o)                  <div class="statband">  number cells (.num + .cap) + a language cell
 *        cells: files and lines when known, then parts and layers; connections / journeys fill in when stats are missing
 *        o = { mono: true } (language bar in the ink ramp)
 *   SMCUI.journey(m, fi, o)               <div class="journey">  journeyRow(…, { tag:'div', long }) + <ol class="jsteps">
 *        (numbered rings on a rail: <span class="jn"> + <span class="jt"><b>part</b> caption</span>) + <p class="jchain">
 *        ("A → B → C"). Add class "as-chain" to any ancestor to show the chain line instead of the steps.
 *   Wrap document pages in class "smc-doc" (shared/ui.css) to lay these rows out as print/document rows.
 * Map (on top of SMCRender.renderMap refs)
 *   SMCUI.decorateMap(refs, m) -> { under, over, labels }   selection halos + edge-label layer above cards
 *   SMCUI.applyMapState(refs, m, { hover, selected, flow: { fi, step, arrived }, dim = true, labels = false })
 *   SMCUI.hopFx(m, hop, { under, over }) -> { set(p), arrive(), remove(), total, ghost }   flow pulse (hop from SMCLayout.flowPath)
 *   SMCUI.ripple(m, nodeId, layer) -> { set(p), remove() }                                arrival ring
 */
(function (root) {
  'use strict';

  var NS = 'http://www.w3.org/2000/svg';
  function R() { return root.SMCRender; }

  // ------------------------------------------------------------------ helpers
  function str(v) { return v == null ? '' : String(v); }
  function isNum(n) { return typeof n === 'number' && isFinite(n); }
  function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }
  function fmt(n) { return Number(n).toLocaleString('en-US'); }
  function fmtK(n) {
    if (!isNum(n)) return '';
    if (n >= 9950) return Math.round(n / 1000) + 'k';
    if (n >= 1000) return (Math.round(n / 100) / 10).toFixed(1).replace(/\.0$/, '') + 'k';
    return String(Math.round(n));
  }
  function pct(share) { var p = share * 100; return (p > 0 && p < 1 ? '<1' : Math.round(p)) + '%'; }
  function h(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = String(text);
    return e;
  }
  function attrs(el, o) {
    if (o) Object.keys(o).forEach(function (k) {
      var v = o[k];
      if (v == null || v === false) return;
      el.setAttribute(k, v === true ? '' : String(v));
    });
    return el;
  }
  function clear(el) { while (el.firstChild) el.removeChild(el.firstChild); }
  function rgbOf(hex) {
    var mm = /^#?([0-9a-f]{6})$/i.exec(str(hex));
    if (!mm) return [138, 143, 152];
    var n = parseInt(mm[1], 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  }
  function mixHex(a, b, t) {
    var x = rgbOf(a), y = rgbOf(b);
    return 'rgb(' + Math.round(x[0] + (y[0] - x[0]) * t) + ',' + Math.round(x[1] + (y[1] - x[1]) * t) + ',' + Math.round(x[2] + (y[2] - x[2]) * t) + ')';
  }
  function slug(s) { return str(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'app'; }

  // ------------------------------------------------------------------ icons (16px grid; static strings, never data)
  var ICONS = {
    search: { d: 'M7.25 2.75a4.5 4.5 0 1 0 0 9 4.5 4.5 0 0 0 0-9z M10.5 10.5l3 3' },
    chevron: { d: 'M4.75 6.5 8 9.75l3.25-3.25' },
    caret: { d: 'M5 6.5h6L8 10z', fill: true },
    'play-fill': { d: 'M5 3.9v8.2c0 .55.6.88 1.06.58l6.3-4.1a.7.7 0 0 0 0-1.16l-6.3-4.1A.69.69 0 0 0 5 3.9z', fill: true },
    pause: { d: 'M4.75 3.25h2.25v9.5H4.75z M9 3.25h2.25v9.5H9z', fill: true },
    prev: { d: 'M4.25 3.75v8.5 M11.75 4.4v7.2c0 .42-.47.66-.8.42L6 8.42a.52.52 0 0 1 0-.84l4.95-3.6c.33-.24.8 0 .8.42z' },
    next: { d: 'M11.75 3.75v8.5 M4.25 4.4v7.2c0 .42.47.66.8.42L10 8.42a.52.52 0 0 0 0-.84L5.05 3.98c-.33-.24-.8 0-.8.42z' },
    replay: { d: 'M3.25 8a4.75 4.75 0 1 0 1.4-3.37 M3.25 3.25v2.5h2.5' },
    close: { d: 'M4.5 4.5l7 7 M11.5 4.5l-7 7' },
    plus: { d: 'M8 3.5v9 M3.5 8h9' },
    minus: { d: 'M3.5 8h9' },
    fit: { d: 'M2.75 6V2.75H6 M10 2.75h3.25V6 M13.25 10v3.25H10 M6 13.25H2.75V10' },
    copy: { d: 'M6.25 5.75h6a1 1 0 0 1 1 1v6a1 1 0 0 1-1 1h-6a1 1 0 0 1-1-1v-6a1 1 0 0 1 1-1z M10.75 5.75V3.75a1 1 0 0 0-1-1h-6a1 1 0 0 0-1 1v6a1 1 0 0 0 1 1h1.5' },
    check: { d: 'M3.5 8.25 6.5 11.25 12.5 4.75', w: 1.75 },
    'check-circle': { d: 'M8 1.75a6.25 6.25 0 1 0 0 12.5 6.25 6.25 0 0 0 0-12.5z M5.4 8.2l1.8 1.8 3.4-3.7' },
    info: { d: 'M8 1.75a6.25 6.25 0 1 0 0 12.5 6.25 6.25 0 0 0 0-12.5z M8 7.25v3.75 M8 5h.01', w: 1.6 },
    file: { d: 'M4.25 2.25h4.5l3 3v8.5h-7.5z M8.75 2.25v3h3' },
    folder: { d: 'M2.25 4.25a1 1 0 0 1 1-1h2.9l1.5 1.5h5.1a1 1 0 0 1 1 1v6.5a1 1 0 0 1-1 1H3.25a1 1 0 0 1-1-1z' },
    back: { d: 'M12.75 8h-9.5 M7 4.25 3.25 8 7 11.75' },
    arrow: { d: 'M3.25 8h9.5 M9 4.25 12.75 8 9 11.75' },
    sliders: { d: 'M2.25 5h6.25 M12.5 5h1.25 M2.25 11h1.25 M7.5 11h6.25 M10.5 3.25v3.5 M5.5 9.25v3.5' },
    panel: { d: 'M3.25 2.75h9.5a1 1 0 0 1 1 1v8.5a1 1 0 0 1-1 1h-9.5a1 1 0 0 1-1-1v-8.5a1 1 0 0 1 1-1z M10 2.75v10.5' },
    sidebar: { d: 'M3.25 2.75h9.5a1 1 0 0 1 1 1v8.5a1 1 0 0 1-1 1h-9.5a1 1 0 0 1-1-1v-8.5a1 1 0 0 1 1-1z M6 2.75v10.5' },
    lock: { d: 'M4.25 7.25h7.5v6h-7.5z M5.75 7.25V5.5a2.25 2.25 0 0 1 4.5 0v1.75' },
    download: { d: 'M8 2.5v7.75 M4.75 7.25 8 10.5l3.25-3.25 M3 13.25h10' },
    film: { d: 'M3.25 3.25h9.5a1 1 0 0 1 1 1v7.5a1 1 0 0 1-1 1h-9.5a1 1 0 0 1-1-1v-7.5a1 1 0 0 1 1-1z M6.75 6.1v3.8L10 8z' },
    bulb: { d: 'M6 11.75h4 M6.5 13.75h3 M8 2.25a4 4 0 0 0-2.35 7.24c.36.26.6.66.6 1.1v.16h3.5v-.16c0-.44.24-.84.6-1.1A4 4 0 0 0 8 2.25z' },
    keyboard: { d: 'M2.75 4.25h10.5a.5.5 0 0 1 .5.5v6.5a.5.5 0 0 1-.5.5H2.75a.5.5 0 0 1-.5-.5v-6.5a.5.5 0 0 1 .5-.5z M4.75 6.75h.01 M7.25 6.75h.01 M9.75 6.75h.01 M11.25 6.75h.01 M5.5 9.25h5' },
    reset: { d: 'M2.75 8a5.25 5.25 0 1 0 1.54-3.71 M2.75 2.75v2.5h2.5' },
    tag: { d: 'M2.75 3.75v3.6c0 .27.1.52.3.7l5.4 5.4a1 1 0 0 0 1.4 0l3.1-3.1a1 1 0 0 0 0-1.4l-5.4-5.4a1 1 0 0 0-.7-.3h-3.6a.5.5 0 0 0-.5.5z M5.5 5.5h.01' },
    overview: { d: 'M2.75 3.25h10.5 M2.75 6.5h10.5 M2.75 9.75h6.5 M2.75 13h4' },
    music: { d: 'M6 11.75V4.25l7-1.5v7.5 M6 11.75a1.75 1.75 0 1 1-3.5 0 1.75 1.75 0 0 1 3.5 0z M13 10.25a1.75 1.75 0 1 1-3.5 0 1.75 1.75 0 0 1 3.5 0z' },
    image: { d: 'M3.25 2.75h9.5a1 1 0 0 1 1 1v8.5a1 1 0 0 1-1 1h-9.5a1 1 0 0 1-1-1v-8.5a1 1 0 0 1 1-1z M2.25 10.75l3-3 2.75 2.75 1.75-1.75 4 4 M10.25 6h.01' },
    sun: { d: 'M8 5.25a2.75 2.75 0 1 0 0 5.5 2.75 2.75 0 0 0 0-5.5z M8 1.75V3 M8 13v1.25 M1.75 8H3 M13 8h1.25 M3.6 3.6l.9.9 M11.5 11.5l.9.9 M3.6 12.4l.9-.9 M11.5 4.5l.9-.9' },
    vector: { d: 'M2.25 10.75h3v3h-3z M10.75 2.25h3v3h-3z M5.25 12.25c4.5 0 1-8.5 5.5-8.5 M2.75 10.75V5.5 M5.5 2.75h5.25' },
    report: { d: 'M4.25 2.25h4.5l3 3v8.5h-7.5z M8.75 2.25v3h3 M6.25 8.5h3.5 M6.25 11h3.5' }
  };
  function icon(name, size, sw) {
    var def = ICONS[name] || ICONS.info;
    var s = document.createElementNS(NS, 'svg');
    s.setAttribute('viewBox', '0 0 16 16');
    s.setAttribute('width', size || 16);
    s.setAttribute('height', size || 16);
    s.setAttribute('class', 'i');
    s.setAttribute('aria-hidden', 'true');
    s.setAttribute('focusable', 'false');
    var p = document.createElementNS(NS, 'path');
    p.setAttribute('d', def.d);
    if (def.fill) p.setAttribute('fill', 'currentColor');
    else {
      p.setAttribute('fill', 'none');
      p.setAttribute('stroke', 'currentColor');
      p.setAttribute('stroke-width', sw || def.w || 1.5);
      p.setAttribute('stroke-linecap', 'round');
      p.setAttribute('stroke-linejoin', 'round');
    }
    s.appendChild(p);
    return s;
  }
  function kindIcon(kind, size) {
    var s = document.createElementNS(NS, 'svg');
    s.setAttribute('viewBox', '0 0 24 24');
    s.setAttribute('width', size || 16);
    s.setAttribute('height', size || 16);
    s.setAttribute('class', 'i');
    s.setAttribute('aria-hidden', 'true');
    var p = document.createElementNS(NS, 'path');
    p.setAttribute('d', R().ICONS[kind] || R().ICONS.util);
    p.setAttribute('fill', 'none');
    p.setAttribute('stroke', 'currentColor');
    p.setAttribute('stroke-width', '2');
    p.setAttribute('stroke-linecap', 'round');
    p.setAttribute('stroke-linejoin', 'round');
    s.appendChild(p);
    return s;
  }
  function iconSize(name) { return name === 'play-fill' ? 14 : 16; }
  function brandMark(size) {
    var s = document.createElementNS(NS, 'svg');
    attrs(s, { viewBox: '0 0 100 100', width: size || 16, height: size || 16, class: 'brand', 'aria-hidden': 'true', focusable: 'false' });
    var bg = document.createElementNS(NS, 'rect');
    attrs(bg, { width: 100, height: 100, rx: 25, fill: '#0050f0' });
    var br = document.createElementNS(NS, 'path');
    attrs(br, { d: 'M31 32 13 50 31 68M69 32 87 50 69 68', stroke: '#fff', 'stroke-width': 6, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', fill: 'none' });
    var pl = document.createElementNS(NS, 'path');
    attrs(pl, { d: 'M42 37 64 50 42 63Z', fill: '#fff', stroke: '#fff', 'stroke-width': 3, 'stroke-linejoin': 'round' });
    s.appendChild(bg); s.appendChild(br); s.appendChild(pl);
    return s;
  }

  // ------------------------------------------------------------------ primitives
  function chip(text) { return h('span', 'chip', text); }
  function chips(list) {
    var w = h('div', 'chips');
    (Array.isArray(list) ? list : []).map(str).filter(function (s) { return s.trim(); }).forEach(function (s) { w.appendChild(chip(s)); });
    return w;
  }
  function dot(color) {
    var d = h('span', 'dot');
    if (color) d.style.background = color;
    return d;
  }
  function kbd(k) { return h('kbd', null, k); }
  function kbds(spec) {
    var w = h('span', 'kbds');
    str(spec).split(' ').filter(Boolean).forEach(function (k) { w.appendChild(kbd(k)); });
    return w;
  }
  function button(o) {
    o = o || {};
    var b = h(o.href !== undefined ? 'a' : 'button', 'btn ' + (o.variant || 'secondary') + (o.iconOnly ? ' icon' : '') + (o.size === 'sm' ? ' sm' : ''));
    if (b.tagName === 'BUTTON') b.type = 'button';
    if (o.href) b.setAttribute('href', o.href);
    if (o.download != null) b.setAttribute('download', o.download === true ? '' : o.download);
    attrs(b, { id: o.id, 'aria-label': o.ariaLabel, 'data-tip': o.tip, 'data-kbd': o.kbd, 'data-tip-side': o.tipSide });
    if (o.disabled) { if (b.tagName === 'BUTTON') b.disabled = true; else b.setAttribute('aria-disabled', 'true'); }
    attrs(b, o.attrs);
    if (o.icon) b.appendChild(icon(o.icon, o.iconSize || iconSize(o.icon)));
    if (o.label != null && !o.iconOnly) b.appendChild(h('span', 'txt', o.label));
    if (o.pill !== undefined) { var p = h('span', 'pill', o.pill || ''); if (o.pillId) p.id = o.pillId; if (!o.pill) p.hidden = true; b.appendChild(p); }
    return b;
  }
  function toast(text, kind) {
    var t = h('div', 'toast');
    var ic = h('span', 'ic' + (kind === 'info' ? ' info' : ''));
    ic.appendChild(icon(kind === 'info' ? 'info' : 'check-circle'));
    t.appendChild(ic);
    t.appendChild(h('span', 't', text));
    return t;
  }
  function toastStack() {
    var w = h('div', 'toasts');
    w.id = 'toasts';
    attrs(w, { role: 'status', 'aria-live': 'polite' });
    return w;
  }
  function tooltip(text, kbdSpec, el) {
    el = el || h('div', 'tip');
    el.setAttribute('role', 'tooltip');
    clear(el);
    if (text) el.appendChild(h('span', 't', text));
    if (kbdSpec) el.appendChild(kbds(kbdSpec));
    return el;
  }

  // ------------------------------------------------------------------ model (derived data)
  var KIND = { ui: 'UI', api: 'API', logic: 'Logic', data: 'Data', auth: 'Auth', external: 'External service', config: 'Config', job: 'Background job', util: 'Utility' };
  var LANG_COLORS = ['#9b8afb', '#26b5ce', '#f2c94c', '#f2994a', '#4cb782'];
  function model(cm, L, opts) {
    opts = opts || {};
    cm = cm || {};
    var P = cm.project || {};
    var nodeIds = Object.keys(L.nodes);
    var palette = (root.SMCLayout && root.SMCLayout.PALETTE) || ['#9B8AFB'];
    var nav = typeof navigator !== 'undefined' ? (navigator.platform || navigator.userAgent || '') : '';
    var m = { cm: cm, L: L, P: P, nodeIds: nodeIds };
    m.pname = str(P.name).trim() || 'Your app';
    m.initial = (Array.from(m.pname)[0] || '?').toUpperCase();
    m.slug = slug(m.pname);
    m.mod = opts.mod || (/Mac|iPhone|iPad|iPod/i.test(nav) ? '\u2318' : 'Ctrl');
    m.nd = function (id) { return (L.nodes[id] && L.nodes[id].node) || {}; };
    m.label = function (id) { return str(m.nd(id).label || id); };
    m.color = function (id) { return (L.nodes[id] && L.nodes[id].color) || palette[0]; };
    m.column = function (id) { var n = L.nodes[id]; return n ? (L.columns[n.col] || {}) : {}; };
    m.kindLabel = function (k) { return KIND[k] || (k ? str(k).charAt(0).toUpperCase() + str(k).slice(1) : 'Part'); };
    m.files = function (id) { return (Array.isArray(m.nd(id).files) ? m.nd(id).files : []).map(str).filter(Boolean); };
    m.neighbors = {}; m.outs = {}; m.ins = {};
    nodeIds.forEach(function (id) { m.neighbors[id] = new Set(); m.outs[id] = []; m.ins[id] = []; });
    L.edges.forEach(function (e) {
      m.neighbors[e.from].add(e.to); m.neighbors[e.to].add(e.from);
      m.outs[e.from].push(e); m.ins[e.to].push(e);
    });
    m.flows = (Array.isArray(cm.flows) ? cm.flows : []).map(function (f, i) {
      var steps = (f && Array.isArray(f.steps) ? f.steps : []).filter(function (s) { return s && L.nodes[s.node]; });
      return { id: str(f && f.id) || 'flow-' + i, title: str(f && f.title) || 'Journey ' + (i + 1), steps: steps };
    }).filter(function (f) { return f.steps.length > 0; });
    m.flows.forEach(function (f) { f.color = m.color(f.steps[0].node); });
    m.highlights = (Array.isArray(cm.highlights) ? cm.highlights : []).filter(function (s) { return typeof s === 'string' && s.trim(); }).slice(0, 3);
    m.stats = P.stats || {};
    m.totalLines = isNum(m.stats.lines) && m.stats.lines > 0 ? m.stats.lines : 0;
    m.langs = (Array.isArray(m.stats.languages) ? m.stats.languages : [])
      .filter(function (l) { return l && l.name && isNum(l.share) && l.share > 0; })
      .slice().sort(function (a, b) { return b.share - a.share; }).slice(0, 5);
    var hopCache = {};
    m.hops = function (fi) {
      if (!hopCache[fi]) hopCache[fi] = root.SMCLayout.flowPath(cm, L, m.flows[fi]);
      return hopCache[fi];
    };
    return m;
  }
  function langBar(m, width, tips) {
    var track = h('span', 'lb');
    track.style.width = width + 'px';
    var total = m.langs.reduce(function (s, l) { return s + l.share; }, 0);
    var denom = Math.max(1, total);
    m.langs.forEach(function (l, i) {
      var seg = h('span');
      seg.style.setProperty('--c', LANG_COLORS[i % LANG_COLORS.length]);
      seg.style.flex = (l.share / denom).toFixed(4) + ' 1 0';
      if (i === 0) seg.style.borderRadius = '2px 0 0 2px';
      if (tips) seg.setAttribute('data-tip', str(l.name) + ' \u00b7 ' + pct(l.share));
      track.appendChild(seg);
    });
    if (total < 0.985) {
      var rest = h('span');
      rest.style.setProperty('--c', 'var(--smc-surface-4)');
      rest.style.flex = (1 - total).toFixed(4) + ' 1 0';
      if (tips) rest.setAttribute('data-tip', 'Other \u00b7 ' + pct(1 - total));
      track.appendChild(rest);
    }
    var last = track.lastChild;
    if (last) last.style.borderRadius = (track.children.length === 1 ? '2px' : '0 2px 2px 0');
    track.setAttribute('role', 'img');
    track.setAttribute('aria-label', 'Languages: ' + m.langs.map(function (l) { return str(l.name) + ' ' + pct(l.share); }).join(', '));
    return track;
  }

  // Monochrome ink ramp (token-driven, so it works on dark and light): for documents, where a
  // language must never read as a layer color.
  var LANG_MONO = ['var(--smc-ink-muted)', 'var(--smc-ink-subtle)', 'var(--smc-ink-tertiary)', 'var(--smc-hairline-tertiary)', 'var(--smc-hairline-strong)'];
  function languages(m, o) {
    o = o || {};
    var pal = o.mono ? LANG_MONO : LANG_COLORS;
    var lw = h('div', 'langs');
    var tr = h('div', 'lb-track');
    var total = m.langs.reduce(function (s, l) { return s + l.share; }, 0);
    m.langs.forEach(function (l, i) {
      var seg = h('span');
      seg.style.background = pal[i % pal.length];
      seg.style.flex = (l.share / Math.max(1, total)).toFixed(4) + ' 1 0';
      tr.appendChild(seg);
    });
    if (total < 0.985) { var rest = h('span'); rest.style.background = 'var(--smc-surface-4)'; rest.style.flex = (1 - total).toFixed(4) + ' 1 0'; tr.appendChild(rest); }
    lw.appendChild(tr);
    var lg = h('div', 'legend');
    m.langs.forEach(function (l, i) {
      var it = h('span');
      it.appendChild(dot(pal[i % pal.length]));
      it.appendChild(document.createTextNode(str(l.name)));
      it.appendChild(h('em', null, pct(l.share)));
      lg.appendChild(it);
    });
    lw.appendChild(lg);
    return lw;
  }

  // ------------------------------------------------------------------ shared rows
  function layerHead(c, count) {
    var grp = h('div', 'sb-group');
    var gi = h('span', 'ic');
    gi.appendChild(dot(c.color));
    grp.appendChild(gi);
    grp.appendChild(h('span', 'lbl', str(c.label || c.id)));
    grp.appendChild(h('span', 'meta', count));
    return grp;
  }
  function partRow(m, id, o) {
    o = o || {};
    var b = h(o.tag || 'button', 'sb-row part' + (o.active ? ' active' : ''));
    if (b.tagName === 'BUTTON') b.type = 'button';
    b.setAttribute('data-node', id);
    if (o.active) b.setAttribute('aria-current', 'true');
    var ic = h('span', 'ic');
    ic.style.color = m.color(id);
    ic.appendChild(kindIcon(m.nd(id).kind, o.iconSize || 16));
    b.appendChild(ic);
    b.appendChild(h('span', 'lbl', m.label(id)));
    if (o.path) {
      var f = m.files(id)[0] || '';
      var pa = h('span', 'path', f);
      pa.setAttribute('data-full', f);
      b.appendChild(pa);
    }
    var loc = m.nd(id).loc;
    b.appendChild(h('span', 'meta', isNum(loc) ? fmtK(loc) : ''));
    if (isNum(loc)) b.setAttribute('aria-label', m.label(id) + ', ' + fmt(loc) + ' lines of code');
    if (o.summary) {
      var sm = str(m.nd(id).summary).trim();
      if (sm) b.appendChild(h('span', 'sum', sm));
    }
    return b;
  }
  function journeyRow(m, fi, o) {
    o = o || {};
    var f = m.flows[fi];
    var b = h(o.tag || 'button', 'sb-row journey' + (o.active ? ' active' : ''));
    if (b.tagName === 'BUTTON') b.type = 'button';
    b.id = 'journey-' + fi;
    b.setAttribute('data-flow', fi);
    var ic = h('span', 'ic');
    ic.style.color = f.color;
    ic.appendChild(icon('play-fill', o.iconSize || 14));
    b.appendChild(ic);
    b.appendChild(h('span', 'lbl', f.title));
    var n = f.steps.length;
    b.appendChild(h('span', 'meta', o.long ? n + (n === 1 ? ' step' : ' steps') : n));
    b.setAttribute('aria-label', 'Play journey: ' + f.title + ', ' + n + (n === 1 ? ' step' : ' steps'));
    return b;
  }
  function noteRow(text, o) {
    o = o || {};
    var li = h('li', 'dt-row note' + (o.flash ? ' flash' : ''));
    if (o.index != null) li.setAttribute('data-note', o.index);
    var ic = h('span', 'ic');
    ic.appendChild(icon('bulb', o.iconSize));
    li.appendChild(ic);
    li.appendChild(richText(text));
    return li;
  }

  // ------------------------------------------------------------------ document components (one-pager)
  function statBand(m, o) {
    o = o || {};
    var L = m.L, st = m.stats || {};
    var cells = [];
    var count = function (v) { return isNum(v) && v >= 0; };
    if (count(st.files)) cells.push([fmt(Math.round(st.files)), st.files === 1 ? 'File' : 'Files']);
    if (count(st.lines)) cells.push([fmt(Math.round(st.lines)), st.lines === 1 ? 'Line of code' : 'Lines of code']);
    cells.push([String(m.nodeIds.length), m.nodeIds.length === 1 ? 'Part' : 'Parts']);
    cells.push([String(L.columns.length), L.columns.length === 1 ? 'Layer' : 'Layers']);
    if (cells.length < 4) cells.push([String(L.edges.length), L.edges.length === 1 ? 'Connection' : 'Connections']);
    if (cells.length < 4) cells.push([String(m.flows.length), m.flows.length === 1 ? 'Journey' : 'Journeys']);
    var band = h('div', 'statband' + (m.langs.length ? '' : ' nolang'));
    cells.forEach(function (c) {
      var cell = h('div', 'cell');
      cell.appendChild(h('div', 'num', c[0]));
      cell.appendChild(h('div', 'cap', c[1]));
      band.appendChild(cell);
    });
    if (m.langs.length) {
      var lc = h('div', 'cell langs-cell');
      var lw = languages(m, { mono: o.mono });
      lw.setAttribute('role', 'img');
      lw.setAttribute('aria-label', 'Languages: ' + m.langs.map(function (l) { return str(l.name) + ' ' + pct(l.share); }).join(', '));
      lc.appendChild(lw);
      band.appendChild(lc);
    }
    return band;
  }
  function journey(m, fi, o) {
    o = o || {};
    var f = m.flows[fi];
    var wrap = h('div', 'journey');
    wrap.setAttribute('data-flow', fi);
    wrap.appendChild(journeyRow(m, fi, { tag: 'div', long: true, iconSize: o.iconSize || 12 }));
    var ol = h('ol', 'jsteps');
    var chain = h('p', 'jchain');
    f.steps.forEach(function (s, i) {
      var label = m.label(s.node);
      var li = h('li', 'jstep');
      li.appendChild(h('span', 'jn', String(i + 1)));
      var t = h('span', 'jt');
      t.appendChild(h('b', null, label));
      var cap = str(s.caption).trim();
      if (cap) t.appendChild(document.createTextNode(cap));
      li.appendChild(t);
      ol.appendChild(li);
      var seg = h('span', 'seg');
      seg.appendChild(h('b', null, label));
      if (i < f.steps.length - 1) seg.appendChild(h('span', 'ar', '\u2192'));
      chain.appendChild(seg);
      if (i < f.steps.length - 1) chain.appendChild(document.createTextNode(' '));
    });
    wrap.appendChild(ol);
    wrap.appendChild(chain);
    return wrap;
  }

  // ------------------------------------------------------------------ sidebar
  function sbSection(id, title, listTag, listId) {
    var sec = h('section', 'sb-sec');
    sec.id = id;
    var hd = h('button', 'sb-sec-h');
    hd.type = 'button';
    attrs(hd, { 'aria-expanded': 'true', 'aria-controls': listId });
    hd.appendChild(h('span', null, title));
    var caret = h('span', 'caret');
    caret.appendChild(icon('caret', 14));
    hd.appendChild(caret);
    var list = h(listTag, 'sb-list');
    list.id = listId;
    sec.appendChild(hd);
    sec.appendChild(list);
    return { sec: sec, list: list };
  }
  function sidebarJourneys(m, o) {
    o = o || {};
    var s = sbSection('sec-journeys', 'Journeys', 'ul', 'journey-list');
    m.flows.forEach(function (f, fi) {
      var li = h('li');
      li.appendChild(journeyRow(m, fi, { active: o.activeFlow === fi }));
      s.list.appendChild(li);
    });
    if (!m.flows.length) s.sec.hidden = true;
    return s.sec;
  }
  function sidebarParts(m, o) {
    o = o || {};
    var L = m.L;
    var s = sbSection('sec-parts', 'Parts', 'div', 'part-list');
    L.columns.forEach(function (c) {
      var ids = m.nodeIds.filter(function (id) { return L.nodes[id].col === c.index; })
        .sort(function (a, b) { return L.nodes[a].row - L.nodes[b].row; });
      if (!ids.length) return;
      s.list.appendChild(layerHead(c, ids.length));
      var ul = h('ul');
      ids.forEach(function (id) {
        var li = h('li');
        li.appendChild(partRow(m, id, { active: o.activeNode === id }));
        ul.appendChild(li);
      });
      s.list.appendChild(ul);
    });
    return s.sec;
  }
  function sidebarNotes(m) {
    var s = sbSection('sec-notes', 'Worth knowing', 'ul', 'note-list');
    m.highlights.forEach(function (text, i) {
      var li = h('li');
      var b = h('button', 'sb-row note');
      b.type = 'button';
      b.setAttribute('data-note', i);
      var ic = h('span', 'ic');
      ic.appendChild(icon('bulb'));
      b.appendChild(ic);
      b.appendChild(h('span', 'lbl', text));
      b.setAttribute('data-tip', text);
      li.appendChild(b);
      s.list.appendChild(li);
    });
    if (!m.highlights.length) s.sec.hidden = true;
    return s.sec;
  }
  function sidebar(m, o) {
    o = o || {};
    var sb = h('aside', 'sb');
    sb.id = 'sb';
    sb.setAttribute('aria-label', 'Sidebar');
    var top = h('div', 'sb-top');
    var ws = h('button', 'ws');
    ws.type = 'button';
    ws.id = 'ws';
    attrs(ws, { 'aria-haspopup': 'menu', 'aria-expanded': 'false', 'aria-controls': 'ws-menu' });
    var av = h('span', 'ws-av', m.initial);
    av.id = 'ws-av';
    av.setAttribute('aria-hidden', 'true');
    var nm = h('span', 'ws-name', m.pname);
    nm.id = 'ws-name';
    var chev = h('span', 'ws-chev');
    chev.appendChild(icon('chevron', 14));
    ws.appendChild(av); ws.appendChild(nm); ws.appendChild(chev);
    var search = h('button', 'sb-row sb-search');
    search.type = 'button';
    search.id = 'sb-search';
    search.setAttribute('aria-label', 'Search parts, files and journeys');
    var sic = h('span', 'ic');
    sic.appendChild(icon('search'));
    var sk = h('span');
    sk.id = 'sb-search-kbd';
    sk.appendChild(kbds(m.mod + ' K'));
    search.appendChild(sic); search.appendChild(h('span', 'lbl', 'Search')); search.appendChild(sk);
    top.appendChild(ws); top.appendChild(search);
    var nav = h('nav', 'sb-scroll');
    nav.setAttribute('aria-label', 'Map contents');
    nav.appendChild(sidebarJourneys(m, o));
    nav.appendChild(sidebarParts(m, o));
    nav.appendChild(sidebarNotes(m));
    var foot = h('div', 'sb-foot');
    if (o.brandIcon) {
      var img = h('img');
      attrs(img, { src: o.brandIcon, alt: '', width: 16, height: 16 });
      foot.appendChild(img);
    } else foot.appendChild(brandMark(16));
    var made = h('span', null, 'Made with ');
    made.appendChild(h('b', null, 'Show My Code'));
    foot.appendChild(made);
    sb.appendChild(top); sb.appendChild(nav); sb.appendChild(foot);
    return sb;
  }

  // ------------------------------------------------------------------ view header
  function viewHeader(m, o) {
    o = o || {};
    var vh = h('header', 'vh');
    vh.id = 'vh';
    var show = button({ variant: 'ghost', iconOnly: true, icon: 'sidebar', id: 'sb-show', ariaLabel: 'Show sidebar', tip: 'Show sidebar', kbd: '[' });
    show.hidden = !o.sidebarHidden;
    var crumbs = h('nav', 'crumbs');
    crumbs.setAttribute('aria-label', 'Breadcrumb');
    var proj = h('button', 'crumb', m.pname);
    proj.type = 'button';
    proj.id = 'crumb-project';
    proj.setAttribute('data-tip', 'Project overview');
    var sep = h('span', 'crumb-sep', '/');
    sep.setAttribute('aria-hidden', 'true');
    var here = h('span', 'crumb', 'Map');
    here.setAttribute('aria-current', 'page');
    crumbs.appendChild(proj); crumbs.appendChild(sep); crumbs.appendChild(here);
    var stats = h('div', 'vh-stats');
    stats.id = 'vh-stats';
    var bits = [];
    function stat(n, one, many) { var sp = h('span'); sp.appendChild(h('b', null, fmt(n))); sp.appendChild(document.createTextNode(' ' + (n === 1 ? one : many))); return sp; }
    if (isNum(m.stats.files)) bits.push(stat(m.stats.files, 'file', 'files'));
    if (isNum(m.stats.lines)) bits.push(stat(m.stats.lines, 'line', 'lines'));
    var line = h('span');
    bits.forEach(function (p, i) { if (i) line.appendChild(document.createTextNode(' \u00b7 ')); line.appendChild(p); });
    if (bits.length) stats.appendChild(line);
    if (m.langs.length) stats.appendChild(langBar(m, 64, true));
    if (!stats.children.length) stats.hidden = true;
    var actions = h('div', 'vh-actions');
    actions.appendChild(button({ label: 'Display', icon: 'sliders', id: 'display-btn', tip: 'Display options',
      attrs: { 'aria-haspopup': 'dialog', 'aria-expanded': 'false', 'aria-controls': 'display-pop' } }));
    actions.appendChild(button({ label: 'Export', icon: 'download', id: 'export-btn', tip: 'Export', kbd: 'E',
      attrs: { 'aria-haspopup': 'menu', 'aria-expanded': 'false', 'aria-controls': 'export-menu' } }));
    actions.appendChild(button({ variant: 'ghost', iconOnly: true, icon: 'panel', id: 'details-btn', ariaLabel: 'Toggle details panel', tip: 'Toggle details', kbd: ']',
      attrs: { 'aria-pressed': o.details ? 'true' : 'false' } }));
    actions.appendChild(button({ variant: 'primary', label: 'Watch explainer', icon: 'play-fill', id: 'watch', tip: 'Watch the explainer', kbd: 'V',
      pill: o.videoDuration || '', pillId: 'watch-dur', attrs: { 'aria-haspopup': 'dialog' } }));
    vh.appendChild(show); vh.appendChild(crumbs); vh.appendChild(stats); vh.appendChild(actions);
    return vh;
  }
  function zoomBar(o) {
    o = o || {};
    var z = h('div', 'zoom');
    z.id = 'zoom';
    attrs(z, { role: 'toolbar', 'aria-label': 'Zoom' });
    function zb(id, label, kbdSpec, ic, text) {
      var b = h('button', text ? 'pct' : null, text || null);
      b.type = 'button';
      b.id = id;
      attrs(b, { 'aria-label': label, 'data-tip': label, 'data-kbd': kbdSpec, 'data-tip-side': 'top' });
      if (ic) b.appendChild(icon(ic));
      return b;
    }
    z.appendChild(zb('z-out', 'Zoom out', '\u2212', 'minus'));
    z.appendChild(zb('z-pct', 'Zoom to 100%', '0', null, o.zoomPct || '100%'));
    z.appendChild(zb('z-in', 'Zoom in', '+', 'plus'));
    var sep = h('span', 'sep');
    sep.setAttribute('aria-hidden', 'true');
    z.appendChild(sep);
    z.appendChild(zb('z-fit', 'Fit to screen', 'F', 'fit'));
    return z;
  }
  function frame(m, o) {
    o = o || {};
    var app = h('div', 'smc-app' + (o.sidebarHidden ? ' sb-hidden' : ''));
    var sb = sidebar(m, o);
    if (o.sidebarHidden) sb.setAttribute('inert', '');
    var vh = viewHeader(m, o);
    var inset = h('main', 'inset');
    inset.id = 'inset';
    inset.setAttribute('aria-label', 'Codebase map');
    var grid = h('div', 'grid');
    grid.id = 'grid';
    grid.setAttribute('aria-hidden', 'true');
    var svg = document.createElementNS(NS, 'svg');
    attrs(svg, { class: 'map', id: 'map', role: 'group', 'aria-label': "Map of the app's parts and how they connect" });
    var zoom = zoomBar(o);
    var fb = o.flow ? flowBar(m, o.flow.fi, o.flow.step, o.flow) : flowBar(m, null);
    var details = h('aside', 'details');
    details.id = 'details';
    details.setAttribute('aria-label', 'Details');
    var dh = h('div', 'dt-head'); dh.id = 'dt-head';
    var db = h('div', 'dt-body'); db.id = 'dt-body';
    details.appendChild(dh); details.appendChild(db);
    if (o.details) { setDetails(details, o.details); inset.classList.add('dt-open'); }
    else details.setAttribute('inert', '');
    if (o.flow) inset.classList.add('playing');
    inset.appendChild(grid); inset.appendChild(svg); inset.appendChild(zoom); inset.appendChild(fb); inset.appendChild(details);
    app.appendChild(sb); app.appendChild(vh); app.appendChild(inset);
    return { app: app, sidebar: sb, header: vh, inset: inset, grid: grid, svg: svg, zoom: zoom, flowbar: fb, details: details };
  }

  // ------------------------------------------------------------------ details panel
  function closeDetailsButton() {
    return button({ variant: 'ghost', size: 'sm', iconOnly: true, icon: 'close', ariaLabel: 'Close details', tip: 'Close', kbd: ']',
      attrs: { 'data-action': 'close-details' } });
  }
  function dsec(title, count) {
    var s = h('section', 'dt-sec');
    var hd = h('h3', 'dt-sec-h', title);
    if (count != null) hd.appendChild(h('span', 'n', count));
    s.appendChild(hd);
    return s;
  }
  function prop(dl, label, value) {
    var row = h('div', 'prop');
    row.appendChild(h('dt', null, label));
    var dd = h('dd');
    if (typeof value === 'string' || typeof value === 'number') dd.textContent = String(value);
    else if (value) dd.appendChild(value);
    row.appendChild(dd);
    dl.appendChild(row);
    return dd;
  }
  // Path-like tokens ("lib/db.ts") become inline code; everything stays textContent.
  var PATHY = /([A-Za-z0-9_@.\-]*\/[A-Za-z0-9_@.\-\/[\]()]*|[A-Za-z0-9_\-]+\.(?:tsx?|jsx?|mjs|cjs|py|rb|go|rs|sql|json|ya?ml|toml|css|scss|html|md|sh|swift|kt|java|php|vue|svelte|prisma|env))/g;
  function richText(text) {
    var span = h('span', 't');
    var last = 0, mm;
    PATHY.lastIndex = 0;
    while ((mm = PATHY.exec(text))) {
      var tok = mm[0].replace(/[.,;:)]+$/, '');
      if (tok.length < 3 || !/[A-Za-z]/.test(tok) || !/[\/.]/.test(tok)) { if (!mm[0].length) PATHY.lastIndex++; continue; }
      span.appendChild(document.createTextNode(text.slice(last, mm.index)));
      span.appendChild(h('code', null, tok));
      last = mm.index + tok.length;
      PATHY.lastIndex = last;
    }
    span.appendChild(document.createTextNode(text.slice(last)));
    return span;
  }
  function detailsOverview(m, o) {
    o = o || {};
    var L = m.L, P = m.P;
    var head = h('div', 'dt-head');
    head.id = 'dt-head';
    var t = h('div', 'ttl quiet', 'Overview');
    t.id = 'dt-title';
    t.tabIndex = -1;
    head.appendChild(t);
    head.appendChild(closeDetailsButton());
    var body = h('div', 'dt-body');
    body.id = 'dt-body';
    body.appendChild(h('h2', 'dt-heading', m.pname));
    if (P.tagline) body.appendChild(h('p', 'dt-tagline', P.tagline));
    if (P.summary) body.appendChild(h('p', 'dt-p', P.summary));

    var ps = dsec('Properties');
    var dl = h('dl', 'props');
    var stack = (Array.isArray(P.stack) ? P.stack : []).map(str).filter(function (s) { return s.trim(); });
    if (stack.length) {
      var dd = prop(dl, 'Stack', null);
      dd.className = 'stack';
      stack.forEach(function (s) { dd.appendChild(chip(s)); });
    }
    if (m.langs.length) prop(dl, 'Languages', languages(m));
    if (isNum(m.stats.files) || isNum(m.stats.lines)) {
      prop(dl, 'Size', [isNum(m.stats.files) ? fmt(m.stats.files) + ' files' : '', isNum(m.stats.lines) ? fmt(m.stats.lines) + ' lines' : ''].filter(Boolean).join(' \u00b7 '));
    }
    prop(dl, 'Parts', String(m.nodeIds.length));
    prop(dl, 'Connections', String(L.edges.length));
    var lay = h('span', 'inl', String(L.columns.length));
    var dots = h('span', 'dots');
    L.columns.forEach(function (c) {
      var d = h('span', 'dot');
      d.style.background = c.color;
      d.setAttribute('data-tip', str(c.label || c.id));
      dots.appendChild(d);
    });
    lay.appendChild(dots);
    prop(dl, 'Layers', lay);
    ps.appendChild(dl);
    body.appendChild(ps);

    if (m.highlights.length) {
      var ws = dsec('Worth knowing');
      var ul = h('ul', 'dt-rows');
      m.highlights.forEach(function (text, i) { ul.appendChild(noteRow(text, { flash: o.flashNote === i, index: i })); });
      ws.appendChild(ul);
      body.appendChild(ws);
    }
    return { head: head, body: body, view: 'overview' };
  }
  function linkRow(m, otherId, meta) {
    var li = h('li');
    var b = h('button', 'dt-row');
    b.type = 'button';
    b.setAttribute('data-node', otherId);
    var ic = h('span', 'ic');
    ic.style.color = m.color(otherId);
    ic.appendChild(kindIcon(m.nd(otherId).kind, 16));
    b.appendChild(ic);
    b.appendChild(h('span', 't', m.label(otherId)));
    if (meta) b.appendChild(h('span', 'm', meta));
    b.setAttribute('aria-label', m.label(otherId) + (meta ? ' \u2014 ' + meta : ''));
    li.appendChild(b);
    return li;
  }
  function detailsPart(m, id) {
    var d = m.nd(id), col = m.column(id);
    var head = h('div', 'dt-head part');
    head.id = 'dt-head';
    head.appendChild(button({ variant: 'ghost', size: 'sm', iconOnly: true, icon: 'back', ariaLabel: 'Back to overview', tip: 'Back to overview',
      attrs: { 'data-action': 'back' } }));
    var kd = h('span', 'kind');
    kd.style.color = m.color(id);
    kd.appendChild(kindIcon(d.kind, 16));
    head.appendChild(kd);
    var t = h('h2', 'ttl', m.label(id));
    t.id = 'dt-title';
    t.tabIndex = -1;
    head.appendChild(t);
    head.appendChild(closeDetailsButton());

    var body = h('div', 'dt-body');
    body.id = 'dt-body';
    if (d.summary) body.appendChild(h('p', 'dt-p lead', d.summary));
    var ps = dsec('Properties');
    ps.className = 'dt-sec ' + (d.summary ? 'after-lead' : 'first');
    var dl = h('dl', 'props');
    var lay = h('span', 'inl');
    var dot = h('span', 'dot');
    dot.style.background = m.color(id);
    lay.appendChild(dot);
    lay.appendChild(document.createTextNode(str(col.label || col.id || '')));
    prop(dl, 'Layer', lay);
    prop(dl, 'Kind', m.kindLabel(d.kind));
    if (isNum(d.loc)) {
      prop(dl, 'Lines of code', h('span', 'tnum', fmt(d.loc)));
      if (m.totalLines) {
        var share = d.loc / m.totalLines;
        var wrap = h('span', 'inl');
        var mb = h('span', 'minibar');
        var fill = h('i');
        fill.style.width = clamp(share * 100, 2, 100).toFixed(1) + '%';
        mb.appendChild(fill);
        wrap.appendChild(mb);
        wrap.appendChild(h('span', 'tnum', pct(share)));
        prop(dl, 'Share of code', wrap);
      }
    }
    prop(dl, 'Connections', h('span', 'tnum', String(m.outs[id].length + m.ins[id].length)));
    ps.appendChild(dl);
    body.appendChild(ps);

    var fl = m.files(id);
    if (fl.length) {
      var fs = dsec('Key files', fl.length);
      var ul = h('ul', 'dt-rows');
      fl.forEach(function (f) {
        var li = h('li', 'dt-row file');
        var ic = h('span', 'ic');
        ic.appendChild(icon(/\/$/.test(f) ? 'folder' : 'file'));
        li.appendChild(ic);
        li.appendChild(h('span', 't', f));
        li.appendChild(button({ variant: 'ghost', size: 'sm', iconOnly: true, icon: 'copy', ariaLabel: 'Copy path ' + f, tip: 'Copy path', attrs: { 'data-copy': f } }));
        ul.appendChild(li);
      });
      fs.appendChild(ul);
      body.appendChild(fs);
    }
    if (m.outs[id].length) {
      var ts = dsec('Talks to', m.outs[id].length);
      var tl = h('ul', 'dt-rows');
      m.outs[id].forEach(function (e) { tl.appendChild(linkRow(m, e.to, e.label)); });
      ts.appendChild(tl);
      body.appendChild(ts);
    }
    if (m.ins[id].length) {
      var us = dsec('Used by', m.ins[id].length);
      var ul2 = h('ul', 'dt-rows');
      m.ins[id].forEach(function (e) { ul2.appendChild(linkRow(m, e.from, e.label)); });
      us.appendChild(ul2);
      body.appendChild(us);
    }
    var inFlows = m.flows.map(function (f, fi) {
      var idx = [];
      f.steps.forEach(function (s, i) { if (s.node === id) idx.push(i + 1); });
      return { f: f, fi: fi, idx: idx };
    }).filter(function (x) { return x.idx.length; });
    if (inFlows.length) {
      var js = dsec('In journeys', inFlows.length);
      var jl = h('ul', 'dt-rows');
      inFlows.forEach(function (x) {
        var li = h('li');
        var b = h('button', 'dt-row');
        b.type = 'button';
        attrs(b, { 'data-flow': x.fi, 'data-step': x.idx[0] - 1 });
        var ic = h('span', 'ic');
        ic.style.color = x.f.color;
        ic.appendChild(icon('play-fill', 14));
        b.appendChild(ic);
        b.appendChild(h('span', 't', x.f.title));
        b.appendChild(h('span', 'm', (x.idx.length > 1 ? 'Steps ' : 'Step ') + x.idx.join(', ')));
        b.setAttribute('aria-label', 'Play journey ' + x.f.title + ' from step ' + x.idx[0]);
        li.appendChild(b);
        jl.appendChild(li);
      });
      js.appendChild(jl);
      body.appendChild(js);
    }
    return { head: head, body: body, view: 'part', id: id };
  }
  function setDetails(aside, view) {
    var oh = aside.querySelector('.dt-head'), ob = aside.querySelector('.dt-body');
    if (oh) aside.replaceChild(view.head, oh); else aside.appendChild(view.head);
    if (ob) aside.replaceChild(view.body, ob); else aside.appendChild(view.body);
    aside.setAttribute('data-view', view.view || '');
    return aside;
  }

  // ------------------------------------------------------------------ command menu
  var ACTIONS = [
    { id: 'watch', label: 'Watch explainer', icon: 'play-fill', kbd: 'V' },
    { id: 'fit', label: 'Fit map', icon: 'fit', kbd: 'F' },
    { id: 'labels', label: 'Toggle edge labels', icon: 'tag', kbd: 'L' },
    { id: 'details', label: 'Toggle details panel', icon: 'panel', kbd: ']' },
    { id: 'sidebar', label: 'Toggle sidebar', icon: 'sidebar', kbd: '[' },
    { id: 'export', label: 'Export\u2026', icon: 'download', kbd: 'E' },
    { id: 'shortcuts', label: 'Keyboard shortcuts', icon: 'keyboard', kbd: '?' }
  ];
  // assets: { png, pngLight, svg, report, video } — paths relative to the page; missing → "Not generated".
  function exportItems(m, assets) {
    assets = assets || {};
    var s = m.slug;
    return [
      { id: 'png', label: 'Map image', icon: 'image', meta: 'PNG', href: assets.png, file: s + '-map.png' },
      { id: 'pngLight', label: 'Map image, light', icon: 'sun', meta: 'PNG', href: assets.pngLight, file: s + '-map-light.png' },
      { id: 'svg', label: 'Map', icon: 'vector', meta: 'SVG (vector)', href: assets.svg, file: s + '-map.svg' },
      { id: 'report', label: 'One-pager', icon: 'report', meta: 'PDF', href: assets.report, file: s + '-one-pager.pdf' },
      { id: 'video', label: 'Explainer video', icon: 'film', meta: 'MP4', href: assets.video, file: s + '-explainer.mp4' }
    ].map(function (x) {
      x.href = x.href ? str(x.href) : null;
      x.disabled = !x.href;
      x.cmdLabel = 'Download ' + x.label.charAt(0).toLowerCase() + x.label.slice(1);
      return x;
    });
  }
  var WORDSEP = /[\s\/._\-(:]/;
  function fuzzy(text, q, loose) {
    var t = text.toLowerCase();
    var i = t.indexOf(q);
    if (i >= 0) {
      var idx = [];
      for (var k = 0; k < q.length; k++) idx.push(i + k);
      var ws = i === 0 || WORDSEP.test(t.charAt(i - 1));
      return { score: 1000 - i + (ws ? 300 : 0) + (i === 0 ? 200 : 0) - (t.length - q.length) * 0.3, idx: idx };
    }
    if (!loose || q.length < 2) return null;
    var out = [], from = 0, score = 0, prev = -2;
    for (var c = 0; c < q.length; c++) {
      var j = t.indexOf(q.charAt(c), from);
      if (j < 0) return null;
      var bonus = (j === prev + 1 ? 6 : 0) + (j === 0 || WORDSEP.test(t.charAt(j - 1)) ? 5 : 0);
      score += 1 + bonus - Math.min(4, j - prev - 1) * 0.5;
      out.push(j); prev = j; from = j + 1;
    }
    if (out[out.length - 1] - out[0] + 1 > q.length * 3 + 2) return null;
    return { score: score, idx: out };
  }
  function matchAll(text, terms, loose) {
    var idx = [], score = 0;
    for (var i = 0; i < terms.length; i++) {
      var mm = fuzzy(text, terms[i], loose);
      if (!mm) return null;
      score += mm.score;
      idx = idx.concat(mm.idx);
    }
    return { score: score, idx: idx };
  }
  function hl(text, idx) {
    var frag = document.createDocumentFragment();
    var set = new Set(idx || []);
    var buf = '', on = false;
    for (var i = 0; i < text.length; i++) {
      var mt = set.has(i);
      if (mt !== on && buf) { frag.appendChild(on ? h('b', null, buf) : document.createTextNode(buf)); buf = ''; }
      on = mt;
      buf += text.charAt(i);
    }
    if (buf) frag.appendChild(on ? h('b', null, buf) : document.createTextNode(buf));
    return frag;
  }
  function search(m, query, o) {
    o = o || {};
    var actions = o.actions || ACTIONS;
    var exps = o.exports || exportItems(m, o.assets);
    var terms = str(query).trim().toLowerCase().split(/\s+/).filter(Boolean);
    var groups = [];
    var parts = [], jrn = [], fls = [], acts = [], ex = [];
    if (terms.length) {
      m.nodeIds.forEach(function (id, order) {
        var lm = matchAll(m.label(id), terms, true);
        var sm = lm ? null : matchAll(str(m.nd(id).summary), terms, false);
        var fm = null;
        if (!lm && !sm) m.files(id).some(function (f) { fm = matchAll(f, terms, false); return !!fm; });
        if (!lm && !sm && !fm) return;
        parts.push({ kind: 'part', id: id, label: m.label(id), idx: lm ? lm.idx : [], score: lm ? lm.score + 500 : (sm ? sm.score * 0.4 : fm.score * 0.3) - order * 0.01 });
      });
      parts.sort(function (a, b) { return b.score - a.score; });
      m.flows.forEach(function (f, fi) {
        var mm = matchAll(f.title, terms, true);
        if (mm) jrn.push({ kind: 'flow', fi: fi, label: f.title, idx: mm.idx, score: mm.score });
      });
      jrn.sort(function (a, b) { return b.score - a.score; });
      m.nodeIds.forEach(function (id) {
        m.files(id).forEach(function (f) {
          var mm = matchAll(f, terms, false);
          if (mm) fls.push({ kind: 'file', id: id, path: f, label: f, idx: mm.idx, score: mm.score });
        });
      });
      fls.sort(function (a, b) { return b.score - a.score; });
      actions.forEach(function (a, ai) {
        var mm = matchAll(a.label, terms, true);
        if (mm) acts.push({ kind: 'action', a: a, label: a.label, idx: mm.idx, score: mm.score - ai * 0.01 });
      });
      acts.sort(function (a, b) { return b.score - a.score; });
      exps.forEach(function (x, xi) {
        var mm = matchAll(x.cmdLabel, terms, true) || matchAll(x.cmdLabel + ' ' + x.meta, terms, true);
        if (mm) ex.push({ kind: 'export', x: x, label: x.cmdLabel, idx: mm.idx.filter(function (i) { return i < x.cmdLabel.length; }), score: mm.score - xi * 0.01 });
      });
      // Export entries keep their fixed menu order (they match a query like "download" equally).
      if (parts.length) groups.push(['Parts', parts.slice(0, 6)]);
      if (jrn.length) groups.push(['Journeys', jrn.slice(0, 4)]);
      if (fls.length) groups.push(['Files', fls.slice(0, 5)]);
      if (acts.length) groups.push(['Actions', acts.slice(0, 6)]);
      if (ex.length) groups.push(['Export', ex.slice(0, 5)]);
    } else {
      m.flows.forEach(function (f, fi) { jrn.push({ kind: 'flow', fi: fi, label: f.title, idx: [] }); });
      actions.forEach(function (a) { acts.push({ kind: 'action', a: a, label: a.label, idx: [] }); });
      exps.forEach(function (x) { ex.push({ kind: 'export', x: x, label: x.cmdLabel, idx: [] }); });
      if (jrn.length) groups.push(['Journeys', jrn]);
      groups.push(['Actions', acts]);
      groups.push(['Export', ex]);
    }
    return groups;
  }
  function fillCommandList(list, m, groups, o) {
    o = o || {};
    clear(list);
    var items = [];
    var plain = !str(o.query).trim();
    groups.forEach(function (g, gi) {
      var gl = h('div', 'cmdk-group', g[0]);
      gl.id = 'cg-' + gi;
      list.appendChild(gl);
      g[1].forEach(function (it) {
        var row = h('div', 'cmdk-row' + (plain ? ' plain' : ''));
        row.id = 'ci-' + items.length;
        attrs(row, { role: 'option', 'aria-selected': 'false', 'data-index': items.length });
        var ic = h('span', 'ic');
        var lbl = h('span', 'lbl');
        var meta = null;
        if (it.kind === 'part') {
          ic.style.color = m.color(it.id);
          ic.appendChild(kindIcon(m.nd(it.id).kind, 16));
          meta = h('span', 'meta', str(m.column(it.id).label));
        } else if (it.kind === 'flow') {
          ic.style.color = m.flows[it.fi].color;
          ic.appendChild(icon('play-fill', 14));
          meta = h('span', 'meta', m.flows[it.fi].steps.length + ' steps');
        } else if (it.kind === 'file') {
          ic.style.color = 'var(--smc-ink-subtle)';
          ic.appendChild(icon(/\/$/.test(it.path) ? 'folder' : 'file'));
          lbl.classList.add('mono');
          meta = h('span', 'meta', m.label(it.id));
        } else if (it.kind === 'export') {
          ic.style.color = 'var(--smc-ink-subtle)';
          ic.appendChild(icon(it.x.icon));
          meta = h('span', 'meta', it.x.disabled ? 'Not generated' : it.x.meta);
          if (it.x.disabled) { row.classList.add('disabled'); row.setAttribute('aria-disabled', 'true'); }
        } else {
          ic.style.color = 'var(--smc-ink-subtle)';
          ic.appendChild(icon(it.a.icon, iconSize(it.a.icon)));
          meta = it.a.kbd ? kbds(it.a.kbd) : h('span', 'meta', it.a.meta || '');
        }
        lbl.appendChild(hl(it.label, it.idx));
        row.appendChild(ic);
        row.appendChild(lbl);
        row.appendChild(meta);
        list.appendChild(row);
        items.push({ it: it, row: row });
      });
    });
    if (!items.length) list.appendChild(h('div', 'cmdk-empty', 'No results for \u201c' + str(o.query).trim() + '\u201d'));
    var a = firstEnabled(items, items.length ? clamp(o.active || 0, 0, items.length - 1) : 0, 1);
    items.forEach(function (c, k) { c.row.classList.toggle('active', k === a); c.row.setAttribute('aria-selected', k === a ? 'true' : 'false'); });
    return items;
  }
  // Index of the first selectable row from `from`, walking in `dir` (wraps); -1 if every row is disabled.
  function firstEnabled(items, from, dir) {
    var n = items.length;
    for (var k = 0; k < n; k++) {
      var i = (((from + k * (dir || 1)) % n) + n) % n;
      if (!items[i].row.classList.contains('disabled')) return i;
    }
    return -1;
  }
  function commandMenu(m, o) {
    o = o || {};
    var dlg = h('dialog', 'cmdk');
    dlg.id = 'cmdk';
    dlg.setAttribute('aria-label', 'Command menu');
    var row = h('div', 'cmdk-in');
    row.appendChild(icon('search'));
    var input = h('input');
    attrs(input, { id: 'cmdk-q', type: 'text', placeholder: 'Search parts, files and journeys\u2026', autocomplete: 'off', spellcheck: 'false',
      role: 'combobox', 'aria-expanded': 'true', 'aria-controls': 'cmdk-list', 'aria-autocomplete': 'list', 'aria-label': 'Search' });
    input.value = str(o.query);
    row.appendChild(input);
    row.appendChild(kbd('esc'));
    var list = h('div', 'cmdk-list');
    list.id = 'cmdk-list';
    attrs(list, { role: 'listbox', 'aria-label': 'Results' });
    var foot = h('div', 'cmdk-foot');
    var nav = h('span'); nav.appendChild(kbd('\u2191')); nav.appendChild(kbd('\u2193')); nav.appendChild(document.createTextNode(' to navigate'));
    var open = h('span'); open.appendChild(kbd('\u21b5')); open.appendChild(document.createTextNode(' to open'));
    var close = h('span'); close.appendChild(kbd('esc')); close.appendChild(document.createTextNode(' to close'));
    foot.appendChild(nav); foot.appendChild(h('span', null, '\u00b7')); foot.appendChild(open); foot.appendChild(h('span', null, '\u00b7')); foot.appendChild(close);
    dlg.appendChild(row); dlg.appendChild(list); dlg.appendChild(foot);
    fillCommandList(list, m, search(m, o.query, o), { query: o.query, active: o.active });
    return dlg;
  }

  // ------------------------------------------------------------------ flow bar
  function flowBar(m, fi, step, st) {
    var fb = h('div', 'flowbar');
    fb.id = 'flowbar';
    attrs(fb, { role: 'region', 'aria-label': 'Journey playback' });
    fb.hidden = true;
    var title = h('span', 'fb-title');
    var dot = h('span', 'dot'); dot.id = 'fb-dot';
    var tt = h('span'); tt.id = 'fb-title';
    title.appendChild(dot); title.appendChild(tt);
    var count = h('span', 'fb-count'); count.id = 'fb-count';
    var cap = h('span', 'fb-cap'); cap.id = 'fb-caption'; cap.setAttribute('aria-live', 'polite');
    var ctrls = h('span', 'fb-ctrls');
    function cb(id, label, kbdSpec, ic) {
      return button({ variant: 'ghost', size: 'sm', iconOnly: true, icon: ic, id: id, ariaLabel: label, tip: label, kbd: kbdSpec, tipSide: 'top' });
    }
    ctrls.appendChild(cb('fb-prev', 'Previous step', '\u2190', 'prev'));
    ctrls.appendChild(cb('fb-play', 'Pause', 'Space', 'pause'));
    ctrls.appendChild(cb('fb-next', 'Next step', '\u2192', 'next'));
    var sep = h('span', 'sep'); sep.setAttribute('aria-hidden', 'true');
    ctrls.appendChild(sep);
    ctrls.appendChild(cb('fb-close', 'Close journey', 'esc', 'close'));
    var prog = h('span', 'fb-prog'); prog.id = 'fb-prog'; prog.setAttribute('aria-hidden', 'true');
    fb.appendChild(title); fb.appendChild(count); fb.appendChild(cap); fb.appendChild(ctrls); fb.appendChild(prog);
    if (fi != null) updateFlowBar(fb, m, fi, step || 0, st);
    return fb;
  }
  function updateFlowBar(fb, m, fi, step, st) {
    st = st || {};
    var f = m.flows[fi];
    if (!f) { fb.hidden = true; return fb; }
    var n = f.steps.length;
    step = clamp(step | 0, 0, n - 1);
    var s = f.steps[step];
    fb.hidden = false;
    fb.querySelector('.fb-title .dot').style.background = f.color;
    fb.querySelector('.fb-title span:last-child').textContent = f.title;
    fb.querySelector('.fb-count').textContent = (step + 1) + ' / ' + n;
    var cap = fb.querySelector('.fb-cap');
    var text = str(s.caption) || m.label(s.node);
    if (cap.textContent !== text) { cap.textContent = text; cap.title = text; }
    var prog = fb.querySelector('.fb-prog');
    if (prog.getAttribute('data-flow') !== String(fi) || prog.children.length !== n) {
      clear(prog);
      prog.setAttribute('data-flow', fi);
      f.steps.forEach(function (x) {
        var sp = h('span');
        sp.style.setProperty('--sc', m.color(x.node));
        sp.appendChild(h('i'));
        prog.appendChild(sp);
      });
    }
    Array.prototype.forEach.call(prog.children, function (sp, i) {
      sp.classList.toggle('done', i < step);
      if (i !== step) sp.firstChild.style.transform = 'scaleX(' + (i < step ? 1 : 0) + ')';
    });
    if (st.progress != null) flowProgress(fb, step, st.progress);
    var play = fb.querySelector('#fb-play') || fb.querySelectorAll('.fb-ctrls .btn')[1];
    var nm = st.ended ? 'replay' : st.playing === false ? 'play-fill' : 'pause';
    clear(play);
    play.appendChild(icon(nm, iconSize(nm)));
    var lbl = st.ended ? 'Replay' : st.playing === false ? 'Play' : 'Pause';
    play.setAttribute('aria-label', lbl);
    play.setAttribute('data-tip', lbl);
    var btns = fb.querySelectorAll('.fb-ctrls .btn');
    btns[0].disabled = step === 0;
    btns[2].disabled = step >= n - 1;
    return fb;
  }
  function flowProgress(fb, step, p) {
    var seg = fb.querySelectorAll('.fb-prog i')[step];
    if (seg) seg.style.transform = 'scaleX(' + clamp(p, 0, 1).toFixed(4) + ')';
  }

  // ------------------------------------------------------------------ popovers
  function displayPopover(s) {
    s = s || {};
    var p = h('div', 'popover');
    p.id = 'display-pop';
    attrs(p, { role: 'dialog', 'aria-label': 'Display options' });
    p.appendChild(h('div', 'pop-label', 'Display'));
    [['sw-labels', 'Edge labels', !!s.labels], ['sw-paths', 'File paths on cards', s.paths !== false],
     ['sw-dim', 'Dim unrelated parts on hover', s.dim !== false], ['sw-details', 'Details panel', !!s.details]].forEach(function (r) {
      var b = h('button', 'sw-row');
      b.type = 'button';
      b.id = r[0];
      attrs(b, { role: 'switch', 'aria-checked': r[2] ? 'true' : 'false' });
      b.appendChild(h('span', null, r[1]));
      var sw = h('span', 'switch');
      sw.setAttribute('aria-hidden', 'true');
      b.appendChild(sw);
      p.appendChild(b);
    });
    p.appendChild(h('div', 'pop-sep'));
    var foot = h('div', 'pop-foot');
    var reset = button({ label: 'Reset view', icon: 'reset', size: 'sm', id: 'reset-view' });
    reset.classList.add('wide');
    foot.appendChild(reset);
    p.appendChild(foot);
    return p;
  }
  function menuRow(ic, label, right, tag) {
    var b = h(tag || 'button', 'menu-row');
    if (b.tagName === 'BUTTON') b.type = 'button';
    b.setAttribute('role', 'menuitem');
    var i = h('span', 'ic');
    i.appendChild(icon(ic, iconSize(ic)));
    b.appendChild(i);
    b.appendChild(h('span', 'lbl', label));
    if (right) b.appendChild(right);
    return b;
  }
  function projectMenu(m) {
    var p = h('div', 'popover menu');
    p.id = 'ws-menu';
    attrs(p, { role: 'menu', 'aria-label': 'Project' });
    [['overview', 'overview', 'Project overview', ']'], ['search', 'search', 'Search', m.mod + ' K'],
     ['watch', 'play-fill', 'Watch explainer', 'V'], ['export', 'download', 'Export\u2026', 'E'], ['shortcuts', 'keyboard', 'Keyboard shortcuts', '?']].forEach(function (it) {
      var b = menuRow(it[1], it[2], kbds(it[3]));
      b.setAttribute('data-action', it[0]);
      p.appendChild(b);
    });
    return p;
  }
  function setExportRow(a, x) {
    var meta = a.querySelector('.meta');
    if (x.disabled) {
      a.removeAttribute('href'); a.removeAttribute('download'); a.removeAttribute('target'); a.removeAttribute('rel');
      a.setAttribute('aria-disabled', 'true');
      meta.textContent = 'Not generated';
      a.setAttribute('aria-label', x.label + ' (' + x.meta + '), not generated');
    } else {
      // target=_blank: over file:// Chrome ignores `download` and opens the file — in a new tab, not over the map.
      attrs(a, { href: x.href, download: x.file, target: '_blank', rel: 'noopener' });
      a.removeAttribute('aria-disabled');
      meta.textContent = x.meta;
      a.setAttribute('aria-label', 'Download ' + x.label.toLowerCase() + ' (' + x.meta + ')');
    }
    return a;
  }
  function exportMenu(m, assets) {
    var p = h('div', 'popover menu export');
    p.id = 'export-menu';
    attrs(p, { role: 'menu', 'aria-label': 'Export' });
    p.appendChild(h('div', 'pop-label', 'Export'));
    exportItems(m, assets).forEach(function (x) {
      var a = menuRow(x.icon, x.label, h('span', 'meta'), 'a');
      a.setAttribute('data-export', x.id);
      p.appendChild(setExportRow(a, x));
    });
    return p;
  }

  // ------------------------------------------------------------------ dialogs
  function explainerDialog(m, o) {
    o = o || {};
    var dlg = h('dialog', 'dlg vm');
    dlg.id = 'vm';
    attrs(dlg, { 'aria-labelledby': 'vm-title', tabindex: '-1' });
    var head = h('div', 'dlg-head');
    var tile = h('span', 'dlg-tile');
    tile.appendChild(icon('play-fill', 14));
    var title = h('h2', 'dlg-title', o.title || m.pname + ', explained');
    title.id = 'vm-title';
    var dl = button({ label: 'Download MP4', icon: 'download', size: 'sm', id: 'vm-download', href: '', download: true, tip: 'Download the MP4', kbd: 'D' });
    dl.removeAttribute('href');
    dl.hidden = true;
    head.appendChild(tile); head.appendChild(title); head.appendChild(dl);
    head.appendChild(button({ variant: 'ghost', size: 'sm', iconOnly: true, icon: 'close', id: 'vm-close', ariaLabel: 'Close', tip: 'Close', kbd: 'esc' }));
    var fr = h('div', 'vm-frame');
    var video = h('video');
    video.id = 'video';
    attrs(video, { controls: true, playsinline: true, preload: 'metadata' });
    var hint = h('button', 'vm-hint');
    hint.type = 'button';
    hint.id = 'vm-hint';
    hint.hidden = true;
    hint.appendChild(icon('play-fill', 14));
    hint.appendChild(document.createTextNode('Click to play'));
    var miss = h('div', 'vm-missing');
    miss.id = 'vm-missing';
    miss.hidden = true;
    var inner = h('div');
    var mt = h('span', 'dlg-tile');
    mt.appendChild(icon('film'));
    inner.appendChild(mt);
    inner.appendChild(h('h3', null, 'No video yet'));
    inner.appendChild(h('p', null, 'Run the video step to generate it. Everything else on this page works without it.'));
    var exp = h('p', null, 'Expected next to this page: ');
    var code = h('code', null, o.expected || 'video.mp4');
    code.id = 'vm-expected';
    exp.appendChild(code);
    inner.appendChild(exp);
    miss.appendChild(inner);
    fr.appendChild(video); fr.appendChild(hint); fr.appendChild(miss);
    var foot = h('div', 'dlg-foot');
    foot.appendChild(icon('lock'));
    foot.appendChild(h('span', 'vm-note', 'Rendered on your machine. Nothing was uploaded.'));
    var credit = h('span', 'vm-credit');
    credit.id = 'vm-credit';
    credit.hidden = true;
    var mu = o.music;
    if (mu && typeof mu === 'object' && str(mu.title).trim()) {
      var text = 'Music: ' + str(mu.title).trim();
      if (str(mu.artist).trim()) text += ' \u00b7 ' + str(mu.artist).trim();
      if (str(mu.license).trim()) text += ' (' + str(mu.license).trim() + ')';
      credit.appendChild(icon('music', 14));
      credit.appendChild(h('span', null, text));
      credit.setAttribute('title', text);
      credit.hidden = false;
    }
    foot.appendChild(credit);
    dlg.appendChild(head); dlg.appendChild(fr); dlg.appendChild(foot);
    return dlg;
  }
  function shortcuts(m) {
    return [
      [['General', [['Search', m.mod + ' K'], ['Search', '/'], ['Keyboard shortcuts', '?'], ['Toggle details panel', ']'], ['Toggle sidebar', '['], ['Close or go back', 'esc']]],
       ['Journeys', [['Play or pause', 'Space'], ['Next step', '\u2192'], ['Previous step', '\u2190']]]],
      [['Map', [['Fit to screen', 'F'], ['Zoom in', '+'], ['Zoom out', '\u2212'], ['Zoom to 100%', '0'], ['Pan', '\u2190 \u2191 \u2192 \u2193'], ['Edge labels', 'L']]],
       ['Explainer and export', [['Watch explainer', 'V'], ['Export menu', 'E'], ['Download video', 'D']]]]
    ];
  }
  function shortcutsDialog(m) {
    var dlg = h('dialog', 'dlg keys');
    dlg.id = 'keys';
    attrs(dlg, { 'aria-labelledby': 'keys-title', tabindex: '-1' });
    var head = h('div', 'dlg-head');
    var tile = h('span', 'dlg-tile');
    tile.appendChild(icon('keyboard'));
    var title = h('h2', 'dlg-title', 'Keyboard shortcuts');
    title.id = 'keys-title';
    head.appendChild(tile); head.appendChild(title);
    head.appendChild(button({ variant: 'ghost', size: 'sm', iconOnly: true, icon: 'close', id: 'keys-close', ariaLabel: 'Close', tip: 'Close', kbd: 'esc' }));
    var body = h('div', 'keys-body');
    body.id = 'keys-body';
    shortcuts(m).forEach(function (groups) {
      var col = h('div', 'keys-col');
      groups.forEach(function (g) {
        col.appendChild(h('div', 'keys-h', g[0]));
        g[1].forEach(function (r) {
          var row = h('div', 'key-row');
          row.appendChild(h('span', null, r[0]));
          row.appendChild(kbds(r[1]));
          col.appendChild(row);
        });
      });
      body.appendChild(col);
    });
    dlg.appendChild(head); dlg.appendChild(body);
    return dlg;
  }

  // ------------------------------------------------------------------ map: decoration, state, flow effects
  function decorateMap(refs, m) {
    var el = R().el;
    var under = el('g', { class: 'smc-fx-under' });
    refs.root.insertBefore(under, refs.layers.nodes);
    var labels = el('g', { class: 'smc-edge-labels' }, refs.root); // above cards, so pills are never covered
    refs.edges.forEach(function (e) { if (e.labelG) labels.appendChild(e.labelG); });
    m.nodeIds.forEach(function (id) {
      var r = refs.nodes[id], n = m.L.nodes[id];
      if (!r || r.g.querySelector('.smc-halo')) return;
      var halo = el('rect', { class: 'smc-halo', x: -6, y: -6, width: n.w + 12, height: n.h + 12, rx: 16 });
      r.g.insertBefore(halo, r.g.firstChild);
    });
    return { under: under, over: refs.layers.overlay, labels: labels };
  }
  var NODE_CLS = ['is-dim', 'is-ahead', 'is-active', 'is-selected', 'is-hover'];
  var EDGE_CLS = ['is-dim', 'is-hi', 'is-flow-cur', 'is-flow-past', 'is-flow-next'];
  function applyMapState(refs, m, st) {
    st = st || {};
    var dim = st.dim !== false, labelsOn = !!st.labels;
    var edges = refs.edges, ids = m.nodeIds;
    var nc = {}, ec = edges.map(function () { return {}; }), lab = edges.map(function () { return 0; });
    ids.forEach(function (id) { nc[id] = {}; });
    var F = st.flow && m.flows[st.flow.fi] ? st.flow : null, center = st.hover || null;
    if (F) {
      var steps = m.flows[F.fi].steps, step = clamp(F.step | 0, 0, steps.length - 1), cur = steps[step].node;
      var arrived = F.arrived !== false;
      var visited = new Set(), inFlow = new Set();
      steps.forEach(function (s, i) { inFlow.add(s.node); if (i < step) visited.add(s.node); });
      ids.forEach(function (id) {
        if (id === cur) { if (arrived) nc[id]['is-active'] = 1; }
        else if (visited.has(id)) { /* stays fully visible */ }
        else if (inFlow.has(id)) nc[id]['is-ahead'] = 1;
        else nc[id]['is-dim'] = 1;
        if (id === center) nc[id]['is-hover'] = 1;
      });
      var es = {};
      (F.hops || m.hops(F.fi)).forEach(function (hp) {
        if (hp.edgeIndex == null) return;
        var s = hp.step === step - 1 ? 3 : hp.step < step - 1 ? 2 : 1;
        es[hp.edgeIndex] = Math.max(es[hp.edgeIndex] || 0, s);
      });
      edges.forEach(function (e, i) {
        var s = es[i] || 0;
        if (s === 3) { ec[i][arrived ? 'is-flow-cur' : 'is-flow-next'] = 1; if (arrived) lab[i] = 1; }
        else if (s === 2) ec[i]['is-flow-past'] = 1;
        else if (s === 1) ec[i]['is-flow-next'] = 1;
        else ec[i]['is-dim'] = 1;
      });
    } else {
      var c = center || st.selected;
      if (c && m.L.nodes[c]) {
        var nb = m.neighbors[c];
        ids.forEach(function (id) { if (id !== c && !nb.has(id) && dim) nc[id]['is-dim'] = 1; });
        edges.forEach(function (e, i) {
          if (e.from === c || e.to === c) { ec[i]['is-hi'] = 1; lab[i] = 1; }
          else if (dim) ec[i]['is-dim'] = 1;
        });
      }
      if (center && center !== st.selected && nc[center]) nc[center]['is-hover'] = 1;
    }
    if (st.selected && nc[st.selected]) { nc[st.selected]['is-selected'] = 1; delete nc[st.selected]['is-dim']; delete nc[st.selected]['is-ahead']; }
    if (labelsOn) edges.forEach(function (e, i) { if (!lab[i]) lab[i] = ec[i]['is-dim'] ? 2 : 1; });
    ids.forEach(function (id) {
      var r = refs.nodes[id];
      if (!r) return;
      NODE_CLS.forEach(function (k) { r.g.classList.toggle(k, !!nc[id][k]); });
    });
    edges.forEach(function (e, i) {
      EDGE_CLS.forEach(function (k) { e.g.classList.toggle(k, !!ec[i][k]); });
      if (e.labelG) { e.labelG.classList.toggle('is-on', lab[i] > 0); e.labelG.classList.toggle('is-dim', lab[i] === 2); }
    });
  }
  function borderPoint(n, tx, ty) {
    var dx = tx - n.cx, dy = ty - n.cy;
    if (!dx && !dy) return { x: n.cx, y: n.cy };
    var s = Math.min((n.w / 2 + 4) / (Math.abs(dx) || 1e-9), (n.h / 2 + 4) / (Math.abs(dy) || 1e-9));
    return { x: n.cx + dx * s, y: n.cy + dy * s };
  }
  function hopFx(m, hop, layers) {
    var el = R().el, L = m.L;
    var a = L.nodes[hop.fromNode], b = L.nodes[hop.toNode];
    var ghost = hop.edgeIndex == null;
    var d = hop.d;
    if (ghost) {
      var p0 = borderPoint(a, b.cx, b.cy), p1 = borderPoint(b, a.cx, a.cy);
      d = 'M' + p0.x.toFixed(1) + ',' + p0.y.toFixed(1) + ' L' + p1.x.toFixed(1) + ',' + p1.y.toFixed(1);
    }
    var path = el('path', { d: d, fill: 'none', stroke: 'var(--smc-accent-text)', 'stroke-width': 1.5, 'stroke-linecap': 'round', 'stroke-opacity': ghost ? 0.6 : 1 }, layers.under);
    var total = Math.max(1, path.getTotalLength());
    path.setAttribute('stroke-dasharray', total + ' ' + total);
    var g = el('g', { class: 'fx-hop' }, layers.over);
    var comet = el('g', { class: 'fx-comet' }, g);
    var tail = [];
    for (var j = 0; j < 10; j++) tail.push(el('circle', { r: 2 }, comet));
    var halo2 = el('circle', { r: 10, opacity: 0.14 }, comet);
    var halo1 = el('circle', { r: 6, opacity: 0.32 }, comet);
    var head = el('circle', { r: 3.4, fill: '#fff' }, comet);
    var reversed = !!hop.reversed;
    var fx = {
      g: g, path: path, total: total, ghost: ghost, reversed: reversed,
      set: function (p) {
        var s = reversed ? total * (1 - p) : total * p;
        path.setAttribute('stroke-dashoffset', (reversed ? -s : total - s).toFixed(2));
        var pt = path.getPointAtLength(s);
        var color = mixHex(a.color, b.color, p);
        head.setAttribute('cx', pt.x); head.setAttribute('cy', pt.y);
        [halo1, halo2].forEach(function (c) { c.setAttribute('cx', pt.x); c.setAttribute('cy', pt.y); c.setAttribute('fill', color); });
        var dir = reversed ? -1 : 1, N = tail.length;
        for (var k = 0; k < N; k++) {
          var sk = clamp(s - dir * (k + 1) * 5.5, 0, total);
          var q = path.getPointAtLength(sk), f = 1 - (k + 1) / (N + 1);
          tail[k].setAttribute('cx', q.x); tail[k].setAttribute('cy', q.y);
          tail[k].setAttribute('r', (2.8 * f + 0.4).toFixed(2));
          tail[k].setAttribute('fill', color);
          tail[k].setAttribute('opacity', (0.75 * f * (p > 0 ? 1 : 0)).toFixed(3));
        }
      },
      arrive: function () {
        fx.set(1);
        g.classList.add('arrived');
        if (!ghost && path.parentNode) path.parentNode.removeChild(path);
      },
      remove: function () {
        if (g.parentNode) g.parentNode.removeChild(g);
        if (path.parentNode) path.parentNode.removeChild(path);
      }
    };
    fx.set(0);
    return fx;
  }
  function ripple(m, id, layer) {
    var n = m.L.nodes[id];
    if (!n || !layer) return null;
    var r = R().el('rect', { x: n.x - 3, y: n.y - 3, width: n.w + 6, height: n.h + 6, rx: 13, fill: 'none', stroke: 'var(--smc-accent)', 'stroke-width': 1.5 }, layer);
    var api = {
      el: r,
      set: function (e) {
        var g = 3 + 10 * e;
        r.setAttribute('x', n.x - g); r.setAttribute('y', n.y - g);
        r.setAttribute('width', n.w + 2 * g); r.setAttribute('height', n.h + 2 * g);
        r.setAttribute('rx', 10 + g);
        r.setAttribute('opacity', ((1 - e) * 0.6).toFixed(3));
      },
      remove: function () { if (r.parentNode) r.parentNode.removeChild(r); }
    };
    api.set(0);
    return api;
  }

  root.SMCUI = {
    version: 1,
    ICONS: ICONS, ACTIONS: ACTIONS, KIND: KIND, LANG_COLORS: LANG_COLORS,
    h: h, icon: icon, kindIcon: kindIcon, kbd: kbd, kbds: kbds, button: button, toast: toast, toastStack: toastStack,
    tooltip: tooltip, brandMark: brandMark, chip: chip, chips: chips, dot: dot,
    model: model, langBar: langBar, languages: languages, LANG_MONO: LANG_MONO,
    section: dsec, layerHead: layerHead, partRow: partRow, journeyRow: journeyRow, noteRow: noteRow,
    statBand: statBand, journey: journey,
    frame: frame, sidebar: sidebar, viewHeader: viewHeader, zoomBar: zoomBar,
    sidebarJourneys: sidebarJourneys, sidebarParts: sidebarParts, sidebarNotes: sidebarNotes,
    detailsOverview: detailsOverview, detailsPart: detailsPart, setDetails: setDetails, richText: richText,
    exportItems: exportItems, search: search, fillCommandList: fillCommandList, firstEnabled: firstEnabled, commandMenu: commandMenu, highlight: hl,
    flowBar: flowBar, updateFlowBar: updateFlowBar, flowProgress: flowProgress,
    displayPopover: displayPopover, projectMenu: projectMenu, exportMenu: exportMenu, setExportRow: setExportRow,
    explainerDialog: explainerDialog, shortcutsDialog: shortcutsDialog, shortcuts: shortcuts,
    decorateMap: decorateMap, applyMapState: applyMapState, hopFx: hopFx, ripple: ripple,
    util: { fmt: fmt, fmtK: fmtK, pct: pct, mixHex: mixHex, clamp: clamp, slug: slug }
  };
})(typeof globalThis !== 'undefined' ? globalThis : this);
