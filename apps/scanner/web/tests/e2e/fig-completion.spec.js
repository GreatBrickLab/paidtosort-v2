// Slice 6c.4 (L-56): Hold can name the missing piece; a later scan of that part and color in the same sorter's batches offers
// "Use for that fig" or "Keep as part". minifigs.spec.js is near the 300-line cap, so these live here (LOCKED.md says so).
import {test, expect} from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import {reset, signIn, startBatch, scanLabel, trackErrors} from './helpers.js';
import {photo} from './photos.js';
import {tapSizes, duplicateActions} from './checks.js';

const ONE = {parts: [{x: 300, y: 200, w: 160, h: 160}]};
const sync = page => page.locator('.live-edge [data-slot="sync"]');
const force = (request, next) => request.post('/__test/recognizer', {data: {next}});
const next = page => page.locator('.card-next');

async function ready(page, who = 'sorterA') {
  await signIn(page, who);
  const id = await startBatch(page, 'U', {stay: true});
  await scanLabel(page, 'a1'); await expect(sync(page)).toHaveText(/^All changes synced/);
  return id;
}
async function shoot(page) {
  const chooser = page.waitForEvent('filechooser');
  await page.click('[data-action="upload"]');
  await (await chooser).setFiles(await photo(page, ONE));
  await expect(page.locator('[data-action="looks-good"]')).toBeEnabled();
  await page.click('[data-action="looks-good"]');
}
/** A fig held naming its torso, in a batch that is then finished. */
async function holdTorso(page, request) {
  const id = await ready(page);
  await force(request, ['fig']);
  await shoot(page);
  const fig = next(page);
  await fig.locator('[data-action="hold-fig"]').click();
  await expect(fig.locator('[data-action="missing-piece"]')).toHaveCount(3);
  await expect(fig.locator('[data-action="hold-confirm"]')).toBeDisabled();
  await fig.locator('[data-action="missing-piece"][data-index="0"]').click();
  await expect(fig.locator('[data-action="missing-piece"][data-index="0"]')).toHaveAttribute('aria-pressed', 'true');
  await fig.locator('[data-action="hold-confirm"]').click();
  await expect(page.locator('.card-thin[data-state="set_aside"]')).toContainText('Held: missing Torso (White)');
  await expect(sync(page)).toHaveText(/^All changes synced/);
  await page.locator('[data-action="finish"]').click();
  await expect(page.locator('h1 + .status')).toHaveText('Finished');
  return id;
}
/** A later batch: scan a torso and pick White. */
async function torsoLater(page, request) {
  const id = await ready(page);
  await force(request, ['plaintorso']);
  await shoot(page);
  const card = next(page);
  await card.locator('[data-action="color"]', {hasText: 'White'}).click();
  await expect(card.locator('[data-slot="fig-match"]')).toBeVisible();
  return {id, card};
}

let errs;
test.beforeEach(async ({page, request}) => { await reset(request); errs = trackErrors(page); });
test.afterEach(() => { expect(errs, 'console or page errors').toEqual([]); });

