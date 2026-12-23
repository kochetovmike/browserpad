import test from 'node:test';
import assert from 'node:assert/strict';
import { app, bounds, dragHandle, fitText, geom, layoutText, makeInk, mul, inv, notePage, outline, paperRuling, turnPage } from '../src/model.js';

const near = (a, b, e = 1e-6) => assert.ok(Math.abs(a - b) < e, a + ' is not near ' + b);
const rect = (x, y, w, h, more) => ({ id: 'r', t: 'rect', x, y, w, h, rot: 0, width: 2, color: '#000000', opacity: 1, ...more });
const pdfPage = (more) => ({ key: 'k', src: 'f', idx: 0, vx: 0, vy: 0, bw: 600, bh: 800, brot: 0, rot: 0, paper: 'blank', objs: [], ...more });
const text = (more) => ({ id: 't', t: 'text', text: '', x: 0, y: 0, w: 0, h: 0, rot: 0, size: 10, font: 'sans', bold: false, color: '#000000', opacity: 1, ...more });

test('note pages are A4, horizontal or vertical', () => {
  const l = notePage(true, 'lines'), p = notePage(false, 'nonsense');
  assert.deepEqual([l.bw, l.bh, l.paper], [841.89, 595.28, 'lines']);
  assert.deepEqual([p.bw, p.bh, p.paper], [595.28, 841.89, 'blank']);
});

test('geom: every rotation keeps the page inside its shown box', () => {
  for (const [brot, rot] of [[0, 0], [90, 0], [0, 180], [90, 180], [270, 90]]) {
    const g = geom(pdfPage({ brot, rot }));
    const c = [app(g.M, 0, 0), app(g.M, 600, 800)];
    near(Math.min(c[0][0], c[1][0]), 0); near(Math.max(c[0][0], c[1][0]), g.W);
    near(Math.min(c[0][1], c[1][1]), 0); near(Math.max(c[0][1], c[1][1]), g.H);
    mul(g.M, inv(g.M)).forEach((v, i) => near(v, [1, 0, 0, 1, 0, 0][i]));
  }
});

test('turning a PDF page rotates it and leaves its objects alone', () => {
  const p = pdfPage({ objs: [rect(1, 2, 3, 4)] }), t = turnPage(p);
  assert.equal(t.rot, 90);
  assert.equal(t.objs, p.objs);
  assert.equal(turnPage(turnPage(turnPage(t))).rot, 0);
});

test('turning a note page keeps writing that fits, and shrinks writing that does not', () => {
  const small = { ...notePage(true), objs: [rect(10, 10, 100, 100)] };
  assert.equal(turnPage(small).objs, small.objs);
  const wide = { ...notePage(true), objs: [rect(10, 10, 800, 100)] }, t = turnPage(wide), b = bounds(t.objs[0]);
  assert.ok(t.bw < t.bh);
  near(b.x + b.w, t.bw);
  near(b.w / b.h, 8);
  assert.equal(wide.objs[0].w, 800);
});

test('a thing sticking out of the page does not shrink the rest when turning', () => {
  const p = { ...notePage(true), objs: [rect(0, 0, 5000, 10)] };
  near(turnPage(p).objs[0].h, 10 * 595.28 / 841.89);
});

test('text wraps at maxw and breaks long words', () => {
  // The default measure is 0.5 em per character: 5 points at size 10.
  assert.deepEqual(layoutText(text({ text: 'aaa bbb ccc', maxw: 40 })).lines, ['aaa bbb', 'ccc']);
  assert.deepEqual(layoutText(text({ text: 'abcdefghij', maxw: 20 })).lines, ['abcd', 'efgh', 'ij']);
  assert.deepEqual(layoutText(text({ text: 'one\n\ntwo' })).lines, ['one', '', 'two']);
  assert.ok(layoutText(text({ text: 'aaa bbb ccc', maxw: 40 })).w <= 40);
});

test('fitText keeps the top left corner of a rotated box', () => {
  const o = fitText(text({ text: 'ab', rot: 90, x: 50, y: 50 })), n = fitText({ ...o, text: 'ab\ncdefgh' });
  const corner = (q) => { const a = q.rot * Math.PI / 180, x = -q.w / 2, y = -q.h / 2; return [q.x + q.w / 2 + x * Math.cos(a) - y * Math.sin(a), q.y + q.h / 2 + x * Math.sin(a) + y * Math.cos(a)]; };
  corner(o).forEach((v, i) => near(v, corner(n)[i]));
});

test('dragging a corner keeps the opposite one in place', () => {
  const o = dragHandle(rect(10, 10, 20, 20), '00', [0, 5], false);
  assert.deepEqual([o.x, o.y, o.w, o.h], [0, 5, 30, 25]);
});

test('ink: a dot has an outline that draws, and points are relative to the box', () => {
  const dot = makeInk([[5, 5]], { width: 1 }, false), seg = outline(dot);
  assert.equal(seg.length, 2);
  assert.notEqual(seg[0][1], seg[1][1]);
  const ink = makeInk([[10, 20], [30, 60]], { width: 1 }, true);
  assert.deepEqual([ink.x, ink.y, ink.w, ink.h, ink.hl], [10, 20, 20, 40, true]);
  assert.deepEqual(ink.pts, [[0, 0], [20, 40]]);
});

test('ruling: only on note pages with paper', () => {
  assert.equal(paperRuling(notePage(true, 'blank')), null);
  assert.equal(paperRuling(pdfPage({ paper: 'grid' })), null);
  for (const kind of ['lines', 'grid', 'dots']) assert.ok(paperRuling(notePage(true, kind)).segs.length > 20);
});
