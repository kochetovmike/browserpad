// Documents as plain data: matrices, page geometry, objects. No DOM in here, so it runs under `node --test`.
//
// page:   { key, src (id of the PDF file, null = note page), idx (page in that PDF), vx, vy (origin of its visible box),
//           bw, bh (size in points, unrotated), brot (the PDF's own /Rotate), rot (added by the user), paper, objs: [] }
// object: { id, t: ink|line|rect|ellipse|text|image, color, width, opacity, ... }
//           line: x1,y1,x2,y2,arrow. Others: x,y,w,h and rot (degrees, around the center).
//           ink: pts within an ow×oh box, stretched to w×h; hl = highlighter. text: maxw = width where lines wrap.
// Object coordinates are points on the unrotated page ("base" space), y down from the top left.
// Pages and objects are immutable: every edit makes new ones. Undo and incremental saving depend on that.

export const PT_PER_MM = 72 / 25.4;
export const A4 = { short: 595.28, long: 841.89 };
export const PAPERS = ['blank', 'lines', 'grid', 'dots'];

export function newId() {
  const b = crypto.getRandomValues(new Uint8Array(9));
  return Array.from(b, (v) => v.toString(36).padStart(2, '0')).join('');
}

// ── Matrices [a b c d e f]: X = a·x + c·y + e, Y = b·x + d·y + f ──
export const mul = (m, n) => [
  m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1],
  m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3],
  m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5]];
export const app = (m, x, y) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
export const inv = (m) => {
  const d = m[0] * m[3] - m[1] * m[2];
  return [m[3] / d, -m[1] / d, -m[2] / d, m[0] / d, (m[2] * m[5] - m[3] * m[4]) / d, (m[1] * m[4] - m[0] * m[5]) / d];
};
export const spin = (deg, x, y) => {
  const a = deg * Math.PI / 180, c = Math.cos(a), s = Math.sin(a);
  return [c * x - s * y, s * x + c * y];
};

// ── Pages ───────────────────────────────────────────────
export function notePage(landscape, paper) {
  return {
    key: newId(), src: null, idx: 0, vx: 0, vy: 0, brot: 0, rot: 0, paper: PAPERS.includes(paper) ? paper : 'blank', objs: [],
    bw: landscape ? A4.long : A4.short, bh: landscape ? A4.short : A4.long
  };
}

// Size of the page as shown (W×H, points) and M: base space -> shown page (y down).
const geomCache = new WeakMap();
export function geom(p) {
  let g = geomCache.get(p);
  if (g) return g;
  const r = (p.brot + p.rot) % 360, side = r % 180 !== 0;
  const M = { 0: [1, 0, 0, 1, 0, 0], 90: [0, 1, -1, 0, p.bh, 0], 180: [-1, 0, 0, -1, p.bw, p.bh], 270: [0, -1, 1, 0, 0, p.bw] }[r];
  g = { W: side ? p.bh : p.bw, H: side ? p.bw : p.bh, r, M, I: inv(M) };
  geomCache.set(p, g);
  return g;
}

// Turning a PDF page rotates it with everything on it. A note page swaps between horizontal and vertical paper:
// the writing stays upright, and shrinks only if it would run off the new edge.
export function turnPage(p) {
  if (p.src !== null) return { ...p, rot: (p.rot + 90) % 360 };
  const bw = p.bh, bh = p.bw;
  let right = 0, bottom = 0;
  p.objs.forEach((o) => { const b = bounds(o); right = Math.max(right, b.x + b.w); bottom = Math.max(bottom, b.y + b.h); });
  // Things that already stuck out of the old page do not count.
  const k = Math.min(1, bw / Math.min(Math.max(right, 1), p.bw), bh / Math.min(Math.max(bottom, 1), p.bh));
  return { ...p, bw, bh, objs: k < 1 ? p.objs.map((o) => scaleObj(o, k)) : p.objs };
}

// Ruling of a note page as segments (see outline). Dots are tiny lines with round caps.
export function paperRuling(p) {
  const mm = PT_PER_MM, segs = [], { bw: w, bh: h } = p;
  if (p.src !== null || p.paper === 'blank') return null;
  if (p.paper === 'lines') {
    for (let y = 20 * mm; y < h - 5 * mm; y += 8 * mm) segs.push(['M', 0, y], ['L', w, y]);
    return { segs, width: 0.5, color: '#b9c4d0' };
  }
  const n = 5 * mm, x0 = (w % n) / 2, y0 = (h % n) / 2;
  if (p.paper === 'grid') {
    for (let x = x0; x <= w; x += n) segs.push(['M', x, 0], ['L', x, h]);
    for (let y = y0; y <= h; y += n) segs.push(['M', 0, y], ['L', w, y]);
    return { segs, width: 0.4, color: '#ccd4dd' };
  }
  for (let y = y0; y <= h; y += n) for (let x = x0; x <= w; x += n) segs.push(['M', x, y], ['L', x + 0.01, y]);
  return { segs, width: 1.2, color: '#a9b4c0' };
}