test('Hold with the missing piece named, then a later scan of that piece offers Use for that fig or Keep as part', async ({page, request, browser}) => {
  const figBatch = await holdTorso(page, request);
  await expect(page.locator('[data-slot="held-fig-order"]')).toHaveCount(0);
  const team = await browser.newContext({baseURL: test.info().project.use.baseURL});
  const t = await team.newPage(); await signIn(t, 'team');
  await t.goto(`/scanner/batch?id=${figBatch}`); await t.waitForSelector('body[data-ready="true"]');
  await expect(t.locator('[data-slot="held-fig-order"]')).toHaveText('Missing piece: $1.50 · Suggested: part it out (fig after ordering $3.00 vs parted out $6.80)');
  await team.close();
  const {card} = await torsoLater(page, request);
  await expect(card.locator('.badge')).toHaveText(['Finishes a held fig']);
  await expect(card.locator('[data-slot="fig-match"]')).toHaveText(/^This finishes held fig Town Figure \(test\) \(batch .+, drawer A1\)\. Use it for that fig, or keep it as a part\.$/);
  await expect(card.locator('[data-action="use-for-fig"]')).toHaveText('Use for that fig');
  await expect(card.locator('[data-action="approve"]')).toHaveText('Keep as part');
  await expect(page.locator('body')).not.toContainText('$');
  await card.locator('[data-action="use-for-fig"]').click();
  await expect(page.locator('.card-thin[data-state="set_aside"]')).toContainText('Set aside for held fig Town Figure (test)');
  await expect(sync(page)).toHaveText(/^All changes synced/);

  const other = await browser.newContext({baseURL: test.info().project.use.baseURL});
  const b = await other.newPage(); const bErrs = trackErrors(b);
  await ready(b, 'sorterB');
  await force(request, ['plaintorso']);
  await shoot(b);
  await next(b).locator('[data-action="color"]', {hasText: 'White'}).click();
  await expect(next(b).locator('[data-action="approve"]')).toHaveText('Approve');
  await expect(next(b).locator('[data-slot="fig-match"], [data-action="use-for-fig"]')).toHaveCount(0);
  await expect(b.locator('body')).not.toContainText(figBatch);
  expect(bErrs).toEqual([]);
  await other.close();
});

test('axe and 44 px taps: the hold chooser and the match card at 390 and 1280', async ({page, request}) => {
  await ready(page);
  await force(request, ['fig']);
  await shoot(page);
  await next(page).locator('[data-action="hold-fig"]').click();
  const check = async label => {
    for (const [w, h] of [[1280, 800], [390, 844]]) {
      await page.setViewportSize({width: w, height: h});
      const {violations} = await new AxeBuilder({page}).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).analyze();
      expect(violations.map(v => `${v.id}: ${v.nodes.map(n => n.target.join(' ')).join(', ')}`), `${label} ${w}`).toEqual([]);
      expect(await tapSizes(page), `${label} ${w}`).toEqual([]);
      expect(await duplicateActions(page), `${label} ${w}`).toEqual([]);
    }
  };
  await check('chooser');
  await next(page).locator('[data-action="hold-unsure"]').click();
  await expect(page.locator('.card-thin[data-state="set_aside"]')).toContainText('Held: a piece is missing');
  await expect(sync(page)).toHaveText(/^All changes synced/);
  await page.locator('[data-action="undo"]').click();
  await next(page).locator('[data-action="hold-fig"]').click();
  await next(page).locator('[data-action="missing-piece"][data-index="0"]').click();
  await next(page).locator('[data-action="hold-confirm"]').click();
  await expect(page.locator('.card-thin[data-state="set_aside"]')).toContainText('Held: missing Torso (White)');
  await expect(sync(page)).toHaveText(/^All changes synced/);
  await page.locator('[data-action="finish"]').click();
  await expect(page.locator('h1 + .status')).toHaveText('Finished');
  await torsoLater(page, request);
  await check('match');
});

test('piece rows at 390: a long name wraps to two lines, and color, qty and value stay on one line with the value at the right', async ({page, request}) => {
  await ready(page);
  await force(request, ['fig']);
  await shoot(page);
  await page.setViewportSize({width: 390, height: 844});
  await next(page).locator('[data-action="fig-pieces"]').click();
  const rows = page.locator('.piece-row');
  await expect(rows).toHaveCount(3);
  const legs = rows.filter({hasText: '970c00'});
  await expect(legs.locator('.piece-name')).toHaveText('970c00 Hips and Legs');
  const m = await legs.evaluate(r => {
    const name = r.querySelector('.piece-name'); const meta = r.querySelector('.piece-meta'); const value = r.querySelector('.piece-value');
    const line = parseFloat(getComputedStyle(meta).lineHeight) || 20;
    return {clipped: name.scrollHeight > name.clientHeight + 1 || name.scrollWidth > name.clientWidth + 1, nameStyle: getComputedStyle(name).textOverflow,
      metaLines: Math.round(meta.getBoundingClientRect().height / line), valueAtRight: Math.abs(meta.getBoundingClientRect().right - value.getBoundingClientRect().right) < 1,
      sameLine: Math.abs(meta.querySelector('.muted').getBoundingClientRect().top - value.getBoundingClientRect().top) < 4};
  });
  expect(m).toEqual({clipped: false, nameStyle: 'clip', metaLines: 1, valueAtRight: true, sameLine: true});
});

