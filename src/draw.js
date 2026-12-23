// Draws pages' objects on the screen (SVG) and on canvases (thumbnails).
import { FONTS, LINE, layoutText, mul, objMatrix, outline, paperRuling, setMeasure, geom } from './model.js';

const ctx0 = document.createElement('canvas').getContext('2d');
setMeasure((s, font) => { ctx0.font = font; return ctx0.measureText(s).width; });

export const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
export const mat = (m) => 'matrix(' + m.map((v) => +v.toFixed(5)).join(' ') + ')';
export const cssFont = (o, line) => (o.bold ? 'bold ' : '') + o.size + 'px' + (line ? '/' + line : '') + ' ' + FONTS[o.font].css;

// assets: Map of image id -> { url, img }
export function objSvg(o, assets) {
  let s = '<g data-id="' + esc(o.id) + '" data-t="' + esc(o.t) + '" transform="' + mat(objMatrix(o)) + '"><g opacity="' + +o.opacity + '">';
  const box = '<rect class="hit a" width="' + +o.w + '" height="' + +o.h + '" fill="none"/>';
  if (o.t === 'image') {
    const a = assets.get(o.img);
    s += (a ? '<image href="' + a.url + '" width="' + +o.w + '" height="' + +o.h + '" preserveAspectRatio="none"/>' : '') + '</g>' + box;
  } else if (o.t === 'text') {
    s += '<text fill="' + esc(o.color) + '" style="white-space:pre;font:' + esc(cssFont(o)) + '">'
      + layoutText(o).lines.map((l, i) => '<tspan x="0" y="' + (i * LINE + FONTS[o.font].base) * o.size + '">' + esc(l) + '</tspan>').join('') + '</text></g>' + box;
  } else {
    const d = outline(o).map((c) => c[0] + c.slice(1).map((v) => +v.toFixed(2)).join(' ')).join('');
    s += '<path d="' + d + '" ' + (o.fill ? 'fill="' + esc(o.color) + '"'
      : 'fill="none" stroke="' + esc(o.color) + '" stroke-width="' + +o.width + '" stroke-linecap="round" stroke-linejoin="round"') + '/></g>';
    s += '<path class="hit ' + (o.fill ? 'a' : 's') + '" d="' + d + '" fill="none" stroke="transparent" stroke-width="' + Math.max(o.width, 10) + '"/>';
  }
  return s + '</g>';
}

// Objects never change, so their paths can be kept: pages are redrawn often, with few new objects.
const paths = new WeakMap();
function pathOf(o) {
  let p = paths.get(o);
  if (!p) { p = new Path2D(); trace(p, outline(o)); paths.set(o, p); }
  return p;
}
function trace(ctx, segs) {
  segs.forEach((s) => {
    if (s[0] === 'M') ctx.moveTo(s[1], s[2]);
    else if (s[0] === 'L') ctx.lineTo(s[1], s[2]);
    else if (s[0] === 'C') ctx.bezierCurveTo(s[1], s[2], s[3], s[4], s[5], s[6]);
    else ctx.closePath();
  });
}

// k = canvas pixels per point, on both.
export function paintRuling(ctx, p, k) {
  const rule = paperRuling(p);
  if (!rule) return;
  ctx.save();
  ctx.setTransform(...mul([k, 0, 0, k, 0, 0], geom(p).M));
  ctx.lineCap = 'round'; ctx.lineWidth = rule.width; ctx.strokeStyle = rule.color;
  ctx.beginPath();
  trace(ctx, rule.segs);
  ctx.stroke();
  ctx.restore();
}
export function paintObjects(ctx, p, k, assets) {
  const base = mul([k, 0, 0, k, 0, 0], geom(p).M);
  for (const o of p.objs.filter((x) => x.hl).concat(p.objs.filter((x) => !x.hl))) {
    ctx.save();
    ctx.setTransform(...mul(base, objMatrix(o)));
    ctx.globalAlpha = o.opacity;
    if (o.t === 'image') {
      const a = assets.get(o.img);
      if (a) ctx.drawImage(a.img, 0, 0, o.w, o.h);
    } else if (o.t === 'text') {
      ctx.fillStyle = o.color; ctx.font = cssFont(o);
      layoutText(o).lines.forEach((l, i) => ctx.fillText(l, 0, (i * LINE + FONTS[o.font].base) * o.size));
    } else {
      if (o.hl) ctx.globalCompositeOperation = 'multiply';
      ctx.lineCap = ctx.lineJoin = 'round'; ctx.lineWidth = o.width; ctx.strokeStyle = ctx.fillStyle = o.color;
      if (o.fill) ctx.fill(pathOf(o)); else ctx.stroke(pathOf(o));
    }
    ctx.restore();
  }
}