// ── Text ────────────────────────────────────────────────
// base: baseline of the first line, in font sizes from the top of the box.
export const FONTS = {
  sans: { css: 'Arial, Helvetica, sans-serif', base: 0.946, pdf: ['Helvetica', 'HelveticaBold'] },
  serif: { css: '"Times New Roman", Times, serif', base: 0.937, pdf: ['TimesRoman', 'TimesRomanBold'] },
  mono: { css: '"Courier New", Courier, monospace', base: 0.866, pdf: ['Courier', 'CourierBold'] }
};
export const LINE = 1.2;

// (text, css font at 100px) -> width in px. The browser sets a canvas-based one (src/draw.js).
let measure = (s) => s.length * 50;
export const setMeasure = (fn) => { measure = fn; };

const layoutCache = new WeakMap();
export function layoutText(o) {
  let l = layoutCache.get(o);
  if (l) return l;
  const font = (o.bold ? 'bold ' : '') + '100px ' + FONTS[o.font].css;
  const width = (s) => measure(s, font) * o.size / 100;
  const max = o.maxw || Infinity, lines = [];
  for (const para of o.text.split('\n')) {
    if (width(para) <= max) { lines.push(para); continue; }
    let cur = '';
    for (let tok of para.match(/\s+|\S+/g)) {
      if (/^\s/.test(tok) || width(cur + tok) <= max) { cur += tok; continue; }
      if (cur.trim()) lines.push(cur.trimEnd());
      while (width(tok) > max) {
        const chars = Array.from(tok);
        let n = 1;
        while (n < chars.length && width(chars.slice(0, n + 1).join('')) <= max) n++;
        if (n >= chars.length) break;
        lines.push(chars.slice(0, n).join(''));
        tok = chars.slice(n).join('');
      }
      cur = tok;
    }
    lines.push(cur.trimEnd());
  }
  const w = Math.min(max, Math.max(o.size * 0.3, ...lines.map(width)));
  l = { lines, w, h: lines.length * o.size * LINE };
  layoutCache.set(o, l);
  return l;
}
// Resizes the box to the text, keeping its top left corner in place, also when it is rotated.
export function fitText(o) {
  const b = layoutText(o), d = spin(o.rot, (b.w - o.w) / 2, (b.h - o.h) / 2);
  return { ...o, x: o.x + o.w / 2 + d[0] - b.w / 2, y: o.y + o.h / 2 + d[1] - b.h / 2, w: b.w, h: b.h };
}

// ── Objects ─────────────────────────────────────────────
// Local space of an object (0..w, 0..h) -> base space.
export function objMatrix(o) {
  if (o.t === 'line') return [1, 0, 0, 1, 0, 0];
  const a = o.rot * Math.PI / 180, c = Math.cos(a), s = Math.sin(a);
  return mul([c, s, -s, c, o.x + o.w / 2, o.y + o.h / 2], [1, 0, 0, 1, -o.w / 2, -o.h / 2]);
}
export function bounds(o) {
  const m = objMatrix(o);
  const q = o.t === 'line' ? [[o.x1, o.y1], [o.x2, o.y2]] : [[0, 0], [o.w, 0], [o.w, o.h], [0, o.h]].map((c) => app(m, c[0], c[1]));
  const xs = q.map((c) => c[0]), ys = q.map((c) => c[1]), x = Math.min(...xs), y = Math.min(...ys);
  return { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y };
}
export function moved(o, dx, dy) {
  return o.t === 'line' ? { ...o, x1: o.x1 + dx, y1: o.y1 + dy, x2: o.x2 + dx, y2: o.y2 + dy } : { ...o, x: o.x + dx, y: o.y + dy };
}
// Scales everything about the page's top left corner.
export function scaleObj(o, k) {
  const n = { ...o };
  ['x', 'y', 'w', 'h', 'x1', 'y1', 'x2', 'y2', 'width', 'size', 'maxw'].forEach((f) => { if (typeof n[f] === 'number') n[f] *= k; });
  return n;
}
// Object under the handle h ('p1', 'p2', 'rot', 'e' = wrap width, or a corner 'xy') dragged to base point b.
export function dragHandle(o, h, b, shift) {
  if (h === 'p1') return { ...o, x1: b[0], y1: b[1] };
  if (h === 'p2') return { ...o, x2: b[0], y2: b[1] };
  if (h === 'rot') {
    let a = Math.atan2(b[1] - o.y - o.h / 2, b[0] - o.x - o.w / 2) * 180 / Math.PI + 90;
    const near = Math.round(a / 45) * 45;
    if (shift) a = Math.round(a / 15) * 15; else if (Math.abs(a - near) < 3) a = near;
    return { ...o, rot: (a + 360) % 360 };
  }
  const m = objMatrix(o);
  if (h === 'e') {
    const from = app(m, 0, 0), d = spin(-o.rot, b[0] - from[0], b[1] - from[1]);
    return fitText({ ...o, maxw: Math.max(o.size * 2, d[0]) });
  }
  // Corner: the opposite corner stays put.
  const sx = h[0] === '1' ? 1 : -1, sy = h[1] === '1' ? 1 : -1;
  const fixed = app(m, sx > 0 ? 0 : o.w, sy > 0 ? 0 : o.h);
  const d = spin(-o.rot, b[0] - fixed[0], b[1] - fixed[1]);
  let w = Math.max(4, d[0] * sx), hh = Math.max(4, d[1] * sy);
  const keep = o.t === 'text' || (o.t === 'image' || o.t === 'ink' ? !shift : shift);
  if (keep) { const k = Math.max(w / o.w, hh / o.h); w = o.w * k; hh = o.h * k; }
  const next = { ...o };
  if (o.t === 'text') {
    next.size = Math.max(4, Math.min(400, o.size * w / o.w));
    if (o.maxw) next.maxw = o.maxw * next.size / o.size;
    const l = layoutText(next); w = l.w; hh = l.h;
  }
  const off = spin(o.rot, sx * w / 2, sy * hh / 2);
  return Object.assign(next, { w, h: hh, x: fixed[0] + off[0] - w / 2, y: fixed[1] + off[1] - hh / 2 });
}

