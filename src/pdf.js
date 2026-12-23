// PDF in (pdf.js: view) and out (pdf-lib: export). Both libraries are large, so they load on first use.
import { FONTS, LINE, geom, layoutText, mul, newId, objMatrix, outline, paperRuling } from './model.js';
import { cssFont } from './draw.js';

const scripts = new Map();
function script(src) {
  if (!scripts.has(src)) {
    scripts.set(src, new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = src;
      s.onload = resolve;
      s.onerror = () => { scripts.delete(src); s.remove(); reject(new Error('Could not load ' + src)); };
      document.head.append(s);
    }));
  }
  return scripts.get(src);
}

export async function openPdf(data) {
  await script('vendor/pdf.min.js');
  pdfjsLib.GlobalWorkerOptions.workerSrc = 'vendor/pdf.worker.min.js';
  // pdf.js takes over the buffer it is given, so it gets a copy.
  return pdfjsLib.getDocument({ data: new Uint8Array(data.slice(0)), isEvalSupported: false }).promise;
}
export async function pagesOf(pdf, fileId) {
  const list = [];
  for (let i = 0; i < pdf.numPages; i++) {
    const pg = await pdf.getPage(i + 1), v = pg.view;
    list.push({ key: newId(), src: fileId, idx: i, vx: v[0], vy: v[1], bw: v[2] - v[0], bh: v[3] - v[1], brot: ((pg.rotate || 0) % 360 + 360) % 360, rot: 0, paper: 'blank', objs: [] });
  }
  return list;
}
export async function renderPdfPage(pdf, p, ctx, k, onTask) {
  const page = await pdf.getPage(p.idx + 1);
  const task = page.render({ canvasContext: ctx, viewport: page.getViewport({ scale: k, rotation: geom(p).r }) });
  if (onTask) onTask(task);
  await task.promise;
}
export async function renderText(pdf, p, div) {
  const page = await pdf.getPage(p.idx + 1);
  await pdfjsLib.renderTextLayer({ textContentSource: await page.getTextContent(), container: div, viewport: page.getViewport({ scale: 1, rotation: geom(p).r }) }).promise;
}

const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);

// The built-in PDF fonts only cover Western European characters; other text is drawn as a sharp image.
async function textImage(o) {
  const k = Math.min(6, 4000 / Math.max(o.w, o.h)), pad = o.size * 0.3;
  const c = document.createElement('canvas');
  c.width = Math.ceil((o.w + 2 * pad) * k); c.height = Math.ceil((o.h + 2 * pad) * k);
  const ctx = c.getContext('2d');
  ctx.scale(k, k);
  ctx.fillStyle = o.color;
  ctx.font = cssFont(o);
  layoutText(o).lines.forEach((l, i) => ctx.fillText(l, pad, pad + (i * LINE + FONTS[o.font].base) * o.size));
  const blob = await new Promise((r) => c.toBlob(r, 'image/png'));
  return { bytes: await blob.arrayBuffer(), w: c.width / k, h: c.height / k, pad };
}

const path = (L, segs) => segs.map((s) => s[0] === 'M' ? L.moveTo(s[1], s[2]) : s[0] === 'L' ? L.lineTo(s[1], s[2])
  : s[0] === 'C' ? L.appendBezierCurve(...s.slice(1)) : L.closePath());

