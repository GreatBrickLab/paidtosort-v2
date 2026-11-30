// Page checks shared by the v1-failure and a11y tests (carried over from the parked front end).
export const hitTest = page => page.evaluate(() => {
  const bad = [];
  for (const el of document.querySelectorAll('button, a[href], select, input, [data-action]')) {
    const r = el.getBoundingClientRect(); const cs = getComputedStyle(el);
    if (!r.width || !r.height || cs.visibility === 'hidden' || el.closest('[hidden]') || el.closest('.sr-only') || el.classList.contains('skip')) continue;
    el.scrollIntoView({block: 'center', inline: 'center'});
    const q = el.getBoundingClientRect();
    const hit = document.elementFromPoint(q.left + q.width / 2, q.top + q.height / 2);
    if (!hit || !(hit === el || el.contains(hit) || hit.contains(el) || (el.tagName === 'INPUT' && hit.closest('label')?.control === el))) bad.push(`${el.dataset.action || el.tagName} covered by ${hit?.className || hit?.tagName}`);
  }
  window.scrollTo(0, 0);
  return bad;
});
export const tapSizes = page => page.evaluate(() => [...document.querySelectorAll('button, .btn, select, .input, .seg-opt, .crumbs a')]
  .filter(el => el.getBoundingClientRect().width && !el.closest('[hidden]') && !el.classList.contains('sr-only'))
  .map(el => ({el: `${el.dataset.action || el.className} "${el.textContent.trim().slice(0, 20)}"`, w: el.getBoundingClientRect().width, h: el.getBoundingClientRect().height}))
  .filter(x => x.w < 43.5 || x.h < 43.5));
export const renderedActions = page => page.evaluate(() => [...new Set([...document.querySelectorAll('[data-action]')].map(e => e.dataset.action))]);
/** T3: page-level actions are unique; row actions are unique inside each row. */
export const duplicateActions = page => page.evaluate(() => {
  const out = [];
  // A choice group (color chips, part picks) is one action with one button per choice, told apart by its value.
  const key = e => [e.dataset.action, e.dataset.color ?? e.dataset.index].filter(x => x !== undefined).join('=');
  const scoped = '[data-batch-id],[data-card],[data-job]';
  const outside = [...document.querySelectorAll('[data-action]')].filter(e => !e.closest(scoped));
  const seen = new Map(); for (const e of outside) seen.set(key(e), (seen.get(key(e)) || 0) + 1);
  for (const [a, n] of seen) if (n > 1) out.push(`${a} ×${n}`);
  for (const scope of document.querySelectorAll(scoped)) {
    const name = scope.dataset.batchId ?? scope.dataset.card ?? scope.dataset.job;
    const m = new Map(); for (const e of scope.querySelectorAll('[data-action]')) m.set(key(e), (m.get(key(e)) || 0) + 1);
    for (const [a, n] of m) if (n > 1) out.push(`${name}:${a} ×${n}`);
  }
  return out;
});
export const sidewaysOverflow = page => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
/**
 * The card template, direction C (slice 6e.1; L-22): no badge or chip overlaps another, nothing sticks out, a collapsed row is
 * at most 80 px tall, and the open card has no gap over 14 px between its row and its detail or between rows of the detail.
 */
export const cardLayout = page => page.evaluate(() => {
  const out = [];
  const r = el => el.getBoundingClientRect();
  const hit = (a, b) => a.left < b.right - 0.5 && b.left < a.right - 0.5 && a.top < b.bottom - 0.5 && b.top < a.bottom - 0.5;
  for (const card of document.querySelectorAll('.card')) {
    const id = card.dataset.card ?? card.dataset.job; const box = r(card);
    const kids = [...card.children].filter(k => r(k).height > 0);
    for (const k of card.querySelectorAll('*')) { const b = r(k); if (b.width && (b.right > box.right + 1 || b.left < box.left - 1)) out.push(`${id}: ${k.className || k.tagName} sticks out`); }
    if (card.classList.contains('card-compact') && box.height > 80.5) out.push(`${id}: collapsed row is ${Math.round(box.height)} px`);
    if (card.classList.contains('card-next')) {
      const head = card.querySelector('.c-head'); const more = card.querySelector('.c-more');
      const pic = head.querySelector('.c-media'); const info = head.querySelector('.card-info');
      if (r(info).left - r(pic).right > 14) out.push(`${id}: ${Math.round(r(info).left - r(pic).right)} px between picture and info`);
      const rows = [head, ...[...more.children].filter(k => r(k).height > 0)];
      for (let i = 1; i < rows.length; i++) { const g = r(rows[i]).top - r(rows[i - 1]).bottom; if (g > 14) out.push(`${id}: ${Math.round(g)} px gap above ${rows[i].className || rows[i].tagName}`); }
    }
    for (let i = 0; i < kids.length; i++) for (let j = i + 1; j < kids.length; j++) if (hit(r(kids[i]), r(kids[j]))) out.push(`${id}: ${kids[i].className} overlaps ${kids[j].className}`);
    const small = [...card.querySelectorAll('.badge, .chip, .card-actions > *, .qty > *')];
    for (let i = 0; i < small.length; i++) for (let j = i + 1; j < small.length; j++) if (hit(r(small[i]), r(small[j]))) out.push(`${id}: ${small[i].textContent} overlaps ${small[j].textContent}`);
  }
  return out;
});