// Outline as M/L/C/Z segments in local space, shared by screen (SVG), thumbnails (canvas) and PDF.
export function outline(o) {
  if (o.t === 'line') {
    const seg = [['M', o.x1, o.y1], ['L', o.x2, o.y2]];
    if (o.arrow) {
      const a = Math.atan2(o.y2 - o.y1, o.x2 - o.x1), n = 6 + o.width * 3;
      seg.push(['M', o.x2 - n * Math.cos(a - 0.5), o.y2 - n * Math.sin(a - 0.5)], ['L', o.x2, o.y2],
        ['L', o.x2 - n * Math.cos(a + 0.5), o.y2 - n * Math.sin(a + 0.5)]);
    }
    return seg;
  }
  const w = o.w, h = o.h;
  if (o.t === 'rect') return [['M', 0, 0], ['L', w, 0], ['L', w, h], ['L', 0, h], ['Z']];
  if (o.t === 'ellipse') {
    const rx = w / 2, ry = h / 2, k = 0.5523, kx = rx * k, ky = ry * k;
    return [['M', w, ry], ['C', w, ry + ky, rx + kx, h, rx, h], ['C', rx - kx, h, 0, ry + ky, 0, ry],
      ['C', 0, ry - ky, rx - kx, 0, rx, 0], ['C', rx + kx, 0, w, ry - ky, w, ry], ['Z']];
  }
  // Ink: smooth curve through the midpoints of the recorded points.
  const q = o.pts.map((a) => [a[0] * w / o.ow, a[1] * h / o.oh]);
  const seg = [['M', q[0][0], q[0][1]]];
  let c = q[0];
  for (let i = 1; i < q.length - 1; i++) {
    const b = q[i], e = [(b[0] + q[i + 1][0]) / 2, (b[1] + q[i + 1][1]) / 2];
    seg.push(['C', c[0] + (b[0] - c[0]) * 2 / 3, c[1] + (b[1] - c[1]) * 2 / 3, e[0] + (b[0] - e[0]) * 2 / 3, e[1] + (b[1] - e[1]) * 2 / 3, e[0], e[1]]);
    c = e;
  }
  const z = q[q.length - 1];
  // A dot is a line too short to see; canvas skips lines of zero length.
  seg.push(['L', z[0] + (q.length === 1 ? 0.01 : 0), z[1]]);
  return seg;
}
export function makeInk(pts, st, hl) {
  let x = Infinity, y = Infinity, x2 = -Infinity, y2 = -Infinity;
  pts.forEach((a) => { x = Math.min(x, a[0]); y = Math.min(y, a[1]); x2 = Math.max(x2, a[0]); y2 = Math.max(y2, a[1]); });
  const w = Math.max(x2 - x, 0.01), h = Math.max(y2 - y, 0.01), cut = (v) => Math.round(v * 100) / 100;
  return { t: 'ink', hl, x, y, w, h, ow: w, oh: h, rot: 0, pts: pts.map((a) => [cut(a[0] - x), cut(a[1] - y)]), ...st };
}
