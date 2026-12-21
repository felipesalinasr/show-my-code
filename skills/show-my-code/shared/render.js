/*
 * Show My Code — shared SVG map renderer (browser only, plain script).
 * Builds the map into an <svg> using DOM APIs + textContent only (never innerHTML
 * with data), so text from codemap.json can't inject markup.
 *
 *   const refs = SMCRender.renderMap(svgEl, codemap, L, { edgeLabels: true, fit: true, theme: 'dark' })
 *     fit: trim labels to card width · theme: 'light' adds class smc-light to the svg (pair with layout(..., {theme:'light'}))
 *   refs = {
 *     root,                                // <g class="smc-root">
 *     columns: [{ id, g, label, count, dot, lane }],   // Linear board header: dot + label + count; lane = column bg (opts.lanes !== false)
 *     nodes:   { [id]: { g, bg, icon, label, sub, glow } },   // g has data-node-id, transform translate(x,y)
 *     edges:   [{ index, from, to, g, path, labelG }],       // g has data-edge-index
 *     layers:  { columns: <g>, edges: <g>, nodes: <g>, overlay: <g> }  // overlay: empty, for flow pulses etc.
 *   }
 *   SMCRender.ICONS[kind] -> svg path "d" in a 24x24 box
 *   SMCRender.el(tag, attrs, parent)        -> SVG element helper
 */