test('Missing piece found: the held fig and its Held figs row say where the piece went, the fig stays held, and no money shows', async ({page, request, browser}) => {
  const figBatch = await holdTorso(page, request);
  const {id: pieceBatch, card} = await torsoLater(page, request);
  await card.locator('[data-action="use-for-fig"]').click();
  await expect(page.locator('.card-thin[data-state="set_aside"]')).toContainText('Set aside for held fig Town Figure (test)');
  await expect(sync(page)).toHaveText(/^All changes synced/);
  const pieceName = await page.locator('h1').textContent();
  const LINE = `Missing piece found: Torso (White), set aside in batch ${pieceName}, drawer A1`;

  await page.goto(`/scanner/batch?id=${figBatch}`); await page.waitForSelector('body[data-ready="true"]');
  const held = page.locator('.card-thin[data-state="set_aside"]');
  await expect(held).toContainText('Held: missing Torso (White)');
  await expect(held.locator('[data-slot="missing-found"]')).toHaveText(LINE);
  await expect(page.locator('body')).not.toContainText('$');

  const other = await browser.newContext({baseURL: test.info().project.use.baseURL});
  const b = await other.newPage(); await signIn(b, 'sorterB');
  await b.goto(`/scanner/batch?id=${figBatch}`); await b.waitForSelector('body[data-ready="true"]');
  await expect(b.locator('body')).not.toContainText('Missing piece found');
  await other.close();

  for (const who of ['team', 'admin']) {
    const ctx = await browser.newContext({baseURL: test.info().project.use.baseURL});
    const p = await ctx.newPage(); await signIn(p, who);
    await p.goto('/scanner/finds'); await p.waitForSelector('body[data-ready="true"]');
    const row = p.locator('.batch-row');
    await expect(row).toHaveCount(1);
    await expect(row.locator('[data-slot="missing-found"]')).toHaveText(LINE);
    await expect(row).toContainText('Held: missing Torso (White)');
    await expect(row).not.toContainText('a piece is missing');
    await expect(p.locator('body')).not.toContainText('$');
    expect(await duplicateActions(p)).toEqual([]);
    await ctx.close();
  }
  expect(pieceBatch).not.toBe(figBatch);
});

test('held fig card at 390: the found line and the order text span the card under the title, for the sorter and for admin', async ({page, request, browser}) => {
  const figBatch = await holdTorso(page, request);
  const {card} = await torsoLater(page, request);
  await card.locator('[data-action="use-for-fig"]').click();
  await expect(sync(page)).toHaveText(/^All changes synced/);
  const spans = async (p, slots) => p.locator('.card-thin[data-state="set_aside"]').evaluate((el, names) => {
    const box = el.getBoundingClientRect(); const title = el.querySelector('.card-title-sm').getBoundingClientRect();
    return names.map(n => {
      const s = el.querySelector(`[data-slot="${n}"]`)?.getBoundingClientRect();
      return s ? {n, wide: s.width >= box.width * 0.8, inside: s.left >= box.left && s.right <= box.right + 1, belowTitle: s.top >= title.bottom - 1} : {n, missing: true};
    });
  }, slots);
  const want = names => names.map(n => ({n, wide: true, inside: true, belowTitle: true}));

  await page.setViewportSize({width: 390, height: 844});
  await page.goto(`/scanner/batch?id=${figBatch}`); await page.waitForSelector('body[data-ready="true"]');
  expect(await spans(page, ['missing-found'])).toEqual(want(['missing-found']));

  const ctx = await browser.newContext({baseURL: test.info().project.use.baseURL, viewport: {width: 390, height: 844}});
  const a = await ctx.newPage(); await signIn(a, 'admin');
  await a.goto(`/scanner/batch?id=${figBatch}`); await a.waitForSelector('body[data-ready="true"]');
  expect(await spans(a, ['missing-found', 'held-fig-order'])).toEqual(want(['missing-found', 'held-fig-order']));
  await ctx.close();
});

