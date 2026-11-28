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
  const outside = [...document.querySelectorAll('[data-action]')].filter(e => !e.closest('[data-batch-id]'));
  const seen = new Map(); for (const e of outside) seen.set(e.dataset.action, (seen.get(e.dataset.action) || 0) + 1);
  for (const [a, n] of seen) if (n > 1) out.push(`${a} ×${n}`);
  for (const scope of document.querySelectorAll('[data-batch-id]')) {
    const m = new Map(); for (const e of scope.querySelectorAll('[data-action]')) m.set(e.dataset.action, (m.get(e.dataset.action) || 0) + 1);
    for (const [a, n] of m) if (n > 1) out.push(`${scope.dataset.batchId}:${a} ×${n}`);
  }
  return out;
});
export const sidewaysOverflow = page => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
