// The box check on the frozen photo (Chris, Nov 24 9:45 to 10:28 AM): clean numbered boxes; touch a box to move it, drag its
// corner to resize; drag on empty photo draws a new box (no "Draw a box" button); keyboard N adds a box, arrows move,
// Shift+arrows resize, Delete removes. Boxes are kept in frame pixels; the screen shows them as shares of the photo.
import {h, clear, put} from './dom.js';
import {readingOrder} from '../shared/finder.js';

const MIN = 0.03;
const STEP = 0.01;

export function boxEditor(frame, found, {onChange = () => {}} = {}) {
  const W = frame.width, H = frame.height, minSide = MIN * Math.min(W, H);
  // `touching` (the finder's "two parts?" flag) stays until the sorter moves or resizes that box.
  let boxes = found.map(b => ({x: b.x, y: b.y, w: b.w, h: b.h, ...(b.touching ? {touching: true} : {})}));
  let sel = -1; let drag = null; const removed = [];
  const layer = h('div', {class: 'viewer-boxes'});
  frame.classList.add('viewer-frame');
  const photo = h('div', {class: 'viewer-photo', 'data-slot': 'box-photo', role: 'group', 'aria-label': 'Photo with numbered boxes', 'aria-describedby': 'box-keys'}, frame, layer);
  const keys = h('p', {class: 'muted', id: 'box-keys'}, 'Touch a box to move it or drag its corner. Drag on empty photo to draw a box. Keys: N adds a box, arrows move, Shift and arrows resize, Delete removes.');

  const clamp = b => {
    const w = Math.min(W, Math.max(minSide, b.w)), hh = Math.min(H, Math.max(minSide, b.h));
    return {x: Math.min(W - w, Math.max(0, b.x)), y: Math.min(H - hh, Math.max(0, b.y)), w, h: hh};
  };
  const pct = (v, of) => `${(100 * v / of).toFixed(3)}%`;
  function draw(focus = false) {
    const had = focus || photo.contains(document.activeElement);
    put(clear(layer), boxes.map((b, i) => {
      const el = h('div', {class: `viewer-box${i === sel ? ' is-selected' : ''}`, role: 'button', tabindex: '0', 'aria-pressed': String(i === sel), 'aria-label': `Box ${i + 1}`, 'data-box': String(i + 1)},
        h('span', {class: 'viewer-num', 'aria-hidden': 'true'}, String(i + 1)),
        i === sel ? h('span', {class: 'viewer-handle', 'aria-hidden': 'true'}) : null);
      Object.assign(el.style, {left: pct(b.x, W), top: pct(b.y, H), width: pct(b.w, W), height: pct(b.h, H)});
      return el;
    }));
    if (had && sel >= 0) layer.children[sel]?.focus({preventScroll: true});
    onChange();
  }
  const at = e => { const r = photo.getBoundingClientRect(); return {x: (e.clientX - r.left) / r.width * W, y: (e.clientY - r.top) / r.height * H}; };

  photo.addEventListener('pointerdown', e => {
    if (e.button !== 0) return;
    const p = at(e); const boxEl = e.target.closest('.viewer-box');
    const i = boxEl ? Number(boxEl.dataset.box) - 1 : -1;
    if (e.target.closest('.viewer-handle')) drag = {mode: 'resize', i, p, b: {...boxes[i]}};
    else if (i >= 0) { sel = i; drag = {mode: 'move', i, p, b: {...boxes[i]}}; }
    else { boxes.push({x: p.x, y: p.y, w: 0, h: 0}); sel = boxes.length - 1; drag = {mode: 'draw', i: sel, p}; }
    photo.setPointerCapture?.(e.pointerId); e.preventDefault(); draw(true);
  });
  photo.addEventListener('pointermove', e => {
    if (!drag) return;
    const p = at(e); const dx = p.x - drag.p.x, dy = p.y - drag.p.y;
    if (drag.mode === 'move') boxes[drag.i] = clamp({...drag.b, x: drag.b.x + dx, y: drag.b.y + dy});
    if (drag.mode === 'resize') boxes[drag.i] = clamp({...drag.b, w: drag.b.w + dx, h: drag.b.h + dy});
    if (drag.mode === 'draw') boxes[drag.i] = {x: Math.max(0, Math.min(p.x, drag.p.x)), y: Math.max(0, Math.min(p.y, drag.p.y)), w: Math.abs(dx), h: Math.abs(dy)};
    draw();
  });
  const end = () => {
    if (!drag) return;
    const b = boxes[drag.i];
    if (drag.mode === 'draw') { if (b.w < minSide || b.h < minSide) { boxes.splice(drag.i, 1); sel = -1; } else boxes[drag.i] = clamp(b); }
    drag = null; draw(true);
  };
  photo.addEventListener('pointerup', end);
  photo.addEventListener('pointercancel', end);
  photo.addEventListener('keydown', e => {
    const boxEl = e.target.closest('.viewer-box');
    if (boxEl && (e.key === 'Enter' || e.key === ' ')) { sel = Number(boxEl.dataset.box) - 1; e.preventDefault(); draw(true); return; }
    if (e.key === 'n' || e.key === 'N') { api.add(); e.preventDefault(); return; }
    if (sel < 0) return;
    if (e.key === 'Delete' || e.key === 'Backspace') { api.remove(); e.preventDefault(); return; }
    const d = {ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1]}[e.key];
    if (!d) return;
    const b = boxes[sel]; const sx = d[0] * STEP * W, sy = d[1] * STEP * H;
    boxes[sel] = clamp(e.shiftKey ? {...b, w: b.w + sx, h: b.h + sy} : {...b, x: b.x + sx, y: b.y + sy});
    e.preventDefault(); draw(true);
  });

  const api = {
    el: h('div', {class: 'stack-sm'}, photo, keys), photo,
    count: () => boxes.length,
    selected: () => (sel >= 0 ? sel + 1 : null),
    lastRemoved: () => removed[removed.length - 1]?.n ?? null,
    add() { const s = 0.2 * Math.min(W, H); boxes.push(clamp({x: (W - s) / 2, y: (H - s) / 2, w: s, h: s})); sel = boxes.length - 1; draw(true); },
    remove() { if (sel < 0) return; removed.push({n: sel + 1, box: boxes[sel], at: sel}); boxes.splice(sel, 1); sel = -1; draw(); photo.focus?.(); },
    undo() { const r = removed.pop(); if (!r) return; boxes.splice(r.at, 0, r.box); sel = r.at; draw(true); },
    boxes: () => boxes.map(b => ({...b})),
    /** Looks good: the kept boxes, renumbered 1..n in reading order. */
    done: () => readingOrder(boxes.map(b => ({...b}))),
  };
  photo.tabIndex = 0;
  draw();
  return api;
}