// toPdf: base space -> PDF space of this page.
async function drawObjects(L, out, pg, objs, toPdf, cache, getFile) {
  const { fonts, images } = cache;
  for (const o of objs.filter((x) => x.hl).concat(objs.filter((x) => !x.hl))) {
    const m = mul(toPdf, objMatrix(o));
    const flip = (x, y) => L.concatTransformationMatrix(...mul(m, [1, 0, 0, -1, x, y]));
    pg.pushOperators(L.pushGraphicsState());
    if (o.t === 'image') {
      if (!images.has(o.img)) {
        const f = await getFile(o.img);
        images.set(o.img, f && await (f.type === 'image/jpeg' ? out.embedJpg(f.data) : out.embedPng(f.data)));
      }
      pg.pushOperators(flip(0, o.h));
      if (images.get(o.img)) pg.drawImage(images.get(o.img), { x: 0, y: 0, width: o.w, height: o.h, opacity: o.opacity });
    } else if (o.t === 'text') {
      const name = FONTS[o.font].pdf[o.bold ? 1 : 0], lines = layoutText(o).lines;
      if (!fonts.has(name)) fonts.set(name, await out.embedFont(L.StandardFonts[name]));
      const font = fonts.get(name);
      let ok = true;
      try { lines.forEach((l) => font.encodeText(l)); } catch { ok = false; }
      if (ok) {
        pg.pushOperators(flip(0, o.h));
        lines.forEach((l, i) => {
          if (l) pg.drawText(l, { x: 0, y: o.h - (i * LINE + FONTS[o.font].base) * o.size, size: o.size, font, color: L.rgb(...rgb(o.color)), opacity: o.opacity });
        });
      } else {
        const im = await textImage(o);
        pg.pushOperators(flip(-im.pad, im.h - im.pad));
        pg.drawImage(await out.embedPng(im.bytes), { x: 0, y: 0, width: im.w, height: im.h, opacity: o.opacity });
      }
    } else {
      const gs = pg.maybeEmbedGraphicsState({ opacity: o.opacity, borderOpacity: o.opacity, blendMode: o.hl ? L.BlendMode.Multiply : undefined });
      const c = rgb(o.color);
      pg.pushOperators(
        ...(gs ? [L.setGraphicsState(gs)] : []),
        L.concatTransformationMatrix(...m),
        L.setLineCap(L.LineCapStyle.Round), L.setLineJoin(L.LineJoinStyle.Round),
        L.setStrokingRgbColor(...c), L.setFillingRgbColor(...c), L.setLineWidth(o.width),
        ...path(L, outline(o)), o.fill ? L.fill() : L.stroke());
    }
    pg.pushOperators(L.popGraphicsState());
  }
}

// getFile: id -> { type, data } of an original PDF or an image.
export async function buildPdf(list, title, getFile) {
  await script('vendor/pdf-lib.min.js');
  const L = PDFLib, out = await L.PDFDocument.create();
  if (title) out.setTitle(title);
  out.setProducer('BrowserPad');
  const cache = { fonts: new Map(), images: new Map() };
  // Copy pages in one batch per source file, so shared fonts and images are stored once.
  const want = new Map(), copies = new Map();
  list.forEach((p) => { if (p.src !== null) want.set(p.src, (want.get(p.src) || []).concat(p)); });
  for (const [src, ps] of want) {
    const doc = await L.PDFDocument.load((await getFile(src)).data);
    (await out.copyPages(doc, ps.map((p) => p.idx))).forEach((c, i) => copies.set(ps[i], c));
  }
  for (const p of list) {
    let pg, toPdf;
    if (p.src === null) {
      pg = out.addPage([p.bw, p.bh]);
      toPdf = [1, 0, 0, -1, 0, p.bh];
      const rule = paperRuling(p);
      if (rule) {
        pg.pushOperators(L.pushGraphicsState(), L.concatTransformationMatrix(...toPdf), L.setLineCap(L.LineCapStyle.Round),
          L.setLineWidth(rule.width), L.setStrokingRgbColor(...rgb(rule.color)), ...path(L, rule.segs), L.stroke(), L.popGraphicsState());
      }
    } else {
      pg = out.addPage(copies.get(p));
      // Copies of one page may share their content list; each needs its own before drawing on it.
      const name = L.PDFName.of('Contents'), contents = pg.node.lookup(name);
      if (contents instanceof L.PDFArray) pg.node.set(name, contents.clone(out.context));
      pg.setRotation(L.degrees(geom(p).r));
      toPdf = [1, 0, 0, -1, p.vx, p.vy + p.bh];
    }
    if (p.objs.length) await drawObjects(L, out, pg, p.objs, toPdf, cache, getFile);
  }
  return out.save();
}

export const pdfProblem = (e) => /encrypt/i.test(e && e.message || '')
  ? 'The original PDF is encrypted. You can view it and make notes here, but it cannot be exported.'
  : 'Could not create the PDF: ' + (e && e.message || e);