(function (root) {
  'use strict';

  var NS = 'http://www.w3.org/2000/svg';

  var ICONS = {
    ui: 'M3 5h18v14H3z M3 9h18 M6 7h.01 M8.5 7h.01',
    api: 'M8 7l-5 5 5 5 M16 7l5 5-5 5 M13.5 5l-3 14',
    logic: 'M12 3l8 4.5v9L12 21l-8-4.5v-9z M12 8l4 2.25v4.5L12 17l-4-2.25v-4.5z',
    data: 'M4 6c0-1.7 3.6-3 8-3s8 1.3 8 3-3.6 3-8 3-8-1.3-8-3z M4 6v12c0 1.7 3.6 3 8 3s8-1.3 8-3V6 M4 12c0 1.7 3.6 3 8 3s8-1.3 8-3',
    auth: 'M6 11h12v9H6z M8.5 11V8a3.5 3.5 0 0 1 7 0v3 M12 15v2',
    external: 'M7 18h10a4 4 0 0 0 .6-7.95A6 6 0 0 0 6.1 9.6 4.2 4.2 0 0 0 7 18z',
    config: 'M4 7h9 M17 7h3 M4 17h3 M11 17h9 M15 5v4 M9 15v4',
    job: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z M12 7v5l3.5 2.5',
    util: 'M4 8l8-4 8 4v8l-8 4-8-4z M4 8l8 4 8-4 M12 12v8'
  };

  function el(tag, attrs, parent) {
    var n = document.createElementNS(NS, tag);
    if (attrs) for (var k in attrs) if (Object.prototype.hasOwnProperty.call(attrs, k)) n.setAttribute(k, String(attrs[k]));
    if (parent) parent.appendChild(n);
    return n;
  }

  function hexA(hex, a) {
    if (!/^#?[0-9a-f]{6}$/i.test(String(hex))) return 'rgba(138,143,152,' + a + ')';
    var h = hex.replace('#', '');
    var n = parseInt(h, 16);
    return 'rgba(' + ((n >> 16) & 255) + ',' + ((n >> 8) & 255) + ',' + (n & 255) + ',' + a + ')';
  }

  function truncate(s, max) {
    s = String(s == null ? '' : s);
    return s.length > max ? s.slice(0, max - 1) + '\u2026' : s;
  }

  function subLabel(node) {
    var f = String((node.files && node.files[0]) || node.kind || '');
    return f.length > 48 ? '\u2026' + f.slice(-47) : f;
  }

  // Fit a <text> into maxW: first shrink the font (down to minPx), then trim.
  // fromStart=true trims the beginning (keeps the useful end of file paths).
  // Needs a rendered document; silently does nothing otherwise.
  function fitText(t, maxW, minPx, fromStart) {
    try {
      if (!t.getComputedTextLength || t.getComputedTextLength() <= maxW) return;
      var px = parseFloat(getComputedStyle(t).fontSize) || 16;
      minPx = minPx || px;
      var g = 0;
      while (t.getComputedTextLength() > maxW && px > minPx && g++ < 40) {
        px = Math.max(minPx, px - 0.5);
        t.style.fontSize = px + 'px';
      }
      if (t.getComputedTextLength() <= maxW) return;
      var full = t.textContent;
      var cut = function (k) {
        return fromStart ? '\u2026' + full.slice(full.length - k).replace(/^\s+/, '')
                         : full.slice(0, k).replace(/\s+$/, '') + '\u2026';
      };
      var lo = 1, hi = full.length;
      while (lo < hi) {
        var mid = (lo + hi + 1) >> 1;
        t.textContent = cut(mid);
        if (t.getComputedTextLength() <= maxW) lo = mid; else hi = mid - 1;
      }
      var out = cut(lo);
      if (fromStart) {
        // Prefer cutting at a path boundary: "…/notes/route.ts", not "…api/notes/route.ts" cut mid-word.
        var body = out.slice(1);
        var slash = body.indexOf('/');
        if (slash > 0 && slash < body.length - 1) out = '\u2026' + body.slice(slash);
      }
      t.textContent = out;
    } catch (e) { /* not rendered: keep char-based truncation */ }
  }

  function renderMap(svg, codemap, L, opts) {
    opts = opts || {};
    while (svg.firstChild) svg.removeChild(svg.firstChild);
    svg.setAttribute('viewBox', '0 0 ' + L.width + ' ' + L.height);
    svg.setAttribute('class', ((svg.getAttribute('class') || '').replace(/\bsmc-(svg|light)\b/g, '') + ' smc-svg' + (opts.theme === 'light' ? ' smc-light' : '')).replace(/\s+/g, ' ').trim());

    var defs = el('defs', null, svg);
    // Arrowhead marker (neutral). Highlighted edges can use #smc-arrow-strong / #smc-arrow-accent.
    var light = opts.theme === 'light';
    [['smc-arrow', light ? '#b3b7bf' : '#4a4d55'], ['smc-arrow-strong', light ? '#6f737c' : '#9a9ea8'], ['smc-arrow-accent', light ? '#0050f0' : '#7ea3ff']].forEach(function (a) {
      var m = el('marker', { id: a[0], viewBox: '0 0 10 10', refX: 8.5, refY: 5, markerWidth: 6, markerHeight: 6, orient: 'auto-start-reverse' }, defs);
      el('path', { d: 'M1,1.5 L8.5,5 L1,8.5 z', fill: a[1] }, m);
    });
    // Soft glow filter (video only; the map uses rings, not glows)
    var f = el('filter', { id: 'smc-glow', x: '-50%', y: '-50%', width: '200%', height: '200%' }, defs);
    el('feGaussianBlur', { stdDeviation: 8, result: 'b' }, f);
    var merge = el('feMerge', null, f);
    el('feMergeNode', { in: 'b' }, merge);
    el('feMergeNode', { in: 'SourceGraphic' }, merge);

    var rootG = el('g', { class: 'smc-root' }, svg);
    var gCols = el('g', { class: 'smc-columns' }, rootG);
    var gEdges = el('g', { class: 'smc-edges' }, rootG);
    var gNodes = el('g', { class: 'smc-nodes' }, rootG);
    var gOverlay = el('g', { class: 'smc-overlay' }, rootG);

    // Count nodes per column for Linear-board-style headers: "● Server  4"
    var perCol = {};
    Object.keys(L.nodes).forEach(function (id) { var c = L.nodes[id].col; perCol[c] = (perCol[c] || 0) + 1; });
    var nodeBottom = 0;
    Object.keys(L.nodes).forEach(function (id) { var n = L.nodes[id]; nodeBottom = Math.max(nodeBottom, n.y + n.h); });

    var columns = L.columns.map(function (c) {
      var g = el('g', { class: 'smc-col', 'data-col-id': c.id }, gCols);
      var ly = c.labelY || L.labelY || 70;
      var lane = null;
      if (opts.lanes !== false) {
        lane = el('rect', { class: 'smc-lane', x: c.x - 12, y: ly - 26, width: L.nodeW + 24, height: Math.max(80, nodeBottom - ly + 40), rx: 12 }, g);
      }
      var dot = el('circle', { class: 'smc-col-dot', cx: c.x + 5, cy: ly - 4.5, r: 4, fill: c.color }, g);
      var label = el('text', { class: 'smc-col-label', x: c.x + 17, y: ly }, g);
      label.textContent = truncate(c.label, 22);
      var count = el('text', { class: 'smc-col-count', x: c.x + 17, y: ly }, g);
      count.textContent = String(perCol[c.index] || 0);
      try { count.setAttribute('x', String(c.x + 17 + label.getComputedTextLength() + 8)); } catch (e) { /* not rendered */ }
      return { id: c.id, g: g, label: label, count: count, dot: dot, lane: lane, rule: dot };
    });

    var edges = L.edges.map(function (e) {
      var g = el('g', { class: 'smc-edge-g', 'data-edge-index': e.index, 'data-from': e.from, 'data-to': e.to }, gEdges);
      var path = el('path', { class: 'smc-edge', d: e.d, 'marker-end': 'url(#smc-arrow)' }, g);
      var labelG = null;
      if (opts.edgeLabels !== false && e.label) {
        labelG = el('g', { class: 'smc-edge-label-g', transform: 'translate(' + e.mid.x + ',' + e.mid.y + ')' }, g);
        var t = truncate(e.label, 24);
        var bgR = el('rect', { class: 'smc-edge-label-bg', x: -20, y: -10, width: 40, height: 20, rx: 6 }, labelG);
        var tx = el('text', { class: 'smc-edge-label', x: 0, y: 3.8, 'text-anchor': 'middle' }, labelG);
        tx.textContent = t;
        var w = Math.max(30, t.length * 6 + 16);
        try { w = tx.getComputedTextLength() + 16; } catch (err) { /* not rendered */ }
        bgR.setAttribute('x', String(-w / 2)); bgR.setAttribute('width', String(w));
      }
      return { index: e.index, from: e.from, to: e.to, g: g, path: path, labelG: labelG };
    });

    var nodes = {};
    Object.keys(L.nodes).forEach(function (id) {
      var n = L.nodes[id];
      var data = n.node || {};
      var g = el('g', { class: 'smc-node', 'data-node-id': id, 'data-kind': data.kind || 'util', transform: 'translate(' + n.x + ',' + n.y + ')' }, gNodes);
      // Selection / activity ring (Linear focus ring: accent, no blur). Video may add filter="url(#smc-glow)".
      var glow = el('rect', { class: 'smc-node-glow', x: -3, y: -3, width: n.w + 6, height: n.h + 6, rx: 13, fill: 'none', stroke: n.color, 'stroke-width': 2, opacity: 0 }, g);
      var bg = el('rect', { class: 'smc-node-bg', x: 0.5, y: 0.5, width: n.w - 1, height: n.h - 1, rx: 10 }, g);
      el('rect', { class: 'smc-node-hl', x: 10, y: 1, width: n.w - 20, height: 1 }, g); // top edge highlight
      var ic = 32, icx = 14, icy = (n.h - ic) / 2;
      var iconG = el('g', { class: 'smc-node-icon', transform: 'translate(' + icx + ',' + icy + ')' }, g);
      el('rect', { class: 'smc-node-icon-bg', x: 0.5, y: 0.5, width: ic - 1, height: ic - 1, rx: 8, fill: hexA(n.color, 0.1), stroke: hexA(n.color, 0.22) }, iconG);
      el('path', { d: ICONS[data.kind] || ICONS.util, transform: 'translate(7,7) scale(0.75)', fill: 'none', stroke: n.color, 'stroke-width': 2, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }, iconG);
      var tx0 = icx + ic + 12;
      var label = el('text', { class: 'smc-node-label', x: tx0, y: n.h / 2 - 2.5 }, g);
      label.textContent = truncate(data.label || id, 26);
      var sub = el('text', { class: 'smc-node-sub', x: tx0, y: n.h / 2 + 14 }, g);
      sub.textContent = subLabel(data);
      // Remember the full text and the fit budget, so refit() can redo it once web fonts apply.
      label.setAttribute('data-full', label.textContent); label.setAttribute('data-fit', [n.w - tx0 - 12, 13, 0].join(','));
      sub.setAttribute('data-full', sub.textContent); sub.setAttribute('data-fit', [n.w - tx0 - 12, 10, 1].join(','));
      if (opts.fit !== false) { fitText(label, n.w - tx0 - 12, 13, false); fitText(sub, n.w - tx0 - 12, 10, true); }
      nodes[id] = { g: g, bg: bg, icon: iconG, label: label, sub: sub, glow: glow };
    });

    return {
      root: rootG,
      columns: columns,
      nodes: nodes,
      edges: edges,
      layers: { columns: gCols, edges: gEdges, nodes: gNodes, overlay: gOverlay }
    };
  }

  // Re-fit every card label from its full text. Measuring before web fonts apply uses a
  // fallback font with different widths, so pages call this once document.fonts settles.
  function refit(refs) {
    if (!refs || !refs.nodes) return;
    Object.keys(refs.nodes).forEach(function (id) {
      var r = refs.nodes[id];
      [r.label, r.sub].forEach(function (t) {
        if (!t || !t.hasAttribute('data-full')) return;
        var f = String(t.getAttribute('data-fit') || '').split(',').map(Number);
        if (!(f[0] > 0)) return;
        t.style.fontSize = '';
        t.textContent = t.getAttribute('data-full');
        fitText(t, f[0], f[1], f[2] === 1);
      });
    });
  }

  root.SMCRender = { renderMap: renderMap, refit: refit, ICONS: ICONS, el: el, hexA: hexA, truncate: truncate, fitText: fitText };
})(typeof globalThis !== 'undefined' ? globalThis : this);
