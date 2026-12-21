/*
 * Show My Code — shared, deterministic layout.
 * Plain script (no imports/exports). Works in the browser (inlined into the
 * generated HTML) and in Node (import for side effects, then use globalThis.SMCLayout).
 *
 *   const L = SMCLayout.layout(codemap, { theme: 'light' })   // theme optional; 'light' darkens the layer palette
 *   L = { width, height, nodeW, nodeH,
 *         columns: [{ id, label, x, color, index }],
 *         nodes:   { [id]: { id, x, y, w, h, cx, cy, col, color, node } },   // x,y = top-left
 *         edges:   [{ index, from, to, label, d, mid: {x,y} }] }
 *   SMCLayout.flowPath(codemap, L, flow) -> [{ fromNode, toNode, edgeIndex|null, reversed, d }]
 */
(function (root) {
  'use strict';

  // Linear-style label colors: used only for small dots, icon glyphs and flow pulses.
  var PALETTE = ['#9B8AFB', '#26B5CE', '#F2C94C', '#F2994A', '#4CB782'];
  // Same hues, darkened for contrast on white (light theme: report, light PNG).
  var PALETTE_LIGHT = ['#7357F6', '#0E8FA6', '#B98A00', '#D96A1E', '#2A9563'];
  var NODE_W = 232;
  var NODE_H = 64;
  var ROW_GAP = 24;
  var MARGIN_X = 90;
  var TOP = 120;        // first possible node y
  var BOTTOM = 70;
  var BASE_W = 1600;
  var MAX_COL_GAP = 440;
  var MIN_W = 1000;

  function layout(codemap, opts) {
    var pal = opts && opts.theme === 'light' ? PALETTE_LIGHT : PALETTE;
    var layers = codemap.layers || [];
    var colIndex = {};
    layers.forEach(function (l, i) { colIndex[l.id] = i; });

    // Bucket nodes into columns, keeping file order as the starting order.
    var cols = layers.map(function () { return []; });
    (codemap.nodes || []).forEach(function (n) {
      var c = colIndex[n.layer];
      if (c === undefined) c = cols.length - 1;
      cols[c].push(n.id);
    });

    var nodeCol = {};
    cols.forEach(function (ids, c) { ids.forEach(function (id) { nodeCol[id] = c; }); });

    var neighbors = {};
    (codemap.nodes || []).forEach(function (n) { neighbors[n.id] = []; });
    (codemap.edges || []).forEach(function (e) {
      if (neighbors[e.from] && neighbors[e.to]) {
        neighbors[e.from].push(e.to);
        neighbors[e.to].push(e.from);
      }
    });

    // Barycenter sweeps to reduce edge crossings (deterministic).
    function rankMap() {
      var r = {};
      cols.forEach(function (ids) {
        ids.forEach(function (id, i) { r[id] = ids.length === 1 ? 0.5 : i / (ids.length - 1); });
      });
      return r;
    }
    for (var sweep = 0; sweep < 6; sweep++) {
      var rank = rankMap();
      cols = cols.map(function (ids) {
        var scored = ids.map(function (id, i) {
          var nb = neighbors[id].filter(function (o) { return nodeCol[o] !== nodeCol[id]; });
          var bc = nb.length ? nb.reduce(function (s, o) { return s + rank[o]; }, 0) / nb.length : rank[id];
          return { id: id, s: bc * 0.85 + rank[id] * 0.15, i: i };
        });
        scored.sort(function (a, b) { return a.s - b.s || a.i - b.i; });
        return scored.map(function (x) { return x.id; });
      });
    }

    var maxRows = cols.reduce(function (m, ids) { return Math.max(m, ids.length); }, 1);
    var nCols = Math.max(cols.length, 1);
    // Columns are at most MAX_COL_GAP apart, so 2–3 layer maps stay compact.
    var colGap = nCols > 1 ? Math.min(MAX_COL_GAP, (BASE_W - 2 * MARGIN_X - NODE_W) / (nCols - 1)) : 0;
    var width = Math.max(MIN_W, 2 * MARGIN_X + NODE_W + (nCols - 1) * colGap);
    var minH = Math.round(width * 9 / 16);
    var height = Math.max(minH, TOP + maxRows * NODE_H + (maxRows - 1) * ROW_GAP + BOTTOM);
    var span = (nCols - 1) * colGap;
    var MARGIN_L = (width - span - NODE_W) / 2;

    var columns = layers.map(function (l, i) {
      var x = MARGIN_L + i * colGap;
      return { id: l.id, label: l.label, index: i, x: x, cx: x + NODE_W / 2, color: pal[i % pal.length] };
    });

    var byId = {};
    (codemap.nodes || []).forEach(function (n) { byId[n.id] = n; });

    var nodes = {};
    var avail = height - TOP - BOTTOM;
    cols.forEach(function (ids, c) {
      var total = ids.length * NODE_H + Math.max(0, ids.length - 1) * ROW_GAP;
      var y0 = TOP + (avail - total) / 2;
      ids.forEach(function (id, r) {
        var x = columns[c].x;
        var y = y0 + r * (NODE_H + ROW_GAP);
        nodes[id] = {
          id: id, x: x, y: y, w: NODE_W, h: NODE_H,
          cx: x + NODE_W / 2, cy: y + NODE_H / 2,
          col: c, row: r, color: columns[c].color, node: byId[id]
        };
      });
    });

    // Dedupe edges (same from/to) and drop dangling ones.
    var seen = {};
    var rawEdges = [];
    (codemap.edges || []).forEach(function (e) {
      if (!nodes[e.from] || !nodes[e.to] || e.from === e.to) return;
      var k = e.from + '\u0000' + e.to;
      if (seen[k]) return;
      seen[k] = 1;
      rawEdges.push(e);
    });

    // Decide which side of each node an edge attaches to, then spread ports.
    var ports = {}; // key nodeId|side -> list of { edge, end, otherY }
    function addPort(id, side, rec) {
      var k = id + '|' + side;
      (ports[k] = ports[k] || []).push(rec);
    }
    var geo = rawEdges.map(function (e, i) {
      var a = nodes[e.from], b = nodes[e.to];
      var sideA, sideB;
      if (a.col < b.col) { sideA = 'r'; sideB = 'l'; }
      else if (a.col > b.col) { sideA = 'l'; sideB = 'r'; }
      else { sideA = 'r'; sideB = 'r'; }
      var g = { index: i, from: e.from, to: e.to, label: e.label || '', sideA: sideA, sideB: sideB, offA: 0, offB: 0 };
      addPort(e.from, sideA, { g: g, end: 'A', otherY: b.cy });
      addPort(e.to, sideB, { g: g, end: 'B', otherY: a.cy });
      return g;
    });
    Object.keys(ports).forEach(function (k) {
      var list = ports[k];
      list.sort(function (p, q) { return p.otherY - q.otherY || p.g.index - q.g.index; });
      var step = Math.min(14, (NODE_H - 24) / Math.max(1, list.length - 1));
      list.forEach(function (p, i) {
        var off = (i - (list.length - 1) / 2) * step;
        if (p.end === 'A') p.g.offA = off; else p.g.offB = off;
      });
    });

    // Free horizontal "lanes" in each column: gaps between nodes, plus above/below.
    var lanes = cols.map(function (ids) {
      var ys = ids.map(function (id) { return nodes[id]; });
      var out = [];
      if (!ys.length) { out.push(height / 2); return out; }
      out.push(ys[0].y - ROW_GAP / 2 - 6);
      for (var i = 0; i < ys.length - 1; i++) out.push((ys[i].y + ys[i].h + ys[i + 1].y) / 2);
      out.push(ys[ys.length - 1].y + NODE_H + ROW_GAP / 2 + 6);
      return out;
    });
    var laneUse = {};

    var edges = geo.map(function (g) {
      var a = nodes[g.from], b = nodes[g.to];
      var x1 = g.sideA === 'r' ? a.x + a.w : a.x;
      var y1 = a.cy + g.offA;
      var x2 = g.sideB === 'r' ? b.x + b.w : b.x;
      var y2 = b.cy + g.offB;
      var d, mid;
      if (g.sideA !== g.sideB && Math.abs(a.col - b.col) > 1) {
        // Skip-column edge: thread through the free lane of each column in between.
        var dir = a.col < b.col ? 1 : -1;
        var pts = [[x1, y1]];
        for (var c = a.col + dir; c !== b.col; c += dir) {
          var t = (c - a.col) / (b.col - a.col);
          var want = y1 + (y2 - y1) * t;
          var best = lanes[c][0];
          lanes[c].forEach(function (ly) { if (Math.abs(ly - want) < Math.abs(best - want)) best = ly; });
          var key = c + ':' + best;
          var used = laneUse[key] = (laneUse[key] || 0) + 1;
          var ly2 = best + (used - 1) * 8 * (used % 2 ? 1 : -1);
          var cx0 = columns[c].x - 26, cx1 = columns[c].x + NODE_W + 26;
          if (dir < 0) { var tmp = cx0; cx0 = cx1; cx1 = tmp; }
          pts.push([cx0, ly2], [cx1, ly2]);
        }
        pts.push([x2, y2]);
        d = 'M' + r(pts[0][0]) + ',' + r(pts[0][1]);
        var segs = [];
        for (var k = 0; k < pts.length - 1; k++) {
          var p = pts[k], q = pts[k + 1];
          if (p[1] === q[1]) { d += ' L' + r(q[0]) + ',' + r(q[1]); segs.push({ x: (p[0] + q[0]) / 2, y: p[1] }); continue; }
          var hx = (q[0] - p[0]) * 0.5;
          d += ' C' + r(p[0] + hx) + ',' + r(p[1]) + ' ' + r(q[0] - hx) + ',' + r(q[1]) + ' ' + r(q[0]) + ',' + r(q[1]);
          segs.push(bez(p[0], p[1], p[0] + hx, p[1], q[0] - hx, q[1], q[0], q[1], 0.5));
        }
        mid = segs[Math.floor(segs.length / 2)];
      } else if (g.sideA !== g.sideB) {
        var dx = Math.max(40, Math.abs(x2 - x1) * 0.5);
        var s = g.sideA === 'r' ? 1 : -1;
        var c1x = x1 + s * dx, c2x = x2 - s * dx;
        d = 'M' + r(x1) + ',' + r(y1) + ' C' + r(c1x) + ',' + r(y1) + ' ' + r(c2x) + ',' + r(y2) + ' ' + r(x2) + ',' + r(y2);
        mid = bez(x1, y1, c1x, y1, c2x, y2, x2, y2, 0.5);
      } else {
        var bulge = 46 + Math.abs(y2 - y1) * 0.18;
        var cx = Math.max(x1, x2) + bulge;
        d = 'M' + r(x1) + ',' + r(y1) + ' C' + r(cx) + ',' + r(y1) + ' ' + r(cx) + ',' + r(y2) + ' ' + r(x2) + ',' + r(y2);
        mid = bez(x1, y1, cx, y1, cx, y2, x2, y2, 0.5);
      }
      return { index: g.index, from: g.from, to: g.to, label: g.label, d: d, mid: mid };
    });

    var topY = Infinity;
    Object.keys(nodes).forEach(function (id) { topY = Math.min(topY, nodes[id].y); });
    if (!isFinite(topY)) topY = TOP;
    var labelY = Math.max(40, topY - 36);
    columns.forEach(function (c) { c.labelY = labelY; });
    return { width: width, height: height, nodeW: NODE_W, nodeH: NODE_H, labelY: labelY, columns: columns, nodes: nodes, edges: edges };
  }

  function r(v) { return Math.round(v * 10) / 10; }
  function bez(x0, y0, x1, y1, x2, y2, x3, y3, t) {
    var u = 1 - t;
    return {
      x: u * u * u * x0 + 3 * u * u * t * x1 + 3 * u * t * t * x2 + t * t * t * x3,
      y: u * u * u * y0 + 3 * u * u * t * y1 + 3 * u * t * t * y2 + t * t * t * y3
    };
  }

  // Resolve a flow into hops. Uses an existing edge (either direction) when there
  // is one; otherwise returns a straight "ghost" connector so playback never breaks.
  function flowPath(codemap, L, flow) {
    var hops = [];
    var steps = (flow && flow.steps) || [];
    for (var i = 0; i < steps.length - 1; i++) {
      var a = steps[i].node, b = steps[i + 1].node;
      if (!L.nodes[a] || !L.nodes[b] || a === b) continue;
      var hit = null, reversed = false;
      for (var j = 0; j < L.edges.length; j++) {
        var e = L.edges[j];
        if (e.from === a && e.to === b) { hit = e; reversed = false; break; }
        if (e.from === b && e.to === a && !hit) { hit = e; reversed = true; }
      }
      var d;
      if (hit) d = hit.d;
      else {
        var na = L.nodes[a], nb = L.nodes[b];
        d = 'M' + r(na.cx) + ',' + r(na.cy) + ' L' + r(nb.cx) + ',' + r(nb.cy);
      }
      hops.push({ step: i, fromNode: a, toNode: b, edgeIndex: hit ? hit.index : null, reversed: reversed, d: d });
    }
    return hops;
  }

  root.SMCLayout = { layout: layout, flowPath: flowPath, PALETTE: PALETTE, PALETTE_LIGHT: PALETTE_LIGHT };
})(typeof globalThis !== 'undefined' ? globalThis : this);
