// Slice 6d.1: the card starts on the color the crop looks like, shows the best three as chips, and "More colors" opens every
// color the part comes in as a compact grid inside the card (L-20: no pop-up). Made-up pictures only; naming is the test recognizer.
import {test, expect} from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import {reset, signIn, startBatch, scanLabel, trackErrors} from './helpers.js';
import {photo} from './photos.js';
import {tapSizes, duplicateActions, sidewaysOverflow, cardLayout} from './checks.js';

const sync = page => page.locator('.live-edge [data-slot="sync"]');
const next = page => page.locator('.card-next');
const force = (request, names) => request.post('/__test/recognizer', {data: {next: names}});
const BLUE = '#0055BF';
const GRAY = '#A0A5A9';
const chips = page => next(page).locator('[data-slot="colors"] .chips [data-action="color"]');
const names = locator => locator.evaluateAll(els => els.map(e => e.textContent.trim()));

async function ready(page, who) {
  await signIn(page, who);
  const id = await startBatch(page, 'U', {stay: true});
  await scanLabel(page, 'a1'); await expect(sync(page)).toHaveText(/^All changes synced/);
  return id;
}
/** One 3001 brick (Red, Black, White, Blue in the catalog) photographed in the given color. */
async function shoot(page, request, color) {
  await force(request, ['sure']);
  const chooser = page.waitForEvent('filechooser');
  await page.click('[data-action="upload"]');
  await (await chooser).setFiles(await photo(page, {parts: [{x: 300, y: 200, w: 160, h: 160, color}]}));
  await expect(page.locator('[data-action="looks-good"]')).toBeEnabled();
  await page.click('[data-action="looks-good"]');
  await expect(next(page)).toHaveCount(1);
}

let errs;
test.beforeEach(async ({page, request}) => { await reset(request); errs = trackErrors(page); });
test.afterEach(() => { expect(errs, 'console or page errors').toEqual([]); });

async function flow(page, request, who) {
  {
    await page.setViewportSize({width: 390, height: 844});
    const id = await ready(page, who);
    await shoot(page, request, BLUE);
    const card = next(page);
    await expect(card.locator('.badge', {hasText: 'Check color'})).toHaveCount(0);
    expect(await names(chips(page))).toEqual(['Blue', 'Black', 'Red']);
    await expect(chips(page).first()).toHaveAttribute('aria-pressed', 'true');
    await expect(card.locator('[data-action="more-colors"]')).toHaveAttribute('aria-expanded', 'false');
    await expect(card.locator('[data-slot="color-grid"]')).toHaveCount(0);

    await card.locator('[data-action="more-colors"]').click();
    const grid = card.locator('[data-slot="color-grid"]');
    await expect(grid).toBeVisible();
    await expect(card.locator('[data-action="more-colors"]')).toHaveAttribute('aria-expanded', 'true');
    expect((await names(grid.locator('[data-action="grid-color"]'))).sort()).toEqual(['Black', 'Blue', 'Red', 'White']);
    const m = await grid.evaluate(el => { const r = el.getBoundingClientRect(); return {inside: r.left >= 0 && r.right <= innerWidth, short: r.height <= innerHeight * 0.5, popup: getComputedStyle(el).position === 'fixed' || getComputedStyle(el).position === 'absolute', dialog: Boolean(el.closest('[role="dialog"], dialog'))}; });
    expect(m).toEqual({inside: true, short: true, popup: false, dialog: false});
    expect(await sidewaysOverflow(page)).toBeLessThanOrEqual(0);
    expect(await tapSizes(page), 'tap targets').toEqual([]);
    expect(await duplicateActions(page)).toEqual([]);
    expect(await cardLayout(page)).toEqual([]);
    const axe = await new AxeBuilder({page}).analyze();
    expect(axe.violations.map(v => `${v.id}: ${v.nodes.map(n => n.target.join(' ')).join(', ')}`)).toEqual([]);

    await grid.locator('[data-action="grid-color"]', {hasText: 'White'}).click();
    await expect(card.locator('[data-slot="color-grid"]')).toHaveCount(0);
    await expect(chips(page).first()).toHaveText('White');
    await expect(chips(page).first()).toHaveAttribute('aria-pressed', 'true');
    expect(await names(chips(page))).toEqual(['White', 'Blue', 'Black']);
    await expect(chips(page).first()).toBeFocused();
    expect(await chips(page).evaluateAll(els => els.map(e => e.getAttribute('aria-pressed') === 'true' && getComputedStyle(e, '::before').content.includes('\u2713')))).toEqual([true, false, false]);
    await expect(sync(page)).toHaveText(/^All changes synced/);

    await card.locator('[data-action="approve"]').click();
    await expect(sync(page)).toHaveText(/^All changes synced/);
    await page.reload(); await page.waitForSelector('body[data-ready="true"]');
    await expect(page.locator('.card-thin[data-state="approved"]')).toHaveCount(1);
    expect((await (await page.request.get(`/api/v1/scanner/batches/${id}/cards`)).json()).data[0].color_id).toBe(1);
  }
}
test('a sorter at 390: the card starts on the guessed color, the chips are the best three, More colors opens every color in the card, and Approve keeps the pick', async ({page, request}) => flow(page, request, 'sorterA'));
test('an admin at 390: the card starts on the guessed color, the chips are the best three, More colors opens every color in the card, and Approve keeps the pick', async ({page, request}) => flow(page, request, 'admin'));

test('Check color shows when the guess is unsure (a gray between grays), with the best guess still picked; tapping a color clears it', async ({page, request}) => {
  await page.setViewportSize({width: 390, height: 844});
  await ready(page, 'sorterA');
  await shoot(page, request, GRAY);
  await expect(next(page).locator('.badge', {hasText: 'Check color'})).toHaveCount(1);
  await expect(chips(page).locator('xpath=self::*[@aria-pressed="true"]')).toHaveCount(1);
  await chips(page).nth(1).click();
  await expect(next(page).locator('.badge', {hasText: 'Check color'})).toHaveCount(0);
});
